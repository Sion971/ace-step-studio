# venv-keep.sh — lu par install.sh : l'ancien environnement Python reste de cote jusqu'a ce que le nouveau marche.
#
# install.sh supprimait .venv avant de telecharger PyTorch : une coupure reseau laissait le Studio sans environnement.
# L'ancien prend le nom .venv.old, et revient si l'installation s'arrete avant forget_old_venv.

give_old_venv_back() {
    local code=$?
    if [ "$code" -ne 0 ] && [ -d ".venv.old" ]; then
        rm -rf .venv
        mv .venv.old .venv
        echo ""
        echo "L'installation s'est arrêtée avant la fin : votre ancien environnement est remis en place, le Studio démarre comme avant."
        echo "Si c'est la place sur le disque qui manque : supprimez le dossier .venv, puis relancez ./install.sh."
    fi
    exit "$code"
}

set_old_venv_aside() {
    trap give_old_venv_back EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    if [ -d ".venv.old" ]; then
        rm -rf .venv # la derniere installation a ete coupee net (ordinateur eteint) : celui qui marchait est .venv.old
    elif [ -d ".venv" ]; then
        mv .venv .venv.old
    fi
}

forget_old_venv() {
    trap - EXIT INT TERM
    rm -rf .venv.old
}
