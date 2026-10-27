"""Compile a selected McDesign SVG into typed, local CAD geometry.

This is a producer tool, not an SVG renderer or an exchange format. Unsupported
semantics fail explicitly so a task can supply a reviewed local extension.
"""
from __future__ import annotations

import copy
import hashlib
import math
import re
from pathlib import Path
import xml.etree.ElementTree as ET

import numpy as np
from shapely.geometry import Polygon
from svgpathtools import parse_path, Line, Arc, CubicBezier, QuadraticBezier

from normalize_symbol_library import normalize_svg_tree
from svg_geometry import NUMBER, numbers, svg_frames, circle_geometry, point

VERSION = '1'


class UnsupportedSvg(ValueError):
    """The source needs a reviewed extension, not a silent geometric downgrade."""


def xy(value):
    return {'x': float(value[0]), 'y': float(value[1])}


def matrix_values(matrix):
    return [float(matrix[r, c]) for r, c in ((0, 0), (1, 0), (0, 1), (1, 1), (0, 2), (1, 2))]


def _distance(q, a, b):
    v = b - a
    t = np.clip(np.dot(q - a, v) / np.dot(v, v), 0, 1) if np.dot(v, v) else 0
    return float(np.linalg.norm(q - a - t * v))


def _flatten(segment, matrix, tolerance):
    """Bound Bezier deviation by its control hull; arc error by maximum radius."""
    def coord(z):
        return point(matrix, (z.real, z.imag))

    if isinstance(segment, Line):
        return [coord(segment.start), coord(segment.end)]
    if isinstance(segment, Arc):
        radius = max(segment.radius.real, segment.radius.imag) * np.linalg.norm(matrix[:2, :2], 2)
        step = 2 * math.acos(max(-1, min(1, 1 - tolerance / max(radius, tolerance))))
        count = max(2, math.ceil(abs(math.radians(segment.delta)) / max(step, 1e-8)))
        if count > 100000:
            raise UnsupportedSvg('Arc flattening exceeds the point limit')
        return [coord(segment.point(t)) for t in np.linspace(0, 1, count + 1)]
    if not isinstance(segment, (CubicBezier, QuadraticBezier)):
        raise UnsupportedSvg('Unsupported path segment ' + type(segment).__name__)
    control = [coord(z) for z in segment.bpoints()]

    def split(points, depth=0):
        if max(_distance(p, points[0], points[-1]) for p in points[1:-1]) <= tolerance:
            return [points[0], points[-1]]
        if depth >= 20:
            raise UnsupportedSvg('Bezier tolerance cannot be met within subdivision limit')
        rows = [points]
        while len(rows[-1]) > 1:
            rows.append([(a + b) / 2 for a, b in zip(rows[-1], rows[-1][1:])])
        left = [row[0] for row in rows]
        right = [row[-1] for row in rows[::-1]]
        return split(left, depth + 1)[:-1] + split(right, depth + 1)

    return split(control)


def compile_svg(file, variant, *, tolerance=0.002, repair_pins=True):
    """Return graphics, local linetypes, and conversion evidence; never edit input.

    Tolerance is in manifest-local CAD units. Geometry uses inverse(pin frame)
    times the accumulated visible transform, never viewport centering.
    """
    file = Path(file).resolve()
    if not math.isfinite(tolerance) or tolerance <= 0:
        raise ValueError('Positive finite local curve tolerance required')
    raw = file.read_bytes()
    if b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():
        raise UnsupportedSvg('SVG DTD/entities are not supported')
    report = {'compilerVersion': VERSION, 'sourceSha256': hashlib.sha256(raw).hexdigest(),
              'curveTolerance': tolerance, 'approximations': [], 'nonRendering': [], 'pinNormalization': None}
    root = ET.fromstring(raw)
    if repair_pins:
        report['pinNormalization'] = normalize_svg_tree(root, variant, file.name)
        report['pinNormalization'].pop('svg', None)
        for pin in report['pinNormalization'].get('unresolved', []):
            if not math.isfinite(pin['distance']):
                pin['distance'] = None
                pin['reason'] = 'Normalizer has no supported contact geometry for this pin'

    def inspect(e):
        tag = e.tag.rsplit('}', 1)[-1]
        if tag in ('defs', 'metadata', 'title', 'desc') or e.get('data-pin-nodes') == 'true':
            return
        if tag not in ('svg', 'g', 'line', 'polyline', 'polygon', 'rect', 'circle', 'ellipse', 'path'):
            raise UnsupportedSvg(f'{file.name}: unsupported visible SVG element {tag}')
        if any(k in e.attrib for k in ('clip-path', 'mask', 'filter', 'class')):
            raise UnsupportedSvg(f'{file.name}: clipping, masks, filters and CSS classes need review')
        for child in e:
            inspect(child)

    inspect(root)
    (_, pin_matrix), visible = svg_frames(root)
    inverse = np.linalg.inv(pin_matrix)
    graphics, linetypes = [], {}

    def emit(item, style=None):
        item.update(elementId=f'svg-{len(graphics) + 1}', layerName='0')
        if style:
            item['style'] = copy.deepcopy(style)
        graphics.append(item)

    def poly(points, closed, fill=False, style=None):
        if len(points) < (3 if fill else 2):
            return
        item = {'elementType': 'PolyLine', 'points': [xy(p) for p in points], 'closed': closed}
        if fill:
            item['fillMode'] = 'Solid'
        emit(item, style)

    def dashed_poly(points, closed, pattern):
        """Materialize continuous phase at corners without new exchange fields.

        The reference writer does not expose DXF PLINEGEN. Explicit strokes are
        ordinary editable geometry; keep the original linetype in resources and
        disclose this representation in the conversion receipt.
        """
        sizes = [abs(v) for v in pattern]
        if min(sizes) <= 0:
            raise UnsupportedSvg('Zero-length dash/dot at a corner needs review')
        index = 0; remaining = sizes[0]; count = 0
        vertices = list(points) + ([points[0]] if closed else [])
        for a, b in zip(vertices, vertices[1:]):
            vector = b - a; length = float(np.linalg.norm(vector)); position = 0.
            while position < length - 1e-12:
                take = min(remaining, length - position)
                if index % 2 == 0 and take > 1e-12:
                    emit({'elementType': 'Line', 'startPoint': xy(a + vector * position / length),
                          'endPoint': xy(a + vector * (position + take) / length)},
                         {'lineTypeMode': 'Explicit', 'lineTypeName': 'Continuous'})
                    count += 1
                    if count > 100000:
                        raise UnsupportedSvg('Dash subdivision exceeds point limit')
                position += take; remaining -= take
                if remaining <= 1e-12:
                    index = (index + 1) % len(sizes); remaining = sizes[index]
        report['approximations'].append({'kind': 'dash-phase-materialized', 'pattern': pattern,
                                         'geometricTolerance': 0, 'reason': 'preserve continuous phase across corners with editable strokes'})

    for element, accumulated, attrs in visible:
        tag = element.tag.rsplit('}', 1)[-1]
        matrix = inverse @ accumulated
        if abs(np.linalg.det(matrix[:2, :2])) < 1e-14:
            raise UnsupportedSvg('Singular visible transform')
        if any(float(attrs.get(k, '1')) != 1 for k in ('opacity', 'fill-opacity', 'stroke-opacity')):
            raise UnsupportedSvg('SVG opacity requires an explicit reviewed style')
        if any(attrs.get(k, 'none') != 'none' for k in ('clip-path', 'mask', 'filter')):
            raise UnsupportedSvg('SVG clipping/filtering is not implemented')
        if any(attrs.get(k, 'none') != 'none' for k in ('marker-start', 'marker-mid', 'marker-end', 'vector-effect')) or 'pathLength' in element.attrib:
            raise UnsupportedSvg('Markers, vector effects and pathLength require review')
        fill = attrs.get('fill', 'black') not in ('none', 'transparent') and tag != 'line'
        stroke = attrs.get('stroke', 'none') not in ('none', 'transparent') and float(attrs.get('stroke-width', '1')) > 0
        if not fill and not stroke:
            continue
        if any('url(' in attrs.get(k, '') for k in ('fill', 'stroke')):
            raise UnsupportedSvg('Paint servers require a reviewed extension')
        style = {}
        dash = attrs.get('stroke-dasharray', 'none')
        if stroke and dash != 'none':
            values = numbers(dash)
            if not values or min(values) < 0 or not any(values):
                raise UnsupportedSvg('Invalid SVG dash pattern')
            singular = np.linalg.svd(matrix[:2, :2], compute_uv=False)
            if not np.allclose(singular, singular[0], rtol=0.002) or float(attrs.get('stroke-dashoffset', '0')):
                raise UnsupportedSvg('Nonuniform dashed transform or dash offset needs review')
            if len(values) % 2:
                values *= 2
            pattern = [float(v * singular.mean()) * (1 if i % 2 == 0 else -1) for i, v in enumerate(values)]
            name = 'SVG_' + hashlib.sha256(repr(pattern).encode()).hexdigest()[:12]
            linetypes[name] = {'name': name, 'pattern': pattern, 'patternUnit': 'drawingUnit'}
            style.update(lineTypeMode='Explicit', lineTypeName=name)

        if tag in ('circle', 'ellipse'):
            center = [float(element.get('cx', '0')), float(element.get('cy', '0'))]
            rx = float(element.get('r', element.get('rx', '0')))
            ry = float(element.get('r', element.get('ry', '0')))
            if min(rx, ry) < 0:
                raise UnsupportedSvg('Negative ellipse/circle radius')
            if min(rx, ry) == 0:
                report['nonRendering'].append({'element': element.get('data-entity-id'), 'reason': 'zero radius per SVG specification'})
                continue
            geometry = circle_geometry(matrix, center, rx, ry)
            if fill:
                radius = max(rx, ry) * np.linalg.norm(matrix[:2, :2], 2)
                step = 2 * math.acos(max(-1, 1 - tolerance / max(radius, tolerance)))
                count = max(12, math.ceil(2 * math.pi / max(step, 1e-8)))
                if count > 100000:
                    raise UnsupportedSvg('Filled circle exceeds subdivision limit')
                points = [point(matrix, (center[0] + rx * math.cos(t), center[1] + ry * math.sin(t)))
                          for t in np.linspace(0, 2 * math.pi, count, endpoint=False)]
                poly(points, True, True)
                report['approximations'].append({'element': element.get('data-entity-id'), 'kind': 'filled-round-boundary', 'tolerance': tolerance})
            if stroke:
                if geometry['kind'] == 'circle':
                    emit({'elementType': 'Circle', 'coordinate': xy(geometry['center']), 'radius': geometry['radius']}, style)
                else:
                    major = geometry['major_axis']; radius = math.hypot(*major)
                    emit({'elementType': 'Ellipse', 'coordinate': xy(geometry['center']), 'radiusX': radius,
                          'radiusY': radius * geometry['ratio'], 'rotationDegrees': math.degrees(math.atan2(major[1], major[0]))}, style)
            continue

        if tag == 'path':
            source_path = element.get('d', '')
            try:
                path = parse_path(source_path)
            except (ValueError, AssertionError) as exc:
                # svgpathtools rejects even an isolated coincident-endpoint arc.
                # SVG defines it as no arc, NOT a full ellipse. Do not invent one.
                isolated = re.fullmatch(r'\s*M\s*(' + NUMBER + r')[,\s]+(' + NUMBER + r')\s+A\s*([^A-Za-z]+)\s*', source_path)
                values = numbers(isolated[3]) if isolated else []
                if isolated and len(values) == 7 and values[-2:] == [float(isolated[1]), float(isolated[2])]:
                    report['nonRendering'].append({'element': element.get('data-entity-id'), 'reason': 'isolated coincident-endpoint arc per SVG specification; review source library if a full ellipse was intended'})
                    continue
                raise UnsupportedSvg('Unsupported or invalid SVG path: ' + source_path[:120]) from exc
            contours = path.continuous_subpaths() if len(path) else []
        else:
            if tag == 'line':
                points = [(float(element.get('x1', '0')), float(element.get('y1', '0'))),
                          (float(element.get('x2', '0')), float(element.get('y2', '0')))]
            elif tag == 'rect':
                if float(element.get('rx', '0')) or float(element.get('ry', '0')):
                    raise UnsupportedSvg('Rounded rect requires a reviewed extension')
                x, y, w, h = [float(element.get(k, '0')) for k in ('x', 'y', 'width', 'height')]
                if min(w, h) <= 0:
                    raise UnsupportedSvg('Nonpositive rectangle size')
                points = [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]
            else:
                values = numbers(element.get('points'))
                if len(values) % 2:
                    raise UnsupportedSvg('Odd SVG coordinate list')
                points = list(zip(values[::2], values[1::2]))
            points = [point(matrix, p) for p in points]
            if fill and len(points) >= 3:
                polygon = Polygon(points)
                if not polygon.is_valid or polygon.area <= 0:
                    raise UnsupportedSvg('Invalid or self-intersecting filled polygon')
                poly(points, True, True)
            if stroke:
                if style and len(points) > 2:
                    dashed_poly(points, tag in ('polygon', 'rect'), pattern)
                else:
                    poly(points, tag in ('polygon', 'rect'), style=style)
            continue

        filled = []
        for contour in contours:
            if style and len(contour) > 1:
                raise UnsupportedSvg('Continuous dash phase across path segments needs a reviewed extension')
            if fill:
                points = []
                for segment in contour:
                    segment_points = _flatten(segment, matrix, tolerance)
                    points.extend(segment_points if not points else segment_points[1:])
                polygon = Polygon(points)
                if not polygon.is_valid or polygon.area <= 0 or any(polygon.intersection(p).area > 1e-12 for p in filled):
                    raise UnsupportedSvg('Filled compound/overlapping path requires a reviewed extension')
                filled.append(polygon)
                poly(points, True, True)
                if any(not isinstance(s, Line) for s in contour):
                    report['approximations'].append({'element': element.get('data-entity-id'), 'kind': 'filled-path', 'tolerance': tolerance})
            if not stroke:
                continue
            for segment in contour:
                if isinstance(segment, Line):
                    if abs(segment.end - segment.start) > 1e-14:
                        a, b = _flatten(segment, matrix, tolerance)
                        emit({'elementType': 'Line', 'startPoint': xy(a), 'endPoint': xy(b)}, style)
                elif isinstance(segment, Arc):
                    rx, ry = segment.radius.real, segment.radius.imag
                    item = {'coordinate': xy((segment.center.real, segment.center.imag)),
                            'startAngle': float(segment.theta), 'endAngle': float(segment.theta + segment.delta),
                            'sweepDegrees': float(segment.delta), 'transform': matrix_values(matrix)}
                    if abs(rx - ry) < 1e-10:
                        # SVG theta is relative to the ellipse's rotated axes.
                        item.update(elementType='Arc', radius=float(rx),
                                    startAngle=item['startAngle'] + segment.rotation,
                                    endAngle=item['endAngle'] + segment.rotation)
                    else:
                        item.update(elementType='Ellipse', radiusX=float(rx), radiusY=float(ry), rotationDegrees=float(segment.rotation))
                    emit(item, style)
                else:
                    poly(_flatten(segment, matrix, tolerance), False, style=style)
                    report['approximations'].append({'element': element.get('data-entity-id'), 'kind': 'bezier', 'tolerance': tolerance})
    if not graphics:
        raise UnsupportedSvg('Selected SVG has no visible supported geometry')
    return {'graphicElements': graphics, 'lineTypes': list(linetypes.values()), 'report': report}
