"""Check, provision and invoke the Skill without changing global Python packages."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import hashlib
import importlib
import importlib.metadata
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile

from runtime_support import cad_executable, cad_font, poppler_executable

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / 'scripts'
REQUIREMENTS = ROOT / 'requirements.txt'
NATIVE = SCRIPTS / 'cad_native'
PACKAGES = {'jsonschema': 'jsonschema', 'openpyxl': 'openpyxl', 'pdf2image': 'pdf2image',
            'pdfplumber': 'pdfplumber', 'pypdf': 'pypdf', 'Pillow': 'PIL'}
COMMANDS = ('prepare_pages', 'drawing_inventory', 'inspect_drawing', 'convert_drawings', 'crop_terminal_regions',
            'validate_json', 'draw_layout', 'prepare_connection_views', 'merge_and_validate',
            'export_results', 'draw_evidence', 'prepare_quality_audit', 'verify_delivery', 'verify_project_delivery', 'build_review', 'finalize_review')


def cache_path(explicit=None):
    base = Path(explicit or os.getenv('TERMINAL_SKILL_CACHE') or Path.home() / '.cache' / 'zelos' / 'terminal-tools')
    digest = hashlib.sha256(REQUIREMENTS.read_bytes())
    for source in sorted(NATIVE.iterdir()):
        if source.is_file():
            digest.update(source.name.encode()); digest.update(source.read_bytes())
    digest.update(f'{sys.version_info[:2]}-{sys.platform}-{platform.machine()}'.encode())
    return base.expanduser().resolve() / digest.hexdigest()[:16]


def cached_python(cache):
    return cache / 'python' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')


def environment(cache):
    env = os.environ.copy()
    env.update(PYTHONDONTWRITEBYTECODE='1', PYTHONUTF8='1', PYTHONIOENCODING='utf-8')
    settings = cache / 'native-settings.json'
    if settings.is_file():
        value = json.loads(settings.read_text(encoding='utf-8'))
        if not isinstance(value, dict) or not isinstance(value.get('poppler_path'), str):
            raise RuntimeError(f'Invalid native dependency settings: {settings}')
        if not env.get('POPPLER_PATH'):
            env['POPPLER_PATH'] = value['poppler_path']
    binary = cache / 'cad' / ('zelos-cad.exe' if os.name == 'nt' else 'zelos-cad')
    if binary.is_file() and not env.get('TERMINAL_CAD_CONVERTER'):
        env['TERMINAL_CAD_CONVERTER'] = str(binary)
    return env


def compatible_python():
    """Check a fixed set of interpreter launchers, never walk the user's disk."""
    if (3, 11) <= sys.version_info[:2] < (3, 14):
        return None
    candidates = []
    launcher = shutil.which('py') if os.name == 'nt' else None
    for version in ('3.12', '3.13', '3.11'):
        if launcher:
            candidates.append([launcher, '-' + version])
        binary = shutil.which('python' + version)
        if binary:
            candidates.append([binary])
    for command in candidates:
        try:
            probe_env = {key: value for key, value in os.environ.items() if key != 'PYLAUNCHER_ALLOW_INSTALL'}
            probe_env['PYTHONIOENCODING'] = 'utf-8'
            probe = subprocess.run([*command, '-c', 'import sys; print(sys.executable); sys.exit(not ((3,11) <= sys.version_info[:2] < (3,14)))'],
                                   capture_output=True, text=True, encoding='utf-8', timeout=5,
                                   env=probe_env,
                                   creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
            if probe.returncode == 0:
                binary = probe.stdout.strip()
                if Path(binary).is_file():
                    return binary
        except (OSError, subprocess.TimeoutExpired):
            continue
    return None


def execute(command, *, env=None, cwd=None):
    return subprocess.run([str(value) for value in command], env=env, cwd=cwd,
                          stdin=subprocess.DEVNULL, stdout=sys.stdout, stderr=sys.stderr,
                          creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)


def check(cad=False):
    result = {'ready': True, 'python': sys.executable, 'packages': {}, 'native': {}, 'problems': []}
    if not (3, 11) <= sys.version_info[:2] < (3, 14):
        result['problems'].append('Use Python 3.11–3.13 (on Windows: py -3.12).')
    expected = dict(line.split('==') for line in REQUIREMENTS.read_text().splitlines() if line and not line.startswith('#'))
    for package, module in PACKAGES.items():
        try:
            importlib.import_module(module)
            version = importlib.metadata.version(package)
            result['packages'][package] = version
            if version != expected[package]:
                result['problems'].append(f'{package}: expected {expected[package]}, found {version}')
        except Exception as error:
            result['packages'][package] = None
            result['problems'].append(f'{package}: {error}')
    for name in ('pdfinfo', 'pdftoppm'):
        try:
            path = poppler_executable(name)
            probe = subprocess.run([path, '-v'], capture_output=True, timeout=15,
                                   creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
            if probe.returncode != 0:
                raise RuntimeError(f'{name} could not execute (exit {probe.returncode})')
            result['native'][name] = path
        except Exception as error:
            result['problems'].append(str(error))
    if cad:
        try:
            binary = cad_executable()
            probe = subprocess.run([str(binary)], capture_output=True, timeout=15,
                                   creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
            if probe.returncode != 2 or b'Usage: zelos-cad ' not in probe.stderr:
                raise RuntimeError('CAD executable is not the bundled zelos-cad protocol')
            from PIL import ImageFont
            font = cad_font()
            ImageFont.truetype(str(font), 16)
            result['native'].update(cad=str(binary), font=str(font))
        except Exception as error:
            result['problems'].append(str(error))
    result['ready'] = not result['problems']
    if not result['ready']:
        result['help'] = 'Run runtime.py setup [--cad]; native installation details: references/runtime.md'
        result['dependency_guidance'] = ('Do not recursively search drives, user homes or application trees for executables. '
            'For an existing Poppler bin use runtime.py setup --poppler-path <bin>; otherwise report the missing native dependency. '
            'Run setup directly without piping to tail/head so its progress and exit code remain visible.')
    return result


@contextmanager
def setup_lock(cache):
    cache.mkdir(parents=True, exist_ok=True)
    lock = cache / '.setup.lock'
    try:
        with lock.open('x', encoding='utf-8') as stream:
            stream.write(str(os.getpid()))
    except FileExistsError:
        raise RuntimeError(f'Another setup owns {lock}. Retry after it finishes; if interrupted, verify its PID has exited before removing this lock.')
    try:
        yield
    finally:
        lock.unlink()


def install(args, cache):
    if not (3, 11) <= sys.version_info[:2] < (3, 14):
        raise RuntimeError('Use Python 3.11–3.13 to run setup (Windows: py -3.12 scripts/runtime.py setup).')
    with setup_lock(cache):
        poppler = getattr(args, 'poppler_path', None)
        if poppler:
            from runtime_support import poppler_path
            poppler = poppler_path(poppler)
            for name in ('pdfinfo', 'pdftoppm'):
                probe = subprocess.run([str(Path(poppler) / (name + ('.exe' if os.name == 'nt' else ''))), '-v'],
                                       capture_output=True, timeout=15,
                                       creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
                if probe.returncode:
                    raise RuntimeError(f'{name} cannot execute from {poppler}')
        python = cached_python(cache)
        marker = cache / 'python-ready.json'
        if not marker.exists():
            if not python.is_file():
                run = execute([sys.executable, '-m', 'venv', cache / 'python'])
                if run.returncode:
                    raise RuntimeError('Creating isolated Python failed; Linux may require python3-venv.')
            command = [python, '-m', 'pip', 'install', '--disable-pip-version-check', '--only-binary=:all:', '-r', REQUIREMENTS]
            if args.wheelhouse:
                command.extend(['--no-index', '--find-links', args.wheelhouse.resolve()])
            if execute(command, env=environment(cache)).returncode:
                raise RuntimeError('Dependency installation failed; no ready marker was written. Retry setup after correcting the error.')
            marker.write_text(json.dumps({'requirements_sha256': hashlib.sha256(REQUIREMENTS.read_bytes()).hexdigest()}))
        if poppler:
            settings = cache / 'native-settings.json'
            temporary = settings.with_suffix('.tmp')
            temporary.write_text(json.dumps({'poppler_path': poppler}), encoding='utf-8')
            temporary.replace(settings)
        if args.cad:
            binary = cache / 'cad' / ('zelos-cad.exe' if os.name == 'nt' else 'zelos-cad')
            if not binary.exists() and not os.getenv('TERMINAL_CAD_CONVERTER') and not shutil.which('zelos-cad'):
                dotnet = shutil.which('dotnet')
                if not dotnet:
                    raise RuntimeError('Building CAD requires .NET SDK 10; install it or provide a published zelos-cad via TERMINAL_CAD_CONVERTER.')
                machine = platform.machine().lower()
                arch = 'x64' if machine in ('amd64', 'x86_64') else 'arm64' if machine in ('aarch64', 'arm64') else None
                system = 'win' if os.name == 'nt' else 'linux' if sys.platform == 'linux' else sys.platform
                rid = f'{system}-{arch}'
                if rid not in ('win-x64', 'linux-x64', 'linux-arm64'):
                    raise RuntimeError(f'CAD source build is not configured for {sys.platform}/{machine}. Provide a compatible executable.')
                # Build outside the installed skill. Skill packages stay portable and read-only.
                with tempfile.TemporaryDirectory(prefix='cad-build-', dir=cache) as temporary:
                    build = Path(temporary)
                    shutil.copytree(NATIVE, build / 'source')
                    command = [dotnet, 'publish', build / 'source/CadConverter.csproj', '-c', 'Release', '-r', rid,
                               '--self-contained', 'true', '-p:RestoreLockedMode=true',
                               '-o', build / 'publish']
                    if execute(command, env=environment(cache)).returncode:
                        raise RuntimeError('CAD build failed. Its Python dependency cache remains usable.')
                    (build / 'publish').rename(cache / 'cad')
    return python


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache-dir', type=Path, help='Writable dependency cache, outside the installed Skill')
    sub = parser.add_subparsers(dest='command', required=True)
    doctor = sub.add_parser('doctor'); doctor.add_argument('--cad', action='store_true')
    setup = sub.add_parser('setup'); setup.add_argument('--cad', action='store_true')
    setup.add_argument('--wheelhouse', type=Path, help='Install Python dependencies offline from these wheels')
    setup.add_argument('--poppler-path', type=Path, help='Validate and remember an existing native Poppler bin directory')
    run = sub.add_parser('run'); run.add_argument('script', choices=COMMANDS); run.add_argument('arguments', nargs=argparse.REMAINDER)
    args = parser.parse_args()
    python = compatible_python()
    if python:
        return execute([python, __file__, *sys.argv[1:]], env={**os.environ, 'PYTHONIOENCODING': 'utf-8', 'PYTHONUTF8': '1'}).returncode
    cache = cache_path(args.cache_dir)
    env = environment(cache)
    python = cached_python(cache)
    if args.command == 'setup':
        python = install(args, cache)
        env = environment(cache)
    if args.command == 'run':
        # No automatic installs or downloads during task execution.
        return execute([python if python.is_file() else sys.executable, SCRIPTS / (args.script + '.py'),
                        *args.arguments], env=env).returncode
    if python.is_file() and Path(sys.executable).absolute() != python.absolute():
        return execute([python, __file__, '--cache-dir', str(args.cache_dir or cache.parent), 'doctor',
                        *(['--cad'] if args.cad else [])], env=env).returncode
    os.environ.update(env)
    result = check(args.cad)
    result['cache'] = str(cache)
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result['ready'] else 1


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (RuntimeError, OSError, ValueError, subprocess.TimeoutExpired) as error:
        print(json.dumps({'ready': False, 'error': str(error)}, ensure_ascii=False), file=sys.stderr)
        raise SystemExit(1)
