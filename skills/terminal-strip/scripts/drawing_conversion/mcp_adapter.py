"""Project the existing DWG MCP renderer into the drawing page contract."""
import math
import re
import xml.etree.ElementTree as ET
from PIL import Image
from cad_mcp import read_cad
from .artifacts import write_json
from .pdf_output import save_raster_pdf
from .screening import classify


def multiply(a, b):
    return (a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1],
            a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3],
            a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5])


def transform(value):
    result = (1, 0, 0, 1, 0, 0)
    for kind, raw in re.findall(r'(matrix|translate|scale|rotate)\s*\(([^)]*)\)', value or ''):
        args = [float(x) for x in re.findall(r'[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?', raw)]
        if kind == 'matrix' and len(args) == 6:
            step = args
        elif kind == 'translate' and len(args) in (1, 2):
            step = (1, 0, 0, 1, args[0], args[1] if len(args) == 2 else 0)
        elif kind == 'scale' and len(args) in (1, 2):
            step = (args[0], 0, 0, args[1] if len(args) == 2 else args[0], 0, 0)
        elif kind == 'rotate' and len(args) in (1, 3):
            rad = math.radians(args[0]); c, s = math.cos(rad), math.sin(rad)
            step = (c, s, -s, c, 0, 0)
            if len(args) == 3:
                step = multiply(multiply((1, 0, 0, 1, args[1], args[2]), step), (1, 0, 0, 1, -args[1], -args[2]))
        else:
            raise ValueError('MCP SVG 文字变换无效')
        result = multiply(result, step)
    return result


def native_text(svg, width, height):
    root = ET.fromstring(svg)
    x, y, w, h = [float(v) for v in root.attrib['viewBox'].split()]
    screen = (width/w, 0, 0, height/h, -x*width/w, -y*height/h)
    words = []
    def visit(node, parent):
        matrix = multiply(parent, transform(node.get('transform')))
        if node.tag.rsplit('}', 1)[-1] == 'text':
            text = ''.join(node.itertext()).strip()
            if text:
                size = float(node.get('font-size', '1')); px = float(node.get('x', '0')); py = float(node.get('y', '0'))
                extent = size*sum(1 if ord(ch)>255 else .65 for ch in text)
                px -= extent*{'start':0, 'middle':.5, 'end':1}.get(node.get('text-anchor', 'start'), 0)
                corners = [(px, py-size), (px+extent, py-size), (px+extent, py+size*.25), (px, py+size*.25)]
                polygon = [[matrix[0]*a+matrix[2]*b+matrix[4], matrix[1]*a+matrix[3]*b+matrix[5]] for a, b in corners]
                words.append({'text':text, 'polygon':polygon, 'handle':node.get('data-handle'), 'bounds_source':'svg-font-size-estimate'})
            return
        for child in node:
            visit(child, matrix)
    visit(root, screen)
    return words


def convert_cad(source, output, executable=None, max_side=5000, progress=lambda *args, **kwargs: None):
    inventory = read_cad(source, output, max_side, executable)
    write_json(output/'cad-mcp-document.json', inventory)
    pages = []
    for layout in inventory['layouts']:
        for item in layout['pages']:
            index = item['page']; name = f'page-{index:03d}'
            progress('rendering', completed=len(pages), page=index, layout=layout['name'])
            words = native_text((output/item['svg']).read_text(encoding='utf-8'), item['width'], item['height'])
            native_path = name+'-text.json'
            write_json(output/native_path, {'width':item['width'], 'height':item['height'], 'native_text':words, 'viewId':item['viewId']})
            with Image.open(output/item['image']) as image:
                image.thumbnail((1400, 1400)); image.convert('RGB').save(output/(name+'-overview.png'))
            save_raster_pdf(output/item['image'], output/(name+'.pdf'))
            issues = [issue['code'] for issue in item['quality']['issues']]
            pages.append({'page':index, 'layout':layout['name'], 'viewId':item['viewId'], 'cad_bounds':item['box'],
                          'image':item['image'], 'svg':item['svg'], 'overview':name+'-overview.png', 'pdf':name+'.pdf',
                          'native_text':native_path, 'text_count':len(words), 'issues':issues, 'quality':item['quality'],
                          'screening':classify(words, item['width'], item['height'], issues=issues)})
    if not pages:
        raise ValueError('CAD 原件没有可识别的视图')
    return {'pages':pages, 'scene':'cad-mcp-document.json', 'skipped_layouts':[],
            'empty_layouts':[layout for layout in inventory['layouts'] if layout['emptyVerified']],
            'parser_warnings':inventory['parserWarnings'],
            'rendering':{'mode':'dwg-mcp', 'converter':inventory['converter'], 'max_side':max_side,
                         'pdf':'raster-derivative', 'pdf_encoding':'lossless-flate', 'text_bounds':'svg-font-size-estimate'}}
