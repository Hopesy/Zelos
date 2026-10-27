"""Rasterize a single-page PDF into a 300 DPI grayscale PNG for image recognition."""
from pathlib import Path
import argparse
import hashlib
import json
import math
import sys

DPI = 300
MAX_PIXELS = 150_000_000


def sha256(file):
    return hashlib.sha256(Path(file).read_bytes()).hexdigest()


def rasterize(source, output, page_number=1):
    import pymupdf as fitz
    from PIL import Image
    source, output = Path(source), Path(output)
    output.mkdir(parents=True, exist_ok=True)
    with fitz.open(source) as document:
        if page_number < 1 or page_number > document.page_count:
            raise ValueError(f'PDF 页码超出范围：共 {document.page_count} 页，请求第 {page_number} 页')
        page = document[page_number - 1]
        width = math.ceil(page.rect.width * DPI / 72)
        height = math.ceil(page.rect.height * DPI / 72)
        if width <= 0 or height <= 0 or width * height > MAX_PIXELS:
            raise ValueError('PDF 页面的像素尺寸超出允许范围')
        pixmap = page.get_pixmap(dpi=DPI, colorspace=fitz.csGRAY, alpha=False)
        png = output / 'source.png'
        pixmap.save(png)
        page_width, page_height = page.rect.width, page.rect.height
        pages = document.page_count
    with Image.open(png) as image:
        histogram = image.histogram()
        ink = sum(histogram[:245])
        pixels = image.width * image.height
        if ink < 16 or ink / pixels > 0.995:
            raise ValueError('PDF 页面为空或整页着色，无法用于识别')
        result = {
            'pages': pages,
            'page': page_number,
            'width': image.width,
            'height': image.height,
            'dpi': DPI,
            'colorMode': 'grayscale',
            'inkPixels': ink,
            'pngSha256': sha256(png),
            'pdfSha256': sha256(source),
            'pageWidthPt': round(page_width, 3),
            'pageHeightPt': round(page_height, 3),
        }
    (output / 'pdf-input.json').write_text(
        json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8'
    )
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--page', type=int, default=1, help='1-based page number')
    args = parser.parse_args()
    try:
        print(
            json.dumps(rasterize(args.source, args.output, args.page), ensure_ascii=False)
        )
    except Exception as error:  # noqa: BLE001 - CLI boundary reports the concrete reason
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
