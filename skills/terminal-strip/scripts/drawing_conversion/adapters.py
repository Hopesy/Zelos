"""CAD subprocess and PDF adapters producing the same page contract."""
import json
import os
from pathlib import Path
import subprocess

from PIL import Image

from runtime_support import cad_executable, poppler_path, filesystem_path
from .artifacts import write_json
from .renderer import font_path, render
from .screening import classify
from .sheets import split_sheets
from .pdf_output import save_raster_pdf
from .quality import assess
from .coverage import layout_coverage


def convert_cad(source, output, executable=None, max_side=5000, progress=lambda *args, **kwargs: None):
    source, output = filesystem_path(source), filesystem_path(output)
    scene_path = output/'scene.json'
    result = subprocess.run([str(cad_executable(executable)), str(source), str(scene_path)],
                            capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=90,
                            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    if result.returncode: raise RuntimeError(result.stderr.strip()[:2000] or 'CAD 解析进程异常退出')
    if scene_path.stat().st_size > 160*1024*1024: raise ValueError('CAD 场景超过预算')
    scene = json.loads(scene_path.read_text(encoding='utf-8'))
    if scene.get('schemaVersion') != '1.0': raise ValueError('CAD 场景协议版本不支持')
    font = str(font_path()); pages = []; skipped = []; empty = []
    coverage = layout_coverage(scene, font)
    for layout, inventory in zip(scene['layouts'], coverage):
        if not layout['entities']:
            if inventory['emptyVerified']:
                empty.append(inventory)
                continue
            skipped.append({'layout':layout['name'], 'reason':'no-renderable-entities', 'viewport_count':layout['viewportCount'], 'issues':layout['issues']})
            continue
        # Paper viewports require their own clipping/camera implementation. Do
        # not present a partial layout as fully converted, or discard its issue.
        for sheet in split_sheets(layout['entities'], font):
            if len(pages) >= 200: raise ValueError('CAD 拆图超过 200 页预算')
            index = len(pages)+1; name = f'page-{index:03d}'
            progress('rendering', completed=len(pages), page=index, layout=layout['name'])
            meta = render(sheet['entities'], sheet['box'], output/(name+'.png'), max_side=max_side, font=font)
            quality = assess(layout, sheet, font, meta['cad_to_pixel'], (meta['width'], meta['height']))
            issues = list(dict.fromkeys(item['code'] for item in quality['issues']))
            progress('screening', page=index)
            screening = classify(meta['native_text'],meta['width'],meta['height'],issues=[item['code'] for item in quality['issues'] if item['severity'] != 'info'])
            native_path = name+'-text.json'; write_json(output/native_path, meta)
            # Portable recognition input. Keep the vector scene and native text;
            # this PDF is explicitly a raster derivative, not editable CAD.
            save_raster_pdf(output/(name+'.png'), output/(name+'.pdf'))
            pages.append({'page':index, 'layout':layout['name'], 'cad_bounds':sheet['box'],
                'image':name+'.png', 'overview':name+'-overview.png', 'pdf':name+'.pdf',
                'native_text':native_path, 'text_count':len(meta['native_text']), 'issues':issues,
                'screening':screening, 'quality':quality})
    if not pages: raise ValueError('CAD 没有可渲染页面；可能只有未支持的图元或布局视口')
    return {'pages':pages, 'scene':'scene.json', 'skipped_layouts':skipped, 'empty_layouts':empty,
            'rendering':{'mode':'monochrome-recognition', 'converter':scene.get('converter'), 'font_substitution':Path(font).name,
                         'pdf':'raster-derivative', 'pdf_encoding':'lossless-flate', 'max_side':max_side},
            'parser_warnings':scene['parserWarnings']}


def convert_pdf(source, output, max_side=5000, progress=lambda *args, **kwargs: None):
    import pdfplumber
    from pdf2image import convert_from_path
    from pypdf import PdfReader, PdfWriter
    resolved_poppler = poppler_path()
    pages = []
    reader = PdfReader(source)
    with pdfplumber.open(source) as document:
        if len(document.pages) > 200: raise ValueError('PDF 超过 200 页预算')
        for index, page in enumerate(document.pages, 1):
            progress('rendering', completed=index-1, total=len(document.pages), page=index)
            name = f'page-{index:03d}'
            images = convert_from_path(str(source), first_page=index, last_page=index, size=max_side,
                                       thread_count=1, poppler_path=resolved_poppler, timeout=90)
            image = images[0].convert('RGB'); width,height = image.size
            images[0].close()
            image.save(output/(name+'.png')); image.thumbnail((1400,1400)); image.save(output/(name+'-overview.png')); image.close()
            words = page.extract_words(x_tolerance=2,y_tolerance=2)
            native = [{'text':word['text'], 'polygon':[
                [word['x0']/page.width*width, word['top']/page.height*height],
                [word['x1']/page.width*width, word['top']/page.height*height],
                [word['x1']/page.width*width, word['bottom']/page.height*height],
                [word['x0']/page.width*width, word['bottom']/page.height*height]]} for word in words]
            native_path=name+'-text.json'; write_json(output/native_path, {'width':width,'height':height,'native_text':native})
            issues=[] if native else ['no-native-text']
            progress('screening', page=index, total=len(document.pages))
            writer = PdfWriter()
            writer.add_page(reader.pages[index-1])
            with (output/(name+'.pdf')).open('xb') as stream:
                writer.write(stream)
            pages.append({'page':index, 'image':name+'.png','overview':name+'-overview.png',
                          'pdf':name+'.pdf',
                          'native_text':native_path,'text_count':len(native),'issues':issues,
                          'screening':classify(native,width,height,issues=issues)})
    if not pages: raise ValueError('PDF 没有页面')
    return {'pages':pages,'rendering':{'mode':'poppler','max_side':max_side}}
