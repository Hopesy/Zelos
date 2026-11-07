"""Resolve adjacent-row observations only with a unique continuous source stroke."""
from copy import deepcopy
from hashlib import sha256
from math import dist
from pathlib import Path

from PIL import Image

from connection_stitching import _field, _metadata, _sources
from terminal_common import absolute_path, load_json, unique_strings

POLICY = 'adjacent-core-source-ink-v1'


def _stroke(points, image):
    """Measure a straight branch's interior, away from terminal and bundle lines."""
    if len(points) != 2:
        return None
    width, height = image.size
    a, b = [[p[0] * width, p[1] * height] for p in points]
    length = dist(a, b)
    if length < 24 or min(abs(a[0]-b[0]), abs(a[1]-b[1])) > 2:
        return None
    count = max(2, round(length * .7))
    # Keep only the central 70%; end symbols and the table border are independent ink.
    start = [a[i]*.85+b[i]*.15 for i in (0, 1)]
    end = [a[i]*.15+b[i]*.85 for i in (0, 1)]
    pixels = image.load()
    hits = []
    for index in range(count):
        x, y = [end[i] if index == count-1 else start[i]+(end[i]-start[i])*index/(count-1) for i in (0, 1)]
        x, y = round(x), round(y)
        if x < 2 or y < 2 or x >= width-2 or y >= height-2:
            return None
        hits.append(any(pixels[xx, yy] < 160 for yy in range(y-2, y+3) for xx in range(x-2, x+3)))
    return {'coverage': sum(hits)/len(hits), 'samples': len(hits),
            'pixel_endpoints': [a,b], 'image_size': [width,height]}


def reconcile_adjacent_attachments(network, terminal_strips, task_root, evidence):
    result = deepcopy(network)
    audit = {'policy': POLICY, 'changes': []}
    root = absolute_path(task_root)
    manifest_path = root/'manifest.json'
    if not manifest_path.is_file():
        return result, [], audit
    manifest = load_json(manifest_path)
    pages = {p['page']: p for p in manifest.get('pages', [])}
    rows = {(s['strip_id'],r['row_id']): i for s in terminal_strips for i,r in enumerate(s['rows'])}
    proofs = {e['evidence_id']:e for e in evidence}
    nodes = {n['node_id']:n for n in result['nodes']}
    cores = {c['conductor_id']:c for c in result['conductors']}
    degree, core_degree = {}, {}
    for edge in result['edges']:
        for key in ('from_node_id','to_node_id'):
            degree[edge[key]] = degree.get(edge[key],0)+1
        core = edge.get('conductor_id')
        core_degree[core] = core_degree.get(core,0)+1
    groups = {}
    for edge in result['edges']:
        core = cores.get(edge.get('conductor_id'))
        if edge['edge_type'] != 'core_branch' or not core or core_degree[core['conductor_id']] != 1:
            continue
        ends = [nodes[edge[k]] for k in ('from_node_id','to_node_id')]
        terminal = next((n for n in ends if n['node_type']=='terminal_port'),None)
        tap = next((n for n in ends if n['node_type']=='cable_tap'),None)
        if not terminal or not tap or any(degree[n['node_id']]!=1 for n in ends):
            continue
        ref = terminal['terminal_ref']
        label = core['label']
        if not label.get('value') or label.get('needs_review') or label.get('candidates'):
            continue
        key = (edge['page'],edge['cable_id'],label['value'],ref['strip_id'],ref['side'])
        groups.setdefault(key,[]).append((edge,terminal,tap,core))

    loaded = {}; added = []; removed = {k:set() for k in ['edge_id','node_id','conductor_id']}
    for key, members in groups.items():
        if len(members) != 2:
            continue
        a,b = members
        sources = [_sources(m[3],proofs) for m in members]
        if not all(sources) or not sources[0].isdisjoint(sources[1]):
            continue
        refs = [m[1]['terminal_ref'] for m in members]
        indexes = [rows.get((r['strip_id'],r['row_id'])) for r in refs]
        if any(i is None for i in indexes) or abs(indexes[0]-indexes[1]) != 1:
            continue
        # Competing horizontal/vertical attachments must span the same route-to-port interval.
        axis = 0 if abs(a[0]['polyline_norm'][0][0]-a[0]['polyline_norm'][-1][0]) > .001 else 1
        if any(abs(a[i]['point_norm'][axis]-b[i]['point_norm'][axis]) > .001 for i in (1,2)):
            continue
        page = pages.get(key[0], {})
        image_path = (root/page.get('page_image','')).resolve()
        if not image_path.is_relative_to(root) or not image_path.is_file():
            continue
        if key[0] not in loaded:
            with Image.open(image_path) as image:
                pixels = image.convert('L')
            if pixels.size != (page.get('width_px'),page.get('height_px')):
                continue
            loaded[key[0]] = (pixels,sha256(image_path.read_bytes()).hexdigest())
        pixels, image_sha = loaded[key[0]]
        measurements = [_stroke(m[0]['polyline_norm'],pixels) for m in members]
        if any(m is None for m in measurements):
            continue
        supported = [i for i,m in enumerate(measurements) if m['coverage'] >= .97]
        absent = [i for i,m in enumerate(measurements) if m['coverage'] <= .05]
        if len(supported)!=1 or len(absent)!=1:
            continue
        winner,loser = members[supported[0]],members[absent[0]]
        identifier = f"attachment-ink:{len(added)+1}"
        points = [p for m in members for p in m[0]['polyline_norm']]
        box = [min(p[0] for p in points),min(p[1] for p in points),max(p[0] for p in points),max(p[1] for p in points)]
        proof = {'evidence_id':identifier,'page':key[0],'region_id':key[3],'tile_id':None,
                 'kind':'linework','coordinate_space':'page_normalized','bbox_norm':box,
                 'polyline_norm':deepcopy(winner[0]['polyline_norm']),'raw_text':None,'confidence':.95,
                 'source':'geometry','source_response':'raw/connection-attachment-audit.json'}
        audit['changes'].append({'accepted_edge_id':winner[0]['edge_id'],
            'source_sha256':manifest['source']['sha256'],'image':page['page_image'],'image_sha256':image_sha,
            'observations':[{'entities':deepcopy(m),'measurement':measurements[i]} for i,m in enumerate(members)]})
        for index in (0,1,2,3):
            kept = deepcopy(winner[index])
            _metadata(winner[index],[kept,loser[index]])
            winner[index]['evidence_ids'] = unique_strings(winner[index]['evidence_ids']+[identifier])
        winner[3]['label'] = _field([winner[3]['label'],loser[3]['label']])
        removed['edge_id'].add(loser[0]['edge_id'])
        removed['node_id'].update(m['node_id'] for m in loser[1:3])
        removed['conductor_id'].add(loser[3]['conductor_id'])
        added.append(proof)
    for name,key in [('edges','edge_id'),('nodes','node_id'),('conductors','conductor_id')]:
        result[name] = [m for m in result[name] if m[key] not in removed[key]]
    for cable in result['cables']:
        cable['conductor_ids'] = [c for c in cable['conductor_ids'] if c not in removed['conductor_id']]
    return result, added, audit
