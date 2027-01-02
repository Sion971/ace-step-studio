@echo off
setlocal enabledelayedexpansion

echo ACE-Step Studio - starting...
REM Cette ligne de diagnostic doit toujours s'afficher en premier. Si la
REM fenetre se ferme avant meme ce message, le probleme se situe au niveau
REM de l'analyse du fichier par cmd.exe lui-meme (encodage, BOM), pas dans
REM la logique du script - utile a savoir si le symptome revient malgre
REM le passage a de l'ASCII pur.

chcp 65001 >nul

REM =============================================================================
REM   ACE-Step Studio - launcher (Windows)
REM
REM   Usage :  run.bat [options]
REM
REM     --no-lm         Start without the local language model (5Hz LM 0.6B).
REM                      Frees ~1GB VRAM. Recommended for LoRA training and
REM                      pure DiT generation. Generation loses prompt expansion
REM                      and automatic metadata (can compensate with an
REM                      OpenRouter key in settings).
REM
REM     --gradio-only   Launch only the ACE-Step engine with its own page (Gradio,
REM                      port 8001), no Express or React frontend. The Studio does
REM                      not need it: Gradio is offered at the first use (page-packages).
REM
REM     --no-browser    Do not automatically open a browser tab.
REM
REM     --quit-on-close Stop the Studio (server and engine) when the last page is
REM                     closed. It first waits for a running generation, training
REM                     or download to finish.
REM
REM     --port <n>      Web server port (default: 3001).
REM
REM     --mode <m>      NVIDIA card of 4 to 8GB: "normal" or "flux" (the DiT goes
REM                     through the card block by block, see TROUBLESHOOTING.md).
REM                     The choice is saved in hardware_profile.env and kept.
REM
REM     --help          Show this help.
REM =============================================================================

REM Variables already in the environment at launch (set ACESTEP_LM_CUDA_GRAPH=0 then run.bat) win over
REM ACE-Step-1.5\.env: their names are noted here, before the script sets anything.
set "STUDIO_LAUNCH_ENV=%TEMP%\ace-studio-launch-env-%RANDOM%%RANDOM%.txt"
set > "%STUDIO_LAUNCH_ENV%" 2>nul
set "SCRIPT_DIR=%~dp0"
cd /d "%SCRIPT_DIR%"

REM === Argument parsing ========================================================
set "NO_LM=false"
set "GRADIO_ONLY=false"
set "NO_BROWSER=false"
set "QUIT_ON_CLOSE=false"
set "WEB_PORT=3001"
set "HW_MODE_ARG="

:parse_args
if "%~1"=="" goto :args_done


if /i "%~1"=="--no-lm" (
    set "NO_LM=true"
    shift
    goto :parse_args
)
if /i "%~1"=="--gradio-only" (
    set "GRADIO_ONLY=true"
    shift
    goto :parse_args
)
if /i "%~1"=="--no-browser" (
    set "NO_BROWSER=true"
    shift
    goto :parse_args
)
if /i "%~1"=="--quit-on-close" (
    set "QUIT_ON_CLOSE=true"
    shift
    goto :parse_args
)
if /i "%~1"=="--port" goto :take_port
if /i "%~1"=="--mode" (
    set "HW_MODE_ARG=%~2"
    shift
    shift
    goto :parse_args
)
if /i "%~1"=="--help" goto :show_help
if /i "%~1"=="-h" goto :show_help
echo Unknown option: %~1
echo Use --help for the list of options.
pause
exit /b 1

:take_port
set "WEB_PORT=%~2"
if not defined WEB_PORT goto :bad_port
REM What is left without its digits: nothing for a number.
set "PORT_REST="
for /f "delims=0123456789" %%c in ("%WEB_PORT%") do set "PORT_REST=%%c"
if defined PORT_REST goto :bad_port
if %WEB_PORT% LSS 1 goto :bad_port
if %WEB_PORT% GTR 65535 goto :bad_port
shift
shift
goto :parse_args

:bad_port
echo Option --port: a port number is expected, for instance --port 3005.
pause
exit /b 1

:show_help
echo   --no-lm         Start without the local language model (5Hz LM 0.6B).
echo   --gradio-only   Launch only the ACE-Step engine (Gradio UI, port 8001).
echo   --no-browser    Do not automatically open a browser tab.
echo   --quit-on-close Stop the Studio when the last page is closed.
echo   --port ^<n^>      Web server port (default: 3001).
echo   --mode ^<m^>      4 to 8GB NVIDIA card: normal or flux (saved).
echo   --help          Show this help.
exit /b 0

:args_done

REM === Is a session already running? ============================================
REM A second launch must not touch anything: it would empty the first session's caches, fight for the card and the
REM ports, then fail with an obscure error. We look for a listener on the web port ^(3001 by default^) and on the
REM engine port ^(8001, fixed^) and stop before doing anything else. The test is made by PowerShell through .NET
REM ^(the list of listening TCP ports, IPv4 and IPv6^): it does not depend on the language of Windows. It answers with the
REM busy port as exit code, 0 when both are free; any other answer ^(PowerShell unavailable...^) is ignored.
set "CHECK_PORTS=%WEB_PORT%,8001"
if "%GRADIO_ONLY%"=="true" set "CHECK_PORTS=8001"
powershell -NoProfile -Command "$p=@(%CHECK_PORTS%); $l=[Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | ForEach-Object { $_.Port }; $hit=$p | Where-Object { $l -contains $_ } | Select-Object -First 1; if ($hit) { exit $hit }; exit 0" >nul 2>nul
set "BUSY_PORT=!errorlevel!"
if "!BUSY_PORT!"=="%WEB_PORT%" goto :already_running
if "!BUSY_PORT!"=="8001" goto :already_running
goto :not_running
:already_running
echo ========================================
echo   ACE-Step Studio is already running
echo ========================================
echo Port !BUSY_PORT! is already in use: another Studio session, or another program, is using it.
echo This launch is cancelled; the running session is untouched.
if "!BUSY_PORT!"=="%WEB_PORT%" if not "%GRADIO_ONLY%"=="true" echo To use it, open http://localhost:%WEB_PORT% in your browser.
echo To replace it: stop it first, by closing its window or pressing Ctrl+C in it, then launch again.
pause
exit /b 1
:not_running

echo ========================================
if "%GRADIO_ONLY%"=="true" (
    echo   ACE-Step Studio - Gradio only
) else (
    echo   ACE-Step Studio ^(Single Terminal^)
)
if "%NO_LM%"=="true" echo   No local LM mode
echo ========================================

REM === Checks ===================================================================
REM install.bat coupe net ^(fenetre fermee, ordinateur eteint^) : l'environnement qui marchait est encore dans .venv.old.
REM S'il tourne en ce moment, on lui laisse finir son travail.
if not exist ".venv.old" goto :venv_checked
powershell -NoProfile -Command "if (Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'uv.exe' -or ($_.Name -eq 'cmd.exe' -and $_.CommandLine -like '*install.bat*') }) { exit 1 }" >nul 2>nul
if not errorlevel 1 goto :venv_back
echo ERROR: install.bat is still running. Let it finish, then start the Studio again.
pause
exit /b 1
:venv_back
call venv-keep.bat back
:venv_checked
if not exist ".venv\Scripts\python.exe" (
    echo ERROR: Python not found! Run install.bat first
    pause
    exit /b 1
)
if not exist "node\node.exe" (
    echo ERROR: Node.js not found! Run install.bat first
    pause
    exit /b 1
)
if not exist "ACE-Step-1.5" (
    echo ERROR: ACE-Step-1.5 not found!
    pause
    exit /b 1
)

REM === Environment isolation ====================================================
set "TEMP=%SCRIPT_DIR%temp"
set "TMP=%SCRIPT_DIR%temp"
if not exist "%TEMP%" mkdir "%TEMP%"

set "HF_HOME=%SCRIPT_DIR%models"
set "HUGGINGFACE_HUB_CACHE=%SCRIPT_DIR%models"
REM TRANSFORMERS_CACHE retiree : deprecie par la bibliotheque Transformers
REM elle-meme (avertissement FutureWarning, retrait prevu en v5), et
REM redondante ici - HF_HOME ci-dessus couvre deja exactement le meme
REM usage.
set "HF_HUB_ENABLE_HF_TRANSFER=1"
REM HF_XET_HIGH_PERFORMANCE : le reglage equivalent pour Xet, actif par
REM defaut depuis huggingface_hub>=0.32.0 - fixe aux cotes du reglage
REM ci-dessus pour couvrir toute version installee (0.36.x comme 1.x),
REM sans avoir a determiner laquelle est active.
set "HF_XET_HIGH_PERFORMANCE=1"
REM Windows sans mode developpeur ne cree pas de liens symboliques : le cache Hugging Face s'en passe ^(un peu plus
REM de place disque^), l'avertissement repete a chaque telechargement n'apprend rien.
set "HF_HUB_DISABLE_SYMLINKS_WARNING=1"
if not exist "%HF_HOME%" mkdir "%HF_HOME%"

set "TORCH_HOME=%SCRIPT_DIR%models\torch"
if not exist "%TORCH_HOME%" mkdir "%TORCH_HOME%"

set "XDG_CACHE_HOME=%SCRIPT_DIR%cache"
if not exist "%XDG_CACHE_HOME%" mkdir "%XDG_CACHE_HOME%"

if exist "%SCRIPT_DIR%ffmpeg\ffmpeg.exe" (
    set "PATH=%SCRIPT_DIR%ffmpeg;%PATH%"
)

set PYTHONIOENCODING=utf-8
set PYTHONUNBUFFERED=1
set PYTORCH_ALLOC_CONF=expandable_segments:True
set PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True

REM === Node.js in PATH ===========================================================
set "PATH=%SCRIPT_DIR%node;%PATH%"

REM === Pipeline config ===========================================================
set "PYTHON_PATH=%SCRIPT_DIR%.venv\Scripts\python.exe"
REM Filtres de messages connus ^(studio_log_filters.py, voir sa docstring^) : recopies a chaque lancement, comme run.sh,
REM pour qu'une mise a jour du fichier arrive sans reinstaller. Memes commandes qu'install.bat ; un echec ici ne bloque rien.
if exist "studio_log_filters.py" if exist "%PYTHON_PATH%" (
    for /f "delims=" %%p in ('.venv\Scripts\python.exe -c "import site; print(site.getsitepackages()[-1])"') do (
        copy /Y "studio_log_filters.py" "%%p\studio_log_filters.py" >nul 2>nul
        > "%%p\studio_log_filters.pth" echo import studio_log_filters
    )
)
set "ACESTEP_PATH=%SCRIPT_DIR%ACE-Step-1.5"
REM Separation de stems et conversion MIDI : avec le Python du moteur ^(PYTHON_PATH^). Les anciens environnements
REM ^(.venv-demucs, .venv-basicpitch^) ne servent qu'en secours, tant qu'ils existent ^(mise a jour sans relancer install.bat^).
REM Sans ces variables, le serveur chercherait des chemins Linux ^(bin/python3^) et ne les trouverait pas sous Windows.
if exist "%SCRIPT_DIR%.venv-demucs\Scripts\python.exe" set "DEMUCS_PYTHON_PATH=%SCRIPT_DIR%.venv-demucs\Scripts\python.exe"
if exist "%SCRIPT_DIR%.venv-demucs\Scripts\python.exe" set "BASIC_PITCH_PYTHON_PATH=%SCRIPT_DIR%.venv-demucs\Scripts\python.exe"
if exist "%SCRIPT_DIR%.venv-basicpitch\Scripts\python.exe" set "BASIC_PITCH_PYTHON_PATH=%SCRIPT_DIR%.venv-basicpitch\Scripts\python.exe"
REM Profil materiel ^(install.bat, ou ici s'il manque^) : modele par defaut selon la VRAM, comme run.sh.
REM Priorites : DEFAULT_MODEL deja defini, puis ACE-Step-1.5\.env ^(lu plus bas^), puis le profil, puis l'ancien defaut.
REM --mode normal^|flux : saves the choice in the profile first ^(NVIDIA card of 4 to 8GB only^).
if defined HW_MODE_ARG if exist "%SCRIPT_DIR%write-hardware-profile.py" (
    if /i "!HW_MODE_ARG!"=="normal" ("%PYTHON_PATH%" "%SCRIPT_DIR%write-hardware-profile.py" --set-mode normal) else if /i "!HW_MODE_ARG!"=="flux" ("%PYTHON_PATH%" "%SCRIPT_DIR%write-hardware-profile.py" --set-mode flux) else echo Option --mode: normal or flux expected.
)
if exist "%SCRIPT_DIR%hardware_profile.env" goto :hw_profile_read
if not exist "%SCRIPT_DIR%write-hardware-profile.py" goto :hw_profile_done
"%PYTHON_PATH%" "%SCRIPT_DIR%write-hardware-profile.py" 2>nul
:hw_profile_read
if not exist "%SCRIPT_DIR%hardware_profile.env" goto :hw_profile_done
for /f "usebackq tokens=1,* delims==" %%a in ("%SCRIPT_DIR%hardware_profile.env") do (
    set "line=%%a"
    if "!line:~0,3!"=="HW_" set "%%a=%%b"
)
:hw_profile_done
REM The profile's mode ^(install.bat or --mode^), put back below if an HW_MODE line of ACE-Step-1.5\.env changes it.
set "HW_PROFILE_MODE=!HW_MODE!"
if not defined DEFAULT_MODEL if defined HW_DEFAULT_MODEL set "DEFAULT_MODEL=!HW_DEFAULT_MODEL!"
if not defined DEFAULT_MODEL set "DEFAULT_MODEL=marcorez8/acestep-v15-xl-turbo-bf16"
REM Aucun modele de langage aux paliers 1 et 2 ^(4 Go de VRAM ou moins, et mode processeur^).
if /i "!HW_INIT_LLM!"=="false" if not defined INIT_LLM set "INIT_LLM=false" & set "ACESTEP_INIT_LLM=false"
REM Mode processeur : la limite de 600 s d'ACE-Step est faite pour des GPU.
if defined HW_GENERATION_TIMEOUT if not defined ACESTEP_GENERATION_TIMEOUT set "ACESTEP_GENERATION_TIMEOUT=!HW_GENERATION_TIMEOUT!"
REM Carte AMD ou Intel : reglages du moteur repris de ses propres lanceurs ^(start_gradio_ui_rocm.bat, start_gradio_ui_xpu.bat^).
REM MIOPEN_FIND_MODE=FAST : sans lui, le premier decodage audio reste bloque plusieurs minutes. Une valeur deja definie l'emporte.
REM AMD et Intel : pas de compression int8 du modele ^(AMD sous Windows n'a pas torchao, voir install.bat ; ailleurs,
REM elle n'a ete essayee que sur NVIDIA^). A retirer quand un testeur aura confirme qu'elle marche.
if /i "!HW_GPU_BACKEND!"=="rocm" (
    if not defined MIOPEN_FIND_MODE set "MIOPEN_FIND_MODE=FAST"
    if not defined ACESTEP_QUANTIZATION set "ACESTEP_QUANTIZATION=none"
    if not defined TOKENIZERS_PARALLELISM set "TOKENIZERS_PARALLELISM=false"
)
if /i "!HW_GPU_BACKEND!"=="xpu" (
    if not defined SYCL_CACHE_PERSISTENT set "SYCL_CACHE_PERSISTENT=1"
    if not defined ACESTEP_QUANTIZATION set "ACESTEP_QUANTIZATION=none"
    if not defined TOKENIZERS_PARALLELISM set "TOKENIZERS_PARALLELISM=false"
)
set "MANAGE_PIPELINE=true"
set "PORT=%WEB_PORT%"

REM Dataset paths - all under ACE-Step-1.5\, never at the Studio root.
set "DATASETS_DIR=%SCRIPT_DIR%ACE-Step-1.5\datasets"
set "DATASETS_UPLOADS_DIR=%DATASETS_DIR%\uploads"
set "PREPROCESSED_TENSORS_DIR=%DATASETS_DIR%\preprocessed_tensors"
set "TENSOR_DIR=%PREPROCESSED_TENSORS_DIR%"
if not defined EXTRA_ALLOWED_PATHS set "EXTRA_ALLOWED_PATHS=%USERPROFILE%\Music"
if not exist "%PREPROCESSED_TENSORS_DIR%" mkdir "%PREPROCESSED_TENSORS_DIR%"
if not exist "%DATASETS_UPLOADS_DIR%" mkdir "%DATASETS_UPLOADS_DIR%"

REM === Engine .env file ==========================================================
REM Loaded BEFORE command-line options - those must win. A variable already in the environment at launch
REM also wins: the .env does not overwrite it.
if exist "%SCRIPT_DIR%ACE-Step-1.5\.env" (
    echo Loading configuration from ACE-Step-1.5\.env...
    for /f "usebackq tokens=1,* delims==" %%a in ("%SCRIPT_DIR%ACE-Step-1.5\.env") do (
        set "line=%%a"
        if not "!line:~0,1!"=="#" if not "!line!"=="" (
            findstr /b /i /l /c:"%%a=" "%STUDIO_LAUNCH_ENV%" >nul 2>&1 && (echo   ^(environment value kept: %%a^)) || set "%%a=%%b"
        )
    )
)
REM The DiT named in ACE-Step-1.5\.env by the engine's own variable ^(ACESTEP_CONFIG_PATH, the one .env.example documents^):
REM the engine is started with --config_path "%DEFAULT_MODEL%", which used to win over it, so the line did nothing. Like
REM ACESTEP_LM_MODEL_PATH for the LM, it now chooses the DiT, unless DEFAULT_MODEL is given at launch or in the .env.
if defined ACESTEP_CONFIG_PATH (
    findstr /b /i /l /c:"DEFAULT_MODEL=" "%STUDIO_LAUNCH_ENV%" >nul 2>&1 || findstr /b /i /l /c:"DEFAULT_MODEL=" "%SCRIPT_DIR%ACE-Step-1.5\.env" >nul 2>&1 || (
        set "DEFAULT_MODEL=!ACESTEP_CONFIG_PATH!"
        echo   Modele DiT : !ACESTEP_CONFIG_PATH! ^(ACESTEP_CONFIG_PATH de ACE-Step-1.5\.env^).
    )
)
if exist "%STUDIO_LAUNCH_ENV%" del "%STUDIO_LAUNCH_ENV%" >nul 2>&1
REM The mode is set by install.bat or run.bat --mode ^(written in the profile^): an old HW_MODE line in the .env used to
REM override it without a word ^(normal mode chosen, flux mode run^). Without a profile, the .env line keeps its effect.
if not defined HW_PROFILE_MODE goto :hw_mode_kept
if /i "!HW_MODE!"=="!HW_PROFILE_MODE!" goto :hw_mode_kept
echo Attention : ACE-Step-1.5\.env contient HW_MODE=!HW_MODE! ; ignore, le mode reste celui du profil : !HW_PROFILE_MODE!.
echo   Le mode se change par run.bat --mode normal ou --mode flux : retirez cette ligne du .env.
set "HW_MODE=!HW_PROFILE_MODE!"
:hw_mode_kept

REM Flux mode chosen at install time ^(or by --mode^): engine settings for a 4 to 8GB card. A value already set
REM ^(environment or ACE-Step-1.5\.env^) wins.
if /i "!HW_MODE!"=="stream" (
    if defined HW_STREAM_COMPUTE if not defined ACESTEP_STREAM_COMPUTE set "ACESTEP_STREAM_COMPUTE=!HW_STREAM_COMPUTE!"
    if defined HW_STREAM_RESIDENT if not defined ACESTEP_STREAM_RESIDENT set "ACESTEP_STREAM_RESIDENT=!HW_STREAM_RESIDENT!"
    if defined HW_STREAM_RESERVE_GB if not defined ACESTEP_STREAM_RESERVE_GB set "ACESTEP_STREAM_RESERVE_GB=!HW_STREAM_RESERVE_GB!"
    if defined HW_LM_CUDA_GRAPH if not defined ACESTEP_LM_CUDA_GRAPH set "ACESTEP_LM_CUDA_GRAPH=!HW_LM_CUDA_GRAPH!"
)

REM --- Command-line options (override .env) ---
if "%NO_LM%"=="true" (
    set "INIT_LLM=false"
    set "ACESTEP_INIT_LLM=false"
)
if "%NO_BROWSER%"=="true" set "NO_AUTO_BROWSER=true"
if "%QUIT_ON_CLOSE%"=="true" set "STUDIO_QUIT_ON_CLOSE=true"

if exist "cuda_version.txt" (
    set /p CUDA_VERSION=<cuda_version.txt
    echo GPU: !CUDA_VERSION!
)
set "GEN_TO=600"
if defined ACESTEP_GENERATION_TIMEOUT set "GEN_TO=!ACESTEP_GENERATION_TIMEOUT!"
if defined HW_GPU_NAME (
    if /i "!HW_MODE!"=="cpu" (
        echo Profil materiel : mode processeur, palier ACE-Step !HW_ACE_TIER!
        echo Delai de generation : !GEN_TO! s
    ) else if /i "!HW_MODE!"=="stream" (
        if /i "!HW_MODE_PREF!"=="stream" (
            echo Profil materiel : !HW_GPU_NAME!, !HW_VRAM_CLASS_GB! Go : mode flux choisi, DiT bloc par bloc et calcul en bf16 ^(run.bat --mode normal pour revenir^)
        ) else (
            echo Profil materiel : !HW_GPU_NAME!, petite carte ^(!HW_VRAM_CLASS_GB! Go^) : mode flux, DiT bloc par bloc et audio decode par la carte
        )
        echo Delai de generation : !GEN_TO! s
    ) else (
        echo Profil materiel : !HW_GPU_NAME!, !HW_VRAM_CLASS_GB! Go, palier ACE-Step !HW_ACE_TIER!
    )
    set "LM_TXT=active"
    if /i "!INIT_LLM!"=="false" set "LM_TXT=desactive"
    echo Modele par defaut : !DEFAULT_MODEL!, modele de langage !LM_TXT!
)

REM === Gradio-only mode ==========================================================
if "%GRADIO_ONLY%"=="true" (
    set "INIT_LLM_ARG=true"
    if "%NO_LM%"=="true" set "INIT_LLM_ARG=false"

    REM Gradio, installed on demand in page-packages: that folder goes before the .venv, for this page only.
    "%PYTHON_PATH%" "%SCRIPT_DIR%gradio-page.py"
    if errorlevel 1 (
        pause
        exit /b 1
    )
    if defined PYTHONPATH (set "PYTHONPATH=%SCRIPT_DIR%page-packages;!PYTHONPATH!") else set "PYTHONPATH=%SCRIPT_DIR%page-packages"
    REM Flux mode: the Studio's server asks the engine for it ^(pipeline-manager.ts^); here the launcher does.
    if /i "!HW_MODE!"=="stream" if not defined ACESTEP_SMALL_GPU_STREAM set "ACESTEP_SMALL_GPU_STREAM=1"

    echo.
    echo ========================================
    echo   Gradio UI: http://127.0.0.1:8001
    echo   Ctrl+C to stop
    echo ========================================
    echo.

    cd /d "%SCRIPT_DIR%ACE-Step-1.5"
    "%PYTHON_PATH%" -u -m acestep.acestep_v15_pipeline ^
        --config_path "%DEFAULT_MODEL%" ^
        --port 8001 ^
        --init_service true ^
        --init_llm "!INIT_LLM_ARG!" ^
        --enable-api ^
        --allowed-path "%USERPROFILE%\Music" ^
        --allowed-path "%EXTRA_ALLOWED_PATHS%" ^
        --offload_to_cpu true
    goto :end
)

REM === Attente Smart App Control ==================================================
REM install.bat cree sac_pending.txt quand Windows refusait encore des fichiers natifs a la fin de l'installation.
REM On attend ici qu'il les accepte ^(20 minutes au plus^) plutot que de laisser le moteur echouer en boucle.
if not exist "%SCRIPT_DIR%sac_pending.txt" goto :sac_wait_done
set "SAC_TRY=0"
echo.
echo Windows verifie encore certains fichiers de l'installation ^(Smart App Control^). Attente en cours...
:sac_wait
set "SAC_BAD=0"
"%PYTHON_PATH%" "%SCRIPT_DIR%check-imports.py" main 2>nul
if errorlevel 1 set "SAC_BAD=1"
"%PYTHON_PATH%" "%SCRIPT_DIR%check-imports.py" tools 2>nul
if errorlevel 1 set "SAC_BAD=1"
REM Ancien .venv-basicpitch encore la : .venv-demucs est peut-etre l'ancien ^(sans basic-pitch^), on n'y
REM controle que Demucs. Sinon, Demucs et basic-pitch ensemble ^(groupe audiotools^).
if exist "%SCRIPT_DIR%.venv-basicpitch\Scripts\python.exe" (
    "%SCRIPT_DIR%.venv-basicpitch\Scripts\python.exe" "%SCRIPT_DIR%check-imports.py" basicpitch 2>nul
    if errorlevel 1 set "SAC_BAD=1"
    if exist "%SCRIPT_DIR%.venv-demucs\Scripts\python.exe" (
        "%SCRIPT_DIR%.venv-demucs\Scripts\python.exe" "%SCRIPT_DIR%check-imports.py" demucs 2>nul
        if errorlevel 1 set "SAC_BAD=1"
    )
) else if exist "%SCRIPT_DIR%.venv-demucs\Scripts\python.exe" (
    "%SCRIPT_DIR%.venv-demucs\Scripts\python.exe" "%SCRIPT_DIR%check-imports.py" audiotools 2>nul
    if errorlevel 1 set "SAC_BAD=1"
)
if exist "%SCRIPT_DIR%ffmpeg\ffmpeg.exe" (
    "%SCRIPT_DIR%ffmpeg\ffmpeg.exe" -version >nul 2>nul
    if errorlevel 1 set "SAC_BAD=1"
)
REM ffprobe n'est pas attendu : refuse, le serveur lit la duree des morceaux avec Python ^(audio-duration.ts^).
if "%SAC_BAD%"=="0" goto :sac_wait_ok
set /a SAC_TRY+=1
if %SAC_TRY% GEQ 60 goto :sac_wait_giveup
echo   Essai %SAC_TRY% sur 60 - nouvel essai dans 20 secondes...
timeout /t 20 /nobreak >nul
goto :sac_wait
:sac_wait_giveup
echo   Des fichiers sont toujours refuses : demarrage quand meme ^(le Studio nommera le fichier en cause^).
goto :sac_wait_done
:sac_wait_ok
del "%SCRIPT_DIR%sac_pending.txt"
echo   OK - Windows a accepte les fichiers.
:sac_wait_done

REM === npm dependencies ===========================================================
REM Avant, ces paquets n'etaient installes que si node_modules MANQUAIT : apres un git pull qui apporte un nouveau
REM paquet, la compilation ne le trouvait pas. On compare la liste du depot a celle de la derniere installation.
call :npm_packages "app"
if errorlevel 1 exit /b 1
call :npm_packages "app\server"
if errorlevel 1 exit /b 1

REM === Compilation du frontend : app\dist manque, ou la version du depot a change ===
REM Avant, l'interface n'etait compilee que si app\dist MANQUAIT : apres un git pull, l'ancienne interface
REM restait servie. On note la version ^(git rev-parse HEAD^) dans app\dist\.build-commit et on recompile
REM quand elle differe. La compilation se fait dans app\dist.tmp : un echec garde l'ancienne interface.
REM Sans git, seule l'absence de app\dist declenche la compilation.
set "FRONT_NOW="
set "FRONT_BUILT="
set "FRONT_BUILD="
where git >nul 2>&1
if not errorlevel 1 for /f %%h in ('git -C "%SCRIPT_DIR%." rev-parse HEAD 2^>nul') do set "FRONT_NOW=%%h"
if exist "app\dist\.build-commit" set /p FRONT_BUILT=<"app\dist\.build-commit"
if not exist "app\dist\index.html" set "FRONT_BUILD=1"
REM Empty files: the computer was cut off just after the build, and the page stayed blank.
for %%F in ("app\dist\index.html" "app\dist\assets\*.js") do if %%~zF==0 set "FRONT_BUILD=1"
if defined FRONT_NOW if /i not "!FRONT_NOW!"=="!FRONT_BUILT!" set "FRONT_BUILD=1"
if not defined FRONT_BUILD goto :front_done
echo Compilation du frontend...
if exist "app\dist.tmp" rmdir /s /q "app\dist.tmp"
cd /d "%SCRIPT_DIR%app"
call "%SCRIPT_DIR%node\npx.cmd" vite build --outDir dist.tmp --emptyOutDir
set "FRONT_RC=!errorlevel!"
cd /d "%SCRIPT_DIR%"
if not "!FRONT_RC!"=="0" goto :front_failed
if exist "app\dist" rmdir /s /q "app\dist"
ren "app\dist.tmp" "dist"
if defined FRONT_NOW >"app\dist\.build-commit" echo !FRONT_NOW!
goto :front_done
:front_failed
echo ATTENTION : la compilation du frontend a echoue. L'ancienne interface est conservee si elle existe.
if exist "app\dist.tmp" rmdir /s /q "app\dist.tmp"
:front_done

REM === Output directories ==========================================================
if not exist "app\data" mkdir "app\data"
if not exist "app\server\public\audio" mkdir "app\server\public\audio"

echo.
echo ========================================
echo   Single terminal mode
echo   Express + Pipeline + Frontend
echo   UI: http://localhost:%WEB_PORT%
echo   Close this window to stop all
echo ========================================
echo.

REM === Start Express (manages everything, opens browser when pipeline ready) ======
"%SCRIPT_DIR%node\node.exe" "%SCRIPT_DIR%app\server\node_modules\tsx\dist\cli.mjs" "%SCRIPT_DIR%app\server\src\index.ts"

if errorlevel 1 (
    echo.
    echo ERROR starting server!
    pause
    exit /b 1
)

:end
if "%QUIT_ON_CLOSE%"=="true" exit /b 0
pause
exit /b 0

REM === Installe les paquets npm du dossier %1 si leur liste a change ===
REM --no-save : package-lock.json est suivi par git, npm ne doit pas le reecrire (le git pull suivant serait refuse).
:npm_packages
set "NPM_HAD="
if exist "%SCRIPT_DIR%%~1\node_modules" set "NPM_HAD=1"
fc /b "%SCRIPT_DIR%%~1\package-lock.json" "%SCRIPT_DIR%%~1\node_modules\.studio-lock.json" >nul 2>&1
if not errorlevel 1 exit /b 0
echo Installing npm dependencies: %~1
cd /d "%SCRIPT_DIR%%~1"
call "%SCRIPT_DIR%node\npm.cmd" install --no-save --no-audit --no-fund
set "NPM_RC=!errorlevel!"
cd /d "%SCRIPT_DIR%"
if "!NPM_RC!"=="0" (
    copy /y "%SCRIPT_DIR%%~1\package-lock.json" "%SCRIPT_DIR%%~1\node_modules\.studio-lock.json" >nul
    exit /b 0
)
if not defined NPM_HAD exit /b 1
echo ATTENTION : l'installation a echoue ^(reseau ?^). Les paquets en place sont gardes, nouvel essai au prochain lancement.
exit /b 0
