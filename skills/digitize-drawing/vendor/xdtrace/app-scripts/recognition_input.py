"""Image-only, full-resolution review tiles and independent connection candidates.

Candidates locate pixels requiring review; they never infer electrical connectivity
or claim a library identity. They are generated before any CAD recognition model.
"""
from pathlib import Path
import hashlib
import json
import math

TILE_SIZE = 1500
OVERLAP = 96


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def tile_regions(width, height, size=TILE_SIZE, overlap=OVERLAP):
    if width <= 0 or height <= 0 or size <= overlap or overlap < 0:
        raise ValueError('Invalid full-resolution tile dimensions')
    def starts(length):
        positions = list(range(0, max(1, length - size + 1), size - overlap))
        if positions[-1] + size < length:
            positions.append(max(0, length - size))
        return positions
    for row, y in enumerate(starts(height)):
        for col, x in enumerate(starts(width)):
            yield {'id': f'{row}-{col}', 'sourceBounds': [x, y, min(x + size, width), min(y + size, height)], 'sourceScale': 1}


def pixel_candidates(gray):
    import cv2
    import numpy as np
    mask = (gray < 220).astype('uint8') * 255
    horizontal = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((1, 24), dtype='uint8'))
    vertical = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((24, 1), dtype='uint8'))
    # Include a short slant/gap between long orthogonal arms; no auto-join follows.
    near_h = cv2.dilate(horizontal, np.ones((17, 17), dtype='uint8'))
    near_v = cv2.dilate(vertical, np.ones((17, 17), dtype='uint8'))
    count, _, stats, centers = cv2.connectedComponentsWithStats(cv2.bitwise_and(near_h, near_v), 8)
    candidates = []
    for index in range(1, count):
        if stats[index, cv2.CC_STAT_AREA] >= 3:
            candidates.append((float(centers[index][0]), float(centers[index][1]), 'OrthogonalArms'))
    # Small loops touching long linework include CO/terminal/crossing candidates.
    contours, hierarchy = cv2.findContours(mask, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
    if hierarchy is not None:
        for index, contour in enumerate(contours):
            if hierarchy[0][index][3] < 0:
                continue
            x, y, w, h = cv2.boundingRect(contour)
            # A wire through a ring divides its hole into two semicircles.
            if not (3 <= min(w, h) and max(w, h) <= 80 and 0.3 <= w / h <= 3.3):
                continue
            perimeter = cv2.arcLength(contour, True)
            if not perimeter or 4 * math.pi * cv2.contourArea(contour) / perimeter ** 2 < 0.3:
                continue
            region = (slice(max(0, y - 8), min(mask.shape[0], y + h + 8)), slice(max(0, x - 8), min(mask.shape[1], x + w + 8)))
            if np.any(horizontal[region]) or np.any(vertical[region]):
                candidates.append((x + w / 2, y + h / 2, 'LoopOnLine'))
    return candidates


def scan_image(image, output):
    import numpy as np
    from PIL import Image
    Image.MAX_IMAGE_PIXELS = 150_000_000
    image, output = Path(image), Path(output)
    output.mkdir(parents=True, exist_ok=True)
    with Image.open(image) as original:
        width, height = original.size
        if width * height > 150_000_000:
            raise ValueError('Image exceeds processing capacity; do not downsample to bypass it')
        tiles = list(tile_regions(width, height))
        candidates, bins = [], {}
        for tile in tiles:
            x0, y0, x1, y1 = tile['sourceBounds']
            crop = original.crop((x0, y0, x1, y1)).convert('L')
            file = output / ('source-' + tile['id'] + '.png')
            crop.save(file)
            tile.update(file=file.name, sha256=sha(file))
            for x, y, feature in pixel_candidates(np.asarray(crop)):
                # Ignore cropped features at interior tile boundaries; the overlap covers them.
                if (x0 and x < 24) or (y0 and y < 24) or (x1 < width and x > x1 - x0 - 24) or (y1 < height and y > y1 - y0 - 24):
                    continue
                x, y = x + x0 + 0.5, y + y0 + 0.5
                key = (int(x // 12), int(y // 12))
                nearby = [c for dx in (-1, 0, 1) for dy in (-1, 0, 1) for c in bins.get((key[0] + dx, key[1] + dy), [])]
                existing = next((c for c in nearby if math.hypot(c['pixelPosition'][0] - x, c['pixelPosition'][1] - y) <= 12), None)
                if existing:
                    existing['features'] = sorted(set(existing['features'] + [feature]))
                    continue
                candidate = {'candidateId': f'image-{len(candidates) + 1:05d}', 'kind': 'ImageCandidate', 'pixelPosition': [round(x, 2), round(y, 2)],
                             'sourceRegion': [max(0, int(x) - 64), max(0, int(y) - 64), min(width, int(x) + 65), min(height, int(y) + 65)],
                             'features': [feature], 'tileId': tile['id']}
                candidates.append(candidate)
                bins.setdefault(key, []).append(candidate)
    result = {'format': 'XDTrace.ImageScan/1', 'sourceSha256': sha(image), 'width': width, 'height': height,
              'tileSize': TILE_SIZE, 'overlap': OVERLAP, 'tiles': tiles, 'candidates': candidates,
              'scope': 'Image-only review candidates, not symbol classification or a complete-recall guarantee'}
    (output / 'scan.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    return result


def verify_source_review(cad_input, job, semantics, connection_review):
    from mcdesign_validate import affine
    root, job = Path(cad_input), Path(job)
    receipt = json.loads((root / 'conversion.json').read_text(encoding='utf-8'))
    scan_file = root / 'review/scan.json'
    if receipt.get('imageScanSha256') != sha(scan_file):
        raise ValueError('Image source-review scan hash mismatch')
    scan = json.loads(scan_file.read_text(encoding='utf-8'))
    if scan.get('sourceSha256') != receipt['pngSha256'] or scan['sourceSha256'] != semantics['source']['fileHash']:
        raise ValueError('Image source-review refers to another source image')
    report_file = job / 'plans/source-image-review.json'
    if not report_file.is_file():
        raise ValueError('Missing image source-review: inspect all full-resolution tiles and image-only connection candidates')
    report = json.loads(report_file.read_text(encoding='utf-8'))
    if report.get('format') != 'XDTrace.SourceImageReview/1' or report.get('sourceSha256') != scan['sourceSha256'] or report.get('scanSha256') != sha(scan_file):
        raise ValueError('Image source-review is stale or has an invalid format')
    expected = {tile['id'] for tile in scan['tiles']}
    checked = report.get('checkedTileIds', [])
    if len(checked) != len(expected) or set(checked) != expected:
        raise ValueError('Image source-review does not cover every full-resolution tile')
    rows = {row['candidateId']: row for row in (connection_review or {}).get('candidates', [])}
    matrix = semantics['source'].get('sourceToPageMatrix')
    if not matrix:
        raise ValueError('Image source-review requires an explicit source-to-page transform')
    tolerance = 2 * max(math.hypot(matrix[0], matrix[1]), math.hypot(matrix[2], matrix[3]))
    for candidate in scan['candidates']:
        cid = candidate['candidateId']
        row = rows.get(cid)
        if row is None:
            raise ValueError('Image source-review missed independent connection candidate ' + cid)
        point = affine(matrix, candidate['pixelPosition'])
        actual = row.get('position', {})
        if math.hypot(actual.get('x', math.inf) - point[0], actual.get('y', math.inf) - point[1]) > tolerance:
            raise ValueError('Image source-review candidate moved away from source pixels: ' + cid)
        if row.get('evidence', {}).get('sourceRegion') != candidate['sourceRegion']:
            raise ValueError('Image source-review must retain the original candidate sourceRegion: ' + cid)
        if row.get('decision') not in ('Materialized', 'WireBend', 'NonSymbol') or not row.get('evidence', {}).get('note'):
            raise ValueError('Image source-review has an unresolved candidate: ' + cid)
    return {'status': 'passed', 'sourceSha256': scan['sourceSha256'], 'scanSha256': sha(scan_file),
            'checkedTileCount': len(expected), 'independentCandidateCount': len(scan['candidates'])}
