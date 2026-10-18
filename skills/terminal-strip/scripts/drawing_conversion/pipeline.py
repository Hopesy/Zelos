"""Filesystem adapter: inventory -> decode -> sheets -> render -> screen -> audit.

No database, OCR, network, model or acceptance writes happen here. Originals are
read-only; all references in the output manifest are relative and portable.
"""
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path


from .adapters import convert_cad, convert_pdf
from .artifacts import write_json
from .report import report
from .readiness import conversion_readiness

DRAWING_SUFFIXES = {'.dwg', '.dxf', '.pdf'}
MAX_FILES = 500
MAX_FILE_BYTES = 200*1024*1024



def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024*1024), b''): result.update(block)
    return result.hexdigest()


def inventory(source, source_map=None):
    source = source.resolve(strict=True)
    if not source.is_dir(): raise ValueError('请选择图纸目录')
    records = []
    if source_map:
        mappings = json.loads(Path(source_map).read_text(encoding='utf-8'))
        if not isinstance(mappings,list) or not 1 <= len(mappings) <= MAX_FILES:
            raise ValueError('目录映射数量无效')
        seen = set()
        for entry in mappings:
            relative, stored = entry['relative'], entry['stored']
            if not isinstance(relative,str) or not isinstance(stored,str) or any(c in stored for c in '/\\:') or stored in {'.','..'}:
                raise ValueError('目录映射路径无效')
            if relative.startswith('/') or '\\' in relative or ':' in relative or any(p in {'','.','..'} for p in relative.split('/')):
                raise ValueError('原始相对路径无效')
            if relative.casefold() in seen: raise ValueError('原始路径重复')
            seen.add(relative.casefold())
            file = source/stored
            if file.suffix.lower() not in DRAWING_SUFFIXES or file.is_symlink() or not file.resolve().is_relative_to(source):
                raise ValueError('映射文件无效')
            records.append({'source_relative_path':relative,'storage_path':stored,'size_bytes':file.stat().st_size,'status':'pending','reason':None})
        return records
    def traversal_error(error):
        raise error
    for root, directories, files in os.walk(source, followlinks=False, onerror=traversal_error):
        directories[:] = sorted(d for d in directories if not (Path(root)/d).is_symlink()
                                and (Path(root)/d).resolve().is_relative_to(source)
                                and not getattr(Path(root)/d, 'is_junction', lambda:False)())
        for name in sorted(files):
            path = Path(root)/name
            relative = path.relative_to(source).as_posix()
            if path.is_symlink() or not path.resolve().is_relative_to(source):
                records.append({'source_relative_path':relative, 'status':'skipped', 'reason':'linked-file'})
            else:
                records.append({'source_relative_path':relative, 'size_bytes':path.stat().st_size,
                                'status':'pending' if path.suffix.lower() in DRAWING_SUFFIXES else 'skipped',
                                'reason':None if path.suffix.lower() in DRAWING_SUFFIXES else 'unsupported-file-type'})
            if len(records) > MAX_FILES: raise ValueError(f'目录文件超过 {MAX_FILES} 个，请分批导入')
    return records




def convert_directory(source, output, *, executable=None, max_side=5000, progress=print, source_map=None):
    if not 1024 <= max_side <= 10000:
        raise ValueError('max_side 必须为 1024～10000')
    source=Path(source).resolve(strict=True); output=Path(output).resolve()
    if output.is_relative_to(source) or source.is_relative_to(output):
        raise ValueError('输出目录与原始目录必须相互独立')
    if output.exists() and any(output.iterdir()): raise ValueError('输出目录必须为空，避免混入旧结果')
    records=inventory(source,source_map)
    output.mkdir(parents=True,exist_ok=True)
    manifest={'schema_version':'1.0','source_name':source.name,'created_at':datetime.now(timezone.utc).isoformat(),
              'status':'processing','files':records,'summary':{}}
    write_json(output/'manifest.json',manifest)
    for record in records:
        if record['status']=='skipped': continue
        relative=record['source_relative_path']; path=source/record.get('storage_path',relative)
        def event(stage, **values):
            progress('DRAWING_EVENT ' + json.dumps({'stage': stage, 'source': relative, **values}, ensure_ascii=False))
        event('parsing')
        try:
            if record['size_bytes'] > MAX_FILE_BYTES: raise ValueError('文件超过 200 MB 限制')
            record['sha256']=digest(path)
            identity=hashlib.sha256((relative+'\0'+record['sha256']).encode()).hexdigest()[:20]
            destination=output/'files'/identity; destination.mkdir(parents=True)
            record['artifacts']=destination.relative_to(output).as_posix()
            conversion=convert_pdf(path,destination,max_side,progress=event) if path.suffix.lower()=='.pdf' else convert_cad(path,destination,executable,max_side,progress=event)
            if digest(path)!=record['sha256']: raise ValueError('转换期间源文件发生变化，请重试')
            record.update(conversion); record['status']='converted'
            record['preflight'] = conversion_readiness(record)
            event('converted', completed=len(record['pages']), total=len(record['pages']), preflight=record['preflight'])
            for page in record['pages']:
                page['pdf_sha256'] = digest(destination/page['pdf'])
        except Exception as exc:
            record['status']='failed'; record['error']=str(exc)
            event('failed', error=str(exc))
        write_json(output/'manifest.json',manifest)
    manifest['summary']={'files':len(records), 'status_counts':dict(Counter(r['status'] for r in records)),
                         'page_counts':dict(Counter(p['screening']['kind'] for r in records for p in r.get('pages',[]))),
                         'review_required_files':sum(r.get('preflight',{}).get('status')=='review_required' for r in records)}
    manifest['status']='completed_with_errors' if any(r['status']=='failed' for r in records) else 'completed'
    write_json(output/'manifest.json',manifest); report(output,manifest)
    return manifest
