"""Exercise portable delivery with real renderer/exporter output and broken files."""
import json
from pathlib import Path
import re
import sys
import tempfile
import unittest
import zipfile

from PIL import Image
from openpyxl import load_workbook

SKILL = Path(__file__).resolve().parents[2] / 'skills/terminal-strip'
sys.path.insert(0, str(SKILL / 'scripts'))
from prepare_pages import prepare_pages, sha256_file
from crop_terminal_regions import crop_regions
from merge_and_validate import merge_and_validate
from export_results import export_results
from draw_layout import draw_layout
from draw_evidence import draw_evidence
from terminal_common import ContractError, load_json, write_json
from verify_delivery import verify_delivery, package_delivery, artifact_path


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='zelos-delivery-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.source = self.root / '图纸.png'
        Image.new('RGB', (600, 700), 'white').save(self.source)
        self.task = self.root / 'task'
        manifest = prepare_pages(self.source, self.task)
        layout = self.task / 'layout.json'
        write_json(layout, {'schema_version': '1.0.0', 'pages': [{
            'page': 1, 'page_kind': 'terminal_drawing', 'page_kind_confidence': .99,
            'layout_orientation': 'vertical', 'dominant_text_direction': 'horizontal',
            'detected_text_box_count': 3, 'terminal_regions': [{
                'region_id': 'p001-r001', 'bbox_norm': [0, 0, 1, 1],
                'orientation': 'vertical', 'order_direction': 'top_to_bottom',
                'confidence': .99, 'needs_review': False, 'review_reasons': [],
            }],
        }]})
        crop = crop_regions(manifest, layout)
        example = (SKILL / 'references/examples.md').read_text(encoding='utf-8')
        response = json.loads(re.search(r'```json\n(.*?)\n```', example, re.S)[1])
        response_path = self.task / 'raw/model-responses/p001-r001-tile-001.json'
        write_json(response_path, response)
        draft = merge_and_validate(manifest, layout, crop, [response_path], model_name='test-fixture')
        export_results(draft)
        draw_layout(manifest, layout)
        draw_evidence(manifest, self.task / 'terminal-result.json')

    def verify(self, **kwargs):
        return verify_delivery(self.task, source=self.source, **kwargs)

    def test_package_preserves_paths_and_bytes_without_claiming_accuracy(self):
        report = self.verify()
        self.assertTrue(report['delivery_valid'], report['errors'])
        self.assertTrue(report['source_verified'])
        self.assertFalse(report['recognition_accuracy_verified'])
        before = sha256_file(self.task / 'terminal-result.json')
        archive = self.root / '成果.zip'
        package_delivery(self.task, archive, report)
        with zipfile.ZipFile(archive) as bundle:
            self.assertIn('raw/pages/page-001.png', bundle.namelist())
            self.assertIn('evidence/page-001-annotated.png', bundle.namelist())
            self.assertIn('terminal-result.xlsx', bundle.namelist())
            for entry in report['files']:
                self.assertEqual(bundle.read(entry['path']), (self.task / entry['path']).read_bytes())
        self.assertEqual(before, sha256_file(self.task / 'terminal-result.json'))
        with self.assertRaises(ContractError):
            package_delivery(self.task, archive, report)

    def test_missing_evidence_and_stale_review_block_delivery(self):
        (self.task / 'evidence/page-001-annotated.png').unlink()
        report = self.verify()
        self.assertFalse(report['delivery_valid'])
        self.assertIn('page-001-annotated.png', str(report['errors']))
        with self.assertRaises(ContractError):
            package_delivery(self.task, self.root / 'bad.zip', report)
        draw_evidence(self.task / 'manifest.json', self.task / 'terminal-result.json')
        queue = load_json(self.task / 'review-queue.json')
        queue['result_json_sha256'] = '0' * 64
        write_json(self.task / 'review-queue.json', queue)
        self.assertFalse(self.verify()['delivery_valid'])

    def test_changed_workbook_is_rejected(self):
        path = self.task / 'terminal-result.xlsx'
        workbook = load_workbook(path)
        workbook.worksheets[1]['B2'] = 'wrong-terminal'
        workbook.save(path)
        workbook.close()
        report = self.verify()
        self.assertFalse(report['delivery_valid'])
        self.assertIn('内容不一致', str(report['errors']))

    def test_required_topology_cannot_pass_as_row_only(self):
        report = self.verify(require_connectivity=True)
        self.assertFalse(report['delivery_valid'])
        self.assertIn('connection_network', str(report['errors']))

    def test_changed_overview_is_rejected(self):
        path = self.task / 'terminal-result.xlsx'
        workbook = load_workbook(path)
        workbook.worksheets[0]['D2'] = 'wrong-strip'
        workbook.save(path)
        workbook.close()
        self.assertFalse(self.verify()['delivery_valid'])

    def test_changed_file_cannot_leave_partial_archive(self):
        report = self.verify()
        self.assertTrue(report['delivery_valid'], report['errors'])
        (self.task / 'recognition-report.md').write_text('changed', encoding='utf-8')
        archive = self.root / 'changed.zip'
        with self.assertRaises(ContractError):
            package_delivery(self.task, archive, report)
        self.assertFalse(archive.exists())

    def test_missing_page_and_external_reference_are_rejected(self):
        manifest = load_json(self.task / 'manifest.json')
        manifest['pages'][0]['page_image'] = '../图纸.png'
        write_json(self.task / 'manifest.json', manifest)
        self.assertFalse(self.verify()['delivery_valid'])
        for value in ('../图纸.png', 'C:/private.png', '/private.png', '..\\private.png'):
            with self.assertRaises(ContractError):
                artifact_path(self.task, value)

    def test_input_hash_mismatch_blocks_delivery(self):
        self.source.write_bytes(b'changed source')
        report = self.verify()
        self.assertFalse(report['delivery_valid'])
        self.assertFalse(report['source_verified'])


if __name__ == '__main__':
    unittest.main()
