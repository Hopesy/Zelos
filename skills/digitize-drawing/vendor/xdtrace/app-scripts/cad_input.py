"""Print a single CAD model space and supply a 300 DPI PNG to image recognition."""
from pathlib import Path
import argparse
import hashlib
import json
import math
import os
import sys
import uuid
from collections import Counter
sys.path.insert(0, str(Path(__file__).resolve().parent))

DPI = 300
MAX_PIXELS = 150_000_000


def sha(file):
    return hashlib.sha256(Path(file).read_bytes()).hexdigest()


def write(file, value):
    Path(file).write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')


def catalog_fingerprint():
    filename=os.environ.get('XDTRACE_CAD_RESOURCES')
    if not filename:return None
    file=Path(filename).resolve();manifest=json.loads(file.read_text(encoding='utf8'))
    names=sorted({e['file'] for k in ('fonts','images','xrefs') for e in manifest.get(k,[])},key=lambda s:s.encode('utf8'))
    parts=[sha(file)+'\n']
    for name in names:
        target=(file.parent/name).resolve()
        if not target.is_relative_to(file.parent):raise ValueError('Resource catalog path escapes its directory')
        parts.append(name+'\0'+sha(target)+'\n')
    return hashlib.sha256(''.join(parts).encode('utf8')).hexdigest()


def rasterize(pdf, output, plot=None):
    import pymupdf as fitz
    from PIL import Image
    with fitz.open(pdf) as document:
        if len(document) != 1:
            raise ValueError('CAD model space must produce exactly one PDF page')
        page = document[0]
        if plot:
            missing = Counter(plot.get('expectedCjk', '')) - Counter(page.get_text())
            if missing:
                raise ValueError('CAD print lost Chinese glyphs: ' + ''.join(missing))
            for actual, expected in zip((page.rect.width, page.rect.height), (plot['paperWidthMm'], plot['paperHeightMm'])):
                if abs(actual * 25.4 / 72 - expected) > 0.6:
                    raise ValueError('Native PDF paper dimensions do not match the selected print size')
        width = math.ceil(page.rect.width * DPI / 72)
        height = math.ceil(page.rect.height * DPI / 72)
        if width <= 0 or height <= 0 or width * height > MAX_PIXELS:
            raise ValueError('CAD raster exceeds the allowed image dimensions')
        # Includes raster attachments and inline text colors; preserve antialiasing.
        page.recolor(components=1)
        document.save(output / 'source.pdf', garbage=4, deflate=True)
    with fitz.open(output / 'source.pdf') as document:
        pixmap = document[0].get_pixmap(dpi=DPI, colorspace=fitz.csGRAY, alpha=False)
        png = output / 'source.png'
        pixmap.save(png)
    with Image.open(png) as image:
        histogram = image.histogram()
        ink = sum(histogram[:245])
        pixels = image.width * image.height
        if ink < 16 or ink / pixels > 0.995:
            raise ValueError('CAD print is blank or completely filled; check model-space content')
        return {'width': image.width, 'height': image.height, 'dpi': DPI,
                'colorMode': 'grayscale', 'inkPixels': ink}


def service_resources(manifest_file=None):
    """Optional explicit application resource catalog; no installed-CAD search."""
    from recad_client import resource_payload
    manifest_file = manifest_file or os.environ.get('XDTRACE_CAD_RESOURCES')
    if not manifest_file: return None, None
    file = Path(manifest_file).resolve()
    manifest = json.loads(file.read_text(encoding='utf8'))
    files = {}
    path_map = {}
    drawing_files = {item['file'] for item in manifest.get('xrefs', [])}
    entries = [*manifest.get('fonts', []), *manifest.get('images', []), *manifest.get('xrefs', [])]
    for item in entries:
        target = (file.parent / item['file']).resolve()
        if not target.is_relative_to(file.parent) or not target.is_file():
            raise ValueError('Resource catalog path escapes its directory')
        payload = target.read_bytes()
        # Equal bytes do not imply equal drawing identity: two identical CADs
        # can resolve the same relative child name to different resources.
        identity = ('-' + hashlib.sha256(item['file'].encode('utf8')).hexdigest()[:16]
                    if item['file'] in drawing_files else '')
        name = 'assets/' + hashlib.sha256(payload).hexdigest() + identity + target.suffix.lower()
        path_map[item['file']] = name
        item['file'] = name
        files[name] = resource_payload(name, payload)
    for item in entries:
        for key in ('drawing', 'parent'):
            if key in item:
                if item[key] not in path_map:
                    raise ValueError('Resource catalog contains an unknown drawing/parent')
                item[key] = path_map[item[key]]
    return manifest, list(files.values())


def inspect(source, output, engine, service_url):
    sys.path.insert(0, str(engine / 'scripts'))
    from recad_client import RecadClient
    output.mkdir(parents=True, exist_ok=True)
    fingerprint=catalog_fingerprint()
    resources, files = service_resources()
    result = RecadClient(service_url).run(source, output / ('inspect-' + uuid.uuid4().hex[:12]),
                                        {'operation': 'inspect', 'measureBounds': True}, resources, files)
    if fingerprint!=catalog_fingerprint():raise ValueError('CAD resources changed during inspection')
    result['inputCatalogSha256']=fingerprint
    write(output / 'inspection.json', result)
    return result


def convert(source, output, engine, service_url, paper='Auto', scale_denominator=0, plan=None):
    output.mkdir(parents=True, exist_ok=True)
    report = {'format': 'XDTrace.CadInput', 'version': 4, 'status': 'failed',
              'sourceSha256': sha(source), 'layout': 'Model', 'dpi': DPI,
              'requestedPrint': {'paper': paper, 'scaleDenominator': scale_denominator}}
    try:
        sys.path.insert(0, str(engine / 'scripts'))
        from recad_client import RecadClient
        if not plan: raise ValueError('CAD printing requires an Agent-authored print plan')
        planned = json.loads(Path(plan).read_text(encoding='utf8'))
        inspection = output / 'inspection.json'
        if (planned.get('format') != 'XDTrace.CadPrintDecision/1' or
            planned.get('sourceSha256') != report['sourceSha256'] or
            planned.get('inspectionSha256') != sha(inspection) or
            not planned.get('printBasis')):
            raise ValueError('Agent print plan is not bound to this CAD inspection')
        settings = planned['print']
        if settings.get('dpi') != DPI or settings.get('colorMode') != 'monochrome' or settings.get('png') is not True:
            raise ValueError('CAD input requires monochrome PNG at 300 DPI')
        if paper != 'Auto':
            dimensions = {'A4': (210,297), 'A3': (297,420), 'A2': (420,594), 'A1': (594,841), 'A0': (841,1189)}[paper]
            if tuple(sorted((settings['paperWidthMm'], settings['paperHeightMm']))) != dimensions:
                raise ValueError('Agent print plan changed the requested paper')
        if scale_denominator and (settings['scale']['mode'] != 'fixed' or settings['scale']['denominator'] != scale_denominator):
            raise ValueError('Agent print plan changed the requested scale')
        inspected = json.loads(inspection.read_text(encoding='utf8'))
        fingerprint=catalog_fingerprint()
        if 'inputCatalogSha256' not in inspected or inspected['inputCatalogSha256']!=fingerprint:
            raise ValueError('CAD resources changed after inspection; repeat inspection and print planning')
        resources, files = service_resources()
        print('XDTRACE: 正在按 Agent 确认的图幅与窗口打印 CAD', flush=True)
        folder = output / ('render-' + uuid.uuid4().hex[:12])
        rendered = RecadClient(service_url).run(source, folder, {'operation': 'render', 'print': settings}, resources, files)
        if (not inspected.get('resourceFingerprint') or
                rendered.get('resourceFingerprint') != inspected['resourceFingerprint'] or
                fingerprint != catalog_fingerprint()):
            raise ValueError('CAD resources changed after inspection; repeat inspection and print planning')
        bounds = rendered.get('layoutBounds')
        if not bounds:
            raise ValueError('CAD service did not return measured layout bounds')
        for axis in ('x', 'y'):
            tolerance = max(1.0, abs(bounds['max'][axis] - bounds['min'][axis])) * 1e-6
            if (settings['window']['min'][axis] > bounds['min'][axis] + tolerance or
                    settings['window']['max'][axis] < bounds['max'][axis] - tolerance):
                raise ValueError('Agent print window clips measured drawing content')
        plot = {'status': 'plotted', 'paperWidthMm': rendered['print']['paperWidthMm'],
                'paperHeightMm': rendered['print']['paperHeightMm'],
                'scaleMmPerDrawingUnit': rendered['print']['actualMmPerDrawingUnit'],
                'printBasis': planned['printBasis'], 'window': settings['window'],
                'sourceSha256': report['sourceSha256'], 'servicePrintPlanSha256': rendered['printPlanSha256']}
        write(output / 'plot.json', plot)
        print('XDTRACE: 正在核对 300 DPI 黑白 PNG 与原分辨率分块', flush=True)
        image = rasterize(folder / 'drawing.pdf', output, plot)
        from recognition_input import scan_image
        scan = scan_image(output / 'source.png', output / 'review')
        if sha(source) != report['sourceSha256']: raise RuntimeError('CAD source changed during conversion')
        report.update(status='converted', image=image, plot=plot,
                      fontPolicy=rendered.get('fontPolicy'), fontSubstitutions=rendered.get('fontSubstitutions', []),
                      inputCatalogSha256=fingerprint, resourceFingerprint=rendered['resourceFingerprint'],
                      inspectionSha256=sha(inspection), printDecisionSha256=sha(plan),
                      imageScanSha256=sha(output / 'review/scan.json'),
                      reviewTileCount=len(scan['tiles']), imageCandidateCount=len(scan['candidates']),
                      pngSha256=sha(output / 'source.png'), pdfSha256=sha(output / 'source.pdf'))
        return report
    except Exception as error:
        report['error'] = str(error)
        raise
    finally:
        write(output / 'conversion.json', report)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('source', 'output', 'engine'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--recad-url')
    parser.add_argument('--inspect', action='store_true')
    parser.add_argument('--plan', type=Path)
    parser.add_argument('--paper', choices=['Auto', 'A4', 'A3', 'A2', 'A1', 'A0'], default='Auto')
    parser.add_argument('--scale-denominator', type=float, default=0)
    args = parser.parse_args()
    try:
        if not math.isfinite(args.scale_denominator) or args.scale_denominator < 0:
            raise ValueError('Print scale denominator must be zero (fit) or positive')
        if args.inspect:
            result = inspect(args.source.resolve(), args.output.resolve(), args.engine.resolve(), args.recad_url)
        else:
            result = convert(args.source.resolve(), args.output.resolve(), args.engine.resolve(), args.recad_url, args.paper, args.scale_denominator, args.plan)
        print(json.dumps(result, ensure_ascii=False), flush=True)
        return 0
    except Exception as error:
        print('XDTRACE: ' + str(error), flush=True)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
