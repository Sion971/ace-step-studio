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
