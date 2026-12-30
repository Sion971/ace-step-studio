@echo off
REM venv-keep.bat - lu par install.bat et run.bat : l'ancien environnement Python reste de cote jusqu'a ce que le nouveau marche.
REM
REM install.bat supprimait .venv avant de telecharger PyTorch : une coupure reseau laissait le Studio sans environnement.
REM   aside : .venv devient .venv.old ^(erreur 1 si Windows refuse : un fichier est encore utilise^)
REM   back  : l'installation a echoue, .venv.old redevient .venv
REM   done  : le nouveau est complet, l'ancien part. Il est marque ^(.venv\.studio-complete^) avant : si Windows refuse de
REM           deplacer l'ancien, "back" et "aside" gardent le nouveau.
REM Sans .venv.old, "back" et "done" ne font rien. Equivalent Linux : venv-keep.sh.
REM Ce fichier est en ASCII pur : voir le commentaire en tete de run.bat.
if "%~1"=="aside" goto :aside
if "%~1"=="back" goto :back
if "%~1"=="done" goto :done
exit /b 2

:aside
if exist ".venv.trash" rmdir /s /q ".venv.trash" 2>nul
if exist ".venv.old" goto :aside_cut
if not exist ".venv" exit /b 0
ren ".venv" ".venv.old" >nul 2>nul
if exist ".venv" exit /b 1
exit /b 0
:aside_cut
if exist ".venv\.studio-complete" goto :aside_done
REM La derniere installation a ete coupee net ^(fenetre fermee, ordinateur eteint^) : celui qui marchait est .venv.old.
if exist ".venv" rmdir /s /q ".venv" 2>nul
if exist ".venv" exit /b 1
exit /b 0

:aside_done
ren ".venv.old" ".venv.trash" >nul 2>nul
if exist ".venv.old" exit /b 1
ren ".venv" ".venv.old" >nul 2>nul
if exist ".venv" exit /b 1
if exist ".venv.trash" rmdir /s /q ".venv.trash" 2>nul
exit /b 0

:back
if not exist ".venv.old" exit /b 0
if exist ".venv\.studio-complete" goto :done
set "VENV_TRY=0"
:back_try
REM Plusieurs essais : un antivirus peut tenir un instant les fichiers qui viennent d'etre ecrits.
if exist ".venv" rmdir /s /q ".venv" 2>nul
if not exist ".venv" ren ".venv.old" ".venv" >nul 2>nul
if not exist ".venv.old" goto :back_ok
set /a VENV_TRY+=1
if %VENV_TRY% GEQ 5 goto :back_failed
ping -n 3 127.0.0.1 >nul 2>nul
goto :back_try
:back_ok
echo.
echo   Votre ancien environnement Python est remis en place : le Studio demarre comme avant.
echo   Si c'est la place sur le disque qui manque : supprimez le dossier .venv, puis relancez install.bat.
exit /b 0
:back_failed
echo.
echo   ATTENTION : l'ancien environnement Python n'a pas pu etre remis en place ^(un fichier est encore utilise^).
echo   Fermez les autres fenetres du Studio, supprimez le dossier .venv, puis renommez .venv.old en .venv.
exit /b 1

:done
if exist ".venv" type nul > ".venv\.studio-complete"
if not exist ".venv.old" exit /b 0
if exist ".venv.trash" rmdir /s /q ".venv.trash" 2>nul
REM Un autre nom d'abord : un .venv.old a moitie supprime passerait pour l'environnement a remettre.
ren ".venv.old" ".venv.trash" >nul 2>nul
if exist ".venv.trash" rmdir /s /q ".venv.trash" 2>nul
exit /b 0
