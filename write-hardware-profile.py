#!/usr/bin/env python3
"""Ecrit hardware_profile.env : modele par defaut selon la VRAM (equivalent Windows du bloc de install.sh).

Lu par run.bat (variables HW_*) et par le serveur (download-tracker). Fichier propre a la machine,
ignore par git. Sans argument. Detecte tout seul : nvidia-smi (GPU 0), cuda_version.txt (ecrit par
install.bat : "cpu" = mode processeur), PyTorch (VRAM telle que la voit le moteur, nom de la carte sans nvidia-smi).

Type de carte (HW_GPU_BACKEND) : cuda (NVIDIA), rocm (AMD : PyTorch ROCm repond a torch.cuda et donne
torch.version.hip), xpu (Intel, torch.xpu) ou cpu. NVIDIA passe en premier. Le mode flux et le choix normal / flux
restent reserves a NVIDIA. --backend affiche le type et n'ecrit rien ; --torch-gpu affiche la VRAM (Mio) et le nom
vus par PyTorch (pour install.sh), code 1 sans carte ; --integrated affiche 1 pour une puce AMD ou Intel integree
au processeur (HW_GPU_INTEGRATED=1 : memoire partagee, jamais le modele XL par defaut), 0 sinon.

Memes regles que install.sh :
  - palier ACE-Step : seuils exacts de acestep/gpu_config.py::get_gpu_tier ;
  - modele : XL Turbo BF16 si la VRAM NOMINALE (arrondie, d'apres nvidia-smi) est >= 8 Go,
    sinon le DiT 2B turbo ; aucun modele de langage aux paliers 1 et 2 ;
  - mode processeur : delai de generation porte a 3600 s ;
  - petite carte (3 Gio ou moins) : mode « stream » (voir small_gpu_stream.py), delai porte a 1800 s ;
    STUDIO_SMALL_GPU=off le desactive.
  - carte de plus de 3 Gio et de 8 Go au plus (Turing ou plus recente) : le choix « normal » ou « flux » existe (cle
    HW_MODE_PREF, gardee d'un lancement a l'autre) :
        --can-choose       code 0 si la carte a ce choix (rien d'ecrit)
        --get-mode         affiche le choix enregistre (normal, stream, ou rien)
        --set-mode <m>     enregistre normal ou stream (flux) et reecrit le profil
"""
import os
import re
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
# Sous Windows le Studio utilise le depot complet ; le prefixe fait partie du nom (voir run.bat).
XL_MODEL = "marcorez8/acestep-v15-xl-turbo-bf16"
SMALL_MODEL = "acestep-v15-turbo"
STREAM_MAX_MIB = 3072  # memes seuil que install.sh
# Reglages du moteur pour le mode flux sur une carte de 4 a 8 Go (mesures sur une RTX 5060 8 Go, voir TROUBLESHOOTING §60).
MID_STREAM = [
    ("HW_STREAM_COMPUTE", "bfloat16"),
    ("HW_STREAM_RESIDENT", "auto"),
    ("HW_STREAM_RESERVE_GB", "1.5"),
    ("HW_LM_CUDA_GRAPH", "1"),
]
PROFILE = os.path.join(ROOT, "hardware_profile.env")


def smi(fields):
    exe = shutil.which("nvidia-smi")
    if not exe:
        return None
    try:
        out = subprocess.run(
            [exe, "--query-gpu=" + fields, "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=20,
        )
    except Exception:
        return None
    if out.returncode != 0:
        return None
    lines = [l for l in out.stdout.splitlines() if l.strip()]
    if not lines:
        return None
    return [p.strip() for p in lines[0].split(",")]


def ace_tier(mib):
    g = mib / 1024.0
    if g <= 4: return "1"
    if g <= 6: return "2"
    if g <= 8: return "3"
    if g <= 12: return "4"
    if g < 15.5: return "5"
    if g < 20: return "6a"
    if g <= 24: return "6b"
    return "unlimited"


def vram_class(mib):
    return int(mib / 1024.0 + 0.5)


def recommended_lm(tier):
    return {"1": "aucun", "2": "aucun", "3": "0.6B", "4": "0.6B",
            "5": "1.7B", "6a": "1.7B", "6b": "1.7B"}.get(tier, "4B")


def read_cuda_version():
    try:
        with open(os.path.join(ROOT, "cuda_version.txt"), encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def _torch_device():
    """(kind, torch device module) of the card PyTorch sees: NVIDIA first, then AMD (a ROCm build answers torch.cuda and
    sets torch.version.hip), then Intel (torch.xpu). ('cpu', None) without a card or without PyTorch."""
    try:
        import torch
        if torch.cuda.is_available():
            return ("rocm" if getattr(torch.version, "hip", None) else "cuda"), torch.cuda
        xpu = getattr(torch, "xpu", None)
        if xpu is not None and xpu.is_available():
            return "xpu", xpu
    except Exception:
        pass
    return "cpu", None


def gpu_backend():
    """cuda, rocm, xpu or cpu."""
    return _torch_device()[0]


def torch_gpu():
    """(name, total memory in MiB) of the card as PyTorch sees it, or None."""
    _, dev = _torch_device()
    if dev is None:
        return None
    try:
        mib = int(dev.get_device_properties(0).total_memory // (1024 * 1024))
    except Exception:
        return None
    try:
        name = str(dev.get_device_name(0))
    except Exception:
        name = ""
    return name, mib


# Puce graphique integree au processeur, d'apres son nom quand PyTorch ne le dit pas :
#   AMD : « AMD Radeon Graphics », « Radeon 780M », « Radeon 8060S » (les cartes s'appellent « Radeon RX ... ») ;
#   Intel : tout sauf une carte dediee (« Arc A770 », « Arc A370M », « Arc B580 », « Arc Pro B60 », « Data Center GPU ») ;
#   « Arc Graphics », « Arc 140V » et « Arc B390 » (Core Ultra serie 3) sont les puces des processeurs Core Ultra.
_AMD_INTEGRATED = re.compile(r"Radeon(\(TM\))?( Graphics|\s+\d{3,4}[MS]\b)", re.I)
_INTEL_DISCRETE = re.compile(r"Arc(\(TM\))?\s+(Pro\s+)?[AB]\d{2,3}M?\b|Data Center GPU", re.I)
_INTEL_INTEGRATED_B = re.compile(r"Arc(\(TM\))?\s+B3\d0\b", re.I)


def is_integrated(backend, name, props=None):
    """Puce integree (memoire prise sur la RAM) : jamais pour NVIDIA ; sinon ce que dit PyTorch (torch.xpu :
    is_integrated_gpu, un booleen ; torch.cuda sous ROCm : is_integrated, un entier), a defaut le nom."""
    if backend not in ("rocm", "xpu"):
        return False
    for attr in ("is_integrated_gpu", "is_integrated"):
        flag = getattr(props, attr, None) if props is not None else None
        if isinstance(flag, (bool, int)):
            return bool(flag)
    name = name or ""
    if backend == "rocm":
        return bool(_AMD_INTEGRATED.search(name)) and "RX" not in name
    if _INTEL_INTEGRATED_B.search(name):
        return True
    return not _INTEL_DISCRETE.search(name)


def torch_integrated():
    """True si PyTorch voit une puce AMD ou Intel integree au processeur."""
    backend, dev = _torch_device()
    if dev is None:
        return False
    try:
        props = dev.get_device_properties(0)
    except Exception:
        props = None
    try:
        name = str(dev.get_device_name(0))
    except Exception:
        name = ""
    return is_integrated(backend, name, props)


def torch_vram_mib():
    gpu = torch_gpu()
    return gpu[1] if gpu else None


def clean_name(name):
    # Le profil est lu par run.bat : jeu de caracteres restreint, aucune metacaractere cmd. Les marques "(R)", "(TM)"
    # et "(C)" sont retirees en entier : PyTorch nomme les puces Intel "Intel(R) Arc(TM) Graphics".
    name = re.sub(r"\s*\((?:R|TM|C)\)", "", name, flags=re.IGNORECASE)
    return re.sub(r"[^A-Za-z0-9 ._+-]", "", name).strip()


def saved_pref():
    """Le choix « normal » / « stream » deja enregistre dans le profil, ou ''."""
    try:
        with open(PROFILE, encoding="utf-8") as f:
            for line in f:
                m = re.match(r'\s*HW_MODE_PREF=["\']?([a-z]+)', line)
                if m and m.group(1) in ("normal", "stream"):
                    return m.group(1)
    except OSError:
        pass
    return ""


def choice_possible(cpu_mode, ref_mib, cls, cc):
    """Plus de 3 Gio, 8 Go au plus, calcul bf16 natif (Turing, compute capability 7.5, ou plus recente)."""
    if cpu_mode or ref_mib <= STREAM_MAX_MIB or cls > 8:
        return False
    try:
        return float(cc) >= 7.5
    except ValueError:
        return False


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    set_pref = ""
    query = ""
    if "--set-mode" in argv:
        i = argv.index("--set-mode")
        value = argv[i + 1].lower() if i + 1 < len(argv) else ""
        set_pref = {"normal": "normal", "stream": "stream", "flux": "stream"}.get(value, "")
        if not set_pref:
            print("  --set-mode : normal ou flux attendu.")
            return 2
    elif "--can-choose" in argv:
        query = "can"
    elif "--get-mode" in argv:
        print(saved_pref())
        return 0
    elif "--backend" in argv:
        print(gpu_backend())
        return 0
    elif "--integrated" in argv:
        print("1" if torch_integrated() else "0")
        return 0
    elif "--torch-gpu" in argv:
        gpu = torch_gpu()
        if not gpu:
            return 1
        print("%d %s" % (gpu[1], clean_name(gpu[0])))
        return 0
    cuda = read_cuda_version()
    info = smi("name,memory.total,compute_cap")
    name = ""
    smi_mib = 0
    cc = ""
    if info and len(info) >= 2:
        name = clean_name(info[0])
        try:
            smi_mib = int(float(info[1]))
        except ValueError:
            smi_mib = 0
        cc = info[2] if len(info) > 2 else ""

    torch_backend = gpu_backend()
    # AMD or Intel install on a PC that also has an NVIDIA card: the engine runs on the card the install was made for.
    # nvidia-smi then describes the other card, so its name, memory and compute capability are left out.
    other_card = cuda in ("rocm", "xpu") and torch_backend == cuda
    if other_card:
        info = None
        name = ""
        smi_mib = 0
        cc = ""
    # Mode processeur : meme regle qu'avant (cuda_version.txt, sinon PyTorch ne voit aucune carte), quoi que dise nvidia-smi.
    if cuda:
        cpu_mode = cuda == "cpu"
    else:
        cpu_mode = torch_backend == "cpu"
    # Installation AMD ou Intel dont PyTorch ne voit pas la carte : le moteur tournera sur le processeur. Mode processeur
    # (delai de 3600 s, sans quoi tout morceau de plus de 40 s environ depasse le delai d'une carte), type garde.
    stack_without_card = cuda in ("rocm", "xpu") and torch_backend == "cpu" and not info
    if stack_without_card:
        cpu_mode = True
        backend = cuda
    elif cpu_mode:
        backend = "cpu"
    elif other_card:
        backend = cuda
    elif info:
        backend = "cuda"
    elif torch_backend != "cpu":
        backend = torch_backend
    else:
        # Installation pour carte que PyTorch ne voit pas : le type vient de l'installation.
        backend = cuda if cuda in ("rocm", "xpu") else "cuda"
    if backend in ("rocm", "xpu"):
        # Sans nvidia-smi : le nom de la carte AMD ou Intel vient de PyTorch (NVIDIA garde l'ancien comportement).
        gpu = torch_gpu()
        if gpu:
            name = clean_name(gpu[0])

    torch_mib = None
    if cpu_mode:
        vram_mib = 0
    else:
        vram_mib = smi_mib
        torch_mib = torch_vram_mib()
        if vram_mib == 0 and torch_mib:
            vram_mib = torch_mib
    tier = ace_tier(torch_mib if torch_mib else vram_mib)
    cls = vram_class(vram_mib)
    # Puce integree : sa « memoire » est de la RAM partagee (taille selon le BIOS et le pilote), jamais le XL par defaut.
    integrated = not cpu_mode and torch_integrated()
    model = XL_MODEL if cls >= 8 and not integrated else SMALL_MODEL
    init_llm = "false" if tier in ("1", "2") else "true"
    stream_ref = torch_mib if torch_mib else vram_mib
    stream_mode = (not cpu_mode and backend == "cuda" and os.environ.get("STUDIO_SMALL_GPU", "auto").lower() != "off"
                   and 0 < stream_ref <= STREAM_MAX_MIB)
    mode = "cpu" if cpu_mode else ("stream" if stream_mode else "gpu")
    timeout = "3600" if cpu_mode else ("1800" if stream_mode else "")
    # Flux et choix normal / flux : NVIDIA seulement (jamais essayes sur AMD ni Intel).
    can_choose = backend == "cuda" and choice_possible(cpu_mode, stream_ref, cls, cc)
    if query == "can":
        return 0 if can_choose else 1
    pref = ""
    if can_choose:
        pref = set_pref or saved_pref()
        if pref == "stream":
            mode = "stream"
    elif set_pref:
        print("  Le choix normal / flux n'existe que pour une carte NVIDIA de plus de 3 Go et de 8 Go au plus (Turing ou plus recente).")

    lines = [
        "# Profil materiel - genere par install.bat ou run.bat. Ne pas editer : relancer install.bat.",
        "# Pour imposer un autre modele : definir DEFAULT_MODEL dans l'environnement ou dans ACE-Step-1.5\\.env.",
        "HW_GPU_NAME=" + (name or "aucun GPU NVIDIA"),
        "HW_GPU_BACKEND=" + backend,
        "HW_GPU_INTEGRATED=" + ("1" if integrated else ""),
        "HW_MODE=" + mode,
        "HW_GENERATION_TIMEOUT=" + timeout,
        "HW_VRAM_MIB=" + str(vram_mib),
        "HW_VRAM_TORCH_MIB=" + (str(torch_mib) if torch_mib else ""),
        "HW_VRAM_CLASS_GB=" + str(cls),
        "HW_COMPUTE_CAP=" + cc,
        "HW_ACE_TIER=" + tier,
        "HW_DEFAULT_MODEL=" + model,
        "HW_INIT_LLM=" + init_llm,
        "HW_ACE_RECOMMENDED_LM=" + recommended_lm(tier),
    ]
    if pref:
        lines.append("HW_MODE_PREF=" + pref)
    if pref == "stream":
        lines.extend(k + "=" + v for k, v in MID_STREAM)
    # Les cles vides sont omises : run.bat lit le fichier avec "for /f", qui ne definit pas la valeur
    # d'une cle sans contenu (et laisserait un texte parasite a la place).
    lines = [l for l in lines if l.startswith("#") or not l.endswith("=")]
    with open(os.path.join(ROOT, "hardware_profile.env"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")

    if cpu_mode:
        print("  Profil materiel : mode processeur, palier ACE-Step %s." % tier)
    elif mode == "stream" and not stream_mode:
        print("  Profil materiel : %s, %d Go de VRAM : mode flux choisi (DiT bloc par bloc, calcul en bf16)." % (name or "GPU", cls))
    elif stream_mode:
        print("  Profil materiel : %s, petite carte (%d Mio) : mode flux (DiT bloc par bloc, audio decode par la carte)." % (name or "GPU", stream_ref))
        print("  Les LoRA ne sont pas pris en charge dans ce mode. STUDIO_SMALL_GPU=off pour le desactiver.")
    elif integrated:
        print("  Profil materiel : %s, puce integree au processeur (%d Go de memoire partagee) : modele XL non choisi par defaut." % (name or "GPU", cls))
    else:
        print("  Profil materiel : %s, %d Go de VRAM, palier ACE-Step %s." % (name or "GPU", cls, tier))
    print("  Modele par defaut : %s, modele de langage : %s." % (model, "active" if init_llm == "true" else "desactive"))
    if cpu_mode:
        print("  Delai de generation porte a 3600 s (le processeur met environ 4 a 5 fois la duree de l'audio sur un Ryzen 5 5600G, jusqu'a 15 fois sur un processeur de portable).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
