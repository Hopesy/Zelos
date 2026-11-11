"""Verify a MCDESIGN recognition plan and native CAD with trusted installed code."""
from pathlib import Path
import argparse
import hashlib
import json
import shutil
import sys
import traceback


def absolute(file):
    return Path(file).resolve()


def read(file):
    return json.loads(Path(file).read_text(encoding='utf-8-sig'))


def write(file, value):
    file = Path(file)
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')


def sha(file):
    return hashlib.sha256(Path(file).read_bytes()).hexdigest()


def prepare(candidate, job, output, cad_input=None):
    import ezdxf
    from handoff_package import export_data_handoff
    doc = ezdxf.readfile(candidate)
    audit = doc.audit()
    if audit.has_errors or audit.has_fixes:
        raise ValueError('Candidate DXF needs audit repairs')
    config = read(job / 'job.json')
    if not any(sha(p) == config.get('source_sha256') for p in (job / 'input/source').glob('*') if p.is_file()):
        raise ValueError('Source snapshot hash mismatch')
    if cad_input:
        from recognition_input import verify_source_review
        reviewed = verify_source_review(cad_input, job, read(job / 'plans/recognition.json'),
            read(job / 'plans/connection-symbol-review.json') if (job / 'plans/connection-symbol-review.json').is_file() else None)
        write(output / 'source-image-review-check.json', reviewed)
        (job / 'input').mkdir(exist_ok=True)
        shutil.copy2(Path(cad_input) / 'review/scan.json', job / 'input/source-image-scan.json')
    staging = output / 'candidate-data'
    export_data_handoff(job, candidate, staging)
    for file in (staging / 'handoff-replay').iterdir():
        if file.is_file():
            shutil.copy2(file, output / file.name)
    return config


def application_reports(output):
    # Application receipts are independent of the exchange data model.
    geometry = output / 'cad-geometry.json'
    if geometry.is_file():
        shutil.copy2(geometry, output / 'cad-geometry-check.json')
    source = output / 'cad-topology.json'
    if source.is_file():
        topology = read(source)
        checks = topology['wireGeometryChecks']
        write(output / 'cad-connections.json', {'failed_count': sum(not x['passed'] for x in checks), 'checks': checks})
        write(output / 'cad-topology-validation.json', {'status': topology['status'], 'issueCount': len(topology['issues']), 'issues': topology['issues']})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('engine', 'job', 'candidate', 'output'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--recad-url')
    parser.add_argument('--offline', action='store_true')
    parser.add_argument('--cad-input', type=Path)
    args = parser.parse_args()
    engine, job, output = args.engine.resolve(), args.job.resolve(), args.output.resolve()
    if output.exists():
        raise FileExistsError('Use a fresh pipeline output directory')
    output.mkdir(parents=True)
    sys.path[:0] = [str(Path(__file__).resolve().parent), str(engine / 'scripts')]
    result = {'format': 'XDTrace.CandidateVerification', 'candidateSha256': sha(args.candidate),
              'cadVerified': False, 'deliveryMode': 'candidate', 'error': None,
              'visualAcceptance': 'not_verified'}
    ready = False
    phase = 'prepare'
    try:
        from cad_completion import visual_evidence
        from mcdesign_recad import cad_replay
        # Preserve declared styles and font assets. Font checking cannot silently
        # change the candidate and invalidate the producer's asset associations.
        prepare(args.candidate, job, output, args.cad_input)
        ready = True
        print('XDTRACE: self-contained MCDESIGN data checked', flush=True)
        phase = 'cad'
        if args.offline:
            raise RuntimeError('Independent CAD service disabled for explicit offline candidate mode')
        native = cad_replay(output, args.recad_url, plot=True)
        application_reports(output)
        if native.get('cadReadback') != 'pass' or not native.get('cadGeometry', {}).get('passed') or native.get('cadTopologyRecomputed') != 'pass':
            raise ValueError('Cad geometry or topology checks did not all pass')
        connections = read(output / 'cad-connections.json')
        if connections['failed_count']:
            raise ValueError('Cad wire geometry check failed')
        result.update(cadVerified=True, deliveryMode='cad', dxfSha256=sha(output / 'rebuilt.dxf'), topologyStatus=native['topologyStatus'])
        shutil.copy2(output / 'rebuilt.pdf', output / 'cad-print.pdf')
        import fitz
        with fitz.open(output / 'rebuilt.pdf') as pdf:
            pdf[0].get_pixmap(matrix=fitz.Matrix(2400 / pdf[0].rect.width, 2400 / pdf[0].rect.width)).save(output / 'cad-preview.png')
        result['cadPdfGenerated'] = True
        phase = 'visual'
        visual = visual_evidence(job, output)
        result.update(visualEvidenceReady=True, fontVerified=visual['fontPassed'], error='CAD核验和配准对照已完成，正在等待 Agent 验收。')
    except Exception as error:
        application_reports(output)
        result.update(error=str(error), failurePhase=phase, failureType=type(error).__name__)
        write(output / 'pipeline-error.json', {'error': str(error), 'traceback': traceback.format_exc()})
        print('XDTRACE: ' + str(error), flush=True)
    if ready:
        try:
            from handoff_package import export_data_handoff
            dxf = output / 'rebuilt.dxf'
            handoff = export_data_handoff(job, dxf, output, output)
            result.update(handoffVerified=True, handoffSha256=handoff['sha256'], topologyStatus=handoff['topologyStatus'])
            if not result['cadVerified']:
                result['deliveryMode'] = 'handoff'
        except Exception as error:
            result['packageError'] = str(error)
    write(output / 'verification.json', result)
    print(json.dumps(result, ensure_ascii=False), flush=True)
    return 0 if result['deliveryMode'] != 'candidate' else 2


if __name__ == '__main__':
    raise SystemExit(main())
