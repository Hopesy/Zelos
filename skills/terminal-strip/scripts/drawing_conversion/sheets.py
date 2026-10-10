"""Separate disjoint drawing frames without dropping unframed model content."""
from collections import defaultdict

from .renderer import entity_bounds, scene_bounds


def contains(outer, inner, tolerance=0):
    return outer[0]-tolerance <= inner[0] and outer[1]-tolerance <= inner[1] and outer[2]+tolerance >= inner[2] and outer[3]+tolerance >= inner[3]


def split_sheets(entities, font):
    total = scene_bounds(entities, font)
    span = max(total[2]-total[0], total[3]-total[1]); tolerance = max(span*1e-5, 1e-5)
    boxes = [entity_bounds(e, font) for e in entities]
    # Both closed polylines and independent frame edges are common in CAD.
    horizontal = defaultdict(list); vertical = []
    for entity in entities:
        if entity['kind'] != 'path': continue
        points = entity['points'] + (entity['points'][:1] if entity['closed'] else [])
        for a, b in zip(points, points[1:]):
            if abs(a[1]-b[1]) <= tolerance and abs(a[0]-b[0]) >= span*.12:
                x0, x1 = sorted([a[0], b[0]])
                horizontal[(round(x0/tolerance), round(x1/tolerance))].append((x0, x1, (a[1]+b[1])/2))
            elif abs(a[0]-b[0]) <= tolerance:
                vertical.append(((a[0]+b[0])/2, min(a[1],b[1]), max(a[1],b[1])))
    frames = []
    for edges in horizontal.values():
        edges.sort(key=lambda e:e[2])
        for i, bottom in enumerate(edges):
            for top in edges[i+1:]:
                x0, x1, y0 = bottom; y1 = top[2]
                ratio = (x1-x0)/(y1-y0) if y1 > y0 else 0
                if not .4 <= ratio <= 2.6 or y1-y0 < span*.12: continue
                if all(any(abs(v[0]-x) <= tolerance and v[1] <= y0+tolerance and v[2] >= y1-tolerance for v in vertical) for x in [x0,x1]):
                    frames.append([x0,y0,x1,y1])
    frames.sort(key=lambda b: -(b[2]-b[0])*(b[3]-b[1]))
    outer = []
    for box in frames:
        if not any(contains(old,box,tolerance) for old in outer): outer.append(box)
    # Overlapping/nonstandard frames remain as an intact overview for review.
    if any(min(a[2],b[2])-max(a[0],b[0]) > tolerance and min(a[3],b[3])-max(a[1],b[1]) > tolerance
           for i,a in enumerate(outer) for b in outer[i+1:]):
        return [{'box': total, 'entities': entities, 'frame': False, 'issues': ['overlapping-frames']}]
    if not outer:
        return [{'box': total, 'entities': entities, 'frame': False, 'issues': ['frame-not-found']}]
    result = []; assigned = set()
    for box in sorted(outer, key=lambda b:(-b[3],b[0])):
        indexes = [i for i,b in enumerate(boxes) if contains(box,b,tolerance)]
        if not indexes: continue
        assigned.update(indexes)
        result.append({'box':box, 'entities':[entities[i] for i in indexes], 'frame':True, 'issues':[]})
    remainder = [e for i,e in enumerate(entities) if i not in assigned]
    if remainder:
        if len(result) == 1:
            return [{'box': total, 'entities': entities, 'frame': True, 'issues': ['content-outside-frame']}]
        # Never clip/dismiss outlying text or crossed frame geometry silently.
        result.append({'box': scene_bounds(remainder,font), 'entities':remainder,
                       'frame':False, 'issues':['content-outside-frames']})
    return result
