"""Host project gate: real exporter output, source identity and page coverage."""
import json
from pathlib import Path
import runpy
import shutil
import sys
import unittest
from unittest.mock import patch

DeliveryTests = runpy.run_path(str(Path(__file__).with_name('terminal-delivery.test.py')))['DeliveryTests']
from verify_project_delivery import verify_project_delivery
from terminal_common import ContractError
from prepare_pages import sha256_file
from pypdf import PdfWriter
from PIL import Image


class ProjectDeliveryTests(unittest.TestCase):
    def setUp(self):
        self.fixture = DeliveryTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.root = self.fixture.root
        self.request = {'directory': 'task', 'sourcePath': self.fixture.source.name,
                        'sha256': sha256_file(self.fixture.source), 'bytes': self.fixture.source.stat().st_size}

    def test_host_rechecks_files_and_preserves_full_inventory(self):
        report = verify_project_delivery(self.root, self.request)
        self.assertTrue(report['delivery_valid'], report['errors'])
        self.assertFalse(report['recognition_accuracy_verified'])
        paths = {file['path'] for file in report['files']}
        self.assertIn('task/raw/model-responses/p001-r001-tile-001.json', paths)
        self.assertIn(self.fixture.source.name, paths)
        (self.fixture.task / 'evidence/page-001-annotated.png').unlink()
        self.assertFalse(verify_project_delivery(self.root, self.request)['delivery_valid'])

    def test_modified_original_and_path_escape_are_rejected(self):
        with self.assertRaises(ContractError):
            verify_project_delivery(self.root, {**self.request, 'sha256': 'f' * 64})
        with self.assertRaises(ContractError):
            verify_project_delivery(self.root, {**self.request, 'directory': '../outside'})

    def test_three_page_pdf_cannot_be_delivered_as_one_page(self):
        source = self.root / 'three.pdf'
        writer = PdfWriter()
        for _ in range(3):
            writer.add_blank_page(width=300, height=300)
        writer.write(source)
        report = verify_project_delivery(self.root, {**self.request, 'sourcePath': source.name,
            'sha256': sha256_file(source), 'bytes': source.stat().st_size})
        self.assertFalse(report['delivery_valid'])
        self.assertIn('结果页数与实际原始 PDF 页数不一致', report['errors'])

    def test_cad_needs_conversion_evidence(self):
        source = self.root / 'drawing.dwg'
        source.write_bytes(b'dwg fixture')
        with self.assertRaisesRegex(ContractError, '转换 manifest'):
            verify_project_delivery(self.root, {**self.request, 'sourcePath': source.name,
                'sha256': sha256_file(source), 'bytes': source.stat().st_size})

    @patch('verify_project_delivery.cad_source_inventory', return_value={'parserSha256': '0' * 64,
        'layouts': [{'name': 'Model', 'entityCount': 1, 'viewportCount': 0, 'paperSpace': False}]})
    def test_cad_conversion_inventory_and_page_pixels_are_checked(self, inventory):
        # This fixture tests conversion evidence, not a CAD parser or geometry.
        source = self.root / 'drawing.dwg'
        source.write_bytes(b'dwg fixture')
        converted = self.root / 'converted'
        converted.mkdir()
        shutil.copyfile(self.fixture.task / 'raw/pages/page-001.png', converted / 'page.png')
        writer = PdfWriter()
        writer.add_blank_page(width=600, height=700)
        writer.write(converted / 'page.pdf')
        record = {'sha256': sha256_file(source), 'status': 'converted', 'artifacts': 'converted',
                  'pages': [{'page': 1, 'layout': 'Model', 'image': 'page.png',
                             'pdf': 'page.pdf', 'pdf_sha256': sha256_file(converted / 'page.pdf')}]}
        manifest = self.root / 'conversion.json'
        manifest.write_text(json.dumps({'files': [record]}), encoding='utf-8')
        request = {**self.request, 'sourcePath': source.name, 'sha256': sha256_file(source),
                   'bytes': source.stat().st_size, 'recognitionInput': self.fixture.source.name,
                   'conversionManifest': manifest.name}
        report = verify_project_delivery(self.root, request)
        self.assertTrue(report['delivery_valid'], report['errors'])
        self.assertEqual(report['scope']['coverageBasis'], 'host-cad-parse-and-conversion-pages')
        inventory.return_value['layouts'].append({'name': 'MissingSheet', 'entityCount': 1, 'viewportCount': 0, 'paperSpace': True})
        self.assertIn('CAD 转换布局与宿主独立解析原件的布局全集不一致', verify_project_delivery(self.root, request)['errors'])
        inventory.return_value['layouts'].pop()
        record['skipped_layouts'] = ['Sheet2']
        manifest.write_text(json.dumps({'files': [record]}), encoding='utf-8')
        self.assertFalse(verify_project_delivery(self.root, request)['delivery_valid'])
        del record['skipped_layouts']
        manifest.write_text(json.dumps({'files': [record]}), encoding='utf-8')
        Image.new('RGB', (600, 700), 'black').save(converted / 'page.png')
        self.assertIn('识别页图与 CAD 转换整页像素不一致', verify_project_delivery(self.root, request)['errors'])


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--fixture':
        fixture = DeliveryTests()
        fixture.setUp()
        try:
            shutil.copytree(fixture.root, Path(sys.argv[2]), dirs_exist_ok=True)
        finally:
            fixture.doCleanups()
    else:
        unittest.main()
