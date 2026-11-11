"""Prepare original PDF pages using the published RePDF worker and receipts."""
from pathlib import Path
import argparse
import json
import shutil
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from document_engine import run

DPI = 300


def inspect(source):
    with tempfile.TemporaryDirectory(prefix='zelos-pdf-inspect-') as temporary:
        return run('pdf', {'source': str(Path(source).resolve()), 'request': {'operation': 'inspect'}}, temporary)


def rasterize(source, output, page_number=1):
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='zelos-pdf-page-') as temporary:
        result = run('pdf', {'source': str(Path(source).resolve()), 'request': {
            'operation': 'render', 'pages': [page_number], 'dpi': DPI,
            'colorMode': 'grayscale', 'rejectBlank': True}}, temporary)
        page = result['rendered'][0]
        shutil.copyfile(Path(temporary) / page['artifact'], output / 'source.png')
    receipt = {**{key: value for key, value in page.items() if key != 'artifact'},
               'pages': result['pages'], 'pdfSha256': result['sourceSha256'], 'engine': result['engine']}
    (output / 'pdf-input.json').write_text(json.dumps(receipt, ensure_ascii=False, indent=2), encoding='utf8')
    return receipt


def verify_page(source, image, number):
    """Re-render independently so forged page/hash receipts still fail."""
    from PIL import Image
    with tempfile.TemporaryDirectory(prefix='zelos-pdf-verify-') as temporary:
        rasterize(source, temporary, number)
        with Image.open(Path(temporary) / 'source.png') as expected, Image.open(image) as actual:
            if actual.size != expected.size or actual.convert('L').tobytes() != expected.convert('L').tobytes():
                raise ValueError('Recognition pixels differ from the original PDF page')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--page', type=int, default=1)
    args = parser.parse_args()
    print(json.dumps(rasterize(args.source, args.output, args.page), ensure_ascii=False))


if __name__ == '__main__':
    main()
