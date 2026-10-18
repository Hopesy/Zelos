"""A rendered CAD preview must not hide failed coverage before dispatch."""
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).parents[2] / 'skills/terminal-strip/scripts'))
from drawing_conversion.readiness import conversion_readiness
from drawing_conversion.report import report


class ConversionPreflightTests(unittest.TestCase):
    def test_clean_conversion_is_not_delivery_acceptance(self):
        result = conversion_readiness({'pages': [{'page': 1, 'issues': []}]})
        self.assertEqual(result['status'], 'conversion_available')
        self.assertFalse(result['delivery_validated'])

    def test_global_warnings_and_skipped_empty_layout_remain_visible(self):
        record = {'status': 'converted', 'source_relative_path': 'drawing<1>.dwg',
                  'parser_warnings': ['Unknown <ENTITY>'],
                  'skipped_layouts': [{'layout': '布局1', 'viewport_count': 2}], 'pages': []}
        result = conversion_readiness(record)
        self.assertEqual([b['code'] for b in result['blockers']], ['parser-warnings', 'skipped-layouts'])
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            report(root, {'files': [record], 'summary': {}})
            rendered = (root / 'report.html').read_text(encoding='utf-8')
            self.assertIn('交付前必须核对', rendered)
            self.assertIn('未渲染布局：布局1', rendered)
            self.assertIn('Unknown &lt;ENTITY&gt;', rendered)
            self.assertNotIn('drawing<1>.dwg', rendered)

    def test_page_issue_identifies_affected_page(self):
        result = conversion_readiness({'source_relative_path': 'source.dwg',
            'pages': [{'page': 1, 'issues': []}, {'page': 2, 'issues': ['dynamic-block']}]})
        self.assertEqual(result['status'], 'review_required')
        self.assertEqual(result['blockers'][0]['pages'], [2])

    def test_scanned_pdf_is_not_blocked_for_having_no_native_text(self):
        result = conversion_readiness({'source_relative_path': 'scan.pdf',
            'pages': [{'page': 1, 'issues': ['no-native-text']}]})
        self.assertEqual(result['status'], 'conversion_available')
        self.assertEqual(result['blockers'], [])


if __name__ == '__main__':
    unittest.main()
