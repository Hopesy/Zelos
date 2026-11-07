"""Real published workers against independent PDF and DXF fixtures."""
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
RUNTIME = Path(os.environ.get('ZELOS_DIGITIZE_TEST_RUNTIME', ROOT / 'skills/digitize-drawing/runtime'))
sys.path[:0] = [str(RUNTIME / 'engine/scripts'), str(RUNTIME / 'engine/app-scripts')]
from pdf_input import inspect, rasterize, verify_page
from recad_client import RecadClient
from recad_readback import read_snapshot
from mcdesign_geometry import build_document, compare_documents


class Documents(unittest.TestCase):
    def test_pdf_pages_rotation_replay_and_forged_receipts(self):
        import pymupdf
        from PIL import Image
        with tempfile.TemporaryDirectory(prefix='zelos-digitize-documents-') as temporary:
            root = Path(temporary)
            source = root / '两页 原件.pdf'
            with pymupdf.open() as pdf:
                for position in (20, 50):
                    page = pdf.new_page(width=72, height=144)
                    page.draw_rect((10, position, 30, position + 10), fill=(0, 0, 0))
                pdf[1].set_rotation(90)
                pdf.save(source)
            report = inspect(source)
            self.assertEqual(report['pages'], 2)
            first = rasterize(source, root / '1', 1)
            second = rasterize(source, root / '2', 2)
            self.assertEqual((first['width'], first['height']), (300, 600))
            self.assertEqual((second['width'], second['height']), (600, 300))
            self.assertNotEqual(first['pngSha256'], second['pngSha256'])
            with Image.open(root / '1/source.png') as image:
                self.assertLess(image.getpixel((80, 100)), 10)
                self.assertGreater(image.getpixel((80, 200)), 245)
            verify_page(source, root / '1/source.png', 1)
            verify_page(source, root / '2/source.png', 2)
            # The verifier derives pixels from the original, even if all hashes are rewritten.
            with self.assertRaisesRegex(ValueError, 'pixels differ'):
                verify_page(source, root / '1/source.png', 2)
            with self.assertRaisesRegex(RuntimeError, 'page|页'):
                rasterize(source, root / 'invalid', 3)

    def test_published_cad_preserves_groups_terminals_and_native_inserts(self):
        import ezdxf
        for fixture in (ROOT / 'tests/tooling/fixtures/digitize').glob('*.json'):
            with self.subTest(fixture=fixture.name), tempfile.TemporaryDirectory(prefix='zelos-cad-readback-') as temporary:
                root = Path(temporary)
                data = json.loads(fixture.read_text(encoding='utf8'))
                drawing, _ = build_document(data)
                source = root / '带符号 图纸.dxf'
                drawing.saveas(source)
                result = RecadClient().run(source, root / 'readback', {'operation': 'readback'})
                snapshot = json.loads((root / 'readback/readback.json').read_text(encoding='utf8'))
                actual, mapping = read_snapshot(snapshot)
                compared = compare_documents(ezdxf.readfile(source), actual, entity_map=mapping)
                self.assertTrue(compared['passed'], compared)
                self.assertEqual(result['modelEntityCount'], len(drawing.modelspace()))
                job = json.loads((root / 'readback/service-job.json').read_text(encoding='utf8'))
                self.assertEqual(job['execution'], 'zelos-recad/public-worker')
                self.assertEqual(job['status'], 'succeeded')
                self.assertFalse(list((root / 'readback').glob('.cad-worker-*')))
                self.assertFalse((root / 'readback/engine-request.json').exists())

    def test_cad_input_print_and_repdf_pixels(self):
        import ezdxf
        import cad_input
        with tempfile.TemporaryDirectory(prefix='zelos-cad-print-') as temporary:
            root = Path(temporary)
            source = root / '三条线.dxf'
            drawing = ezdxf.new('R2018')
            for y in (10, 30, 50):
                drawing.modelspace().add_line((10, y), (90, y))
            drawing.saveas(source)
            output = root / 'prepared'
            inspected = cad_input.inspect(source, output, RUNTIME / 'engine', None)
            self.assertEqual(inspected['modelEntityCount'], 3)
            plan = {'format': 'XDTrace.CadPrintDecision/1', 'sourceSha256': cad_input.sha(source),
                    'inspectionSha256': cad_input.sha(output / 'inspection.json'), 'printBasis': 'Three independently authored parallel lines',
                    'print': {'window': {'min': {'x': 0, 'y': 0}, 'max': {'x': 100, 'y': 60}},
                              'paperWidthMm': 100, 'paperHeightMm': 60,
                              'marginsMm': dict(left=0, right=0, top=0, bottom=0),
                              'scale': {'mode': 'fixed', 'mmPerDrawingUnit': 1, 'denominator': 1},
                              'colorMode': 'monochrome', 'dpi': 300, 'png': True}}
            decision = root / 'plan.json'
            decision.write_text(json.dumps(plan), encoding='utf8')
            receipt = cad_input.convert(source, output, RUNTIME / 'engine', None, plan=decision)
            self.assertEqual(receipt['status'], 'converted')
            self.assertEqual(receipt['image']['colorMode'], 'grayscale')
            verify_page(output / 'source.pdf', output / 'source.png', 1)
            self.assertTrue((output / 'review/scan.json').is_file())


if __name__ == '__main__':
    unittest.main()
