"""PDF adapter; CAD uses the shared DWG MCP renderer."""
from PIL import Image
from runtime_support import poppler_path
from .artifacts import write_json
from .screening import classify
from .mcp_adapter import convert_cad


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
