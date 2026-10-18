"""Build an offline human-review page from canonical terminal result packages."""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import re
from pathlib import Path

from PIL import Image
from export_results import validate_final_result
from terminal_common import ContractError, load_json

ROOT = Path(__file__).resolve().parents[1]


def verify_review_html(path: Path, result_sha256: str) -> None:
    match = re.search(r'<script id="review-data" type="application/json">(.*?)</script>', path.read_text(encoding='utf-8'), re.S)
    if not match:
        raise ContractError('人工核对页缺少标准数据区')
    bundle = json.loads(match[1])
    if bundle.get('schema_version') != 'terminal-review-bundle-1.0' or not any(d.get('result_sha256') == result_sha256 for d in bundle.get('documents', [])):
        raise ContractError('人工核对页版本过期，请根据当前结果重新生成')
    document = next(d for d in bundle['documents'] if d.get('result_sha256') == result_sha256)
    if document['result'] != load_json(path.parent / 'terminal-result.json'):
        raise ContractError('人工核对页内嵌结果与当前结果不一致')
    for page in document['pages']:
        if not page['image'].startswith('data:image/png;base64,') or digest(base64.b64decode(page['image'].split(',', 1)[1], validate=True)) != page['sha256']:
            raise ContractError('人工核对页内嵌原图损坏')


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def safe_image(root: Path, relative: str) -> Path | None:
    path = (root / relative).resolve()
    if not path.is_relative_to(root.resolve()) or Path(relative).is_absolute():
        raise ContractError('页面引用必须位于成果目录内')
    return path if path.is_file() else None


def build_review(task_dirs: list[Path], output: Path, page_root: Path | None = None, title: str = '端子排人工核对') -> dict:
    if output.exists():
        raise ContractError('输出已存在，请使用新文件名；不会覆盖已有核对页')
    documents, seen, image_index = [], set(), None
    for task in task_dirs:
        task = task.resolve()
        raw = (task / 'terminal-result.json').read_bytes()
        result = json.loads(raw.decode('utf-8-sig'))
        errors = validate_final_result(result, ROOT / 'references/terminal-result.schema.json')
        if errors:
            raise ContractError(f'{task.name}: ' + '; '.join(errors[:3]))
        manifest = load_json(task / 'manifest.json')
        if manifest['source'] != result['document']['source']:
            raise ContractError(f'{task.name}: 原图版本与结果不一致')
        identity = digest(raw)
        if identity in seen:
            raise ContractError('不能重复导入同一结果版本')
        seen.add(identity)
        pages = []
        for record in result['pages']:
            page = next((p for p in manifest['pages'] if p['page'] == record['page']), None)
            if not page:
                raise ContractError(f'{task.name}: 缺少第 {record["page"]} 页')
            path = safe_image(task, page['page_image'])
            expected_hash = None
            if result['document']['page_count'] == 1 and result['document']['source']['media_type'] == 'image/png':
                expected_hash = result['document']['source']['sha256']
            if not path and page_root and expected_hash:
                # Explicit relocation scope only. Never search unrelated user directories
                # or match an image by its generic page-001 filename alone.
                if image_index is None:
                    image_index = {}
                    for candidate in sorted(page_root.resolve().rglob('*.png')):
                        if candidate.is_file() and not candidate.is_symlink():
                            image_index.setdefault(digest(candidate.read_bytes()), candidate)
                path = image_index.get(expected_hash)
            if not path:
                raise ContractError(f'{task.name}: 缺少原始页图 {page["page_image"]}；单页 PNG 可通过 --page-root 指定哈希匹配范围')
            data = path.read_bytes()
            # prepare_pages may re-encode a PNG without changing its pixels;
            # only the relocation fallback is matched to the input byte hash.
            with Image.open(path) as image:
                if image.format != 'PNG' or image.size != (record['width_px'], record['height_px']):
                    raise ContractError(f'{task.name}: 页图格式或尺寸与结果不一致')
                image.verify()
            pages.append({'page': record['page'], 'width': record['width_px'], 'height': record['height_px'],
                          'sha256': digest(data), 'image': 'data:image/png;base64,' + base64.b64encode(data).decode('ascii')})
        documents.append({'id': identity, 'title': task.name, 'result_sha256': identity,
                          'source_sha256': result['document']['source']['sha256'], 'result': result, 'pages': pages})
    if not documents:
        raise ContractError('至少需要一份识别结果')
    bundle = {'schema_version': 'terminal-review-bundle-1.0', 'title': title,
              'id': digest('|'.join(sorted(seen)).encode()), 'documents': documents}
    assets = ROOT / 'assets'
    html = (assets / 'review.html').read_text(encoding='utf-8')
    # JSON, titles and drawing text are data, never executable markup.
    payload = json.dumps(bundle, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c').replace('&', '\\u0026')
    html = html.replace('/*__REVIEW_SCRIPTS__*/', '\n'.join((assets / name).read_text(encoding='utf-8') for name in ('review-core.js', 'review-xlsx.js', 'review-app.js')))
    html = html.replace('/*__REVIEW_DATA__*/', payload)
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open('x', encoding='utf-8') as stream:
        stream.write(html)
    return {'output': str(output.resolve()), 'documents': len(documents),
            'rows': sum(len(s['rows']) for d in documents for s in d['result']['terminal_strips']),
            'bytes': output.stat().st_size}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--task-dir', action='append', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--page-root', type=Path, help='仅在显式目录中按哈希找回搬移后的单页 PNG')
    parser.add_argument('--title', default='端子排人工核对')
    args = parser.parse_args()
    try:
        print(json.dumps(build_review(args.task_dir, args.output, args.page_root, args.title), ensure_ascii=False))
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise SystemExit(str(error)) from error


if __name__ == '__main__':
    main()
