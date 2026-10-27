"""Regression: default crops must not separate terminal numbers and wiring columns."""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'skills/terminal-strip/scripts'))
from crop_terminal_regions import crop_regions, build_parser


class TerminalCropTests(unittest.TestCase):
    def check_direction(self, direction, version='1.0.0'):
        with tempfile.TemporaryDirectory(prefix='zelos-crop-') as temporary:
            root = Path(temporary)
            image = Image.new('RGB', (1000, 1400), 'white')
            # Distinct visible evidence at opposite ends of each complete row.
            if direction == 'vertical':
                image.paste('red', (100, 140, 120, 1260))
                image.paste('blue', (880, 140, 900, 1260))
            else:
                image.paste('red', (100, 140, 900, 160))
                image.paste('blue', (100, 1240, 900, 1260))
            image.save(root / 'page.png')
            manifest = root / 'manifest.json'
            manifest.write_text(json.dumps({'pages': [{'page': 1, 'page_image': 'page.png'}]}))
            layout = root / 'layout.json'
            layout.write_text(json.dumps({'schema_version': version, 'pages': [{
                'page': 1, 'layout_orientation': direction,
                'terminal_regions': [{'region_id': 'p001-r001', 'orientation': direction,
                                      'confidence': 1, 'bbox_norm': [.1, .1, .9, .9]}]}]}))
            args = build_parser().parse_args(['--manifest', str(manifest), '--layout', str(layout),
                                             '--tile-size', '512', '--tile-overlap', '64'])
            output = crop_regions(args.manifest, args.layout, tile_size=args.tile_size,
                                  tile_overlap=args.tile_overlap, strip_tile_size=args.strip_tile_size)
            tiles = json.loads(output.read_text())['regions'][0]['tiles']
            self.assertGreater(len(tiles), 1)
            for tile in tiles:
                bbox = tile['page_bbox_norm']
                with Image.open(root / tile['image']) as crop:
                    if direction == 'vertical':
                        self.assertEqual((bbox[0], bbox[2]), (.1, .9))
                        self.assertEqual(crop.width, 800)
                        samples = [(0, crop.height // 2), (crop.width - 1, crop.height // 2)]
                    else:
                        self.assertEqual((bbox[1], bbox[3]), (.1, .9))
                        self.assertEqual(crop.height, 1120)
                        samples = [(crop.width // 2, 0), (crop.width // 2, crop.height - 1)]
                    self.assertEqual([crop.getpixel(p) for p in samples], [(255, 0, 0), (0, 0, 255)])
            axis = 1 if direction == 'vertical' else 0
            self.assertEqual(tiles[0]['page_bbox_norm'][axis], .1)
            self.assertEqual(tiles[-1]['page_bbox_norm'][axis + 2], .9)
            for before, after in zip(tiles, tiles[1:]):
                self.assertLess(after['page_bbox_norm'][axis], before['page_bbox_norm'][axis + 2])

    def test_default_vertical_crops_keep_both_wiring_columns(self):
        self.check_direction('vertical')

    def test_default_horizontal_crops_keep_both_wiring_columns(self):
        self.check_direction('horizontal')

    def test_v11_layout_keeps_complete_rows_and_page_coordinates(self):
        for direction in ('vertical', 'horizontal'):
            with self.subTest(direction=direction):
                self.check_direction(direction, '1.1.0')


if __name__ == '__main__':
    unittest.main()
