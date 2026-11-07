from __future__ import annotations

import argparse
import hashlib
import math
from pathlib import Path
from typing import Any, Mapping, Sequence

from PIL import Image

from terminal_common import (
    absolute_path,
    ContractError,
    bbox_to_pixels,
    load_json,
    relative_posix,
    require_mapping,
    require_sequence,
    validate_bbox,
    write_json,
)


CORRIDOR_AXES = {"horizontal", "vertical"}
from view_geometry import (SUPPORTED_ROTATIONS, normalize_rotation, rotate_point, inverse_rotate_point,
    page_point_to_view, view_point_to_page)


def axis_starts(length: int, tile_length: int, overlap: int) -> list[int]:
    if length <= 0:
        raise ContractError("corridor 主轴长度必须大于 0")
    if tile_length <= 0:
        raise ContractError("tile-length 必须大于 0")
    if overlap < 0 or overlap >= tile_length:
        raise ContractError("overlap 必须大于等于 0 且小于 tile-length")
    if length <= tile_length:
        return [0]
    step = tile_length - overlap
    starts = list(range(0, length - tile_length + 1, step))
    final = length - tile_length
    if starts[-1] != final:
        starts.append(final)
    return starts


def _positive_integer(value: Any, name: str, *, allow_zero: bool = False) -> int:
    try:
        result = int(value)
    except (TypeError, ValueError) as exc:
        raise ContractError(f"{name} 必须是整数") from exc
    if isinstance(value, float) and not value.is_integer():
        raise ContractError(f"{name} 必须是整数")
    minimum = 0 if allow_zero else 1
    if result < minimum:
        comparator = "大于等于 0" if allow_zero else "大于 0"
        raise ContractError(f"{name} 必须{comparator}")
    return result


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _pixel_box_to_page_norm(
    pixel_box: Sequence[int], page_width: int, page_height: int
) -> list[float]:
    return [
        pixel_box[0] / page_width,
        pixel_box[1] / page_height,
        pixel_box[2] / page_width,
        pixel_box[3] / page_height,
    ]


def _expand_pixel_box(
    pixel_box: Sequence[int], page_width: int, page_height: int, margin: int
) -> tuple[int, int, int, int]:
    return (
        max(0, int(pixel_box[0]) - margin),
        max(0, int(pixel_box[1]) - margin),
        min(page_width, int(pixel_box[2]) + margin),
        min(page_height, int(pixel_box[3]) + margin),
    )


def _rotate_image_clockwise(image: Image.Image, rotation_degrees: int) -> Image.Image:
    rotation = normalize_rotation(rotation_degrees)
    if rotation == 0:
        return image.copy()
    if rotation == 90:
        return image.transpose(Image.Transpose.ROTATE_270)
    if rotation == 180:
        return image.transpose(Image.Transpose.ROTATE_180)
    return image.transpose(Image.Transpose.ROTATE_90)


def _save_view(
    *,
    page_image: Image.Image,
    page_box_px: Sequence[int],
    page_number: int,
    page_width: int,
    page_height: int,
    rotation_degrees: int,
    view_id: str,
    view_kind: str,
    corridor_id: str,
    output_dir: Path,
    task_root: Path,
    previous_view_id: str | None,
    next_view_id: str | None,
    requires_response: bool,
) -> dict[str, Any]:
    source_box = tuple(int(item) for item in page_box_px)
    if not (
        0 <= source_box[0] < source_box[2] <= page_width
        and 0 <= source_box[1] < source_box[3] <= page_height
    ):
        raise ContractError(f"{view_id} 的像素裁剪框无效: {source_box}")
    source_crop = page_image.crop(source_box)
    view_image = _rotate_image_clockwise(source_crop, rotation_degrees)
    image_path = output_dir / f"{view_id}.png"
    view_image.save(image_path, format="PNG", optimize=True)
    return {
        "view_id": view_id,
        "view_kind": view_kind,
        "corridor_id": corridor_id,
        "page": page_number,
        "image": relative_posix(image_path, task_root),
        "width_px": view_image.width,
        "height_px": view_image.height,
        "page_bbox_norm": _pixel_box_to_page_norm(source_box, page_width, page_height),
        "rotation_degrees": normalize_rotation(rotation_degrees),
        "previous_view_id": previous_view_id,
        "next_view_id": next_view_id,
        "requires_response": requires_response,
        "coordinate_space": "view_normalized",
        "source_bbox_px": list(source_box),
    }


def _coerce_zones(value: Any, name: str) -> list[dict[str, Any]]:
    zones: list[dict[str, Any]] = []
    for item in require_sequence(value, name):
        if isinstance(item, Mapping):
            zones.append(dict(item))
        else:
            zones.append({"bbox_norm": item})
    return zones


def _zones_for_corridor(
    page_entry: Mapping[str, Any],
    corridor: Mapping[str, Any],
    key: str,
    corridor_id: str,
    corridor_count: int,
) -> list[dict[str, Any]]:
    zones = _coerce_zones(corridor.get(key, []), f"{corridor_id}.{key}")
    page_zones = _coerce_zones(page_entry.get(key, []), f"layout page.{key}")
    for zone in page_zones:
        owner = str(zone.get("corridor_id", "")).strip()
        if owner == corridor_id or (not owner and corridor_count == 1):
            zones.append(zone)
    return zones


def _zone_identifier(zone: Mapping[str, Any], view_kind: str, index: int) -> str:
    candidate_keys = ("zone_id", f"{view_kind}_id", "id")
    for key in candidate_keys:
        value = str(zone.get(key, "")).strip()
        if value:
            return value
    return f"{view_kind}-{index:03d}"


def _pdf_object_points(
    item: Mapping[str, Any], page_height: float
) -> tuple[tuple[float, float], tuple[float, float]] | None:
    points = item.get("pts")
    if isinstance(points, Sequence) and not isinstance(points, (str, bytes)) and len(points) >= 2:
        try:
            first = (float(points[0][0]), float(points[0][1]))
            last = (float(points[-1][0]), float(points[-1][1]))
            return first, last
        except (IndexError, TypeError, ValueError):
            pass
    try:
        x0 = float(item["x0"])
        x1 = float(item["x1"])
        if item.get("y0") is not None and item.get("y1") is not None:
            y0 = page_height - float(item["y0"])
            y1 = page_height - float(item["y1"])
        else:
            y0 = float(item["top"])
            y1 = float(item["bottom"])
    except (KeyError, TypeError, ValueError):
        return None
    return (x0, y0), (x1, y1)


def _geometry_segment(
    item: Mapping[str, Any],
    *,
    object_type: str,
    source_object_index: int,
    page_width: float,
    page_height: float,
) -> dict[str, Any] | None:
    points = _pdf_object_points(item, page_height)
    if points is None:
        return None
    normalized: list[list[float]] = []
    for x, y in points:
        if not math.isfinite(x) or not math.isfinite(y):
            return None
        normalized.append(
            [
                max(0.0, min(1.0, x / page_width)),
                max(0.0, min(1.0, y / page_height)),
            ]
        )
    if normalized[0] == normalized[1]:
        return None
    return {
        "object_type": object_type,
        "source_object_index": source_object_index,
        "coordinate_space": "page_normalized",
        "points_norm": normalized,
    }


def _extract_vector_geometry(
    source_pdf: Path,
    source_sha256: str,
    expected_page_count: int,
    evidence_files=None,
) -> dict[str, Any]:
    try:
        from repdf_client import open_pdf
    except ImportError as exc:
        raise ContractError("source-pdf 所需的 PDF 客户端或兼容依赖未安装") from exc

    pages: list[dict[str, Any]] = []
    try:
        with (open_pdf(str(source_pdf), evidence_files=evidence_files) if evidence_files else open_pdf(str(source_pdf))) as pdf:
            if len(pdf.pages) != expected_page_count:
                raise ContractError(
                    f"source-pdf 页数 {len(pdf.pages)} 与 manifest 页数 {expected_page_count} 不一致"
                )
            for page_number, pdf_page in enumerate(pdf.pages, start=1):
                if getattr(pdf_page, 'evidence', {}).get('geometryIncluded') is False:
                    raise ContractError('原生证据仅含文字；请通过 RePDF page_evidence 获取几何并随 geometry 回执导入，或用 --native-evidence 指定完整证据')
                page_width = float(pdf_page.width)
                page_height = float(pdf_page.height)
                if page_width <= 0 or page_height <= 0:
                    raise ContractError(f"source-pdf 第 {page_number} 页尺寸无效")
                segments: list[dict[str, Any]] = []
                for object_type, objects in (
                    ("line", pdf_page.lines),
                    ("curve_edge", pdf_page.curve_edges),
                ):
                    for source_index, raw_item in enumerate(objects):
                        if not isinstance(raw_item, Mapping):
                            continue
                        segment = _geometry_segment(
                            raw_item,
                            object_type=object_type,
                            source_object_index=source_index,
                            page_width=page_width,
                            page_height=page_height,
                        )
                        if segment is not None:
                            segments.append(segment)
                for source_index, raw_item in enumerate(getattr(pdf_page, 'rects', [])):
                    if not isinstance(raw_item, Mapping):
                        continue
                    corners = _pdf_object_points(raw_item, page_height)
                    if corners is None:
                        continue
                    (x0, y0), (x1, y1) = corners
                    left, right = min(x0, x1), max(x0, x1)
                    top, bottom = min(y0, y1), max(y0, y1)
                    points = [(left, top), (right, top), (right, bottom), (left, bottom)]
                    for edge_index in range(4):
                        segment = _geometry_segment(
                            {'pts': [points[edge_index], points[(edge_index + 1) % 4]]},
                            object_type='rect_edge', source_object_index=source_index,
                            page_width=page_width, page_height=page_height,
                        )
                        if segment is not None:
                            segment['source_edge_index'] = edge_index
                            segments.append(segment)
                pages.append(
                    {
                        "page": page_number,
                        "width_points": page_width,
                        "height_points": page_height,
                        "segments": segments,
                    }
                )
    except ContractError:
        raise
    except Exception as exc:
        raise ContractError(f"无法提取 source-pdf 矢量几何: {exc}") from exc

    return {
        "schema_version": "1.1.0",
        "source_pdf": {"name": source_pdf.name, "sha256": source_sha256},
        "coordinate_space": "page_normalized",
        "pages": pages,
    }


def _validate_source_pdf(source_pdf: Path, manifest: Mapping[str, Any]) -> tuple[Path, str]:
    resolved = absolute_path(source_pdf)
    if not resolved.is_file():
        raise ContractError(f"source-pdf 不存在: {resolved}")
    if resolved.suffix.lower() != ".pdf":
        raise ContractError(f"source-pdf 必须是 PDF: {resolved}")
    source = require_mapping(manifest.get("source"), "manifest.source")
    expected_sha256 = str(source.get("sha256", "")).strip().lower()
    if not expected_sha256:
        raise ContractError("manifest.source.sha256 缺失，无法验证 source-pdf")
    actual_sha256 = _sha256_file(resolved)
    if actual_sha256.lower() != expected_sha256:
        raise ContractError("source-pdf SHA-256 与 manifest.source.sha256 不一致")
    return resolved, actual_sha256


def _manifest_native_evidence(manifest: Mapping[str, Any], task_root: Path,
                              page_numbers: set[int]) -> tuple[Path, list[Path]]:
    """Reuse the MCP importer's declared receipts, including their byte identity."""
    binding = require_mapping(manifest['native_evidence'], 'manifest.native_evidence')

    def declared_path(value: Any) -> Path:
        if not isinstance(value, str) or not value.strip():
            raise ContractError('manifest.native_evidence 路径缺失')
        path = Path(value)
        if path.is_absolute() or path.drive:
            raise ContractError('manifest.native_evidence 使用任务目录内的相对路径')
        resolved = (task_root / path).resolve()
        if not resolved.is_relative_to(task_root.resolve()) or not resolved.is_file():
            raise ContractError('manifest.native_evidence 文件缺失或超出任务目录')
        return resolved

    source = declared_path(binding.get('source_pdf'))
    records = require_sequence(binding.get('pages'), 'manifest.native_evidence.pages')
    paths: dict[int, Path] = {}
    for raw_record in records:
        record = require_mapping(raw_record, 'manifest.native_evidence.pages[]')
        page = record.get('page')
        if type(page) is not int or page in paths or page not in page_numbers:
            raise ContractError('manifest.native_evidence 页码重复或与 manifest 不一致')
        path = declared_path(record.get('path'))
        if _sha256_file(path) != record.get('sha256'):
            raise ContractError('manifest.native_evidence SHA-256 与 MCP 导入回执不一致')
        paths[page] = path
    if set(paths) != page_numbers or page_numbers != set(range(1, len(paths) + 1)):
        raise ContractError('manifest.native_evidence 需要完整连续的页面证据')
    return source, [paths[page] for page in sorted(paths)]


def prepare_connection_views(
    manifest_path: Path,
    layout_path: Path,
    source_pdf: Path | None = None,
    output_path: Path | None = None,
    tile_length: int = 1200,
    overlap: int = 200,
    corridor_margin: int = 64,
    native_evidence=None,
) -> Path:
    if native_evidence and source_pdf is None:
        raise ContractError('--native-evidence 需要同时提供 --source-pdf 以核对原件身份')
    manifest_path = absolute_path(manifest_path)
    layout_path = absolute_path(layout_path)
    task_root = manifest_path.parent
    manifest = require_mapping(load_json(manifest_path), "manifest")
    layout = require_mapping(load_json(layout_path), "layout")

    tile_length = _positive_integer(tile_length, "tile-length")
    overlap = _positive_integer(overlap, "overlap", allow_zero=True)
    corridor_margin = _positive_integer(
        corridor_margin, "corridor-margin", allow_zero=True
    )
    if overlap >= tile_length:
        raise ContractError("overlap 必须小于 tile-length")

    manifest_pages = require_sequence(manifest.get("pages"), "manifest.pages")
    page_records: dict[int, Mapping[str, Any]] = {}
    for raw_record in manifest_pages:
        record = require_mapping(raw_record, "manifest.pages[]")
        try:
            page_number = int(record["page"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ContractError("manifest.pages[].page 必须是整数") from exc
        if page_number in page_records:
            raise ContractError(f"manifest page 重复: {page_number}")
        page_records[page_number] = record

    if native_evidence is None and 'native_evidence' in manifest:
        bound_source, native_evidence = _manifest_native_evidence(
            manifest, task_root, set(page_records)
        )
        source_pdf = source_pdf if source_pdf is not None else bound_source

    vector_geometry: dict[str, Any] | None = None
    if source_pdf is not None:
        resolved_pdf, source_sha256 = _validate_source_pdf(source_pdf, manifest)
        vector_geometry = _extract_vector_geometry(
            resolved_pdf, source_sha256, len(page_records), native_evidence
        )

    output_dir = task_root / "raw" / "connection-views"
    output_dir.mkdir(parents=True, exist_ok=True)
    views: list[dict[str, Any]] = []
    seen_corridors: set[str] = set()
    layout_pages = require_sequence(layout.get("pages", []), "layout.pages")
    seen_layout_pages: set[int] = set()

    for raw_page_entry in layout_pages:
        page_entry = require_mapping(raw_page_entry, "layout.pages[]")
        try:
            page_number = int(page_entry["page"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ContractError("layout.pages[].page 必须是整数") from exc
        if page_number in seen_layout_pages:
            raise ContractError(f"layout page 重复: {page_number}")
        seen_layout_pages.add(page_number)
        if page_number not in page_records:
            raise ContractError(f"layout 引用了 manifest 中不存在的页码: {page_number}")

        corridors = require_sequence(
            page_entry.get("connection_corridors", []),
            f"layout page {page_number}.connection_corridors",
        )
        if not corridors:
            continue

        page_record = page_records[page_number]
        page_image_value = str(page_record.get("page_image", "")).strip()
        if not page_image_value:
            raise ContractError(f"manifest 第 {page_number} 页缺少 page_image")
        page_path = Path(page_image_value)
        if not page_path.is_absolute():
            page_path = task_root / page_path
        if not page_path.is_file():
            raise ContractError(f"manifest 指向的页面图不存在: {page_path}")

        with Image.open(page_path) as opened_image:
            page_image = opened_image.convert("RGB")
            page_width, page_height = page_image.size
            declared_width = page_record.get("width_px")
            declared_height = page_record.get("height_px")
            if declared_width is not None and int(declared_width) != page_width:
                raise ContractError(f"manifest 第 {page_number} 页 width_px 与图像不一致")
            if declared_height is not None and int(declared_height) != page_height:
                raise ContractError(f"manifest 第 {page_number} 页 height_px 与图像不一致")

            for corridor_index, raw_corridor in enumerate(corridors, start=1):
                corridor = require_mapping(raw_corridor, "connection_corridors[]")
                corridor_id = str(corridor.get("corridor_id", "")).strip()
                if not corridor_id:
                    raise ContractError("connection corridor 必须提供 corridor_id")
                if corridor_id in seen_corridors:
                    raise ContractError(f"corridor_id 重复: {corridor_id}")
                seen_corridors.add(corridor_id)
                axis = str(corridor.get("axis", "")).strip()
                if axis not in CORRIDOR_AXES:
                    raise ContractError(
                        f"{corridor_id}.axis 必须是 horizontal 或 vertical"
                    )
                rotation = normalize_rotation(
                    corridor.get("rotation_degrees", 0),
                    f"{corridor_id}.rotation_degrees",
                )
                bbox_norm = validate_bbox(
                    corridor.get("bbox_norm"), f"{corridor_id}.bbox_norm"
                )
                corridor_box = _expand_pixel_box(
                    bbox_to_pixels(bbox_norm, page_width, page_height),
                    page_width,
                    page_height,
                    corridor_margin,
                )
                corridor_prefix = f"p{page_number:03d}-c{corridor_index:03d}"

                overview_id = f"{corridor_prefix}-route-overview"
                views.append(
                    _save_view(
                        page_image=page_image,
                        page_box_px=corridor_box,
                        page_number=page_number,
                        page_width=page_width,
                        page_height=page_height,
                        rotation_degrees=rotation,
                        view_id=overview_id,
                        view_kind="route_overview",
                        corridor_id=corridor_id,
                        output_dir=output_dir,
                        task_root=task_root,
                        previous_view_id=None,
                        next_view_id=None,
                        requires_response=False,
                    )
                )

                axis_length = (
                    corridor_box[3] - corridor_box[1]
                    if axis == "vertical"
                    else corridor_box[2] - corridor_box[0]
                )
                starts = axis_starts(axis_length, tile_length, overlap)
                detail_ids = [
                    f"{corridor_prefix}-route-detail-{index:03d}"
                    for index in range(1, len(starts) + 1)
                ]
                for detail_index, start in enumerate(starts):
                    end = min(axis_length, start + tile_length)
                    if axis == "vertical":
                        detail_box = (
                            corridor_box[0],
                            corridor_box[1] + start,
                            corridor_box[2],
                            corridor_box[1] + end,
                        )
                    else:
                        detail_box = (
                            corridor_box[0] + start,
                            corridor_box[1],
                            corridor_box[0] + end,
                            corridor_box[3],
                        )
                    views.append(
                        _save_view(
                            page_image=page_image,
                            page_box_px=detail_box,
                            page_number=page_number,
                            page_width=page_width,
                            page_height=page_height,
                            rotation_degrees=rotation,
                            view_id=detail_ids[detail_index],
                            view_kind="route_detail",
                            corridor_id=corridor_id,
                            output_dir=output_dir,
                            task_root=task_root,
                            previous_view_id=(
                                detail_ids[detail_index - 1]
                                if detail_index > 0
                                else None
                            ),
                            next_view_id=(
                                detail_ids[detail_index + 1]
                                if detail_index + 1 < len(detail_ids)
                                else None
                            ),
                            requires_response=True,
                        )
                    )

                for view_kind, zone_key in (
                    ("attachment", "attachment_zones"),
                    ("endpoint", "endpoint_zones"),
                ):
                    zones = _zones_for_corridor(
                        page_entry,
                        corridor,
                        zone_key,
                        corridor_id,
                        len(corridors),
                    )
                    for zone_index, zone in enumerate(zones, start=1):
                        zone_bbox = validate_bbox(
                            zone.get("bbox_norm"),
                            f"{corridor_id}.{zone_key}[{zone_index - 1}].bbox_norm",
                        )
                        zone_rotation = normalize_rotation(
                            zone.get("rotation_degrees", rotation),
                            f"{corridor_id}.{zone_key}[{zone_index - 1}].rotation_degrees",
                        )
                        view_id = f"{corridor_prefix}-{view_kind}-{zone_index:03d}"
                        zone_record = _save_view(
                            page_image=page_image,
                            page_box_px=bbox_to_pixels(
                                zone_bbox, page_width, page_height
                            ),
                            page_number=page_number,
                            page_width=page_width,
                            page_height=page_height,
                            rotation_degrees=zone_rotation,
                            view_id=view_id,
                            view_kind=view_kind,
                            corridor_id=corridor_id,
                            output_dir=output_dir,
                            task_root=task_root,
                            previous_view_id=None,
                            next_view_id=None,
                            requires_response=True,
                        )
                        zone_record["zone_id"] = _zone_identifier(
                            zone, view_kind, zone_index
                        )
                        views.append(zone_record)

    result: dict[str, Any] = {
        "schema_version": "1.1.0",
        "manifest": relative_posix(manifest_path, task_root),
        "layout": relative_posix(layout_path, task_root),
        "tile_length": tile_length,
        "overlap": overlap,
        "corridor_margin": corridor_margin,
        "views": views,
    }
    if vector_geometry is not None:
        geometry_path = output_dir / "vector-geometry.json"
        write_json(geometry_path, vector_geometry)
        result["vector_geometry"] = relative_posix(geometry_path, task_root)

    resolved_output = (
        absolute_path(output_path)
        if output_path is not None
        else task_root / "connection-view-manifest.json"
    )
    write_json(resolved_output, result)
    return resolved_output


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="按连接走廊生成全长、重叠细节、附件和端点多模态视图"
    )
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--layout", type=Path, required=True)
    parser.add_argument("--source-pdf", type=Path)
    parser.add_argument("--native-evidence", type=Path, action='append', help='已校验 MCP 页面证据；按页序提供，可离线生成几何')
    parser.add_argument("--output", type=Path)
    parser.add_argument("--tile-length", type=int, default=1200)
    parser.add_argument("--overlap", type=int, default=200)
    parser.add_argument("--corridor-margin", type=int, default=64)
    return parser


def main() -> int:
    args = build_parser().parse_args()
    try:
        output = prepare_connection_views(
            args.manifest,
            args.layout,
            source_pdf=args.source_pdf,
            output_path=args.output,
            tile_length=args.tile_length,
            overlap=args.overlap,
            corridor_margin=args.corridor_margin,
            native_evidence=args.native_evidence,
        )
    except ContractError as exc:
        raise SystemExit(str(exc)) from exc
    print(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
