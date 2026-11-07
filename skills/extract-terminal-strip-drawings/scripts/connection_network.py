from __future__ import annotations

from copy import deepcopy
from pathlib import Path
from typing import Any, Iterable, Mapping, MutableMapping, Sequence

from terminal_common import (
    ContractError,
    load_json,
    relative_posix,
    require_mapping,
    require_sequence,
    resolve_result_pointer,
    unique_strings,
    validate_bbox,
    write_json,
)


from terminal_fields import FIELD_REVIEW_THRESHOLD, normalize_field

POINT_TOLERANCE = 0.003
TAP_ROUTE_TOLERANCE = 0.006


def validation_issue(code: str, target_path: str, message: str) -> dict[str, str]:
    return {"code": code, "message": message, "target_path": target_path or "/"}


def topology_review_state(result: Mapping[str, Any], reviews: Sequence[Mapping[str, Any]]) -> dict[str, list[str]]:
    """Derive review flags from actual topology findings without changing data.

    The merger applies these requirements; export and caller reception verify
    them. A row's visible jumper can remain unresolved without losing its value.
    """
    requirements: dict[str, list[str]] = {}
    pages = {page["page"]: index for index, page in enumerate(result.get("pages", []))}
    for review in reviews:
        reason = str(review["reason_code"])
        parts = str(review["target_path"]).split("/")[1:]
        targets = {"/connection_network"}
        for count in range(1, len(parts) + 1):
            pointer = "/" + "/".join(parts[:count])
            target = resolve_result_pointer(result, pointer)
            if isinstance(target, Mapping):
                if "needs_review" in target:
                    targets.add(pointer)
                if parts[0] == "terminal_strips" and target.get("page") in pages:
                    targets.add(f"/pages/{pages[target['page']]}")
        for pointer in sorted(targets):
            reasons = requirements.setdefault(pointer, [])
            if reason not in reasons:
                reasons.append(reason)
    return requirements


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


from view_geometry import inverse_rotate_point, view_point_to_page as _view_point_to_page


def view_point_to_page(point, view):
    return _view_point_to_page(point, view['page_bbox_norm'], view.get('rotation_degrees', 0))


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



def normalize_reviewable(raw: Mapping[str, Any], evidence_map: Mapping[str, str]) -> dict[str, Any]:
    confidence = raw.get("confidence")
    confidence = None if confidence is None else float(confidence)
    reasons = unique_strings(raw.get("review_reasons", []))
    needs_review = bool(raw.get("needs_review", False))
    if confidence is not None and confidence < FIELD_REVIEW_THRESHOLD:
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
        raise ContractError("缺少 jsonschema；请在项目根目录执行 uv sync --locked") from exc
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
    # Entity identifiers are local to a corridor's model request. Models may
    # reuse an example ID in unrelated corridors; namespace references together
    # so this cannot join unrelated electrical networks. Views in the same
    # corridor retain one namespace and still report real stitching conflicts.
    declared = list(response.get("view_ids", [])) + ([response["view_id"]] if response.get("view_id") else [])
    corridors = {str(views[v]["corridor_id"]) for v in declared
                 if v in views and views[v].get("corridor_id")}
    scope = f"p{page}:" + next(iter(corridors)) if len(corridors) == 1 else None
    entity_id = lambda value: f"{scope}:{value}" if scope else str(value)
    evidence_map: dict[str, str] = {}
    for raw_evidence in response["evidence"]:
        local_id = str(raw_evidence["evidence_id"])
        global_id = f"{scope + ':' if scope else ''}{response_id}:{local_id}"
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
            "cable_id": entity_id(raw["cable_id"]),
            "page": int(raw.get("page", page)),
            "label": normalize_field(raw["label"], evidence_map, required=True),
            "remote_destination": normalize_field(
                raw["remote_destination"], evidence_map, required=True
            ),
            "route_polylines_norm": [
                map_polyline(polyline, raw, response, views)
                for polyline in raw["route_polylines_norm"]
            ],
            "conductor_ids": unique_strings(entity_id(value) for value in raw.get("conductor_ids", [])),
            **normalize_reviewable(raw, evidence_map),
        }
        cables.append(item)

    conductors: list[dict[str, Any]] = []
    for raw in response["conductors"]:
        item = {
            "conductor_id": entity_id(raw["conductor_id"]),
            "cable_id": entity_id(raw["cable_id"]),
            "label": normalize_field(raw["label"], evidence_map, required=True),
            **normalize_reviewable(raw, evidence_map),
        }
        conductors.append(item)

    nodes: list[dict[str, Any]] = []
    for raw in response["nodes"]:
        item: dict[str, Any] = {
            "node_id": entity_id(raw["node_id"]),
            "node_type": str(raw["node_type"]),
            "page": int(raw.get("page", page)),
            "point_norm": map_point(raw["point_norm"], raw, response, views),
            **normalize_reviewable(raw, evidence_map),
        }
        for name in ("cable_id", "conductor_id"):
            if raw.get(name) is not None:
                item[name] = entity_id(raw[name])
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
            "edge_id": entity_id(raw["edge_id"]),
            "edge_type": str(raw["edge_type"]),
            "from_node_id": entity_id(raw["from_node_id"]),
            "to_node_id": entity_id(raw["to_node_id"]),
            "page": int(raw.get("page", page)),
            "polyline_norm": map_polyline(raw["polyline_norm"], raw, response, views),
            **normalize_reviewable(raw, evidence_map),
        }
        for name in ("cable_id", "conductor_id"):
            if raw.get(name) is not None:
                item[name] = entity_id(raw[name])
        edges.append(item)
    return {"cables": cables, "conductors": conductors, "nodes": nodes, "edges": edges}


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
        left = {key: value for key, value in existing.items() if key not in {"evidence_ids", "confidence", "needs_review", "review_reasons"}}
        right = {key: value for key, value in item.items() if key not in {"evidence_ids", "confidence", "needs_review", "review_reasons"}}
        if left != right:
            errors.append(
                validation_issue(
                    "TOPOLOGY_STITCH_CONFLICT",
                    f"/connection_network/{id_field}/{item_id}",
                    "相同稳定 ID 在不同视图中给出不一致的拓扑",
                )
            )
            continue
        existing["evidence_ids"] = unique_strings(
            existing.get("evidence_ids", []) + item.get("evidence_ids", [])
        )
        confidence_values = [
            float(value)
            for value in (existing.get("confidence"), item.get("confidence"))
            if value is not None
        ]
        if confidence_values:
            existing["confidence"] = max(confidence_values)
        else:
            existing.pop("confidence", None)
        existing["needs_review"] = bool(existing.get("needs_review") or item.get("needs_review"))
        existing["review_reasons"] = unique_strings(
            existing.get("review_reasons", []) + item.get("review_reasons", [])
        )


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
    errors: list[dict[str, str]] = []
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
                    "每根电缆必须且只能有一个远端端点；"
                    f"电缆 {cable_id} 当前找到 {len(remote_nodes)} 个。"
                    "在 nodes 中用 node_type=remote_endpoint 且 cable_id 与电缆 ID 一致"
                    "表达图上该电缆的远端去向，并按原图补齐该节点的坐标和证据。"
                    "电缆束分组线路保留在 cable.route_polylines_norm；"
                    "芯线接入点使用 cable_tap，与端子间的独立芯线使用 core_branch。",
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
                        "core_branch 必须连接一个 terminal_port 和一个 cable_tap；"
                        f"实际端点 {start_id}({nodes[start_id]['node_type']}) → "
                        f"{end_id}({nodes[end_id]['node_type']})。"
                        "请按原图重新判断该段：电缆束路由保留在 cable.route_polylines_norm；"
                        "有独立电气连接证据的普通线段使用 wire；"
                        "延伸出视图的未闭合线段使用 continuation 并保留 open_route_endpoint。"
                        "直接端子芯线才使用 core_branch，端子引用须来自输入索引",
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

    for node_index, node in enumerate(network["nodes"]):
        node_id = str(node["node_id"])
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
                    "target_path": f"/connection_network/nodes/{node_index}",
                    "reason_code": "open_route_endpoint",
                    "evidence_ids": list(node.get("evidence_ids", [])),
                }
            )

    core_edges_by_terminal: dict[tuple[str, str, str], int] = {}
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
                side_key = (*key, str(ref.get("side", "")))
                core_edges_by_terminal[side_key] = core_edges_by_terminal.get(side_key, 0) + 1
            elif edge["edge_type"] == "jumper":
                jumper_terminals.add(key)
    for strip_index, strip in enumerate(terminal_strips):
        for row_index, row in enumerate(strip.get("rows", [])):
            key = (str(strip["strip_id"]), str(row["row_id"]))
            # left_line also carries in-drawing wire/cross-reference labels.  Those are
            # useful semantic data but are not necessarily a cable core_branch.  Only
            # topology-backed direct cable branches populate the cable columns; do not
            # fabricate a cable merely because the semantic left cell is non-empty.
            if any(core_edges_by_terminal.get((*key, side), 0) > 1 for side in ("left", "right")):
                reviews.append(
                    {
                        "target_path": f"/terminal_strips/{strip_index}/rows/{row_index}",
                        "reason_code": "duplicate_terminal_attachment",
                        "evidence_ids": list((row.get("left_line") or {}).get("evidence_ids", [])),
                    }
                )
            if (row.get("jumper") or {}).get("value") and key not in jumper_terminals:
                reviews.append(
                    {
                        "target_path": f"/terminal_strips/{strip_index}/rows/{row_index}/jumper",
                        "reason_code": "orphan_terminal_connection",
                        "evidence_ids": list((row.get("jumper") or {}).get("evidence_ids", [])),
                    }
                )
    return errors, reviews


def validate_response_network(
    response: Mapping[str, Any],
    *,
    response_path: Path,
    task_root: Path,
    views: Mapping[str, Mapping[str, Any]],
    terminal_strips: Sequence[Mapping[str, Any]],
) -> list[str]:
    """Apply the final network contract before accepting a model checkpoint.

    Use the same coordinate/evidence normalization as delivery, in memory. Group
    repeated issues so a bounded repair prompt still includes every error type.
    """
    evidence: list[dict[str, Any]] = []
    used_evidence_ids: set[str] = set()
    try:
        network = _normalize_response(
            response, response_path, task_root, views, evidence, used_evidence_ids
        )
        errors, _ = validate_network(network, terminal_strips, used_evidence_ids)
    except (ContractError, KeyError, TypeError, ValueError) as exc:
        return [f"TOPOLOGY_NORMALIZATION_FAILED: {exc}"]
    declared = set(response.get("view_ids", []))
    if response.get("view_id"):
        declared.add(response["view_id"])
    required = {identifier for identifier, view in views.items()
                if view.get("requires_response", False)}
    for identifier in sorted(required - declared):
        errors.append(validation_issue(
            "MISSING_TOPOLOGY_VIEW_RESPONSE", f"/view_ids/{identifier}",
            "本分块须覆盖所有 requires_response 连接视图，逐图检查后列入 view_ids"))
    for identifier in sorted(declared - set(views)) if views else []:
        errors.append(validation_issue(
            "UNKNOWN_CONNECTION_VIEW", f"/view_ids/{identifier}", "连接视图 ID 不在本次输入中"))
    grouped: dict[str, list[dict[str, str]]] = {}
    for error in errors:
        grouped.setdefault(error["code"], []).append(error)
    return [
        f"{code}: {issues[0]['message']}；共 {len(issues)} 处；"
        + "，".join(issue["target_path"] for issue in issues[:3])
        for code, issues in grouped.items()
    ]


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
    from connection_stitching import stitch_overlapping_network

    network, stitch_audit = stitch_overlapping_network(network, evidence)
    write_json(task_root / "raw" / "connection-stitch-audit.json", stitch_audit)
    from connection_attachments import reconcile_adjacent_attachments

    network, attachment_evidence, attachment_audit = reconcile_adjacent_attachments(network, terminal_strips, task_root, evidence)
    evidence.extend(attachment_evidence)
    write_json(task_root / "raw" / "connection-attachment-audit.json", attachment_audit)
    validation_errors, reviews = validate_network(
        network, terminal_strips, {str(item["evidence_id"]) for item in evidence}
    )
    errors.extend(validation_errors)
    network["needs_review"] = bool(reviews)
    network["review_reasons"] = unique_strings(
        item["reason_code"] for item in reviews
    )
    return network, errors, reviews
