"""Render exactly one PDF page at the requested physical DPI, without rescaling."""
from pathlib import Path
import hashlib
import json
import math
import sys
import pymupdf as fitz

output = Path(sys.argv[1])
dpi = int(sys.argv[2])
paper = [float(sys.argv[3]), float(sys.argv[4])]
if not 300 <= dpi <= 1200 or any(not math.isfinite(v) or v <= 0 for v in paper):
    raise ValueError('Invalid DPI or paper size')
with fitz.open(output / 'drawing.pdf') as pdf:
    if len(pdf) != 1:
        raise ValueError('Expected one model-space PDF page')
    page = pdf[0]
    for points, mm in zip((page.rect.width, page.rect.height), paper):
        if abs(points * 25.4 / 72 - mm) > 0.01:
            raise ValueError('PDF page differs from requested physical size')
    width, height = (math.ceil(v * dpi / 72) for v in (page.rect.width, page.rect.height))
    if width * height > 150_000_000:
        raise ValueError('Pixel limit exceeded; DPI must not be reduced')
    pix = page.get_pixmap(dpi=dpi, colorspace=fitz.csGRAY, alpha=False)
    # Antialiased grayscale preserves thin lines. CAD vectors have already
    # received the monochrome print policy; no threshold or pixel resize.
    ink = sum(count for value, count in pix.color_count(colors=True).items() if value[0] < 245)
    if ink < 16 or ink >= pix.width * pix.height * 0.995:
        raise ValueError('Drawing is blank or fully filled')
    temporary = output / 'drawing.tmp.png'
    pix.save(temporary)
    temporary.replace(output / 'drawing.png')
file = output / 'drawing.png'
report = {
    'image': {'width': pix.width, 'height': pix.height, 'dpi': dpi, 'colorMode': 'grayscale', 'inkPixels': ink},
    'artifact': {'name': file.name, 'sha256': hashlib.sha256(file.read_bytes()).hexdigest(), 'bytes': file.stat().st_size},
}
(output / 'raster.json').write_text(json.dumps(report, indent=2), encoding='utf8')
