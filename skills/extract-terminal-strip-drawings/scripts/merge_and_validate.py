from __future__ import annotations

import argparse
import hashlib
import re
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Mapping, MutableMapping, Sequence

from terminal_common import (
    absolute_path,
    ContractError,
    bbox_center,
    bbox_iou,
    load_json,
    relative_posix,
    require_mapping,
    require_sequence,
    resolve_result_pointer,
    transform_bbox,
    unique_strings,
    validate_bbox,
    write_json,
)
from connection_network import merge_connection_network, topology_review_state


SCHEMA_VERSION = "1.0.0"
CONNECTIVITY_SCHEMA_VERSION = "1.1.0"
QUALITY_GATE_VERSION = "1.0.0"
CONNECTIVITY_QUALITY_GATE_VERSION = "1.1.0"
from terminal_fields import FIELD_REVIEW_THRESHOLD, normalize_nullable_text, normalize_field
ORIENTATION_REVIEW_THRESHOLD = 0.75
EMPTY_TEXT_BOX_THRESHOLD = 20
ROW_DEDUP_IOU = 0.50
REVIEW_MESSAGES = {
    "low_confidence": "置信度低于免复核阈值",
    "multiple_candidates": "存在多个有证据支持的候选值",
    "conflicting_sources": "不同来源的判断存在冲突",
    "missing_required_field": "必填字段不可读或缺失",
    "unknown_orientation": "端子排方向无法确认",
    "ambiguous_grouping": "业务侧或行分组无法确认",
    "ambiguous_order": "阅读顺序无法确认",
    "ocr_model_disagreement": "OCR 与多模态结果不一致",
    "unreadable": "图像内容不可可靠读取",
    "unexpected_empty_result": "检测到端子区域或大量文字，但结构化结果为空",
    "unrecognized_connection_format": "连接编号不符合旧规则，值已保留",
    "overlap_conflict": "重叠切片对同一位置给出不同结果",
    "tile_boundary_partial": "业务行在切片边界处不完整",
    "non_terminal_uncertain": "无法高置信确认该页不含端子排",
    "manual_review_required": "需要人工复核",
    "open_route_endpoint": "线路端点未与相邻切片或远端标签闭合",
    "ambiguous_crossing": "交叉点是否电气连接无法确定",
    "cable_core_membership_uncertain": "导体与电缆束的归属无法确定",
    "topology_stitch_conflict": "跨视图拓扑拼接存在冲突",
    "orphan_terminal_connection": "端子存在可见连接但拓扑中没有对应边",
    "duplicate_terminal_attachment": "同一端子出现重复的连接附着，需核对证据",
    "bundle_conductor_confusion": "电缆束路径被误当作电气导体",
    "remote_endpoint_unreadable": "远端去向或端点文字不可可靠读取，需按原图复核",
    "route_outside_crop": "连接路径超出当前裁片，需查看相邻区域",
}


def row_field_names(row: Mapping[str, Any]) -> tuple[str, ...]:
    base = ("terminal_no", "left_line", "right_line", "jumper")
    return base + (("function_text",) if "function_text" in row else ())


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def validation_issue(code: str, target_path: str, message: str) -> dict[str, str]:
    return {"code": code, "message": message, "target_path": target_path or "/"}


def empty_field(*, required: bool = False) -> dict[str, Any]:
    return {
        "value": None,
        "confidence": None,
        "evidence_ids": [],
        "candidates": [],
        "needs_review": required,
        "review_reasons": ["missing_required_field"] if required else [],
    }



def merge_fields(first: Mapping[str, Any], second: Mapping[str, Any]) -> dict[str, Any]:
    first_value = first.get("value")
    second_value = second.get("value")
    if first_value is None and second_value is not None:
        result = deepcopy(dict(second))
        other = first
    elif second_value is None or first_value == second_value:
        result = deepcopy(dict(first))
        other = second
    elif float(second.get("confidence") or 0.0) > float(first.get("confidence") or 0.0):
        result = deepcopy(dict(second))
        other = first
    else:
        result = deepcopy(dict(first))
        other = second

    if first_value is not None and second_value is not None and first_value != second_value:
        result.setdefault("candidates", []).append(
            {
                "value": str(other["value"]),
                "confidence": float(other.get("confidence") or 0.0),
                "evidence_ids": list(other.get("evidence_ids", [])),
            }
        )
        result["needs_review"] = True
        result.setdefault("review_reasons", []).append("overlap_conflict")

    result["evidence_ids"] = unique_strings(
        list(first.get("evidence_ids", []))
        + list(second.get("evidence_ids", []))
        + list(result.get("evidence_ids", []))
    )
    merged_candidates = (
        list(first.get("candidates", []))
        + list(second.get("candidates", []))
        + list(result.get("candidates", []))
    )
    candidate_by_value: dict[str, dict[str, Any]] = {}
    for candidate in merged_candidates:
        candidate_value = str(candidate["value"])
        if candidate_value == result.get("value"):
            continue
        existing = candidate_by_value.get(candidate_value)
        if existing is None or float(candidate.get("confidence", 0.0)) > float(
            existing.get("confidence", 0.0)
        ):
            candidate_by_value[candidate_value] = deepcopy(candidate)
        elif existing is not None:
            existing["evidence_ids"] = unique_strings(
                existing.get("evidence_ids", []) + candidate.get("evidence_ids", [])
            )
    result["candidates"] = list(candidate_by_value.values())
    result["needs_review"] = bool(
        result.get("needs_review") or first.get("needs_review") or second.get("needs_review")
    )
    result["review_reasons"] = unique_strings(
        list(first.get("review_reasons", []))
        + list(second.get("review_reasons", []))
        + list(result.get("review_reasons", []))
        + (["multiple_candidates"] if result["candidates"] else [])
    )
    if result.get("value") is not None:
        confidences = [
            float(item)
            for item in (first.get("confidence"), second.get("confidence"), result.get("confidence"))
            if item is not None
        ]
        result["confidence"] = max(confidences) if confidences else 0.0
    else:
        result["confidence"] = None
    return result


def row_needs_review(row: MutableMapping[str, Any]) -> None:
    field_reasons = [
        reason
        for name in row_field_names(row)
        for reason in row[name].get("review_reasons", [])
    ]
    reasons = unique_strings(list(row.get("review_reasons", [])) + field_reasons)
    if row.get("is_partial"):
        reasons.append("tile_boundary_partial")
    row["review_reasons"] = unique_strings(reasons)
    row["needs_review"] = bool(
        row.get("is_partial")
        or any(row[name].get("needs_review") for name in row_field_names(row))
        or row["review_reasons"]
    )


def same_observed_row(first: Mapping[str, Any], second: Mapping[str, Any]) -> bool:
    first_no = first["terminal_no"].get("value")
    second_no = second["terminal_no"].get("value")
    # The model's two crop coordinates can drift by part of one row pitch.
    # Require the same observed number, overlapping geometry and independent
    # tile provenance before merging a pair below the normal union-IoU gate.
    def tile_sources(row):
        return {value.rsplit(':', 1)[0] for value in row['terminal_no'].get('evidence_ids', [])
                if ': ' not in value and ':' in value}
    a, b = first["row_bbox_norm"], second["row_bbox_norm"]
    intersection = max(0.0, min(a[2], b[2]) - max(a[0], b[0])) * max(
        0.0, min(a[3], b[3]) - max(a[1], b[1]))
    smaller_area = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
    first_tiles, second_tiles = tile_sources(first), tile_sources(second)
    if (first_no is not None and first_no == second_no and first_tiles and second_tiles
            and first_tiles.isdisjoint(second_tiles) and smaller_area > 0
            and intersection / smaller_area >= .6):
        return True
    if bbox_iou(first["row_bbox_norm"], second["row_bbox_norm"]) >= ROW_DEDUP_IOU:
        return True
    if not (first.get("is_partial") or second.get("is_partial")):
        return False
    if first_no is not None and second_no is not None and first_no != second_no:
        return False
    # A short boundary fragment has low union IoU even when it is contained
    # inside the complete row in the adjacent tile. Require strong geometric
    # containment as well as compatible observed numbers; never dedup by number
    # alone because repeated numbers can be distinct physical terminals.
    a, b = first["row_bbox_norm"], second["row_bbox_norm"]
    intersection = max(0.0, min(a[2], b[2]) - max(a[0], b[0])) * max(
        0.0, min(a[3], b[3]) - max(a[1], b[1]))
    smaller_area = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))
    return smaller_area > 0 and intersection / smaller_area >= 0.8


def merge_row(target: list[dict[str, Any]], candidate: dict[str, Any], *, matched=None) -> None:
    existing = matched or next(
        (
            row
            for row in target
            if same_observed_row(row, candidate)
        ),
        None,
    )
    if existing is None:
        target.append(candidate)
        return
    existing["row_bbox_norm"] = [
        min(existing["row_bbox_norm"][0], candidate["row_bbox_norm"][0]),
        min(existing["row_bbox_norm"][1], candidate["row_bbox_norm"][1]),
        max(existing["row_bbox_norm"][2], candidate["row_bbox_norm"][2]),
        max(existing["row_bbox_norm"][3], candidate["row_bbox_norm"][3]),
    ]
    existing["is_partial"] = bool(existing.get("is_partial") and candidate.get("is_partial"))
    for name in ("terminal_no", "left_line", "right_line", "jumper"):
        existing[name] = merge_fields(existing[name], candidate[name])
    if "function_text" in existing or "function_text" in candidate:
        existing["function_text"] = merge_fields(
            existing.get("function_text", empty_field()),
            candidate.get("function_text", empty_field()),
        )
    existing["review_reasons"] = unique_strings(
        existing.get("review_reasons", []) + candidate.get("review_reasons", [])
    )
    row_needs_review(existing)


def merge_tile_rows(target, incoming, previous_tile, tile):
    """Stitch a corroborated suffix/prefix sequence in physically overlapping tiles.

    Model row coordinates can drift by several row pitches. Require at least two
    distinct matching terminal labels at the two tile edges plus matching wiring
    or purpose text; same labels in unrelated regions retain separate rows.
    """
    matches = {}
    if previous_tile and target and incoming:
        a, b = previous_tile['page_bbox_norm'], tile['page_bbox_norm']
        overlap = [max(a[0],b[0]),max(a[1],b[1]),min(a[2],b[2]),min(a[3],b[3])]
        axis = 1 if abs(b[1]-a[1]) >= abs(b[0]-a[0]) else 0
        span = overlap[axis+2]-overlap[axis]
        if boxes_intersect(a,b) and span > 0 and b[axis] > a[axis]:
            left = sorted(target,key=lambda r:bbox_center(r['row_bbox_norm'])[axis])
            right = sorted(incoming,key=lambda r:bbox_center(r['row_bbox_norm'])[axis])
            labels = lambda rows: [r['terminal_no'].get('value') for r in rows]
            all_left, all_right = labels(left), labels(right)
            for count in range(min(len(left),len(right)),1,-1):
                numbers = labels(left[-count:])
                if (numbers != labels(right[:count]) or None in numbers or len(set(numbers)) != count
                        or any(all_left.count(n)!=1 or all_right.count(n)!=1 for n in numbers)):
                    continue
                pairs = list(zip(left[-count:],right[:count]))
                if not all(overlap[axis]-span <= bbox_center(r['row_bbox_norm'])[axis] <= overlap[axis+2]+span
                           for pair in pairs for r in pair):
                    continue
                if not any(x.get(k,{}).get('value') and x[k]['value'] == y.get(k,{}).get('value')
                           for x,y in pairs for k in ('left_line','right_line','function_text')):
                    continue
                for x,y in pairs:
                    def rank(r):
                        center = bbox_center(r['row_bbox_norm'])[axis]
                        return (overlap[axis] <= center <= overlap[axis+2], not r.get('is_partial'),
                                r['terminal_no'].get('confidence') or 0)
                    selected = max((x,y), key=rank)['row_bbox_norm'][:]
                    matches[id(y)] = (x, selected)
                break
    for row in incoming:
        match = matches.get(id(row))
        if match:
            existing, box = match
            merge_row(target,row,matched=existing)
            existing['row_bbox_norm'] = box
        else:
            merge_row(target,row)


def transform_point(point: Sequence[float], container: Sequence[float]) -> list[float]:
    if len(point) != 2:
        raise ContractError("polygon point 必须包含两个数值")
    x, y = float(point[0]), float(point[1])
    if not 0.0 <= x <= 1.0 or not 0.0 <= y <= 1.0:
        raise ContractError("polygon point 必须在 0-1 范围内")
    return [
        container[0] + x * (container[2] - container[0]),
        container[1] + y * (container[3] - container[1]),
    ]


def boxes_intersect(first: Sequence[float], second: Sequence[float]) -> bool:
    return (
        min(first[2], second[2]) > max(first[0], second[0])
        and min(first[3], second[3]) > max(first[1], second[1])
    )


def schema_validator(schema: Mapping[str, Any], ref: str | None = None):
    try:
        from jsonschema import Draft202012Validator
    except ImportError as exc:
        raise ContractError("缺少 jsonschema；请在项目根目录执行 uv sync --locked") from exc
    if ref is None:
        return Draft202012Validator(schema)
    wrapper = {
        "$schema": schema.get("$schema"),
        "$defs": schema["$defs"],
        "$ref": ref,
    }
    return Draft202012Validator(wrapper)


def schema_issues(instance: Any, validator, prefix: str = "") -> list[dict[str, str]]:
    issues = []
    for error in sorted(validator.iter_errors(instance), key=lambda item: list(item.absolute_path)):
        pointer = "/" + "/".join(str(item) for item in error.absolute_path)
        target = f"{prefix}{pointer}" if prefix else pointer
        issues.append(validation_issue("JSON_SCHEMA", target, error.message))
    return issues


def crop_indexes(
    crop_manifest: Mapping[str, Any],
) -> tuple[dict[str, Mapping[str, Any]], dict[str, tuple[Mapping[str, Any], Mapping[str, Any]]]]:
    regions: dict[str, Mapping[str, Any]] = {}
    tiles: dict[str, tuple[Mapping[str, Any], Mapping[str, Any]]] = {}
    for region in require_sequence(crop_manifest.get("regions"), "crop-manifest.regions"):
        region = require_mapping(region, "crop-manifest.regions[]")
        region_id = str(region["region_id"])
        if region_id in regions:
            raise ContractError(f"crop-manifest region_id 重复: {region_id}")
        regions[region_id] = region
        for tile in require_sequence(region.get("tiles"), f"{region_id}.tiles"):
            tile = require_mapping(tile, f"{region_id}.tiles[]")
            tile_id = str(tile["tile_id"])
            if tile_id in tiles:
                raise ContractError(f"crop-manifest tile_id 重复: {tile_id}")
            tiles[tile_id] = (region, tile)
    return regions, tiles


def normalize_response(
    response: Mapping[str, Any],
    response_path: Path,
    region: Mapping[str, Any],
    tile: Mapping[str, Any],
    evidence: list[dict[str, Any]],
    used_evidence_ids: set[str],
) -> tuple[dict[str, Any] | None, dict[str, Any], list[dict[str, Any]]]:
    tile_id = str(response["tile_id"])
    region_id = str(response["region_id"])
    local_to_global: dict[str, str] = {}
    for raw_evidence in response["evidence"]:
        local_id = str(raw_evidence["evidence_id"])
        global_id = f"{tile_id}:{local_id}"
        if global_id in used_evidence_ids:
            raise ContractError(f"最终 evidence_id 重复: {global_id}")
        local_to_global[local_id] = global_id
        used_evidence_ids.add(global_id)
        normalized = {
            "evidence_id": global_id,
            "page": int(response["page"]),
            "region_id": region_id,
            "tile_id": tile_id,
            "kind": str(raw_evidence["kind"]),
            "coordinate_space": "page_normalized",
            "bbox_norm": transform_bbox(raw_evidence["bbox_norm"], tile["page_bbox_norm"]),
            "raw_text": raw_evidence.get("raw_text"),
            "confidence": raw_evidence.get("confidence"),
            "source": str(raw_evidence["source"]),
            "source_response": relative_posix(response_path, response_path.parents[2]),
        }
        if raw_evidence.get("polygon_norm"):
            normalized["polygon_norm"] = [
                transform_point(point, tile["page_bbox_norm"])
                for point in raw_evidence["polygon_norm"]
            ]
        evidence.append(normalized)

    purpose = (
        normalize_field(response["purpose"], local_to_global, required=False)
        if "purpose" in response
        else None
    )
    strip_name = normalize_field(response["strip_name"], local_to_global, required=False)
    rows: list[dict[str, Any]] = []
    for raw_row in response["rows"]:
        row = {
            "row_id": str(raw_row["row_id"]),
            "sequence_index": int(raw_row["sequence_index"]),
            "row_bbox_norm": transform_bbox(
                raw_row["row_bbox_norm"], tile["page_bbox_norm"]
            ),
            "is_partial": bool(raw_row["is_partial"]),
            "terminal_no": normalize_field(
                raw_row["terminal_no"], local_to_global, required=True
            ),
            "left_line": normalize_field(raw_row["left_line"], local_to_global, required=False),
            "right_line": normalize_field(
                raw_row["right_line"], local_to_global, required=False
            ),
            "jumper": normalize_field(raw_row["jumper"], local_to_global, required=False),
            "needs_review": bool(raw_row["needs_review"]),
            "review_reasons": unique_strings(raw_row["review_reasons"]),
        }
        if "function_text" in raw_row:
            row["function_text"] = normalize_field(
                raw_row["function_text"], local_to_global, required=False
            )
        row_needs_review(row)
        rows.append(row)
    return purpose, strip_name, rows


def script_records(version: str = SCHEMA_VERSION) -> list[dict[str, Any]]:
    records = []
    for path in sorted(Path(__file__).resolve().parent.glob("*.py")):
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        records.append({"name": path.name, "version": version, "sha256": digest})
    return records


def add_review_item(
    items: list[dict[str, Any]],
    seen: set[tuple[str, str]],
    *,
    target_path: str,
    reason_code: str,
    evidence_ids: Iterable[str] = (),
    candidates: Iterable[str] = (),
) -> None:
    key = (target_path, reason_code)
    if key in seen:
        return
    seen.add(key)
    items.append(
        {
            "review_id": f"review-{len(items) + 1:05d}",
            "target_path": target_path,
            "reason_code": reason_code,
            "message": REVIEW_MESSAGES[reason_code],
            "evidence_ids": unique_strings(evidence_ids),
            "candidates": unique_strings(candidates),
            "status": "open",
        }
    )


def collect_field_reviews(
    field: Mapping[str, Any],
    target_path: str,
    items: list[dict[str, Any]],
    seen: set[tuple[str, str]],
) -> None:
    for reason in field.get("review_reasons", []):
        add_review_item(
            items,
            seen,
            target_path=target_path,
            reason_code=reason,
            evidence_ids=field.get("evidence_ids", []),
            candidates=(candidate["value"] for candidate in field.get("candidates", [])),
        )


def apply_reviewed_positions(strips, reviewed, audit, source_sha256):
    """Bind the permitted coordinate edits to the original row and OCR proof."""
    if audit.get('policy')!='printed-number-row-position-v1' or audit.get('source_sha256')!=source_sha256:
        raise ContractError('端子行定位快照来源不一致')
    adjusted=deepcopy(strips)
    originals={(s['strip_id'],r['row_id']):(s,r) for s in adjusted for r in s['rows']}
    targets={(s['strip_id'],r['row_id']):r for s in reviewed['terminal_strips'] for r in s['rows']}
    evidence={e['evidence_id']:e for e in reviewed['evidence']}
    seen=set()
    for change in audit.get('changes',[]):
        key=(change.get('strip_id'),change['row_id'])
        if key in seen or key not in originals or key not in targets:
            raise ContractError('端子行定位快照的行标识不一致')
        seen.add(key);strip,row=originals[key];target=targets[key]
        proof=change['number_evidence'];record=evidence.get(proof['evidence_id'],{})
        if (row['row_bbox_norm']!=change['before'] or target['row_bbox_norm']!=change['after']
                or str(proof['text'])!=str(row['terminal_no']['value']) or proof['confidence']<.93
                or record.get('source')!='paddleocr' or record.get('page')!=strip['page']
                or record.get('raw_text')!=proof['text'] or record.get('bbox_norm')!=proof['bbox_norm']
                or record.get('confidence')!=proof['confidence']
                or proof['evidence_id'] not in target['terminal_no']['evidence_ids']):
            raise ContractError('端子行定位快照的原始坐标或编号证据不一致')
        box=validate_bbox(change['after'],'reviewed-row-position')
        if box[::2]!=row['row_bbox_norm'][::2] or not box[1]<=sum(proof['bbox_norm'][1::2])/2<=box[3]:
            raise ContractError('端子行定位快照未覆盖原图编号')
        row['row_bbox_norm']=box
    return adjusted


def merge_and_validate(
    manifest_path: Path,
    layout_path: Path,
    crop_manifest_path: Path,
    response_paths: Sequence[Path],
    output_path: Path | None = None,
    schema_path: Path | None = None,
    model_name: str | None = None,
    model_provider: str = "unspecified",
    connection_manifest_path: Path | None = None,
    topology_response_paths: Sequence[Path] = (),
    reviewed_semantics_path: Path | None = None,
    position_review_path: Path | None = None,
) -> Path:
    manifest_path = absolute_path(manifest_path)
    layout_path = absolute_path(layout_path)
    crop_manifest_path = absolute_path(crop_manifest_path)
    connection_manifest_path = (
        absolute_path(connection_manifest_path)
        if connection_manifest_path is not None
        else None
    )
    resolved_topology_response_paths = [
        absolute_path(path) for path in topology_response_paths
    ]
    task_root = manifest_path.parent
    manifest = require_mapping(load_json(manifest_path), "manifest")
    layout = require_mapping(load_json(layout_path), "layout")
    crop_manifest = require_mapping(load_json(crop_manifest_path), "crop-manifest")
    schema_path = (
        absolute_path(schema_path)
        if schema_path
        else Path(__file__).resolve().parents[1] / "references" / "terminal-result.schema.json"
    )
    schema = require_mapping(load_json(schema_path), "terminal-result.schema")
    tile_validator = schema_validator(schema, "#/$defs/tileModelResponse")
    final_validator = schema_validator(schema)
    regions, tiles = crop_indexes(crop_manifest)

    errors: list[dict[str, str]] = []
    warnings: list[dict[str, str]] = []
    responses_by_region: dict[str, list[tuple[Path, Mapping[str, Any]]]] = {}
    valid_response_tiles: set[str] = set()
    for raw_path in response_paths:
        response_path = absolute_path(raw_path)
        response = require_mapping(load_json(response_path), str(response_path))
        response_schema_issues = schema_issues(
            response, tile_validator, prefix=f"/raw_model_responses/{response_path.name}"
        )
        if response_schema_issues:
            errors.extend(response_schema_issues)
            continue
        tile_id = str(response["tile_id"])
        if tile_id not in tiles:
            errors.append(
                validation_issue("UNKNOWN_TILE", f"/raw_model_responses/{response_path.name}/tile_id", tile_id)
            )
            continue
        region, _ = tiles[tile_id]
        if str(response["region_id"]) != str(region["region_id"]):
            errors.append(
                validation_issue(
                    "REGION_MISMATCH",
                    f"/raw_model_responses/{response_path.name}/region_id",
                    "响应 region_id 与 crop-manifest 不一致",
                )
            )
            continue
        if int(response["page"]) != int(region["page"]):
            errors.append(
                validation_issue(
                    "PAGE_MISMATCH",
                    f"/raw_model_responses/{response_path.name}/page",
                    "响应页码与 crop-manifest 不一致",
                )
            )
            continue
        responses_by_region.setdefault(str(region["region_id"]), []).append(
            (response_path, response)
        )
        valid_response_tiles.add(tile_id)

    for tile_id in sorted(set(tiles) - valid_response_tiles):
        errors.append(
            validation_issue(
                "MISSING_TILE_RESPONSE",
                f"/crop_manifest/tiles/{tile_id}",
                "该 tile 没有通过 Schema 的模型响应",
            )
        )

    layout_pages = {
        int(page["page"]): page
        for page in require_sequence(layout.get("pages"), "layout.pages")
        if isinstance(page, Mapping)
    }
    evidence: list[dict[str, Any]] = []
    used_evidence_ids: set[str] = set()
    strips: list[dict[str, Any]] = []
    for region_id, region in regions.items():
        page_number = int(region["page"])
        page_layout = layout_pages.get(page_number, {})
        orientation_value = str(region.get("orientation", "unknown"))
        orientation_confidence = (
            None if orientation_value == "unknown" else float(region.get("confidence", 0.0))
        )
        orientation_reasons = unique_strings(region.get("review_reasons", []))
        orientation_needs_review = bool(region.get("needs_review", False))
        if orientation_value == "unknown":
            orientation_needs_review = True
            orientation_reasons.append("unknown_orientation")
        elif orientation_confidence is not None and orientation_confidence < ORIENTATION_REVIEW_THRESHOLD:
            orientation_needs_review = True
            orientation_reasons.append("low_confidence")
        layout_evidence_id = f"layout:{region_id}"
        evidence.append(
            {
                "evidence_id": layout_evidence_id,
                "page": page_number,
                "region_id": region_id,
                "tile_id": None,
                "kind": "region",
                "coordinate_space": "page_normalized",
                "bbox_norm": validate_bbox(region["bbox_norm"], f"{region_id}.bbox_norm"),
                "raw_text": None,
                "confidence": orientation_confidence,
                "source": "geometry",
                "source_response": relative_posix(layout_path, task_root),
            }
        )
        used_evidence_ids.add(layout_evidence_id)
        orientation = {
            "value": orientation_value,
            "confidence": orientation_confidence,
            "method": "layout_model" if orientation_value != "unknown" else "unknown",
            "text_direction": str(page_layout.get("dominant_text_direction", "unknown")),
            "evidence_ids": [layout_evidence_id] if orientation_value != "unknown" else [],
            "needs_review": orientation_needs_review,
            "review_reasons": unique_strings(orientation_reasons),
        }

        order_direction = str(region.get("order_direction", "unknown"))
        structural_reasons: list[str] = []
        if orientation_value == "horizontal" and order_direction not in {
            "left_to_right",
            "right_to_left",
        }:
            order_direction = "left_to_right"
            structural_reasons.append("ambiguous_order")
        elif orientation_value == "vertical" and order_direction not in {
            "top_to_bottom",
            "bottom_to_top",
        }:
            order_direction = "top_to_bottom"
            structural_reasons.append("ambiguous_order")
        elif orientation_value == "unknown":
            order_direction = "unknown"
            structural_reasons.append("ambiguous_order")

        merged_purpose: dict[str, Any] | None = None
        merged_name = empty_field(required=False)
        rows: list[dict[str, Any]] = []
        previous_tile = None
        ordered = sorted(responses_by_region.get(region_id, []),
                         key=lambda item: tiles[str(item[1]['tile_id'])][1]['page_bbox_norm'][1::-1])
        for response_path, response in ordered:
            _, tile = tiles[str(response["tile_id"])]
            try:
                purpose, strip_name, response_rows = normalize_response(
                    response,
                    response_path,
                    region,
                    tile,
                    evidence,
                    used_evidence_ids,
                )
            except (ContractError, KeyError, TypeError, ValueError) as exc:
                errors.append(
                    validation_issue(
                        "NORMALIZATION_FAILED",
                        f"/raw_model_responses/{response_path.name}",
                        str(exc),
                    )
                )
                continue
            if purpose is not None:
                merged_purpose = merge_fields(
                    merged_purpose or empty_field(required=False), purpose
                )
            merged_name = merge_fields(merged_name, strip_name)
            merge_tile_rows(rows, response_rows, previous_tile, tile)
            previous_tile = tile

        axis = 0 if orientation_value == "horizontal" else 1
        reverse = order_direction in {"right_to_left", "bottom_to_top"}
        rows.sort(key=lambda row: bbox_center(row["row_bbox_norm"])[axis], reverse=reverse)
        for index, row in enumerate(rows, start=1):
            row["row_id"] = f"{region_id}-row-{index:04d}"
            row["sequence_index"] = index
            row_needs_review(row)
        if not rows:
            structural_reasons.append("unexpected_empty_result")

        strip_reasons = unique_strings(
            structural_reasons
            + orientation["review_reasons"]
            + merged_name["review_reasons"]
            + (merged_purpose["review_reasons"] if merged_purpose is not None else [])
            + [reason for row in rows for reason in row["review_reasons"]]
        )
        strip_result = {
                "strip_id": region_id,
                "page": page_number,
                "region_id": region_id,
                "bbox_norm": validate_bbox(region["bbox_norm"], f"{region_id}.bbox_norm"),
                "strip_name": merged_name,
                "orientation": orientation,
                "order_direction": order_direction,
                "order_confidence": (
                    None if order_direction == "unknown" else float(region.get("confidence", 0.0))
                ),
                "order_method": "multimodal" if order_direction != "unknown" else "unknown",
                "rows": rows,
                "needs_review": bool(strip_reasons),
                "review_reasons": strip_reasons,
            }
        if merged_purpose is not None:
            strip_result["purpose"] = merged_purpose
        strips.append(strip_result)

    if reviewed_semantics_path is not None:
        reviewed = require_mapping(load_json(reviewed_semantics_path), "reviewed-semantics")
        probe = deepcopy(reviewed)
        probe["validation"]["excel_consistent"] = True
        if schema_issues(probe, final_validator) or reviewed["document"]["source"]["sha256"] != manifest["source"]["sha256"]:
            raise ContractError("自动复核快照的来源或结构校验失败")
        def identity(items):
            return [(s["strip_id"], s["page"], s["bbox_norm"],
                     [(r["row_id"], r["row_bbox_norm"]) for r in s["rows"]]) for s in items]
        positioned=apply_reviewed_positions(strips,reviewed,load_json(position_review_path),manifest['source']['sha256']) if position_review_path else strips
        if identity(positioned) != identity(reviewed["terminal_strips"]):
            raise ContractError("自动复核快照与当前端子分块版本不一致，需重新复核")
        strips = deepcopy(reviewed["terminal_strips"])
        evidence = deepcopy(reviewed["evidence"])
        used_evidence_ids = {item["evidence_id"] for item in evidence}
        if len(used_evidence_ids) != len(evidence):
            raise ContractError("自动复核快照包含重复证据 ID")

    connection_network, topology_errors, topology_reviews = merge_connection_network(
        resolved_topology_response_paths,
        view_manifest_path=connection_manifest_path,
        schema_path=schema_path,
        task_root=task_root,
        terminal_strips=strips,
        evidence=evidence,
        used_evidence_ids=used_evidence_ids,
    )
    errors.extend(topology_errors)

    evidence_by_id = {item["evidence_id"]: item for item in evidence}
    for strip_index, strip in enumerate(strips):
        field_entries: list[tuple[str, Mapping[str, Any]]] = [
            (f"/terminal_strips/{strip_index}/strip_name", strip["strip_name"])
        ]
        if "purpose" in strip:
            field_entries.append(
                (f"/terminal_strips/{strip_index}/purpose", strip["purpose"])
            )
        for row_index, row in enumerate(strip["rows"]):
            for field_name in row_field_names(row):
                field_entries.append(
                    (
                        f"/terminal_strips/{strip_index}/rows/{row_index}/{field_name}",
                        row[field_name],
                    )
                )
        for field_path, field in field_entries:
            referenced = list(field.get("evidence_ids", [])) + [
                evidence_id
                for candidate in field.get("candidates", [])
                for evidence_id in candidate.get("evidence_ids", [])
            ]
            for evidence_id in referenced:
                item = evidence_by_id.get(evidence_id)
                if item is None:
                    errors.append(
                        validation_issue("UNKNOWN_EVIDENCE", field_path, evidence_id)
                    )
                elif item["page"] != strip["page"] or not boxes_intersect(
                    item["bbox_norm"], strip["bbox_norm"]
                ):
                    errors.append(
                        validation_issue(
                            "EVIDENCE_OUTSIDE_STRIP",
                            field_path,
                            f"证据 {evidence_id} 与所属端子排区域不相交",
                        )
                    )

    # Connection labels are free-form drawing text. Syntax is not reading quality.

    manifest_pages = {
        int(page["page"]): page
        for page in require_sequence(manifest.get("pages"), "manifest.pages")
        if isinstance(page, Mapping)
    }
    result_pages: list[dict[str, Any]] = []
    page_structural_reasons: dict[int, list[str]] = {}
    for page_number in sorted(manifest_pages):
        page_record = manifest_pages[page_number]
        page_layout = layout_pages.get(page_number, {})
        page_strips = [strip for strip in strips if strip["page"] == page_number]
        orientations = {
            strip["orientation"]["value"]
            for strip in page_strips
            if strip["orientation"]["value"] != "unknown"
        }
        layout_orientation = (
            "mixed" if len(orientations) > 1 else next(iter(orientations), "unknown")
        )
        declared = str(page_layout.get("layout_orientation", "unknown"))
        reasons = unique_strings(
            [reason for strip in page_strips for reason in strip["review_reasons"]]
        )
        structural: list[str] = []
        if declared != "unknown" and declared != layout_orientation:
            reasons.append("conflicting_sources")
            structural.append("conflicting_sources")
        page_kind = str(page_layout.get("page_kind", "unknown"))
        if page_kind == "terminal":
            page_kind = "terminal_drawing"
        if page_kind not in {"terminal_drawing", "non_terminal", "unknown"}:
            page_kind = "unknown"
        page_kind_confidence = float(page_layout.get("page_kind_confidence", 0.0))
        detected_text_box_count = int(page_layout.get("detected_text_box_count", 0))
        structured_row_count = sum(len(strip["rows"]) for strip in page_strips)
        if not page_strips and not (
            page_kind == "non_terminal" and page_kind_confidence >= 0.90
        ):
            reasons.append("non_terminal_uncertain")
            structural.append("non_terminal_uncertain")
        if structured_row_count == 0 and detected_text_box_count >= EMPTY_TEXT_BOX_THRESHOLD:
            reasons.append("unexpected_empty_result")
            structural.append("unexpected_empty_result")
        if any(strip["orientation"]["value"] == "unknown" for strip in page_strips):
            reasons.append("unknown_orientation")
        reasons = unique_strings(reasons)
        page_structural_reasons[page_number] = unique_strings(structural)
        result_pages.append(
            {
                "page": page_number,
                "width_px": int(page_record["width_px"]),
                "height_px": int(page_record["height_px"]),
                "page_kind": page_kind,
                "page_kind_confidence": page_kind_confidence,
                "layout_orientation": layout_orientation,
                "detected_text_box_count": detected_text_box_count,
                "terminal_region_count": len(page_strips),
                "structured_row_count": structured_row_count,
                "needs_review": bool(reasons),
                "review_reasons": reasons,
            }
        )

    review_queue: list[dict[str, Any]] = []
    review_seen: set[tuple[str, str]] = set()
    for strip_index, strip in enumerate(strips):
        base = f"/terminal_strips/{strip_index}"
        collect_field_reviews(strip["strip_name"], f"{base}/strip_name", review_queue, review_seen)
        if "purpose" in strip:
            collect_field_reviews(
                strip["purpose"], f"{base}/purpose", review_queue, review_seen
            )
        for reason in strip["orientation"]["review_reasons"]:
            add_review_item(
                review_queue,
                review_seen,
                target_path=f"{base}/orientation",
                reason_code=reason,
                evidence_ids=strip["orientation"]["evidence_ids"],
            )
        for reason in strip["review_reasons"]:
            if reason in {"ambiguous_order", "unexpected_empty_result"}:
                add_review_item(
                    review_queue,
                    review_seen,
                    target_path=base,
                    reason_code=reason,
                    evidence_ids=[f"layout:{strip['region_id']}"],
                )
        for row_index, row in enumerate(strip["rows"]):
            row_base = f"{base}/rows/{row_index}"
            for field_name in row_field_names(row):
                collect_field_reviews(
                    row[field_name], f"{row_base}/{field_name}", review_queue, review_seen
                )
            if row["is_partial"]:
                add_review_item(
                    review_queue,
                    review_seen,
                    target_path=row_base,
                    reason_code="tile_boundary_partial",
                )
    for page_index, page in enumerate(result_pages):
        for reason in page_structural_reasons[page["page"]]:
            add_review_item(
                review_queue,
                review_seen,
                target_path=f"/pages/{page_index}",
                reason_code=reason,
            )
    for item in topology_reviews:
        reason_code = str(item["reason_code"])
        if reason_code not in REVIEW_MESSAGES:
            reason_code = "manual_review_required"
        add_review_item(
            review_queue,
            review_seen,
            target_path=str(item["target_path"]),
            reason_code=reason_code,
            evidence_ids=item.get("evidence_ids", []),
            candidates=item.get("candidates", []),
        )

    source = require_mapping(manifest.get("source"), "manifest.source")
    render = require_mapping(manifest.get("render"), "manifest.render")
    has_extended_fields = any(
        "purpose" in strip or any("function_text" in row for row in strip.get("rows", []))
        for strip in strips
    )
    result_schema_version = (
        CONNECTIVITY_SCHEMA_VERSION
        if connection_network is not None or has_extended_fields
        else SCHEMA_VERSION
    )
    features = []
    if has_extended_fields:
        features.append("semantic_fields")
    if connection_network is not None:
        features.append("connectivity")
    result: MutableMapping[str, Any] = {
        "schema_version": result_schema_version,
        "document": {
            "document_id": f"doc-{str(source['sha256'])[:16]}",
            "source": {
                "name": str(source["name"]),
                "sha256": str(source["sha256"]),
                "media_type": str(source["media_type"]),
                "size_bytes": int(source["size_bytes"]),
            },
            "render_dpi": int(render["dpi"]),
            "page_count": int(manifest["page_count"]),
        },
        "pages": result_pages,
        "terminal_strips": strips,
        "evidence": sorted(evidence, key=lambda item: item["evidence_id"]),
        "review_queue": review_queue,
        "validation": {
            "quality_gate_version": QUALITY_GATE_VERSION,
            "checked_at_utc": utc_now(),
            "schema_valid": True,
            "coordinates_valid": not any(
                item["code"] in {"NORMALIZATION_FAILED", "EVIDENCE_OUTSIDE_STRIP"}
                for item in errors
            ),
            "evidence_valid": not any(
                item["code"] in {"UNKNOWN_EVIDENCE", "EVIDENCE_OUTSIDE_STRIP"}
                for item in errors
            ),
            "review_queue_consistent": True,
            "excel_consistent": None,
            "errors": errors,
            "warnings": warnings,
        },
        "result_status": "invalid" if errors else ("needs_review" if review_queue else "valid"),
        "provenance": {
            "generated_at_utc": utc_now(),
            "pipeline_version": result_schema_version,
            "prompt_version": result_schema_version,
            "features": features,
            "source_manifest": relative_posix(manifest_path, task_root),
            "crop_manifest": relative_posix(crop_manifest_path, task_root),
            "raw_model_response_dir": "raw/model-responses",
            "models": [
                {
                    "role": "extraction",
                    "provider": model_provider,
                    "name": model_name or "unspecified-multimodal-model",
                    "version": None,
                    "request_ids": [],
                }
            ],
            "ocr_engines": [],
            "scripts": script_records(result_schema_version),
        },
    }
    if connection_network is not None:
        result["connection_network"] = connection_network
        for pointer, reasons in topology_review_state(result, topology_reviews).items():
            target = resolve_result_pointer(result, pointer)
            target["needs_review"] = True
            target["review_reasons"] = unique_strings([*target.get("review_reasons", []), *reasons])
        result["validation"]["topology_valid"] = not topology_errors
        result["validation"]["quality_gate_version"] = CONNECTIVITY_QUALITY_GATE_VERSION
    if connection_network is not None and connection_manifest_path is not None:
        result["provenance"]["connection_view_manifest"] = relative_posix(
            connection_manifest_path, task_root
        )
    if connection_network is not None and resolved_topology_response_paths:
        topology_parents = {path.parent for path in resolved_topology_response_paths}
        if len(topology_parents) == 1:
            topology_parent = next(iter(topology_parents))
            try:
                result["provenance"]["raw_topology_response_dir"] = relative_posix(
                    topology_parent, task_root
                )
            except ValueError:
                # 外部审计响应可以显式传入，但不能伪造为任务目录内的相对路径。
                pass

    probe = deepcopy(result)
    probe["validation"]["excel_consistent"] = True
    result_schema_issues = schema_issues(probe, final_validator)
    if result_schema_issues:
        result["validation"]["schema_valid"] = False
        result["validation"]["errors"].extend(result_schema_issues)
        result["result_status"] = "invalid"
    output_path = (
        absolute_path(output_path)
        if output_path
        else task_root / "terminal-result.draft.json"
    )
    write_json(output_path, result)
    return output_path


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="合并多模态 tile 响应、回映原页坐标、去重并输出待 Excel 回读的草稿 JSON"
    )
    parser.add_argument("--manifest", type=absolute_path, required=True)
    parser.add_argument("--layout", type=absolute_path, required=True)
    parser.add_argument("--crop-manifest", type=absolute_path, required=True)
    parser.add_argument("--model-response", type=absolute_path, action="append", default=[])
    parser.add_argument("--response-dir", type=absolute_path)
    parser.add_argument("--output", type=absolute_path)
    parser.add_argument("--schema", type=absolute_path)
    parser.add_argument("--model-name")
    parser.add_argument("--model-provider", default="unspecified")
    parser.add_argument("--connection-manifest", type=absolute_path)
    parser.add_argument("--topology-response", type=absolute_path, action="append", default=[])
    parser.add_argument("--topology-response-dir", type=absolute_path)
    return parser


def main() -> int:
    args = build_parser().parse_args()
    response_paths = list(args.model_response)
    if args.response_dir:
        response_paths.extend(sorted(args.response_dir.glob("*.json")))
    topology_response_paths = list(args.topology_response)
    if args.topology_response_dir:
        topology_response_paths.extend(sorted(args.topology_response_dir.glob("*.json")))
    try:
        output = merge_and_validate(
            args.manifest,
            args.layout,
            args.crop_manifest,
            response_paths,
            output_path=args.output,
            schema_path=args.schema,
            model_name=args.model_name,
            model_provider=args.model_provider,
            connection_manifest_path=args.connection_manifest,
            topology_response_paths=topology_response_paths,
        )
    except ContractError as exc:
        raise SystemExit(str(exc)) from exc
    print(output)
    result = load_json(output)
    if result.get("result_status") == "invalid":
        for issue in result["validation"]["errors"]:
            print(f"{issue['code']} {issue['target_path']}: {issue['message']}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
