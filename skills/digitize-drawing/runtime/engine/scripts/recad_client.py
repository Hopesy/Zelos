"""XDTrace business adapter to the published ReCAD worker API."""
from __future__ import annotations
import base64
import hashlib
import json
import os
import uuid
from pathlib import Path


def digest(payload):
    return hashlib.sha256(payload).hexdigest()


def resource_payload(file, payload):
    return {'file': file, 'content': base64.b64encode(payload).decode('ascii'), 'sha256': digest(payload)}


class RecadClient:
    """Fixed algorithms share the engine used by the public REST/MCP services."""
    def __init__(self, url=None, token=None, timeout=300):
        if url or token:
            raise ValueError('This skill uses its pinned local document packages')
        self.timeout = timeout

    def run(self, source, output, request, resources=None, files=None):
        from document_engine import run
        source, output = Path(source).resolve(), Path(output).resolve()
        output.mkdir(parents=True, exist_ok=False)
        payload = source.read_bytes()
        bundle = {'format': 'XDTrace.RecadBundle', 'version': 1, 'request': request,
                  'source': resource_payload('drawing' + source.suffix.lower(), payload), 'files': files or []}
        if resources is not None: bundle['resources'] = resources
        job_id = str(uuid.uuid4())
        receipt = {'id': job_id, 'sourceSha256': digest(payload), 'execution': 'zelos-recad/public-worker'}
        (output/'service-request.json').write_text(json.dumps(receipt), encoding='utf8')
        try:
            result = run('cad', bundle, output, self.timeout)
            if result['sourceSha256'] != digest(payload) or digest(source.read_bytes()) != digest(payload):
                raise ValueError('CAD source changed during processing')
            for artifact in result['artifacts']:
                if artifact['name'] not in ('drawing.pdf','drawing.png','print-plan.json','readback.json'):
                    raise ValueError('Unexpected Recad artifact')
                data=(output/artifact['name']).read_bytes()
                if digest(data)!=artifact['sha256'] or len(data)!=artifact['bytes']:
                    raise ValueError('CAD output hash mismatch')
            (output/'service-job.json').write_text(json.dumps({**receipt,'status':'succeeded','result':result}),encoding='utf8')
            return result
        except Exception as error:
            (output/'service-job.json').write_text(json.dumps({**receipt,'status':'failed','error':str(error)}),encoding='utf8')
            raise


def inline_resources(data):
    """Use only declared font assets. Never search the host's installed fonts."""
    assets = {a['assetId']: a for a in data.get('assets', [])}
    resources = {'fonts': [], 'images': []}
    files, font_records = {}, {}
    for style in data.get('resources', {}).get('textStyles', []):
        for name_key, ref_key in (('fontFileName', 'fontAssetRef'), ('bigFontFileName', 'bigFontAssetRef')):
            if not style.get(ref_key): continue
            asset = assets[style[ref_key]]
            if asset['role'] != 'Font': raise ValueError('Font reference points to a non-font asset')
            payload = base64.b64decode(asset['content'], validate=True) if asset['encoding'] == 'base64' else asset['content'].encode('utf8')
            if digest(payload) != asset['sha256'] or len(payload) != asset['byteLength']:
                raise ValueError('Inline font hash/size mismatch')
            suffix = Path(asset['originalName']).suffix.lower()
            if suffix not in ('.ttf', '.otf', '.shx', '.ttc'): raise ValueError('Unsupported font asset type')
            if suffix == '.ttc':
                raise ValueError('Inline TTC requires an explicit face selection; extract the selected face as a TTF/OTF asset before exchange')
            filename = 'assets/' + digest(payload) + suffix
            files[filename] = resource_payload(filename, payload)
            entry = font_records.setdefault(filename, {'file': filename, 'names': []})
            for name in (style[name_key], Path(style[name_key]).name, Path(style[name_key]).stem):
                if name not in entry['names']: entry['names'].append(name)
            if style.get('bigFontEncoding') and name_key == 'bigFontFileName': entry['encoding'] = style['bigFontEncoding']
    resources['fonts'] = list(font_records.values())
    return resources, list(files.values())
