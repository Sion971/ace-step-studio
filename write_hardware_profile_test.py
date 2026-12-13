"""write-hardware-profile.py (Windows hardware profile) with AMD (ROCm) and Intel (XPU) cards.

A ROCm build of PyTorch answers torch.cuda.is_available() and sets torch.version.hip; an Intel card is seen through
torch.xpu. Before this, an Intel card was taken for the processor (HW_MODE=cpu, one hour of timeout) and a small AMD card
was put in the flux mode, which was only ever run on NVIDIA. Run: python3 -m pytest write_hardware_profile_test.py -q
"""
import importlib.util
import pathlib
import sys
import types

import pytest

SCRIPT = pathlib.Path(__file__).resolve().parent / "write-hardware-profile.py"


def load(tmp_path, monkeypatch, *, smi=None, cuda_version=None, torch=None):
    spec = importlib.util.spec_from_file_location("write_hardware_profile", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    monkeypatch.setattr(mod, "ROOT", str(tmp_path))
    monkeypatch.setattr(mod, "PROFILE", str(tmp_path / "hardware_profile.env"))
    monkeypatch.setattr(mod, "smi", lambda fields: smi)
    if cuda_version is not None:
        (tmp_path / "cuda_version.txt").write_text(cuda_version + "\n", encoding="utf-8")
    if torch is None:
        monkeypatch.setitem(sys.modules, "torch", None)  # import torch raises ImportError
    else:
        monkeypatch.setitem(sys.modules, "torch", torch)
    return mod


def fake_torch(*, cuda_mib=None, hip=None, xpu_mib=None, name="GPU", integrated=None):
    # As real PyTorch: torch.cuda (CUDA and ROCm) has is_integrated as an int; torch.xpu has is_integrated_gpu, a bool.
    def device(mib, kind="cuda"):
        props = types.SimpleNamespace(total_memory=mib * 1024 * 1024)
        if integrated is not None:
            if kind == "xpu":
                props.is_integrated_gpu = bool(integrated)
            else:
                props.is_integrated = int(integrated)
        return types.SimpleNamespace(
            is_available=lambda: True, get_device_properties=lambda i: props, get_device_name=lambda i: name)
    absent = types.SimpleNamespace(is_available=lambda: False)
    t = types.SimpleNamespace(
        cuda=device(cuda_mib) if cuda_mib else absent,
        version=types.SimpleNamespace(hip=hip),
    )
    if xpu_mib:
        t.xpu = device(xpu_mib, "xpu")
    return t


def profile(tmp_path):
    lines = (tmp_path / "hardware_profile.env").read_text(encoding="utf-8").splitlines()
    return dict(l.split("=", 1) for l in lines if l and not l.startswith("#"))


def test_rocm_card_is_rocm_and_never_stream(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, torch=fake_torch(cuda_mib=2048, hip="6.4", name="AMD Radeon RX 6400"))
    assert mod.main([]) == 0
    p = profile(tmp_path)
    assert p["HW_GPU_BACKEND"] == "rocm"
    assert p["HW_MODE"] == "gpu"
    assert "HW_MODE_PREF" not in p
    assert "HW_GENERATION_TIMEOUT" not in p
    assert mod.main(["--can-choose"]) == 1


def test_rocm_8gb_has_no_normal_or_flux_choice(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, torch=fake_torch(cuda_mib=8176, hip="6.4", name="AMD Radeon RX 7600"))
    assert mod.main(["--can-choose"]) == 1
    assert mod.main(["--set-mode", "flux"]) == 0
    p = profile(tmp_path)
    assert p["HW_MODE"] == "gpu"
    assert "HW_MODE_PREF" not in p


def test_rocm_16gb_gets_the_xl_model_and_its_name(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, torch=fake_torch(cuda_mib=16368, hip="6.4", name="AMD Radeon RX 7800 XT"))
    mod.main([])
    p = profile(tmp_path)
    assert p["HW_GPU_NAME"] == "AMD Radeon RX 7800 XT"
    assert p["HW_VRAM_MIB"] == "16368"
    assert p["HW_DEFAULT_MODEL"] == "marcorez8/acestep-v15-xl-turbo-bf16"


def test_intel_card_is_not_the_processor(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, cuda_version="xpu", torch=fake_torch(xpu_mib=16256, name="Intel(R) Arc(TM) A770"))
    mod.main([])
    p = profile(tmp_path)
    assert p["HW_GPU_BACKEND"] == "xpu"
    assert p["HW_MODE"] == "gpu"
    assert "HW_GENERATION_TIMEOUT" not in p
    assert p["HW_GPU_NAME"] == "Intel Arc A770"  # same character set as the nvidia-smi name (read by run.bat)
    assert p["HW_VRAM_TORCH_MIB"] == "16256"


def test_no_card_is_cpu(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, torch=fake_torch())
    mod.main([])
    p = profile(tmp_path)
    assert p["HW_GPU_BACKEND"] == "cpu"
    assert p["HW_MODE"] == "cpu"


def test_no_torch_and_cpu_install_is_cpu(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, cuda_version="cpu")
    mod.main([])
    assert profile(tmp_path)["HW_MODE"] == "cpu"
    assert profile(tmp_path)["HW_GPU_BACKEND"] == "cpu"


NVIDIA_BEFORE = """\
# Profil materiel - genere par install.bat ou run.bat. Ne pas editer : relancer install.bat.
# Pour imposer un autre modele : definir DEFAULT_MODEL dans l'environnement ou dans ACE-Step-1.5\\.env.
HW_GPU_NAME=NVIDIA GeForce RTX 5060
HW_MODE=gpu
HW_VRAM_MIB=8151
HW_VRAM_TORCH_MIB=7791
HW_VRAM_CLASS_GB=8
HW_COMPUTE_CAP=12.0
HW_ACE_TIER=3
HW_DEFAULT_MODEL=marcorez8/acestep-v15-xl-turbo-bf16
HW_INIT_LLM=true
HW_ACE_RECOMMENDED_LM=0.6B
"""


def test_nvidia_unchanged_but_for_the_backend_line(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, smi=["NVIDIA GeForce RTX 5060", "8151", "12.0"], cuda_version="cu130",
               torch=fake_torch(cuda_mib=7791, name="NVIDIA GeForce RTX 5060"))
    mod.main([])
    text = (tmp_path / "hardware_profile.env").read_text(encoding="utf-8")
    assert text.replace("HW_GPU_BACKEND=cuda\n", "") == NVIDIA_BEFORE
    assert "HW_GPU_BACKEND=cuda\n" in text


def test_nvidia_8gb_keeps_its_flux_choice(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, smi=["NVIDIA GeForce RTX 5060", "8151", "12.0"], cuda_version="cu130",
               torch=fake_torch(cuda_mib=7791))
    assert mod.main(["--can-choose"]) == 0
    mod.main(["--set-mode", "flux"])
    p = profile(tmp_path)
    assert p["HW_MODE"] == "stream"
    assert p["HW_MODE_PREF"] == "stream"


def test_nvidia_wins_over_intel_integrated_graphics(tmp_path, monkeypatch):
    t = fake_torch(cuda_mib=7791, xpu_mib=2048)
    mod = load(tmp_path, monkeypatch, smi=["NVIDIA GeForce RTX 5060", "8151", "12.0"], cuda_version="cu130", torch=t)
    mod.main([])
    assert profile(tmp_path)["HW_GPU_BACKEND"] == "cuda"


@pytest.mark.parametrize("torch_kw,expected", [
    (dict(cuda_mib=8176, hip="6.4"), "rocm"),
    (dict(xpu_mib=16256), "xpu"),
    (dict(cuda_mib=7791), "cuda"),
    (dict(), "cpu"),
])
def test_backend_flag_prints_only(tmp_path, monkeypatch, capsys, torch_kw, expected):
    mod = load(tmp_path, monkeypatch, torch=fake_torch(**torch_kw))
    assert mod.main(["--backend"]) == 0
    assert capsys.readouterr().out.strip() == expected
    assert not (tmp_path / "hardware_profile.env").exists()


@pytest.mark.parametrize("stack", ["rocm", "xpu"])
def test_amd_or_intel_install_whose_card_torch_cannot_see_runs_as_the_processor(tmp_path, monkeypatch, stack):
    # The installer says the Studio will run on the processor: the profile must agree (one hour of timeout, not 600 s).
    mod = load(tmp_path, monkeypatch, cuda_version=stack, torch=fake_torch())
    mod.main([])
    p = profile(tmp_path)
    assert p["HW_MODE"] == "cpu"
    assert p["HW_GENERATION_TIMEOUT"] == "3600"
    assert p["HW_GPU_BACKEND"] == stack


def test_torch_gpu_flag_prints_memory_and_name(tmp_path, monkeypatch, capsys):
    mod = load(tmp_path, monkeypatch, torch=fake_torch(xpu_mib=16256, name="Intel(R) Arc(TM) A770"))
    assert mod.main(["--torch-gpu"]) == 0
    assert capsys.readouterr().out == "16256 Intel Arc A770\n"
    assert not (tmp_path / "hardware_profile.env").exists()


def test_torch_gpu_flag_without_a_card_prints_nothing(tmp_path, monkeypatch, capsys):
    mod = load(tmp_path, monkeypatch, torch=fake_torch())
    assert mod.main(["--torch-gpu"]) == 1
    assert capsys.readouterr().out == ""


def test_no_cuda_version_file_and_torch_without_cuda_is_cpu_even_with_nvidia_smi(tmp_path, monkeypatch):
    # Old installs (or run.bat rebuilding a missing profile): the processor, as before, whatever nvidia-smi says.
    mod = load(tmp_path, monkeypatch, smi=["NVIDIA GeForce RTX 5060", "8151", "12.0"], torch=fake_torch())
    mod.main([])
    p = profile(tmp_path)
    assert p["HW_MODE"] == "cpu"
    assert p["HW_GENERATION_TIMEOUT"] == "3600"
    assert mod.main(["--can-choose"]) == 1


def test_no_cuda_version_file_small_nvidia_card_and_no_torch_is_not_stream(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, smi=["NVIDIA GeForce GTX 1050", "2048", "6.1"])
    mod.main([])
    assert profile(tmp_path)["HW_MODE"] == "cpu"


def test_nvidia_without_nvidia_smi_keeps_its_old_name(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, cuda_version="cu130", torch=fake_torch(cuda_mib=7791, name="NVIDIA GeForce RTX 5060"))
    mod.main([])
    p = profile(tmp_path)
    assert p["HW_GPU_NAME"] == "aucun GPU NVIDIA"
    assert p["HW_GPU_BACKEND"] == "cuda"


# --- Integrated graphics (AMD Ryzen APU, Intel): the memory is shared RAM, not video memory ----------------------------
# The memory PyTorch reports for such a chip depends on the BIOS and on the share of RAM the driver allows (about half by
# default with ROCm): a 32 GB PC could look like a 16 GB card and get the XL model. Integrated: never the XL model by
# default, and the profile says so (HW_GPU_INTEGRATED=1).

@pytest.mark.parametrize("torch_kw", [
    dict(cuda_mib=16384, hip="7.2", name="AMD Radeon Graphics", integrated=True),
    dict(cuda_mib=16384, hip="7.2", name="AMD Radeon 780M Graphics"),             # no attribute: the name tells
    dict(cuda_mib=65536, hip="7.2", name="AMD Radeon 8060S Graphics"),
    dict(xpu_mib=16384, name="Intel(R) Arc(TM) Graphics"),                         # Meteor Lake chip
    dict(xpu_mib=16384, name="Intel(R) Arc(TM) 140V GPU (16GB)"),                  # Lunar Lake chip
    dict(xpu_mib=8192, name="Intel(R) Iris(R) Xe Graphics"),
])
def test_integrated_chip_never_gets_the_xl_model(tmp_path, monkeypatch, torch_kw):
    mod = load(tmp_path, monkeypatch, torch=fake_torch(**torch_kw))
    mod.main([])
    p = profile(tmp_path)
    assert p["HW_GPU_INTEGRATED"] == "1"
    assert p["HW_DEFAULT_MODEL"] == "acestep-v15-turbo"
    assert p["HW_MODE"] == "gpu"


@pytest.mark.parametrize("torch_kw", [
    dict(cuda_mib=16368, hip="7.2", name="AMD Radeon RX 7800 XT"),
    dict(cuda_mib=16368, hip="7.2", name="AMD Radeon RX 7800 XT", integrated=False),
    dict(xpu_mib=16256, name="Intel(R) Arc(TM) A770 Graphics"),
    dict(xpu_mib=12288, name="Intel(R) Arc(TM) B580 Graphics"),
])
def test_discrete_card_is_not_integrated(tmp_path, monkeypatch, torch_kw):
    mod = load(tmp_path, monkeypatch, torch=fake_torch(**torch_kw))
    mod.main([])
    p = profile(tmp_path)
    assert "HW_GPU_INTEGRATED" not in p
    assert p["HW_DEFAULT_MODEL"] == "marcorez8/acestep-v15-xl-turbo-bf16"


def test_the_attribute_wins_over_the_name(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, torch=fake_torch(cuda_mib=16384, hip="7.2", name="AMD Radeon 780M Graphics", integrated=False))
    mod.main([])
    assert "HW_GPU_INTEGRATED" not in profile(tmp_path)


def test_nvidia_is_never_marked_integrated(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, smi=["NVIDIA GeForce RTX 5060", "8151", "12.0"], cuda_version="cu130",
               torch=fake_torch(cuda_mib=7791, integrated=True))
    mod.main([])
    assert "HW_GPU_INTEGRATED" not in profile(tmp_path)


def test_integrated_flag_for_install_sh(tmp_path, monkeypatch, capsys):
    mod = load(tmp_path, monkeypatch, torch=fake_torch(cuda_mib=16384, hip="7.2", name="AMD Radeon 780M Graphics"))
    assert mod.main(["--integrated"]) == 0
    assert capsys.readouterr().out == "1\n"
    mod = load(tmp_path, monkeypatch, torch=fake_torch(cuda_mib=16368, hip="7.2", name="AMD Radeon RX 7800 XT"))
    assert mod.main(["--integrated"]) == 0
    assert capsys.readouterr().out == "0\n"


def test_intel_attribute_wins_over_the_name(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, torch=fake_torch(xpu_mib=16384, name="Intel(R) Arc(TM) Graphics", integrated=False))
    mod.main([])
    assert "HW_GPU_INTEGRATED" not in profile(tmp_path)


@pytest.mark.parametrize("name,integrated", [
    ("Intel(R) Arc(TM) B390 GPU", True),          # Core Ultra series 3 (Panther Lake) chip
    ("Intel(R) Arc(TM) A370M Graphics", False),   # laptop card
    ("Intel(R) Arc(TM) A770M Graphics", False),
    ("Intel(R) Arc(TM) Pro A60M Graphics", False),
    ("Intel(R) Data Center GPU Max 1550", False),
    ("Intel(R) Arc(TM) Pro B60 Graphics", False),
])
def test_intel_names_without_the_attribute(tmp_path, monkeypatch, name, integrated):
    mod = load(tmp_path, monkeypatch, torch=fake_torch(xpu_mib=12288, name=name))
    mod.main([])
    assert ("HW_GPU_INTEGRATED" in profile(tmp_path)) is integrated


# An AMD or Intel install on a PC that also has an NVIDIA card (a laptop with an Intel chip and an RTX, a desktop with two
# cards): the engine runs on the card the install was made for, so the profile describes that card, not the NVIDIA one.
def test_intel_install_beside_an_nvidia_card_is_intel(tmp_path, monkeypatch):
    t = fake_torch(xpu_mib=16256, name="Intel(R) Arc(TM) B580 Graphics")
    mod = load(tmp_path, monkeypatch, smi=["NVIDIA GeForce RTX 4060 Laptop GPU", "8188", "8.9"], cuda_version="xpu", torch=t)
    mod.main([])
    p = profile(tmp_path)
    assert p["HW_GPU_BACKEND"] == "xpu"
    assert "NVIDIA" not in p["HW_GPU_NAME"] and "B580" in p["HW_GPU_NAME"]
    assert p["HW_VRAM_MIB"] == "16256"
    assert p.get("HW_COMPUTE_CAP", "") == ""
    assert p["HW_MODE"] == "gpu"
    assert mod.main(["--can-choose"]) == 1


def test_amd_install_beside_an_nvidia_card_is_amd(tmp_path, monkeypatch):
    t = fake_torch(cuda_mib=16368, hip="6.4", name="AMD Radeon RX 7800 XT")
    mod = load(tmp_path, monkeypatch, smi=["NVIDIA GeForce GTX 1650", "4096", "7.5"], cuda_version="rocm", torch=t)
    mod.main([])
    p = profile(tmp_path)
    assert p["HW_GPU_BACKEND"] == "rocm"
    assert "Radeon RX 7800" in p["HW_GPU_NAME"]
    assert p["HW_VRAM_MIB"] == "16368"


def test_trademark_marks_are_removed_whole_from_a_card_name(tmp_path, monkeypatch):
    # PyTorch names Intel chips "Intel(R) Arc(TM) Graphics": dropping only the brackets gave "IntelR ArcTM Graphics".
    clean = load(tmp_path, monkeypatch).clean_name
    assert clean("Intel(R) Arc(TM) Graphics") == "Intel Arc Graphics"
    assert clean("AMD Radeon(TM) 780M (c)") == "AMD Radeon 780M"
    assert clean("NVIDIA GeForce RTX 5060") == "NVIDIA GeForce RTX 5060"
