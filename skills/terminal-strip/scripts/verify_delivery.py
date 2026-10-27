"""Verify and optionally package the same drawing artifacts consumed by XDTerminal.

This checks delivery consistency, not visual recognition accuracy. It never
repairs observations, changes the canonical JSON, or invents missing topology.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path, PurePosixPath
import shutil
import tempfile
import zipfile

from PIL import Image, ImageChops
from openpyxl import load_workbook

from export_results import build_workbook, validate_final_result, verify_workbook, statistics
from prepare_pages import sha256_file
from terminal_common import ContractError, load_json, write_json, bbox_to_pixels
from runtime_support import filesystem_path
from quality_audit import verify_quality_audit
from conductor_labels import validate_conductor_labels
from drawing_inventory import verify_inventory


REFERENCES = Path(__file__).resolve().parents[1] / 'references'
REQUIRED = (
    'terminal-result.json', 'terminal-result.xlsx', 'manifest.json', 'layout.json',
    'crop-manifest.json', 'review-queue.json', 'validation-report.json',
    'recognition-report.md', 'evidence/evidence-manifest.json',
    'evidence/layout-evidence-manifest.json',
)
OPTIONAL = (
    'terminal-result.draft.json', 'source-identity.json', 'connection-layout.json',
    'connection-view-manifest.json', 'drawing-identity.json', 'terminal-semantics.json',
    'run-metrics.json', 'terminal-review.html', 'drawing-inventory-manifest.json', 'raw/inventory-native-text.json',
    'human-review.json', 'original-terminal-result.json',
)


def artifact_path(root: Path, relative: str) -> Path:
    root = filesystem_path(root)
    if not isinstance(relative, str):
        raise ContractError('文件引用必须是相对路径')
    name = PurePosixPath(relative.replace('\\', '/'))
    if not name.parts or name.is_absolute() or '..' in name.parts or ':' in relative:
        raise ContractError(f'文件引用越出任务目录: {relative}')
    path = root.joinpath(*name.parts)
    if not path.resolve().is_relative_to(root) or any(p.is_symlink() for p in [path, *path.parents] if p.is_relative_to(root)):
        raise ContractError(f'文件引用越出任务目录或使用符号链接: {relative}')
    if not path.is_file() or not path.stat().st_size:
        raise ContractError(f'缺少或为空的交付文件: {relative}')
    return path


def verify_crop_pixels(manifest: dict, crops: dict, add, check) -> None:
    """Verify that the observations came from crops of the delivered page."""
    pages = {page['page']: page for page in manifest['pages']}
    regions = crops.get('regions', [])
    check(all(region.get('page') in pages for region in regions), '裁图引用了未知原页')
    for page_number, page in pages.items():
        with Image.open(add(page['page_image'])) as source:
            source = source.convert('RGB')
            for region in (item for item in regions if item.get('page') == page_number):
                region_box = bbox_to_pixels(region['bbox_norm'], *source.size)
                for item, box in [(region, region_box), *(
                    (tile, bbox_to_pixels(tile['page_bbox_norm'], *source.size))
                    for tile in region.get('tiles', []))]:
                    with Image.open(add(item['image'])) as crop:
                        expected = source.crop(box)
                        matches = crop.size == expected.size and ImageChops.difference(
                            crop.convert('RGB'), expected).getbbox() is None
                        check(matches, f"{item['image']}: 裁图像素与当前整页不一致，请重新裁图并完成视觉核对")
                        if item is not region:
                            local = item.get('region_bbox_px', [])
                            check(len(local) == 4 and list(box) == [
                                region_box[0] + local[0], region_box[1] + local[1],
                                region_box[0] + local[2], region_box[1] + local[3]],
                                f"{item['image']}: 局部裁图坐标与原页映射不一致")


def verify_delivery(task_dir: Path, *, source: Path | None = None,
                    require_connectivity: bool = False, require_quality_audit: bool = False,
                    visual_hashes: list[str] | None = None) -> dict:
    root = filesystem_path(task_dir).resolve()
    source = filesystem_path(source) if source is not None else None
    errors, warnings = [], []
    files: dict[str, Path] = {}

    def add(name):
        path = artifact_path(root, name)
        files[path.relative_to(root).as_posix()] = path
        return path

    def check(condition, message):
        if not condition:
            errors.append(message)

    def png(name, size=None):
        with Image.open(add(name)) as image:
            check(image.format == 'PNG', f'{name}: 必须为 PNG')
            if size:
                check(image.size == size, f'{name}: 图像尺寸与清单不一致')
            image.verify()

    def images(value):
        if isinstance(value, dict):
            for key, child in value.items():
                if key in ('image', 'page_image', 'overview_image') and child:
                    size = (value['width_px'], value['height_px']) if key != 'overview_image' and 'width_px' in value else None
                    png(child, size)
                elif isinstance(child, (dict, list)):
                    images(child)
        elif isinstance(value, list):
            for child in value:
                images(child)

    report = {'schema_version': '1.0.0', 'delivery_valid': False,
              'recognition_accuracy_verified': False, 'source_verified': False,
              'host_receipts_checked': visual_hashes is not None,
              'host_receipts_status': 'checked' if visual_hashes is not None else 'pending_parent_verification',
              'require_connectivity': require_connectivity, 'errors': errors, 'warnings': warnings}
    for name in REQUIRED:
        try:
            add(name)
        except (OSError, ValueError) as exc:
            errors.append(str(exc))
    try:
        result = load_json(add('terminal-result.json'))
        report.update(result_status=result.get('result_status'), **statistics(result))
        report['result_json_sha256'] = sha256_file(files['terminal-result.json'])
        schema_errors = validate_final_result(result, REFERENCES / 'terminal-result.schema.json')
        errors.extend(schema_errors)
        if schema_errors:
            raise ContractError('结果 Schema 无效，停止关联文件校验')
        check(result['result_status'] in ('valid', 'needs_review'), '结果为 invalid，不能交付')
        for key in ('schema_valid', 'coordinates_valid', 'evidence_valid', 'review_queue_consistent', 'excel_consistent'):
            check(result['validation'].get(key) is True, f'结果校验未通过: {key}')
        check(not result['validation']['errors'], '结果包含硬错误')
        source_hash = result['document']['source']['sha256']
        if source is not None:
            report['source_verified'] = sha256_file(source) == source_hash
            check(report['source_verified'], '指定源文件 SHA-256 与结果不一致')
        else:
            warnings.append('仅核对包内源文件身份；未提供原始输入进行独立哈希核对')

        manifest = load_json(add('manifest.json'))
        layout = load_json(add('layout.json'))
        errors.extend(validate_final_result(layout, REFERENCES / 'layout.schema.json'))
        check(manifest['source'] == result['document']['source'], 'manifest 与结果的源文件身份不一致')
        count = result['document']['page_count']
        expected = set(range(1, count + 1))
        check(manifest['page_count'] == count, 'manifest 页数不一致')
        evidence_manifest = load_json(add('evidence/evidence-manifest.json'))
        layout_evidence = load_json(add('evidence/layout-evidence-manifest.json'))
        for label, value in [('result', result), ('manifest', manifest), ('layout', layout),
                             ('evidence', evidence_manifest), ('layout-evidence', layout_evidence)]:
            pages = value['pages']
            check(len(pages) == count and {p['page'] for p in pages} == expected, f'{label}: 页码重复、缺失或越界')
        dimensions = {p['page']: (p['width_px'], p['height_px']) for p in result['pages']}
        for page in manifest['pages']:
            index = page['page']
            check((page['width_px'], page['height_px']) == dimensions[index], 'manifest 与结果的坐标尺寸不一致')
            check(page['page_image'] == f'raw/pages/page-{index:03d}.png', '原始页图文件名不符合交付约定')
            png(page['page_image'], dimensions[index])
            png(page['overview_image'])
        for page in evidence_manifest['pages']:
            index = page['page']
            check(page['image'] == f'evidence/page-{index:03d}-annotated.png', '证据图文件名不符合交付约定')
            png(page['image'], dimensions[index])
            check(page['terminal_strip_count'] == sum(s['page'] == index for s in result['terminal_strips']), '证据图清单的端子排数量已过期')
            check(page['evidence_count'] == sum(e['page'] == index for e in result['evidence']), '证据图清单的证据数量已过期')
            images(page.get('focused_images', []))
        images(layout_evidence)
        crops = load_json(add('crop-manifest.json'))
        images(crops)
        verify_crop_pixels(manifest, crops, add, check)
        quality_errors, quality_warnings, quality = verify_quality_audit(root, result, crops, add,
            required=require_quality_audit, visual_hashes=visual_hashes)
        errors.extend(quality_errors)
        warnings.extend(quality_warnings)
        report['quality_audit'] = quality
        for evidence in result['evidence']:
            if evidence.get('source_response'):
                add(evidence['source_response'])

        network = result.get('connection_network')
        report['has_connectivity'] = network is not None
        if require_connectivity:
            check(network is not None, '本次要求接线网络，但 connection_network 缺失')
            if require_quality_audit:
                inventory_errors, inventory_warnings, inventory = verify_inventory(
                    root, manifest, result, report['result_json_sha256'], add, visual_hashes=visual_hashes)
                errors.extend(inventory_errors)
                warnings.extend(inventory_warnings)
                report['drawing_inventory'] = inventory
            if network and network.get('cables'):
                check(any(edge.get('edge_type') == 'core_branch' for edge in network.get('edges', [])),
                      '完整识别已发现电缆，但缺少端子到芯线的直接连接；请完成引出线追踪后交付')
        if network is not None:
            errors.extend(validate_conductor_labels(network))
            check(result['validation'].get('topology_valid') is True, '接线网络校验未通过')
            connection_views = load_json(add('connection-view-manifest.json'))
            images(connection_views)
            required_views = [view for view in connection_views.get('views', []) if view.get('requires_response') is True]
            if require_connectivity and network.get('cables'):
                check(bool(required_views), '完整识别已发现电缆，但缺少必需连接视图')
            report['connection_views'] = {'required': len(required_views), 'hostViewed': None}
            if visual_hashes is not None:
                viewed = set(visual_hashes)
                observed = 0
                for view in required_views:
                    seen = sha256_file(add(view['image'])) in viewed
                    check(seen, f"{view.get('view_id', view['image'])}: 缺少宿主连接视图查看回执，请用 read/view_image 打开当前图片")
                    observed += int(seen)
                report['connection_views']['hostViewed'] = observed
            check(any((root / 'raw/topology-responses').glob('*.json')), '缺少原始接线网络响应')
        else:
            warnings.append('未交付接线网络；不能视为包含电缆清单和连接拓扑的完整识别')

        digest = report['result_json_sha256']
        queue = load_json(add('review-queue.json'))
        check(queue.get('items') == result['review_queue'], '复核清单与结果不一致')
        check(queue.get('document_sha256') == source_hash and queue.get('result_json_sha256') == digest, '复核清单哈希不一致或已过期')
        validation = load_json(add('validation-report.json'))
        check(validation.get('result_json_sha256') == digest, '校验报告哈希不一致或已过期')
        check(validation.get('final_schema_valid') is True and validation.get('excel_consistent') is True and not validation.get('errors'), '校验报告未通过')
        check(digest in add('recognition-report.md').read_text(encoding='utf-8'), '识别报告没有当前结果哈希')
        workbook, cells = build_workbook(result, digest)
        expected_sheets = {sheet.title: list(sheet.values) for sheet in workbook.worksheets}
        workbook.close()
        errors.extend(verify_workbook(add('terminal-result.xlsx'), cells))
        with_workbook = load_workbook(files['terminal-result.xlsx'], read_only=True, data_only=False)
        try:
            check(with_workbook.properties.identifier == digest, 'Excel 绑定的 JSON 哈希不一致')
            check(with_workbook.sheetnames == list(expected_sheets), 'Excel 工作表顺序/集合不一致')
            normalize = lambda rows: [[None if value == '' else value for value in row] for row in rows]
            for name, rows in expected_sheets.items():
                if name in with_workbook.sheetnames:
                    check(normalize(list(with_workbook[name].values)) == normalize(rows), f'Excel {name} 内容不一致')
        finally:
            with_workbook.close()

        # Include stable audit artifacts, not temporary helpers or unrelated task files.
        for name in OPTIONAL:
            if (root / name).exists():
                add(name)
        if (root / 'terminal-review.html').exists():
            from build_review import verify_review_html
            verify_review_html(root / 'terminal-review.html', report['result_json_sha256'])
        for folder in ('raw', 'evidence', 'validation'):
            for path in sorted((root / folder).rglob('*')):
                if path.is_symlink():
                    raise ContractError(f'交付目录包含符号链接: {path.relative_to(root)}')
                if path.is_file():
                    add(path.relative_to(root).as_posix())
    except (OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile) as exc:
        errors.append(str(exc))

    report['files'] = [{'path': name, 'size_bytes': path.stat().st_size, 'sha256': sha256_file(path)}
                       for name, path in sorted(files.items())]
    report['delivery_valid'] = not errors
    return report


def package_delivery(task_dir: Path, archive: Path, report: dict) -> None:
    if not report['delivery_valid']:
        raise ContractError('交付校验未通过，不能生成成果包')
    root, archive = task_dir.resolve(), archive.resolve()
    if archive.exists() or archive.is_relative_to(root):
        raise ContractError('成果包必须是任务目录外的新文件，保留已有文件')
    archive.parent.mkdir(parents=True, exist_ok=True)
    # Assemble completely before publishing; exclusive creation preserves earlier packages.
    with tempfile.TemporaryFile(dir=archive.parent) as stream:
        with zipfile.ZipFile(stream, 'w', compression=zipfile.ZIP_DEFLATED) as bundle:
            for item in report['files']:
                path = artifact_path(root, item['path'])
                if sha256_file(path) != item['sha256']:
                    raise ContractError(f"打包前文件已变化: {item['path']}")
                bundle.write(path, item['path'])
            bundle.writestr('delivery-manifest.json', json.dumps(report, ensure_ascii=False, indent=2) + '\n')
        stream.seek(0)
        with archive.open('xb') as destination:
            try:
                shutil.copyfileobj(stream, destination)
            except BaseException:
                destination.close()
                archive.unlink(missing_ok=True)
                raise


def main() -> int:
    parser = argparse.ArgumentParser(description='校验 XDTerminal 兼容的成果目录，可选打包；不修改识别事实')
    parser.add_argument('--task-dir', type=Path, required=True)
    parser.add_argument('--source', type=Path, help='prepare_pages 的实际 PDF/图片输入；CAD 原件另保留 source-identity.json')
    parser.add_argument('--require-connectivity', action='store_true')
    parser.add_argument('--require-quality-audit', action='store_true')
    parser.add_argument('--archive', type=Path, help='任务目录外的新 ZIP 文件')
    args = parser.parse_args()
    report = verify_delivery(args.task_dir, source=args.source, require_connectivity=args.require_connectivity,
                             require_quality_audit=args.require_quality_audit)
    write_json(args.task_dir / 'delivery-manifest.json', report)
    if report['delivery_valid'] and args.archive:
        package_delivery(args.task_dir, args.archive, report)
    print(json.dumps({k: v for k, v in report.items() if k != 'files'}, ensure_ascii=False))
    return 0 if report['delivery_valid'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
