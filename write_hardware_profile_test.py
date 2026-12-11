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


def fake_torch(*, cuda_mib=None, hip=None, xpu_mib=None, name="GPU"):
    def device(mib):
        props = types.SimpleNamespace(total_memory=mib * 1024 * 1024)
        return types.SimpleNamespace(
            is_available=lambda: True, get_device_properties=lambda i: props, get_device_name=lambda i: name)
    absent = types.SimpleNamespace(is_available=lambda: False)
    t = types.SimpleNamespace(
        cuda=device(cuda_mib) if cuda_mib else absent,
        version=types.SimpleNamespace(hip=hip),
    )
    if xpu_mib:
        t.xpu = device(xpu_mib)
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
    assert p["HW_GPU_NAME"] == "IntelR ArcTM A770"  # same character set as the nvidia-smi name (read by run.bat)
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


def test_rocm_install_whose_card_torch_cannot_see_stays_a_card_install(tmp_path, monkeypatch):
    mod = load(tmp_path, monkeypatch, cuda_version="rocm", torch=fake_torch())
    mod.main([])
    p = profile(tmp_path)
    assert p["HW_MODE"] == "gpu"
    assert p["HW_GPU_BACKEND"] == "rocm"


def test_torch_gpu_flag_prints_memory_and_name(tmp_path, monkeypatch, capsys):
    mod = load(tmp_path, monkeypatch, torch=fake_torch(xpu_mib=16256, name="Intel(R) Arc(TM) A770"))
    assert mod.main(["--torch-gpu"]) == 0
    assert capsys.readouterr().out == "16256 IntelR ArcTM A770\n"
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
