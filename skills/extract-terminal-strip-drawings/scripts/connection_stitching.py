"""Conservative reconciliation of physical cables observed in overlapping views."""
from __future__ import annotations

from copy import deepcopy
from hashlib import sha256
import json
from math import dist
from typing import Any, Mapping

from terminal_common import unique_strings


ATTACHMENT_TOLERANCE = 0.001
ROUTE_END_TOLERANCE = 0.003


def _text(value: Any, *, destination: bool = False) -> str:
    text = "".join(str(value or "").split())
    return text.removeprefix("至") if destination else text


def _sources(item: Mapping[str, Any], evidence: Mapping[str, Any]) -> set[str]:
    ids = list(item.get("evidence_ids", []))
    for name in ("label", "remote_destination"):
        ids.extend(item.get(name, {}).get("evidence_ids", []))
    return {evidence[e]["source_response"] for e in ids
            if e in evidence and evidence[e].get("source_response")}


def _metadata(target: dict, members: list[dict]) -> None:
    target["evidence_ids"] = unique_strings(e for m in members for e in m.get("evidence_ids", []))
    target["review_reasons"] = unique_strings(r for m in members for r in m.get("review_reasons", []))
    target["needs_review"] = any(m.get("needs_review", False) for m in members)
    scores = [m["confidence"] for m in members if m.get("confidence") is not None]
    if scores:
        target["confidence"] = min(scores)


def _field(members: list[dict], *, destination: bool = False) -> dict:
    result = deepcopy(members[0])
    _metadata(result, members)
    candidates = [deepcopy(c) for m in members for c in m.get("candidates", [])]
    values = {_text(m.get("value"), destination=destination) for m in members}
    if len(values) > 1:
        # Physical identity does not resolve a disagreement about printed text.
        candidates.extend({"value": m["value"], "confidence": m.get("confidence") or 0.0,
                           "evidence_ids": list(m["evidence_ids"])}
                          for m in members if m.get("value") and m.get("evidence_ids"))
        result.update(value=None, confidence=None, needs_review=True)
        result["review_reasons"] = unique_strings(result["review_reasons"] + ["conflicting_sources", "missing_required_field"])
    by_value: dict[str, dict] = {}
    for candidate in candidates:
        old = by_value.get(candidate["value"])
        if old is None:
            by_value[candidate["value"]] = candidate
        else:
            old["evidence_ids"] = unique_strings(old["evidence_ids"] + candidate["evidence_ids"])
            old["confidence"] = min(old["confidence"], candidate["confidence"])
    result["candidates"] = list(by_value.values())
    if candidates:
        result["needs_review"] = True
        result["review_reasons"] = unique_strings(result["review_reasons"] + ["multiple_candidates"])
    return result


def _routes_match(left: list, right: list, tolerance: float, end_tolerance: float) -> bool:
    from connection_network import _distance_to_routes

    if not left or not right:
        return False
    for source, target in ((left, right), (right, left)):
        for line in source:
            if len(line) < 2:
                return False
            for start, end in zip(line, line[1:]):
                # Interior samples reject adjacent parallel routes. Endpoints allow
                # small differences in how an arrow or the end of a stroke was read.
                if any(_distance_to_routes(point, target) > end_tolerance for point in (start, end)):
                    return False
                for t in (0.25, 0.5, 0.75):
                    point = [start[i] + t * (end[i] - start[i]) for i in (0, 1)]
                    if _distance_to_routes(point, target) > tolerance:
                        return False
    return True


def stitch_overlapping_network(network: dict, evidence: list[dict]) -> tuple[dict, dict]:
    """Merge only independently observed, geometrically coincident attachments.

    All comparisons use original observations (complete-link groups), preventing
    transitive coordinate drift. The returned audit preserves every aliased item.
    """
    original = deepcopy(network)
    ev = {e["evidence_id"]: e for e in evidence}
    nodes = {n["node_id"]: n for n in original["nodes"]}
    conductors = {c["conductor_id"]: c for c in original["conductors"]}
    sources = {(id_field, item[id_field]): _sources(item, ev)
               for collection, id_field in (("cables", "cable_id"), ("edges", "edge_id"))
               for item in original[collection]}
    branches: dict[str, list[tuple]] = {}
    for edge in original["edges"]:
        if edge["edge_type"] != "core_branch":
            continue
        ends = [nodes.get(edge[k], {}) for k in ("from_node_id", "to_node_id")]
        terminal = next((n for n in ends if n.get("node_type") == "terminal_port"), None)
        tap = next((n for n in ends if n.get("node_type") == "cable_tap"), None)
        conductor = conductors.get(edge.get("conductor_id"))
        if terminal and tap and conductor and conductor.get("cable_id") == edge.get("cable_id"):
            branches.setdefault(edge["cable_id"], []).append((edge, terminal, tap, conductor))

    def same_branch(left: tuple, right: tuple) -> bool:
        a, at, ap, _ = left
        b, bt, bp, _ = right
        sa, sb = sources["edge_id", a["edge_id"]], sources["edge_id", b["edge_id"]]
        return bool(sa and sb and sa.isdisjoint(sb)
                    and a["page"] == b["page"]
                    and at.get("terminal_ref") == bt.get("terminal_ref")
                    and dist(at["point_norm"], bt["point_norm"]) <= ATTACHMENT_TOLERANCE
                    and dist(ap["point_norm"], bp["point_norm"]) <= ATTACHMENT_TOLERANCE
                    and _routes_match([a["polyline_norm"]], [b["polyline_norm"]],
                                      ATTACHMENT_TOLERANCE, ATTACHMENT_TOLERANCE))

    remotes = {c["cable_id"]: [n for n in original["nodes"]
                              if n.get("cable_id") == c["cable_id"]
                              and n["node_type"] == "remote_endpoint"] for c in original["cables"]}

    def same_cable(a: dict, b: dict) -> bool:
        aid, bid = a["cable_id"], b["cable_id"]
        sa, sb = sources["cable_id", aid], sources["cable_id", bid]
        if not (sa and sb and sa.isdisjoint(sb) and a["page"] == b["page"]):
            return False
        for key in ("label", "remote_destination"):
            left = _text(a[key]["value"], destination=key == "remote_destination")
            right = _text(b[key]["value"], destination=key == "remote_destination")
            if not left or left != right or a[key].get("needs_review") or b[key].get("needs_review"):
                return False
        ar, br = remotes[aid], remotes[bid]
        if len(ar) != 1 or len(br) != 1 or dist(ar[0]["point_norm"], br[0]["point_norm"]) > ROUTE_END_TOLERANCE:
            return False
        return (_routes_match(a["route_polylines_norm"], b["route_polylines_norm"],
                              ATTACHMENT_TOLERANCE, ROUTE_END_TOLERANCE)
                and any(same_branch(x, y) for x in branches.get(aid, []) for y in branches.get(bid, [])))

    def groups(items: list, matches) -> list[list]:
        result: list[list] = []
        for item in items:
            compatible = [g for g in result if all(matches(item, member) for member in g)]
            # Multiple possible groups are an ambiguity, so leave this observation separate.
            if len(compatible) == 1:
                compatible[0].append(item)
            else:
                result.append([item])
        return result

    aliases = {"cable_id": {}, "conductor_id": {}, "node_id": {}, "edge_id": {}}
    merged = {name: {item[key]: deepcopy(item) for item in original[name]}
              for name, key in (("cables", "cable_id"), ("conductors", "conductor_id"),
                                ("nodes", "node_id"), ("edges", "edge_id"))}
    audit = {"version": 1, "input_sha256": sha256(json.dumps(original, sort_keys=True).encode()).hexdigest(),
             "attachment_tolerance": ATTACHMENT_TOLERANCE, "route_end_tolerance": ROUTE_END_TOLERANCE,
             "groups": []}

    def combine(name: str, key: str, members: list[dict]) -> None:
        ids = unique_strings(m[key] for m in members)
        if len(ids) < 2:
            return
        target = merged[name][ids[0]]
        _metadata(target, members)
        for field in ("label", "remote_destination"):
            if field in target:
                target[field] = _field([m[field] for m in members], destination=field == "remote_destination")
                if target[field]["needs_review"]:
                    target["needs_review"] = True
                    target["review_reasons"] = unique_strings(target["review_reasons"] + target[field]["review_reasons"])
        if name == "cables":
            target["conductor_ids"] = unique_strings(c for m in members for c in m["conductor_ids"])
            target["route_polylines_norm"] = []
            for member in members:
                for route in member["route_polylines_norm"]:
                    if route not in target["route_polylines_norm"]:
                        target["route_polylines_norm"].append(deepcopy(route))
        for identifier in ids[1:]:
            aliases[key][identifier] = ids[0]
            merged[name].pop(identifier, None)
        audit["groups"].append({"collection": name, "canonical_id": ids[0], "observations": deepcopy(members)})

    conductor_edges: dict[str, int] = {}
    for edge in original["edges"]:
        cid = edge.get("conductor_id")
        conductor_edges[cid] = conductor_edges.get(cid, 0) + 1
    for cables in groups(original["cables"], same_cable):
        if len(cables) < 2:
            continue
        combine("cables", "cable_id", cables)
        combine("nodes", "node_id", [remotes[c["cable_id"]][0] for c in cables])
        candidates = [b for c in cables for b in branches.get(c["cable_id"], [])
                      if conductor_edges[b[3]["conductor_id"]] == 1]
        for group in groups(candidates, same_branch):
            if len(group) < 2:
                continue
            # Shared nodes may already have been reconciled by a preceding branch.
            for index, name, key in ((3, "conductors", "conductor_id"), (0, "edges", "edge_id")):
                combine(name, key, [b[index] for b in group])
            for index in (1, 2):
                members = [b[index] for b in group]
                if all(m["node_id"] not in aliases["node_id"] for m in members):
                    combine("nodes", "node_id", members)

    def resolve(key: str, value: str) -> str:
        while value in aliases[key]:
            value = aliases[key][value]
        return value

    result = deepcopy(network)
    for name, items in merged.items():
        for item in items.values():
            for key in ("cable_id", "conductor_id", "from_node_id", "to_node_id"):
                if key in item:
                    item[key] = resolve("node_id" if key.endswith("node_id") else key, item[key])
            if "conductor_ids" in item:
                item["conductor_ids"] = unique_strings(resolve("conductor_id", c) for c in item["conductor_ids"])
        result[name] = list(items.values())
    result["needs_review"] = any(item.get("needs_review") for items in merged.values() for item in items.values())
    result["review_reasons"] = unique_strings(reason for items in merged.values() for item in items.values()
                                             for reason in item.get("review_reasons", []))
    return result, audit
