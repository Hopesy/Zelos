"""Portable discovery shared by Skill scripts; no application imports."""
import os
from pathlib import Path
import shutil


def filesystem_path(value):
    """Windows Unicode extended paths work without registry or admin changes.
    Use only for filesystem access; published references remain relative paths.
    """
    path = os.path.abspath(os.path.expanduser(str(value)))
    if os.name == 'nt' and not path.startswith('\\\\?\\'):
        path = '\\\\?\\UNC\\' + path[2:] if path.startswith('\\\\') else '\\\\?\\' + path
    return Path(path)


def poppler_path(explicit=None):
    configured = explicit or os.getenv('POPPLER_PATH')
    if not configured:
        return None  # pdf2image uses PATH
    directory = Path(configured).expanduser().resolve()
    suffix = '.exe' if os.name == 'nt' else ''
    if not all((directory / (name + suffix)).is_file() for name in ('pdfinfo', 'pdftoppm')):
        raise RuntimeError(f'Poppler directory must contain pdfinfo and pdftoppm: {directory}')
    return str(directory)


def poppler_executable(name):
    directory = poppler_path()
    candidate = str(Path(directory) / (name + ('.exe' if os.name == 'nt' else ''))) if directory else shutil.which(name)
    if not candidate:
        raise RuntimeError(f'Missing {name}; install Poppler or set POPPLER_PATH. See references/runtime.md')
    return candidate


def cad_executable(explicit=None):
    configured = explicit or os.getenv('TERMINAL_CAD_CONVERTER')
    candidate = str(Path(configured).expanduser().resolve()) if configured else shutil.which('zelos-cad')
    if not candidate or not Path(candidate).is_file() or not os.access(candidate, os.X_OK):
        raise RuntimeError('CAD converter missing or not executable; run runtime.py setup --cad or set TERMINAL_CAD_CONVERTER. See references/runtime.md')
    return Path(candidate)


def cad_font():
    explicit = os.getenv('TERMINAL_CAD_FONT')
    candidates = [explicit] if explicit else [
        'C:/Windows/Fonts/simhei.ttf', 'C:/Windows/Fonts/msyh.ttc',
        '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
        '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
        '/System/Library/Fonts/PingFang.ttc',
    ]
    for value in candidates:
        if value and Path(value).is_file():
            return Path(value)
    raise RuntimeError('CAD Chinese font missing; install a CJK font or set TERMINAL_CAD_FONT. See references/runtime.md')
