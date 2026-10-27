"""Check version-bound XDTrace deliveries and optional host image-view receipts."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'vendor/xdtrace/scripts'))

CONTRACT = 'zelos.digitized-drawing.v1'


def sha(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def inside(root, name):
    if not isinstance(name, str) or '\\' in name or ':' in name or any(p in ('', '.', '..') for p in name.split('/')):
        raise ValueError('Invalid delivery path: ' + str(name))
    root = root.resolve()
    path = root / name
    if path.is_absolute() and (not path.resolve().is_relative_to(root) or path.is_symlink()):
        raise ValueError('Delivery path escapes root: ' + name)
    return path.resolve()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def source_tiles(width, height):
    def starts(length):
        values = list(range(0, max(1, length - 1500 + 1), 1404))
        if values[-1] + 1500 < length:
            values.append(max(0, length - 1500))
        return values
    return {f'{row}-{col}': [x, y, min(x + 1500, width), min(y + 1500, height)]
            for row, y in enumerate(starts(height)) for col, x in enumerate(starts(width))}


def verify_cad_data(exchange, dxf):
    import ezdxf
    from mcdesign_exchange import validate_or_raise
    from mcdesign_geometry import build_document, compare_documents
    from mcdesign_topology import analyze
    validate_or_raise(exchange)
    expected, mapping = build_document(exchange)
    actual = ezdxf.readfile(dxf)
    audit = actual.audit()
    require(not audit.has_errors and not audit.has_fixes, 'DXF needs audit repairs')
    require(compare_documents(expected, actual)['passed'], 'Delivered DXF differs from the MCDESIGN replay')
    require(all(check['passed'] for check in analyze(exchange, actual, mapping)['wireGeometryChecks']), 'Delivered wire geometry differs from the exchange data')


def acceptance_scope(acceptance, regions, dxf_hash):
    stages = {'recognize', 'geometry', 'topology', 'cad_candidate', 'plot_compare'}
    ids = {r['id'] for r in regions}
    require(acceptance.get('status') in ('passed', 'needs_revision'), 'Invalid acceptance status')
    require(isinstance(acceptance.get('summary'), str) and 10 <= len(acceptance['summary']) <= 3000, 'Acceptance summary length is invalid')
    require(acceptance.get('dxfSha256') == dxf_hash, 'Agent visual acceptance is stale')
    checked = acceptance.get('checkedRegions')
    require(isinstance(checked, list) and 1 <= len(checked) <= 2000 and all(isinstance(x, str) for x in checked) and len(checked) == len(ids) and set(checked) == ids, 'Visual acceptance missed or duplicated regions')
    scopes = acceptance.get('regionScopes', [{'id': key, 'kind': 'functional'} for key in checked])
    require(isinstance(scopes, list) and len(scopes) == len(ids) and {s['id'] for s in scopes} == ids, 'Region scopes must cover every region exactly once')
    for scope in scopes:
        require(scope.get('kind') in ('functional', 'decoration'), 'Invalid review scope')
        if scope['kind'] == 'decoration':
            require(isinstance(scope.get('reason'), str) and 5 <= len(scope['reason']) <= 1000, 'Exempt decoration needs a scope confirmation reason')
    functional = {s['id'] for s in scopes if s['kind'] == 'functional'}
    issues = acceptance.get('issues')
    require(isinstance(issues, list) and len(issues) <= 50, 'Invalid acceptance issues')
    for issue in issues:
        require(issue.get('stageKey') in stages and issue.get('severity') in ('major', 'minor'), 'Invalid issue stage or severity')
        require(isinstance(issue.get('detail'), str) and 5 <= len(issue['detail']) <= 2000, 'Issue detail length is invalid')
        evidence = issue.get('evidence')
        require(isinstance(evidence, list) and 1 <= len(evidence) <= 10 and all(isinstance(x, str) and x in functional for x in evidence), 'Issue evidence must identify functional regions')
    if 'restartStage' in acceptance:
        require(acceptance['restartStage'] in stages, 'Invalid restart stage')
    if acceptance['status'] == 'passed':
        require('restartStage' not in acceptance and not any(i['severity'] == 'major' for i in issues), 'Passed acceptance contains a restart stage or major issue')
    else:
        require(acceptance.get('restartStage') in stages and bool(issues), 'Revision requires a stage and issues')
    require(acceptance['status'] == 'passed', 'Agent visual acceptance requires revision')
    return functional


def host_receipt(root, request, action, key, digest, source_hash):
    if 'hostReceipts' not in request:
        require('visualImageHashes' not in request, 'Host verification requires immutable pipeline receipts')
        return
    receipts = [r for r in request['hostReceipts'] if r['action'] == action and r['sourceSha256'] == source_hash and r['files'].get(key) == digest]
    require(bool(receipts), 'Missing host ' + action + ' receipt for current output: ' + key)
    # Every fixed output (including native print, diagnostics and image crops)
    # stays bound to the version captured outside the task by the host.
    for receipt in receipts:
        try:
            for name, expected in receipt['files'].items():
                require(sha(inside(root, name)) == expected, 'Host receipt output changed: ' + name)
            if action == 'pipeline' or Path(request['sourcePath']).suffix.lower() in ('.dxf', '.dwg'):
                require(bool(receipt['jobs']), 'Host receipt is missing independent Recad jobs')
            return
        except (ValueError, OSError):
            if receipt is receipts[-1]:
                raise


def verify(request):
    root = Path(request['root']).resolve()
    errors, warnings, files = [], [], []
    result_hash = '0' * 64
    scope = {'kind': 'image', 'pageCount': 1, 'contract': CONTRACT}
    try:
        directory = inside(root, request['directory'])
        source = inside(root, request['sourcePath'])
        source_hash = sha(source)
        require(source_hash == request['sha256'] and source.stat().st_size == request['bytes'], 'Original source identity mismatch')
        index = inside(directory, 'digitization-result.json')
        result_hash = sha(index)
        result = read(index)
        require(result.get('format') == CONTRACT and result.get('sourceSha256') == source_hash and result.get('sourceBytes') == request['bytes'], 'Digitization index source mismatch')
        suffix = source.suffix.lower()
        kind = 'pdf' if suffix == '.pdf' else 'cad' if suffix in ('.dxf', '.dwg') else 'image'
        count = 1
        if kind == 'pdf':
            import pymupdf
            with pymupdf.open(source) as pdf:
                count = pdf.page_count
        elif kind == 'image':
            from PIL import Image
            with Image.open(source) as image:
                require(getattr(image, 'n_frames', 1) == 1, 'Multi-frame source needs explicit coverage')
        scope.update(kind=kind, pageCount=count)
        if kind == 'cad':
            scope['cadLayout'] = 'Model'
            warnings.append('CAD coverage is the converted Model view; other layouts require separate coverage review.')
        require(result.get('kind') == kind and result.get('pageCount') == count, 'Original page count mismatch')
        units = result['units']
        require(len(units) == count and [u['page'] for u in units] == list(range(1, count + 1)), 'Missing, duplicate or reordered original pages')
        require(len({u['output'] for u in units}) == count, 'Pages reuse the same output directory')
        viewed = set(request.get('visualImageHashes', [])) if 'visualImageHashes' in request else None
        for unit in units:
            image = inside(directory, unit['input'])
            image_hash = sha(image)
            require(image_hash == unit['sha256'], 'Recognition image hash mismatch')
            conversion_path = inside(directory, unit['conversion'])
            conversion = read(conversion_path)
            host_receipt(root, request, 'prepare', conversion_path.relative_to(root).as_posix(), sha(conversion_path), source_hash)
            require(conversion.get('sourceSha256') == source_hash and conversion.get('pngSha256') == image_hash, 'Conversion refers to a different source')
            if kind == 'pdf':
                receipt = read(conversion_path.parent / 'pdf-input.json')
                require(receipt['pdfSha256'] == source_hash and receipt['pngSha256'] == image_hash and receipt['page'] == unit['page'] and receipt['pages'] == count, 'PDF page receipt mismatch')
                # Re-render the actual page: two receipts cannot substitute for distinct pages.
                import pymupdf
                from PIL import Image
                with pymupdf.open(source) as pdf, Image.open(image) as actual:
                    page = pdf[unit['page'] - 1]
                    require(math.ceil(page.rect.width * 300 / 72) * math.ceil(page.rect.height * 300 / 72) <= 150_000_000, 'Original PDF page exceeds the conversion pixel limit')
                    expected = page.get_pixmap(dpi=300, colorspace=pymupdf.csGRAY, alpha=False)
                    require(actual.size == (expected.width, expected.height) and actual.convert('L').tobytes() == expected.samples, 'Recognition pixels differ from the original PDF page')
            elif kind == 'image':
                from PIL import Image
                with Image.open(source) as original, Image.open(image) as actual:
                    rgba = original.convert('RGBA'); white = Image.new('RGBA', rgba.size, 'white'); white.alpha_composite(rgba)
                    require(actual.size == original.size and actual.convert('RGB').tobytes() == white.convert('RGB').tobytes(), 'Recognition pixels differ from the original image')
            else:
                require(conversion.get('status') == 'converted' and conversion.get('layout') == 'Model', 'CAD conversion is incomplete')
            folder = inside(directory, unit['output'])
            verification = read(folder / 'verification.json')
            host_receipt(root, request, 'pipeline', (folder / 'verification.json').relative_to(root).as_posix(), sha(folder / 'verification.json'), image_hash)
            require(all(verification.get(key) is True for key in ('cadVerified', 'handoffVerified', 'visualEvidenceReady', 'fontVerified')), 'CAD/data/font/visual preparation checks are incomplete')
            dxf_hash, json_hash = sha(folder / 'rebuilt.dxf'), sha(folder / 'drawing.mcdesign.json')
            require(verification.get('dxfSha256') == dxf_hash and verification.get('handoffSha256') == json_hash, 'Pipeline output changed after verification')
            handoff = read(folder / 'handoff-check.json')
            require(handoff.get('status') == 'passed' and handoff.get('sha256') == json_hash and handoff.get('sourceDxfSha256') == dxf_hash, 'Handoff version mismatch')
            require(all(handoff.get(key) is True for key in ('dataReplayPassed', 'geometryPassed', 'topologyReproduced', 'connectionSymbolsReviewed')), 'Handoff replay checks are incomplete')
            exchange = read(folder / 'drawing.mcdesign.json')
            require(exchange.get('schemaVersion') == '2.0' and exchange.get('source', {}).get('fileHash') == image_hash, 'MCDESIGN source/version mismatch')
            verify_cad_data(exchange, folder / 'rebuilt.dxf')
            visual = read(folder / 'visual-evidence.json')
            require(visual.get('format') == 'XDTrace.VisualEvidence' and visual.get('sourceSha256') == image_hash and visual.get('dxfSha256') == dxf_hash and visual.get('pdfSha256') == sha(folder / 'cad-print.pdf'), 'Visual evidence version mismatch')
            require(visual.get('fontPassed') is True and visual.get('grossGeometryPassed') is True, 'Font or registration checks failed')
            evidence_files = visual['files']
            expected_images = {'visual/source-aligned.png', 'visual/cad-aligned.png', 'visual/difference.png'}
            regions = visual['regions']
            require(bool(regions) and len({r['id'] for r in regions}) == len(regions), 'Visual regions are missing or duplicated')
            acceptance = read(folder / 'acceptance.json')
            functional = acceptance_scope(acceptance, regions, dxf_hash)
            from PIL import Image
            with Image.open(image) as original:
                tiles = source_tiles(*original.size)
                require({r['id']: r.get('sourceBounds') for r in regions} == tiles, 'Visual regions do not cover the whole original at full resolution')
                for region in regions:
                    require(region.get('sourceScale') == 1, 'Visual region is downsampled')
                    with Image.open(inside(folder, region['source'])) as crop:
                        expected = original.crop(tuple(tiles[region['id']])).convert('RGB')
                        require(all(abs(a - b) <= 2 for a, b in zip(expected.size, crop.size)), 'Visual source crop has a different scale')
                        require(expected.resize(crop.size, Image.Resampling.LANCZOS).tobytes() == crop.convert('RGB').tobytes(), 'Visual source crop differs from the original')
            for region in regions:
                if region['id'] in functional:
                    expected_images.update([region['source'], region['cad']])
            require(expected_images <= set(evidence_files), 'Visual image manifest is incomplete')
            for name, digest in evidence_files.items():
                require(sha(inside(folder, name)) == digest, 'Visual evidence hash mismatch: ' + name)
            if viewed is not None:
                require(all(evidence_files[name] in viewed for name in expected_images), 'Host image-view receipts do not cover whole images and functional source/CAD comparisons')
            if verification.get('topologyStatus') == 'partial':
                warnings.append('Page %s retains unresolved source connections.' % unit['page'])
        if viewed is None:
            warnings.append('Host image-view receipts will be checked by the parent task.')
        if 'hostReceipts' not in request:
            warnings.append('Host conversion and pipeline receipts will be checked by the parent task.')
        for path in sorted(directory.rglob('*')):
            require(not path.is_symlink() and path.resolve().is_relative_to(directory), 'Delivery contains a linked path')
            if path.is_file() and path.stat().st_size:
                files.append({'path': path.relative_to(root).as_posix(), 'size_bytes': path.stat().st_size, 'sha256': sha(path)})
    except (ValueError, OSError, KeyError, TypeError, ImportError) as error:
        errors.append(str(error))
    # Even failed reports retain a real source file for the host report contract.
    source = inside(root, request['sourcePath'])
    if source.is_file():
        files.append({'path': source.relative_to(root).as_posix(), 'size_bytes': source.stat().st_size, 'sha256': sha(source)})
    files = list({file['path']: file for file in files}.values())
    return {'schema_version': 'zelos.drawing-delivery.v1', 'source_id': 'sha256:' + request['sha256'],
            'delivery_valid': not errors, 'recognition_accuracy_verified': False, 'result_json_sha256': result_hash,
            'scope': scope, 'files': files, 'errors': errors, 'warnings': warnings, 'diagnostics': []}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--request', type=Path)
    parser.add_argument('--directory', default='deliverables')
    parser.add_argument('--source', type=Path)
    args = parser.parse_args()
    if args.request:
        request = read(args.request)
    else:
        if not args.source:
            parser.error('--source is required for local verification')
        source = args.source.resolve()
        request = {'root': str(Path.cwd()), 'directory': args.directory, 'sourcePath': source.relative_to(Path.cwd()).as_posix(), 'sha256': sha(source), 'bytes': source.stat().st_size}
    result = verify(request)
    print(json.dumps(result, ensure_ascii=False))
    return 0 if args.request or result['delivery_valid'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
