"""Actual Pi MCP bridge, conversion projection, and independent original evidence."""
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'skills/terminal-strip/scripts'))
os.environ.setdefault('ZELOS_CAD_MCP_BRIDGE', str(ROOT/'apps/server/src/cad-mcp.mjs'))
from drawing_conversion.pipeline import convert_directory
from prepare_pages import sha256_file
from verify_project_delivery import cad_source_inventory


class CadMcpTests(unittest.TestCase):
    def test_conversion_and_host_reparse_preserve_native_text_pixels_and_layouts(self):
        with tempfile.TemporaryDirectory(prefix='CAD 中文 ') as temporary:
            root = Path(temporary)
            source = root/'source'; source.mkdir()
            drawing = source/'原图.dwg'
            shutil.copyfile(ROOT/'tests/tooling/fixtures/release-probe.dwg', drawing)
            output = root/'conversion'
            result = convert_directory(source, output, max_side=1200, progress=lambda _: None)
            record = result['files'][0]
            self.assertEqual(record['status'], 'converted', record.get('error'))
            self.assertEqual(record['rendering']['converter'], 'dwg-mcp/0.2.3')
            evidence = cad_source_inventory(drawing, max_side=1200)
            pages = [page for layout in evidence['layouts'] for page in layout['pages']]
            self.assertEqual(len(record['pages']), len(pages))
            self.assertEqual(evidence['diagnostics'], [])
            for actual, host in zip(record['pages'], pages):
                folder = output/record['artifacts']
                self.assertEqual(sha256_file(folder/actual['image']), host['imageSha256'])
                self.assertEqual(sha256_file(folder/actual['svg']), host['svgSha256'])
                self.assertEqual(sha256_file(folder/actual['pdf']), actual['pdf_sha256'])
                words = json.loads((folder/actual['native_text']).read_text(encoding='utf-8'))['native_text']
                self.assertTrue(any(word['text'] == 'Zelos release probe' for word in words))
                self.assertTrue(all(word['bounds_source'] == 'svg-font-size-estimate' for word in words))
                self.assertTrue(all(0 <= x <= host['width'] and 0 <= y <= host['height']
                                    for word in words for x, y in word['polygon']))


if __name__ == '__main__':
    unittest.main()
