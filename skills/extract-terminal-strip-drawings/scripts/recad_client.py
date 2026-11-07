"""Direct Recad HTTP client; shared transport carries no CAD parser dependencies."""
import hashlib
import json
import os
from pathlib import Path
from urllib.parse import quote

from document_service_client import (DocumentServiceClient, ServiceError, filesystem_path,
                                     sha256_file, INPUT_BYTES)


def cad_backend(explicit=None):
    value = explicit or os.getenv('XDTERMINAL_CAD_BACKEND') or 'recad'
    if value not in ('legacy', 'recad'):
        raise ValueError('CAD backend must be legacy or recad')
    return value


class RecadClient(DocumentServiceClient):
    service_kind = 'recad'
    result_format = 'XDTrace.RecadResult'

    def __init__(self, url=None, token=None, *, timeout=360, cancelled=None):
        super().__init__(url or os.getenv('RECAD_URL') or os.getenv('XDTERMINAL_RECAD_URL') or
            os.getenv('XDTRACE_RECAD_URL') or 'http://127.0.0.1:18771',
            token if token is not None else (os.getenv('RECAD_TOKEN') or os.getenv('XDTERMINAL_RECAD_TOKEN') or
            os.getenv('XDTRACE_RECAD_TOKEN') or ''), timeout=timeout, cancelled=cancelled)

    def capabilities(self, operations=()):
        value = self._request('GET', '/v1/capabilities')
        if (value.get('format') != 'XDTrace.RecadCapabilities' or
                value.get('printRuntimeConfigured') is not True or
                any(op not in value.get('operations', []) for op in operations)):
            raise ServiceError('CAD_SERVICE_CAPABILITY', 'Recad 缺少所需操作')
        return value

    def submit(self, source, request, state, receipt, deadline):
        document_id = self.document(source, receipt.parent.parent, state['sourceSha256'], deadline)
        return self._request('POST', '/v1/documents/' + document_id + '/jobs', body=request,
            headers={'x-recad-job-id': state['id'], 'x-recad-owner': state['owner']}, deadline=deadline)

    def matches_request(self, result, request):
        if result.get('operation') != request['operation']:
            return False
        return request['operation'] != 'render' or all(result.get('print', {}).get(k) == v for k,v in request['print'].items())


class CADDocument:
    def __init__(self, source, *, cache, client=None):
        self.source = filesystem_path(source)
        if self.source.suffix.lower() not in ('.dxf', '.dwg'):
            raise ValueError('CAD source must be DWG or DXF')
        if not 0 < self.source.stat().st_size <= INPUT_BYTES:
            raise ServiceError('INPUT_SIZE', '每个 CAD 源文件最大 200 MiB')
        self.client = client or RecadClient()
        self.sha256 = sha256_file(self.source)
        self.capabilities = self.client.capabilities(['scene', 'render'])
        if self.capabilities.get('sourceScene', {}).get('version') != 1 or self.capabilities.get('documentUploads', {}).get('version') != 1:
            raise ServiceError('CAD_SERVICE_CAPABILITY', 'Recad 需要支持源场景协议版本 1')
        scope = json.dumps([self.sha256, self.client.url, hashlib.sha256(self.client.token.encode()).hexdigest(),
                            self.capabilities], sort_keys=True)
        self.root = filesystem_path(Path(cache)/hashlib.sha256(scope.encode()).hexdigest()[:24])

    def operation(self, request):
        folder = self.root/hashlib.sha256(json.dumps(request, sort_keys=True).encode()).hexdigest()[:24]
        return self.client.run(self.source, request, folder, source_sha256=self.sha256), folder

    def scene(self, *, single_page=False):
        result, folder = self.operation({'operation': 'scene', **({'sheetMode': 'single'} if single_page else {})})
        value = json.loads((folder/'scene.json').read_text(encoding='utf-8'))
        if (value.get('format') != 'XDTrace.CadSourceScene' or value.get('version') != 1 or
                value.get('coordinateSystem') != 'cad-world-y-up-v1' or
                value.get('sourceSha256') != result.get('processedSourceSha256', self.sha256)):
            raise ServiceError('CAD_PROVENANCE', 'CAD 场景与源文件或坐标协议不一致')
        return value, result, folder

    def render(self, box, *, max_side=5000):
        if not 256 <= max_side <= 10000:
            raise ValueError('CAD max_side must be 256..10000')
        x0,y0,x1,y1 = box
        span = max(x1-x0,y1-y0)
        if span <= 0:
            raise ValueError('CAD drawing bounds are empty')
        # Explicit 1.2% padding, square pixels and zero print margins. Every
        # source-coordinate mapping is returned by Recad's checked print plan.
        pad = span*.012
        width,height = x1-x0+2*pad,y1-y0+2*pad
        mm_per_unit = (max_side*25.4/300)/max(width,height)
        print_options = {'paperWidthMm': max(10,width*mm_per_unit),
            'paperHeightMm': max(10,height*mm_per_unit),
            'window': {'min': {'x': x0-pad,'y': y0-pad}, 'max': {'x': x1+pad,'y': y1+pad}},
            'marginsMm': {'left':0,'right':0,'top':0,'bottom':0},
            'rotation':0,'dpi':300,'png':True,'colorMode':'monochrome'}
        return self.operation({'operation':'render','print':print_options})
