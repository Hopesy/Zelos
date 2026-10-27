"""Read-only recognition helpers. Measurements and previews are not acceptance.

Source boxes use half-open pixel edges [left, top, right, bottom]. No OCR,
symbol classification, electrical decisions or automatic review approvals.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import io
import json
import math
import os
from pathlib import Path
import sys

if __name__ == '__main__':
    # The public CLI also works under Python -I, without PYTHONPATH/user site.
    sys.path.insert(0, str(Path(__file__).resolve().parent))

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from library_files import inspect_library

VERSION = '1'


def _json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False).encode('utf8')


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _read(file):
    return json.loads(Path(file).read_text(encoding='utf-8-sig'))


def _immutable(file, data):
    """Content-addressed outputs may be reused, never replace earlier evidence."""
    try:
        with file.open('xb') as stream:
            stream.write(data)
    except FileExistsError:
        if file.read_bytes() != data:
            raise ValueError('Existing evidence differs: ' + str(file))


def _output(job, directory):
    directory = Path(directory).resolve()
    if directory.is_relative_to(job / 'input') or (job / 'input').is_relative_to(directory):
        raise ValueError('Review output must not contain or modify task input')
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def _receipt(directory, value):
    payload = _json(value)
    file = directory / (_sha(payload)[:24] + '.json')
    _immutable(file, payload)
    return {**value, 'receiptPath': str(file)}


def _png(image):
    stream = io.BytesIO()
    image.save(stream, format='PNG')
    return stream.getvalue()


def _numbers(values, count, name):
    if len(values) != count or any(isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x) for x in values):
        raise ValueError(f'{name} needs {count} finite numbers')
    return list(values)


def variant_summary(variant):
    """Placement facts only. Complete semantics remain in the hashed receipt/definition."""
    result = {k: variant[k] for k in ('id', 'name', 'bounds', 'insertionOrigin') if k in variant}
    result['pins'] = [{k: pin[k] for k in ('id', 'name', 'order', 'x', 'y', 'direction', 'pinRole', 'connectToOrders') if k in pin}
                      for pin in variant.get('pins', [])]
    result['details'] = 'Full logicalPinMappings, propertyTexts and SVG metadata are in receiptPath/definitionFile; this summary does not infer connectivity.'
    return result


class SourceImage:
    def __init__(self, job, *, output=None):
        self.job = Path(job).resolve()
        self.config = _read(self.job / 'job.json')
        matches = [p for p in (self.job / 'input/source').iterdir()
                   if p.is_file() and _sha(p.read_bytes()) == self.config['source_sha256']]
        if len(matches) != 1:
            raise ValueError('Expected one source matching the task SHA-256')
        self.source = matches[0]
        if not self.source.resolve().is_relative_to(self.job / 'input/source'):
            raise ValueError('Source escapes task input')
        raw = self.source.read_bytes()
        self.digest = _sha(raw)
        if self.digest != self.config['source_sha256']:
            raise ValueError('Source changed while opening')
        with Image.open(io.BytesIO(raw)) as im:
            if getattr(im, 'n_frames', 1) != 1:
                raise ValueError('Select one raster frame before preparing the task')
            rgba = im.convert('RGBA')
            white = Image.new('RGBA', rgba.size, 'white')
            white.alpha_composite(rgba)
            self.image = white.convert('RGB')
        self.width, self.height = self.image.size
        if [self.width, self.height] != [self.config['width'], self.config['height']]:
            raise ValueError('Source dimensions differ from job.json')
        self.output = _output(self.job, output or self.job / 'review/recognition-tools')

    def region(self, box, *, display_size=None):
        """Map a declared preview canvas to the source, with no implicit clipping."""
        left, top, right, bottom = _numbers(box, 4, 'box')
        width, height = _numbers(display_size or (self.width, self.height), 2, 'display_size')
        if width <= 0 or height <= 0 or not (0 <= left < right <= width and 0 <= top < bottom <= height):
            raise ValueError('Positive box inside the declared canvas required; no implicit padding/clipping')
        return [math.floor(left * self.width / width), math.floor(top * self.height / height),
                math.ceil(right * self.width / width), math.ceil(bottom * self.height / height)]

    def _record(self, box, display_size, kind):
        region = self.region(box, display_size=display_size)
        crop = self.image.crop(region)
        payload = _png(crop)
        file = self.output / (_sha(payload)[:24] + '.png')
        _immutable(file, payload)
        return {'format': 'XDTrace.SourceRegionEvidence/1', 'toolVersion': VERSION, 'kind': kind,
                'sourceSha256': self.digest, 'sourceSize': [self.width, self.height],
                'coordinateConvention': 'half-open pixel edges, top-left origin; no resampling; alpha on white',
                'requestedRegion': list(box), 'displaySize': list(display_size or (self.width, self.height)),
                'sourceRegion': region, 'cropFile': file.name, 'cropSha256': _sha(payload),
                'sourceReview': 'not_run', 'cadVerification': 'not_run'}

    def crop(self, box, *, display_size=None):
        return _receipt(self.output, self._record(box, display_size, 'Crop'))

    def measure(self, box, *, display_size=None, threshold=180, exclude=()):
        """Measure all dark pixels in the ROI. Only explicitly excluded boxes vanish.

        Exclusions use ORIGINAL source coordinates and require an evidence reason.
        Warnings are diagnostics, not a text detector or a permission to erase ink.
        """
        if isinstance(threshold, bool) or not isinstance(threshold, int) or not 1 <= threshold <= 255:
            raise ValueError('threshold must be an integer from 1 to 255 (ink < threshold)')
        region = self.region(box, display_size=display_size)
        left, top, right, bottom = region
        mask = np.asarray(self.image.crop(region).convert('L')) < threshold
        raw_count = int(mask.sum())
        exclusions = []
        for entry in exclude:
            if not isinstance(entry.get('reason'), str) or not entry['reason'].strip():
                raise ValueError('Every explicit exclusion requires an evidence reason')
            excluded = self.region(entry['sourceRegion'])
            a, b, c, d = excluded
            if a < left or b < top or c > right or d > bottom:
                raise ValueError('Exclusion must lie inside the measured source region')
            mask[b-top:d-top, a-left:c-left] = False
            exclusions.append({'sourceRegion': excluded, 'reason': entry['reason']})
        ys, xs = np.nonzero(mask)
        warnings, components, lines = [], [], []
        ink_box = None
        if len(xs):
            ink_box = [int(xs.min()) + left, int(ys.min()) + top, int(xs.max()) + left + 1, int(ys.max()) + top + 1]
            if mask[0].any() or mask[-1].any() or mask[:, 0].any() or mask[:, -1].any():
                warnings.append('ink_touches_region_edge')
            _, _, stats, _ = cv2.connectedComponentsWithStats(mask.astype('uint8'), connectivity=8)
            components = [{'sourceRegion': [int(x)+left, int(y)+top, int(x+w)+left, int(y+h)+top],
                           'inkPixels': int(n)} for x, y, w, h, n in stats[1:]]
            # Flag long strokes, retaining every pixel (including I, 1, - and rules).
            for axis, span in [('horizontal', right-left), ('vertical', bottom-top)]:
                other_span = bottom-top if axis == 'horizontal' else right-left
                length = max(17, math.ceil(span * .8) | 1, other_span * 2 + 1)
                if length > span:
                    continue
                kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (length, 1) if axis == 'horizontal' else (1, length))
                opened = cv2.morphologyEx(mask.astype('uint8'), cv2.MORPH_OPEN, kernel,
                                         borderType=cv2.BORDER_CONSTANT, borderValue=0)
                _, _, found, _ = cv2.connectedComponentsWithStats(opened, connectivity=8)
                for x, y, w, h, n in found[1:]:
                    lines.append({'axis': axis, 'sourceRegion': [int(x)+left, int(y)+top, int(x+w)+left, int(y+h)+top]})
            if lines:
                warnings.append('long_stroke_may_be_text_or_border')
        else:
            warnings.append('no_ink')
        record = self._record(box, display_size, 'InkMeasurement')
        record.update(threshold=threshold, excludedRegions=exclusions, rawInkPixels=raw_count,
                      inkPixels=int(len(xs)), inkBox=ink_box, components=components,
                      longStrokes=lines, warnings=warnings, textRecognition='not_run')
        return _receipt(self.output, record)

    def register(self, drawing, record):
        """Register immutable crop + receipt with Drawing; caller still saves assets."""
        receipt = Path(record['receiptPath']).resolve()
        if not receipt.is_relative_to(self.output):
            raise ValueError('Receipt is outside this review output')
        saved = _read(receipt)
        if saved != {k: v for k, v in record.items() if k != 'receiptPath'}:
            raise ValueError('Receipt content changed')
        if saved['sourceSha256'] != self.digest or drawing.data['source']['fileHash'] != self.digest:
            raise ValueError('Evidence belongs to a different task source')
        crop = (receipt.parent / saved['cropFile']).resolve()
        if not crop.is_relative_to(self.output) or _sha(crop.read_bytes()) != saved['cropSha256']:
            raise ValueError('Evidence crop path/hash differs')
        return [drawing.asset(crop, 'Evidence', 'image/png'), drawing.asset(receipt, 'Evidence', 'application/json')]


class SymbolLibrary:
    def __init__(self, job):
        self.job = Path(job).resolve()
        self.root = (self.job / 'input/symbol-library').resolve()
        if not self.root.is_relative_to(self.job / 'input'):
            raise ValueError('Library escapes task input')
        self.files = _read(self.job / 'input/library_snapshot.json')['files']
        if inspect_library(self.root)['files'] != self.files:
            raise ValueError('Library differs from the task snapshot')
        self.manifests = {rel: json.loads(self._bytes(rel).decode('utf-8-sig'))
                          for rel in sorted(self.files) if Path(rel).name == 'manifest.json'}

    def _bytes(self, relative):
        file = (self.root / relative).resolve()
        if not file.is_relative_to(self.root):
            raise ValueError('Symbol path escapes snapshot')
        rel = file.relative_to(self.root).as_posix()
        if rel not in self.files:
            raise ValueError('Symbol file is absent from the snapshot: ' + rel)
        raw = file.read_bytes()
        if _sha(raw) != self.files[rel]['sha256']:
            raise ValueError('Symbol file changed: ' + rel)
        return raw

    def search(self, query='', *, symbol_type=None):
        """Case-insensitive AND search; deterministic, complete results, no scoring."""
        words = query.casefold().split()
        result = []
        for rel, manifest in self.manifests.items():
            key = 'svg:' + manifest['sourceLibrary']['name'] + ':' + manifest['symbolId']
            row = {'manifest': rel, 'symbolKey': key, 'name': manifest['name'],
                   'description': manifest.get('description', ''), 'symbolType': manifest.get('symbolType', {}).get('code'),
                   'variants': [{'id': v['id'], 'name': v['name'], 'pinCount': len(v['pins'])} for v in manifest['variants']]}
            haystack = ' '.join(str(row[k]) for k in ('manifest', 'symbolKey', 'name', 'description')).casefold()
            if all(word in haystack for word in words) and (symbol_type is None or row['symbolType'] == symbol_type):
                result.append(row)
        return result

    def describe(self, manifest, variant):
        from svg_cad import compile_svg
        rel = Path(manifest).as_posix()
        if rel not in self.manifests:
            raise ValueError('Use the manifest path returned by search()')
        raw = self._bytes(rel)
        data = json.loads(raw.decode('utf-8-sig'))
        selected = [v for v in data['variants'] if v['id'] == str(variant) or v['name'] == str(variant)]
        if len(selected) != 1:
            raise ValueError(f'{rel}: select one unambiguous variant name or ID')
        selected = selected[0]
        svg = (Path(rel).parent / selected['svgFile']).as_posix()
        before = self._bytes(svg)
        converted = compile_svg(self.root / svg, selected)
        if self._bytes(svg) != before or self._bytes(rel) != raw:
            raise ValueError('Library changed during conversion')
        return {'manifest': rel, 'manifestSha256': _sha(raw), 'svgSha256': _sha(before),
                'name': data['name'], 'symbolKey': 'svg:' + data['sourceLibrary']['name'] + ':' + data['symbolId'],
                'variant': copy.deepcopy(selected), **converted}

    def sheet(self, selections, *, output=None, font_dir=None, columns=4):
        """Render selected variants using the SAME compiler and CAD writer as Drawing."""
        if not selections or len(selections) > 64:
            raise ValueError('Select 1 to 64 variants per sheet')
        if isinstance(columns, bool) or not isinstance(columns, int) or not 1 <= columns <= 8:
            raise ValueError('columns must be an integer from 1 to 8')
        from ezdxf.addons.drawing import Frontend, RenderContext
        from ezdxf.addons.drawing.config import Configuration, ColorPolicy, BackgroundPolicy
        from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
        from ezdxf.fonts import fonts as cad_fonts
        from ezdxf.fonts.font_manager import FontManager
        from matplotlib.figure import Figure
        from matplotlib.backends.backend_agg import FigureCanvasAgg
        from matplotlib.font_manager import FontProperties
        from mcdesign_geometry import build_document

        fonts = Path(font_dir or os.environ.get('XDTRACE_DRAWING_FONTS_DIR') or
                     Path(__file__).resolve().parents[3] / 'apps/recad/assets/fonts').resolve()
        font_file = fonts / 'NotoSansSC-Regular.ttf'
        if not font_file.is_file():
            raise ValueError('Provide the controlled NotoSansSC-Regular.ttf for preview labels')
        font = ImageFont.truetype(str(font_file), 15)
        labels = FontProperties(fname=str(font_file), size=8)
        manager = FontManager()
        manager.scan_folder(fonts)
        directory = _output(self.job, output or self.job / 'review/symbols')
        columns = min(columns, len(selections))
        width, height = 360, 300
        canvas = Image.new('RGB', (width * columns, height * math.ceil(len(selections) / columns)), 'white')
        draw = ImageDraw.Draw(canvas)
        records = []
        for index, (manifest, variant) in enumerate(selections):
            item = self.describe(manifest, variant)
            package = {'pages': [{'pageId': 'P1'}], 'coordinateSystem': {'unit': 'drawingUnit'},
                       'resources': {'lineTypes': item['lineTypes']}, 'graphicElements': item['graphicElements']}
            doc, _ = build_document(package)
            fig = Figure(figsize=(width/100, 2.6), dpi=100, facecolor='white')
            renderer = FigureCanvasAgg(fig)
            ax = fig.add_axes([.08, .1, .84, .8])
            config = Configuration(color_policy=ColorPolicy.BLACK, background_policy=BackgroundPolicy.WHITE)
            previous_manager = cad_fonts.font_manager
            cad_fonts.font_manager = manager
            try:
                Frontend(RenderContext(doc), MatplotlibBackend(ax, adjust_figure=False), config=config).draw_layout(doc.modelspace(), finalize=True)
            finally:
                cad_fonts.font_manager = previous_manager
            # Coincident pins retain ALL orders; only their display label is shared.
            positions = {}
            for pin in item['variant']['pins']:
                positions.setdefault((pin['x'], pin['y']), []).append(pin['order'])
            for (x, y), orders in positions.items():
                ax.plot(x, y, 'o', color='#d02020', markersize=3)
                ax.annotate('/'.join(map(str, orders)), (x, y), xytext=(4, 4), textcoords='offset points',
                            color='#b01010', fontproperties=labels)
            ax.autoscale_view(); ax.margins(.2); ax.set_aspect('equal'); ax.set_axis_off()
            renderer.draw()
            image = Image.fromarray(np.asarray(renderer.buffer_rgba())).convert('RGB')
            x, y = (index % columns) * width, (index // columns) * height
            canvas.paste(image, (x, y+40))
            draw.text((x+8, y+4), f"{index+1}. {item['name']} / {item['variant']['name']}", fill='black', font=font)
            draw.text((x+8, y+22), f"ID {item['variant']['id']} | pins {len(item['variant']['pins'])}", fill='#555555', font=font)
            records.append({**item, 'cell': [x, y, x+width, y+height], 'pinDisplayGroups': [
                {'position': list(p), 'orders': orders} for p, orders in positions.items()]})
            fig.clear()
        payload = _png(canvas)
        file = directory / (_sha(payload)[:24] + '.png')
        _immutable(file, payload)
        return _receipt(directory, {'format': 'XDTrace.SymbolPreview/1', 'toolVersion': VERSION,
                                   'imageFile': file.name, 'imageSha256': _sha(payload),
                                   'labelFontSha256': _sha(font_file.read_bytes()), 'variants': records,
                                   'scope': 'Independently fitted library CAD geometry; red pin orders are annotations; no source classification or CAD acceptance'})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--job', type=Path, required=True)
    commands = parser.add_subparsers(dest='command', required=True)
    search = commands.add_parser('search')
    search.add_argument('--query', default='')
    search.add_argument('--symbol-type')
    describe = commands.add_parser('describe')
    describe.add_argument('--manifest', required=True)
    describe.add_argument('--variant', required=True)
    sheet = commands.add_parser('sheet')
    sheet.add_argument('--selections', type=Path, required=True, help='JSON array of [manifest, variant]')
    sheet.add_argument('--font-dir', type=Path)
    sheet.add_argument('--output', type=Path)
    for name in ('crop', 'measure'):
        command = commands.add_parser(name)
        command.add_argument('--box', type=float, nargs=4, required=True)
        command.add_argument('--display-size', type=float, nargs=2)
        command.add_argument('--output', type=Path)
        if name == 'measure':
            command.add_argument('--threshold', type=int, default=180)
            command.add_argument('--exclude', type=Path, help='JSON exclusions: [{sourceRegion:[l,t,r,b],reason:...}]')
    args = parser.parse_args()
    if args.command == 'search':
        result = SymbolLibrary(args.job).search(args.query, symbol_type=args.symbol_type)
    elif args.command == 'sheet':
        result = SymbolLibrary(args.job).sheet(_read(args.selections), output=args.output, font_dir=args.font_dir)
        # Full geometry is evidence on disk, not routine model context.
        result = {**{k: result[k] for k in ('receiptPath', 'imageFile', 'imageSha256', 'scope')},
                  'variants': [{'manifest': v['manifest'], 'name': v['name'], 'variant': variant_summary(v['variant']), 'cell': v['cell']}
                               for v in result['variants']]}
    elif args.command == 'describe':
        full = SymbolLibrary(args.job).describe(args.manifest, args.variant)
        directory = _output(args.job.resolve(), args.job / 'review/symbols')
        file = directory / (_sha(_json(full))[:24] + '.definition.json')
        _immutable(file, _json(full))
        result = {k: full[k] for k in ('manifest', 'manifestSha256', 'svgSha256', 'name', 'symbolKey', 'variant')}
        result['variant'] = variant_summary(full['variant'])
        result.update(definitionFile=str(file), graphicElementCount=len(full['graphicElements']))
    else:
        source = SourceImage(args.job, output=args.output)
        options = {'display_size': args.display_size}
        if args.command == 'measure':
            options.update(threshold=args.threshold, exclude=_read(args.exclude) if args.exclude else ())
        result = getattr(source, args.command)(args.box, **options)
    print(_json(result).decode('utf8'))


if __name__ == '__main__':
    main()
