"""Tests of python-constraints.txt and of its use by install.sh, install.bat and the CI.

The installers used to take whatever version of most Python packages was out on the day of the install. Twice a release
broke fresh installs (PEFT 1.0 for the LoRA; opentelemetry-api 1.46, 2026-12-04, for every engine request), and the bound
came after. python-constraints.txt holds the exact versions of a working install; these tests keep it complete and used.
"""
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parent
CONSTRAINTS = ROOT / "python-constraints.txt"
# The packages decided elsewhere: torch and its family by the CUDA stack the user picks (torch 2.11 needs setuptools < 82,
# torch 2.14 does not), the NVIDIA and CUDA wheels by torch, flash-attn by its own wheel URL, pip by itself.
NOT_PINNED = re.compile(r"^(torch|torchaudio|torchvision|torchcodec|triton|triton-windows|setuptools|pip|flash-attn)$|^(nvidia-|cuda-)")


def _norm(name):
    return re.sub(r"[-_.]+", "-", name).lower()


def _pins():
    pins = {}
    for line in CONSTRAINTS.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line:
            name, _, version = line.partition("==")
            pins[_norm(name)] = version.strip()
    return pins


def _package_line(text, start):
    """The packages of the installer's main install command (from `start` to the end of the command)."""
    i = text.index(start)
    chunk = text[i:].split("\n")
    command = []
    for line in chunk:
        command.append(line.rstrip("\\").rstrip("^"))
        if not line.rstrip().endswith(("\\", "^")):
            break
    words = [w for w in " ".join(command).split() if w not in ("uv", "pip", "install", "python-constraints.txt")]
    return [re.split(r"[<>=\[ ]", w.strip('"'))[0] for w in words if not w.startswith("-")]


class ConstraintsFileTests(unittest.TestCase):
    def test_every_line_is_an_exact_pin(self):
        for line in CONSTRAINTS.read_text(encoding="utf-8").splitlines():
            line = line.split("#", 1)[0].strip()
            if line:
                self.assertRegex(line, r"^[A-Za-z0-9][A-Za-z0-9._-]*==[0-9][A-Za-z0-9.+-]*$")

    def test_torch_and_what_the_cuda_stack_decides_are_left_out(self):
        self.assertEqual([n for n in _pins() if NOT_PINNED.search(n)], [])

    def test_every_package_of_the_installers_main_line_is_pinned(self):
        pins = _pins()
        lines = {
            "install.sh": _package_line((ROOT / "install.sh").read_text(encoding="utf-8"), 'uv pip install "transformers'),
            "install.bat": _package_line((ROOT / "install.bat").read_text(encoding="utf-8"), 'uv pip install "transformers'),
            "ci.yml": _package_line((ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8"), 'pip install -c python-constraints.txt "transformers'),
        }
        for where, names in lines.items():
            self.assertGreater(len(names), 25, where)
            missing = [n for n in names if _norm(n) not in pins and n != "pytest"]
            self.assertEqual(missing, [], where)

    def test_the_optimizer_prodigy_is_installed(self):
        # Offered by the training screen, and never installed: AdamW took its place without a word.
        for name in ("install.sh", "install.bat"):
            self.assertIn("prodigyopt", _package_line((ROOT / name).read_text(encoding="utf-8"), 'uv pip install "transformers'), name)

    def test_the_pins_keep_the_bounds_the_installers_set(self):
        # transformers 5.24 with huggingface-hub 1.x, checked on an RTX 5060 under Linux and Windows (same songs, bit
        # for bit, as 4.57.6 / hub 0.36.2).
        pins = _pins()
        self.assertTrue(pins["transformers"].startswith("5.24."))
        self.assertTrue(pins["huggingface-hub"].startswith("1."))
        self.assertTrue(pins["peft"].startswith("0."))
        self.assertTrue(pins["torchao"].startswith("0.18."))
        # The three places that install it ask for the same series: without its upper bound, 0.18 came by itself in
        # September and broke every generation of the normal mode.
        for name in ("install.sh", "install.bat", ".github/workflows/ci.yml"):
            self.assertIn('"torchao>=0.18.0,<0.19.0"', (ROOT / name).read_text(encoding="utf-8"), name)
        self.assertNotIn("gradio", pins)  # page-requirements.txt
        self.assertEqual(pins["diffusers"], "0.43.0")
        major, minor = (int(x) for x in pins["opentelemetry-api"].split(".")[:2])
        self.assertLess((major, minor), (1, 46))


class DiffusersTests(unittest.TestCase):
    def test_diffusers_is_installed_with_its_dependencies_in_the_main_line(self):
        # diffusers 0.40 needed huggingface-hub 1.23 or later while transformers 4.57 needed it below 1.0: it was
        # installed apart with --no-deps, and the cover worker had to stand in for two hub functions. With hub 1.x
        # it resolves with the rest.
        for where, start in (("install.sh", 'uv pip install "transformers'), ("install.bat", 'uv pip install "transformers'),
                             (".github/workflows/ci.yml", 'pip install -c python-constraints.txt "transformers')):
            with self.subTest(where=where):
                text = (ROOT / where).read_text(encoding="utf-8")
                self.assertIn("diffusers", _package_line(text, start))
                self.assertNotRegex(text, r"diffusers==[0-9.]+\"? --no-deps")
                self.assertNotIn("<4.58", text)
                self.assertNotIn('"huggingface-hub<1.0"', text)


class ConstraintsUseTests(unittest.TestCase):
    def test_install_sh_applies_them_to_the_main_venv_only(self):
        text = (ROOT / "install.sh").read_text(encoding="utf-8")
        set_at = text.index('export UV_CONSTRAINT="$SCRIPT_DIR/python-constraints.txt"')
        self.assertLess(text.index("uv venv --python 3.12.3 .venv"), set_at)
        self.assertLess(set_at, text.index("uv pip install hatchling"))
        unset_at = text.index("unset UV_CONSTRAINT")
        self.assertLess(text.index('uv pip install "transformers'), unset_at)
        self.assertLess(unset_at, text.index("[8/12]"))  # lifted for the rest of the install

    def test_install_bat_applies_them_to_the_main_venv_only(self):
        text = (ROOT / "install.bat").read_text(encoding="utf-8")
        set_at = text.index('set "UV_CONSTRAINT=%~dp0python-constraints.txt"')
        self.assertLess(text.index(":python_ok"), set_at)
        self.assertLess(set_at, text.index("uv pip install hatchling"))
        unset_at = text.index('set "UV_CONSTRAINT="')
        self.assertLess(text.index('uv pip install "transformers'), unset_at)
        self.assertLess(unset_at, text.index("[8/12]"))

    def test_the_ci_installs_with_them(self):
        text = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        self.assertIn('pip install -c python-constraints.txt "transformers', text)


if __name__ == "__main__":
    unittest.main()
