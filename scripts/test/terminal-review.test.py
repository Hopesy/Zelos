"""Verify review exports against the real canonical schema and Excel readback."""
import hashlib
import json
from pathlib import Path
import re
import runpy
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'skills/terminal-strip/scripts'))
from build_review import build_review, verify_review_html
from finalize_review import finalize, key, apply_review
from terminal_common import ContractError, load_json, write_json
from export_results import sha256_file

DeliveryTests = runpy.run_path(str(Path(__file__).with_name('terminal-delivery.test.py')))['DeliveryTests']


class HumanReviewTests(unittest.TestCase):
    def setUp(self):
        self.fixture = DeliveryTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.task, self.root = self.fixture.task, self.fixture.root
        self.original = (self.task / 'terminal-result.json').read_bytes()
        self.identity = hashlib.sha256(self.original).hexdigest()
        self.state = {'schema_version': 'terminal-review-1.0', 'bundle_id': hashlib.sha256(self.identity.encode()).hexdigest(),
                      'versions': [self.identity], 'edits': {self.identity: {}}, 'coverage': {}, 'history': []}

    def review(self):
        path = self.root / 'review.json'
        write_json(path, {'state': self.state})
        return path

    def test_offline_page_binds_image_and_result_and_enters_delivery(self):
        path = self.task / 'terminal-review.html'
        build_review([self.task], path, title='</script><script>alert(1)</script>')
        html = path.read_text(encoding='utf-8')
        payload = re.search(r'<script id="review-data" type="application/json">(.*?)</script>', html, re.S)[1]
        self.assertNotIn('</script>', payload)
        bundle = json.loads(payload)
        self.assertEqual(bundle['documents'][0]['id'], self.identity)
        self.assertTrue(bundle['documents'][0]['pages'][0]['image'].startswith('data:image/png;base64,'))
        self.assertNotIn('/*__REVIEW_', html)
        verify_review_html(path, self.identity)
        with self.assertRaises(ContractError):
            verify_review_html(path, 'a' * 64)
        with self.assertRaises(ContractError):
            build_review([self.task], path)
        report = self.fixture.verify()
        self.assertTrue(report['delivery_valid'], report['errors'])
        self.assertIn('terminal-review.html', [f['path'] for f in report['files']])

    def test_manual_changes_generate_literal_excel_without_mutating_source(self):
        result = json.loads(self.original)
        for strip in result['terminal_strips']:
            for row in strip['rows']:
                self.state['edits'][self.identity][key(strip['strip_id'], row['row_id'])] = {
                    'strip_id': strip['strip_id'], 'row_id': row['row_id'], 'fields': {}, 'status': 'confirmed', 'note': ''}
            self.state['coverage'][key(self.identity, strip['strip_id'])] = True
        strip = result['terminal_strips'][0]
        change = self.state['edits'][self.identity][key(strip['strip_id'], strip['rows'][0]['row_id'])]
        change['fields']['left_line'] = '=X1:02'
        change['fields']['function_text'] = '回路功能'
        change['note'] = '人工对照原图更正'
        output = self.root / 'reviewed'
        report = finalize(self.review(), [self.task], output)
        self.assertEqual((self.task / 'terminal-result.json').read_bytes(), self.original)
        revised = load_json(Path(report[0]['files']['result']))
        field = revised['terminal_strips'][0]['rows'][0]['left_line']
        self.assertEqual(field['value'], '=X1:02')
        evidence = next(e for e in revised['evidence'] if e['evidence_id'] == field['evidence_ids'][0])
        self.assertEqual(evidence['source'], 'manual')
        self.assertEqual(evidence['source_response'], 'human-review.json')
        self.assertTrue(revised['validation']['excel_consistent'])
        self.assertEqual(revised['schema_version'], '1.1.0')
        self.assertIn('semantic_fields', revised['provenance']['features'])
        from verify_delivery import verify_delivery
        package = verify_delivery(Path(report[0]['output']))
        self.assertTrue(package['delivery_valid'], package['errors'])
        names = {item['path'] for item in package['files']}
        self.assertIn('raw/pages/page-001.png', names)
        self.assertIn('human-review.json', names)
        self.assertIn('original-terminal-result.json', names)
        self.assertTrue(Path(report[0]['files']['archive']).is_file())
        from openpyxl import load_workbook
        book = load_workbook(report[0]['files']['excel'], data_only=False)
        self.assertEqual(book.worksheets[1]['A2'].value, '=X1:02')
        self.assertEqual(book.worksheets[1]['A2'].data_type, 's')
        book.close()
        with self.assertRaises(ContractError):
            finalize(self.review(), [self.task], output)

    def test_wrong_version_or_invalid_geometry_rejected_before_output(self):
        self.state['versions'] = ['f' * 64]
        output = self.root / 'bad'
        with self.assertRaises(ContractError):
            finalize(self.review(), [self.task], output)
        self.assertFalse(output.exists())
        self.state['versions'] = [self.identity]
        strip = json.loads(self.original)['terminal_strips'][0]
        row = strip['rows'][0]
        self.state['edits'][self.identity][key(strip['strip_id'], row['row_id'])] = {
            'strip_id': strip['strip_id'], 'row_id': row['row_id'], 'status': 'pending', 'fields': {}, 'bbox': [-1, 0, 1, 1]}
        with self.assertRaises(ContractError):
            finalize(self.review(), [self.task], output)
        self.assertFalse(output.exists())

    def test_partial_review_stays_pending_and_add_delete_have_consistent_counts(self):
        result = json.loads(self.original)
        strip = result['terminal_strips'][0]
        row = strip['rows'][0]
        self.state['edits'][self.identity][key(strip['strip_id'], row['row_id'])] = {
            'strip_id': strip['strip_id'], 'row_id': row['row_id'], 'status': 'pending', 'fields': {}, 'deleted': True}
        self.state['edits'][self.identity][key(strip['strip_id'], 'manual-test')] = {
            'strip_id': strip['strip_id'], 'row_id': 'manual-test', 'status': 'question', 'fields': {'terminal_no': '新增A'},
            'added': {'row_bbox_norm': row['row_bbox_norm']}, 'after_id': row['row_id'], 'note': '待确认左右连接'}
        report = finalize(self.review(), [self.task], self.root / 'partial')
        revised = load_json(Path(report[0]['files']['result']))
        self.assertEqual(revised['result_status'], 'needs_review')
        self.assertEqual(revised['pages'][0]['structured_row_count'], result['pages'][0]['structured_row_count'])
        self.assertNotIn(row['row_id'], [r['row_id'] for s in revised['terminal_strips'] for r in s['rows']])
        self.assertIn('manual-test', [r['row_id'] for s in revised['terminal_strips'] for r in s['rows']])

    def test_connectivity_is_retained_and_rechecked_after_manual_edits(self):
        original = json.loads(self.original)
        strip, row = original['terminal_strips'][0], original['terminal_strips'][0]['rows'][0]
        original['schema_version'] = '1.1.0'
        original['provenance']['features'] = ['connectivity']
        original['validation']['topology_valid'] = True
        original['connection_network'] = {'cables': [], 'conductors': [], 'edges': [], 'needs_review': False, 'review_reasons': [],
            'nodes': [{'node_id': 'port-1', 'node_type': 'terminal_port', 'page': strip['page'], 'point_norm': [.5, .5],
                       'terminal_ref': {'strip_id': strip['strip_id'], 'row_id': row['row_id'], 'side': 'left'},
                       'evidence_ids': row['terminal_no']['evidence_ids'], 'needs_review': False, 'review_reasons': []}]}
        change = {'strip_id': strip['strip_id'], 'row_id': row['row_id'], 'status': 'confirmed', 'fields': {'left_line': 'manual'}}
        changes = {key(strip['strip_id'], row['row_id']): change}
        revised = apply_review(original, changes, {}, self.identity)
        self.assertEqual(revised['connection_network']['nodes'], original['connection_network']['nodes'])
        self.assertTrue(revised['connection_network']['needs_review'])
        self.assertTrue(revised['validation']['topology_valid'])
        change['deleted'] = True
        with self.assertRaises(ContractError):
            apply_review(original, changes, {}, self.identity)
        change['deleted'] = False
        original['connection_network']['nodes'][0]['terminal_ref']['row_id'] = 'missing-row'
        with self.assertRaises(ContractError):
            apply_review(original, changes, {}, self.identity)


if __name__ == '__main__':
    unittest.main()
