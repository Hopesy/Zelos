"""Shared HTTP transport and durable operation receipts for document services."""
from __future__ import annotations

import contextlib
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import tempfile
import time
from urllib.parse import urlsplit, quote
import uuid

INPUT_BYTES = 200 * 1024 * 1024
ARTIFACT_NAME = re.compile(r'^[a-z0-9-]+\.(?:json|png|pdf|dxf)$')


def filesystem_path(path):
    value = str(Path(path).resolve())
    if os.name == 'nt' and not value.startswith('\\\\?\\'):
        value = ('\\\\?\\UNC\\' + value[2:]) if value.startswith('\\\\') else '\\\\?\\' + value
    return Path(value)


class ServiceError(RuntimeError):
    def __init__(self, code, message, status=None):
        super().__init__(f'{code}: {message}')
        self.code, self.status = code, status


def sha256_file(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def atomic_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.' + uuid.uuid4().hex + '.tmp')
    try:
        with temporary.open('x', encoding='utf-8') as stream:
            json.dump(value, stream, ensure_ascii=False, indent=2)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


@contextlib.contextmanager
def operation_lock(path, deadline):
    """OS-owned lock is released on process exit, including forced termination."""
    stream = Path(path).open('a+b')
    acquired = False
    try:
        while not acquired:
            stream.seek(0)
            try:
                if os.name == 'nt':
                    import msvcrt
                    msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
                acquired = True
            except OSError:
                if time.monotonic() >= deadline:
                    raise ServiceError('TIMEOUT', '等待文档操作锁超时')
                time.sleep(.1)
        # Windows locks deny reads of the locked byte in other processes too.
        # Initialise only while holding the lock, including for an empty file.
        stream.seek(0)
        if not stream.read(1):
            stream.write(b'0'); stream.flush()
        yield
    finally:
        if acquired:
            stream.seek(0)
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream, fcntl.LOCK_UN)
        stream.close()


class DocumentServiceClient:
    def __init__(self, url, token='', *, timeout=180, cancelled=None):
        self.url, self.token = url.rstrip('/'), token
        self.endpoint = urlsplit(self.url)
        if self.endpoint.scheme not in ('http', 'https') or not self.endpoint.hostname or self.endpoint.query or self.endpoint.fragment or self.endpoint.username:
            raise ValueError('Document service URL must be an HTTP(S) address')
        self.timeout, self.cancelled = timeout, cancelled or (lambda: False)

    def matches_request(self, result, request):
        return all(result.get('request', {}).get(k) == v for k, v in request.items())

    def _request(self, method, route, *, source=None, body=None, headers=None, destination=None, artifact=None, deadline=None):
        remaining = (deadline - time.monotonic()) if deadline else self.timeout
        if remaining <= 0:
            raise ServiceError('TIMEOUT', '文档服务处理超时')
        cls = http.client.HTTPSConnection if self.endpoint.scheme == 'https' else http.client.HTTPConnection
        connection = cls(self.endpoint.hostname, self.endpoint.port, timeout=min(15, remaining))
        request_headers = dict(headers or {})
        if self.token:
            request_headers['Authorization'] = 'Bearer ' + self.token
        try:
            if source is None:
                data = json.dumps(body).encode() if body is not None else None
                if data is not None:
                    request_headers['Content-Type'] = 'application/json'
                connection.request(method, self.endpoint.path + route, body=data, headers=request_headers)
            else:
                # Passing a file streams the body; Content-Length enforces single-file capacity.
                request_headers['Content-Length'] = str(Path(source).stat().st_size)
                request_headers['Content-Type'] = 'application/octet-stream'
                with Path(source).open('rb') as stream:
                    connection.request(method, self.endpoint.path + route, body=stream, headers=request_headers)
            response = connection.getresponse()
            if response.status >= 400:
                raw = response.read(65536)
                try:
                    error = json.loads(raw).get('error', {})
                except (ValueError, AttributeError):
                    error = {}
                raise ServiceError(error.get('code', 'PDF_SERVICE_HTTP'), error.get('message', f'HTTP {response.status}'), response.status)
            if destination is None:
                raw = response.read(32 * 1024 * 1024 + 1)
                if len(raw) > 32 * 1024 * 1024:
                    raise ServiceError('RECEIPT_SIZE', '文档回执超过预算')
                return json.loads(raw)
            temporary = destination.with_name(destination.name + '.' + uuid.uuid4().hex + '.tmp')
            digest, size = hashlib.sha256(), 0
            try:
                with temporary.open('xb') as stream:
                    while chunk := response.read(1024 * 1024):
                        if deadline and time.monotonic() >= deadline:
                            raise ServiceError('TIMEOUT', '下载 文档成果超时')
                        size += len(chunk)
                        if size > artifact['bytes']:
                            raise ServiceError('ARTIFACT_SIZE', '文档成果超出登记大小')
                        digest.update(chunk); stream.write(chunk)
                    stream.flush(); os.fsync(stream.fileno())
                if size != artifact['bytes'] or digest.hexdigest() != artifact['sha256']:
                    raise ServiceError('ARTIFACT_CHANGED', '文档成果大小或哈希与回执不一致')
                os.replace(temporary, destination)
            finally:
                temporary.unlink(missing_ok=True)
            return destination
        finally:
            connection.close()

    def cancel(self, identifier):
        return self._request('DELETE', '/v1/jobs/' + str(uuid.UUID(identifier)))

    def document(self, source, root, expected_sha256, deadline):
        receipt = root / 'document.json'
        with operation_lock(root/'document.lock', deadline):
            if receipt.exists():
                registered = json.loads(receipt.read_text(encoding='utf-8'))
                identifier = str(uuid.UUID(registered['documentId']))
                try:
                    value = self._request('GET', '/v1/documents/' + identifier, deadline=deadline)
                except ServiceError as error:
                    if error.code != 'DOCUMENT_EXPIRED':
                        raise
                else:
                    if value.get('documentId') != identifier or value.get('sha256') != expected_sha256:
                        raise ServiceError('PDF_PROVENANCE', '服务文档身份与原件不一致')
                    return identifier
            value = self._request('POST', '/v1/documents?fileName=' + quote(source.name), source=source, deadline=deadline)
            identifier = str(uuid.UUID(value['documentId']))
            if value.get('sha256') != expected_sha256 or value.get('bytes') != source.stat().st_size:
                raise ServiceError('PDF_PROVENANCE', '服务上传回执与原件不一致')
            atomic_json(receipt, value)
            return identifier


    def run(self, source, request, folder, *, source_sha256=None):
        source, folder = filesystem_path(source), filesystem_path(folder)
        size = source.stat().st_size
        if not 0 < size <= INPUT_BYTES:
            raise ServiceError('INPUT_SIZE', '每个 文档源文件最大 200 MiB')
        digest = sha256_file(source)
        if source_sha256 and digest != source_sha256:
            raise ServiceError('PDF_PROVENANCE', '文档原件在任务期间发生变化')
        folder.mkdir(parents=True, exist_ok=True)
        deadline = time.monotonic() + self.timeout
        with operation_lock(folder / 'operation.lock', deadline):
            receipt = folder / 'receipt.json'
            identity = {'sourceSha256': digest, 'request': request, 'service': self.url}
            if receipt.exists():
                state = json.loads(receipt.read_text(encoding='utf-8'))
                if any(state.get(k) != v for k, v in identity.items()):
                    raise ServiceError('PDF_PROVENANCE', '任务回执与原件、参数或服务地址不一致')
            else:
                state = {**identity, 'serviceKind': self.service_kind, 'id': str(uuid.uuid4()), 'owner': str(uuid.uuid4()), 'status': 'submitting'}
                atomic_json(receipt, state)
            try:
                if state['status'] != 'succeeded':
                    self._complete(source, request, state, receipt, deadline)
                result = state['result']
                if (result.get('sourceSha256') != digest or result.get('format') != self.result_format or
                        result.get('version') != 1 or not self.matches_request(result, request)):
                    raise ServiceError('PDF_PROVENANCE', '文档结果与原件或请求参数不一致')
                seen = set()
                for artifact in result['artifacts']:
                    name = artifact['name']
                    if (not ARTIFACT_NAME.fullmatch(name) or name in seen or type(artifact.get('bytes')) is not int or
                            not 0 <= artifact['bytes'] <= 512*1024*1024 or not re.fullmatch('[a-f0-9]{64}', artifact.get('sha256',''))):
                        raise ServiceError('ARTIFACT_RECEIPT', '文档成果登记无效')
                    seen.add(name)
                    target = folder / name
                    if target.exists():
                        if target.is_symlink() or target.stat().st_size != artifact['bytes'] or sha256_file(target) != artifact['sha256']:
                            raise ServiceError('ARTIFACT_CHANGED', '本地文档成果与回执不一致')
                    else:
                        self._request('GET', '/v1/jobs/'+state['id']+'/artifacts/'+quote(name),
                                      destination=target, artifact=artifact, deadline=deadline)
                return result
            except (KeyboardInterrupt, ServiceError) as error:
                if isinstance(error, KeyboardInterrupt) or getattr(error, 'code', None) in ('CANCELLED', 'TIMEOUT'):
                    state['cancelRequested'] = True
                    atomic_json(receipt, state)
                    try:
                        self.cancel(state['id'])
                        state['status'] = 'cancelled'
                        atomic_json(receipt, state)
                    except (OSError, ServiceError):
                        pass
                raise

    def _complete(self, source, request, state, receipt, deadline):
        if state.get('cancelRequested') or state['status'] in ('cancelled', 'failed', 'interrupted'):
            raise ServiceError('PDF_ATTEMPT_STOPPED', '该次 文档尝试已终止，请保留回执并使用新的尝试目录')
        delay = .15
        while True:
            if self.cancelled():
                raise ServiceError('CANCELLED', '文档任务已取消')
            if time.monotonic() >= deadline:
                raise ServiceError('TIMEOUT', '文档服务处理超时')
            try:
                if state['status'] == 'submitting':
                    value = self.submit(source, request, state, receipt, deadline)
                    if value.get('id') != state['id']:
                        raise ServiceError('PDF_RECEIPT', '文档提交回执标识不一致')
                    state['status'] = 'submitted'; atomic_json(receipt, state)
                job = self._request('GET', '/v1/jobs/' + state['id'], deadline=deadline)
                if job.get('id') != state['id'] or job.get('owner') != state['owner']:
                    raise ServiceError('PDF_RECEIPT', '文档任务查询身份不一致')
                status = job.get('status')
                if status == 'succeeded':
                    state.update(status=status, result=job['result']); atomic_json(receipt, state)
                    return
                if status in ('failed', 'cancelled', 'interrupted'):
                    state.update(status=status, error=job.get('error')); atomic_json(receipt, state)
                    raise ServiceError((job.get('error') or {}).get('code', 'PDF_FAILED'), (job.get('error') or {}).get('message', '文档任务已终止'))
                if status not in ('queued', 'running'):
                    raise ServiceError('PDF_RECEIPT', '文档任务返回未知状态')
                delay = .15
            except ServiceError as error:
                if error.status not in (429, 502, 503, 504):
                    raise
                delay = min(delay*2, 3)
            except (OSError, http.client.HTTPException):
                # Identity is persisted before submit: response loss is safe to retry.
                delay = min(delay*2, 3)
            time.sleep(min(delay, max(0, deadline-time.monotonic())))
