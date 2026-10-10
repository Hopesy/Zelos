"""Lossless grayscale raster PDF export; CAD scene/native text remain separate.

Avoid Pillow's default JPEG PDF encoding: thin terminal lines and tiny glyphs
must not acquire a second lossy compression step before recognition.
"""
import zlib

from PIL import Image


def save_raster_pdf(source, target):
    with Image.open(source) as image:
        gray = image.convert('L')
        width, height = gray.size
        pixels = zlib.compress(gray.tobytes())
        gray.close()
    scale = 1190.55/max(width, height)  # A3 long edge, independent of CAD units.
    w, h = width*scale, height*scale
    commands = f'q\n{w:.6f} 0 0 {h:.6f} 0 0 cm\n/Im0 Do\nQ\n'.encode('ascii')
    objects = [
        b'<< /Type /Catalog /Pages 2 0 R >>',
        b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w:.6f} {h:.6f}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>'.encode('ascii'),
        f'<< /Type /XObject /Subtype /Image /Width {width} /Height {height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length {len(pixels)} >>\nstream\n'.encode('ascii')+pixels+b'\nendstream',
        f'<< /Length {len(commands)} >>\nstream\n'.encode('ascii')+commands+b'endstream',
    ]
    with target.open('xb') as stream:
        stream.write(b'%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
        offsets = [0]
        for index, item in enumerate(objects, 1):
            offsets.append(stream.tell())
            stream.write(f'{index} 0 obj\n'.encode('ascii')+item+b'\nendobj\n')
        offset = stream.tell()
        stream.write(b'xref\n0 6\n0000000000 65535 f \n')
        for value in offsets[1:]: stream.write(f'{value:010d} 00000 n \n'.encode('ascii'))
        stream.write(f'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{offset}\n%%EOF\n'.encode('ascii'))
