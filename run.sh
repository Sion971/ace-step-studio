#!/usr/bin/env bash
# =============================================================================
#  ACE-Step Studio — lanceur (portage Linux)
#
#  Usage :  ./run.sh [options]
#
#    --no-lm         Démarre sans le modèle de langue local (5Hz LM 0.6B).
#                    Libère ~1 Go de VRAM. Recommandé pour l'entraînement LoRA
#                    et la génération pure DiT. La génération perd l'expansion
#                    de prompt et les métadonnées automatiques (compensable
#                    avec une clé OpenRouter dans les réglages).
#
#    --gradio-only   Lance uniquement le moteur ACE-Step avec sa propre page
#                    (Gradio, port 8001), sans Express ni frontend React. Le
#                    Studio n'en a pas besoin : Gradio est proposé au premier
#                    lancement de cette option (dossier page-packages).
#
#    --no-browser    N'ouvre pas automatiquement le navigateur.
#
#    --quit-on-close Arrête le Studio (serveur et moteur) quand la dernière page
#                    est fermée, sans attendre un Ctrl+C. Utile quand le Studio
#                    est lancé depuis un raccourci sans fenêtre de terminal.
#                    Il attend la fin d'une génération, d'un entraînement ou
#                    d'un téléchargement en cours avant de s'arrêter.
#
#    --port <n>      Port du serveur web (défaut : 3001).
#
#    --mode <m>      Carte NVIDIA de 4 à 8 Go : « normal » ou « flux » (le DiT passe
#                    par la carte bloc par bloc, voir TROUBLESHOOTING.md §60). Le
#                    choix est enregistré dans hardware_profile.env et gardé.
#
#    --help          Affiche cette aide.
# =============================================================================

set -e

# Variables d'environnement presentes au lancement (ex. ACESTEP_LM_CUDA_GRAPH=0 ./run.sh) : elles gagnent sur
# ACE-Step-1.5/.env (voir l'etape 6). Relevees avant que le script n'exporte quoi que ce soit.
STUDIO_LAUNCH_ENV=" $(compgen -e | tr '\n' ' ') "

# --- Analyse des arguments ---------------------------------------------------
NO_LM=false
GRADIO_ONLY=false
NO_BROWSER=false
QUIT_ON_CLOSE=false
WEB_PORT=3001
HW_MODE_ARG=""

show_help() {
    sed -n '2,33p' "${BASH_SOURCE[0]}" | sed 's/^# \?//'
    exit 0
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --no-lm)       NO_LM=true; shift ;;
        --gradio-only) GRADIO_ONLY=true; shift ;;
        --no-browser)  NO_BROWSER=true; shift ;;
        --quit-on-close) QUIT_ON_CLOSE=true; shift ;;
        --port)
            if [[ ! "${2:-}" =~ ^[0-9]{1,5}$ ]] || (( 10#$2 < 1 || 10#$2 > 65535 )); then
                echo "Option --port : un numéro de port attendu, de 1 à 65535 (ex. --port 3005)."
                exit 1
            fi
            WEB_PORT="$2"; shift 2
            ;;
        --mode)
            case "${2:-}" in
                normal|flux|stream) HW_MODE_ARG="$2"; shift 2 ;;
                *) echo "Option --mode : « normal » ou « flux » attendu."; exit 1 ;;
            esac
            ;;
        --help|-h)     show_help ;;
        *)
            echo "Option inconnue : $1"
            echo "Utilisez --help pour la liste des options."
            exit 1
            ;;
    esac
done

# --- Arrêt propre (Ctrl+C) ---------------------------------------------------
cleanup() {
    echo -e "\n[ACE-Step Studio] Arrêt des services en cours..."
    pkill -P $$ || true
    exit 0
}
trap cleanup SIGINT SIGTERM

# === 1. Chemins de base ======================================================
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# === 1b. Une session est-elle deja en cours ? ===============================
# Un deuxieme lancement ne doit rien toucher : il viderait le cache Gradio de la premiere session, essaierait de reprendre
# la carte (VRAM) et les ports, et finirait par une erreur obscure. On regarde donc si le port du serveur web (3001 par
# defaut) ou celui du moteur (8001, fixe) repond deja, et on s'arrete avant toute autre action. Test fait par bash seul
# (/dev/tcp) : aucun outil a installer.
port_in_use() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

BUSY_PORT=""
if ! $GRADIO_ONLY && port_in_use "$WEB_PORT"; then
    BUSY_PORT="$WEB_PORT"
elif port_in_use 8001; then
    BUSY_PORT="8001"
fi
if [ -n "$BUSY_PORT" ]; then
    echo "========================================"
    echo "   ACE-Step Studio est deja lance"
    echo "========================================"
    echo "Le port $BUSY_PORT repond deja : une autre session du Studio (ou un autre programme) l'utilise."
    echo "Le nouveau lancement est annule, la session en cours n'est pas touchee."
    if [ "$BUSY_PORT" = "$WEB_PORT" ] && ! $GRADIO_ONLY; then
        echo "Pour l'utiliser, ouvrez http://localhost:$WEB_PORT dans le navigateur."
    fi
    echo "Pour la remplacer : arretez-la d'abord (Ctrl+C dans sa fenetre, ou fermez sa page si elle a ete lancee avec"
    echo "--quit-on-close), puis relancez."
    exit 1
fi

export PATH="$SCRIPT_DIR/.venv/bin:$PATH"

# NE PAS ajouter $SCRIPT_DIR/.venv/lib à LD_LIBRARY_PATH : ce dossier ne
# contient aucun .so, et le placer en tête de la liste de recherche fait
# passer le libnppicc système (CUDA 12.0) devant celui que PyTorch fournit
# dans site-packages/nvidia/ — torchcodec échoue alors au chargement.
# Voir TROUBLESHOOTING.md, section « Could not load libtorchcodec ».

echo "========================================"
if $GRADIO_ONLY; then
    echo "   ACE-Step Studio — Gradio seul"
else
    echo "   ACE-Step Studio (Single Terminal)"
fi
$NO_LM && echo "   Mode sans LM local"
echo "========================================"

# === 2. Vérifications des prérequis ==========================================
. "$SCRIPT_DIR/venv-keep.sh"
settle_old_venv || exit 1
if [ ! -d ".venv" ]; then
    echo "ERREUR : L'environnement virtuel (.venv) n'a pas été trouvé !"
    echo "Veuillez d'abord exécuter ./install.sh"
    exit 1
fi

if [ ! -d "ACE-Step-1.5" ]; then
    echo "ERREUR : Le répertoire ACE-Step-1.5 est introuvable !"
    exit 1
fi

if ! $GRADIO_ONLY && ! command -v node &> /dev/null; then
    echo "ERREUR : Node.js n'est pas installé ou n'est pas dans le PATH !"
    exit 1
fi

# === 3. Environnement virtuel ================================================
source "$SCRIPT_DIR/.venv/bin/activate"

# === 4. Stockage et cache ====================================================
export TEMP="$SCRIPT_DIR/temp"
export TMP="$SCRIPT_DIR/temp"
mkdir -p "$TEMP"

# Cache interne de Gradio (temp/gradio/) — fichiers copies avant chaque
# envoi au frontend, pour eviter qu'un fichier soit ecrase pendant qu'un
# autre utilisateur le consulte encore. Purement ephemere par conception :
# une fois la session precedente terminee, rien n'a plus besoin d'y
# survivre. Sans nettoyage, s'accumule indefiniment — confirme en
# pratique a 7,7 Go apres une semaine de tests, avec un meme fichier de
# reference duplique jusqu'a huit fois. Videe au demarrage plutot qu'a
# l'arret : survit a un plantage ou un Ctrl+C brutal qui sauterait un
# nettoyage en sortie.
if [ -n "$(ls -A "$TEMP/gradio" 2>/dev/null)" ]; then
    GRADIO_CACHE_SIZE=$(du -sh "$TEMP/gradio" 2>/dev/null | cut -f1)
    rm -rf "${TEMP:?}/gradio"/*
    echo "Cache Gradio vide (etait : ${GRADIO_CACHE_SIZE:-inconnu})"
fi

export HF_HOME="$SCRIPT_DIR/models"
export HUGGINGFACE_HUB_CACHE="$SCRIPT_DIR/models"
# HF_XET_HIGH_PERFORMANCE : le reglage equivalent pour Xet, actif par
# defaut depuis huggingface_hub>=0.32.0 - fixe aux cotes du reglage
# ci-dessus pour couvrir toute version installee (0.36.x comme 1.x),
# sans avoir a determiner laquelle est active.
export HF_XET_HIGH_PERFORMANCE=1
mkdir -p "$HF_HOME"

export TORCH_HOME="$SCRIPT_DIR/models/torch"
mkdir -p "$TORCH_HOME"

export XDG_CACHE_HOME="$SCRIPT_DIR/cache"
mkdir -p "$XDG_CACHE_HOME"

export PYTHONIOENCODING=utf-8
export PYTHONUNBUFFERED=1

# PyTorch >= 2.9 lit PYTORCH_ALLOC_CONF ; l'ancien nom reste pour compatibilité.
export PYTORCH_ALLOC_CONF=expandable_segments:True
export PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True

# Pour chaque tableau de plus de 4 Mo, numpy demande au systeme des "grandes pages". Quand la memoire est morcelee et que le mode flux en
# a verrouille une grande part, le systeme la range sur-le-champ, en vain : 40 Mo ont pris 3 s, contre 0,03 s en petites pages
# (RTX 5060, 2026-12-29).
export NUMPY_MADVISE_HUGEPAGE="${NUMPY_MADVISE_HUGEPAGE:-0}"

# === 5. Configuration du pipeline ACE-Step ===================================
export PYTHON_PATH="$SCRIPT_DIR/.venv/bin/python"
# Filtres de messages connus (studio_log_filters.pth) : deployes a chaque lancement, sans effet si deja a jour.
bash "$SCRIPT_DIR/deploy-log-filters.sh" "$PYTHON_PATH" >/dev/null 2>&1 || true
export ACESTEP_PATH="$SCRIPT_DIR/ACE-Step-1.5"
# Profil materiel (ecrit par install.sh) : modele par defaut selon la VRAM. Priorites
# inchangees : un DEFAULT_MODEL / INIT_LLM deja defini (environnement, ACE-Step-1.5/.env,
# lu plus bas) l'emporte. Sans profil : ancien comportement.
if [ -f "$SCRIPT_DIR/hardware_profile.env" ]; then
    source "$SCRIPT_DIR/hardware_profile.env"
fi
# --- pilote NVIDIA mis a jour pendant que l'ordinateur tournait : l'ancien est encore en memoire, les fichiers sont ceux du nouveau.
# PyTorch echoue alors sur la carte, et le moteur continuait sur le processeur, sans le dire (2026-12-29).
if [ "${HW_MODE:-}" != "cpu" ] && command -v nvidia-smi >/dev/null 2>&1; then
    NVIDIA_ANSWER="$(timeout 10 nvidia-smi 2>&1 || true)"
    if [[ "$NVIDIA_ANSWER" == *"Driver/library version mismatch"* ]]; then
        echo ""
        echo "Le pilote NVIDIA a été mis à jour depuis le démarrage de l'ordinateur : la carte ne répond plus."
        echo "Redémarre l'ordinateur, puis relance le Studio. Rien n'est à réinstaller."
        echo "(The NVIDIA driver was updated since the computer started: restart it, then start the Studio again.)"
        # Lance par le raccourci sans terminal : ces lignes ne se voient pas, une notification si.
        [ -t 1 ] || notify-send "ACE-Step Studio" "Le pilote NVIDIA a été mis à jour : redémarre l'ordinateur. (NVIDIA driver updated: restart the computer.)" 2>/dev/null || true
        exit 1
    fi
fi
# --- fin du pilote NVIDIA
# --mode normal|flux : enregistre le choix dans le profil, puis le relit (carte NVIDIA de 4 a 8 Go seulement).
if [ -n "$HW_MODE_ARG" ]; then
    if [ -f "$SCRIPT_DIR/hardware-mode.sh" ] && [ -f "$SCRIPT_DIR/hardware_profile.env" ]; then
        source "$SCRIPT_DIR/hardware-mode.sh"
        if hw_mode_choice_possible; then
            [ "$HW_MODE_ARG" = "normal" ] && HW_NEW_PREF="normal" || HW_NEW_PREF="stream"
            hw_write_mode_pref "$HW_NEW_PREF" "$SCRIPT_DIR/hardware_profile.env"
            unset HW_MODE HW_MODE_PREF HW_STREAM_COMPUTE HW_STREAM_RESIDENT HW_STREAM_RESERVE_GB HW_LM_CUDA_GRAPH
            source "$SCRIPT_DIR/hardware_profile.env"
            echo "Mode ${HW_MODE_ARG/stream/flux} enregistré (hardware_profile.env)."
        else
            echo "Option --mode ignorée : le choix n'existe que pour une carte NVIDIA de plus de 3 Go et de 8 Go au plus (Turing ou plus récente)."
        fi
    else
        echo "Option --mode ignorée : pas de profil matériel (relancer ./install.sh)."
    fi
fi
export DEFAULT_MODEL="${DEFAULT_MODEL:-${HW_DEFAULT_MODEL:-acestep-v15-xl-turbo-bf16}}"
if [ "${HW_INIT_LLM:-true}" = "false" ] && [ -z "${INIT_LLM:-}" ]; then
    export INIT_LLM="false"
    export ACESTEP_INIT_LLM="false"
fi
# Mode processeur : la limite de 600 s d'ACE-Step est faite pour des GPU. Priorite inchangee : une valeur
# deja definie (environnement, ACE-Step-1.5/.env lu plus bas) l'emporte.
if [ -n "${HW_GENERATION_TIMEOUT:-}" ]; then
    export ACESTEP_GENERATION_TIMEOUT="${ACESTEP_GENERATION_TIMEOUT:-$HW_GENERATION_TIMEOUT}"
fi
# Carte AMD ou Intel : reglages du moteur repris de ses propres lanceurs (hardware-mode.sh).
if [ -n "${HW_GPU_BACKEND:-}" ] && [ -f "$SCRIPT_DIR/hardware-mode.sh" ]; then
    # shellcheck disable=SC1091
    . "$SCRIPT_DIR/hardware-mode.sh"
    hw_backend_env "$HW_GPU_BACKEND"
fi
export MANAGE_PIPELINE="true"
export PORT="$WEB_PORT"

# Chemins datasets — TOUS sous ACE-Step-1.5/, jamais à la racine du Studio.
export DATASETS_DIR="$SCRIPT_DIR/ACE-Step-1.5/datasets"
export DATASETS_UPLOADS_DIR="$DATASETS_DIR/uploads"
export PREPROCESSED_TENSORS_DIR="$DATASETS_DIR/preprocessed_tensors"
export TENSOR_DIR="$PREPROCESSED_TENSORS_DIR"
# Gradio ne sert que les fichiers de son répertoire de travail. Sans ce chemin,
# construire un dataset depuis un dossier personnel échoue (InvalidPathError).
# Transmis au pipeline via --allowed-path, seule voie efficace : le paramètre
# passé à launch() court-circuite la variable GRADIO_ALLOWED_PATHS.
# Plusieurs dossiers possibles, séparés par des virgules.
export EXTRA_ALLOWED_PATHS="${EXTRA_ALLOWED_PATHS:-$HOME/Musique}"
mkdir -p "$PREPROCESSED_TENSORS_DIR" "$DATASETS_UPLOADS_DIR"


# Le mode du profil (install.sh ou --mode), pour le remettre si le .env du moteur le change (voir hw_profile_mode_wins).
HW_PROFILE_MODE="${HW_MODE:-}"

# === 6. Fichier .env du moteur ===============================================
# Chargé AVANT les options de ligne de commande : celles-ci doivent gagner. Une variable deja presente dans
# l'environnement au lancement (VAR=valeur ./run.sh) gagne aussi : sa valeur est gardee, le .env ne l'ecrase pas.
if [ -f "$SCRIPT_DIR/ACE-Step-1.5/.env" ]; then
    echo "Chargement de la configuration depuis ACE-Step-1.5/.env..."
    STUDIO_KEEP_ENV=""
    for _name in $(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=.*/\2/p' "$SCRIPT_DIR/ACE-Step-1.5/.env"); do
        case "$STUDIO_LAUNCH_ENV" in
            *" $_name "*) STUDIO_KEEP_ENV="$STUDIO_KEEP_ENV$(declare -p "$_name")"$'\n' ;;
        esac
    done
    set -a
    source "$SCRIPT_DIR/ACE-Step-1.5/.env"
    set +a
    if [ -n "$STUDIO_KEEP_ENV" ]; then
        eval "$STUDIO_KEEP_ENV"
        echo "  (valeurs de l'environnement gardees : $(printf '%s' "$STUDIO_KEEP_ENV" | sed -nE 's/^declare -[^ ]* ([A-Za-z_][A-Za-z0-9_]*)=.*/\1/p' | tr '\n' ' '))"
    fi
    unset STUDIO_KEEP_ENV _name
fi
if [ -f "$SCRIPT_DIR/hardware-mode.sh" ]; then
    # shellcheck disable=SC1091
    source "$SCRIPT_DIR/hardware-mode.sh"
    hw_profile_mode_wins "$HW_PROFILE_MODE"
    hw_dit_from_config_path "$SCRIPT_DIR/ACE-Step-1.5/.env"
fi

# Mode flux choisi a l'installation (ou par --mode) : reglages du moteur pour une carte de 4 a 8 Go. Une valeur deja definie
# (environnement ou ACE-Step-1.5/.env) l'emporte.
if [ "${HW_MODE:-}" = "stream" ]; then
    [ -n "${HW_STREAM_COMPUTE:-}" ]  && export ACESTEP_STREAM_COMPUTE="${ACESTEP_STREAM_COMPUTE:-$HW_STREAM_COMPUTE}"
    [ -n "${HW_STREAM_RESIDENT:-}" ] && export ACESTEP_STREAM_RESIDENT="${ACESTEP_STREAM_RESIDENT:-$HW_STREAM_RESIDENT}"
    [ -n "${HW_STREAM_RESERVE_GB:-}" ] && export ACESTEP_STREAM_RESERVE_GB="${ACESTEP_STREAM_RESERVE_GB:-$HW_STREAM_RESERVE_GB}"
    [ -n "${HW_LM_CUDA_GRAPH:-}" ]   && export ACESTEP_LM_CUDA_GRAPH="${ACESTEP_LM_CUDA_GRAPH:-$HW_LM_CUDA_GRAPH}"
fi

# --- Options de ligne de commande (priorité sur le .env) ---
if $NO_LM; then
    # INIT_LLM est lu par le serveur Express, qui construit la ligne de
    # commande du pipeline. ACESTEP_INIT_LLM ne sert qu'en lancement direct.
    export INIT_LLM="false"
    export ACESTEP_INIT_LLM="false"
fi

$NO_BROWSER && export NO_AUTO_BROWSER="true"
$QUIT_ON_CLOSE && export STUDIO_QUIT_ON_CLOSE="true"

if [ -f "cuda_version.txt" ]; then
    echo "Configuration GPU/CUDA : $(cat cuda_version.txt)"
fi
if [ -n "${HW_GPU_NAME:-}" ]; then
    if [ "${HW_MODE:-}" = "cpu" ]; then
        CPU_CARD=""
        if [ "$HW_GPU_NAME" != "aucun GPU NVIDIA" ]; then CPU_CARD=" (carte détectée : $HW_GPU_NAME, non utilisée)"; fi
        echo "Profil matériel        : mode processeur${CPU_CARD}, palier ACE-Step ${HW_ACE_TIER}"
        echo "Délai de génération    : ${ACESTEP_GENERATION_TIMEOUT:-600} s"
    elif [ "${HW_MODE:-}" = "stream" ] && [ "${HW_MODE_PREF:-}" = "stream" ]; then
        echo "Profil matériel        : $HW_GPU_NAME — ${HW_VRAM_CLASS_GB} Go : mode flux choisi (DiT bloc par bloc, calcul en bf16 ; ./run.sh --mode normal pour revenir)"
    elif [ "${HW_MODE:-}" = "stream" ]; then
        echo "Profil matériel        : $HW_GPU_NAME — petite carte (${HW_VRAM_CLASS_GB} Go) : mode flux (DiT bloc par bloc, audio décodé par la carte)"
        echo "Délai de génération    : ${ACESTEP_GENERATION_TIMEOUT:-600} s"
    else
        echo "Profil matériel        : $HW_GPU_NAME — ${HW_VRAM_CLASS_GB} Go, palier ACE-Step ${HW_ACE_TIER}"
    fi
    if [ "${INIT_LLM:-true}" = "false" ]; then LM_STATE="désactivé"; else LM_STATE="activé"; fi
    echo "Modèle par défaut      : $DEFAULT_MODEL (modèle de langage : $LM_STATE)"
fi

# === 7. Mode Gradio seul =====================================================
if $GRADIO_ONLY; then
    INIT_LLM_ARG="true"
    $NO_LM && INIT_LLM_ARG="false"

    # Gradio, installé à la demande dans page-packages : ce dossier passe devant le .venv, pour cette page seulement.
    "$PYTHON_PATH" "$SCRIPT_DIR/gradio-page.py" || exit 1
    export PYTHONPATH="$SCRIPT_DIR/page-packages${PYTHONPATH:+:$PYTHONPATH}"
    # Mode flux : le serveur du Studio le demande au moteur (pipeline-manager.ts) ; ici, c'est au lanceur de le faire.
    [ "${HW_MODE:-}" = "stream" ] && export ACESTEP_SMALL_GPU_STREAM="${ACESTEP_SMALL_GPU_STREAM:-1}"

    echo ""
    echo "========================================"
    echo "   UI Gradio : http://127.0.0.1:8001"
    echo "   Ctrl+C pour arrêter"
    echo "========================================"
    echo ""

    cd "$SCRIPT_DIR/ACE-Step-1.5"
    exec "$PYTHON_PATH" -u -m acestep.acestep_v15_pipeline \
        --config_path "$DEFAULT_MODEL" \
        --port 8001 \
        --init_service true \
        --init_llm "$INIT_LLM_ARG" \
        --enable-api \
        --allowed-path "$HOME/Musique" \
        --allowed-path "$EXTRA_ALLOWED_PATHS" \
        --offload_to_cpu true
fi

# === 8. Dépendances npm ======================================================
# Installés seulement si node_modules MANQUAIT : après un « git pull » qui apporte un nouveau paquet, la compilation ne le trouvait
# pas et l'ancienne interface restait. On compare la liste du dépôt (package-lock.json) à celle de la dernière installation.
# --no-save : package-lock.json est suivi par git, npm ne doit pas le réécrire (le « git pull » suivant serait refusé).
npm_packages() {
    local dir="$1" label="$2" stamp="$1/node_modules/.studio-lock.json" had=""
    cmp -s "$dir/package-lock.json" "$stamp" && return 0
    [ -d "$dir/node_modules" ] && had=1
    echo "Installation des dépendances npm ($label)..."
    if (cd "$dir" && npm install --no-save --no-audit --no-fund); then
        cp "$dir/package-lock.json" "$stamp"
        return 0
    fi
    [ -n "$had" ] || return 1
    echo "ATTENTION : l'installation a échoué (réseau ?) ; les paquets en place sont gardés, nouvel essai au prochain lancement."
}
npm_packages app interface
npm_packages app/server serveur

# === 9. Compilation du frontend ==============================================
# L'interface n'etait compilee que si app/dist MANQUAIT : apres un « git pull », l'ancienne interface restait servie et les
# nouveautes (par ex. l'ecran de demarrage du premier lancement) n'apparaissaient pas. On recompile aussi quand une source de
# l'interface est plus recente que la derniere compilation. Ne comptent pas : node_modules, dist, le serveur (app/server, que Vite
# ne compile pas), la base (app/data), la documentation, l'editeur audio embarque, et les fichiers de test.
frontend_is_stale() {
    [ -f "app/dist/index.html" ] || return 0
    # Fichiers vides : le PC a ete coupe juste apres la compilation. Plus recents que les sources, ils donnaient une page blanche.
    [ -z "$(find app/dist -type f -empty -print -quit 2>/dev/null)" ] || return 0
    local newer
    newer=$(find app \( -path app/node_modules -o -path app/dist -o -path app/dist.tmp -o -path app/server \
                        -o -path app/data -o -path app/docs -o -path app/audiomass-editor \) -prune -o \
                 -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.css' -o -name '*.html' -o -name '*.js' \
                            -o -name '*.json' -o -name '*.svg' \) \
                 ! -name '*.test.*' -newer app/dist/index.html -print -quit 2>/dev/null)
    [ -n "$newer" ]
}

# Compile dans un dossier temporaire puis remplace app/dist : Vite vide son dossier de sortie avant de compiler, donc un echec
# en cours de route ne doit pas detruire l'interface qui fonctionne.
build_frontend() {
    rm -rf app/dist.tmp
    if (cd app && npx vite build --outDir dist.tmp --emptyOutDir); then
        rm -rf app/dist
        mv app/dist.tmp app/dist
        return 0
    fi
    rm -rf app/dist.tmp
    return 1
}

if [ ! -d "app/dist" ]; then
    echo "Compilation du frontend..."
    build_frontend
elif frontend_is_stale; then
    echo "Interface modifiée depuis la dernière compilation : recompilation..."
    build_frontend || echo "ATTENTION : la recompilation a échoué ; l'ancienne interface est conservée."
fi

# === 10. Répertoires de sortie ===============================================
mkdir -p app/data app/server/public/audio

echo ""
echo "========================================"
echo "   Mode Terminal Unique (Linux)"
echo "   Express + Pipeline + Frontend"
echo "   UI : http://localhost:$WEB_PORT"
echo "   Appuyez sur Ctrl+C pour tout arrêter"
echo "========================================"
echo ""

# === 11. Démarrage du serveur Express ========================================
TSX_BIN="$SCRIPT_DIR/app/server/node_modules/.bin/tsx"
if [ -f "$TSX_BIN" ]; then
    exec "$TSX_BIN" "$SCRIPT_DIR/app/server/src/index.ts"
else
    exec npx --prefix "$SCRIPT_DIR/app/server" tsx "$SCRIPT_DIR/app/server/src/index.ts"
fi
