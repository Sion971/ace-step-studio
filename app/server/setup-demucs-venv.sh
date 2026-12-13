#!/usr/bin/env bash
# setup-demucs-venv.sh
#
# Cree l'environnement Python des outils audio : Demucs (separation de stems)
# et basic-pitch (conversion audio -> MIDI). Distinct du venv ACE-Step — evite
# tout conflit avec les versions figees de torch/torchaudio/numpy qu'ACE-Step
# exige.
#
# Python 3.12, cree par uv (deja installe par install.sh). basic-pitch est
# installe SANS ses dependances declarees : il reclame tensorflow<2.15.1, qui
# n'existe pas pour Python 3.12, alors que son code n'importe TensorFlow que
# s'il est present et fait tourner le meme modele via ONNX Runtime. La liste de
# ce qu'il utilise vraiment est dans audio-tools-requirements.txt (lue aussi
# par install.bat sous Windows).
#
# htdemucs_6s (6 stems : drums, bass, other, vocals, guitar, piano) est
# le meme modele que celui utilise par StemForge et par la version 2.0
# de timoncool/ACE-Step-Studio (via leur propre portage natif C++) —
# ici obtenu directement par le paquet Python demucs officiel.
#
# Lance par install.sh. Utilisable seul aussi, depuis app/server/ :
#   cd app/server
#   ./setup-demucs-venv.sh

set -euo pipefail
cd "$(dirname "$0")"

VENV_DIR="demucs-venv"

if [ -d "$VENV_DIR" ]; then
  echo "Le dossier $VENV_DIR existe deja."
  read -p "Le supprimer et recommencer a zero ? [o/N] " -n 1 -r
  echo
  if [[ $REPLY =~ ^[Oo]$ ]]; then
    rm -rf "$VENV_DIR"
  else
    echo "Arret, rien touche. Supprime le dossier manuellement si tu veux reinstaller."
    exit 0
  fi
fi

if ! command -v uv &> /dev/null; then
  echo "uv introuvable : lance d'abord ./install.sh (il l'installe)."
  exit 1
fi

echo "=== Creation du venv isole ($VENV_DIR, Python 3.12) ==="
uv venv --python 3.12 "$VENV_DIR"
PY="$VENV_DIR/bin/python3"

echo ""
echo "=== Installation de PyTorch (CPU) ==="
# CPU suffit ici : Demucs tourne correctement sur CPU pour un usage
# ponctuel (quelques dizaines de secondes par morceau), et ca evite tout
# conflit de version CUDA avec le venv ACE-Step principal, qui occupe
# deja le GPU pendant la generation. Un futur ajustement GPU reste
# possible si la vitesse s'avere un vrai probleme en pratique.
# Versions FIGEES : jeu valide en conditions reelles sur une installation
# neuve (separation 6 stems de bout en bout). Ce projet a deja ete casse
# plusieurs fois par des mises a jour non figees (huggingface-hub 1.x,
# transformers 5.x, diffusers) : un venv Demucs "toujours a la derniere
# version" finirait par faire de meme.
# "==2.14.1" accepte bien la roue "2.14.1+cpu" (etiquette locale ignoree).
# torch 2.14.1 + torchaudio 2.11.0 : la combinaison effectivement testee.
# Pour changer un numero : le modifier ici, supprimer app/server/demucs-venv,
# relancer ce script, puis retester une separation complete avant de
# committer.
uv pip install --python "$PY" "torch==2.14.1" "torchaudio==2.11.0" --index-url https://download.pytorch.org/whl/cpu

echo ""
echo "=== Installation de Demucs et basic-pitch ==="
# numpy explicite dans la liste : pas toujours tire automatiquement comme
# dependance transitive selon la resolution exacte, confirme en pratique
# (ModuleNotFoundError sur demucs/transformer.py sans cette ligne).
uv pip install --python "$PY" -r audio-tools-requirements.txt
uv pip install --python "$PY" --no-deps "basic-pitch==0.4.0"

echo ""
echo "=== Verification ==="
"$PY" -c "
import demucs.api
from basic_pitch.inference import predict
print('demucs et basic-pitch importes correctement.')
print('Version :', __import__('demucs').__version__ if hasattr(__import__('demucs'), '__version__') else 'inconnue')
"

echo ""
echo "=== Pre-telechargement du modele 6-stems (htdemucs_6s) ==="
# Le premier appel reel telecharge automatiquement le modele si absent
# (confirme deja comme comportement normal pour Demucs, voir nos notes
# existantes) — le faire ici evite que le tout premier usage depuis
# l'interface soit anormalement long sans explication visible.
"$PY" -c "
from demucs.pretrained import get_model
print('Telechargement du modele htdemucs_6s (peut prendre quelques minutes)...')
get_model('htdemucs_6s')
print('Modele pret.')
"

echo ""
echo "Installation terminee. Le serveur utilisera automatiquement :"
echo "  $VENV_DIR/bin/python3"
echo "pour Demucs et basic-pitch (chemins par defaut dans config/index.ts,"
echo "ajustables via DEMUCS_PYTHON_PATH et BASIC_PITCH_PYTHON_PATH)."
