"""Tests of hardware-mode.sh (run by CI; bash only, no card needed)."""
import pathlib
import subprocess

HERE = pathlib.Path(__file__).parent


def bash(script):
    out = subprocess.run(["bash", "-c", f'source "{HERE / "hardware-mode.sh"}"; {script}'],
                         capture_output=True, text=True, check=True)
    return out.stdout


def test_the_profile_mode_wins_over_an_engine_env_line():
    # ACE-Step-1.5/.env still says HW_MODE=stream (an old flux test); the profile says gpu (./run.sh --mode normal).
    out = bash('HW_MODE=stream; hw_profile_mode_wins gpu; echo "mode=$HW_MODE"')
    assert out.splitlines()[-1] == "mode=gpu"
    assert "HW_MODE=stream" in out and "--mode" in out  # says which line and how to change the mode


def test_nothing_said_when_they_agree_or_without_a_profile():
    assert bash('HW_MODE=stream; hw_profile_mode_wins stream; echo "mode=$HW_MODE"') == "mode=stream\n"
    assert bash('HW_MODE=stream; hw_profile_mode_wins ""; echo "mode=$HW_MODE"') == "mode=stream\n"


def test_run_sh_applies_it_after_the_engine_env():
    run = (HERE / "run.sh").read_text()
    env_read = run.index('source "$SCRIPT_DIR/ACE-Step-1.5/.env"')
    assert run.index('hw_profile_mode_wins "$HW_PROFILE_MODE"') > env_read
    assert run.index('HW_PROFILE_MODE="${HW_MODE:-}"') < env_read


# --- AMD (ROCm) and Intel (XPU) cards: the kind of card comes from write-hardware-profile.py --backend ---------------

def fake_python(tmp_path, output, code=0):
    py = tmp_path / "python"
    py.write_text(f"#!/bin/sh\nprintf '%s\\n' '{output}'\nexit {code}\n")
    py.chmod(0o755)
    return py


def test_backend_comes_from_the_profile_script(tmp_path):
    assert bash(f'hw_gpu_backend "{fake_python(tmp_path, "rocm")}"') == "rocm\n"


def test_backend_is_cpu_when_python_fails(tmp_path):
    assert bash(f'hw_gpu_backend "{fake_python(tmp_path, "", 1)}"') == "cpu\n"
    assert bash('hw_gpu_backend /nonexistent/python') == "cpu\n"


def test_flux_only_for_nvidia():
    # hw_profile_mode <kind> <cuda_version.txt> <MiB seen by PyTorch, or nvidia-smi>
    assert bash('hw_profile_mode cuda cu130 2048') == "stream\n"
    assert bash('hw_profile_mode rocm rocm 2048') == "gpu\n"
    assert bash('hw_profile_mode xpu xpu 2048') == "gpu\n"
    assert bash('hw_profile_mode cuda cu130 8192') == "gpu\n"
    assert bash('hw_profile_mode cpu cpu 0') == "cpu\n"
    assert bash('STUDIO_SMALL_GPU=off hw_profile_mode cuda cu130 2048') == "gpu\n"


def test_normal_or_flux_choice_only_for_nvidia():
    card = 'HW_MODE=gpu HW_VRAM_TORCH_MIB=7791 HW_VRAM_CLASS_GB=8 HW_COMPUTE_CAP=12.0'
    assert bash(f'{card}; hw_mode_choice_possible && echo yes || echo no') == "yes\n"  # old profile, no HW_GPU_BACKEND
    assert bash(f'{card} HW_GPU_BACKEND=cuda; hw_mode_choice_possible && echo yes || echo no') == "yes\n"
    assert bash(f'{card} HW_GPU_BACKEND=rocm; hw_mode_choice_possible && echo yes || echo no') == "no\n"


def test_install_sh_uses_them():
    install = (HERE / "install.sh").read_text()
    assert 'hw_gpu_backend ' in install
    assert 'HW_PROFILE_MODE=$(hw_profile_mode ' in install
    assert 'HW_GPU_BACKEND="$HW_PROFILE_BACKEND"' in install


def test_torch_gpu_output_is_checked_and_cleaned():
    # The last line only (a library may print before it), a number for the memory, the name in the profile's character set.
    out = bash("""hw_torch_gpu_mib "$(printf 'warning: something\\n16368 AMD Radeon RX 7800 XT\\n')"; """
               """hw_torch_gpu_name "$(printf 'warning\\n16368 AMD "Radeon" $(x) RX\\n')" """)
    assert out == "16368\nAMD Radeon x RX\n"
    assert bash('hw_torch_gpu_mib "oops not a number"; echo "[$(hw_torch_gpu_name "")]"') == "\n[]\n"


def test_backend_reads_the_last_line(tmp_path):
    py = tmp_path / "python"
    py.write_text("#!/bin/sh\necho 'a library says hello'\necho xpu\n")
    py.chmod(0o755)
    assert bash(f'hw_gpu_backend "{py}"') == "xpu\n"


def test_install_sh_never_picks_xl_for_an_integrated_chip():
    install = (HERE / "install.sh").read_text()
    start = install.index("hw_default_model() {")
    func = install[start:install.index("\n}\n", start) + 3]
    run = lambda args: subprocess.run(["bash", "-c", func + f"hw_default_model {args}"], capture_output=True, text=True, check=True).stdout
    assert run("16") == "acestep-v15-xl-turbo-bf16\n"
    assert run("16 1") == "acestep-v15-turbo\n"
    assert run("16 ''") == "acestep-v15-xl-turbo-bf16\n"
    assert run("6") == "acestep-v15-turbo\n"
    assert "echo 'HW_GPU_INTEGRATED=\"1\"' >> hardware_profile.env" in install


def test_amd_engine_settings_from_its_own_launcher():
    out = bash('hw_backend_env rocm; echo "$MIOPEN_FIND_MODE $TOKENIZERS_PARALLELISM"')
    assert out == "FAST false\n"
    assert bash('MIOPEN_FIND_MODE=NORMAL; hw_backend_env rocm; echo "$MIOPEN_FIND_MODE"') == "NORMAL\n"  # a set value wins
    assert bash('hw_backend_env xpu; echo "$SYCL_CACHE_PERSISTENT"') == "1\n"
    assert bash('unset MIOPEN_FIND_MODE; hw_backend_env cuda; echo "[${MIOPEN_FIND_MODE:-}]"') == "[]\n"


def cuda_menu(answer, driver):
    """The CUDA stack menu of install.sh, run on its own: (what it shows, the stack chosen)."""
    install = (HERE / "install.sh").read_text()
    start = install.index('    if [ -n "$DRIVER_CUDA" ] && awk "BEGIN {exit !($DRIVER_CUDA >= 13.0)}"')
    menu = install[start:install.index("    esac\n", start) + len("    esac\n")]
    out = subprocess.run(["bash", "-c", f'DRIVER_CUDA="{driver}"\n{menu}\necho "stack=$CUDA_VERSION"'], input=answer + "\n",
                         capture_output=True, text=True, check=True).stdout
    return out, out.rsplit("stack=", 1)[1].strip()


def test_pytorch_216_is_an_experimental_choice_never_suggested():
    shown, stack = cuda_menu("3", "13.2")
    assert stack == "cu132"
    assert [line for line in shown.splitlines() if "2.16.0" in line and "expérimental" in line and "13.2" in line]
    # Enter keeps the usual stacks.
    assert cuda_menu("", "13.2")[1] == "cu130"
    assert cuda_menu("", "12.8")[1] == "cu128"
    assert cuda_menu("2", "13.2")[1] == "cu128"


def test_pytorch_216_stack():
    install = (HERE / "install.sh").read_text()
    assert 'cu130|cu132) HW_DRIVER_NEEDED="13.0"; HW_DRIVER_SERIES="580"' in install
    command = install[install.index('elif [ "$CUDA_VERSION" = "cu132" ]; then'):]
    command = command[command.index("-m pip install"):command.index("\nelse")]
    # Exact versions, from PyPI: there, the Linux wheels of these four are the CUDA 13.2 ones.
    for pin in ("torch==2.16.0", "torchvision==0.29.2", "torchaudio==2.11.1", "torchcodec==1.0.0"):
        assert pin in command
    assert "index-url" not in command
    assert "v1.8.0/flash_attn-2.8.3+cu132torch2.16-cp312-cp312-linux_x86_64.whl" in install
    # NPP: a CUDA 12 package that torchcodec no longer needs.
    npp = install[:install.index('echo "[5b/12] NVIDIA NPP')].rstrip().splitlines()[-1]
    assert "cu132" in npp


def test_pytorch_214_stack_takes_torchaudio_2111_from_pypi():
    install = (HERE / "install.sh").read_text()
    start = install.index('elif [ "$CUDA_VERSION" = "cu130" ]; then\n    .venv')
    stack = install[start:install.index('elif [ "$CUDA_VERSION" = "cu132" ]; then', start)]
    first, second = stack.split("-m pip install")[1:]
    # The cu130 index has no torchaudio 2.11.1: asking it there stops the install.
    assert "torch==2.14.1" in first and "whl/cu130" in first and "torchaudio==" not in first
    # PyPI has it; --no-deps, so that it can never bring another torch.
    assert "torchaudio==2.11.1" in second and "--no-deps" in second and "index-url" not in second
    # The other stacks keep 2.11.0: CUDA 12, processor and ROCm have no 2.11.1 of their own.
    assert install.count("torchaudio==2.11.0 \\\n") == 3


def test_install_sh_amd_option():
    install = (HERE / "install.sh").read_text()
    start = install.index("  4)\n    # AMD (ROCm)")
    option = install[start:install.index('  *) echo "Choix invalide !"', start)]
    assert 'CUDA_VERSION="rocm"' in option and "exit 0" not in option
    assert 'PT_STACK="rocm7.2"' in install
    # Nothing NVIDIA-only for AMD: no CUDA Triton, no NPP, no torchcodec, no flash-attn detection.
    assert '[ "$CUDA_VERSION" != "rocm" ]; then\n    uv pip install "triton' in install
    assert '"$CUDA_VERSION" != "rocm" ]; then\n    echo "[5b/12] NVIDIA NPP' in install
    rocm_torch = install[install.index('elif [ "$CUDA_VERSION" = "rocm" ]; then\n    # Pas de torchcodec'):]
    rocm_torch = rocm_torch[:rocm_torch.index("\nelif")]
    command = rocm_torch[rocm_torch.index(".venv/bin/python -m pip install"):]
    assert "torchcodec" not in command and "whl/$PT_STACK" in command
    run = (HERE / "run.sh").read_text()
    assert 'hw_backend_env "$HW_GPU_BACKEND"' in run


def test_install_bat_amd_and_intel_options():
    bat = (HERE / "install.bat").read_text()
    assert 'if "%GPU_CHOICE%"=="4" goto :opt_amd' in bat and 'if "%GPU_CHOICE%"=="5" goto :opt_intel' in bat
    amd = bat[bat.index("\n:opt_amd\n"):bat.index("\n:opt_intel\n")]
    intel = bat[bat.index("\n:opt_intel\n"):bat.index("\n:opt_cpu\n")]
    assert 'set "CUDA_VERSION=rocm"' in amd and "exit /b 0" not in amd
    assert 'set "CUDA_VERSION=xpu"' in intel and 'set "TORCH_VERSION=2.11.0"' in intel
    # The AMD wheels are the engine's own (ACE-Step-1.5/requirements-rocm.txt).
    engine = (HERE / "ACE-Step-1.5" / "requirements-rocm.txt").read_text()
    for wheel in ["torch-2.9.1+rocmsdk20260116-cp312-cp312-win_amd64.whl", "rocm_sdk_core-7.2.0.dev0-py3-none-win_amd64.whl"]:
        assert wheel in engine and wheel in bat
    assert '"%CUDA_VERSION%"=="rocm" goto :driver_ok' in bat and '"%CUDA_VERSION%"=="xpu" goto :driver_ok' in bat
    assert '"%CUDA_VERSION%"=="rocm" goto :triton_done' in bat and '"%CUDA_VERSION%"=="xpu" goto :triton_done' in bat
    assert 'if "%CUDA_VERSION%"=="xpu" set "TORCH_TAG=+xpu"' in bat
    # Batch files: plain ASCII (cmd's code page), as before.
    bat.encode("ascii")
    run = (HERE / "run.bat").read_text()
    assert 'if /i "!HW_GPU_BACKEND!"=="rocm" (' in run and 'set "MIOPEN_FIND_MODE=FAST"' in run


def test_batch_labels_are_defined_once_and_every_jump_lands():
    # cmd's goto searches forward from the current line: a second label with the same name silently takes the jump
    # (a stray :opt_cpu once made the CPU option end on "Choix invalide").
    import collections
    import re
    for name in ("install.bat", "run.bat"):
        text = (HERE / name).read_text(errors="replace").replace("\r\n", "\n")
        labels = collections.Counter(m.lower() for m in re.findall(r"^:([A-Za-z_]\w*)\s*$", text, re.M))
        assert [l for l, n in labels.items() if n > 1] == [], name
        targets = {t.lower() for t in re.findall(r"\b(?:goto|call)\s+:([A-Za-z_]\w*)", text, re.I)} - {"eof"}
        assert targets - set(labels) == set(), name


def test_amd_or_intel_install_without_a_visible_card_is_the_processor():
    # 4th argument: what PyTorch saw. The installer says the Studio will run on the processor; the profile must agree.
    assert bash('hw_profile_mode rocm rocm 0 cpu') == "cpu\n"
    assert bash('hw_profile_mode xpu xpu 0 cpu') == "cpu\n"
    assert bash('hw_profile_mode rocm rocm 16384 rocm') == "gpu\n"
    assert bash('hw_profile_mode cuda cu130 2048 cpu') == "stream\n"  # NVIDIA: as before
    install = (HERE / "install.sh").read_text()
    assert 'HW_PROFILE_MODE=$(hw_profile_mode "$HW_PROFILE_BACKEND" "$CUDA_VERSION" "$HW_STREAM_REF_MIB" "$HW_PROFILE_SEEN")' in install


def _drm(tmp_path, cards):
    for i, (vendor, vram) in enumerate(cards):
        d = tmp_path / "class" / "drm" / f"card{i}" / "device"
        d.mkdir(parents=True)
        (d / "vendor").write_text(vendor + "\n")
        if vram is not None:
            (d / "mem_info_vram_total").write_text(str(vram) + "\n")
    return tmp_path


def test_amd_suggested_only_for_a_real_amd_card(tmp_path):
    gib = 1024 ** 3
    ask = lambda root: bash(f'hw_amd_card "{root}" && echo yes || echo no')
    assert ask(_drm(tmp_path / "a", [("0x1002", 16 * gib)])) == "yes\n"                      # Radeon RX card
    assert ask(_drm(tmp_path / "b", [("0x1002", 512 * 1024 ** 2)])) == "no\n"                # Ryzen chip, 512 MB carve-out
    assert ask(_drm(tmp_path / "c", [("0x1002", 512 * 1024 ** 2), ("0x10de", None)])) == "no\n"  # Ryzen + NVIDIA card
    assert ask(_drm(tmp_path / "d", [("0x1002", 16 * gib), ("0x10de", None)])) == "no\n"     # NVIDIA present: never
    assert ask(tmp_path / "empty") == "no\n"
    assert 'hw_amd_card /sys' in (HERE / "install.sh").read_text()


def test_install_bat_warns_before_the_amd_download_when_only_an_unsupported_chip_is_there():
    # A Ryzen 5 5600G (Radeon Vega chip, not supported by ROCm on Windows) chose option 4: several GB were to be
    # downloaded for PyTorch to see nothing. The adapters found by Windows now give a warning first, with option 3.
    bat = (HERE / "install.bat").read_text()
    sub = bat[bat.index("\n:hw_other\n"):bat.index("\n:ask_continue\n")]
    assert 'set "HW_AMD_CARD=!HW_N!"' in sub
    assert 'set "HW_AMD_AI_CHIP=!HW_N!"' in sub          # Ryzen AI chips (Radeon 8x0M, 8x00S): supported
    assert 'set "HW_AMD_CHIP=!HW_N!"' in sub             # other Ryzen chips (Vega, 680M, 780M...): not supported
    assert '/c:"Radeon.* 8[0-9]0M" /c:"Radeon.* 8[0-9][0-9]0S"' in sub
    amd = bat[bat.index("\n:opt_amd\n"):bat.index("\n:opt_intel\n")]
    warn = amd.index("if defined HW_AMD_CARD goto :amd_seen")
    assert warn < amd.index("call :ask_continue")
    assert "option 3" in amd[warn:amd.index("call :ask_continue")]
    # Never asked when an NVIDIA card was found (the detection loop does not run then).
    assert "if defined HW_GPU_NAME goto :hw_other_done" in bat


def test_install_sh_warns_before_the_amd_download_without_an_amd_card():
    install = (HERE / "install.sh").read_text()
    option = install[install.index("  4)\n    # AMD (ROCm)"):]
    option = option[:option.index("    ;;")]
    assert "hw_amd_card /sys" in option and "option 3" in option
    assert option.index("hw_amd_card /sys") < option.index('read -p "Continuer')


def test_amd_warning_offers_the_processor_option_without_restarting():
    # After the warning (unsupported chip or no AMD adapter), the default answer switches to option 3 in place.
    bat = (HERE / "install.bat").read_text()
    amd = bat[bat.index("\n:opt_amd\n"):bat.index("\n:opt_intel\n")]
    warn = amd[amd.index("if defined HW_AMD_CARD goto :amd_seen"):amd.index("\n:amd_seen")]
    assert 'set /p "AMD_NEXT=' in warn
    assert 'if "!AMD_NEXT!"=="" goto :opt_cpu' in warn and 'if "!AMD_NEXT!"=="3" goto :opt_cpu' in warn
    assert 'if /i "!AMD_NEXT!"=="o" goto :amd_go' in warn
    assert "exit /b 1" in warn
    assert "relancez install.bat" not in warn
    go = amd[amd.index(":amd_go"):]
    assert go.index(":amd_go") < go.index('set "CUDA_VERSION=rocm"')
    install = (HERE / "install.sh").read_text()
    option = install[install.index("  4)\n    # AMD (ROCm)"):]
    option = option[:option.index("\n    ;;")]
    assert 'CUDA_VERSION="cpu"; CUDA_NAME="CPU only"' in option
    assert "relancez ./install.sh" not in option


def test_amd_and_intel_run_without_int8_compression():
    # The engine turns int8 weight compression on by default up to 16 GB; it was only ever run on NVIDIA.
    assert bash('unset ACESTEP_QUANTIZATION; hw_backend_env rocm; echo "$ACESTEP_QUANTIZATION"') == "none\n"
    assert bash('unset ACESTEP_QUANTIZATION; hw_backend_env xpu; echo "$ACESTEP_QUANTIZATION"') == "none\n"
    assert bash('ACESTEP_QUANTIZATION=int8_weight_only; hw_backend_env rocm; echo "$ACESTEP_QUANTIZATION"') == "int8_weight_only\n"
    assert bash('unset ACESTEP_QUANTIZATION; hw_backend_env cuda; echo "[${ACESTEP_QUANTIZATION:-}]"') == "[]\n"
    run_bat = (HERE / "run.bat").read_text()
    xpu = run_bat[run_bat.index('if /i "!HW_GPU_BACKEND!"=="xpu" ('):]
    xpu = xpu[:xpu.index("\n)")]
    assert 'if not defined ACESTEP_QUANTIZATION set "ACESTEP_QUANTIZATION=none"' in xpu


def test_install_sh_describes_the_amd_or_intel_card_even_beside_an_nvidia_one():
    # A laptop with an Intel chip and an RTX, Intel option chosen: nvidia-smi names the RTX, but the engine runs on Intel.
    install = (HERE / "install.sh").read_text()
    start = install.index("        rocm|xpu)\n            ")
    branch = install[start:install.index("            ;;", start)]
    assert '[ -n "$HW_GPU_NAME" ] ||' not in branch
    assert 'HW_GPU_NAME=$(hw_torch_gpu_name "$HW_PROFILE_TORCH_GPU")' in branch
    assert 'HW_PROFILE_VRAM_MIB="$HW_PROFILE_TORCH_MIB"' in branch
    assert 'HW_COMPUTE_CAP=""' in branch


def test_trademark_marks_are_removed_whole_from_the_torch_card_name():
    out = bash("""hw_torch_gpu_name "$(printf '16368 Intel(R) Arc(TM) Graphics\\n')" """)
    assert out == "Intel Arc Graphics\n"


# --- The DiT from ACE-Step-1.5/.env: ACESTEP_CONFIG_PATH (the engine's own name, the one .env.example documents) counts too ----

def test_engine_config_path_chooses_the_dit_when_default_model_is_not_given(tmp_path):
    env = tmp_path / ".env"
    env.write_text("ACESTEP_CONFIG_PATH=acestep-v15-xl-merge-sft-turbo\n")
    out = bash(f'STUDIO_LAUNCH_ENV=" PATH "; DEFAULT_MODEL=acestep-v15-xl-turbo-bf16; ACESTEP_CONFIG_PATH=acestep-v15-xl-merge-sft-turbo; '
               f'hw_dit_from_config_path "{env}"; echo "dit=$DEFAULT_MODEL"')
    assert out.splitlines()[-1] == "dit=acestep-v15-xl-merge-sft-turbo"


def test_default_model_in_the_env_or_at_launch_still_wins(tmp_path):
    env = tmp_path / ".env"
    env.write_text("DEFAULT_MODEL=acestep-v15-xl-base\nACESTEP_CONFIG_PATH=acestep-v15-xl-merge-sft-turbo\n")
    out = bash(f'STUDIO_LAUNCH_ENV=" PATH "; DEFAULT_MODEL=acestep-v15-xl-base; ACESTEP_CONFIG_PATH=acestep-v15-xl-merge-sft-turbo; '
               f'hw_dit_from_config_path "{env}"; echo "dit=$DEFAULT_MODEL"')
    assert out.splitlines()[-1] == "dit=acestep-v15-xl-base"
    env.write_text("ACESTEP_CONFIG_PATH=acestep-v15-xl-merge-sft-turbo\n")
    out = bash(f'STUDIO_LAUNCH_ENV=" PATH DEFAULT_MODEL "; DEFAULT_MODEL=acestep-v15-turbo; ACESTEP_CONFIG_PATH=acestep-v15-xl-merge-sft-turbo; '
               f'hw_dit_from_config_path "{env}"; echo "dit=$DEFAULT_MODEL"')
    assert out.splitlines()[-1] == "dit=acestep-v15-turbo"


def test_nothing_changes_without_config_path(tmp_path):
    env = tmp_path / ".env"
    env.write_text("ACESTEP_LM_MODEL_PATH=acestep-5Hz-lm-1.7B\n")
    out = bash(f'STUDIO_LAUNCH_ENV=" PATH "; DEFAULT_MODEL=acestep-v15-xl-turbo-bf16; unset ACESTEP_CONFIG_PATH; '
               f'hw_dit_from_config_path "{env}"; echo "dit=$DEFAULT_MODEL"')
    assert out == "dit=acestep-v15-xl-turbo-bf16\n"


def test_both_launchers_apply_it_after_reading_the_engine_env():
    run = (HERE / "run.sh").read_text()
    assert run.index('hw_dit_from_config_path "$SCRIPT_DIR/ACE-Step-1.5/.env"') > run.index('source "$SCRIPT_DIR/ACE-Step-1.5/.env"')
    bat = (HERE / "run.bat").read_text()
    env_read = bat.index('for /f "usebackq tokens=1,* delims==" %%a in ("%SCRIPT_DIR%ACE-Step-1.5\\.env")')
    rule = bat.index('set "DEFAULT_MODEL=!ACESTEP_CONFIG_PATH!"')
    assert rule > env_read
    assert 'findstr /b /i /l /c:"DEFAULT_MODEL="' in bat
