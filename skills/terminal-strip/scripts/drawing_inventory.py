"""Prepare and verify full-page cable/cabinet observations independently of layout."""
from __future__ import annotations

import argparse
import math
import unicodedata
from pathlib import Path

from PIL import Image, ImageChops

from prepare_pages import sha256_file
from terminal_common import ContractError, load_json, write_json

POLICY = "whole-page-inventory-v1"
SIDE = 2000
OVERLAP = 100


def positions(size):
    count = max(1, math.ceil((size - OVERLAP) / (SIDE - OVERLAP)))
    return [round(index * max(0, size - SIDE) / max(1, count - 1)) for index in range(count)]


def inventory_views(manifest):
    views = []
    for page in manifest["pages"]:
        width, height = page["width_px"], page["height_px"]
        for row, y in enumerate(positions(height)):
            for column, x in enumerate(positions(width)):
                identifier = f"p{page['page']:03d}-r{row + 1:02d}-c{column + 1:02d}"
                box = [x, y, min(width, x + SIDE), min(height, y + SIDE)]
                views.append({
                    "view_id": identifier, "page": page["page"], "bbox_px": box,
                    "bbox_norm": [box[0]/width, box[1]/height, box[2]/width, box[3]/height],
                    "image": f"raw/inventory/{identifier}.png",
                })
    return views


def prepare_inventory(root: Path, source_pdf: Path | None = None):
    manifest = load_json(root / "manifest.json")
    views = inventory_views(manifest)
    for page in manifest["pages"]:
        with Image.open(root / page["page_image"]) as image:
            for view in (item for item in views if item["page"] == page["page"]):
                target = root / view["image"]
                target.parent.mkdir(parents=True, exist_ok=True)
                image.crop(view["bbox_px"]).save(target)
                view["sha256"] = sha256_file(target)
    output = root / "drawing-inventory-manifest.json"
    write_json(output, {"policy": POLICY, "source_sha256": manifest["source"]["sha256"], "views": views})
    if source_pdf:
        if sha256_file(source_pdf) != manifest["source"]["sha256"]:
            raise ContractError("原生文字来源与完整原件哈希不一致")
        import pdfplumber
        anchors = []
        with pdfplumber.open(source_pdf) as pdf:
            for index, page in enumerate(pdf.pages, 1):
                for word in page.extract_words():
                    anchors.append({
                        "page": index, "text": word["text"], "upright": word.get("upright"),
                        "bbox_norm": [word["x0"]/page.width, word["top"]/page.height,
                                      word["x1"]/page.width, word["bottom"]/page.height],
                    })
        write_json(root / "raw/inventory-native-text.json", {"source_sha256": manifest["source"]["sha256"],
            "role": "Native text candidates; verify characters and destinations against the image.", "words": anchors})
    return output


def text(value):
    if isinstance(value, dict):
        value = value.get("value")
    return "".join(unicodedata.normalize("NFKC", str(value or "")).split())


def destination(value):
    return text(value).removeprefix("至")


def verify_inventory(root, manifest, result, result_hash, add, *, visual_hashes=None):
    errors, warnings = [], []
    def check(condition, message):
        if not condition:
            errors.append(message)
    plan = load_json(add("drawing-inventory-manifest.json"))
    identity = load_json(add("drawing-identity.json"))
    expected = inventory_views(manifest)
    check(plan.get("policy") == POLICY, "整图观察覆盖版本缺失或过期")
    check(plan.get("source_sha256") == manifest["source"]["sha256"], "整图观察清单原件哈希不一致")
    check(identity.get("schema_version") == "zelos.drawing-identity.v1", "图纸身份附表版本错误")
    check(identity.get("source_sha256") == manifest["source"]["sha256"], "图纸身份附表原件哈希不一致")
    check(identity.get("result_json_sha256") == result_hash, "图纸身份附表未绑定当前最终结果哈希")
    actual_views = plan.get("views", [])
    check(len(actual_views) == len(expected), "整图观察视图被遗漏或重复")
    by_view = {item["view_id"]: item for item in actual_views}
    records = identity.get("regions", [])
    inspected = {item.get("view_id"): item for item in records}
    check(len(records) == len(expected) and set(inspected) == {item["view_id"] for item in expected},
          "图纸身份附表必须逐一区域记录整页检查，包含空白及无电缆区域")
    viewed = set(visual_hashes or [])
    observations = identity.get("observations", [])
    by_observation = {item.get("observation_id"): item for item in observations}
    check(len(by_observation) == len(observations) and None not in by_observation, "观察 ID 缺失或重复")
    recorded_observations = set()
    for page in manifest["pages"]:
        with Image.open(add(page["page_image"])) as image:
            for expected_view in (v for v in expected if v["page"] == page["page"]):
                identifier = expected_view["view_id"]
                actual = by_view.get(identifier, {})
                check(all(actual.get(key) == expected_view[key] for key in ("page", "bbox_px", "bbox_norm", "image")),
                      f"{identifier}: 整图观察视图范围发生变化")
                crop_path = add(expected_view["image"])
                with Image.open(crop_path) as crop:
                    reference = image.crop(expected_view["bbox_px"]).convert("RGB")
                    check(crop.size == reference.size and ImageChops.difference(crop.convert("RGB"), reference).getbbox() is None,
                          f"{identifier}: 整图观察裁图像素与原页不一致")
                check(actual.get("sha256") == sha256_file(crop_path), f"{identifier}: 整图观察图片哈希错误")
                if visual_hashes is not None:
                    check(sha256_file(crop_path) in viewed, f"{identifier}: 缺少宿主整图观察查看回执")
                region = inspected.get(identifier, {})
                check(region.get("inspected") is True, f"{identifier}: 整图观察区域尚未检查")
                ids = region.get("observation_ids", [])
                check(isinstance(ids, list), f"{identifier}: 观察引用须为列表")
                for oid in ids if isinstance(ids, list) else []:
                    observation = by_observation.get(oid)
                    check(observation is not None and observation.get("page") == page["page"],
                          f"{identifier}: 观察引用缺失或跨页")
                    recorded_observations.add(oid)
    check(set(by_observation) <= recorded_observations, "存在未关联整页检查区域的观察")
    for observation in observations:
        oid = observation.get("observation_id")
        evidence = add(observation["evidence_image"])
        if visual_hashes is not None:
            check(sha256_file(evidence) in viewed, f"{oid}: 观察证据缺少实际查看回执")
        box = observation.get("bbox_norm", [])
        check(len(box) == 4 and all(isinstance(v, (int, float)) and 0 <= v <= 1 for v in box)
              and box[0] < box[2] and box[1] < box[3], f"{oid}: 观察须保留有效原页位置")
        check(bool(text(observation.get("raw_text"))) or (
            observation.get("needs_review") is True and bool(observation.get("review_reason"))),
            f"{oid}: 空文字须保留具体复核原因")
    kinds = {item.get("kind") for item in observations}
    check({"drawing_number", "source_cabinet"} <= kinds, "缺少图号或本柜身份观察")
    network = result.get("connection_network") or {}
    cables = {item["cable_id"]: item for item in network.get("cables", [])}
    conductors = {item["conductor_id"]: item for item in network.get("conductors", [])}
    edges = {item["edge_id"]: item for item in network.get("edges", [])}
    seen_labels, seen_cables = [], []
    for index, item in enumerate(identity.get("cable_checks", [])):
        prefix = f"电缆对账 {index + 1}"
        check(item.get("status") in ("complete", "needs_review"), f"{prefix}: 仍有待完成电缆")
        label_ids = item.get("observation_ids", [])
        labels = [by_observation.get(oid, {}) for oid in label_ids]
        check(bool(labels) and all(o.get("kind") == "cable_label" for o in labels), f"{prefix}: 电缆标签观察缺失")
        seen_labels.extend(label_ids)
        cable = cables.get(item.get("cable_id"))
        if cable is None:
            check(item.get("status") == "needs_review" and bool(item.get("note"))
                  and all(o.get("needs_review") and not text(o.get("raw_text")) for o in labels),
                  f"{prefix}: 可读电缆出口尚未纳入最终网络")
            warnings.append(f"{prefix}: 出口尚待复核")
            continue
        seen_cables.append(cable["cable_id"])
        check(all(not text(o.get("raw_text")) or text(o["raw_text"]) == text(cable.get("label")) for o in labels),
              f"{prefix}: 电缆编号与原图观察不一致")
        dest_ids = item.get("destination_observation_ids", [])
        destinations = [by_observation.get(oid, {}) for oid in dest_ids]
        check(bool(destinations) and all(o.get("kind") == "remote_destination" for o in destinations),
              f"{prefix}: 缺少完整远端去向观察")
        check(all(not text(o.get("raw_text")) or destination(o["raw_text"]) == destination(cable.get("remote_destination"))
                  for o in destinations), f"{prefix}: 远端去向与完整原文不一致")
        selected_conductors = item.get("conductor_ids", [])
        selected_edges = item.get("edge_ids", [])
        check(all(cid in conductors and conductors[cid].get("cable_id") == cable["cable_id"] for cid in selected_conductors),
              f"{prefix}: 芯线引用缺失或属于其他电缆")
        check(all(eid in edges and edges[eid].get("edge_type") == "core_branch"
                  and edges[eid].get("cable_id") == cable["cable_id"]
                  and edges[eid].get("conductor_id") in selected_conductors for eid in selected_edges),
              f"{prefix}: 直接连接引用缺失或归属错误")
        if item.get("status") == "complete":
            count = item.get("visible_branch_count")
            check(type(count) is int and count >= 0 and len(set(selected_edges)) >= count,
                  f"{prefix}: 可见分支尚未逐条追踪")
        else:
            check(bool(item.get("note")), f"{prefix}: 待复核项须说明原因")
    expected_labels = {oid for oid, item in by_observation.items() if item.get("kind") == "cable_label"}
    check(set(seen_labels) == expected_labels and len(seen_labels) == len(set(seen_labels)),
          "电缆出口观察存在漏对账或重复关联")
    check(set(seen_cables) == set(cables) and len(seen_cables) == len(set(seen_cables)),
          "最终电缆与独立观察清单存在漏项或重复项")
    return errors, warnings, {"policy": POLICY, "required_views": len(expected),
                              "cable_observations": len(expected_labels), "checked_cables": len(seen_cables)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--task-dir", type=Path, required=True)
    parser.add_argument("--source-pdf", type=Path)
    args = parser.parse_args()
    print(prepare_inventory(args.task_dir.resolve(), args.source_pdf))
