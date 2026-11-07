"""Standalone RePDF client using the public document-service HTTP contract."""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path
import tempfile
import uuid
from document_service_client import (DocumentServiceClient, ServiceError, INPUT_BYTES,
    filesystem_path, sha256_file, atomic_json, operation_lock)

def pdf_backend(explicit=None):
    backend = explicit or os.getenv('XDTERMINAL_PDF_BACKEND') or 'repdf'
    if backend not in ('legacy', 'repdf'):
        raise ValueError('PDF backend must be legacy or repdf')
    return backend


class RePDFClient(DocumentServiceClient):
    service_kind = 'repdf'
    result_format = 'XDTrace.RepdfResult'

    def __init__(self, url=None, token=None, *, timeout=180, cancelled=None):
        super().__init__(url or os.getenv('REPDF_URL') or os.getenv('XDTERMINAL_REPDF_URL') or
            os.getenv('XDTRACE_REPDF_URL') or 'http://127.0.0.1:18772',
            token if token is not None else (os.getenv('REPDF_TOKEN') or os.getenv('XDTERMINAL_REPDF_TOKEN') or
            os.getenv('XDTRACE_REPDF_TOKEN') or ''), timeout=timeout, cancelled=cancelled)

    def capabilities(self, operations=()):
        value = self._request('GET', '/v1/capabilities')
        if (value.get('format') != 'XDTrace.RepdfCapabilities' or value.get('ready') is not True or
                any(op not in value.get('operations', []) for op in operations)):
            raise ServiceError('PDF_SERVICE_NOT_READY', 'RePDF 未就绪或缺少所需操作')
        return value

    def submit(self, source, request, state, receipt, deadline):
        document_id = self.document(source, receipt.parent.parent, state['sourceSha256'], deadline)
        return self._request('POST', '/v1/documents/' + document_id + '/jobs', body=request,
            headers={'x-repdf-job-id': state['id'], 'x-repdf-owner': state['owner']}, deadline=deadline)



class PDFDocument:
    """Service document used by standalone Skill and application adapters."""
    def __init__(self, source, *, cache=None, client=None):
        self.source = Path(source).resolve()
        self.client = client or RePDFClient()
        if not 0 < self.source.stat().st_size <= INPUT_BYTES:
            raise ServiceError('INPUT_SIZE', '每个 PDF 源文件最大 200 MiB')
        self.sha256 = sha256_file(self.source)
        self.capabilities = self.client.capabilities(['inspect', 'page-evidence', 'prepare'])
        if (self.capabilities.get('documentUploads', {}).get('version') != 1 or
                self.capabilities.get('evidenceVersion', 0) < 3):
            raise ServiceError('PDF_SERVICE_CAPABILITY', 'RePDF 需要文档上传协议 1 和页面证据版本 3')
        scope = json.dumps([self.client.url, hashlib.sha256(self.client.token.encode()).hexdigest(),
                            self.capabilities.get('version'), self.capabilities.get('engine'), self.capabilities.get('evidenceVersion')], sort_keys=True)
        namespace = hashlib.sha256((scope+self.sha256).encode()).hexdigest()
        self.root = filesystem_path(Path(cache or os.getenv('REPDF_CACHE_DIR') or Path(tempfile.gettempdir())/'xd-document-services') / namespace[:24])
        self.inspection = self.operation({'operation': 'inspect'})[0]['inspection']
        if self.inspection['encrypted']:
            raise ServiceError('PDF_ENCRYPTED', 'PDF 已加密，请先解密后上传')
        self.page_count = self.inspection['pages']

    def operation(self, request):
        key = hashlib.sha256(json.dumps(request, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
        folder = self.root / key[:24]
        result = self.client.run(self.source, request, folder, source_sha256=self.sha256)
        return result, folder

    def evidence(self, number, *, dedupe_text=False):
        result, folder = self.operation({'operation': 'page-evidence', 'pages': [number], 'dedupeText': dedupe_text})
        value = json.loads((folder / f'page-{number:03d}-evidence.json').read_text(encoding='utf-8'))
        if value['sourceSha256'] != self.sha256 or value['page'] != number or value['version'] != 1:
            raise ServiceError('PDF_PROVENANCE', 'PDF 页面证据身份不一致')
        return value

    def prepare(self, number, *, dpi=300, max_side=None):
        request = {'operation': 'prepare', 'pages': [number], 'dpi': dpi, 'colorMode': 'rgb'}
        if max_side:
            request['maxSide'] = max_side
        return self.operation(request)

    def render(self, number, *, dpi=300, max_side=None, region=None):
        request = {'operation': 'render', 'pages': [number], 'dpi': dpi, 'colorMode': 'rgb'}
        if max_side:
            request['maxSide'] = max_side
        if region is not None:
            request['region'] = list(region)
        return self.operation(request)

    def pages(self):
        for number in range(1, self.page_count+1):
            yield self.evidence(number)


class EvidencePage:
    """Application compatibility view over versioned service primitives."""
    def __init__(self, evidence):
        self.evidence = evidence
        self.width, self.height = evidence['width'], evidence['height']
        self.rotation = evidence.get('Rotate', 0)
        self.lines, self.rects, self.curves = (evidence[key] for key in ('lines','rects','curves'))
        self.curve_edges = [{**record, 'pts':points,
            'x0':min(p[0] for p in points),'x1':max(p[0] for p in points),
            'top':min(p[1] for p in points),'bottom':max(p[1] for p in points)}
            for record in self.curves for points in record['segments']]

    def extract_words(self, **_options):
        # RePDF's versioned word policy is recorded in the evidence receipt.
        return self.evidence['words']

    def extract_text(self, **_options):
        return self.evidence['text']


class EvidenceDocument:
    def __init__(self, source, evidence_files=None):
        self.document = None if evidence_files else PDFDocument(source)
        self.pages = self
        self.loaded = {}
        if evidence_files:
            source_hash = sha256_file(Path(source))
            self.pages = []
            for number, file in enumerate(evidence_files, start=1):
                value = json.loads(filesystem_path(Path(file)).read_text(encoding='utf-8'))
                if value.get('sourceSha256') != source_hash or value.get('page') != number or value.get('version') != 1:
                    raise ServiceError('PDF_PROVENANCE', 'MCP 页面证据与单页原件身份不一致')
                self.pages.append(EvidencePage(value))

    def __len__(self):
        if self.document is None:
            return len(self.pages)
        return self.document.page_count

    def __getitem__(self, index):
        if self.document is None:
            return self.pages[index]
        if not 0 <= index < len(self):
            raise IndexError(index)
        if index not in self.loaded:
            self.loaded[index] = EvidencePage(self.document.evidence(index+1))
        return self.loaded[index]

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        self.loaded.clear()


def open_pdf(source, evidence_files=None):
    if evidence_files:
        return EvidenceDocument(source, evidence_files)
    if pdf_backend() == 'repdf':
        return EvidenceDocument(source)
    import pdfplumber
    return pdfplumber.open(source)


def pdf_page_count(source):
    if pdf_backend() == 'repdf':
        return PDFDocument(source).page_count
    from pypdf import PdfReader
    return len(PdfReader(source).pages)
