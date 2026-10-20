"""Exercise portable delivery with real renderer/exporter output and broken files."""
import json
from pathlib import Path
import re
import shutil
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
from export_results import export_results, connection_position
from draw_layout import draw_layout
from draw_evidence import draw_evidence
from terminal_common import ContractError, load_json, write_json
from verify_delivery import verify_delivery, package_delivery, artifact_path
from connection_network import validate_conductor_labels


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

    def test_replacing_page_or_crop_keeps_old_visual_evidence_invalid(self):
        page = self.task / 'raw/pages/page-001.png'
        with Image.open(page) as image:
            image.putpixel((100, 100), (0, 0, 0))
            image.save(page)
        report = self.verify()
        self.assertFalse(report['delivery_valid'])
        self.assertIn('裁图像素与当前整页不一致', str(report['errors']))
        crop_regions(self.task / 'manifest.json', self.task / 'layout.json')
        self.assertTrue(self.verify()['delivery_valid'])
        crops = load_json(self.task / 'crop-manifest.json')
        tile_path = self.task / crops['regions'][0]['tiles'][0]['image']
        with Image.open(tile_path) as image:
            image.putpixel((110, 110), (0, 0, 0))
            image.save(tile_path)
        self.assertIn('裁图像素与当前整页不一致', str(self.verify()['errors']))

    def test_required_topology_cannot_pass_as_row_only(self):
        report = self.verify(require_connectivity=True)
        self.assertFalse(report['delivery_valid'])
        self.assertIn('connection_network', str(report['errors']))

    def test_v11_excel_keeps_xdterminal_columns_and_connectivity_sheets(self):
        result = load_json(self.task / 'terminal-result.json')
        strip = result['terminal_strips'][0]
        row = strip['rows'][0]
        evidence_id = row['terminal_no']['evidence_ids'][0]

        def field(value):
            return {
                'value': value,
                'confidence': 0.99,
                'evidence_ids': [evidence_id],
                'candidates': [],
                'needs_review': False,
                'review_reasons': [],
            }

        # Exercise literal drawing identifiers and a genuine terminal-to-cable edge.
        row['left_line'] = field('=F10-X0(AC):2')
        row['right_line'] = {
            'value': None,
            'confidence': None,
            'evidence_ids': [],
            'candidates': [],
            'needs_review': False,
            'review_reasons': [],
        }
        strip_id = strip['strip_id']
        row_id = row['row_id']
        page = strip['page']
        result['schema_version'] = '1.1.0'
        result['provenance']['features'] = ['semantic_fields', 'connectivity']
        result['validation']['topology_valid'] = True
        result['connection_network'] = {
            'cables': [{
                'cable_id': 'cable-01', 'page': page, 'label': field('CBL-01'),
                'remote_destination': field('至保护柜A'),
                'route_polylines_norm': [[[0.10, 0.20], [0.80, 0.20]]],
                'conductor_ids': ['conductor-01'], 'evidence_ids': [evidence_id],
                'confidence': 0.99, 'needs_review': False, 'review_reasons': [],
            }],
            'conductors': [{
                'conductor_id': 'conductor-01', 'cable_id': 'cable-01',
                'label': field('+CORE1'), 'evidence_ids': [evidence_id],
                'confidence': 0.99, 'needs_review': False, 'review_reasons': [],
            }],
            'nodes': [
                {
                    'node_id': 'terminal-01', 'node_type': 'terminal_port', 'page': page,
                    'point_norm': [0.40, 0.20],
                    'terminal_ref': {'strip_id': strip_id, 'row_id': row_id, 'side': 'left'},
                    'cable_id': 'cable-01', 'conductor_id': 'conductor-01',
                    'confidence': 0.99, 'evidence_ids': [evidence_id],
                    'needs_review': False, 'review_reasons': [],
                },
                {
                    'node_id': 'tap-01', 'node_type': 'cable_tap', 'page': page,
                    'point_norm': [0.10, 0.20], 'cable_id': 'cable-01',
                    'conductor_id': 'conductor-01', 'confidence': 0.99,
                    'evidence_ids': [evidence_id], 'needs_review': False, 'review_reasons': [],
                },
                {
                    'node_id': 'remote-01', 'node_type': 'remote_endpoint', 'page': page,
                    'point_norm': [0.10, 0.20], 'cable_id': 'cable-01',
                    'confidence': 0.99, 'evidence_ids': [evidence_id],
                    'needs_review': False, 'review_reasons': [],
                },
            ],
            'edges': [{
                'edge_id': 'edge-01', 'edge_type': 'core_branch',
                'from_node_id': 'tap-01', 'to_node_id': 'terminal-01', 'page': page,
                'polyline_norm': [[0.10, 0.20], [0.40, 0.20]],
                'cable_id': 'cable-01', 'conductor_id': 'conductor-01',
                'evidence_ids': [evidence_id], 'confidence': 0.99,
                'needs_review': False, 'review_reasons': [],
            }],
            'needs_review': False, 'review_reasons': [],
        }
        draft = self.root / 'connectivity-draft.json'
        write_json(draft, result)
        output_dir = self.root / 'connectivity-output'
        shutil.copytree(self.task, output_dir)
        connection_image = output_dir / 'raw/connection-views/fixture.png'
        connection_image.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(output_dir / 'raw/pages/page-001.png', connection_image)
        connection_manifest = {'views': [{'view_id': 'fixture-detail', 'requires_response': True,
                                          'image': 'raw/connection-views/fixture.png'}]}
        write_json(output_dir / 'connection-view-manifest.json', connection_manifest)
        write_json(output_dir / 'raw/topology-responses/fixture.json', {})
        export_results(draft, output_dir)

        exported = load_json(output_dir / 'terminal-result.json')
        self.assertTrue(exported['validation']['excel_consistent'])
        workbook = load_workbook(output_dir / 'terminal-result.xlsx', data_only=False)
        self.addCleanup(workbook.close)
        strip_sheet = workbook[strip['strip_name']['value']]
        self.assertEqual(
            [cell.value for cell in strip_sheet[1]],
            ['左侧连接线', '端子号', '右侧连接线', '短接', '序号', '行ID', '状态', '复核原因', '功能说明',
             '直接电缆', '直接芯线', '连接位置', '远端去向', '连接说明'],
        )
        self.assertEqual(strip_sheet['A2'].value, '=F10-X0(AC):2')
        self.assertEqual(strip_sheet['A2'].data_type, 's')
        self.assertIsNone(strip_sheet['C2'].value)
        self.assertEqual(strip_sheet['J2'].value, 'CBL-01')
        self.assertEqual(strip_sheet['K2'].value, '+CORE1')
        self.assertEqual(strip_sheet['L2'].value, '左')
        self.assertEqual(strip_sheet['M2'].value, '至保护柜A')
        self.assertIn('直接连接', strip_sheet['N2'].value)
        for column in ('E', 'F', 'H'):
            self.assertTrue(strip_sheet.column_dimensions[column].hidden)
        self.assertEqual(strip_sheet.page_setup.orientation, 'landscape')
        self.assertEqual(strip_sheet.page_setup.fitToWidth, 1)
        self.assertTrue(strip_sheet.sheet_properties.pageSetUpPr.fitToPage)
        self.assertEqual(
            workbook.sheetnames,
            ['识别概览', strip['strip_name']['value'], '电缆清单', '连接拓扑', '人工复核'],
        )
        self.assertEqual(
            [cell.value for cell in workbook['电缆清单'][1]],
            ['电缆ID', '电缆编号', '远端去向', '导体数', '页码', '状态', '复核原因', '证据ID'],
        )
        self.assertEqual(
            [cell.value for cell in workbook['连接拓扑'][1]],
            ['边ID', '边类型', '电缆编号', '导体标识', '起点', '终点', '端子排ID', '行ID', '端子号', '侧别',
             '远端去向', '状态', '复核原因', '证据ID'],
        )
        self.assertTrue(verify_delivery(output_dir, source=self.source, require_connectivity=True)['delivery_valid'])
        self.assertIn('缺少宿主连接视图查看回执', str(verify_delivery(
            output_dir, source=self.source, require_connectivity=True, visual_hashes=[])['errors']))
        viewed_hash = sha256_file(connection_image)
        self.assertTrue(verify_delivery(output_dir, source=self.source, require_connectivity=True,
                                      visual_hashes=[viewed_hash])['delivery_valid'])
        with Image.open(connection_image) as image:
            image.putpixel((10, 10), (0, 0, 0))
            image.save(connection_image)
        self.assertIn('缺少宿主连接视图查看回执', str(verify_delivery(
            output_dir, source=self.source, require_connectivity=True, visual_hashes=[viewed_hash])['errors']))
        write_json(output_dir / 'connection-view-manifest.json', {'views': []})
        self.assertIn('缺少必需连接视图', str(verify_delivery(
            output_dir, source=self.source, require_connectivity=True)['errors']))
        write_json(output_dir / 'connection-view-manifest.json', connection_manifest)
        # The observed 021 failure passed schema/Excel checks with a generated row ID as a core.
        result['connection_network']['conductors'][0]['label']['value'] = 'p001-r002-row-0004'
        write_json(draft, result)
        export_results(draft, output_dir)
        self.assertIn('CONDUCTOR_LABEL_INTERNAL_ID', str(verify_delivery(
            output_dir, source=self.source, require_connectivity=True)['errors']))
        result['connection_network']['conductors'][0]['label']['value'] = '+CORE1'
        # A recognized cable list alone leaves the terminal-to-core work unfinished.
        result['connection_network']['edges'] = []
        write_json(draft, result)
        export_results(draft, output_dir)
        self.assertIn('缺少端子到芯线的直接连接', str(verify_delivery(
            output_dir, source=self.source, require_connectivity=True)['errors']))

    def test_core_labels_allow_drawing_identifiers_and_unreadable_values(self):
        for label in ('1', '12A', '+CORE1', 'PE', 'R1+', None):
            self.assertEqual(validate_conductor_labels({'conductors': [{'label': {'value': label}}]}), [])

    def test_connection_position_uses_page_geometry_instead_of_business_side(self):
        row = {'terminal_no': {'evidence_ids': ['number']}}
        evidence = {'number': {'page': 1, 'coordinate_space': 'page_normalized',
                               'bbox_norm': [.45, .45, .55, .55]}}
        for orientation, point, expected in [
            ('vertical', [.3, .5], '左'), ('vertical', [.7, .5], '右'),
            ('horizontal', [.5, .3], '上'), ('horizontal', [.5, .7], '下'),
        ]:
            for business_side in ('left', 'right'):
                node = {'page': 1, 'point_norm': point, 'terminal_ref': {'side': business_side}}
                self.assertEqual(connection_position(orientation, node, row, evidence), expected)
        node = {'page': 1, 'point_norm': [.5, .5]}
        self.assertEqual(connection_position('vertical', node, row, evidence), '')
        node['point_norm'] = [.3, .5]
        self.assertEqual(connection_position('unknown', node, row, evidence), '')
        self.assertEqual(connection_position('vertical', node, row, {}), '')
        node['page'] = 2
        self.assertEqual(connection_position('vertical', node, row, evidence), '')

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
