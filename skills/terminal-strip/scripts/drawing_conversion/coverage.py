"""Coverage derived from a freshly parsed scene, including empty paper cameras.

Empty is proved only for complete, rectangular, untwisted top views whose model
entity bounds are all outside the camera. Any overlap or unsupported camera
requires rendering/review. Paper viewport #1 describes the sheet itself.
"""
import math

from .renderer import entity_bounds
from .sheets import split_sheets
from .quality import assess


def intersects(entity, box, font):
    """Conservative visible intersection; a closed *outline* has no interior fill."""
    bounds = entity_bounds(entity, font)
    if bounds[0] > box[2] or bounds[2] < box[0] or bounds[1] > box[3] or bounds[3] < box[1]:
        return False
    if entity['kind'] != 'path' or entity.get('filled'):
        return True
    points = entity['points'] + (entity['points'][:1] if entity.get('closed') else [])
    for a, b in zip(points, points[1:]):
        low, high = 0., 1.
        for origin, delta, minimum, maximum in ((a[0], b[0]-a[0], box[0], box[2]), (a[1], b[1]-a[1], box[1], box[3])):
            if abs(delta) < 1e-12:
                if origin < minimum or origin > maximum:
                    high = -1
                    break
            else:
                first, last = sorted(((minimum-origin)/delta, (maximum-origin)/delta))
                low, high = max(low, first), min(high, last)
        if low <= high:
            return True
    return False


def layout_coverage(scene, font):
    layouts = []
    for layout in scene['layouts']:
        sheets = split_sheets(layout['entities'], font) if layout['entities'] else []
        pages = [{'box': sheet['box'], 'quality': assess(layout, sheet, font, (1, 0, 0, -1, 0, 0), (1, 1))}
                 for sheet in sheets]
        layouts.append({'name': layout['name'], 'paperSpace': layout['paperSpace'],
                        'entityCount': len(layout['entities']), 'viewportCount': layout['viewportCount'],
                        'pages': pages, 'issues': layout.get('issues', {}), 'viewports': []})
    models = [layout for layout in scene['layouts'] if not layout['paperSpace']]
    # Unknown/unsupported model geometry could be inside an apparently empty view.
    complete_model = bool(models) and all(
        (not source.get('issues') and not source.get('issueDetails')) or
        (set(source.get('issues', {})) == {'dynamic-block'} and result['pages'] and
         all(item['severity'] != 'blocking' for page in result['pages'] for item in page['quality']['issues']))
        for source, result in zip(scene['layouts'], layouts) if not source['paperSpace'])
    model_entities = [entity for layout in models for entity in layout['entities']]
    for source, result in zip(scene['layouts'], layouts):
        cameras = source.get('viewports', [])
        for camera in cameras:
            proof = {'handle': camera['handle'], 'status': 'unresolved'}
            flags = camera['status']
            if camera['representsPaper']:
                proof['status'] = 'paper-boundary'
            elif camera['activeStatus'] == 0 or flags & 131072:
                proof['status'] = 'off'
            elif (complete_model and not camera['hasBoundary'] and not flags & (1 | 2 | 4 | 16 | 65536)
                  and camera['viewDirection'][:2] == [0, 0] and camera['viewDirection'][2] > 0
                  and camera['twistAngle'] == 0 and camera['width'] > 0 and camera['height'] > 0 and camera['viewHeight'] > 0):
                cx, cy = camera['viewCenter']; tx, ty, _ = camera['viewTarget']
                h = camera['viewHeight']; w = h * camera['width'] / camera['height']
                box = [cx+tx-w/2, cy+ty-h/2, cx+tx+w/2, cy+ty+h/2]
                if all(math.isfinite(v) for v in box):
                    # Keep a conservative border tolerance; touching also counts.
                    epsilon = max(w, h) * .001
                    expanded = [box[0]-epsilon, box[1]-epsilon, box[2]+epsilon, box[3]+epsilon]
                    matches = [entity['handle'] for entity in model_entities if entity.get('layer') not in camera['frozenLayers'] and intersects(entity, expanded, font)]
                    proof.update(status='content' if matches else 'empty', modelBounds=box, intersectingEntities=len(matches), intersectingHandles=matches[:20])
            result['viewports'].append(proof)
        result['emptyVerified'] = (not source['entities'] and not source.get('issues') and not source.get('issueDetails')
            and len(cameras) == source['viewportCount'] and all(v['status'] in ('paper-boundary', 'off', 'empty') for v in result['viewports']))
    return layouts
