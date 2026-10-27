"""Verify physical paper; convert only embedded raster images for monochrome plots."""
from pathlib import Path
import hashlib
import json
import sys
import io
from fontTools.ttLib import TTFont
import pymupdf as fitz

output = Path(sys.argv[1])
bound_plan = json.loads((output / 'print-plan.json').read_text(encoding='utf-8'))
plan = bound_plan['plan']
monochrome = plan['colorMode'] == 'monochrome'
converted = []
with fitz.open(output / 'drawing.pdf') as doc:
    if len(doc) != 1:
        raise ValueError('Expected exactly one model-space page')
    page = doc[0]
    actual = [page.rect.width * 25.4 / 72, page.rect.height * 25.4 / 72]
    expected = [plan['paperWidthMm'], plan['paperHeightMm']]
    if any(abs(a - b) > 0.01 for a, b in zip(actual, expected)):
        raise ValueError('PDF physical size does not match print plan')
    if page.rotation != plan['rotation']:
        raise ValueError('PDF rotation does not match print plan')
    # A searchable Unicode map is not proof of paintable glyphs. In particular,
    # some CFF subsets produced by fontkit decode text but cannot load in FreeType.
    embedded_fonts = []
    for row in page.get_fonts():
        name, extension, kind, program = doc.extract_font(row[0])
        if not program:
            raise ValueError('PDF font program is not embedded: ' + name)
        try:
            fitz.Font(fontbuffer=program)
            if extension == 'ttf':
                # FreeType can accept the container but silently skip malformed
                # glyphs. Force every embedded TrueType outline to decode too.
                font = TTFont(io.BytesIO(program))
                if 'glyf' in font:
                    for glyph in font.getGlyphOrder():
                        font['glyf'][glyph].getCoordinates(font['glyf'])
                font.close()
        except Exception as error:
            raise ValueError('PDF font program cannot render: ' + name) from error
        embedded_fonts.append(name)
    images = list({row[0]: row for row in page.get_images()}.values())
    if monochrome:
        for row in images:
            xref, mask = row[:2]
            pix = fitz.Pixmap(doc, xref)
            if pix.colorspace is None:
                raise ValueError('Unsupported stencil raster image')
            if mask:
                pix = fitz.Pixmap(pix, fitz.Pixmap(doc, mask))
            gray = fitz.Pixmap(fitz.csGRAY, pix)
            # MuPDF preserves alpha separately as an SMask when replacing.
            page.replace_image(xref, pixmap=gray)
            converted.append({'width':gray.width, 'height':gray.height, 'alpha':bool(gray.alpha)})
        # White is reserved for explicit paper/background masks.
        for drawing in page.get_drawings():
            for key in ('color', 'fill'):
                color = drawing[key]
                if color and not (all(abs(c) < 1e-6 for c in color) or all(abs(c-1) < 1e-6 for c in color)):
                    raise ValueError('Non-monochrome vector color remains')
        for block in page.get_text('dict', flags=fitz.TEXTFLAGS_DICT & ~fitz.TEXT_PRESERVE_IMAGES)['blocks']:
            for line in block.get('lines', []):
                for span in line['spans']:
                    if span['color'] not in (0, 0xffffff):
                        raise ValueError('Non-monochrome text color remains')
    if converted:
        doc.save(output / 'drawing.finished.pdf', garbage=3, deflate=True)
if converted:
    (output / 'drawing.finished.pdf').replace(output / 'drawing.pdf')
report = {'physicalSizeMm':actual, 'rotation':plan['rotation'], 'monochromeChecked':monochrome,
    'embeddedFontsValidated':embedded_fonts,
    'rasterImagesConverted':converted, 'printPlanSha256':hashlib.sha256((output/'print-plan.json').read_bytes()).hexdigest()}
(output / 'plot-validation.json').write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8')
