"""Deterministic, on-demand drawing inspection. Never calls an LLM or classifies.

Index native text; search with coordinates; render a requested PDF/raster region;
map a rotated inspection box back to its original page. Views are supplemental
evidence, not a replacement for the extraction crop-manifest contract.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageOps
from runtime_support import poppler_executable


def digest(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def load(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def save_new(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('x', encoding='utf-8') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)


def box(value):
    v = [float(x) for x in value]
    if len(v) != 4 or not all(math.isfinite(x) for x in v) or not (0 <= v[0] < v[2] <= 1 and 0 <= v[1] < v[3] <= 1):
        raise ValueError('bbox must satisfy 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1')
    return v


def intersects(a, b):
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def native_words(page):
    # CAD-exported PDFs mix writing directions within one page. Global sorting
    # reverses 180/270 degree labels; text-flow mode may split rotated labels
    # into individual characters. Group by the actual character baseline.
    from pdfplumber.utils import extract_words
    groups = {}
    for char in page.chars:
        a, b = char.get('matrix', (1, 0))[:2]
        direction = ('rtl' if a < 0 else 'ltr') if abs(a) >= abs(b) else ('btt' if b > 0 else 'ttb')
        groups.setdefault(direction, []).append(char)
    result = []
    for direction, chars in groups.items():
        options = {'char_dir': 'rtl', 'line_dir': 'btt'} if direction == 'rtl' else {}
        if direction == 'btt':
            options.update(char_dir_rotated='btt', line_dir_rotated='ltr')
        for word in extract_words(chars, x_tolerance=2, y_tolerance=2, **options):
            result.append({**word, 'native_direction': direction})
    return result


def files_in(source):
    if source.is_symlink():
        raise ValueError('Source symlinks are not followed')
    if source.is_file():
        yield source
    else:
        for entry in sorted(source.iterdir()):
            if entry.is_symlink():
                continue
            if entry.is_dir():
                yield from files_in(entry)
            elif entry.is_file():
                yield entry


def index(args):
    output = args.output.resolve()
    if output.exists() and any(output.iterdir()):
        raise ValueError('Use a new empty index directory')
    result = {'schema_version': '1.0', 'coordinate_space': 'page_normalized', 'files': [], 'pages': []}

    def page_record(record, number, width, height, words, **extras):
        page_id = f"{record['source_id']}-p{number}"
        shard = f'pages/{page_id}.json'
        save_new(output / shard, {'source_id': record['source_id'], 'page': number, 'words': words})
        result['pages'].append({'page_id': page_id, 'source_id': record['source_id'], 'page': number,
                                'width': width, 'height': height, 'word_count': len(words), 'text_file': shard, **extras})

    if args.conversion_manifest:
        manifest_path = args.conversion_manifest.resolve()
        if output.is_relative_to(manifest_path.parent):
            raise ValueError('Keep index separate from conversion artifacts')
        manifest = load(manifest_path)
        for item in manifest['files']:
            record = {'source_id': hashlib.sha256((item['source_relative_path'] + '\0' + item.get('sha256', '')).encode()).hexdigest()[:20],
                      'source': item['source_relative_path'], 'sha256': item.get('sha256'), 'status': item['status'],
                      'conversion_status': item['status'], 'error': item.get('error') or item.get('reason'),
                      'page_count': len(item.get('pages', [])), 'skipped_layouts': item.get('skipped_layouts', []),
                      'parser_warnings': item.get('parser_warnings', []), 'rendering': item.get('rendering'),
                      'preflight': item.get('preflight')}
            result['files'].append(record)
            for p in item.get('pages', []):
                try:
                    root = (manifest_path.parent / item['artifacts']).resolve()
                    artifacts = {k: (root / p[k]).resolve() for k in ('image', 'pdf', 'native_text')}
                    if not root.is_relative_to(manifest_path.parent) or any(not v.is_relative_to(root) for v in artifacts.values()):
                        raise ValueError('Conversion artifacts escape manifest directory')
                    native = load(artifacts['native_text'])
                    width, height = native['width'], native['height']
                    if not all(math.isfinite(n) and n > 0 for n in (width, height)):
                        raise ValueError('Invalid native-text page dimensions')
                    words = []
                    for n, w in enumerate(native['native_text']):
                        xs = [q[0] / width for q in w['polygon']]; ys = [q[1] / height for q in w['polygon']]
                        if not xs or not all(math.isfinite(v) for v in xs + ys):
                            raise ValueError('Invalid native-text polygon')
                        words.append({'id': n, 'text': w['text'], 'bbox_norm': [min(xs), min(ys), max(xs), max(ys)], 'handle': w.get('handle')})
                    page_record(record, p['page'], width, height, words, **{k:str(v) for k,v in artifacts.items()},
                                screening_hint=p.get('screening'), quality=p.get('quality'), issues=p.get('issues', []), status='indexed')
                except Exception as error:
                    record['status'] = 'partial'
                    page_record(record, p['page'], None, None, [], status='failed', error=str(error),
                                issues=p.get('issues', []) + ['native-text-index-failed'])
        result['conversion_manifest'] = str(manifest_path)
        result['conversion_sha256'] = digest(manifest_path)
    else:
        source = args.source.resolve()
        if output.is_relative_to(source) or source.is_relative_to(output):
            raise ValueError('Source and index directories must be independent')
        import pdfplumber
        for path in files_in(source):
            relative = path.name if source.is_file() else str(path.relative_to(source))
            sha = digest(path)
            record = {'source_id': hashlib.sha256((relative + '\0' + sha).encode()).hexdigest()[:20],
                      'source': str(path), 'relative_path': relative, 'sha256': sha, 'status': 'indexed'}
            result['files'].append(record)
            try:
                if path.suffix.lower() == '.pdf':
                    with pdfplumber.open(path) as document:
                        record['page_count'] = len(document.pages)
                        for n, page in enumerate(document.pages, 1):
                            try:
                                ox, oy = page.bbox[:2]
                                words = [{'id': i, 'text': w['text'], 'bbox_norm': [(w['x0'] - ox) / page.width, (w['top'] - oy) / page.height,
                                          (w['x1'] - ox) / page.width, (w['bottom'] - oy) / page.height], 'direction': w['native_direction']}
                                         for i, w in enumerate(native_words(page))]
                                page_record(record, n, page.width, page.height, words, pdf=str(path), rotation=page.rotation,
                                            status='indexed', issues=[] if words else ['no-native-text'])
                            except Exception as error:
                                record['status'] = 'partial'
                                page_record(record, n, None, None, [], pdf=str(path), status='failed', error=str(error),
                                            issues=['native-text-index-failed'])
                            finally:
                                page.close()
                elif path.suffix.lower() in {'.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff'}:
                    with Image.open(path) as raw:
                        record['page_count'] = getattr(raw, 'n_frames', 1)
                        for frame in range(record['page_count']):
                            raw.seek(frame)
                            image = ImageOps.exif_transpose(raw)
                            page_record(record, frame + 1, image.width, image.height, [], image=str(path), issues=['no-native-text'])
                            image.close()
                else:
                    record['status'] = 'conversion_required' if path.suffix.lower() in {'.dwg', '.dxf'} else 'unsupported'
                if digest(path) != sha:
                    raise ValueError('Source changed during indexing')
            except Exception as error:
                record.update(status='failed', error=str(error))
    save_new(output / 'index.json', result)
    return {'index': str(output / 'index.json'), 'files': len(result['files']), 'pages': len(result['pages']),
            'non_indexed': [r for r in result['files'] if r['status'] not in {'indexed', 'converted'}]}


def search(args):
    data = load(args.index)
    files = {f['source_id']: f for f in data.get('files', [])}
    region = box(args.bbox) if args.bbox else None
    matches = []
    for page in data['pages']:
        if page.get('status') == 'failed' or args.source_id and page['source_id'] != args.source_id or args.page and page['page'] != args.page:
            continue
        words = load(args.index.parent / page['text_file'])['words']
        for word in words:
            if args.query and args.query.casefold() not in word['text'].casefold():
                continue
            if region and not intersects(region, word['bbox_norm']):
                continue
            source = files.get(page['source_id'], {})
            matches.append({'source_id': page['source_id'], 'source': source.get('relative_path', source.get('source')),
                            'page': page['page'], **word})
    limit = min(args.limit, 200)
    return {'total': len(matches), 'offset': args.offset, 'limit': limit, 'requested_limit': args.limit,
            'next_offset': args.offset + limit if len(matches) > args.offset + limit else None,
            'matches': matches[args.offset:args.offset + limit],
            'unindexed_pages': sum(p.get('status') == 'failed' for p in data['pages']),
            'files_requiring_attention': sum(f['status'] not in {'indexed', 'converted'} for f in files.values()),
            'note': 'Native text is a locator/cross-check, not proof of visual or electrical adjacency. Continue with next_offset; results are paged, not discarded.'}


def map_bbox(view, value):
    x0, y0, x1, y1 = box(value)
    region = view['page_bbox_norm']
    def point(x, y):
        # Undo clockwise visual rotation before mapping into the page crop.
        x, y = {0: (x, y), 90: (y, 1 - x), 180: (1 - x, 1 - y), 270: (1 - y, x)}[view['rotate_clockwise']]
        return [region[0] + x * (region[2] - region[0]), region[1] + y * (region[3] - region[1])]
    points = [point(x, y) for x, y in [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]]
    return [min(p[0] for p in points), min(p[1] for p in points), max(p[0] for p in points), max(p[1] for p in points)]


def cad_points(native, points):
    matrix = native.get('cad_to_pixel')
    if not matrix or len(matrix) != 6 or native.get('width', 0) <= 0 or native.get('height', 0) <= 0:
        raise ValueError('A CAD native-text sidecar with cad_to_pixel, width and height is required')
    if len(points) % 2 or not points or not all(math.isfinite(n) for n in [*matrix, *points]):
        raise ValueError('Provide finite x/y pairs and a valid affine transform')
    a, b, c, d, e, f = matrix
    mapped = [[(a*x+c*y+e)/native['width'], (b*x+d*y+f)/native['height']] for x, y in zip(points[::2], points[1::2])]
    return {'coordinate_space': 'page_normalized', 'points': mapped,
            'all_inside_page': all(0 <= x <= 1 and 0 <= y <= 1 for x, y in mapped)}


def view(args):
    source, output = args.source.resolve(), args.output.resolve()
    if source == output or output.exists() or output.with_suffix('.view.json').exists():
        raise ValueError('Use a new output PNG; source and prior inspection evidence must be preserved')
    if output.suffix.lower() != '.png':
        raise ValueError('Output must be .png')
    region = box(args.bbox)
    sha = digest(source)
    effective_dpi = None
    if source.suffix.lower() == '.pdf':
        from pypdf import PdfReader
        reader = PdfReader(source)
        if args.page < 1 or args.page > len(reader.pages):
            raise ValueError('Page outside source PDF')
        page = reader.pages[args.page - 1]
        width, height = float(page.mediabox.width), float(page.mediabox.height)
        if page.rotation % 180:
            width, height = height, width
        effective_dpi = min(args.dpi, args.max_side * 72 / max((region[2] - region[0]) * width, (region[3] - region[1]) * height))
        full_w, full_h = math.ceil(width * effective_dpi / 72), math.ceil(height * effective_dpi / 72)
        left, top = math.floor(region[0] * full_w), math.floor(region[1] * full_h)
        right, bottom = min(full_w, math.ceil(region[2] * full_w)), min(full_h, math.ceil(region[3] * full_h))
        with tempfile.TemporaryDirectory(prefix='drawing-view-') as temp:
            prefix = str(Path(temp) / 'clip')
            subprocess.run([poppler_executable('pdftoppm'), '-f', str(args.page), '-l', str(args.page), '-singlefile', '-r', str(effective_dpi),
                            '-x', str(left), '-y', str(top), '-W', str(right - left), '-H', str(bottom - top), '-png', str(source), prefix],
                           check=True, capture_output=True, timeout=120)
            with Image.open(prefix + '.png') as raw:
                image = raw.convert('RGB')
    else:
        with Image.open(source) as raw:
            if not 1 <= args.page <= getattr(raw, 'n_frames', 1):
                raise ValueError('Page outside raster source; original CAD page identity is in the project index')
            raw.seek(args.page - 1)
            normalized = ImageOps.exif_transpose(raw)
            full_w, full_h = normalized.size
            left, top = math.floor(region[0] * full_w), math.floor(region[1] * full_h)
            right, bottom = math.ceil(region[2] * full_w), math.ceil(region[3] * full_h)
            image = normalized.crop((left, top, right, bottom)).convert('RGB')
            normalized.close()
    actual_region = [left / full_w, top / full_h, (left + image.width) / full_w, (top + image.height) / full_h]
    image.thumbnail((args.max_side, args.max_side), Image.Resampling.LANCZOS)
    if args.rotate:
        image = image.transpose({90: Image.Transpose.ROTATE_270, 180: Image.Transpose.ROTATE_180, 270: Image.Transpose.ROTATE_90}[args.rotate])
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('xb') as stream:
        image.save(stream, format='PNG')
    metadata = {'source': str(source), 'source_sha256': sha, 'page': args.page, 'reason': args.reason,
                'requested_bbox_norm': region, 'page_bbox_norm': actual_region, 'rotate_clockwise': args.rotate,
                'width': image.width, 'height': image.height, 'effective_dpi': effective_dpi,
                'image': str(output), 'image_sha256': digest(output), 'coordinate_space': 'page_normalized'}
    if effective_dpi is not None:
        metadata['requested_dpi'] = args.dpi
        metadata['resolution_capped'] = effective_dpi < args.dpi - 0.01
        if metadata['resolution_capped']:
            metadata['resolution_note'] = ('max-side caps the requested PDF DPI. If text is still too small, narrow bbox around that text '
                                           'or increase max-side (up to 4096); increasing DPI alone at this bbox does not add detail. '
                                           'Higher render DPI cannot recover detail missing from an embedded raster scan.')
    else:
        metadata['resolution_note'] = 'Raster crop uses source pixels; DPI does not add detail. Use the original PDF or a higher-resolution CAD conversion if needed.'
    image.close()
    if digest(source) != sha:
        raise ValueError('Source changed during rendering')
    save_new(output.with_suffix('.view.json'), metadata)
    return metadata


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    p = sub.add_parser('index'); source = p.add_mutually_exclusive_group(required=True)
    source.add_argument('--source', type=Path); source.add_argument('--conversion-manifest', type=Path)
    p.add_argument('--output', type=Path, required=True)
    p = sub.add_parser('search'); p.add_argument('--index', type=Path, required=True)
    p.add_argument('--query', default=''); p.add_argument('--source-id'); p.add_argument('--page', type=int)
    p.add_argument('--bbox', nargs=4, type=float); p.add_argument('--offset', type=int, default=0); p.add_argument('--limit', type=int, default=40)
    p = sub.add_parser('view'); p.add_argument('--source', type=Path, required=True); p.add_argument('--page', type=int, default=1)
    p.add_argument('--bbox', nargs=4, type=float, default=[0, 0, 1, 1]); p.add_argument('--dpi', type=int, default=300)
    p.add_argument('--max-side', type=int, default=2000); p.add_argument('--rotate', type=int, choices=[0, 90, 180, 270], default=0)
    p.add_argument('--output', type=Path, required=True); p.add_argument('--reason', required=True)
    p = sub.add_parser('map-box'); p.add_argument('--view', type=Path, required=True); p.add_argument('--bbox', nargs=4, type=float, required=True)
    p = sub.add_parser('cad-map'); p.add_argument('--native-text', type=Path, required=True); p.add_argument('--points', nargs='+', type=float, required=True)
    args = parser.parse_args()
    if args.command == 'view' and (not 72 <= args.dpi <= 1200 or not 256 <= args.max_side <= 4096):
        parser.error('dpi must be 72..1200 and max-side 256..4096')
    if args.command == 'search' and (args.offset < 0 or args.limit < 1):
        parser.error('offset must be nonnegative and limit positive')
    if args.command == 'map-box':
        result = {'page_bbox_norm': map_bbox(load(args.view), args.bbox)}
    elif args.command == 'cad-map':
        result = cad_points(load(args.native_text), args.points)
    else:
        result = {'index': index, 'search': search, 'view': view}[args.command](args)
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))


if __name__ == '__main__':
    main()
