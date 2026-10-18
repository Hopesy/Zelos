"""Read-only project gate, run from the application's trusted Skill bundle.

The host supplies the original snapshot identity. Model-written validation
reports are checked again, never used as authorization to accept a package.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import tempfile
from pathlib import Path

from PIL import Image
from pypdf import PdfReader

from terminal_common import ContractError, load_json
from prepare_pages import sha256_file
from verify_delivery import artifact_path, verify_delivery
from runtime_support import cad_executable


def cad_source_inventory(original: Path) -> dict:
    """Parse the original again on the host; never trust the supplied scene or
    conversion manifest to tell us which layouts existed in the source."""
    try:
        executable = cad_executable()
        with tempfile.TemporaryDirectory(prefix='zelos-cad-coverage-') as temporary:
            scene_path = Path(temporary) / 'source-scene.json'
            result = subprocess.run([str(executable), str(original), str(scene_path)],
                capture_output=True, text=True, encoding='utf-8', timeout=180,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
            if result.returncode or not scene_path.is_file():
                raise ContractError('原件 CAD 独立解析失败：' + result.stderr[-1000:])
            scene = load_json(scene_path)
        if scene.get('parserWarnings'):
            raise ContractError('原件 CAD 独立解析有警告，需核对后处理')
        layouts = []
        for layout in scene['layouts']:
            if layout.get('issues') or layout.get('issueDetails'):
                raise ContractError('原件 CAD 布局包含未支持或未解决的实体：' + layout['name'])
            layouts.append({'name': layout['name'], 'entityCount': len(layout['entities']),
                            'viewportCount': layout.get('viewportCount', 0), 'paperSpace': layout.get('paperSpace', False)})
        if not layouts or len({layout['name'] for layout in layouts}) != len(layouts):
            raise ContractError('原件 CAD 布局清单为空或重名')
        return {'parserSha256': sha256_file(executable), 'layouts': layouts}
    except (OSError, RuntimeError, subprocess.TimeoutExpired, KeyError, TypeError) as error:
        raise ContractError('无法独立核对原件 CAD 布局：' + str(error)) from error


def verify_project_delivery(root: Path, request: dict) -> dict:
    root = root.resolve(strict=True)
    original = artifact_path(root, request['sourcePath'])
    if sha256_file(original) != request['sha256'] or original.stat().st_size != request['bytes']:
        raise ContractError('原件快照与服务端登记身份不一致')
    directory = request['directory'].replace('\\', '/')
    # artifact_path checks every component, including junctions/symlinks.
    result_path = artifact_path(root, directory + '/terminal-result.json')
    task = result_path.parent
    recognition = artifact_path(root, request.get('recognitionInput') or request['sourcePath'])
    report = verify_delivery(task, source=recognition)
    result = load_json(result_path)
    count = result['document']['page_count']
    extra = {request['sourcePath']: original}
    if recognition != original:
        extra[request['recognitionInput']] = recognition
    errors = report['errors']
    if original.suffix.lower() == '.pdf':
        if recognition != original:
            errors.append('PDF 必须直接使用完整原件识别，不能用拆分页替代')
        if len(PdfReader(original).pages) != count:
            errors.append('结果页数与实际原始 PDF 页数不一致')
        scope = {'kind': 'pdf', 'pageCount': len(PdfReader(original).pages)}
    elif original.suffix.lower() in ('.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff', '.bmp'):
        with Image.open(original) as image:
            frames = getattr(image, 'n_frames', 1)
        if recognition != original or count != frames:
            errors.append('图片原件或帧数与结果不一致')
        scope = {'kind': 'image', 'pageCount': frames}
    elif original.suffix.lower() in ('.dwg', '.dxf'):
        conversion_name = request.get('conversionManifest')
        if not conversion_name:
            raise ContractError('CAD 交付必须提供完整转换 manifest，不能只凭手填 source-identity 接受结果')
        conversion_path = artifact_path(root, conversion_name)
        conversion = load_json(conversion_path)
        records = [item for item in conversion['files'] if item.get('sha256') == request['sha256']]
        if len(records) != 1 or records[0].get('status') != 'converted':
            raise ContractError('转换清单缺少唯一、成功的原图记录')
        record = records[0]
        if record.get('skipped_layouts') or record.get('parser_warnings'):
            errors.append('CAD 存在跳过布局或解析警告，需核对覆盖，不能直接完成项目')
        pages = record['pages']
        inventory = cad_source_inventory(original)
        actual_layouts = {layout['name'] for layout in inventory['layouts'] if layout['entityCount'] or layout['viewportCount']}
        page_layouts = {page['layout'] for page in pages}
        if actual_layouts != page_layouts:
            errors.append('CAD 转换布局与宿主独立解析原件的布局全集不一致')
        if len(pages) != count or [page['page'] for page in pages] != list(range(1, count + 1)):
            errors.append('CAD 全部转换页与结果页范围不一致')
        extra[conversion_name] = conversion_path
        conversion_prefix = conversion_path.parent.relative_to(root).as_posix()
        prefix = (conversion_prefix + '/' if conversion_prefix != '.' else '') + record['artifacts'] + '/'
        for page in pages:
            if page.get('issues'):
                errors.append(f"CAD 第 {page['page']} 页存在未解决的转换问题")
            image_name = prefix + page['image']
            converted = artifact_path(root, image_name)
            extra[image_name] = converted
            pdf_name = prefix + page['pdf']
            pdf = artifact_path(root, pdf_name)
            extra[pdf_name] = pdf
            if sha256_file(pdf) != page['pdf_sha256']:
                errors.append('CAD 转换 PDF 哈希不一致')
            if page['page'] <= count:
                with Image.open(converted) as a, Image.open(artifact_path(task, f"raw/pages/page-{page['page']:03d}.png")) as b:
                    if a.size != b.size or a.convert('RGB').tobytes() != b.convert('RGB').tobytes():
                        errors.append('识别页图与 CAD 转换整页像素不一致')
            for field in ('native_text', 'overview'):
                if page.get(field):
                    name = prefix + page[field]
                    extra[name] = artifact_path(root, name)
        if record.get('scene'):
            name = prefix + record['scene']
            extra[name] = artifact_path(root, name)
        scope = {'kind': 'cad', 'pageCount': len(pages), 'layouts': sorted({page['layout'] for page in pages}),
                 'coverageBasis': 'host-cad-parse-and-conversion-pages', 'sourceInventory': inventory}
    else:
        raise ContractError('不支持此原件类型的项目交付校验')
    # All artifact references are relative to the child workspace. Include the
    # original and conversion evidence so downloading the list is sufficient.
    files = {directory + '/' + item['path']: {**item, 'path': directory + '/' + item['path']} for item in report['files']}
    for name, path in extra.items():
        files[name] = {'path': name, 'size_bytes': path.stat().st_size, 'sha256': sha256_file(path)}
    report.update(schema_version='zelos.drawing-delivery.v1', source_id='sha256:' + request['sha256'],
                  scope=scope, files=sorted(files.values(), key=lambda item: item['path']),
                  delivery_valid=not errors, recognition_accuracy_verified=False)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--request', type=Path, required=True)
    args = parser.parse_args()
    request = load_json(args.request)
    print(json.dumps(verify_project_delivery(Path(request.pop('root')), request), ensure_ascii=False))


if __name__ == '__main__':
    main()
