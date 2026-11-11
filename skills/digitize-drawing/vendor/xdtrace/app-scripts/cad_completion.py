"""Installed tools for fonts, registered visual evidence and data-only CAD handoffs."""
from pathlib import Path
from collections import Counter
import argparse
import hashlib
import json
import math
import os
import shutil
import sys


def read(file):
    return json.loads(Path(file).read_text(encoding='utf-8'))


def write(file, data):
    file = Path(file)
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')


def sha(file):
    return hashlib.sha256(Path(file).read_bytes()).hexdigest()


def text_entities(doc):
    for block in doc.blocks:
        for entity in block:
            if entity.dxftype() in {'TEXT', 'MTEXT', 'ATTRIB', 'ATTDEF'}:
                yield entity
            if entity.dxftype() == 'INSERT':
                yield from entity.attribs


def visual_evidence(job, output):
    import pymupdf as fitz
    import numpy as np
    from PIL import Image, ImageFilter
    import ezdxf
    from recognition_input import tile_regions
    Image.MAX_IMAGE_PIXELS = 150000000  # Same bound enforced by input and native plot validation.
    config, plot = read(job / 'job.json'), read(output / 'cad-plot-check.json')
    source = next(p for p in (job / 'input/source').glob('*') if p.is_file() and sha(p) == config['source_sha256'])
    width, height = config['width'], config['height']
    settings = plot['plannedSettings']
    points_per_unit = 72 / 25.4 * settings['scaleNumerator'] / settings['scaleDenominator']
    window = settings['window']
    if window['min'] != {'x': 0, 'y': 0} or window['max'] != {'x': width, 'y': height}:
        raise ValueError('Image review requires the declared plot window to match source pixel coordinates')
    review = output / 'visual'
    review.mkdir()
    with fitz.open(output / 'cad-print.pdf') as pdf:
        page = pdf[0]
        x = (page.rect.width - width * points_per_unit) / 2
        y = (page.rect.height - height * points_per_unit) / 2
        clip = fitz.Rect(x, y, x + width * points_per_unit, y + height * points_per_unit)
        # MuPDF exposes page coordinates as float32. A full-bleed paper edge
        # can differ from the declared millimetres by a few 1e-5 points.
        if x < -0.001 or y < -0.001 or clip.x1 > page.rect.x1 + 0.001 or clip.y1 > page.rect.y1 + 0.001:
            raise ValueError('Cad plot registration exceeds the page')
        clip &= page.rect
        scale = min(1, 2600 / width, 2600 / height)
        size = (round(width * scale), round(height * scale))
        pixmap = page.get_pixmap(matrix=fitz.Matrix(scale / points_per_unit, scale / points_per_unit), clip=clip, alpha=False)
        actual = Image.frombytes('RGB', (pixmap.width, pixmap.height), pixmap.samples).resize(size, Image.Resampling.LANCZOS)
        with Image.open(source) as image:
            expected = image.convert('RGB').resize(size, Image.Resampling.LANCZOS)
        actual.save(review / 'cad-aligned.png')
        expected.save(review / 'source-aligned.png')
        mask_a = np.asarray(expected.convert('L')) < 220
        mask_b = np.asarray(actual.convert('L')) < 220
        tolerance = max(1, round(scale * 3))
        def dilate(mask):
            return np.asarray(Image.fromarray((mask * 255).astype('uint8')).filter(ImageFilter.MaxFilter(tolerance * 2 + 1))) > 0
        precision = float((mask_b & dilate(mask_a)).sum() / max(1, mask_b.sum()))
        recall = float((mask_a & dilate(mask_b)).sum() / max(1, mask_a.sum()))
        overlay = np.full((*mask_a.shape, 3), 255, dtype='uint8')
        overlay[mask_a & mask_b] = [60, 60, 60]
        overlay[mask_a & ~mask_b] = [220, 70, 70]
        overlay[mask_b & ~mask_a] = [40, 110, 220]
        Image.fromarray(overlay).save(review / 'difference.png')
        # Cad PDF text, not browser fonts or source image text, proves CJK glyph output.
        doc = ezdxf.readfile(output / 'rebuilt.dxf')
        from ezdxf.disassemble import recursive_decompose
        expected_cjk = Counter(c for e in recursive_decompose(doc.modelspace())
            if e.dxftype() in {'TEXT', 'MTEXT', 'ATTRIB'}
            # Hidden symbol metadata is retained in CAD but omitted from the printed page.
            if not e.dxf.get('invisible', 0) and not (e.dxftype() == 'ATTRIB' and e.is_invisible)
            for c in e.plain_text()
            if '\u3400' <= c <= '\u9fff')
        printed = Counter(page.get_text())
        missing = {char: count - printed[char] for char, count in expected_cjk.items() if count > printed[char]}
        font = {'status': 'passed', 'inputDxfSha256': sha(output / 'rebuilt.dxf'),
                'fonts': plot['fonts'], 'shxCoverage': plot['shxCoverage'],
                'fontSource': 'hash-checked inline assets rendered by the Recad service'}
        font.update(cadPdfCjkCount=sum(expected_cjk.values()), missingPrintedGlyphs=missing,
                    cadPdfGlyphsPassed=not missing, pdfSha256=sha(output / 'cad-print.pdf'))
        write(output / 'font-check.json', font)
        regions = []
        # Matched coordinates for local checks; no independent stretching to make samples agree.
        with Image.open(source) as original:
            for tile in tile_regions(width, height):
                bbox = tile['sourceBounds']
                region_id = tile['id']
                local = fitz.Rect(x + bbox[0] * points_per_unit, y + bbox[1] * points_per_unit,
                                 x + bbox[2] * points_per_unit, y + bbox[3] * points_per_unit)
                pm = page.get_pixmap(matrix=fitz.Matrix(1 / points_per_unit, 1 / points_per_unit), clip=local, alpha=False)
                pm.save(review / f'cad-{region_id}.png')
                # At most PDF raster edge rounding; never shrink a large region to a thumbnail.
                original.crop(tuple(bbox)).convert('RGB').resize((pm.width, pm.height), Image.Resampling.LANCZOS).save(review / f'source-{region_id}.png')
                regions.append({**tile, 'source': f'visual/source-{region_id}.png', 'cad': f'visual/cad-{region_id}.png'})
    report = {'format': 'XDTrace.VisualEvidence', 'sourceSha256': sha(source),
        'dxfSha256': sha(output / 'rebuilt.dxf'),
        'pdfSha256': sha(output / 'cad-print.pdf'), 'registration': {'method': 'fixed plot window and centered paper',
        'sourceSize': [width, height], 'originPoints': [x, y], 'pointsPerSourcePixel': points_per_unit},
        'metrics': {'precision': precision, 'recall': recall, 'sampleScale': scale, 'tolerancePixelsAtSample': tolerance},
        'fontPassed': not missing, 'grossGeometryPassed': precision >= 0.35 and recall >= 0.35,
        'regions': regions, 'status': 'awaiting_agent_review',
        'limitation': 'Pixel coverage is diagnostic; it does not establish symbol or text recognition correctness.'}
    report['files'] = {p.relative_to(output).as_posix(): sha(p) for p in review.glob('*.png')}
    write(output / 'visual-evidence.json', report)
    return report


def export_handoff(job, output, review_file=None):
    # Task acceptance is deliberately not an input to the exchange protocol.
    from handoff_package import export_data_handoff
    report_file = output / 'handoff-check.json'
    if report_file.is_file():
        report = read(report_file)
        if (sha(output / 'drawing.mcdesign.json') != report.get('sha256') or
                sha(output / 'rebuilt.dxf') != report.get('sourceDxfSha256')):
            raise ValueError('Existing handoff does not match the current CAD data')
        print(json.dumps(report), flush=True)
        return report
    result = export_data_handoff(job, output / 'rebuilt.dxf', output, output)
    print(json.dumps(result), flush=True)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--engine', type=Path, required=True)
    parser.add_argument('--job', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--review', type=Path)
    args = parser.parse_args()
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from candidate_pipeline import absolute
    sys.path.insert(0, str(args.engine.resolve() / 'scripts'))
    export_handoff(absolute(args.job), absolute(args.output), absolute(args.review) if args.review else None)
