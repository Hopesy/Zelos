from __future__ import annotations

import argparse
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Mapping

from PIL import Image

from terminal_common import (
    ContractError,
    bbox_to_pixels,
    load_json,
    relative_posix,
    require_mapping,
    require_sequence,
    validate_bbox,
    write_json,
)


STRIP_ORIENTATIONS = {"horizontal", "vertical", "unknown"}
PAGE_LAYOUTS = {"horizontal", "vertical", "mixed", "unknown"}


def axis_starts(length: int, tile_size: int, overlap: int) -> list[int]:
    if length <= tile_size:
        return [0]
    step = tile_size - overlap
    if step <= 0:
        raise ContractError("tile-overlap 必须小于 tile-size")
    starts = list(range(0, max(1, length - tile_size + 1), step))
    final = length - tile_size
    if starts[-1] != final:
        starts.append(final)
    return starts


def tile_boxes(width: int, height: int, tile_size: int, overlap: int) -> Iterable[tuple[int, int, int, int]]:
    for top in axis_starts(height, tile_size, overlap):
        for left in axis_starts(width, tile_size, overlap):
            yield left, top, min(width, left + tile_size), min(height, top + tile_size)


def strip_tile_boxes(width: int, height: int, orientation: str, tile_size: int,
                     overlap: int) -> Iterable[tuple[int, int, int, int]]:
    """Split along the row sequence while keeping both wiring columns intact."""
    if orientation not in {"vertical", "horizontal"}:
        yield from tile_boxes(width, height, tile_size, overlap)
        return
    length = height if orientation == "vertical" else width
    start = 0
    while True:
        end = min(length, start + tile_size)
        yield (0, start, width, end) if orientation == "vertical" else (start, 0, end, height)
        if end == length:
            break
        start = end - overlap


def pixel_box_to_page_norm(
    page_box: tuple[int, int, int, int], page_width: int, page_height: int
) -> list[float]:
    return [
        page_box[0] / page_width,
        page_box[1] / page_height,
        page_box[2] / page_width,
        page_box[3] / page_height,
    ]


def validate_layout(layout: Mapping[str, Any], manifest_pages: set[int]) -> list[Mapping[str, Any]]:
    if layout.get("schema_version") not in {"1.0.0", "1.1.0"}:
        raise ContractError("layout.json schema_version 必须为 1.0.0 或 1.1.0")
    pages = require_sequence(layout.get("pages"), "layout.pages")
    validated: list[Mapping[str, Any]] = []
    seen_regions: set[str] = set()
    for page_entry in pages:
        page_entry = require_mapping(page_entry, "layout.pages[]")
        try:
            page_number = int(page_entry.get("page"))
        except (TypeError, ValueError) as exc:
            raise ContractError("layout page 必须是整数") from exc
        if page_number not in manifest_pages:
            raise ContractError(f"layout 引用了不存在的页码: {page_number}")
        page_layout = page_entry.get("layout_orientation", "unknown")
        if page_layout not in PAGE_LAYOUTS:
            raise ContractError(f"无效 page.layout_orientation: {page_layout}")
        regions = require_sequence(page_entry.get("terminal_regions", []), "terminal_regions")
        for region in regions:
            region = dict(require_mapping(region, "terminal_regions[]"))
            region_id = str(region.get("region_id", "")).strip()
            if not region_id:
                raise ContractError("每个端子排区域必须提供 region_id")
            if region_id in seen_regions:
                raise ContractError(f"region_id 重复: {region_id}")
            seen_regions.add(region_id)
            orientation = region.get("orientation", "unknown")
            if orientation not in STRIP_ORIENTATIONS:
                raise ContractError(
                    f"单个端子排方向只能是 horizontal/vertical/unknown: {region_id}"
                )
            region["bbox_norm"] = validate_bbox(region.get("bbox_norm"), f"{region_id}.bbox_norm")
            confidence = float(region.get("confidence", 0.0))
            if not 0.0 <= confidence <= 1.0:
                raise ContractError(f"{region_id}.confidence 必须在 0-1 之间")
            region["confidence"] = confidence
            region["page"] = page_number
            validated.append(region)
    return validated


def crop_regions(
    manifest_path: Path,
    layout_path: Path,
    output_path: Path | None = None,
    tile_size: int = 2400,
    tile_overlap: int = 240,
    strip_tile_size: int | None = None,
) -> Path:
    manifest_path = manifest_path.expanduser().resolve()
    layout_path = layout_path.expanduser().resolve()
    task_root = manifest_path.parent
    manifest = require_mapping(load_json(manifest_path), "manifest")
    layout = require_mapping(load_json(layout_path), "layout")
    if tile_size < 512:
        raise ContractError("tile-size 不能小于 512")
    if tile_overlap < 0 or tile_overlap >= tile_size:
        raise ContractError("tile-overlap 必须在 0 和 tile-size 之间")
    if strip_tile_size is not None and (strip_tile_size < 512 or tile_overlap >= strip_tile_size):
        raise ContractError("strip-tile-size 必须至少为 512 且大于 tile-overlap")

    manifest_page_list = require_sequence(manifest.get("pages"), "manifest.pages")
    page_records: dict[int, Mapping[str, Any]] = {}
    for page_record in manifest_page_list:
        page_record = require_mapping(page_record, "manifest.pages[]")
        page_records[int(page_record["page"])] = page_record
    regions = validate_layout(layout, set(page_records))

    crop_dir = task_root / "raw" / "crops"
    crop_dir.mkdir(parents=True, exist_ok=True)
    crop_records = []
    for region in regions:
        page_number = int(region["page"])
        page_record = page_records[page_number]
        page_path = task_root / str(page_record["page_image"])
        if not page_path.is_file():
            raise ContractError(f"manifest 指向的页面图不存在: {page_path}")
        with Image.open(page_path) as page_image:
            page_image.load()
            page_width, page_height = page_image.size
            region_box_px = bbox_to_pixels(region["bbox_norm"], page_width, page_height)
            region_image = page_image.crop(region_box_px)

        region_id = str(region["region_id"])
        region_crop_path = crop_dir / f"{region_id}.png"
        region_image.save(region_crop_path, format="PNG", optimize=True)
        tile_records = []
        # A square grid can split a terminal row across two images and detach
        # its number from either wiring column. Known strip directions must
        # preserve the entire cross-axis even when callers use CLI defaults.
        boxes = strip_tile_boxes(region_image.width, region_image.height, str(region["orientation"]),
                                 strip_tile_size or tile_size, tile_overlap)
        for tile_index, local_box in enumerate(boxes, start=1):
            tile_id = f"{region_id}-tile-{tile_index:03d}"
            tile_path = crop_dir / f"{tile_id}.png"
            region_image.crop(local_box).save(tile_path, format="PNG", optimize=True)
            page_box_px = (
                region_box_px[0] + local_box[0],
                region_box_px[1] + local_box[1],
                region_box_px[0] + local_box[2],
                region_box_px[1] + local_box[3],
            )
            tile_records.append(
                {
                    "tile_id": tile_id,
                    "image": relative_posix(tile_path, task_root),
                    "width_px": local_box[2] - local_box[0],
                    "height_px": local_box[3] - local_box[1],
                    "region_bbox_px": list(local_box),
                    "page_bbox_norm": pixel_box_to_page_norm(
                        page_box_px, page_width, page_height
                    ),
                }
            )
        crop_records.append(
            {
                "page": page_number,
                "region_id": region_id,
                "orientation": region.get("orientation", "unknown"),
                "order_direction": region.get("order_direction", "unknown"),
                "confidence": region["confidence"],
                "needs_review": bool(region.get("needs_review", False)),
                "review_reasons": list(region.get("review_reasons", [])),
                "bbox_norm": region["bbox_norm"],
                "image": relative_posix(region_crop_path, task_root),
                "width_px": region_image.width,
                "height_px": region_image.height,
                "tiles": tile_records,
            }
        )

    result = {
        "schema_version": "1.0.0",
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "manifest": relative_posix(manifest_path, task_root),
        "layout": relative_posix(layout_path, task_root),
        "tile_size": tile_size,
        "strip_tile_size": strip_tile_size or tile_size,
        "tile_overlap": tile_overlap,
        "regions": crop_records,
    }
    output_path = (
        output_path.expanduser().resolve() if output_path else task_root / "crop-manifest.json"
    )
    write_json(output_path, result)
    return output_path


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="按 layout.json 裁剪端子排区域，并生成带坐标变换的重叠切片"
    )
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--layout", type=Path, required=True)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--tile-size", type=int, default=2400)
    parser.add_argument("--strip-tile-size", type=int, help="沿已知端子行序方向切片的长度；默认使用 tile-size，并保留完整业务列")
    parser.add_argument("--tile-overlap", type=int, default=240)
    return parser


def main() -> int:
    args = build_parser().parse_args()
    try:
        output = crop_regions(
            args.manifest,
            args.layout,
            output_path=args.output,
            tile_size=args.tile_size,
            tile_overlap=args.tile_overlap,
            strip_tile_size=args.strip_tile_size,
        )
    except ContractError as exc:
        raise SystemExit(str(exc)) from exc
    print(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
