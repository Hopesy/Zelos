"""Reusable producer API: recognized parameters -> standard candidate DXF.

The candidate is still the authority for exported geometry. This module shares
the typed CAD writer with the data-only consumer; it does not replace the
candidate -> parameter extraction -> self-contained JSON -> replay workflow.
"""
from __future__ import annotations

import copy
import hashlib
import json
import math
import os
from pathlib import Path
import shutil

import ezdxf
from ezdxf import bbox
from ezdxf.fonts import fonts as cad_fonts
from ezdxf.fonts.font_manager import FontManager
from fontTools.pens.boundsPen import BoundsPen
from fontTools.ttLib import TTFont

from mcdesign_exchange import PROFILE, asset_record, required_capabilities
from mcdesign_geometry import build_document, encode_document, pt
from cad_fonts import font_descriptor
from mcdesign_validate import validate, affine, IDENTITY
from svg_cad import compile_svg

VERSION = '1'
LAYERS = {'Sys_Symbol': (5, 0.25), 'Sys_Connection': (1, 0.25),
          'Sys_SymbolAttribute': (7, 0.18), 'Sys_Device': (7, 0.25), 'FRAME': (7, 0.25)}


def read(file):
    return json.loads(Path(file).read_text(encoding='utf-8-sig'))


def write(file, value):
    file = Path(file)
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False), encoding='utf8')


def sha(file):
    return hashlib.sha256(Path(file).read_bytes()).hexdigest()


def matrix(origin=(0, 0), scale=1, rotation=0, scale_y=None):
    """Map manifest coordinates to page coordinates; origin is CAD/page Y-up."""
    sy = scale if scale_y is None else scale_y
    angle = math.radians(rotation)
    return [scale * math.cos(angle), scale * math.sin(angle),
            -sy * math.sin(angle), sy * math.cos(angle), *origin]


class Drawing:
    def __init__(self, job, *, font_dir=None, print_settings=None):
        self.job = Path(job).resolve()
        self.config = read(self.job / 'job.json')
        self.library = (self.job / 'input/symbol-library').resolve()
        self.font_dir = Path(font_dir or os.environ.get('XDTRACE_DRAWING_FONTS_DIR') or
                             Path(__file__).resolve().parents[3] / 'apps/recad/assets/fonts').resolve()
        self.assets, self.symbols, self._fonts = {}, {}, {}
        self._sequence = 0
        self.conversions = []
        source = next((p for p in (self.job / 'input/source').iterdir()
                       if p.is_file() and sha(p) == self.config['source_sha256']), None)
        if source is None:
            raise ValueError('Task source is missing or its hash changed')
        source_id = self.asset(source, 'Source', 'image/' + ('jpeg' if source.suffix.lower() in ('.jpg', '.jpeg') else source.suffix[1:].lower()))
        self.data = {'schemaVersion': '2.0', 'packageType': 'CadDrawingRecognitionResult',
                     'graphicElementProfile': PROFILE, 'packaging': 'Inline', 'requiredCapabilities': [],
                     'source': {'fileName': source.name, 'format': 'Raster', 'fileHash': sha(source),
                                'assetRef': source_id, 'sourceToPageMatrix': [1, 0, 0, -1, 0, self.config['height']]},
                     'coordinateSystem': {'unit': 'drawingUnit', 'axis': {'x': 'right', 'y': 'up'}, 'scaleStatus': 'Uncalibrated'},
                     'pages': [{'pageId': 'P1', 'pageName': 'Page 1'}], 'objects': [], 'wires': [], 'texts': [],
                     'graphicElements': [], 'graphicDefinitions': [], 'groups': [], 'issues': [],
                     'resources': {'layers': [], 'lineTypes': [], 'textStyles': [],
                                   'drawingSettings': {'lineWeightDisplay': False}},
                     'embeddedSymbolReference': {'schemaVersion': '2.0', 'packageType': 'CadSymbolRecognitionReference',
                                                 'graphicElementProfile': 'SGCC-CircuitGraphic-20260527-Ch7',
                                                 'coordinateSystem': {'unit': 'drawingUnit', 'axis': {'x': 'right', 'y': 'up'}, 'scaleStatus': 'Uncalibrated'},
                                                 'symbols': [], 'requiredCapabilities': []}}
        if print_settings is not None:
            self.data['pages'][0]['printSettings'] = copy.deepcopy(print_settings)
        for name, (color, weight) in LAYERS.items():
            self.layer(name, color=color, weight=weight)

    @classmethod
    def reopen(cls, job, candidate, *, font_dir=None):
        """Edit a recovered candidate through typed data; no historical script needed."""
        drawing = cls(job, font_dir=font_dir)
        receipt = drawing.job / 'plans/drawing-tool-report.json'
        if receipt.exists() and read(receipt)['candidateSha256'] != sha(candidate):
            raise ValueError('Candidate differs from drawing-tool receipt; reconcile handles before recovery')
        if receipt.exists():
            drawing.conversions = read(receipt).get('conversions', [])
        drawing.data = read(drawing.job / 'plans/recognition.json')
        styles = {s['name']: s for s in drawing.data.get('resources', {}).get('textStyles', [])}
        drawing.data.update(encode_document(ezdxf.readfile(candidate), drawing.data['pages'][0]['pageId']))
        for style in drawing.data['resources']['textStyles']:
            old = styles.get(style['name'], {})
            if old.get('fontFileName') == style['fontFileName'] and old.get('fontAssetRef'):
                style['fontAssetRef'] = old['fontAssetRef']
        drawing.assets = {a['assetId']: a for a in read(drawing.job / 'plans/asset-files.json')}
        for a in drawing.assets.values():
            if not (drawing.job / a['path']).resolve().is_relative_to(drawing.job):
                raise ValueError('Asset path escapes task')
        drawing.data.pop('assets', None)
        return drawing

    def pixel(self, x, y):
        return (float(x), float(self.config['height'] - y))

    def asset(self, file, role='Evidence', media_type='application/json'):
        file = Path(file).resolve()
        digest = sha(file)
        aid = role.lower() + '-' + digest[:24]
        if not file.is_relative_to(self.job):
            target = self.job / 'input/assets' / digest[:24] / file.name
            target.parent.mkdir(parents=True, exist_ok=True)
            if not target.exists():
                shutil.copy2(file, target)
            if sha(target) != digest:
                raise ValueError('Asset copy/hash mismatch')
            file = target
        self.assets[aid] = {'assetId': aid, 'path': file.relative_to(self.job).as_posix(), 'role': role, 'mediaType': media_type}
        return aid

    def layer(self, name, *, color=7, weight=0.25, line_type='Continuous'):
        layers = self.data['resources']['layers']
        value = {'name': name, 'style': {'colorMode': 'Explicit', 'colorIndex': color,
                                       'lineWeightMode': 'Explicit', 'lineWeightMm': weight,
                                       'lineTypeMode': 'Explicit', 'lineTypeName': line_type}}
        layers[:] = [l for l in layers if l['name'] != name] + [value]

    def geometry(self, elements, *, layer='Sys_Device'):
        """Add standard typed primitives; returns stable producer element IDs."""
        ids = []
        for value in elements:
            value = copy.deepcopy(value)
            while True:
                self._sequence += 1
                gid = f'draw-{self._sequence}'
                if all(g['elementId'] != gid for g in self.data['graphicElements']):
                    break
            value.update(elementId=gid, pageId='P1')
            value.setdefault('layerName', layer)
            self.data['graphicElements'].append(value)
            ids.append(gid)
        return ids

    def line(self, start, end, *, layer='Sys_Device'):
        return self.geometry([{'elementType': 'Line', 'startPoint': pt(start), 'endPoint': pt(end)}], layer=layer)[0]

    def _unique(self, collection, key, value):
        if any(o[key] == value for o in self.data[collection]):
            raise ValueError(f'Duplicate {key}: {value}')

    def symbol(self, object_id, manifest, variant, *, transform=IDENTITY, internal_connections=None,
               evidence=None, tolerance=0.002, appearance=None):
        """Place one selected symbol. Optional appearance is reviewed typed geometry/pins.

        Internal groups must be supplied from recognition evidence, not inferred
        from pin coincidence. Missing groups remain Unknown.
        """
        self._unique('objects', 'objectId', object_id)
        manifest = Path(manifest)
        manifest = (self.library / manifest).resolve() if not manifest.is_absolute() else manifest.resolve()
        if not manifest.is_relative_to(self.library):
            raise ValueError('Symbol manifest must be in this task library snapshot')
        data = read(manifest)
        variants = [v for v in data['variants'] if v['name'] == str(variant) or v['id'] == str(variant)]
        if len(variants) != 1:
            raise ValueError('Select one unambiguous manifest variant name or ID')
        selected = variants[0]
        svg = (manifest.parent / selected['svgFile']).resolve()
        if not svg.is_relative_to(self.library):
            raise ValueError('SVG escapes task snapshot')
        signature = hashlib.sha256((VERSION + sha(manifest) + sha(svg) + repr(tolerance) +
                                    json.dumps(appearance, sort_keys=True)).encode()).hexdigest()[:24]
        if signature not in self.symbols:
            pins = copy.deepcopy(selected['pins'])
            if appearance is not None:
                if not appearance.get('reason') or not appearance.get('graphicElements'):
                    raise ValueError('Appearance requires actual typed geometry and evidence reason')
                converted = {'graphicElements': copy.deepcopy(appearance['graphicElements']),
                             'lineTypes': copy.deepcopy(appearance.get('lineTypes', [])),
                             'report': {'sourceSha256': sha(svg), 'appearanceReason': appearance['reason'], 'compilerVersion': VERSION}}
                pins = copy.deepcopy(appearance.get('pins', pins))
                if sorted(p['order'] for p in pins) != sorted(p['order'] for p in selected['pins']):
                    raise ValueError('Appearance must preserve every definition pin order')
            else:
                converted = compile_svg(svg, selected, tolerance=tolerance)
            definition_id = 'draw-definition-' + signature
            elements = converted['graphicElements']
            for i, g in enumerate(elements):
                g['elementId'] = definition_id + '-' + str(i)
            if not any(d['definitionId'] == definition_id for d in self.data['graphicDefinitions']):
                self.data['graphicDefinitions'].append({'definitionId': definition_id, 'name': 'LIB_' + signature,
                                                       'basePoint': selected['insertionOrigin'], 'graphicElements': elements})
            known = {l['name'] for l in self.data['resources']['lineTypes']}
            self.data['resources']['lineTypes'].extend(l for l in converted['lineTypes'] if l['name'] not in known)
            key = 'svg:' + data['sourceLibrary']['name'] + ':' + data['symbolId']
            vk = key + ':' + selected['id'] + (':appearance-' + signature if appearance else '')
            reference = self.data['embeddedSymbolReference']['symbols']
            symbol = next((s for s in reference if s['symbolKey'] == key), None)
            if symbol is None:
                symbol = {'symbolKey': key, 'libraryName': data['sourceLibrary']['name'],
                          'symbolName': data['name'], 'symbolType': data['symbolType']['code'], 'variants': []}
                reference.append(symbol)
            embedded = copy.deepcopy(elements)
            for g in embedded:
                g['elementId'] = 'embedded-' + g['elementId']
            gv = {'variantKey': vk, 'variantName': selected['name'], 'graphicElements': embedded,
                  'graphPins': [{'order': p['order'], 'name': p['name'], 'position': pt((p['x'], p['y'])),
                                 'direction': p['direction']['code'], 'pinRole': p.get('pinRole', {}).get('code', 'Bidirectional'),
                                 'connectToOrders': p.get('connectToOrders', []),
                                 'logicalPinMappings': p.get('logicalPinMappings', []),
                                 'propertyTexts': p.get('propertyTexts', [])} for p in pins],
                  'svgAssetRef': self.asset(svg, 'SymbolPreview', 'image/svg+xml')}
            if appearance:
                gv['extensions'] = {'derivedFromVariantId': selected['id'], 'appearanceReason': appearance['reason']}
            previous = next((v for v in symbol['variants'] if v['variantKey'] == vk), None)
            if previous and previous != gv:
                raise ValueError('Same variant was compiled with different geometry; use a reviewed appearance')
            if previous is None:
                symbol['variants'].append(gv)
            self.asset(manifest, 'Provenance')
            self.conversions.append({'manifest': manifest.relative_to(self.library).as_posix(), 'variantId': selected['id'],
                                     **converted['report']})
            self.symbols[signature] = (definition_id, key, vk, pins, data['symbolType']['code'])
        definition_id, key, vk, pins, kind = self.symbols[signature]
        refs = self.geometry([{'elementType': 'BlockReference', 'definitionId': definition_id,
                               'transform': list(transform)}], layer='Sys_Symbol')
        obj = {'objectId': object_id, 'pageId': 'P1', 'objectType': kind, 'symbolBindingMode': 'Embedded',
               'matchedSymbolKey': key, 'matchedVariantKey': vk, 'recognitionStatus': 'Recognized',
               'placement': {'origin': pt(affine(transform, (0, 0))), 'matrix': list(transform)},
               'graphicElementRefs': refs,
               'terminals': [{'terminalId': 'T' + str(p['order']), 'graphPinOrder': p['order'],
                              'position': pt(affine(transform, (p['x'], p['y']))), 'status': 'Confirmed', 'basis': 'Definition'} for p in pins],
               'internalConnectivityStatus': 'Unknown' if internal_connections is None else 'Known'}
        if internal_connections is not None:
            obj['internalConnections'] = copy.deepcopy(internal_connections)
        if evidence is not None:
            obj['properties'] = {'recognitionEvidence': evidence}
        self.data['objects'].append(obj)
        return obj

    def group(self, object_id, elements, *, terminals=(), internal_connections=None, reason,
              object_type='Component', layer='Sys_Symbol'):
        self._unique('objects', 'objectId', object_id)
        if not reason:
            raise ValueError('Unmatched group requires recognition evidence')
        refs = self.geometry(elements, layer=layer)
        self.data['groups'].append({'groupId': 'group-' + object_id, 'name': 'IMG_' + object_id,
                                    'pageId': 'P1', 'graphicElementRefs': refs})
        obj = {'objectId': object_id, 'pageId': 'P1', 'objectType': object_type, 'symbolBindingMode': 'Unmatched',
               'placement': {'origin': pt((0, 0)), 'matrix': list(IDENTITY)},
               'recognitionStatus': 'Recognized', 'graphicElementRefs': refs, 'terminals': copy.deepcopy(list(terminals)),
               'properties': {'fallbackReason': reason},
               'internalConnectivityStatus': 'Unknown' if internal_connections is None else 'Known'}
        if internal_connections is not None:
            obj['internalConnections'] = copy.deepcopy(internal_connections)
        self.data['objects'].append(obj)
        return obj

    def terminal(self, object_id, order):
        obj = next(o for o in self.data['objects'] if o['objectId'] == object_id)
        terminal = next(t for t in obj['terminals'] if t['terminalId'] == str(order) or t.get('graphPinOrder') == order)
        return {'kind': 'Terminal', 'objectId': object_id, 'terminalId': terminal['terminalId']}

    def terminal_point(self, endpoint):
        obj = next(o for o in self.data['objects'] if o['objectId'] == endpoint['objectId'])
        p = next(t['position'] for t in obj['terminals'] if t['terminalId'] == endpoint['terminalId'])
        return p['x'], p['y']

    def wire(self, wire_id, points, *, start=None, end=None):
        self._unique('wires', 'wireId', wire_id)
        if len(points) < 2:
            raise ValueError('Wire needs at least two points')
        refs = self.geometry([{'elementType': 'PolyLine', 'points': [pt(p) for p in points], 'closed': False}], layer='Sys_Connection')
        wire = {'wireId': wire_id, 'pageId': 'P1', 'path': [pt(p) for p in points], 'graphicElementRefs': refs}
        if start is not None:
            wire['from'] = copy.deepcopy(start)
        if end is not None:
            wire['to'] = copy.deepcopy(end)
        self.data['wires'].append(wire)
        return wire

    def _font(self, filename):
        file = (self.font_dir / filename).resolve()
        if not file.is_relative_to(self.font_dir) or not file.is_file() or file.suffix.lower() not in ('.ttf', '.otf'):
            raise ValueError('Provide a standalone TTF/OTF in XDTRACE_DRAWING_FONTS_DIR: ' + filename)
        if filename not in self._fonts:
            font = TTFont(file, lazy=False)
            aid = self.asset(file, 'Font', 'font/otf' if file.suffix.lower() == '.otf' else 'font/ttf')
            style = 'XD_' + hashlib.sha256(file.read_bytes()).hexdigest()[:16]
            if not any(s['name'] == style for s in self.data['resources']['textStyles']):
                self.data['resources']['textStyles'].append({'name': style, 'fontFileName': file.name, 'fontAssetRef': aid, **font_descriptor(font)})
            self._fonts[filename] = font, style
        return self._fonts[filename]

    def _measure(self, content, filename):
        font, style = self._font(filename)
        cmap = font.getBestCmap(); glyphs = font.getGlyphSet(); x = 0; bounds = []
        missing = sorted({c for c in content if ord(c) not in cmap})
        if missing:
            raise ValueError('Explicit drawing font lacks glyphs: ' + repr(''.join(missing)))
        for char in content:
            name = cmap[ord(char)]; pen = BoundsPen(glyphs); glyphs[name].draw(pen)
            if pen.bounds:
                a, b, c, d = pen.bounds; bounds.append((a + x, b, c + x, d))
            x += font['hmtx'][name][0]
        if not bounds:
            raise ValueError('Text must contain visible glyphs')
        cap = getattr(font['OS/2'], 'sCapHeight', 0)
        if not cap:
            pen = BoundsPen(glyphs); glyphs[cmap[ord('H')]].draw(pen); cap = pen.bounds[3]
        return style, (min(b[0] for b in bounds), min(b[1] for b in bounds),
                       max(b[2] for b in bounds), max(b[3] for b in bounds)), cap

    def text(self, text_id, content, position, height, *, font=None, width_factor=1, rotation=0, owner=None):
        self._unique('texts', 'textId', text_id)
        if '\n' in content or '\r' in content:
            raise ValueError('Use mtext() for multiline content')
        font = font or ('NotoSansSC-Regular.ttf' if any(ord(c) > 255 for c in content) else 'LiberationSans-Regular.ttf')
        style, _, _ = self._measure(content, font)
        refs = self.geometry([{'elementType': 'Text', 'content': content, 'coordinate': pt(position), 'height': height,
                               'rotationDegrees': rotation, 'style': {'textStyleName': style, 'widthFactor': width_factor}}], layer='Sys_SymbolAttribute')
        item = {'textId': text_id, 'pageId': 'P1', 'content': content, 'graphicElementRefs': refs}
        if owner:
            item['ownerObjectId'] = owner
        self.data['texts'].append(item)
        return item

    def text_box(self, text_id, content, box, *, font=None, rotation=0):
        """Fit a recognized ink box in CAD coordinates; never measure nearby wires.

        box=(left,bottom,right,top) before rotation about its lower-left corner.
        Source pixel boxes can be converted with pixel(); pass actual text bounds.
        """
        font = font or ('NotoSansSC-Regular.ttf' if any(ord(c) > 255 for c in content) else 'LiberationSans-Regular.ttf')
        _, (a, b, c, d), cap = self._measure(content, font)
        left, bottom, right, top = box
        if right <= left or top <= bottom or c <= a or d <= b:
            raise ValueError('Positive text ink box required')
        factor = (top - bottom) / (d - b)
        width = (right - left) / ((c - a) * factor)
        position = affine(matrix((left, bottom), rotation=rotation), (-a * factor * width, -b * factor))
        return self.text(text_id, content, position, cap * factor, font=font, width_factor=width, rotation=rotation)

    def mtext(self, text_id, lines, position, height, *, width, font='NotoSansSC-Regular.ttf', rotation=0, owner=None):
        """Native multiline text; input is literal lines, not CAD formatting code."""
        self._unique('texts', 'textId', text_id)
        for line in lines:
            if line.strip():
                self._measure(line, font)
        _, style = self._font(font)
        content = '\\P'.join(line.replace('\\', '\\\\').replace('{', '\\{').replace('}', '\\}') for line in lines)
        refs = self.geometry([{'elementType': 'Text', 'textLayout': 'Multiline', 'content': content,
                              'coordinate': pt(position), 'height': height, 'columnWidth': width,
                              'attachmentPoint': 1, 'rotationDegrees': rotation, 'style': {'textStyleName': style}}], layer='Sys_SymbolAttribute')
        item = {'textId': text_id, 'pageId': 'P1', 'content': content, 'graphicElementRefs': refs}
        if owner:
            item['ownerObjectId'] = owner
        self.data['texts'].append(item)
        return item

    def save(self, candidate):
        """Build CAD, derive actual handle references, validate, then publish candidate.

        Connection/image review remains the Agent's responsibility. This check
        validates typed data; backend export still enforces those review gates.
        """
        doc, mapping = build_document(self.data)
        # Source-image Y reflection can produce negative-Z OCS on planar curves.
        # Normalize generated native geometry before extraction, preserving WCS
        # shape and handles. Text/INSERT are deliberately not rewritten here.
        from ezdxf.upright import upright
        for layout in [doc.modelspace(), *[b for b in doc.blocks if not b.is_any_layout]]:
            for entity in layout:
                if entity.dxftype() in ('CIRCLE', 'ARC', 'ELLIPSE', 'LWPOLYLINE', 'HATCH', 'SOLID', 'TRACE'):
                    upright(entity)
        data = copy.deepcopy(self.data)
        styles = {s['name']: s for s in data['resources']['textStyles']}
        data.update(encode_document(doc, 'P1'))
        for s in data['resources']['textStyles']:
            if styles.get(s['name'], {}).get('fontAssetRef'):
                s['fontAssetRef'] = styles[s['name']]['fontAssetRef']
        # ezdxf may have a host font cache. Bounds must use declared task fonts,
        # never a developer machine's cache or an implicit fallback.
        manager = FontManager()
        for a in self.assets.values():
            if a['role'] == 'Font':
                manager.scan_folder((self.job / a['path']).parent)
        for style in data['resources']['textStyles']:
            if style.get('fontAssetRef') and not manager.has_font(style['fontFileName']):
                raise ValueError('Declared font is unavailable for bounds: ' + style['fontFileName'])
        declared_styles = {s['name']: s for s in data['resources']['textStyles']}
        for entity in doc.entitydb.values():
            if entity.dxftype() in ('TEXT', 'MTEXT'):
                style = declared_styles.get(entity.dxf.style, {})
                if not style.get('fontAssetRef') or not manager.has_font(style.get('fontFileName', '')):
                    raise ValueError('Every text style needs a declared task font: ' + entity.dxf.style)
        previous_manager = cad_fonts.font_manager
        cad_fonts.font_manager = manager
        try:
            for collection in ('objects', 'wires', 'texts'):
                for item in data[collection]:
                    item['graphicElementRefs'] = ['g-' + h for key in item['graphicElementRefs'] for h in mapping[key]]
                    if collection == 'objects':
                        from ezdxf.disassemble import recursive_decompose
                        # Identity ATTRIBs belong to the instance but have no
                        # visible ink; they must not expand recognition bounds.
                        geometry = recursive_decompose(doc.entitydb[h[2:]] for h in item['graphicElementRefs'])
                        box = bbox.extents(e for e in geometry if e.dxftype() != 'ATTRIB' or not e.is_invisible)
                        if not box.has_data:
                            raise ValueError('Object has no geometric bounds: ' + item['objectId'])
                        item['bounds'] = {'min': pt(box.extmin), 'max': pt(box.extmax)}
        finally:
            cad_fonts.font_manager = previous_manager
        assets = list(self.assets.values())
        data['assets'] = [asset_record(self.job / a['path'], a['assetId'], a['role'], a['mediaType']) for a in assets]
        data['requiredCapabilities'] = required_capabilities(data)
        validation = validate(data)
        if not validation['canGenerateConversionPlan']:
            raise ValueError('Candidate data invalid: ' + json.dumps(validation, ensure_ascii=False))
        data.pop('assets')
        # Validate serializability before replacing any published candidate.
        report = {'toolVersion': VERSION, 'conversions': self.conversions, 'entityMap': mapping,
                  'schema': 'passed', 'cadVerification': 'not_run'}
        for value in (data, assets, report):
            json.dumps(value, allow_nan=False)
        candidate = Path(candidate).resolve()
        candidate.parent.mkdir(parents=True, exist_ok=True)
        temporary = candidate.with_suffix('.tmp.dxf')
        doc.saveas(temporary)
        audit = ezdxf.readfile(temporary).audit()
        if audit.has_errors or audit.has_fixes:
            raise ValueError('Saved candidate requires audit repair')
        temporary.replace(candidate)
        write(self.job / 'plans/recognition.json', data)
        write(self.job / 'plans/asset-files.json', assets)
        write(self.job / 'plans/drawing-tool-report.json', {**report, 'candidateSha256': sha(candidate)})
        return {'candidate': str(candidate), 'sha256': sha(candidate), 'objects': len(data['objects']),
                'texts': len(data['texts']), 'wires': len(data['wires']), 'cadVerification': 'not_run'}
