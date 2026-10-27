"""Create and verify a task-local Python environment for image-to-AutoCAD.

The script deliberately installs into a venv below the job (or an explicitly
chosen runtime directory); it never writes packages to the system interpreter.
"""
from __future__ import annotations

import argparse
import os
import json
from pathlib import Path
import subprocess
import sys

SKILL = Path(__file__).resolve().parents[1]
REQUIREMENTS = SKILL / "scripts" / "requirements.txt"
IMPORTS = {
    "ezdxf": "ezdxf", "Pillow": "PIL", "numpy": "numpy",
    "opencv-python-headless": "cv2", "scipy": "scipy", "scikit-image": "skimage",
    "pymupdf": "fitz", "shapely": "shapely", "svgpathtools": "svgpathtools",
    "fonttools": "fontTools", "matplotlib": "matplotlib",
    "jsonschema": "jsonschema", "referencing": "referencing",
}

def _base_python() -> Path:
    requested = os.environ.get("ITC_BASE_PYTHON")
    if requested:
        return Path(requested).expanduser().resolve()
    launcher = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "py.exe"
    if launcher.is_file():
        try:
            out = subprocess.check_output([str(launcher), "-3.12", "-c", "import sys; print(sys.executable)"], text=True, stderr=subprocess.DEVNULL).strip()
            if out:
                return Path(out).resolve()
        except (OSError, subprocess.CalledProcessError):
            pass
    return Path(sys.executable).resolve()

def _venv_python(root: Path) -> Path:
    return root / ("Scripts/python.exe" if os.name == "nt" else "bin/python")

def _assert_target(root: Path, base: Path) -> None:
    root = root.resolve()
    protected = {base.resolve(), Path(sys.prefix).resolve(), Path(sys.base_prefix).resolve()}
    if root in protected:
        raise ValueError(f"Refusing to install into system Python directory: {root}")
    if root == Path(__file__).resolve().parents[1]:
        raise ValueError("Runtime directory cannot be the skill directory")

def _check_imports(python: Path) -> list[str]:
    code = "import importlib.util, json; mods=json.loads(%r); print(json.dumps({k: bool(importlib.util.find_spec(v)) for k,v in mods.items()}))" % json.dumps(IMPORTS)
    raw = subprocess.check_output([str(python), "-c", code], text=True)
    status = json.loads(raw)
    return [name for name, ok in status.items() if not ok]

def main() -> int:
    parser = argparse.ArgumentParser(description="Create a task-local image-to-AutoCAD venv and verify imports.")
    parser.add_argument("--job", type=Path, help="Task directory; default runtime is <job>/.venv")
    parser.add_argument("--venv", type=Path, help="Explicit runtime directory")
    parser.add_argument("--python", type=Path, help="Base Python; default prefers py -3.12")
    parser.add_argument("--requirements", type=Path, default=REQUIREMENTS)
    parser.add_argument("--skip-install", action="store_true", help="Only verify an existing venv")
    args = parser.parse_args()
    base = (args.python or _base_python()).expanduser().resolve()
    if not base.is_file():
        raise FileNotFoundError(f"Base Python not found: {base}")
    root = (args.venv or ((args.job or Path.cwd()) / ".venv")).expanduser().resolve()
    python = _venv_python(root)
    # Verification of an already-created venv is safe even when this script is
    # invoked by that venv's interpreter; installation still refuses protected
    # system prefixes below.
    if not (args.skip_install and python.is_file()):
        _assert_target(root, base)
    created = False
    if not python.is_file():
        root.parent.mkdir(parents=True, exist_ok=True)
        print(f"Creating task-local venv: {root}")
        subprocess.run([str(base), "-m", "venv", str(root)], check=True)
        created = True
    if not python.is_file():
        raise RuntimeError(f"venv creation completed without interpreter: {python}")
    if not args.skip_install:
        req = args.requirements.expanduser().resolve()
        if not req.is_file():
            raise FileNotFoundError(f"Requirements file not found: {req}")
        subprocess.run([str(python), "-m", "pip", "install", "--disable-pip-version-check", "-r", str(req)], check=True)
    missing = _check_imports(python)
    if missing:
        raise RuntimeError("Import smoke failed for: " + ", ".join(missing))
    print(f"Environment ready: {python}")
    print(f"Created this run: {created}; system interpreter unchanged: true")
    return 0

if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, RuntimeError, ValueError) as exc:
        print(f"bootstrap_env failed: {exc}", file=sys.stderr)
        raise SystemExit(2)
