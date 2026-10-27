"""Application-only entry point; runs pinned XDTrace against private snapshots."""
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runtime import configuration, contained, execute, prepare_input, read, sha


def inventory(root):
    result = {}
    for path in sorted(root.rglob('*')):
        if path.is_symlink() or not path.resolve().is_relative_to(root.resolve()):
            raise ValueError('Linked file in digital operation: ' + str(path))
        if path.is_file():
            result[path.relative_to(root).as_posix()] = sha(path)
    return result


def main(request):
    root = Path(request['root']).resolve()
    private = Path(request['private']).resolve()
    args = request['args']
    config = configuration()
    inputs = {}

    def snapshot(name, destination):
        source = contained(root, name)
        target = private / destination
        if source.is_dir():
            before = inventory(source)
            shutil.copytree(source, target)
            if before != inventory(target) or before != inventory(source):
                raise ValueError('Input changed during snapshot')
            inputs.update({name + '/' + key: value for key, value in before.items()})
        else:
            digest = sha(source)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
            if digest != sha(source) or digest != sha(target):
                raise ValueError('Input changed during snapshot')
            inputs[name] = digest
        return target

    output = private / 'output'
    action = args['action']
    source = snapshot(args['source'], 'original' + Path(args['source']).suffix) if 'source' in args else None
    if action == 'inspect':
        execute(config, [Path(config['toolRoot']) / 'cad_input.py', '--engine', config['engine'], '--source', source, '--output', output, '--inspect'])
    elif action == 'prepare':
        plan = None
        if source.suffix.lower() in ('.dwg', '.dxf'):
            name = args['output'] + '/inspection.json'
            receipt = next((r for r in request['receipts'] if r['action'] == 'inspect' and r['files'].get(name) == sha(contained(root, name)) and r['inputs'].get(args['source']) == sha(source)), None)
            if receipt is None:
                raise ValueError('CAD preparation requires the current host inspection receipt')
            output.mkdir()
            snapshot(name, 'output/inspection.json')
            plan = snapshot(args['plan'], 'print-decision.json')
        prepare_input(config, source, output, plan)
    elif action == 'pipeline':
        job = snapshot(args['job'], 'job')
        candidate = snapshot(args['candidate'], 'candidate.dxf')
        cad_input = snapshot(args['cadInput'], 'cad-input')
        # The job uses two absolute paths. Rebind only those declared resources.
        settings = read(job / 'job.json')
        image_hash = settings['source_sha256']
        images = [p for p in (job / 'input/source').iterdir() if p.is_file() and sha(p) == image_hash]
        if len(images) != 1 or sha(cad_input / 'source.png') != image_hash:
            raise ValueError('Job source snapshot and prepared page differ')
        settings.update(source_image=str(images[0]), library=str(job / 'input/symbol-library'), library_snapshot_index=str(job / 'input/library_snapshot.json'))
        (job / 'job.json').write_text(json.dumps(settings), encoding='utf8')
        execute(config, [Path(config['toolRoot']) / 'candidate_pipeline.py', '--engine', config['engine'], '--job', job,
                         '--candidate', candidate, '--cad-input', cad_input, '--output', output])
    else:
        raise ValueError('Unknown digital operation')
    files = inventory(output)
    jobs = []
    for file in output.rglob('service-job.json'):
        job = read(file)
        if job.get('status') != 'succeeded':
            raise ValueError('Recad job did not succeed')
        jobs.append({'id': job['id'], 'receiptSha256': sha(file), 'sourceSha256': job['result']['sourceSha256']})
    # Publish only after the complete immutable output inventory is captured.
    target = contained(root, args['output'])
    if target.exists():
        if action != 'prepare' or source.suffix.lower() not in ('.dwg', '.dxf'):
            raise FileExistsError('Choose a fresh output directory')
        for name, digest in inventory(target).items():
            if not any(r['action'] == 'inspect' and r['files'].get(args['output'] + '/' + name) == digest for r in request['receipts']):
                raise ValueError('CAD inspection output changed before preparation')
        shutil.copytree(output, target, dirs_exist_ok=True)
    else:
        shutil.copytree(output, target)
    if any(sha(contained(target, name)) != digest for name, digest in files.items()):
        raise ValueError('Published digital output changed')
    receipt = {'action': action, 'output': args['output'], 'files': {args['output'] + '/' + name: digest for name, digest in files.items()},
               'inputs': inputs, 'jobs': jobs, 'sourceSha256': sha(source) if source else image_hash}
    (private / 'result.json').write_text(json.dumps(receipt), encoding='utf8')


if __name__ == '__main__':
    main(read(sys.argv[1]))
