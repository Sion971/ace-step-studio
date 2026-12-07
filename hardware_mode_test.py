"""Tests of hardware-mode.sh (run by CI; bash only, no card needed)."""
import pathlib
import subprocess

HERE = pathlib.Path(__file__).parent


def bash(script):
    out = subprocess.run(["bash", "-c", f'source "{HERE / "hardware-mode.sh"}"; {script}'],
                         capture_output=True, text=True, check=True)
    return out.stdout


def test_the_profile_mode_wins_over_an_engine_env_line():
    # ACE-Step-1.5/.env still says HW_MODE=stream (an old flux test); the profile says gpu (./run.sh --mode normal).
    out = bash('HW_MODE=stream; hw_profile_mode_wins gpu; echo "mode=$HW_MODE"')
    assert out.splitlines()[-1] == "mode=gpu"
    assert "HW_MODE=stream" in out and "--mode" in out  # says which line and how to change the mode


def test_nothing_said_when_they_agree_or_without_a_profile():
    assert bash('HW_MODE=stream; hw_profile_mode_wins stream; echo "mode=$HW_MODE"') == "mode=stream\n"
    assert bash('HW_MODE=stream; hw_profile_mode_wins ""; echo "mode=$HW_MODE"') == "mode=stream\n"


def test_run_sh_applies_it_after_the_engine_env():
    run = (HERE / "run.sh").read_text()
    env_read = run.index('source "$SCRIPT_DIR/ACE-Step-1.5/.env"')
    assert run.index('hw_profile_mode_wins "$HW_PROFILE_MODE"') > env_read
    assert run.index('HW_PROFILE_MODE="${HW_MODE:-}"') < env_read
