"""Shared overview/detail views and native text for prepared and MCP inputs."""
import math
from PIL import Image
from repdf_client import open_pdf
from terminal_common import load_json, write_json


def prepare_visual_assets(source, prepared, *, evidence_files=None, pdf_opener=None):
    manifest = load_json(prepared / 'manifest.json')
    files, views, local_files = [], [], []
    for page in manifest['pages']:
        number = page['page']
        local_files.append({'path': page['page_image']})
        files.append({'path': page['overview_image'], 'name': f'page-{number:03d}-overview.png'})
        with Image.open(prepared / page['page_image']) as image:
            columns, rows = math.ceil(image.width / 1500), math.ceil(image.height / 1500)
            for row in range(rows):
                for column in range(columns):
                    box = (max(0, int(column * image.width / columns) - 100),
                           max(0, int(row * image.height / rows) - 100),
                           min(image.width, int((column + 1) * image.width / columns) + 100),
                           min(image.height, int((row + 1) * image.height / rows) + 100))
                    name = f'page-{number:03d}-view-{row + 1}-{column + 1}.png'
                    relative = 'raw/views/' + name
                    target = prepared / relative
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with image.crop(box) as crop:
                        crop.save(target)
                    files.append({'path': relative, 'name': name})
                    views.append({'name': name, 'page': number,
                                  'page_bbox_norm': [box[0]/image.width, box[1]/image.height, box[2]/image.width, box[3]/image.height]})
    native = []
    opener = pdf_opener or open_pdf
    document = opener(source, evidence_files=evidence_files) if evidence_files else opener(source)
    with document:
        for number, page in enumerate(document.pages, 1):
            native.append({'page': number, 'words': [
                {'text': word['text'], 'bbox_norm': [word['x0']/page.width, word['top']/page.height,
                    word['x1']/page.width, word['bottom']/page.height], 'upright': word.get('upright')}
                for word in page.extract_words(keep_blank_chars=False)]})
    write_json(prepared / 'native-text.json', {'source_sha256': manifest['source']['sha256'], 'pages': native})
    write_json(prepared / 'views.json', {'coordinate_space': 'page_normalized', 'views': views})
    files += [{'path': name, 'name': name} for name in ['manifest.json', 'native-text.json', 'views.json']]
    return files, local_files
