"""Exercise real rendering, native-text indexing, pagination, and transforms."""
import importlib.util
import tempfile
import sys
import unittest
from unittest.mock import patch
from argparse import Namespace
from pathlib import Path

from PIL import Image
from pypdf import PdfWriter
from pypdf.generic import NameObject, DictionaryObject, DecodedStreamObject

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / 'skills/terminal-strip/scripts/inspect_drawing.py'
sys.path.insert(0, str(SCRIPT.parent))
spec = importlib.util.spec_from_file_location('inspect_drawing', SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class InspectionTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.source = self.root / 'input.pdf'
        writer = PdfWriter()
        for rotation in [0, 90, 180, 270]:
            page = writer.add_blank_page(width=400, height=600)
            page[NameObject('/Resources')] = DictionaryObject({NameObject('/Font'): DictionaryObject({NameObject('/F1'): DictionaryObject({
                NameObject('/Type'): NameObject('/Font'), NameObject('/Subtype'): NameObject('/Type1'), NameObject('/BaseFont'): NameObject('/Helvetica')})})})
            stream = DecodedStreamObject()
            stream.set_data(b'1 0 0 rg 40 420 120 120 re f\n0 0 0 rg BT /F1 16 Tf 40 550 Td (CABINET-XT1) Tj ET\n')
            page[NameObject('/Contents')] = writer._add_object(stream)
            page.rotate(rotation)
        with self.source.open('wb') as stream:
            writer.write(stream)

    def tearDown(self):
        self.temp.cleanup()

    def test_rotated_pdf_and_search_boxes_agree_with_pixels(self):
        result = module.index(Namespace(source=self.source, conversion_manifest=None, output=self.root / 'index'))
        self.assertEqual(result['pages'], 4)
        args = Namespace(index=Path(result['index']), query='CABINET', source_id=None, page=None, bbox=None, offset=0, limit=2)
        found = module.search(args)
        self.assertEqual(found['total'], 4)
        self.assertEqual(found['next_offset'], 2)
        args.offset = 2
        self.assertIsNone(module.search(args)['next_offset'])
        args.limit = 200; args.offset = 0
        for match in module.search(args)['matches']:
            b = match['bbox_norm']
            meta = module.view(Namespace(source=self.source, output=self.root / f"p{match['page']}.png", page=match['page'],
                              bbox=b, dpi=150, max_side=1000, rotate=0, reason='verify native text matches rendered location'))
            with Image.open(meta['image']) as image:
                dark = sum(1 for r, g, b in image.getdata() if max(r, g, b) < 150)
                self.assertGreater(dark, image.width * image.height * .025)
            self.assertEqual(meta['source_sha256'], module.digest(self.source))

    def test_raster_rotation_inverse_mapping(self):
        image = Image.new('RGB', (1000, 800), 'white')
        # Original page box [0.2,0.2,0.4,0.4] is red.
        image.paste('red', (200, 160, 400, 320))
        source = self.root / 'raster.png'; image.save(source)
        for rotation in [0, 90, 180, 270]:
            meta = module.view(Namespace(source=source, output=self.root / f'r{rotation}.png', page=1,
                              bbox=[.1, .1, .6, .7], dpi=300, max_side=1000, rotate=rotation, reason='inverse transform'))
            with Image.open(meta['image']) as view:
                pixels = [(x, y) for y in range(view.height) for x in range(view.width) if view.getpixel((x, y)) == (255, 0, 0)]
                b = [min(x for x, y in pixels) / view.width, min(y for x, y in pixels) / view.height,
                     (max(x for x, y in pixels) + 1) / view.width, (max(y for x, y in pixels) + 1) / view.height]
            for got, expected in zip(module.map_bbox(meta, b), [.2, .2, .4, .4]):
                self.assertAlmostEqual(got, expected, places=6)

    def test_invalid_box_and_source_or_prior_output_overwrite_rejected(self):
        for b in ([0, 0, float('nan'), 1], [0, 0, 0, 1], [-.1, 0, 1, 1]):
            with self.assertRaises(ValueError): module.box(b)
        args = Namespace(source=self.source, output=self.source, page=1, bbox=[0, 0, 1, 1], dpi=300, max_side=1000, rotate=0, reason='guard')
        with self.assertRaises(ValueError): module.view(args)
        args.output = self.root / 'once.png'; module.view(args)
        with self.assertRaises(ValueError): module.view(args)

    def test_unsupported_cad_retained_in_coverage(self):
        source = self.root / 'inputs'; source.mkdir()
        (source / 'drawing.dwg').write_bytes(b'fixture')
        value = module.index(Namespace(source=source, conversion_manifest=None, output=self.root / 'cad-index'))
        self.assertEqual(value['files'], 1)
        self.assertEqual(value['non_indexed'][0]['status'], 'conversion_required')

    def test_same_filename_different_folders_and_bad_pdf_remain_distinct(self):
        source = self.root / 'project'
        for name in ['cabinet-a', 'cabinet-b']:
            folder = source / name; folder.mkdir(parents=True)
            (folder / 'drawing.pdf').write_bytes(self.source.read_bytes())
        (source / 'unreadable.pdf').write_bytes(b'not a PDF')
        value = module.index(Namespace(source=source, conversion_manifest=None, output=self.root / 'project-index'))
        data = module.load(value['index'])
        self.assertEqual(len({f['source_id'] for f in data['files']}), 3)
        self.assertEqual(len({p['page_id'] for p in data['pages']}), 8)
        self.assertEqual(len(value['non_indexed']), 1)
        self.assertEqual(value['non_indexed'][0]['status'], 'failed')

    def test_large_search_request_pages_without_losing_matches(self):
        root = self.root / 'search'
        module.save_new(root / 'index.json', {'pages': [{'source_id': 's', 'page': 1, 'text_file': 'words.json'}]})
        module.save_new(root / 'words.json', {'words': [{'id': n, 'text': 'terminal', 'bbox_norm': [0, 0, 1, 1]} for n in range(250)]})
        args = Namespace(index=root / 'index.json', query='terminal', source_id=None, page=None, bbox=None, offset=0, limit=500)
        first = module.search(args)
        self.assertEqual((first['total'], len(first['matches']), first['next_offset']), (250, 200, 200))
        args.offset = first['next_offset']; second = module.search(args)
        self.assertIsNone(second['next_offset'])
        self.assertEqual(len({m['id'] for m in first['matches'] + second['matches']}), 250)

    def test_cad_nonzero_origin_y_flip_and_outside_content(self):
        native = {'width': 1000, 'height': 500, 'cad_to_pixel': [2, 0, 0, -2, -200, 600]}
        mapped = module.cad_points(native, [100, 300, 600, 50])
        self.assertEqual(mapped['points'], [[0, 0], [1, 1]])
        self.assertTrue(mapped['all_inside_page'])
        self.assertFalse(module.cad_points(native, [99, 300])['all_inside_page'])
        with self.assertRaises(ValueError): module.cad_points({'width': 100, 'height': 50}, [10, 20])

    def test_bad_converted_page_does_not_hide_other_pages_or_quality(self):
        root = self.root / 'converted'
        native = {'width': 1000, 'height': 500, 'native_text': [{'text':'XT1','polygon':[[10,20],[30,20],[30,40],[10,40]],'handle':'A1'}]}
        module.save_new(root / 'files/one/text.json', native)
        module.save_new(root / 'files/two/text.json', native)
        page = lambda n,text: {'page':n,'native_text':text,'image':f'{n}.png','pdf':f'{n}.pdf','issues':['content-outside-frame']}
        module.save_new(root / 'manifest.json', {'files':[
            {'source_relative_path':'one.dwg','sha256':'a','status':'converted','artifacts':'files/one','pages':[page(1,'text.json'),page(2,'missing.json')]},
            {'source_relative_path':'two.dwg','sha256':'b','status':'converted','artifacts':'files/two','pages':[page(1,'text.json')]}
        ]})
        value = module.index(Namespace(source=None, conversion_manifest=root/'manifest.json', output=self.root/'converted-index'))
        data = module.load(value['index'])
        self.assertEqual(len(data['pages']), 3)
        self.assertEqual([p['status'] for p in data['pages']], ['indexed','failed','indexed'])
        self.assertEqual(data['files'][0]['conversion_status'], 'converted')
        self.assertEqual(data['files'][0]['status'], 'partial')
        self.assertIn('content-outside-frame', data['pages'][1]['issues'])
        matches=module.search(Namespace(index=Path(value['index']),query='XT1',source_id=None,page=None,bbox=None,offset=0,limit=40))
        self.assertEqual(matches['total'], 2)
        self.assertEqual(matches['unindexed_pages'], 1)
        self.assertEqual(matches['files_requiring_attention'], 1)
        self.assertEqual([m['source'] for m in matches['matches']], ['one.dwg','two.dwg'])

    def test_multipage_tiff_indexes_and_views_each_page(self):
        source = self.root / 'scans.tiff'
        red, blue = Image.new('RGB',(100,80),'red'), Image.new('RGB',(120,90),'blue')
        red.save(source, save_all=True, append_images=[blue])
        result = module.index(Namespace(source=source, conversion_manifest=None, output=self.root/'scan-index'))
        self.assertEqual(result['pages'], 2)
        meta=module.view(Namespace(source=source,output=self.root/'scan-two.png',page=2,bbox=[0,0,1,1],dpi=300,max_side=1000,rotate=0,reason='second scan'))
        with Image.open(meta['image']) as view:
            self.assertEqual(view.size, (120,90))
            self.assertEqual(view.getpixel((20,20)), (0,0,255))

    def test_pdf_text_failure_keeps_page_identity_and_continues(self):
        extract = module.native_words
        def fail_second(page):
            if page.page_number == 2: raise ValueError('damaged character encoding')
            return extract(page)
        with patch.object(module, 'native_words', side_effect=fail_second):
            result=module.index(Namespace(source=self.source,conversion_manifest=None,output=self.root/'partial-pdf'))
        data=module.load(result['index'])
        self.assertEqual(result['pages'], 4)
        self.assertEqual(data['files'][0]['status'], 'partial')
        self.assertEqual([p['status'] for p in data['pages']], ['indexed','failed','indexed','indexed'])
        found=module.search(Namespace(index=Path(result['index']),query='CABINET',source_id=None,page=None,bbox=None,offset=0,limit=40))
        self.assertEqual([m['page'] for m in found['matches']], [1,3,4])
        self.assertEqual(found['unindexed_pages'], 1)

    def test_large_pdf_region_reports_actual_resolution_cap(self):
        meta=module.view(Namespace(source=self.source,output=self.root/'capped.png',page=1,bbox=[0,0,1,1],dpi=1200,max_side=256,rotate=0,reason='large sheet'))
        self.assertTrue(meta['resolution_capped'])
        self.assertEqual(meta['requested_dpi'], 1200)
        self.assertLess(meta['effective_dpi'], 1200)
        self.assertLessEqual(max(meta['width'],meta['height']), 256)
        self.assertIn('narrow bbox', meta['resolution_note'])


if __name__ == '__main__':
    unittest.main()
