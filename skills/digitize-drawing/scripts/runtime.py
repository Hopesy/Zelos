"""Zelos adapter for the deployed XDTrace fixed toolchain (no Agent CLI)."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys


def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8-sig'))


def write(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('x', encoding='utf-8') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2)


def sha(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def contained(root, name):
    root = Path(root).resolve()
    if not isinstance(name, str) or '\\' in name or ':' in name or any(p in ('', '.', '..') for p in name.split('/')):
        raise ValueError('Invalid relative path: ' + str(name))
    path = (root / name).resolve()
    if not path.is_relative_to(root):
        raise ValueError('Path escapes directory: ' + name)
    return path


def configuration(root=None):
    selected = root or os.environ.get('ZELOS_XDTRACE_ROOT')
    if not selected:
        # Local testing convention; deployed executors use ZELOS_XDTRACE_ROOT.
        candidates = [p / 'XDTrace' for p in Path.cwd().resolve().parents]
        candidates.append(Path.home() / 'Desktop/XDTrace')
        selected = next((p for p in candidates if (p / 'scripts/candidate_pipeline.py').is_file()), None)
    if not selected:
        raise ValueError('Set ZELOS_XDTRACE_ROOT or --xdtrace-root to the deployed XDTrace toolchain')
    root = Path(selected).resolve()
    # Production and verification share the application-owned release snapshot.
    engine = Path(__file__).resolve().parents[1] / 'vendor/xdtrace'
    provenance = read(engine / 'source.json')
    for name, digest in provenance['files'].items():
        if sha(contained(engine, name)) != digest:
            raise ValueError('Pinned XDTrace toolchain changed: ' + name)
    cache = Path.home() / '.cache/zelos/digitize-drawing' / sha(engine / 'app-scripts/requirements-cad.txt')[:16]
    cached_python = cache / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    default_python = cached_python if (cache / 'zelos-ready.json').is_file() else root / '.xdtrace/runtime/.venv' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    python = Path(os.environ.get('ZELOS_DIGITIZATION_PYTHON') or os.environ.get('XDTRACE_PYTHON') or (default_python if default_python.is_file() else sys.executable)).absolute()
    fonts = Path(os.environ.get('XDTRACE_DRAWING_FONTS_DIR', root / 'apps/recad/assets/fonts')).resolve()
    data = Path(os.environ.get('XDTRACE_DATA_DIR', root / '.xdtrace')).resolve()
    library = Path(os.environ.get('XDTRACE_SYMBOL_LIBRARY_DIR', data / 'symbol-library')).resolve()
    for file in (python, engine / 'scripts/recognition_workflow.py'):
        if not file.is_file():
            raise FileNotFoundError(file)
    return dict(root=str(root), toolRoot=str(engine / 'app-scripts'), engine=str(engine), python=str(python), fonts=str(fonts), library=str(library), pythonCache=str(cache), toolchainSha256=sha(engine / 'source.json'), xdtraceRevision=provenance['revision'])


def execute(config, arguments, capture=False):
    env = dict(os.environ, XDTRACE_DRAWING_FONTS_DIR=config['fonts'], PYTHONUTF8='1')
    return subprocess.run([config['python'], '-I', '-B', '-X', 'utf8', *map(str, arguments)],
                          env=env, check=True, text=True, encoding='utf-8', capture_output=capture)


def doctor(config):
    code = """import importlib,json,sys,tempfile
from pathlib import Path
sys.path.insert(0,sys.argv[1])
modules=['PIL','pymupdf','numpy','ezdxf','shapely','jsonschema','fontTools','cv2','svgpathtools','matplotlib']
checks={}
for name in modules:
 try: importlib.import_module(name); checks[name]='ready'
 except Exception as error: checks[name]=type(error).__name__
from recad_client import RecadClient
try:
 client=RecadClient(timeout=5)
 caps=client.request('GET','/v1/capabilities')
 ready=client.request('GET','/ready')
 recad={'ready':caps.get('version',0)>=16 and caps.get('printRuntimeConfigured') is True,'version':caps.get('version'),'health':ready.get('status')}
except Exception as error: recad={'ready':False,'error':type(error).__name__}
try:
 with tempfile.NamedTemporaryFile(prefix='.zelos-digitize-probe-',dir=Path.cwd()) as probe:
  probe.write(b'probe'); probe.flush()
 writable=True
except OSError: writable=False
print(json.dumps({'dependencies':checks,'recad':recad,'workspaceWritable':writable}))
"""
    result = json.loads(execute(config, ['-c', code, str(Path(config['engine']) / 'scripts')], True).stdout)
    fonts = list(Path(config['fonts']).glob('*.ttf')) + list(Path(config['fonts']).glob('*.otf'))
    library = Path(config['library'])
    catalog = read(library / 'catalog.json') if (library / 'catalog.json').is_file() else None
    count = len([s for s in catalog['symbols'] if not s.get('deletedAt') and not s.get('replacedAt')]) if catalog else len(list(library.rglob('manifest.json')))
    result.update(config, symbolCount=count, fontCount=len(fonts), workflowReference=str(Path(config['engine']) / 'references/recognition-workflow.md'))
    result['ready'] = all(v == 'ready' for v in result['dependencies'].values()) and bool(fonts and count) and result['recad']['ready'] and result['workspaceWritable']
    return result


def bootstrap(config, repair=False):
    cache = Path(config['pythonCache'])
    if (cache / 'zelos-ready.json').exists() and not repair:
        return {'python': str(cache / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')), 'installed': False}
    cache.parent.mkdir(parents=True, exist_ok=True)
    marker = cache / 'zelos-ready.json'
    if marker.exists():
        marker.unlink()
    subprocess.run([sys.executable, '-m', 'venv', '--system-site-packages', str(cache)], check=True)
    python = cache / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    deployed = Path(config['root']) / '.xdtrace/runtime/.venv' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    constraints = []
    if deployed.is_file():
        query = 'import importlib.metadata as m,json; print(json.dumps({d.metadata["Name"]:d.version for d in m.distributions()}))'
        versions = json.loads(subprocess.check_output([str(deployed), '-I', '-c', query], text=True, encoding='utf-8'))
        pinned = [f'{name}=={version}' for name, version in sorted(versions.items()) if re.fullmatch(r'[A-Za-z0-9_.-]+', name) and re.fullmatch(r'[A-Za-z0-9_.+!-]+', version)]
        constraints_file = cache / 'xdtrace-constraints.txt'
        constraints_file.write_text('\n'.join(pinned) + '\n', encoding='utf-8')
        constraints = ['-c', str(constraints_file)]
    subprocess.run([str(python), '-I', '-m', 'pip', '--disable-pip-version-check', 'install', '-r', str(Path(config['toolRoot']) / 'requirements-cad.txt'), *constraints], check=True)
    marker.write_text(json.dumps({'requirementsSha256': sha(Path(config['toolRoot']) / 'requirements-cad.txt')}), encoding='utf-8')
    return {'python': str(python), 'installed': True}


def snapshot_library(config, destination):
    source, destination = Path(config['library']), Path(destination).resolve()
    if source == destination or source.is_relative_to(destination) or destination.is_relative_to(source):
        raise ValueError('Library snapshot must use a separate task directory')
    if destination.exists():
        raise FileExistsError(destination)
    records = []
    if (source / 'catalog.json').is_file():
        for symbol in read(source / 'catalog.json')['symbols']:
            if symbol.get('deletedAt') or symbol.get('replacedAt'):
                continue
            for name, digest in symbol['files'].items():
                records.append((contained(source, 'revisions/' + symbol['id'] + '/' + name), symbol['key'] + '/' + name, digest))
    else:
        for file in source.rglob('*'):
            if file.is_file():
                records.append((contained(source, file.relative_to(source).as_posix()), file.relative_to(source).as_posix(), sha(file)))
    if not records:
        raise ValueError('Symbol library is empty')
    destination.mkdir(parents=True)
    hashes = {}
    for file, name, digest in records:
        target = contained(destination, name)
        if sha(file) != digest:
            raise ValueError('Library revision hash mismatch: ' + name)
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open('xb') as stream:
            stream.write(file.read_bytes())
        if sha(target) != digest:
            raise ValueError('Library changed while copying: ' + name)
        hashes[name] = digest
    write(destination.parent / (destination.name + '-receipt.json'), {'files': hashes})
    return {'library': str(destination), 'fileCount': len(hashes)}


def prepare_input(config, source, output, plan=None):
    # Runs installed conversion/scan algorithms under the controlled Python.
    code = """import json,sys,shutil
from pathlib import Path
sys.path[:0]=[sys.argv[1],sys.argv[2]]
from recognition_input import scan_image,sha
from pdf_input import rasterize
import pymupdf
from PIL import Image
source,output=Path(sys.argv[3]).resolve(),Path(sys.argv[4]).resolve()
plan=sys.argv[5]
manifest=output/'input-manifest.json'
if manifest.exists(): raise FileExistsError(manifest)
suffix=source.suffix.lower(); units=[]; digest=sha(source)
kind='pdf' if suffix=='.pdf' else 'cad' if suffix in ('.dwg','.dxf') else 'image'
if kind=='cad':
 from cad_input import convert
 convert(source,output,Path(sys.argv[2]).parent,None,plan=Path(plan))
 units=[{'page':1,'input':'source.png','sha256':sha(output/'source.png'),'conversion':'conversion.json'}]
else:
 if output.exists(): raise FileExistsError(output)
 output.mkdir(parents=True)
 if kind=='pdf':
  with pymupdf.open(source) as doc: count=doc.page_count
 else:
  with Image.open(source) as image:
   if getattr(image,'n_frames',1)!=1: raise ValueError('Multi-frame image requires explicit per-frame coverage')
  count=1
 for number in range(1,count+1):
  folder=output/str(number); folder.mkdir()
  if kind=='pdf': rasterize(source,folder,number)
  else:
   with Image.open(source) as image:
    rgba=image.convert('RGBA'); white=Image.new('RGBA',rgba.size,'white'); white.alpha_composite(rgba); white.convert('RGB').save(folder/'source.png')
  scan_image(folder/'source.png',folder/'review')
  receipt={'sourceSha256':digest,'pngSha256':sha(folder/'source.png'),'imageScanSha256':sha(folder/'review/scan.json'),'page':number}
  (folder/'conversion.json').write_text(json.dumps(receipt),encoding='utf-8')
  units.append({'page':number,'input':str(number)+'/source.png','sha256':sha(folder/'source.png'),'conversion':str(number)+'/conversion.json'})
if sha(source)!=digest: raise ValueError('Source changed during conversion')
value={'format':'zelos.digitization-input.v1','sourceSha256':digest,'kind':kind,'pageCount':len(units),'units':units}
manifest.write_text(json.dumps(value,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(value,ensure_ascii=False))
"""
    if Path(source).suffix.lower() in ('.dwg', '.dxf') and not plan:
        raise ValueError('CAD needs cad-input --inspect followed by an Agent-authored --plan')
    return json.loads(execute(config, ['-c', code, config['toolRoot'], str(Path(config['engine']) / 'scripts'), source, output, plan or ''], True).stdout.splitlines()[-1])


def index_result(source, inputs, outputs, output):
    source, inputs, output = Path(source).resolve(), Path(inputs).resolve(), Path(output).resolve()
    manifest = read(inputs)
    if manifest['sourceSha256'] != sha(source) or len(outputs) != manifest['pageCount']:
        raise ValueError('Original source or page coverage mismatch')
    root = output.parent
    units = []
    for unit, folder in zip(manifest['units'], outputs):
        folder = Path(folder).resolve()
        units.append({**unit, 'input': (inputs.parent / unit['input']).relative_to(root).as_posix(),
                      'conversion': (inputs.parent / unit['conversion']).relative_to(root).as_posix(),
                      'output': folder.relative_to(root).as_posix()})
    value = {'format': 'zelos.digitized-drawing.v1', 'sourceSha256': sha(source), 'sourceBytes': source.stat().st_size,
             'kind': manifest['kind'], 'pageCount': manifest['pageCount'], 'units': units}
    write(output, value)
    return value


def stage_page(inputs, page, run):
    inputs, run = Path(inputs).resolve(), Path(run).resolve()
    manifest = read(inputs)
    unit = next((unit for unit in manifest['units'] if unit['page'] == page), None)
    if unit is None:
        raise ValueError('Page is absent from the original input manifest')
    image = contained(inputs.parent, unit['input'])
    source = contained(inputs.parent, unit['conversion']).parent
    target = run / 'input'
    if target.is_relative_to(source) or source.is_relative_to(target):
        raise ValueError('Page workspace must be separate from prepared inputs')
    if sha(image) != unit['sha256']:
        raise ValueError('Prepared page changed after conversion')
    for file in source.rglob('*'):
        if file.is_symlink() or not file.resolve().is_relative_to(source):
            raise ValueError('Prepared page contains a linked path')
    shutil.copytree(source, target)
    if sha(target / image.name) != unit['sha256']:
        raise ValueError('Page changed while staging')
    return {'job': str(run / 'work'), 'image': str(target / image.name), 'scan': str(target / 'review/scan.json'), 'conversionDirectory': str(target)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--xdtrace-root')
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('doctor')
    bootstrap_command = commands.add_parser('bootstrap'); bootstrap_command.add_argument('--repair', action='store_true')
    snapshot = commands.add_parser('snapshot-library'); snapshot.add_argument('--output', required=True)
    prepare = commands.add_parser('prepare-input'); prepare.add_argument('--source', required=True); prepare.add_argument('--output', required=True); prepare.add_argument('--plan')
    run = commands.add_parser('run'); run.add_argument('tool', choices=['workflow', 'recognition-tools', 'cad-input', 'pipeline', 'rebuild']); run.add_argument('arguments', nargs=argparse.REMAINDER)
    index = commands.add_parser('index'); index.add_argument('--source', required=True); index.add_argument('--inputs', required=True); index.add_argument('--outputs', nargs='+', required=True); index.add_argument('--output', required=True)
    stage = commands.add_parser('stage-page'); stage.add_argument('--inputs', required=True); stage.add_argument('--page', required=True, type=int); stage.add_argument('--run', required=True)
    args = parser.parse_args()
    if args.command == 'index':
        value = index_result(args.source, args.inputs, args.outputs, args.output)
    elif args.command == 'stage-page':
        value = stage_page(args.inputs, args.page, args.run)
    else:
        config = configuration(args.xdtrace_root)
        if args.command == 'doctor':
            value = doctor(config)
        elif args.command == 'bootstrap':
            value = bootstrap(config, args.repair)
        elif args.command == 'snapshot-library':
            value = snapshot_library(config, args.output)
        elif args.command == 'prepare-input':
            value = prepare_input(config, args.source, args.output, args.plan)
        else:
            engine, root = Path(config['engine']), Path(config['toolRoot'])
            scripts = {'workflow': engine / 'scripts/recognition_workflow.py', 'recognition-tools': engine / 'scripts/recognition_tools.py',
                       'cad-input': root / 'cad_input.py', 'pipeline': root / 'candidate_pipeline.py',
                       'rebuild': engine / 'rebuild/rebuild_cad.py'}
            extra = ['--engine', str(engine)] if args.tool in ('cad-input', 'pipeline') else ['--engine-skill', str(engine)] if args.tool == 'rebuild' else []
            execute(config, [scripts[args.tool], *extra, *args.arguments])
            return 0
    print(json.dumps(value, ensure_ascii=False, indent=2))
    return 1 if args.command == 'doctor' and not value['ready'] else 0


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        print(json.dumps({'status': 'failed', 'error': str(error), 'detail': getattr(error, 'stderr', None)}, ensure_ascii=False), file=sys.stderr)
        raise SystemExit(1)
