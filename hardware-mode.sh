#!/usr/bin/env bash
# =============================================================================
#  Choix « normal » ou « flux » pour une carte NVIDIA de 4 a 8 Go (Linux), et type de carte (NVIDIA, AMD, Intel).
#
#  Source par install.sh et run.sh. Les cartes de 3 Go ou moins passent toutes seules en mode flux et les cartes de plus de 8 Go
#  restent en mode normal : seul l'entre-deux (plus de 3 Go, 8 Go au plus, Turing ou plus recente pour le calcul bf16) a le choix.
#
#  Le choix est ecrit dans hardware_profile.env (cle HW_MODE_PREF) avec les reglages du mode flux pour une telle carte, que run.sh
#  transmet au moteur (ACESTEP_STREAM_COMPUTE, ACESTEP_STREAM_RESIDENT, ACESTEP_STREAM_RESERVE_GB, ACESTEP_LM_CUDA_GRAPH). Une
#  valeur deja definie dans l'environnement ou dans ACE-Step-1.5/.env l'emporte toujours.
# =============================================================================

HW_MODE_KEYS='HW_MODE|HW_MODE_PREF|HW_STREAM_COMPUTE|HW_STREAM_RESIDENT|HW_STREAM_RESERVE_GB|HW_LM_CUDA_GRAPH'
HW_MODE_SH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# hw_gpu_backend <python du moteur> : cuda (NVIDIA), rocm (AMD), xpu (Intel) ou cpu, d'apres le PyTorch installe
# (write-hardware-profile.py --backend, la meme regle que sous Windows). cpu si Python ou PyTorch manque.
hw_gpu_backend() {
    local out
    out=$("$1" "$HW_MODE_SH_DIR/write-hardware-profile.py" --backend 2>/dev/null | tail -n 1) || out=""
    case "$out" in
        cuda|rocm|xpu) echo "$out" ;;
        *) echo "cpu" ;;
    esac
}

# Sortie de write-hardware-profile.py --torch-gpu ("<Mio> <nom>") : derniere ligne seulement (une bibliotheque peut ecrire avant),
# memoire en chiffres seulement, nom dans le jeu de caracteres du profil (que run.sh EXECUTE) ; vide sinon.
hw_torch_gpu_mib() {
    local last mib
    last=$(printf '%s\n' "$1" | tail -n 1)
    mib="${last%% *}"
    case "$mib" in ''|*[!0-9]*) echo "" ;; *) echo "$mib" ;; esac
}
hw_torch_gpu_name() {
    local last
    last=$(printf '%s\n' "$1" | tail -n 1)
    [ -n "$(hw_torch_gpu_mib "$1")" ] || { echo ""; return 0; }
    case "$last" in *" "*) ;; *) echo ""; return 0 ;; esac
    # Marques "(R)", "(TM)", "(C)" retirees en entier (PyTorch : "Intel(R) Arc(TM) Graphics").
    printf '%s' "${last#* }" | sed -E 's/[[:space:]]*\((R|r|TM|tm|Tm|C|c)\)//g' | tr -cd 'A-Za-z0-9 ._+-' | sed 's/^ *//;s/ *$//'
    echo
}

# hw_backend_env <type de carte> : variables d'environnement du moteur pour une carte AMD (rocm) ou Intel (xpu), reprises des
# lanceurs du moteur (ACE-Step-1.5/start_gradio_ui_rocm.sh, start_gradio_ui_xpu.bat). Une valeur deja definie l'emporte.
# MIOPEN_FIND_MODE=FAST : sans lui, le premier decodage audio reste bloque plusieurs minutes sur chaque couche.
# ACESTEP_QUANTIZATION=none : le moteur active la compression int8 par defaut jusqu'a 16 Go ; elle n'a ete essayee que sur
# NVIDIA. A retirer quand un testeur AMD ou Intel aura confirme qu'elle marche.
hw_backend_env() {
    case "$1" in
        rocm)
            export MIOPEN_FIND_MODE="${MIOPEN_FIND_MODE:-FAST}"
            export TOKENIZERS_PARALLELISM="${TOKENIZERS_PARALLELISM:-false}"
            export ACESTEP_QUANTIZATION="${ACESTEP_QUANTIZATION:-none}"
            ;;
        xpu)
            export SYCL_CACHE_PERSISTENT="${SYCL_CACHE_PERSISTENT:-1}"
            export TOKENIZERS_PARALLELISM="${TOKENIZERS_PARALLELISM:-false}"
            export ACESTEP_QUANTIZATION="${ACESTEP_QUANTIZATION:-none}"
            ;;
    esac
}

# hw_amd_card [racine de /sys] : 0 si une carte AMD (fabricant 0x1002) d'au moins 2 Gio de memoire dediee est la, et aucune
# NVIDIA (0x10de). Une puce Ryzen integree (quelques centaines de Mo reserves) ou un PC avec une carte NVIDIA : 1. Sert
# seulement a suggerer l'option AMD de install.sh.
hw_amd_card() {
    local root="${1:-/sys}" dev vendor vram found=1
    for dev in "$root"/class/drm/card*/device; do
        [ -f "$dev/vendor" ] || continue
        vendor=$(cat "$dev/vendor" 2>/dev/null)
        [ "$vendor" = "0x10de" ] && return 1
        if [ "$vendor" = "0x1002" ]; then
            vram=$(cat "$dev/mem_info_vram_total" 2>/dev/null || echo 0)
            case "$vram" in ''|*[!0-9]*) vram=0 ;; esac
            [ "$vram" -ge 2147483648 ] && found=0
        fi
    done
    return $found
}

# hw_profile_mode <type de carte> <contenu de cuda_version.txt> <Mio vus par PyTorch, ou nvidia-smi> : cpu, stream ou gpu.
# Le mode flux (petite carte de 3 Gio ou moins) est reserve a NVIDIA : il n'a jamais tourne sur AMD ni Intel.
# 4e argument (facultatif) : ce que PyTorch a vu. Installation AMD ou Intel dont PyTorch ne voit pas la carte : processeur.
hw_profile_mode() {
    local backend="$1" cuda="$2" ref="${3:-0}" seen="${4:-$1}"
    if [ "$cuda" = "cpu" ]; then
        echo "cpu"
    elif { [ "$cuda" = "rocm" ] || [ "$cuda" = "xpu" ]; } && [ "$seen" = "cpu" ]; then
        echo "cpu"
    elif [ "$backend" = "cuda" ] && [ "${STUDIO_SMALL_GPU:-auto}" != "off" ] && [ "$ref" -gt 0 ] 2>/dev/null \
         && [ "$ref" -le 3072 ]; then
        echo "stream"
    else
        echo "gpu"
    fi
}

# 0 si la carte decrite par les variables HW_* (profil deja lu) a le choix, 1 sinon.
hw_mode_choice_possible() {
    [ "${HW_MODE:-}" = "cpu" ] && return 1
    # NVIDIA seulement ; un profil ecrit avant HW_GPU_BACKEND est un profil NVIDIA.
    [ "${HW_GPU_BACKEND:-cuda}" = "cuda" ] || return 1
    local ref="${HW_VRAM_TORCH_MIB:-}"
    [ -n "$ref" ] || ref="${HW_VRAM_MIB:-0}"
    [ "$ref" -gt 3072 ] 2>/dev/null || return 1
    [ "${HW_VRAM_CLASS_GB:-99}" -le 8 ] 2>/dev/null || return 1
    awk "BEGIN {exit !(${HW_COMPUTE_CAP:-0} + 0 >= 7.5)}" 2>/dev/null || return 1
    return 0
}

# hw_write_mode_pref normal|stream [fichier] : reecrit HW_MODE et les reglages associes dans le profil.
hw_write_mode_pref() {
    local pref="$1" file="${2:-${SCRIPT_DIR:-.}/hardware_profile.env}"
    [ -f "$file" ] || return 1
    grep -v -E "^(${HW_MODE_KEYS})=" "$file" > "$file.tmp" || true
    if [ "$pref" = "stream" ]; then
        {
            echo 'HW_MODE="stream"'
            echo 'HW_MODE_PREF="stream"'
            echo 'HW_STREAM_COMPUTE="bfloat16"'
            echo 'HW_STREAM_RESIDENT="auto"'
            echo 'HW_STREAM_RESERVE_GB="1.5"'
            echo 'HW_LM_CUDA_GRAPH="1"'
        } >> "$file.tmp"
    else
        {
            echo 'HW_MODE="gpu"'
            echo 'HW_MODE_PREF="normal"'
        } >> "$file.tmp"
    fi
    mv "$file.tmp" "$file"
}

# hw_profile_mode_wins <mode du profil> : apres la lecture de ACE-Step-1.5/.env, remet le mode du profil si une ligne HW_MODE du .env
# l'a change. Le mode se regle par install.sh ou ./run.sh --mode (ecrit dans le profil) : une vieille ligne du .env l'annulait sans
# rien dire (le mode normal choisi restait en flux). Sans profil (argument vide), la ligne du .env garde son effet.
hw_profile_mode_wins() {
    local profile_mode="$1"
    [ -n "$profile_mode" ] || return 0
    [ "${HW_MODE:-}" = "$profile_mode" ] && return 0
    echo "Attention : ACE-Step-1.5/.env contient HW_MODE=${HW_MODE:-} ; ignoré, le mode reste celui du profil (${profile_mode/stream/flux})."
    echo "  Le mode se change par ./run.sh --mode normal ou --mode flux : retirez cette ligne du .env."
    HW_MODE="$profile_mode"
}

# Le DiT nomme dans ACE-Step-1.5/.env par la variable du moteur (ACESTEP_CONFIG_PATH, celle que documente .env.example) :
# le Studio lance le moteur avec --config_path "$DEFAULT_MODEL", qui passait avant elle, si bien que la ligne restait sans
# effet (le modele du profil etait charge). Comme ACESTEP_LM_MODEL_PATH pour le LM, elle choisit le DiT, sauf si
# DEFAULT_MODEL est donne au lancement ou dans le .env. $1 : le .env du moteur ; STUDIO_LAUNCH_ENV : noms presents au lancement.
hw_dit_from_config_path() {
    local env_file="$1"
    [ -n "${ACESTEP_CONFIG_PATH:-}" ] || return 0
    case "${STUDIO_LAUNCH_ENV:-}" in *" DEFAULT_MODEL "*) return 0 ;; esac
    if [ -f "$env_file" ] && grep -qE '^[[:space:]]*(export[[:space:]]+)?DEFAULT_MODEL=' "$env_file"; then
        return 0
    fi
    DEFAULT_MODEL="$ACESTEP_CONFIG_PATH"
    export DEFAULT_MODEL
    echo "  Modele DiT : $DEFAULT_MODEL (ACESTEP_CONFIG_PATH de ACE-Step-1.5/.env)."
}

# Le texte qui presente les deux modes.
hw_mode_choice_text() {
    cat <<'TXT'

Mode de génération pour cette carte (4 à 8 Go) :
  1. Normal
       Le modèle est compressé (int8) et chargé sur la carte à chaque génération, puis déchargé ; le VAE et l'encodeur de
       texte aussi. Aucun réglage. Les morceaux longs peuvent manquer de mémoire carte pendant le LRC.
  2. Flux
       Le moteur reste sur le processeur et fait passer le modèle par la carte, bloc par bloc ; les blocs qui tiennent restent
       sur la carte. Pas de compression : calcul en bf16, comme le modèle publié. Demande environ 10 Go de RAM libre en plus
       (32 Go de RAM conseillés). LoRA possible. Les pochettes IA exigent 6 Go de carte ou plus.
  Mesuré sur une RTX 5060 8 Go (modèle XL Turbo, morceau de 4 minutes, 8 étapes, 10 générations par mode) : environ 40 s
  par morceau en mode normal, 28 s en mode flux, soit environ 30 % de moins en flux.
  Les deux modes se changent plus tard sans réinstaller : ./run.sh --mode normal  ou  ./run.sh --mode flux
TXT
}
