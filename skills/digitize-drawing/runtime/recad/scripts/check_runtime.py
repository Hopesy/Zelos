"""Deployment probe: imports, pinned versions and a real in-memory PDF/PNG."""
from pathlib import Path
from importlib.metadata import version
import json, platform
import pymupdf
import fontTools.ttLib

expected = dict(line.split('==') for line in (Path(__file__).resolve().parents[1]/'requirements.txt').read_text().splitlines() if line.strip())
actual = {name: version(name) for name in expected}
for name, wanted in expected.items():
    if actual[name] != wanted:
        raise RuntimeError(f'{name} version mismatch: expected {wanted}, found {actual[name]}')
with pymupdf.open() as document:
    page = document.new_page(width=24, height=24)
    page.draw_line((2, 2), (22, 22), color=(0, 0, 0), width=1)
    encoded = document.tobytes()
with pymupdf.open(stream=encoded, filetype='pdf') as document:
    pix = document[0].get_pixmap(dpi=300, colorspace=pymupdf.csGRAY)
    assert pix.width == pix.height == 100 and min(pix.samples) < 50
    assert pix.tobytes('png').startswith(b'\x89PNG\r\n\x1a\n')
print(json.dumps({'python': platform.python_version(), 'packages': actual, 'pdfPngProbe': True}))
