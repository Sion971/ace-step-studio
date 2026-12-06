#!/usr/bin/env python3
"""Controle fonctionnel de flash-attn sur le GPU reel (utilise par install.bat).

Usage : python check-flash-attn.py

Une roue qui ne contient pas l'architecture de la carte s'importe, puis echoue au premier vrai
appel ; sous Windows, une strategie de controle d'application (Smart App Control, WDAC) peut aussi
refuser sa DLL non signee. Les deux causes n'appellent pas le meme message : ce script les
distingue par son code de sortie.

  0 : flash-attn s'execute sur cette carte.
  3 : Windows a bloque sa DLL (strategie de controle d'application).
  1 : autre echec (architecture absente, pas de carte...). La raison tient sur une ligne.
"""
import sys

EXIT_POLICY = 3
# ERROR_SYSTEM_INTEGRITY_POLICY_VIOLATION (4551) : le texte de Windows, dans la langue du systeme,
# est celui que reprend l'erreur d'import ("Une strategie de controle d'application a bloque ce fichier.").
POLICY_ERROR = 4551
POLICY_EN = "An Application Control policy has blocked this file"


def policy_messages():
    """Textes qui signalent un blocage par strategie : l'anglais, plus celui de Windows dans sa langue."""
    texts = [POLICY_EN]
    if sys.platform == "win32":
        try:
            import ctypes
            local = ctypes.FormatError(POLICY_ERROR).strip().rstrip(".")
            if local and local not in texts:
                texts.append(local)
        except Exception:
            pass
    return texts


def blocked_by_policy(exc, messages):
    """Vrai si l'erreur vient d'une strategie de controle d'application, et non de la carte."""
    text = str(exc).lower()
    return any(m.strip().rstrip(".").lower() in text for m in [POLICY_EN, *messages] if m.strip())


def run_probe():
    import torch
    from flash_attn import flash_attn_func
    q = torch.randn(1, 128, 8, 64, device="cuda", dtype=torch.bfloat16)
    flash_attn_func(q, q, q)
    torch.cuda.synchronize()


def main():
    try:
        run_probe()
    except Exception as exc:
        try:
            sys.stdout.reconfigure(errors="replace")
        except Exception:
            pass
        print(f"  {type(exc).__name__}: {str(exc).splitlines()[0] if str(exc) else ''}")
        return EXIT_POLICY if blocked_by_policy(exc, policy_messages()) else 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
