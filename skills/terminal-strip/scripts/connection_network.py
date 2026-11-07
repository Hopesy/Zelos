from __future__ import annotations

from copy import deepcopy
from pathlib import Path
from typing import Any, Iterable, Mapping, MutableMapping, Sequence

from conductor_labels import validate_conductor_labels
from terminal_common import (
    ContractError,
    load_json,
    relative_posix,
    require_mapping,
    require_sequence,
    unique_strings,
    validate_bbox,
)


POINT_TOLERANCE = 0.003
TAP_ROUTE_TOLERANCE = 0.006


def validation_issue(code: str, target_path: str, message: str) -> dict[str, str]:
    return {"code": code, "message": message, "target_path": target_path or "/"}


def validate_point(value: Any, name: str) -> list[float]:
    if not isinstance(value, Sequence) or isinstance(value, (str, bytes)) or len(value) != 2:
        raise ContractError(f"{name} 必须包含两个坐标")
    point = [float(value[0]), float(value[1])]
    if not all(0.0 <= item <= 1.0 for item in point):
        raise ContractError(f"{name} 必须在 0-1 范围内")
    return point


def validate_polyline(value: Any, name: str) -> list[list[float]]:
    points = require_sequence(value, name)
    if len(points) < 2:
        raise ContractError(f"{name} 至少需要两个点")
    return [validate_point(point, f"{name}[]") for point in points]


def _view_records(view_manifest: Mapping[str, Any]) -> Iterable[Mapping[str, Any]]:
    for view in view_manifest.get("views", []):
        if isinstance(view, Mapping):
            yield view
    for corridor in view_manifest.get("corridors", []):
        if not isinstance(corridor, Mapping):
            continue
        for view in corridor.get("views", []):
            if isinstance(view, Mapping):
                yield view
        for key in ("overview", "attachment_views", "endpoint_views", "detail_tiles"):
            values = corridor.get(key, [])
            if isinstance(values, Mapping):
                values = [values]
            for view in values or []:
                if isinstance(view, Mapping):
                    yield view


def view_indexes(view_manifest_path: Path | None) -> dict[str, Mapping[str, Any]]:
    if view_manifest_path is None:
        return {}
    manifest = require_mapping(load_json(view_manifest_path), "connection-view-manifest")
    indexes: dict[str, Mapping[str, Any]] = {}
    for view in _view_records(manifest):
        view_id = str(view.get("view_id", ""))
        if not view_id:
            continue
        if view_id in indexes:
            raise ContractError(f"connection view_id 重复: {view_id}")
        indexes[view_id] = view
    return indexes


def inverse_rotate_point(point: Sequence[float], rotation_degrees: int) -> list[float]:
    """Map normalized coordinates in a clockwise-rotated view back to its source crop."""
    u, v = validate_point(point, "view point")
    rotation = rotation_degrees % 360
    if rotation == 0:
        return [u, v]
    if rotation == 90:
        return [v, 1.0 - u]
    if rotation == 180:
        return [1.0 - u, 1.0 - v]
    if rotation == 270:
        return [1.0 - v, u]
    raise ContractError(f"rotation_degrees 只支持 0/90/180/270: {rotation_degrees}")


def view_point_to_page(point: Sequence[float], view: Mapping[str, Any]) -> list[float]:
    local = inverse_rotate_point(point, int(view.get("rotation_degrees", 0)))
    box = validate_bbox(view["page_bbox_norm"], "view.page_bbox_norm")
    return [
        box[0] + local[0] * (box[2] - box[0]),
        box[1] + local[1] * (box[3] - box[1]),
    ]


def map_point(
    point: Sequence[float],
    raw: Mapping[str, Any],
    response: Mapping[str, Any],
    views: Mapping[str, Mapping[str, Any]],
) -> list[float]:
    coordinate_space = str(raw.get("coordinate_space", response.get("coordinate_space", "page_normalized")))
    if coordinate_space == "page_normalized":
        return validate_point(point, "page point")
    if coordinate_space != "view_normalized":
        raise ContractError(f"未知拓扑坐标空间: {coordinate_space}")
    view_id = str(raw.get("view_id", response.get("view_id", "")))
    if not view_id or view_id not in views:
        raise ContractError(f"view_normalized 坐标缺少有效 view_id: {view_id or '<empty>'}")
    return view_point_to_page(point, views[view_id])


def map_bbox(
    bbox: Sequence[float],
    raw: Mapping[str, Any],
    response: Mapping[str, Any],
    views: Mapping[str, Mapping[str, Any]],
) -> list[float]:
    box = validate_bbox(bbox, "topology bbox")
    corners = [
        map_point([box[0], box[1]], raw, response, views),
        map_point([box[2], box[1]], raw, response, views),
        map_point([box[2], box[3]], raw, response, views),
        map_point([box[0], box[3]], raw, response, views),
    ]
    return [
        min(point[0] for point in corners),
        min(point[1] for point in corners),
        max(point[0] for point in corners),
        max(point[1] for point in corners),
    ]


def map_polyline(
    polyline: Sequence[Sequence[float]],
    raw: Mapping[str, Any],
    response: Mapping[str, Any],
    views: Mapping[str, Mapping[str, Any]],
) -> list[list[float]]:
    if len(polyline) < 2:
        raise ContractError("拓扑折线至少需要两个点")
    return [map_point(point, raw, response, views) for point in polyline]


def normalize_field(
    raw: Mapping[str, Any], evidence_map: Mapping[str, str], *, required: bool
) -> dict[str, Any]:
    value = raw.get("value")
    value = None if value is None else str(value).strip() or None
    confidence = raw.get("confidence")
    confidence = None if confidence is None else float(confidence)
    evidence_ids = unique_strings(evidence_map[str(item)] for item in raw.get("evidence_ids", []))
    candidates = [
        {
            "value": str(candidate["value"]),
            "confidence": float(candidate["confidence"]),
            "evidence_ids": unique_strings(
                evidence_map[str(item)] for item in candidate.get("evidence_ids", [])
            ),
        }
        for candidate in raw.get("candidates", [])
    ]
    reasons = unique_strings(raw.get("review_reasons", []))
    needs_review = bool(raw.get("needs_review", False))
    if required and value is None:
        needs_review = True
        reasons.append("missing_required_field")
    if confidence is not None and confidence < 0.80:
        needs_review = True
        reasons.append("low_confidence")
    if candidates:
        needs_review = True
        reasons.append("multiple_candidates")
    return {
        "value": value,
        "confidence": confidence,
        "evidence_ids": evidence_ids,
        "candidates": candidates,
        "needs_review": needs_review,
        "review_reasons": unique_strings(reasons),
    }


def normalize_reviewable(raw: Mapping[str, Any], evidence_map: Mapping[str, str]) -> dict[str, Any]:
    confidence = raw.get("confidence")
    confidence = None if confidence is None else float(confidence)
    reasons = unique_strings(raw.get("review_reasons", []))
    needs_review = bool(raw.get("needs_review", False))
    if confidence is not None and confidence < 0.80:
        needs_review = True
        reasons.append("low_confidence")
    result = {
        "evidence_ids": unique_strings(
            evidence_map[str(item)] for item in raw.get("evidence_ids", [])
        ),
        "needs_review": needs_review,
        "review_reasons": unique_strings(reasons),
    }
    # Node confidence is optional but not nullable. Preserve absence instead
    # of injecting an invalid null or inventing a confidence score.
    if "confidence" in raw:
        result["confidence"] = confidence
    return result


def _schema_errors(instance: Any, schema: Mapping[str, Any]) -> list[dict[str, str]]:
    try:
        from jsonschema import Draft202012Validator
    except ImportError as exc:
        raise ContractError("缺少 jsonschema；请执行 python scripts/runtime.py setup，随后通过 runtime.py run 调用") from exc
    definitions = schema.get("$defs", {})
    if "topologyModelResponse" not in definitions:
        raise ContractError("terminal-result.schema.json 缺少 topologyModelResponse")
    wrapper = {
        "$schema": schema.get("$schema"),
        "$defs": definitions,
        "$ref": "#/$defs/topologyModelResponse",
    }
    issues: list[dict[str, str]] = []
    validator = Draft202012Validator(wrapper)
    for error in sorted(validator.iter_errors(instance), key=lambda item: list(item.absolute_path)):
        pointer = "/" + "/".join(str(item) for item in error.absolute_path)
        issues.append(validation_issue("JSON_SCHEMA", pointer, error.message))
    return issues


def _normalize_response(
    response: Mapping[str, Any],
    response_path: Path,
    task_root: Path,
    views: Mapping[str, Mapping[str, Any]],
    evidence: list[dict[str, Any]],
    used_evidence_ids: set[str],
) -> dict[str, list[dict[str, Any]]]:
    response_id = str(response["response_id"])
    page = int(response["page"])
    evidence_map: dict[str, str] = {}
    for raw_evidence in response["evidence"]:
        local_id = str(raw_evidence["evidence_id"])
        global_id = f"{response_id}:{local_id}"
        if global_id in used_evidence_ids:
            raise ContractError(f"最终 evidence_id 重复: {global_id}")
        used_evidence_ids.add(global_id)
        evidence_map[local_id] = global_id
        bbox = map_bbox(raw_evidence["bbox_norm"], raw_evidence, response, views)
        normalized: dict[str, Any] = {
            "evidence_id": global_id,
            "page": page,
            "region_id": raw_evidence.get("region_id"),
            "tile_id": raw_evidence.get("view_id") or response.get("view_id"),
            "kind": str(raw_evidence["kind"]),
            "coordinate_space": "page_normalized",
            "bbox_norm": bbox,
            "raw_text": raw_evidence.get("raw_text"),
            "confidence": raw_evidence.get("confidence"),
            "source": str(raw_evidence["source"]),
            "source_response": relative_posix(response_path, task_root),
        }
        if raw_evidence.get("polygon_norm"):
            normalized["polygon_norm"] = [
                map_point(point, raw_evidence, response, views)
                for point in raw_evidence["polygon_norm"]
            ]
        if raw_evidence.get("polyline_norm"):
            normalized["polyline_norm"] = map_polyline(
                raw_evidence["polyline_norm"], raw_evidence, response, views
            )
        evidence.append(normalized)

    cables: list[dict[str, Any]] = []
    for raw in response["cables"]:
        item = {
            "cable_id": str(raw["cable_id"]),
            "page": int(raw.get("page", page)),
            "label": normalize_field(raw["label"], evidence_map, required=True),
            "remote_destination": normalize_field(
                raw["remote_destination"], evidence_map, required=True
            ),
            "route_polylines_norm": [
                map_polyline(polyline, raw, response, views)
                for polyline in raw["route_polylines_norm"]
            ],
            "conductor_ids": unique_strings(raw.get("conductor_ids", [])),
            **normalize_reviewable(raw, evidence_map),
        }
        cables.append(item)

    conductors: list[dict[str, Any]] = []
    for raw in response["conductors"]:
        item = {
            "conductor_id": str(raw["conductor_id"]),
            "cable_id": str(raw["cable_id"]),
            "label": normalize_field(raw["label"], evidence_map, required=True),
            **normalize_reviewable(raw, evidence_map),
        }
        conductors.append(item)

    nodes: list[dict[str, Any]] = []
    for raw in response["nodes"]:
        item: dict[str, Any] = {
            "node_id": str(raw["node_id"]),
            "node_type": str(raw["node_type"]),
            "page": int(raw.get("page", page)),
            "point_norm": map_point(raw["point_norm"], raw, response, views),
            **normalize_reviewable(raw, evidence_map),
        }
        for name in ("cable_id", "conductor_id"):
            if raw.get(name) is not None:
                item[name] = str(raw[name])
        if raw.get("terminal_ref") is not None:
            ref = require_mapping(raw["terminal_ref"], "terminal_ref")
            item["terminal_ref"] = {
                "strip_id": str(ref["strip_id"]),
                "row_id": str(ref["row_id"]),
                "side": str(ref["side"]),
            }
        nodes.append(item)

    edges: list[dict[str, Any]] = []
    for raw in response["edges"]:
        item = {
            "edge_id": str(raw["edge_id"]),
            "edge_type": str(raw["edge_type"]),
            "from_node_id": str(raw["from_node_id"]),
            "to_node_id": str(raw["to_node_id"]),
            "page": int(raw.get("page", page)),
            "polyline_norm": map_polyline(raw["polyline_norm"], raw, response, views),
            **normalize_reviewable(raw, evidence_map),
        }
        for name in ("cable_id", "conductor_id"):
            if raw.get(name) is not None:
                item[name] = str(raw[name])
        edges.append(item)
    return {"cables": cables, "conductors": conductors, "nodes": nodes, "edges": edges}


_OBSERVATION_FIELDS = frozenset({"evidence_ids", "confidence", "needs_review", "review_reasons"})


def _topology_value(value: Any) -> Any:
    """Compare topology and field values independently of each view's evidence."""
    if isinstance(value, Mapping):
        return {key: _topology_value(item) for key, item in value.items() if key not in _OBSERVATION_FIELDS}
    if isinstance(value, list):
        return [_topology_value(item) for item in value]
    return value


def _combine_observations(left: Any, right: Any) -> Any:
    # Called only after semantic identity is checked, including candidates,
    # geometry and references. Merge field-level evidence as well as entity evidence.
    if isinstance(left, Mapping) and isinstance(right, Mapping):
        result = deepcopy(dict(left))
        for key in right:
            if key in {"evidence_ids", "review_reasons"}:
                result[key] = unique_strings(list(left.get(key, [])) + list(right.get(key, [])))
            elif key == "confidence":
                values = [value for value in [left.get(key), right[key]] if value is not None]
                result[key] = max(values) if values else None
            elif key == "needs_review":
                result[key] = bool(left.get(key) or right[key])
            else:
                result[key] = _combine_observations(left.get(key), right[key])
        return result
    if isinstance(left, list) and isinstance(right, list):
        return [_combine_observations(a, b) for a, b in zip(left, right)]
    return deepcopy(right)


def _merge_items(
    target: MutableMapping[str, dict[str, Any]],
    items: Sequence[dict[str, Any]],
    id_field: str,
    errors: list[dict[str, str]],
) -> None:
    for item in items:
        item_id = str(item[id_field])
        existing = target.get(item_id)
        if existing is None:
            target[item_id] = deepcopy(item)
            continue
        if _topology_value(existing) != _topology_value(item):
            errors.append(
                validation_issue(
                    "TOPOLOGY_STITCH_CONFLICT",
                    f"/connection_network/{id_field}/{item_id}",
                    "相同稳定 ID 在不同视图中给出不一致的拓扑",
                )
            )
            continue
        target[item_id] = _combine_observations(existing, item)


def _distance_to_segment(point: Sequence[float], start: Sequence[float], end: Sequence[float]) -> float:
    px, py = point
    sx, sy = start
    ex, ey = end
    dx, dy = ex - sx, ey - sy
    length_squared = dx * dx + dy * dy
    if length_squared == 0:
        return ((px - sx) ** 2 + (py - sy) ** 2) ** 0.5
    t = max(0.0, min(1.0, ((px - sx) * dx + (py - sy) * dy) / length_squared))
    qx, qy = sx + t * dx, sy + t * dy
    return ((px - qx) ** 2 + (py - qy) ** 2) ** 0.5


def _distance_to_routes(point: Sequence[float], routes: Sequence[Sequence[Sequence[float]]]) -> float:
    distances = [
        _distance_to_segment(point, polyline[index], polyline[index + 1])
        for polyline in routes
        for index in range(len(polyline) - 1)
    ]
    return min(distances) if distances else float("inf")


def validate_network(
    network: Mapping[str, Any],
    terminal_strips: Sequence[Mapping[str, Any]],
    evidence_ids: set[str],
) -> tuple[list[dict[str, str]], list[dict[str, Any]]]:
    errors: list[dict[str, str]] = validate_conductor_labels(network)
    reviews: list[dict[str, Any]] = []
    cables = {str(item["cable_id"]): item for item in network["cables"]}
    conductors = {str(item["conductor_id"]): item for item in network["conductors"]}
    nodes = {str(item["node_id"]): item for item in network["nodes"]}
    edges = {str(item["edge_id"]): item for item in network["edges"]}
    terminal_rows = {
        (str(strip["strip_id"]), str(row["row_id"])): row
        for strip in terminal_strips
        for row in strip.get("rows", [])
    }

    collections = (
        ("cables", network["cables"]),
        ("conductors", network["conductors"]),
        ("nodes", network["nodes"]),
        ("edges", network["edges"]),
    )
    for collection_name, items in collections:
        for index, item in enumerate(items):
            path = f"/connection_network/{collection_name}/{index}"
            for evidence_id in item.get("evidence_ids", []):
                if evidence_id not in evidence_ids:
                    errors.append(validation_issue("UNKNOWN_EVIDENCE", path, str(evidence_id)))
            for reason in item.get("review_reasons", []):
                reviews.append(
                    {
                        "target_path": path,
                        "reason_code": str(reason),
                        "evidence_ids": list(item.get("evidence_ids", [])),
                    }
                )

    for collection_name, items, field_names in (
        ("cables", network["cables"], ("label", "remote_destination")),
        ("conductors", network["conductors"], ("label",)),
    ):
        for index, item in enumerate(items):
            for field_name in field_names:
                field = item[field_name]
                referenced = list(field.get("evidence_ids", [])) + [
                    evidence_id
                    for candidate in field.get("candidates", [])
                    for evidence_id in candidate.get("evidence_ids", [])
                ]
                for evidence_id in referenced:
                    if evidence_id not in evidence_ids:
                        errors.append(
                            validation_issue(
                                "UNKNOWN_EVIDENCE",
                                f"/connection_network/{collection_name}/{index}/{field_name}",
                                str(evidence_id),
                            )
                        )
                for reason in field.get("review_reasons", []):
                    reviews.append(
                        {
                            "target_path": f"/connection_network/{collection_name}/{index}/{field_name}",
                            "reason_code": str(reason),
                            "evidence_ids": list(field.get("evidence_ids", [])),
                            "candidates": [
                                str(candidate["value"])
                                for candidate in field.get("candidates", [])
                            ],
                        }
                    )

    for cable_id, cable in cables.items():
        for conductor_id in cable.get("conductor_ids", []):
            conductor = conductors.get(str(conductor_id))
            if conductor is None or str(conductor.get("cable_id")) != cable_id:
                errors.append(
                    validation_issue(
                        "CABLE_CORE_MEMBERSHIP_INVALID",
                        f"/connection_network/cables/{cable_id}/conductor_ids",
                        f"导体 {conductor_id} 不存在或反向归属不一致",
                    )
                )
        remote_nodes = [
            node
            for node in nodes.values()
            if node.get("node_type") == "remote_endpoint" and str(node.get("cable_id")) == cable_id
        ]
        if len(remote_nodes) != 1:
            errors.append(
                validation_issue(
                    "REMOTE_ENDPOINT_COUNT",
                    f"/connection_network/cables/{cable_id}",
                    "每根电缆必须且只能有一个远端端点",
                )
            )

    for conductor_id, conductor in conductors.items():
        cable_id = str(conductor["cable_id"])
        if cable_id not in cables or conductor_id not in cables[cable_id].get("conductor_ids", []):
            errors.append(
                validation_issue(
                    "CABLE_CORE_MEMBERSHIP_INVALID",
                    f"/connection_network/conductors/{conductor_id}",
                    f"导体所属电缆 {cable_id} 不存在或未反向列出",
                )
            )

    degree: dict[str, int] = {node_id: 0 for node_id in nodes}
    for edge_id, edge in edges.items():
        start_id = str(edge["from_node_id"])
        end_id = str(edge["to_node_id"])
        if start_id == end_id or start_id not in nodes or end_id not in nodes:
            errors.append(
                validation_issue(
                    "EDGE_ENDPOINT_INVALID",
                    f"/connection_network/edges/{edge_id}",
                    "拓扑边必须引用两个不同且存在的节点",
                )
            )
            continue
        degree[start_id] += 1
        degree[end_id] += 1
        if nodes[start_id]["page"] != edge["page"] or nodes[end_id]["page"] != edge["page"]:
            errors.append(
                validation_issue(
                    "EDGE_PAGE_MISMATCH",
                    f"/connection_network/edges/{edge_id}",
                    "边与端点页码不一致",
                )
            )
        if any(nodes[node_id]["node_type"] == "no_junction_crossing" for node_id in (start_id, end_id)):
            errors.append(
                validation_issue(
                    "BUNDLE_CONDUCTOR_CONFUSION",
                    f"/connection_network/edges/{edge_id}",
                    "无连接交叉点不得作为电气边端点",
                )
            )
        if edge["edge_type"] == "core_branch":
            conductor_id = str(edge.get("conductor_id", ""))
            conductor = conductors.get(conductor_id)
            if conductor is None:
                errors.append(
                    validation_issue(
                        "UNKNOWN_CONDUCTOR",
                        f"/connection_network/edges/{edge_id}",
                        conductor_id or "<empty>",
                    )
                )
            terminal_count = sum(
                nodes[node_id]["node_type"] == "terminal_port" for node_id in (start_id, end_id)
            )
            tap_count = sum(nodes[node_id]["node_type"] == "cable_tap" for node_id in (start_id, end_id))
            if terminal_count != 1 or tap_count != 1:
                errors.append(
                    validation_issue(
                        "CORE_BRANCH_ENDPOINTS",
                        f"/connection_network/edges/{edge_id}",
                        "core_branch 必须连接一个 terminal_port 和一个 cable_tap",
                    )
                )
        elif edge["edge_type"] == "jumper":
            if any(nodes[node_id]["node_type"] != "terminal_port" for node_id in (start_id, end_id)):
                errors.append(
                    validation_issue(
                        "JUMPER_ENDPOINTS",
                        f"/connection_network/edges/{edge_id}",
                        "jumper 必须连接两个 terminal_port",
                    )
                )

    for node_id, node in nodes.items():
        node_type = str(node["node_type"])
        if node_type == "terminal_port":
            ref = node.get("terminal_ref") or {}
            key = (str(ref.get("strip_id", "")), str(ref.get("row_id", "")))
            if key not in terminal_rows or str(ref.get("side", "")) not in {"left", "right"}:
                errors.append(
                    validation_issue(
                        "XDTERMINAL_REF_INVALID",
                        f"/connection_network/nodes/{node_id}/terminal_ref",
                        "terminal_ref 未引用真实端子行或侧别无效",
                    )
                )
        elif node_type == "cable_tap":
            cable_id = str(node.get("cable_id", ""))
            cable = cables.get(cable_id)
            if cable is None or _distance_to_routes(
                node["point_norm"], cable.get("route_polylines_norm", [])
            ) > TAP_ROUTE_TOLERANCE:
                errors.append(
                    validation_issue(
                        "CABLE_TAP_OFF_ROUTE",
                        f"/connection_network/nodes/{node_id}",
                        "电缆 tap 未落在对应束线路径容差内",
                    )
                )
        elif node_type == "no_junction_crossing" and degree[node_id] != 0:
            errors.append(
                validation_issue(
                    "BUNDLE_CONDUCTOR_CONFUSION",
                    f"/connection_network/nodes/{node_id}",
                    "无连接交叉点被错误接入电气网络",
                )
            )
        elif node_type == "continuation" and degree[node_id] == 0:
            reviews.append(
                {
                    "target_path": f"/connection_network/nodes/{node_id}",
                    "reason_code": "open_route_endpoint",
                    "evidence_ids": list(node.get("evidence_ids", [])),
                }
            )

    core_edges_by_terminal: dict[tuple[str, str], int] = {}
    jumper_terminals: set[tuple[str, str]] = set()
    for edge in edges.values():
        terminal_nodes = [
            nodes[node_id]
            for node_id in (str(edge["from_node_id"]), str(edge["to_node_id"]))
            if node_id in nodes and nodes[node_id]["node_type"] == "terminal_port"
        ]
        for node in terminal_nodes:
            ref = node.get("terminal_ref") or {}
            key = (str(ref.get("strip_id", "")), str(ref.get("row_id", "")))
            if edge["edge_type"] == "core_branch":
                core_edges_by_terminal[key] = core_edges_by_terminal.get(key, 0) + 1
            elif edge["edge_type"] == "jumper":
                jumper_terminals.add(key)
    for strip in terminal_strips:
        for row in strip.get("rows", []):
            key = (str(strip["strip_id"]), str(row["row_id"]))
            # left_line also carries in-drawing wire/cross-reference labels.  Those are
            # useful semantic data but are not necessarily a cable core_branch.  Only
            # topology-backed direct cable branches populate the cable columns; do not
            # fabricate a cable merely because the semantic left cell is non-empty.
            if core_edges_by_terminal.get(key, 0) > 1:
                reviews.append(
                    {
                        "target_path": f"/terminal_strips/{strip['strip_id']}/rows/{row['row_id']}",
                        "reason_code": "duplicate_terminal_attachment",
                        "evidence_ids": list((row.get("left_line") or {}).get("evidence_ids", [])),
                    }
                )
            if (row.get("jumper") or {}).get("value") and key not in jumper_terminals:
                reviews.append(
                    {
                        "target_path": f"/terminal_strips/{strip['strip_id']}/rows/{row['row_id']}/jumper",
                        "reason_code": "orphan_terminal_connection",
                        "evidence_ids": list((row.get("jumper") or {}).get("evidence_ids", [])),
                    }
                )
    return errors, reviews


def merge_connection_network(
    response_paths: Sequence[Path],
    *,
    view_manifest_path: Path | None,
    schema_path: Path,
    task_root: Path,
    terminal_strips: Sequence[Mapping[str, Any]],
    evidence: list[dict[str, Any]],
    used_evidence_ids: set[str],
) -> tuple[dict[str, Any] | None, list[dict[str, str]], list[dict[str, Any]]]:
    if not response_paths:
        return None, [], []
    schema = require_mapping(load_json(schema_path), "terminal-result.schema")
    views = view_indexes(view_manifest_path)
    required_view_ids = {
        view_id for view_id, view in views.items() if bool(view.get("requires_response", False))
    }
    covered_view_ids: set[str] = set()
    errors: list[dict[str, str]] = []
    merged: dict[str, dict[str, dict[str, Any]]] = {
        "cables": {},
        "conductors": {},
        "nodes": {},
        "edges": {},
    }
    for raw_path in response_paths:
        response_path = raw_path.expanduser().resolve()
        response = require_mapping(load_json(response_path), str(response_path))
        declared_view_ids = unique_strings(
            list(response.get("view_ids", []))
            + ([response["view_id"]] if response.get("view_id") else [])
        )
        for view_id in declared_view_ids:
            if view_id not in views and views:
                errors.append(
                    validation_issue(
                        "UNKNOWN_CONNECTION_VIEW",
                        f"/raw_topology_responses/{response_path.name}/view_ids",
                        str(view_id),
                    )
                )
            else:
                covered_view_ids.add(str(view_id))
        schema_errors = _schema_errors(response, schema)
        if schema_errors:
            for issue in schema_errors:
                issue["target_path"] = f"/raw_topology_responses/{response_path.name}{issue['target_path']}"
            errors.extend(schema_errors)
            continue
        try:
            normalized = _normalize_response(
                response, response_path, task_root, views, evidence, used_evidence_ids
            )
        except (ContractError, KeyError, TypeError, ValueError) as exc:
            errors.append(
                validation_issue(
                    "TOPOLOGY_NORMALIZATION_FAILED",
                    f"/raw_topology_responses/{response_path.name}",
                    str(exc),
                )
            )
            continue
        for collection, id_field in (
            ("cables", "cable_id"),
            ("conductors", "conductor_id"),
            ("nodes", "node_id"),
            ("edges", "edge_id"),
        ):
            _merge_items(merged[collection], normalized[collection], id_field, errors)

    for view_id in sorted(required_view_ids - covered_view_ids):
        errors.append(
            validation_issue(
                "MISSING_TOPOLOGY_VIEW_RESPONSE",
                f"/connection_view_manifest/views/{view_id}",
                "需要模型响应的连接视图未被任何拓扑响应覆盖",
            )
        )

    network: dict[str, Any] = {
        "cables": sorted(merged["cables"].values(), key=lambda item: item["cable_id"]),
        "conductors": sorted(
            merged["conductors"].values(), key=lambda item: item["conductor_id"]
        ),
        "nodes": sorted(merged["nodes"].values(), key=lambda item: item["node_id"]),
        "edges": sorted(merged["edges"].values(), key=lambda item: item["edge_id"]),
    }
    validation_errors, reviews = validate_network(
        network, terminal_strips, {str(item["evidence_id"]) for item in evidence}
    )
    errors.extend(validation_errors)
    network["needs_review"] = bool(reviews)
    network["review_reasons"] = unique_strings(
        item["reason_code"] for item in reviews
    )
    return network, errors, reviews
