from __future__ import annotations

import argparse
import re
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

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


COLORS = {
    "strip": (20, 90, 220),
    "row": (20, 170, 80),
    "review": (220, 40, 40),
    "evidence": (245, 145, 20),
    "core_branch": (0, 145, 190),
    "jumper": (190, 30, 180),
    "wire": (70, 70, 70),
    "continuation": (125, 90, 190),
}

CABLE_COLORS = [
    (0, 92, 230),
    (230, 90, 0),
    (0, 150, 85),
    (175, 35, 80),
    (115, 70, 190),
    (25, 145, 175),
]
SAFE_FILENAME = re.compile(r"[^0-9A-Za-z._-]+")


def draw_box(
    draw: ImageDraw.ImageDraw,
    bbox_px: tuple[int, int, int, int],
    color: tuple[int, int, int],
    width: int,
    label: str | None = None,
) -> None:
    draw.rectangle(bbox_px, outline=color, width=width)
    if not label:
        return
    font = ImageFont.load_default()
    text_bbox = draw.textbbox((0, 0), label, font=font)
    label_width = text_bbox[2] - text_bbox[0] + 6
    label_height = text_bbox[3] - text_bbox[1] + 4
    left = bbox_px[0]
    top = max(0, bbox_px[1] - label_height)
    draw.rectangle((left, top, left + label_width, top + label_height), fill=color)
    draw.text((left + 3, top + 2), label, fill=(255, 255, 255), font=font)


def point_to_pixels(point: Sequence[float], width: int, height: int) -> tuple[int, int]:
    return round(float(point[0]) * width), round(float(point[1]) * height)


def draw_polyline(
    draw: ImageDraw.ImageDraw,
    points: Sequence[Sequence[float]],
    image_width: int,
    image_height: int,
    color: tuple[int, int, int],
    width: int,
) -> None:
    if len(points) < 2:
        return
    draw.line(
        [point_to_pixels(point, image_width, image_height) for point in points],
        fill=color,
        width=width,
        joint="curve",
    )


def iter_network_points(
    network: Mapping[str, Any], page: int
) -> Iterable[Sequence[float]]:
    for cable in network.get("cables", []):
        if int(cable.get("page", page)) != page:
            continue
        for polyline in cable.get("route_polylines_norm", []):
            yield from polyline
    for edge in network.get("edges", []):
        if int(edge.get("page", page)) != page:
            continue
        yield from edge.get("polyline_norm", [])
    for node in network.get("nodes", []):
        if int(node.get("page", page)) == page:
            yield node["point_norm"]


def focus_points_for_strip(
    strip: Mapping[str, Any], network: Mapping[str, Any]
) -> list[Sequence[float]]:
    strip_id = str(strip["strip_id"])
    nodes = {str(item["node_id"]): item for item in network.get("nodes", [])}
    conductors = {
        str(item["conductor_id"]): item for item in network.get("conductors", [])
    }
    related_node_ids = {
        node_id
        for node_id, node in nodes.items()
        if str((node.get("terminal_ref") or {}).get("strip_id", "")) == strip_id
    }
    related_edge_ids: set[str] = set()
    related_cable_ids: set[str] = set()
    points: list[Sequence[float]] = [
        [strip["bbox_norm"][0], strip["bbox_norm"][1]],
        [strip["bbox_norm"][2], strip["bbox_norm"][3]],
    ]
    for edge in network.get("edges", []):
        if str(edge.get("from_node_id")) not in related_node_ids and str(
            edge.get("to_node_id")
        ) not in related_node_ids:
            continue
        related_edge_ids.add(str(edge["edge_id"]))
        points.extend(edge.get("polyline_norm", []))
        cable_id = edge.get("cable_id")
        conductor = conductors.get(str(edge.get("conductor_id", "")), {})
        cable_id = cable_id or conductor.get("cable_id")
        if cable_id:
            related_cable_ids.add(str(cable_id))
    for cable in network.get("cables", []):
        if str(cable.get("cable_id")) in related_cable_ids:
            for polyline in cable.get("route_polylines_norm", []):
                points.extend(polyline)
    for node_id in related_node_ids:
        points.append(nodes[node_id]["point_norm"])
    return points


def expanded_pixel_bounds(
    points: Sequence[Sequence[float]], width: int, height: int, margin_ratio: float = 0.025
) -> tuple[int, int, int, int]:
    xs = [float(point[0]) for point in points]
    ys = [float(point[1]) for point in points]
    margin_x = max(24, round(width * margin_ratio))
    margin_y = max(24, round(height * margin_ratio))
    return (
        max(0, round(min(xs) * width) - margin_x),
        max(0, round(min(ys) * height) - margin_y),
        min(width, round(max(xs) * width) + margin_x),
        min(height, round(max(ys) * height) + margin_y),
    )


def draw_evidence(
    manifest_path: Path,
    result_path: Path,
    output_dir: Path | None = None,
) -> Path:
    manifest_path = manifest_path.expanduser().resolve()
    result_path = result_path.expanduser().resolve()
    task_root = manifest_path.parent
    manifest = require_mapping(load_json(manifest_path), "manifest")
    result = require_mapping(load_json(result_path), "terminal-result")
    output_dir = output_dir.expanduser().resolve() if output_dir else task_root / "evidence"
    output_dir.mkdir(parents=True, exist_ok=True)

    page_records = {
        int(item["page"]): item
        for item in require_sequence(manifest.get("pages"), "manifest.pages")
        if isinstance(item, Mapping)
    }
    strips_by_page: dict[int, list[Mapping[str, Any]]] = {}
    for strip in require_sequence(result.get("terminal_strips"), "terminal-result.terminal_strips"):
        strip = require_mapping(strip, "terminal-result.terminal_strips[]")
        strips_by_page.setdefault(int(strip["page"]), []).append(strip)
    evidence_by_page: dict[int, list[Mapping[str, Any]]] = {}
    for evidence in require_sequence(result.get("evidence"), "terminal-result.evidence"):
        evidence = require_mapping(evidence, "terminal-result.evidence[]")
        evidence_by_page.setdefault(int(evidence["page"]), []).append(evidence)
    network = require_mapping(result.get("connection_network") or {}, "connection_network")
    cables_by_page: dict[int, list[Mapping[str, Any]]] = {}
    for cable in network.get("cables", []):
        cables_by_page.setdefault(int(cable["page"]), []).append(cable)
    nodes_by_page: dict[int, list[Mapping[str, Any]]] = {}
    for node in network.get("nodes", []):
        nodes_by_page.setdefault(int(node["page"]), []).append(node)
    edges_by_page: dict[int, list[Mapping[str, Any]]] = {}
    node_index = {str(item["node_id"]): item for item in network.get("nodes", [])}
    for edge in network.get("edges", []):
        page = edge.get("page")
        if page is None:
            page = node_index.get(str(edge.get("from_node_id")), {}).get("page", 1)
        edges_by_page.setdefault(int(page), []).append(edge)

    output_records = []
    for page_number, page_record in sorted(page_records.items()):
        page_image_path = task_root / str(page_record["page_image"])
        if not page_image_path.is_file():
            raise ContractError(f"页面图不存在: {page_image_path}")
        with Image.open(page_image_path) as source_image:
            image = source_image.convert("RGB")
        draw = ImageDraw.Draw(image)
        stroke = max(2, round(max(image.size) / 1800))

        page_cables = sorted(
            cables_by_page.get(page_number, []), key=lambda item: str(item["cable_id"])
        )
        cable_color_by_id = {
            str(cable["cable_id"]): CABLE_COLORS[index % len(CABLE_COLORS)]
            for index, cable in enumerate(page_cables)
        }
        for cable in page_cables:
            color = cable_color_by_id[str(cable["cable_id"])]
            for polyline in cable.get("route_polylines_norm", []):
                draw_polyline(
                    draw,
                    polyline,
                    image.width,
                    image.height,
                    color,
                    stroke * 3,
                )

        conductor_index = {
            str(item["conductor_id"]): item for item in network.get("conductors", [])
        }
        for edge in edges_by_page.get(page_number, []):
            conductor = conductor_index.get(str(edge.get("conductor_id", "")), {})
            cable_id = str(edge.get("cable_id") or conductor.get("cable_id") or "")
            edge_type = str(edge.get("edge_type", "wire"))
            color = (
                cable_color_by_id.get(cable_id)
                if edge_type == "core_branch"
                else COLORS.get(edge_type, COLORS["wire"])
            ) or COLORS["core_branch"]
            draw_polyline(
                draw,
                edge.get("polyline_norm", []),
                image.width,
                image.height,
                color,
                stroke * (2 if edge_type == "jumper" else 1),
            )

        node_radius = max(4, stroke * 2)
        for node in nodes_by_page.get(page_number, []):
            x, y = point_to_pixels(node["point_norm"], image.width, image.height)
            node_type = str(node["node_type"])
            if node_type == "no_junction_crossing":
                draw.line((x - node_radius, y - node_radius, x + node_radius, y + node_radius), fill=(90, 90, 90), width=stroke)
                draw.line((x - node_radius, y + node_radius, x + node_radius, y - node_radius), fill=(90, 90, 90), width=stroke)
            elif node_type == "remote_endpoint":
                draw.rectangle(
                    (x - node_radius, y - node_radius, x + node_radius, y + node_radius),
                    outline=(20, 20, 20),
                    width=stroke,
                )
            else:
                fill = (255, 255, 255) if node_type == "terminal_port" else (255, 220, 40)
                draw.ellipse(
                    (x - node_radius, y - node_radius, x + node_radius, y + node_radius),
                    outline=(20, 20, 20),
                    fill=fill,
                    width=stroke,
                )

        for strip in strips_by_page.get(page_number, []):
            strip_color = COLORS["review"] if strip.get("needs_review") else COLORS["strip"]
            draw_box(
                draw,
                bbox_to_pixels(strip["bbox_norm"], image.width, image.height),
                strip_color,
                stroke * 2,
                str(strip["strip_id"]),
            )
            for row in strip.get("rows", []):
                row_color = COLORS["review"] if row.get("needs_review") else COLORS["row"]
                draw_box(
                    draw,
                    bbox_to_pixels(row["row_bbox_norm"], image.width, image.height),
                    row_color,
                    stroke,
                    str(row["row_id"]),
                )

        # Keep a readable topology-only layer. The full-page image below still
        # contains every field evidence box for audit, while focused strip images
        # are not obscured by dozens of orange evidence labels.
        topology_image = image.copy()
        for evidence in evidence_by_page.get(page_number, []):
            draw_box(
                draw,
                bbox_to_pixels(evidence["bbox_norm"], image.width, image.height),
                COLORS["evidence"],
                stroke,
                str(evidence["evidence_id"]),
            )

        output_path = output_dir / f"page-{page_number:03d}-annotated.png"
        temporary = output_path.with_suffix(".tmp")
        image.save(temporary, format="PNG", optimize=True)
        temporary.replace(output_path)
        focused_records = []
        for strip in strips_by_page.get(page_number, []):
            focus_points = focus_points_for_strip(strip, network)
            if len(focus_points) <= 2:
                continue
            focus_box = expanded_pixel_bounds(
                focus_points, image.width, image.height, margin_ratio=0.015
            )
            strip_label = str((strip.get("strip_name") or {}).get("value") or strip["strip_id"])
            safe_label = SAFE_FILENAME.sub("-", strip_label).strip("-") or "strip"
            focus_path = output_dir / f"page-{page_number:03d}-{safe_label}-topology.png"
            topology_image.crop(focus_box).save(focus_path, format="PNG", optimize=True)
            focused_records.append(
                {
                    "strip_id": str(strip["strip_id"]),
                    "image": relative_posix(focus_path, task_root),
                    "page_bbox_norm": [
                        focus_box[0] / image.width,
                        focus_box[1] / image.height,
                        focus_box[2] / image.width,
                        focus_box[3] / image.height,
                    ],
                }
            )
        output_records.append(
            {
                "page": page_number,
                "image": relative_posix(output_path, task_root),
                "terminal_strip_count": len(strips_by_page.get(page_number, [])),
                "evidence_count": len(evidence_by_page.get(page_number, [])),
                "cable_count": len(page_cables),
                "connection_edge_count": len(edges_by_page.get(page_number, [])),
                "focused_images": focused_records,
            }
        )

    evidence_manifest_path = output_dir / "evidence-manifest.json"
    write_json(
        evidence_manifest_path,
        {
            "schema_version": "1.1.0" if result.get("connection_network") is not None else "1.0.0",
            "result": relative_posix(result_path, task_root),
            "pages": output_records,
            "legend": {
                "blue": "terminal_strip",
                "green": "accepted_row",
                "red": "needs_review",
                "orange": "field_evidence",
                "thick_colored_line": "cable_bundle_route_not_electrical_conduction",
                "thin_colored_line": "core_branch",
                "magenta_line": "jumper",
                "gray_x": "no_junction_crossing",
            },
        },
    )
    return evidence_manifest_path


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="在原页图上绘制端子排、端子行和字段证据框")
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--result", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path)
    return parser


def main() -> int:
    args = build_parser().parse_args()
    try:
        output = draw_evidence(args.manifest, args.result, args.output_dir)
    except ContractError as exc:
        raise SystemExit(str(exc)) from exc
    print(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
