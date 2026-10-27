"""Batch producer workflow. Recognition decisions are explicit data, never inferred.

Internal plans feed Drawing -> candidate DXF -> existing backend extraction/replay.
This does not change the MCDESIGN exchange schema or execute input attachments.
"""
from __future__ import annotations

import argparse
import copy
import json
import math
import mimetypes
import os
from pathlib import Path
import shutil
import sys
import uuid

if __name__ == '__main__':
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from PIL import Image, ImageDraw, ImageFont
from cad_drawing import Drawing, matrix, read, write, sha
from recognition_tools import SourceImage, SymbolLibrary, _numbers
from mcdesign_connections import catalog, digest, model_digest, candidates, connectors, _footprint, verify_review, FORMAT
from mcdesign_validate import multiply, IDENTITY, make_validator

PLAN_FORMAT = 'XDTrace.RecognitionPlan/1'
REVIEW_FORMAT = 'XDTrace.RecognitionDecisions/1'


def point(value):
    x, y = _numbers(value, 2, 'point')
    return {'x': x, 'y': y}


def attachment(wire, position):
    """Locate a DECLARED crossing on the named wire; never infer a connection."""
    px, py = position
    for index, (a, b) in enumerate(zip(wire['path'], wire['path'][1:])):
        dx, dy = b['x']-a['x'], b['y']-a['y']; length2 = dx*dx+dy*dy
        if not length2: continue
        t = ((px-a['x'])*dx+(py-a['y'])*dy)/length2
        if -1e-9 <= t <= 1+1e-9 and math.hypot(a['x']+t*dx-px, a['y']+t*dy-py) <= 1e-6:
            return {'wireId': wire['wireId'], 'segmentIndex': index, 'parameter': min(1, max(0, t))}
    raise ValueError('Declared crossing is not on wire ' + wire['wireId'] + ': ' + repr(position))


def unrotated_text_box(box, rotation):
    """Convert a cardinally rotated SOURCE ink AABB to Drawing.text_box input.

    Arbitrary angles cannot recover an unrotated glyph outline from an AABB;
    those require explicit local layout through Drawing, not a guessed fit.
    """
    angle = _numbers([rotation], 1, 'text rotation')[0] % 360
    if not math.isclose(angle % 90, 0, abs_tol=1e-8):
        raise ValueError('Batch text rotation must be 0/90/180/270 degrees; use Drawing for an explicitly measured oblique layout')
    l, b, r, t = box; width, height = r-l, t-b
    if round(angle/90) % 2: width, height = height, width
    c, s = math.cos(math.radians(angle)), math.sin(math.radians(angle))
    corners = [(c*x-s*y, s*x+c*y) for x, y in ((0, 0), (width, 0), (0, height), (width, height))]
    x, y = l-min(p[0] for p in corners), b-min(p[1] for p in corners)
    return x, y, x+width, y+height


def candidate_contexts(plan, scan):
    """Group source points by declared recognition regions. Never classify/approve."""
    regions = [(kind, row['id'], row['region']) for kind in ('symbols', 'groups', 'texts') for row in plan.get(kind, [])]
    grouped = {}
    for candidate in scan.get('candidates', []):
        x, y = candidate['pixelPosition']
        refs = tuple((kind, identity) for kind, identity, (l, t, r, b) in regions if l <= x < r and t <= y < b)
        grouped.setdefault(refs, []).append(candidate['candidateId'])
    return {'format': 'XDTrace.CandidateContexts/1', 'sourceSha256': scan['sourceSha256'],
            'candidateCount': len(scan.get('candidates', [])),
            'groups': [{'candidateIds': ids, 'recognitionRegions': [{'collection': kind, 'id': identity} for kind, identity in refs],
                        'decision': None} for refs, ids in grouped.items()],
            'limitation': 'Point-in-declared-region correspondence only, not symbol identity or connectivity. Overlap, no overlap and text regions prove no classification. Review all source tiles and candidate images; explicitly decide every original candidate.'}


class Workflow:
    def __init__(self, job, *, font_dir=None):
        self.job = Path(job).resolve()
        self.run = self.job.parent
        self.config = read(self.job / 'job.json')
        self.fonts = Path(font_dir or os.environ.get('XDTRACE_DRAWING_FONTS_DIR') or
                          Path(__file__).resolve().parents[3] / 'apps/recad/assets/fonts').resolve()
        self.directory = self.job / 'review/workflow'
        self.source = SourceImage(self.job, output=self.directory / 'regions')
        self.library = SymbolLibrary(self.job)
        self.catalog = catalog(self.library.root)
        self.catalog_hash = digest(self.catalog)
        self.page_matrix = [1, 0, 0, -1, 0, self.source.height]

    def local(self, file):
        file = Path(file).resolve()
        if not file.is_relative_to(self.run):
            raise ValueError('Workflow inputs/outputs must stay in the current run')
        return file

    def xy(self, value):
        x, y = _numbers(value, 2, 'source point')
        return x, self.source.height - y

    def evidence(self, drawing, region, note):
        if not isinstance(note, str) or not note.strip():
            raise ValueError('Source evidence needs an explicit recognition reason')
        record = self.source.crop(region)
        return {'sourceRegion': record['sourceRegion'], 'note': note,
                'assetRefs': self.source.register(drawing, record)}

    def sheets(self, items, prefix, *, columns=5, per_sheet=40):
        """Native-size crops only; captions are recognized claims, not approvals."""
        font = ImageFont.truetype(str(self.fonts / 'NotoSansSC-Regular.ttf'), 14)
        results = []
        for offset in range(0, len(items), per_sheet):
            batch = items[offset:offset+per_sheet]
            crops = [Image.open(Path(r['receiptPath']).parent / r['cropFile']) for _, r in batch]
            width = max(180, max(im.width for im in crops) + 12)
            height = max(im.height for im in crops) + 48
            canvas = Image.new('RGB', (columns * width, math.ceil(len(batch)/columns)*height), '#eeeeee')
            pen = ImageDraw.Draw(canvas)
            for index, ((label, record), crop) in enumerate(zip(batch, crops)):
                x, y = index % columns * width, index // columns * height
                pen.text((x+4, y+2), label, font=font, fill='black')
                canvas.paste(crop, (x+4, y+28))
                crop.close()
            sid = prefix + '-' + str(offset//per_sheet)
            file = self.directory / (sid + '.png')
            canvas.save(file)
            results.append({'id': sid, 'file': str(file), 'sha256': sha(file),
                            'items': [label for label, _ in batch], 'sourceScale': 1})
        return results

    def prepare_review(self, scan_file=None):
        scan = None
        if scan_file:
            scan_file = self.local(scan_file)
            scan = read(scan_file)
            if scan['sourceSha256'] != self.source.digest or [scan['width'], scan['height']] != [self.source.width, self.source.height]:
                raise ValueError('Scan belongs to a different source')
            for tile in scan['tiles']:
                file = self.local(scan_file.parent / tile['file'])
                if sha(file) != tile['sha256']:
                    raise ValueError('Source tile differs: ' + tile['id'])
        rows = []
        for c in scan['candidates'] if scan else []:
            rows.append((c['candidateId'], self.source.crop(c['sourceRegion'])))
        image_sheets = self.sheets(rows, 'candidates', per_sheet=40)
        selections = [(r['manifest'], v['id']) for r in self.library.search(symbol_type='ConnectionSymbol') for v in r['variants']]
        symbol_sheets = []
        for i in range(0, len(selections), 40):
            sheet = self.library.sheet(selections[i:i+40], output=self.directory / 'symbols', font_dir=self.fonts)
            symbol_sheets.append({'file': str(Path(sheet['receiptPath']).parent / sheet['imageFile']),
                                  'receipt': sheet['receiptPath'], 'receiptSha256': sha(sheet['receiptPath']), 'sha256': sheet['imageSha256']})
        index = self.library.search()
        details = {}
        for key, name, data in [('libraryCatalog', 'connection-catalog.json', self.catalog),
                                ('symbolIndex', 'library-index.json', index)]:
            file = self.directory / name; write(file, data)
            details[key] = {'file': str(file), 'sha256': sha(file)}
        inventory = {'sourceSha256': self.source.digest, 'sourceSize': [self.source.width, self.source.height],
                     'libraryCatalogHash': self.catalog_hash, **details,
                     'symbolFamilyCount': len(index), 'symbolVariantCount': sum(len(r['variants']) for r in index),
                     'connectionSymbolSheets': symbol_sheets,
                     'scanFile': str(scan_file) if scan else None, 'scanSha256': sha(scan_file) if scan else None,
                     'tiles': scan['tiles'] if scan else [], 'candidateSheets': image_sheets,
                     'candidateCount': len(rows), 'reviewStatus': 'not_run'}
        write(self.directory / 'inventory.json', inventory)
        return {k: inventory[k] for k in ('sourceSha256', 'sourceSize', 'libraryCatalogHash', 'connectionSymbolSheets', 'candidateCount',
                                         'symbolFamilyCount', 'symbolVariantCount')} | {
            'candidateSheets': [{k: v for k, v in sheet.items() if k != 'items'} | {'itemCount': len(sheet['items'])} for sheet in image_sheets],
            'inventory': str(self.directory / 'inventory.json'), 'reviewStatus': 'not_run'}

    def primitives(self, elements):
        converted = copy.deepcopy(elements)
        for g in converted:
            if g.get('elementType') in ('Text', 'PropertyText', 'BlockReference'):
                raise ValueError('Use texts/symbols for text and block instances')
            g['transform'] = multiply(self.page_matrix, g.get('transform', IDENTITY))
        return converted

    def validate_plan(self, plan):
        if plan.get('format') != PLAN_FORMAT or plan.get('sourceSha256') != self.source.digest:
            raise ValueError('Wrong plan format or sourceSha256')
        allowed = {'format', 'sourceSha256', 'pageName', 'paperMm', 'layers', 'symbols', 'texts', 'graphics',
                   'groups', 'wires', 'connectionDecisions'}
        if set(plan) - allowed:
            raise ValueError('Unknown plan fields: ' + ', '.join(sorted(set(plan)-allowed)))
        paper = _numbers(plan['paperMm'], 2, 'paperMm')
        if min(paper) <= 0:
            raise ValueError('paperMm must be positive and chosen from source evidence')
        # Reuse the exchange's definitions instead of inventing parallel types.
        # Collect structural mistakes together, before SVG/font/CAD work.
        validator = make_validator(); errors = []
        def schema_check(value, reference, location):
            fragment = validator.evolve(schema={'$ref': reference})
            for e in fragment.iter_errors(value):
                errors.append(location + '/' + '/'.join(map(str, e.absolute_path)) + ': ' + e.message[:220])
        for row in plan.get('layers', []):
            location = 'layers/' + str(row.get('name', '?'))
            if not isinstance(row.get('name'), str) or not row['name']:
                errors.append(location + ': layer name must be a nonempty string')
            if set(row)-{'name', 'color', 'weight', 'line_type'}: errors.append(location + ': unknown layer fields')
            try:
                from ezdxf.lldxf.const import VALID_DXF_LINEWEIGHTS
                weight = _numbers([row.get('weight', .25)], 1, 'layer weight in millimeters')[0]
                if weight < 0 or not math.isclose(weight*100, round(weight*100), abs_tol=1e-9) or round(weight*100) not in VALID_DXF_LINEWEIGHTS:
                    raise ValueError('weight uses millimeters, e.g. 0.70 (not DXF code 70); use a supported CAD lineweight')
                color = row.get('color', 7)
                if isinstance(color, bool) or not isinstance(color, int) or not 1 <= color <= 255: raise ValueError('color must be ACI 1..255')
                if not isinstance(row.get('line_type', 'Continuous'), str): raise ValueError('line_type must be a string')
            except ValueError as error: errors.append(location + ': ' + str(error))
        for collection in ('graphics', 'groups'):
            for i, row in enumerate(plan.get(collection, [])):
                elements = [row] if collection == 'graphics' else row.get('graphicElements', [])
                for j, element in enumerate(elements):
                    schema_check({**element, 'elementId': 'preflight', 'pageId': 'P1'},
                                 'CadGraphicElements.schema.json#/$defs/graphicElement', f'{collection}/{i}/graphics/{j}')
                if collection == 'groups':
                    for j, terminal in enumerate(row.get('terminals', [])):
                        schema_check(terminal, 'CadDrawingRecognitionResult.schema.json#/$defs/terminal', f'groups/{row.get("id", i)}/terminals/{j}')
        if errors:
            write(self.directory / 'parameter-errors.json', {'errors': errors, 'cadBuild': 'not_run'})
            raise ValueError('Parameter errors before CAD build:\n' + '\n'.join(errors[:20]) +
                             (f'\n... {len(errors)} errors; see parameter-errors.json' if len(errors)>20 else ''))
        # Field/reference errors are rejected BEFORE creating CAD or copying font assets.
        objects = {}; keys = set()
        for collection in ('symbols', 'groups', 'texts', 'wires', 'connectionDecisions'):
            for index, row in enumerate(plan.get(collection, [])):
                label = f'{collection}[{index}]'
                if not isinstance(row.get('id'), str) or not row['id'].strip() or row['id'] in keys:
                    raise ValueError(label + ': missing or duplicate id')
                keys.add(row['id'])
                try:
                    if collection == 'symbols':
                        info = self.library.manifests.get(row['manifest'])
                        variants = [] if info is None else [v for v in info['variants'] if str(row['variant']) in (v['id'], v['name'])]
                        if len(variants) != 1: raise ValueError('Unknown/ambiguous manifest variant')
                        _numbers(row['origin'], 2, 'origin')
                        for key in ('scale', 'scaleY', 'rotation'):
                            if key in row: _numbers([row[key]], 1, key)
                        if row.get('scale', 1) == 0 or row.get('scaleY', 1) == 0: raise ValueError('Nonzero scale required')
                        if 'matrix' in row: _numbers(row['matrix'], 6, 'CAD placement matrix')
                        self.source.region(row['region'])
                        if not row.get('reason'): raise ValueError('Symbol requires source reason')
                        objects[row['id']] = {'T'+str(p['order']) for p in variants[0]['pins']}
                    elif collection == 'groups':
                        self.source.region(row['region'])
                        if not row.get('reason') or not row.get('graphicElements'): raise ValueError('Group requires geometry and reason')
                        objects[row['id']] = {str(t['terminalId']) for t in row.get('terminals', [])}
                    elif collection == 'texts':
                        if not isinstance(row['content'], str) or not row['content'].strip(): raise ValueError('Visible content required')
                        self.source.region(row['region'])
                        unrotated_text_box([0, 0, 1, 1], row.get('rotation', 0))
                    elif collection == 'connectionDecisions':
                        _numbers(row['position'], 2, 'position'); self.source.region(row['region'])
                        if row['state'] not in ('Connected', 'NotConnected', 'Unresolved', 'Partitioned'): raise ValueError('Invalid state')
                        if not row.get('reason'): raise ValueError('Intersection reason required')
                except (KeyError, TypeError, ValueError) as error:
                    raise ValueError(f'{label} ({row["id"]}): {error}') from error
        for row in plan.get('wires', []):
            for key in ('from', 'to'):
                endpoint = row[key]
                if isinstance(endpoint, list):
                    if len(endpoint) != 2 or endpoint[0] not in objects or not {str(endpoint[1]), 'T'+str(endpoint[1])}.intersection(objects[endpoint[0]]):
                        raise ValueError(f'wires {row["id"]}.{key}: unknown object/pin {endpoint}')
                elif isinstance(endpoint, dict):
                    if endpoint.get('kind') not in ('Open', 'Unknown') or not endpoint.get('reason'):
                        raise ValueError('Nonterminal endpoints need Open/Unknown and an explicit reason')
                    _numbers(endpoint['position'], 2, 'endpoint position')
                else: raise ValueError('Invalid wire endpoint')
            for p in row.get('via', []): _numbers(p, 2, 'wire via')
        wire_ids = {w['id'] for w in plan.get('wires', [])}
        for row in plan.get('connectionDecisions', []):
            if len(row['wireIds']) < 2 or set(row['wireIds']) - wire_ids:
                raise ValueError('Intersection references unknown wires: ' + row['id'])

    def build(self, plan_file, *, preview=True):
        plan_file = self.local(plan_file); plan = read(plan_file)
        self.validate_plan(plan)
        w, h = self.source.width, self.source.height
        pw, ph = plan['paperMm']
        settings = {'paperWidthMm': pw, 'paperHeightMm': ph, 'window': {'min': point([0, 0]), 'max': point([w, h])},
                    'scaleNumerator': 1, 'scaleDenominator': max(w/pw, h/ph), 'rotationDegrees': 0}
        d = Drawing(self.job, font_dir=self.fonts, print_settings=settings)
        d.data['pages'][0]['pageName'] = plan.get('pageName', 'Page 1')
        for row in plan.get('layers', []): d.layer(**row)
        for row in plan.get('symbols', []):
            evidence = self.evidence(d, row['region'], row['reason'])
            groups = row.get('connections')
            if groups is not None: groups = [['T'+str(n).removeprefix('T') for n in group] for group in groups]
            placement = row.get('matrix') or matrix(self.xy(row['origin']), row.get('scale', 1), row.get('rotation', 0), row.get('scaleY'))
            appearance = row.get('appearance')
            if row.get('appearanceFile'): appearance = read(self.local(plan_file.parent / row['appearanceFile']))
            obj = d.symbol(row['id'], row['manifest'], row['variant'], transform=placement,
                           internal_connections=groups, evidence=evidence, appearance=appearance)
            obj['properties']['sourceRegion'] = evidence['sourceRegion']
        for row in plan.get('groups', []):
            evidence = self.evidence(d, row['region'], row['reason'])
            terminals = copy.deepcopy(row.get('terminals', []))
            for t in terminals:
                t['position'] = point(self.xy([t['position']['x'], t['position']['y']]))
                if 'directionVector' in t: t['directionVector']['y'] = -t['directionVector']['y']
            obj = d.group(row['id'], self.primitives(row['graphicElements']), terminals=terminals,
                          internal_connections=row.get('connections'), reason=row['reason'],
                          object_type=row.get('objectType', 'Component'), layer=row.get('layer', 'Sys_Symbol'))
            obj['properties'].update(recognitionEvidence=evidence, sourceRegion=evidence['sourceRegion'])
        d.geometry(self.primitives(plan.get('graphics', [])))
        measured = []
        for row in plan.get('texts', []):
            record = self.source.measure(row['region'], threshold=row.get('threshold', 180), exclude=row.get('exclude', []))
            if record['inkBox'] is None: raise ValueError('No visible ink: texts ' + row['id'])
            refs = self.source.register(d, record)
            l, t, r, b = record['inkBox']
            rotation = row.get('rotation', 0)
            box = unrotated_text_box((l, h-b, r, h-t), rotation)
            text = d.text_box(row['id'], row['content'], box, font=row.get('font'), rotation=rotation)
            text['properties'] = {'sourceRegion': record['sourceRegion'], 'evidenceAssetRefs': refs}
            measured.append((row['id'] + ' ' + row['content'], record))
        for row in plan.get('wires', []):
            endpoints = []
            for key in ('from', 'to'):
                value = row[key]
                endpoints.append(d.terminal(value[0], value[1] if isinstance(value[1], str) and not value[1].isdigit() else int(value[1])) if isinstance(value, list) else
                                 {**value, 'position': point(self.xy(value['position']))})
            positions = [d.terminal_point(e) if e['kind'] == 'Terminal' else (e['position']['x'], e['position']['y']) for e in endpoints]
            d.wire(row['id'], [positions[0], *[self.xy(p) for p in row.get('via', [])], positions[1]], start=endpoints[0], end=endpoints[1])
        for row in plan.get('connectionDecisions', []):
            evidence = self.evidence(d, row['region'], row['reason'])
            l, t, r, b = evidence['sourceRegion']
            decision = {'decisionId': row['id'], 'pageId': 'P1', 'position': point(self.xy(row['position'])), 'state': row['state'],
                        'wireAttachments': [attachment(next(w for w in d.data['wires'] if w['wireId'] == wid), self.xy(row['position'])) for wid in row['wireIds']],
                        'evidence': {**evidence, 'sourceRegion': {'min': point([l, t]), 'max': point([r, b])}}}
            if 'groups' in row: decision['groups'] = copy.deepcopy(row['groups'])
            d.data.setdefault('connectionDecisions', []).append(decision)
        draft = self.job / 'candidate/workflow.dxf'
        result = d.save(draft)
        data = read(self.job / 'plans/recognition.json')
        pending = candidates(data)
        for item in pending:
            x, y = item['position']['x'], h-item['position']['y']
            item['sourceRegion'] = [max(0, math.floor(x-32)), max(0, math.floor(y-32)), min(w, math.ceil(x+33)), min(h, math.ceil(y+33))]
        text_sheets = self.sheets(measured, 'texts', columns=4)
        context_report = None
        inventory_file = self.directory / 'inventory.json'
        if inventory_file.exists():
            inventory = read(inventory_file)
            if inventory['sourceSha256'] != self.source.digest: raise ValueError('Prepared source differs')
            if inventory.get('scanFile'):
                scan_file = self.local(inventory['scanFile'])
                if sha(scan_file) != inventory['scanSha256']: raise ValueError('Source scan changed')
                context_file = self.directory / 'candidate-contexts.json'
                write(context_file, candidate_contexts(plan, read(scan_file)))
                context_report = {'file': str(context_file), 'sha256': sha(context_file)}
        report = {'format': 'XDTrace.RecognitionBuild/1', 'planFile': str(plan_file), 'planSha256': sha(plan_file),
                  'draftSha256': sha(draft), 'recognitionSha256': sha(self.job / 'plans/recognition.json'),
                  'assetsSha256': sha(self.job / 'plans/asset-files.json'), 'sourceSha256': self.source.digest,
                  'libraryCatalogHash': self.catalog_hash, 'modelCandidates': pending, 'textSheets': text_sheets,
                  'candidateContexts': context_report,
                  'textWarnings': [{'textId': label.split(' ', 1)[0], 'warnings': record['warnings'], 'region': record['sourceRegion']}
                                   for label, record in measured if record['warnings']],
                  'cadVerification': 'not_run', 'published': False, **result}
        write(self.directory / 'build.json', report)
        if preview: self.preview(draft, settings)
        return {k: report[k] for k in ('objects', 'texts', 'wires', 'textWarnings', 'textSheets', 'published')} | {
            'report': str(self.directory / 'build.json'), 'buildSha256': sha(self.directory / 'build.json'),
            'modelCandidates': len(pending), 'candidateContexts': context_report,
            'preview': str(self.directory / 'candidate.png') if preview else None}

    def preview(self, candidate, settings):
        import ezdxf
        import numpy as np
        from ezdxf.addons.drawing import Frontend, RenderContext
        from ezdxf.addons.drawing.config import Configuration, ColorPolicy, BackgroundPolicy
        from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
        from ezdxf.fonts import fonts as cad_fonts
        from ezdxf.fonts.font_manager import FontManager
        from matplotlib.figure import Figure
        from matplotlib.backends.backend_agg import FigureCanvasAgg
        w, h = self.source.width, self.source.height
        # Pixel-matched offline preview. Independent authoritative print remains Recad.
        dpi = 150
        fig = Figure(figsize=(w/dpi, h/dpi), dpi=dpi, facecolor='white')
        canvas = FigureCanvasAgg(fig); ax = fig.add_axes([0, 0, 1, 1])
        manager = FontManager(); manager.scan_folder(self.fonts)
        previous = cad_fonts.font_manager; cad_fonts.font_manager = manager
        try:
            doc = ezdxf.readfile(candidate)
            config = Configuration(color_policy=ColorPolicy.BLACK, background_policy=BackgroundPolicy.WHITE,
                                   lineweight_scaling=(w/settings['paperWidthMm'])/dpi*72, min_lineweight=0)
            Frontend(RenderContext(doc), MatplotlibBackend(ax, adjust_figure=False), config=config).draw_layout(doc.modelspace(), finalize=True)
            ax.set_xlim(0, w); ax.set_ylim(0, h); ax.set_aspect('equal'); ax.set_axis_off()
            canvas.draw()
            image = Image.fromarray(np.asarray(canvas.buffer_rgba())).convert('RGB')
            image.save(self.directory / 'candidate.png')
        finally:
            cad_fonts.font_manager = previous
            fig.clear()
        write(self.directory / 'preview.json', {'candidateSha256': sha(candidate), 'pngSha256': sha(self.directory / 'candidate.png'),
                                               'size': [w, h], 'cadVerification': 'not_run', 'sourceReview': 'not_run'})

    def submit(self, reviews_file):
        report = read(self.directory / 'build.json'); reviews = read(self.local(reviews_file))
        draft = self.job / 'candidate/workflow.dxf'
        for key, file in [('planSha256', self.local(report['planFile'])), ('draftSha256', draft),
                          ('recognitionSha256', self.job / 'plans/recognition.json'), ('assetsSha256', self.job / 'plans/asset-files.json')]:
            if sha(file) != report[key]: raise ValueError('Build inputs changed; rebuild before submit: ' + key)
        if reviews.get('format') != REVIEW_FORMAT or reviews.get('sourceSha256') != self.source.digest:
            raise ValueError('Explicit review decisions for this source are required')
        if reviews.get('buildSha256') != sha(self.directory / 'build.json'):
            raise ValueError('Review belongs to a different build; review current text sheets and candidate again')
        if reviews.get('libraryCatalogHash') != self.catalog_hash or report['libraryCatalogHash'] != self.catalog_hash:
            raise ValueError('Reviewed library catalog differs from current snapshot')
        if set(reviews.get('checkedTextSheetIds', [])) != {s['id'] for s in report['textSheets']}:
            raise ValueError('Text sheets need explicit review before submission')
        for sheet in report['textSheets']:
            if sha(self.local(sheet['file'])) != sheet['sha256']: raise ValueError('Text review sheet changed: ' + sheet['id'])
        inventory = read(self.directory / 'inventory.json')
        if inventory['sourceSha256'] != self.source.digest or inventory['libraryCatalogHash'] != self.catalog_hash:
            raise ValueError('Prepared review inventory differs from current source/library')
        review_files = [self.directory / 'inventory.json', self.directory / 'build.json']
        if report.get('candidateContexts'):
            context_report = report['candidateContexts']; file = self.local(context_report['file'])
            if sha(file) != context_report['sha256']: raise ValueError('Candidate context changed; rebuild')
            review_files.append(file)
        for key in ('libraryCatalog', 'symbolIndex'):
            detail = inventory[key]; file = self.local(detail['file'])
            if sha(file) != detail['sha256']: raise ValueError('Prepared library detail changed: ' + key)
            review_files.append(file)
        for sheet in inventory['candidateSheets'] + report['textSheets'] + inventory['connectionSymbolSheets']:
            file = self.local(sheet['file'])
            if sha(file) != sheet['sha256']: raise ValueError('Review sheet changed: ' + str(file))
            review_files.append(file)
            if 'receipt' in sheet:
                receipt = self.local(sheet['receipt'])
                if sha(receipt) != sheet['receiptSha256']: raise ValueError('Symbol preview receipt changed')
                review_files.append(receipt)
        preview_file = self.directory / 'preview.json'
        if preview_file.exists():
            preview = read(preview_file)
            if preview['candidateSha256'] == report['draftSha256']:
                png = self.directory / 'candidate.png'
                if sha(png) != preview['pngSha256']: raise ValueError('Candidate preview changed')
                review_files.extend([preview_file, png])
        for extra in reviews.get('extraEvidence', []):
            file = self.local(Path(reviews_file).resolve().parent / extra['file'])
            if file.suffix.lower() not in ('.png', '.jpg', '.jpeg', '.json', '.pdf'):
                raise ValueError('Extra evidence must be a passive image/JSON/PDF, not a task script')
            if sha(file) != extra['sha256']: raise ValueError('Extra evidence hash differs: ' + str(file))
            review_files.append(file)
        scan_file = self.local(inventory['scanFile']) if inventory['scanFile'] else None
        if scan_file and sha(scan_file) != inventory['scanSha256']: raise ValueError('Source scan changed')
        scan = read(scan_file) if scan_file else None
        if set(reviews.get('checkedTileIds', [])) != {t['id'] for t in inventory['tiles']}:
            raise ValueError('Source tiles need explicit review before submission')
        d = Drawing.reopen(self.job, draft, font_dir=self.fonts)
        # reopen encodes equivalent geometry, but keep the saved authoritative handle plan.
        d.data = read(self.job / 'plans/recognition.json')
        rows = {}
        for c in scan['candidates'] if scan else []:
            rows[c['candidateId']] = {**c, 'pageId': 'P1', 'position': point(self.xy(c['pixelPosition']))}
        for c in report['modelCandidates']: rows[c['candidateId']] = copy.deepcopy(c)
        applied = set()
        for batch in reviews.get('candidateReviews', []):
            if batch.get('decision') not in ('Materialized', 'WireBend', 'NonSymbol') or not batch.get('note') or not batch.get('ids'):
                raise ValueError('Each review batch needs explicit IDs, decision and evidence note; no default decisions')
            for cid in batch['ids']:
                if cid not in rows or cid in applied: raise ValueError('Unknown/duplicate reviewed candidate: ' + cid)
                row = rows[cid]; row.update(decision=batch['decision'])
                if batch.get('objectRefs'): row['objectRefs'] = batch['objectRefs']
                row['evidence'] = self.evidence(d, row.pop('sourceRegion'), batch['note'])
                applied.add(cid)
        independent = {c['candidateId'] for c in scan['candidates']} if scan else set()
        if independent - applied: raise ValueError('Unreviewed source candidates: ' + ', '.join(sorted(independent-applied)[:20]))
        # Connector recognition already includes explicit source region + reason; bind
        # those decisions to actual symbol footprints, without classifying scan rows.
        observed = []
        for obj in connectors(d.data):
            ev = obj.get('properties', {}).get('recognitionEvidence')
            if not ev or not ev.get('note'): raise ValueError('Connector missing explicit source decision: ' + obj['objectId'])
            pos = _footprint(d.data, obj).representative_point()
            observed.append({'candidateId': 'observed-'+obj['objectId'], 'kind': 'SourceObservedConnection', 'pageId': obj['pageId'],
                             'position': point([pos.x, pos.y]), 'decision': 'Materialized', 'objectRefs': [obj['objectId']], 'evidence': ev})
        review = {'format': FORMAT, 'sourceSha256': self.source.digest, 'libraryCatalogHash': self.catalog_hash,
                  'libraryCandidates': self.catalog, 'finalModelDigest': model_digest(d.data),
                  'candidates': [row for cid, row in rows.items() if cid in applied] + observed}
        check = verify_review(d.data, review, self.library.root)
        # No candidate is published until coverage is valid. Report only real local facts.
        write(self.job / 'plans/connection-symbol-review.json', review)
        aid = d.asset(self.job / 'plans/connection-symbol-review.json', 'Evidence')
        d.data.setdefault('provenance', {})['connectionSymbolReviewAssetRef'] = aid
        if scan:
            source_review = {'format': 'XDTrace.SourceImageReview/1', 'sourceSha256': self.source.digest,
                             'scanSha256': inventory['scanSha256'], 'checkedTileIds': reviews['checkedTileIds']}
            write(self.job / 'plans/source-image-review.json', source_review)
            d.asset(self.job / 'plans/source-image-review.json', 'Evidence')
            d.asset(scan_file, 'Evidence')
            for tile in scan['tiles']: d.asset(scan_file.parent / tile['file'], 'Evidence', 'image/png')
        d.asset(self.local(reviews_file), 'Evidence')
        for file in review_files:
            d.asset(file, 'Evidence', mimetypes.guess_type(file.name)[0] or 'application/octet-stream')
        write(self.job / 'plans/recognition.json', d.data)
        write(self.job / 'plans/asset-files.json', list(d.assets.values()))
        target = self.run / 'output/candidate-electrical.dxf'
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = target.with_suffix('.tmp.dxf'); shutil.copyfile(draft, temporary); temporary.replace(target)
        for stage, title, file in [('recognize', '识别参数及源图复核已提交', self.job / 'plans/recognition.json'),
                                   ('geometry', '固定绘制完成，图元引用已绑定', self.job / 'plans/drawing-tool-report.json'),
                                   ('topology', '连接符覆盖检查通过，未知交叉按计划保留', self.job / 'plans/connection-symbol-review.json'),
                                   ('cad_candidate', '标准 CAD 候选已提交，等待独立核验', target)]:
            self.report(stage, title, file)
        result = {'candidate': str(target), 'sha256': sha(target), 'connectionReview': check,
                  'cadVerification': 'not_run', 'visualAcceptance': 'not_run', 'published': True}
        write(self.directory / 'submission.json', result)
        return result

    def report(self, stage, title, file):
        inbox = self.run / 'reports'; inbox.mkdir(exist_ok=True)
        target = inbox / (str(uuid.uuid4())+'.json'); temporary = target.with_suffix('.tmp')
        write(temporary, {'stageKey': stage, 'title': title, 'relativePath': self.local(file).relative_to(self.run).as_posix()})
        temporary.replace(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--job', type=Path, required=True); parser.add_argument('--font-dir', type=Path)
    commands = parser.add_subparsers(dest='command', required=True)
    prepare = commands.add_parser('prepare'); prepare.add_argument('--image', type=Path); prepare.add_argument('--library', type=Path); prepare.add_argument('--scan', type=Path)
    build = commands.add_parser('build'); build.add_argument('--plan', type=Path, required=True); build.add_argument('--no-preview', action='store_true')
    submit = commands.add_parser('submit'); submit.add_argument('--reviews', type=Path, required=True)
    args = parser.parse_args()
    if args.command == 'prepare' and not (args.job / 'job.json').exists():
        from prepare_job import prepare as prepare_job
        if not args.image or not args.library: parser.error('New job needs --image and --library')
        prepare_job(args.image, args.job, args.library)
    workflow = Workflow(args.job, font_dir=args.font_dir)
    try:
        if args.command == 'prepare': result = workflow.prepare_review(args.scan)
        elif args.command == 'build': result = workflow.build(args.plan, preview=not args.no_preview)
        else: result = workflow.submit(args.reviews)
        print(json.dumps(result, ensure_ascii=False))
    except (ValueError, KeyError, TypeError) as error:
        print(json.dumps({'status': 'rejected', 'error': str(error)}, ensure_ascii=False), file=sys.stderr)
        raise SystemExit(1)


if __name__ == '__main__':
    main()
