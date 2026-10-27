"""Portable Recad HTTP client. CAD and resources cross the service boundary as bytes."""
from __future__ import annotations
import base64
import hashlib
import json
import os
import time
import uuid
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse


def digest(payload):
    return hashlib.sha256(payload).hexdigest()


def resource_payload(file, payload):
    return {'file': file, 'content': base64.b64encode(payload).decode('ascii'), 'sha256': digest(payload)}


class RecadClient:
    def __init__(self, url=None, token=None, timeout=300):
        self.url = (url or os.environ.get('XDTRACE_RECAD_URL', 'http://127.0.0.1:18472')).rstrip('/')
        parsed = urlparse(self.url)
        if parsed.scheme not in ('http', 'https') or not parsed.netloc or parsed.username or parsed.password:
            raise ValueError('Invalid Recad service URL')
        self.token = token if token is not None else os.environ.get('XDTRACE_RECAD_TOKEN', '')
        self.timeout = timeout

    def request(self, method, route, value=None, binary=False, limit=225*1024*1024, extra_headers=None):
        headers = {'Content-Type': 'application/json'}
        if self.token: headers['Authorization'] = 'Bearer ' + self.token
        if extra_headers: headers.update(extra_headers)
        raw = json.dumps(value, separators=(',', ':')).encode('utf8') if value is not None else None
        request = Request(self.url + route, data=raw, headers=headers, method=method)
        try:
            with urlopen(request, timeout=min(self.timeout, 60)) as response:
                payload = response.read(limit + 1)
        except HTTPError as error:
            detail = error.read(12000).decode('utf8', errors='replace')
            raise RuntimeError('Recad service rejected request: ' + detail) from None
        if len(payload) > limit: raise ValueError('Recad response exceeds limit')
        return payload if binary else json.loads(payload)

    def run(self, source, output, request, resources=None, files=None):
        source, output = Path(source), Path(output)
        output.mkdir(parents=True, exist_ok=False)
        capabilities = self.request('GET', '/v1/capabilities')
        if (capabilities.get('format') != 'XDTrace.RecadCapabilities'
                or not isinstance(capabilities.get('version'), int)
                or capabilities['version'] < 16):
            raise RuntimeError('Recad service capability version 16 or newer is required; restart or update the CAD service before submitting tasks')
        if (request.get('operation') == 'render' or request.get('measureBounds')) and capabilities.get('printRuntimeConfigured') is not True:
            raise RuntimeError('Recad PDF/PNG runtime is not ready; check the authenticated /ready endpoint before submitting tasks')
        payload = source.read_bytes()
        bundle = {'format': 'XDTrace.RecadBundle', 'version': 1, 'request': request,
                  'source': resource_payload('drawing' + source.suffix.lower(), payload),
                  'files': files or []}
        if resources is not None: bundle['resources'] = resources
        # Persist and announce BEFORE submission. A lost response can be retried
        # without creating a second worker; owner cancellation also rejects a
        # POST arriving after the business process has already stopped.
        job_id = str(uuid.uuid4())
        owner = os.environ.get('XDTRACE_RECAD_OWNER')
        if owner and str(uuid.UUID(owner)) != owner: raise ValueError('Invalid Recad owner ID')
        headers = {'x-recad-job-id': job_id}
        if owner: headers['x-recad-owner'] = owner
        receipt = {'id': job_id, 'owner': owner, 'sourceSha256': digest(payload)}
        with (output / 'service-request.json').open('x', encoding='utf8') as stream:
            json.dump(receipt, stream, ensure_ascii=False, indent=2)
            stream.flush()
            os.fsync(stream.fileno())
        route = '/v1/jobs/' + job_id
        print('XDTRACE_RECAD_JOB: ' + job_id, flush=True)
        completed = False
        try:
            for attempt in range(3):
                try:
                    job = self.request('POST', '/v1/bundles', bundle, extra_headers=headers)
                    break
                except (URLError, TimeoutError, ConnectionError):
                    if attempt == 2: raise
                    time.sleep(0.1 * (attempt + 1))
            if job['id'] != job_id: raise ValueError('Recad returned a different submission ID')
            deadline = time.monotonic() + self.timeout
            while job['status'] in ('queued', 'running'):
                if time.monotonic() >= deadline: raise TimeoutError('Recad job timed out')
                time.sleep(0.25)
                job = self.request('GET', route)
            (output / 'service-job.json').write_text(json.dumps(job, ensure_ascii=False, indent=2), encoding='utf8')
            if job['status'] != 'succeeded': raise RuntimeError('Recad: ' + json.dumps(job.get('error'), ensure_ascii=False))
            result = job['result']
            if result['sourceSha256'] != digest(payload) or digest(source.read_bytes()) != digest(payload):
                raise ValueError('CAD changed during independent processing')
            for artifact in result['artifacts']:
                name = artifact['name']
                if name not in ('drawing.pdf', 'drawing.png', 'print-plan.json', 'readback.json'):
                    raise ValueError('Unexpected Recad artifact')
                data = self.request('GET', route + '/artifacts/' + name, binary=True)
                if digest(data) != artifact['sha256'] or len(data) != artifact['bytes']:
                    raise ValueError('Recad artifact hash/size mismatch: ' + name)
                (output / name).write_bytes(data)
            (output / 'result.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf8')
            completed = True
            return result
        finally:
            if not completed:
                try: self.request('DELETE', route)
                except Exception: pass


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
