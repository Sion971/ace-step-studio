# AMD (ROCm) and Intel (XPU) cards: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** an AMD or Intel card can run the Studio itself, not only the engine's own Gradio page. This is published as experimental.

**Architecture:** this is done in two parts.
- **Part A** can be tested here. Without NVIDIA, nothing breaks and the card is recognised:
  - the hardware profile records the kind of card (`HW_GPU_BACKEND`);
  - NVIDIA-only features stay off on other cards;
  - the system panel shows the card from the profile.
- **Part B** cannot be tested here. The installers get an AMD or Intel option that uses the engine's own requirement files (`requirements-rocm-linux.txt`, `requirements-xpu.txt`) instead of rewriting them. It is marked experimental and comes with a call for testers.

**Tech Stack:** Python (`write-hardware-profile.py`, pytest), bash (`install.sh`, `hardware-mode.sh`), Windows batch (`install.bat`, `run.bat`), Express/TypeScript (vitest).

**Spec:** the conversation of 2026-12-11. The verified facts are in "Facts checked in the code" below.

## Facts checked in the code (2026-12-11)
- **The engine finds the card by itself.** `acestep/gpu_config.py` and `llm_inference.py` check CUDA, then `torch.xpu`. ROCm builds of PyTorch answer `torch.cuda.is_available()` and set `torch.version.hip`.
- **The engine already copes without torchcodec.** The ROCm and XPU requirement files leave torchcodec out. Export goes through libsndfile or ffmpeg (`audio_utils.py`, `audio_ffmpeg_export.py`), and `training/.../audio_io.py` falls back to soundfile.
- **The installers send AMD and Intel users away today:**
  - `install.sh` option 4 prints "not handled" and points to `./start_gradio_ui_rocm.sh`;
  - `install.bat` points to `start_gradio_ui_rocm.bat`, or `setup_xpu.bat` then `start_gradio_ui_xpu.bat`.
  - Their comments give the reason: ROCm wheels depend on the exact card, and pip has a known bug with them on AMD. The engine's own scripts stay the reference.
- **Two profile writers exist.** Linux builds it inline in `install.sh` (around lines 850–945, with functions in `hardware-mode.sh`). Windows uses `write-hardware-profile.py`, called by `install.bat` and `run.bat`. Both read `nvidia-smi`, then measure the card with `torch.cuda.get_device_properties(0)`.
- **Risk:** a small AMD card (3 GiB or less) would get `HW_MODE=stream` today. The flux mode was only ever run on NVIDIA.
- **The server degrades already.** `/system-info` (`routes/generate.ts`) shows "N/A" and retries `nvidia-smi` once a minute. The video export falls back from NVENC to x264 (`render-video.ts`). `services/hardware-mode.ts` already reads `hardware_profile.env`.
- **Python versions** (engine files): AMD on Windows requires Python 3.12. `requirements-rocm.txt` and `start_gradio_ui_rocm.bat` say that AMD ROCm 7.2 only publishes 3.12 wheels (torch 2.9.1+rocmsdk, Windows 11, RX 6000/7000+). AMD on Linux works with 3.11 or 3.12 (`docs/en/INSTALL.md`). Both match the Studio's 3.12. Only Intel XPU recommends 3.11, and `setup_xpu.bat` only warns when it finds another version.
- **Clashes for Intel XPU on Windows:**
  - the engine asks for Python 3.11, but the Studio uses 3.12;
  - `requirements-xpu.txt` wants `torchao<0.16.0`, but `python-constraints.txt` pins `torchao==0.17.0`;
  - torch itself is not pinned.

## Global Constraints
- NVIDIA installs must behave exactly as today:
  - same profile keys and values;
  - the new `HW_GPU_BACKEND="cuda"` line is the only addition.
- The mode choice (normal or flux), the flux mode and the int8 mode stay NVIDIA-only (`HW_GPU_BACKEND=cuda`).
- `hardware_profile.env` is sourced by `run.sh` and read by `run.bat`. Values must stay in the restricted character set already used: no cmd metacharacters, and quoted in the bash file.
- Tests are written first and must fail on the old code. User-facing texts are in French, using "vous".
- No commit carries `Co-Authored-By` or `Claude-Session` lines (AGENTS.md).

## Review Focus
1. **A ROCm card measured through `torch.cuda`.** It must give `HW_GPU_BACKEND=rocm`, not `cuda`. Otherwise the flux choice or the stream mode turns on for AMD.
2. **An Intel card, or the Intel integrated graphics.** `torch.cuda` is false and `torch.xpu` is true. The card must not be taken for the processor (`HW_MODE=cpu`, timeout of 3600 s).
3. **A profile written before this change (no `HW_GPU_BACKEND`).** Missing means `cuda` when `nvidia-smi` answers, else what `HW_MODE` says. Nothing else changes.
4. **`nvidia-smi` missing but a profile present.** `/system-info` shows the card name and its total memory from the profile, with no error printed and no new call to `nvidia-smi` every 2 s.
5. **A machine with both NVIDIA and Intel integrated graphics.** NVIDIA wins: `cuda` is checked first.

---

## Part A: safe and recognised without NVIDIA (testable here)

### Task 1: the Windows profile writer knows the card's kind

**Files:**
- Modify: `write-hardware-profile.py` (`torch_vram_mib` around line 90, `main` lines 123–225, the docstring)
- Test: `write_hardware_profile_test.py` (new; imports the module by path, as `hardware_mode_test.py` reaches its scripts)

**Interfaces:**
- Produces: `gpu_backend() -> str` returning `"cuda" | "rocm" | "xpu" | "cpu"`, and `torch_gpu() -> tuple[str, int] | None` returning the name and total memory in MiB, from `torch.cuda` or `torch.xpu`.
- Produces: a new profile line `HW_GPU_BACKEND=<kind>` and a new flag, `--backend`, which prints the kind and writes nothing.
- `cuda_version.txt` can now also contain `rocm` or `xpu` (written by Part B). Read as "not the processor".

- [ ] **Step 1: write the failing tests.** Use a fake `torch` module injected through `monkeypatch.setitem(sys.modules, "torch", fake)`, with `smi` monkeypatched to return None (no NVIDIA), and write the profile into `tmp_path` (point `ROOT` at it).
  - `test_rocm_card_is_rocm_and_never_stream`: fake `torch.cuda.is_available() → True`, `torch.version.hip = "6.4"`, 2048 MiB.
    - Expect `HW_GPU_BACKEND=rocm` and `HW_MODE=gpu` (not `stream`).
    - Expect no `HW_MODE_PREF`, and `--can-choose` exits 1.
  - `test_rocm_16gb_gets_the_xl_model`: 16384 MiB. Expect `HW_DEFAULT_MODEL=marcorez8/acestep-v15-xl-turbo-bf16` and `HW_VRAM_MIB=16384`.
  - `test_intel_card_is_not_the_processor`: `torch.cuda` false, `torch.xpu.is_available() → True`, name "Intel Arc A770", 16256 MiB.
    - Expect `HW_GPU_BACKEND=xpu`, `HW_MODE=gpu`, `HW_GENERATION_TIMEOUT=` (empty) and `HW_GPU_NAME=Intel Arc A770`.
  - `test_no_card_is_cpu`: neither is available. Expect `HW_GPU_BACKEND=cpu` and `HW_MODE=cpu`.
  - `test_nvidia_unchanged`: `smi` returns `["NVIDIA GeForce RTX 5060", "8151", "12.0"]`, and fake `torch.cuda` reports 7791 MiB with no `hip`.
    - Expect the same lines as today, plus `HW_GPU_BACKEND=cuda`.
    - Compare with the output of the unmodified script, run once and kept as the expected text.
  - `test_backend_flag_prints_only`: `--backend` prints `rocm` and does not create the file.
- [ ] **Step 2:** run `python3 -m pytest write_hardware_profile_test.py -q`. Expected: FAIL. `gpu_backend` does not exist, and the Intel case gives `HW_MODE=cpu`.
- [ ] **Step 3: implement.**
  - `gpu_backend()`: `torch.cuda.is_available()` gives `rocm` if `torch.version.hip` is set, else `cuda`. Otherwise `torch.xpu.is_available()` gives `xpu`. Otherwise `cpu`.
  - `torch_gpu()`: read `get_device_name(0)` and `get_device_properties(0).total_memory` from the right module.
  - The CPU mode comes from `cuda_version.txt` when it says `cpu`, else from `gpu_backend() == "cpu"`.
  - The name and VRAM come from `torch_gpu()` when `smi` gives nothing.
  - The stream mode and `choice_possible` require `backend == "cuda"`.
  - Clean the name with the same `re.sub` as the `smi` name.
- [ ] **Step 4:** run pytest again: PASS. Then run `python3 -m pytest hardware_mode_test.py python_constraints_test.py -q`: PASS.
- [ ] **Step 5:** commit "Hardware profile: AMD and Intel cards recognised, flux kept for NVIDIA".

### Task 2: the Linux profile does the same

**Files:**
- Modify: `hardware-mode.sh` (new function `hw_gpu_backend`), `install.sh` (profile block around lines 853–945)
- Test: `hardware_mode_test.py` (new cases, in the style of the existing ones: a bash snippet that sources `hardware-mode.sh`)

**Interfaces:**
- Consumes: the `--backend` flag of Task 1. `install.sh` runs `.venv/bin/python write-hardware-profile.py --backend`, so the rule lives in one place.
- Produces: the shell function `hw_gpu_backend <python>`, which prints the kind (`cpu` if Python fails). It also produces the line `HW_GPU_BACKEND="<kind>"` in the `hardware_profile.env` written by `install.sh`.

- [ ] **Step 1: write the failing tests.**
  - `test_linux_profile_backend_from_python`: a fake python script that prints `rocm`. `hw_gpu_backend` prints `rocm`; a script that fails prints `cpu`.
  - `test_linux_stream_only_for_cuda`: extract the mode decision of `install.sh` into `hw_profile_mode <backend> <cuda_version> <ref_mib>` in `hardware-mode.sh`.
    - `rocm 0 2048` gives `gpu`.
    - `cuda cu130 2048` gives `stream`.
    - `xpu xpu 0` gives `gpu`.
    - `x cpu 0` gives `cpu`.
- [ ] **Step 2:** run `python3 -m pytest hardware_mode_test.py -q`: FAIL, the functions do not exist.
- [ ] **Step 3:** implement both functions. In `install.sh`:
  - call them;
  - measure the torch memory with `torch.cuda`, or with `torch.xpu` when the backend is `xpu`;
  - write `HW_GPU_BACKEND`.
  - `hw_mode_choice_possible` returns false unless `HW_GPU_BACKEND` is `cuda` or missing (Review Focus 3).
- [ ] **Step 4:** run pytest: PASS. Also run `bash -n install.sh hardware-mode.sh`.
- [ ] **Step 5:** commit "Linux profile: same card kinds as Windows".

### Task 3: the system panel shows the card from the profile

**Files:**
- Modify: `app/server/src/services/hardware-mode.ts` (new `readHardwareCard()`), `app/server/src/routes/generate.ts` (`/system-info`, lines ~1094–1132)
- Test: `app/server/src/routes/system-info.test.ts` (new), or the existing generate route test if one covers `/system-info`. Find it with `grep -rln "system-info" app/server/src`.

**Interfaces:**
- Produces: `readHardwareCard(): { name: string; vramGb: number; backend: 'cuda' | 'rocm' | 'xpu' | 'cpu' } | null`, from `HW_GPU_NAME`, `HW_VRAM_MIB` and `HW_GPU_BACKEND`, read from the environment first, then from the file, like `hardware-mode.ts` already does for `HW_MODE`.
- The `/system-info` JSON gains `gpu_backend`. When the GPU readings fail it uses the profile: `gpu = name`, `vram_total = vramGb`, and `vram_used`, `gpu_util` and `gpu_temp` stay 0.

- [ ] **Step 1: write the failing tests.**
  - `readGpuStats` mocked to reject, with a profile `HW_GPU_NAME="AMD Radeon RX 7800 XT"`, `HW_VRAM_MIB=16368`, `HW_GPU_BACKEND=rocm`. Expect `gpu` to equal the name, `vram_total` to be 16, and `gpu_backend` to be `rocm`.
  - The same case without a profile gives `gpu` `N/A` (unchanged).
  - With NVIDIA readings, `gpu_backend` is `cuda` and the values come from `readGpuStats`.
- [ ] **Step 2:** run `npx vitest run <test>` in `app/server`: FAIL.
- [ ] **Step 3:** implement. Read the profile once per process start. Do not read the file every 2 s.
- [ ] **Step 4:** run the test: PASS. Then run the whole server suite and `npx tsc --noEmit`.
- [ ] **Step 5:** commit "System panel: AMD and Intel cards shown from the profile".

### Task 4: NVIDIA-only features say why they are off

**Files:**
- Read first: where the client offers the flux choice, the int8 option and the GPU statistics. Find them with `grep -rn "HW_MODE\|int8\|quantiz" app/components app/server/src --include=*.ts*`.
- Modify: only what turns on for a non-NVIDIA card today.

- [ ] **Step 1:** list each NVIDIA-only control and check what a `rocm` or `xpu` profile does with it. Decision rule: if it is already hidden or ineffective, write nothing. If it is offered, write a test for "rocm profile: control disabled, with the French reason", then fix it.
- [ ] **Step 2:** commit, if anything changed.

**End of Part A.** Deliver Part A, then the user pushes it. Then run Part B.

---

## Part B: experimental installers (cannot be run here)

**Done 2026-12-11, scope (c)** (Linux AMD, Windows Intel, Windows AMD), plus a rule for integrated chips (`HW_GPU_INTEGRATED=1`, never the XL model by default), asked by the user. As built:
- Linux AMD: PyTorch 2.11.0 from `download.pytorch.org/whl/rocm7.2` (published there for 2.11, per the PyTorch 2.11 release candidate notes).
- Windows AMD: AMD's wheels from `requirements-rocm.txt`.
- Windows Intel: PyTorch 2.11.0 from `download.pytorch.org/whl/xpu`.
- No filtering of `python-constraints.txt` was needed, because it pins no torch package. Its `torchao==0.17.0` pin is kept for Intel, even though the engine's file asks for `<0.16`. Untested: watch the first reports.

Before starting, ask the user which scope he wants:
- **(a)** Linux AMD only: the simplest, since the engine has a ready-made `requirements-rocm-linux.txt`;
- **(b)** (a) plus Windows Intel XPU, which has the Python 3.11 and torchao clashes;
- **(c)** (b) plus Windows AMD (`requirements-rocm.txt`: Python 3.12 as in the Studio, torch 2.9.1+rocmsdk wheels from repo.radeon.com, Windows 11 and RX 6000/7000+ only).

### Task 5: `install.sh` option 4 installs the Studio for AMD
- **Engine venv:** install `ACE-Step-1.5/requirements-rocm-linux.txt` instead of the CUDA wheels.
- **Constraints:** use `python-constraints.txt` without its `torch*` and `torchao` lines, through a filtered copy in `$TMPDIR`.
- **Skipped:** flash-attn, nano-vllm, the NVIDIA driver check and the CUDA test (line ~521).
- **Version file:** write `rocm` to `cuda_version.txt`.
- **Tests:** `bash -n install.sh`, and a dry run of the filtering function, extracted into `hardware-mode.sh` and tested in pytest.
- **Warning:** keep the existing message about wheels that depend on the exact card, and point to the engine's `start_gradio_ui_rocm.sh` if the install fails.

### Task 6 (scope b): `install.bat` Intel option
- Same principle with `requirements-xpu.txt` and the same filtering of the constraints.
- **Python version:** the Studio installs 3.12. The engine's XPU guide recommends 3.11, but `setup_xpu.bat` only warns. Check that `download.pytorch.org/whl/xpu` has cp312 wheels before keeping 3.12.
- **Version file:** write `xpu` to `cuda_version.txt`. `run.bat` must not treat it as `cpu`.

### Task 7: documentation and call for testers
- **README:** an "AMD / Intel cards: experimental, testers wanted" section, modelled on the small-card section, with what works, what stays NVIDIA-only, and how to report (issue label `amd-intel-report`).
- **Other docs:** a line in `docs/troubleshooting/materiel.md` and a CHANGELOG entry.
