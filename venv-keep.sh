# venv-keep.sh — lu par install.sh : l'ancien environnement Python reste de cote jusqu'a ce que le nouveau marche.
#
# install.sh supprimait .venv avant de telecharger PyTorch : une coupure reseau laissait le Studio sans environnement.
# L'ancien prend le nom .venv.old, et revient si l'installation s'arrete avant forget_old_venv.
# Le nouveau est marque complet (.venv/.studio-complete) avant que l'ancien parte : coupe entre les deux, c'est le nouveau qui reste.

old_venv_is_done() { [ -e ".venv/.studio-complete" ]; }

# Un autre nom d'abord : un .venv.old a moitie supprime passerait pour l'environnement a remettre.
throw_old_venv() {
    rm -rf .venv.trash
    if [ -d ".venv.old" ]; then mv .venv.old .venv.trash; fi
    rm -rf .venv.trash
}

put_old_venv_back() {
    rm -rf .venv
    mv .venv.old .venv
    rm -f .venv/.install-pid
}

give_old_venv_back() {
    local code=$?
    if [ "$code" -ne 0 ] && [ -d ".venv.old" ]; then
        put_old_venv_back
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
    if [ -d ".venv.old" ] && ! old_venv_is_done; then
        rm -rf .venv # la derniere installation a ete coupee net (ordinateur eteint) : celui qui marchait est .venv.old
    else
        throw_old_venv
        if [ -d ".venv" ]; then mv .venv .venv.old; fi
    fi
    if [ -d ".venv.old" ]; then echo "$$" > .venv.old/.install-pid; fi # pour run.sh : cette installation est en cours
}

forget_old_venv() {
    touch .venv/.studio-complete
    trap - EXIT INT TERM
    throw_old_venv
}

# Lu par run.sh : une installation coupee net a laisse l'environnement qui marchait dans .venv.old. Erreur 1 si elle tourne encore.
settle_old_venv() {
    if [ ! -d ".venv.old" ]; then rm -rf .venv.trash; return 0; fi
    local pid
    pid="$(cat .venv.old/.install-pid 2>/dev/null || true)"
    if [ -n "$pid" ] && ps -p "$pid" -o args= 2>/dev/null | grep -q "install\.sh"; then
        echo "ERREUR : install.sh est en cours. Laissez-le finir, puis relancez le Studio."
        return 1
    fi
    if old_venv_is_done; then throw_old_venv; return 0; fi
    put_old_venv_back
    echo "La dernière installation s'est arrêtée avant la fin : votre ancien environnement est remis en place."
}
