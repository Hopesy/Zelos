from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any, Mapping

from PIL import Image, ImageDraw, ImageFont

from terminal_common import (
    ContractError,
    bbox_to_pixels,
    load_json,
    relative_posix,
    require_mapping,
    require_sequence,
    write_json,
)


ORIENTATION_COLORS = {
    "horizontal": (30, 110, 220),
    "vertical": (20, 165, 80),
    "unknown": (220, 45, 45),
}


def draw_label(draw, bbox, label: str, color, stroke: int) -> None:
    draw.rectangle(bbox, outline=color, width=stroke)
    font = ImageFont.load_default()
    text_bbox = draw.textbbox((0, 0), label, font=font)
    width = text_bbox[2] - text_bbox[0] + 6
    height = text_bbox[3] - text_bbox[1] + 4
    left = bbox[0]
    top = max(0, bbox[1] - height)
    draw.rectangle((left, top, left + width, top + height), fill=color)
    draw.text((left + 3, top + 2), label, fill=(255, 255, 255), font=font)


def draw_layout(manifest_path: Path, layout_path: Path, output_dir: Path | None = None) -> Path:
    manifest_path = manifest_path.expanduser().resolve()
    layout_path = layout_path.expanduser().resolve()
    task_root = manifest_path.parent
    manifest = require_mapping(load_json(manifest_path), "manifest")
    layout = require_mapping(load_json(layout_path), "layout")
    output_dir = output_dir.expanduser().resolve() if output_dir else task_root / "evidence"
    output_dir.mkdir(parents=True, exist_ok=True)

    manifest_pages = {
        int(page["page"]): page
        for page in require_sequence(manifest.get("pages"), "manifest.pages")
        if isinstance(page, Mapping)
    }
    layout_pages = {
        int(page["page"]): page
        for page in require_sequence(layout.get("pages"), "layout.pages")
        if isinstance(page, Mapping)
    }
    records: list[dict[str, Any]] = []
    for page_number, page_record in sorted(manifest_pages.items()):
        page_image_path = task_root / str(page_record["page_image"])
        if not page_image_path.is_file():
            raise ContractError(f"页面图不存在: {page_image_path}")
        with Image.open(page_image_path) as source:
            image = source.convert("RGB")
        draw = ImageDraw.Draw(image)
        stroke = max(3, round(max(image.size) / 1400))
        regions = layout_pages.get(page_number, {}).get("terminal_regions", [])
        for region in regions:
            orientation = str(region.get("orientation", "unknown"))
            color = ORIENTATION_COLORS.get(orientation, ORIENTATION_COLORS["unknown"])
            bbox = bbox_to_pixels(region["bbox_norm"], image.width, image.height)
            draw_label(
                draw,
                bbox,
                f"{region['region_id']}:{orientation}",
                color,
                stroke,
            )
        output_path = output_dir / f"page-{page_number:03d}-layout.png"
        temporary = output_path.with_suffix(".tmp")
        image.save(temporary, format="PNG", optimize=True)
        temporary.replace(output_path)
        records.append(
            {
                "page": page_number,
                "image": relative_posix(output_path, task_root),
                "region_count": len(regions),
            }
        )
    manifest_output = output_dir / "layout-evidence-manifest.json"
    write_json(
        manifest_output,
        {
            "schema_version": "1.0.0",
            "layout": relative_posix(layout_path, task_root),
            "pages": records,
            "legend": {
                "blue": "horizontal",
                "green": "vertical",
                "red": "unknown"
            },
        },
    )
    return manifest_output


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="在原始页面图上标注端子排布局区域和方向")
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--layout", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path)
    return parser


def main() -> int:
    args = build_parser().parse_args()
    try:
        output = draw_layout(args.manifest, args.layout, args.output_dir)
    except ContractError as exc:
        raise SystemExit(str(exc)) from exc
    print(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
