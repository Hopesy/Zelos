"""Export and independently replay one self-contained MCDESIGN 2.0 JSON."""
from pathlib import Path
import argparse
import json
import shutil
import sys


def export_data_handoff(job, dxf, output, rebound=None):
    import ezdxf
    from mcdesign_exchange import read, write, sha, export, replay, validate_or_raise, embedded_connection_review
    from mcdesign_connections import verify_review
    from mcdesign_geometry import build_document, compare_documents
    from mcdesign_topology import analyze
    job, dxf, output = Path(job), Path(dxf), Path(output)
    output.mkdir(parents=True, exist_ok=True)
    target = output / 'drawing.mcdesign.json'
    if target.exists():
        raise FileExistsError('Use a fresh exchange output directory')
    if rebound is not None:
        # This JSON already generated the verified native CAD. Keep its semantic
        # IDs stable; prove its geometry against the independently reopened DXF.
        source = Path(rebound) / 'source.mcdesign.json'
        data = read(source)
        validate_or_raise(data)
        expected, mapping = build_document(data)
        actual = ezdxf.readfile(dxf)
        geometry = compare_documents(expected, actual)
        topology = analyze(data, actual, mapping)
        if not geometry['passed']:
            raise ValueError('Exchange geometry differs from final CAD: ' + json.dumps(geometry))
        if any(not item['passed'] for item in topology['wireGeometryChecks']):
            raise ValueError('Exchange wire paths differ from final CAD')
        shutil.copy2(source, target)
    else:
        semantics = read(job / 'plans/recognition.json')
        asset_file = job / 'plans/asset-files.json'
        assets = read(asset_file) if asset_file.is_file() else []
        review_file = job / 'plans/connection-symbol-review.json'
        if review_file.is_file():
            review_id = 'connection-symbol-review'
            semantics.setdefault('provenance', {})['connectionSymbolReviewAssetRef'] = review_id
            semantics['assets'] = [a for a in semantics.get('assets', []) if a['assetId'] != review_id]
            assets = [a for a in assets if a['assetId'] != review_id]
            assets.append({'path': str(review_file.resolve()), 'assetId': review_id, 'role': 'Evidence', 'mediaType': 'application/json'})
        for review_id, relative in [('source-image-scan', 'input/source-image-scan.json'), ('source-image-review', 'plans/source-image-review.json')]:
            evidence_file = job / relative
            if evidence_file.is_file():
                semantics['assets'] = [a for a in semantics.get('assets', []) if a['assetId'] != review_id]
                assets = [a for a in assets if a['assetId'] != review_id]
                assets.append({'path': str(evidence_file.resolve()), 'assetId': review_id, 'role': 'Evidence', 'mediaType': 'application/json'})
        for asset in assets:
            file = Path(asset['path'])
            if not file.is_absolute():
                file = job / file
            file = file.resolve()
            if not file.is_relative_to(job.resolve()):
                raise ValueError('Asset must be copied into the task before export')
            asset['path'] = str(file)
        export(dxf, semantics, target, assets)
    data = read(target)
    library = job / 'input/symbol-library'
    connection_check = verify_review(data, embedded_connection_review(data), library if library.is_dir() else None)
    write(output / 'connection-symbol-check.json', connection_check)
    replayed = replay(target, output / 'handoff-replay')
    topology = read(output / 'handoff-replay/topology.json')
    if any(not item['passed'] for item in topology['wireGeometryChecks']):
        raise ValueError('Replayed wire geometry differs from exchange data')
    result = {'format': 'XDTrace.HandoffExport', 'schemaVersion': '2.0', 'status': 'passed',
              'file': target.name, 'sha256': sha(target), 'sourceDxfSha256': sha(dxf),
              'dataReplayPassed': True, 'geometryPassed': True, 'topologyReproduced': True,
              'topologyStatus': replayed['topologyStatus'], 'sourceDxfRequired': False,
              'inputExecutablesRun': False, 'externalLibraryRequired': False,
              'connectionSymbolsReviewed': connection_check['status'] in ('passed', 'not_applicable'),
              'connectionSymbolReview': connection_check}
    write(output / 'handoff-check.json', result)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--engine', type=Path, required=True)
    parser.add_argument('--job', type=Path, required=True)
    parser.add_argument('--dxf', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    sys.path[:0] = [str(Path(__file__).resolve().parent), str(args.engine.resolve() / 'scripts')]
    print(json.dumps(export_data_handoff(args.job.resolve(), args.dxf.resolve(), args.output.resolve()), ensure_ascii=False))
