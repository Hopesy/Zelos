"""Reassemble caller-verified evidence shards for the existing page scripts.

The original manifests, page bytes and source identities are copied unchanged.
Only a new working directory is published; existing work remains available.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import tempfile
import unicodedata
from pathlib import Path, PurePosixPath

from terminal_common import ContractError, absolute_path, load_json, publish_prepared_directory, require_mapping, require_sequence, write_json


def relative_name(value):
    if not isinstance(value, str) or not 0 < len(value) <= 180 or "\\" in value:
        raise ContractError(f"无效证据相对路径: {value}")
    for part in value.split("/"):
        if part in {"", ".", ".."} or re.search(r'[<>:"|?*\x00-\x1f\x7f]', part) or part.endswith((".", " ")) or re.match(r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)", part, re.I):
            raise ContractError(f"无效证据相对路径: {value}")
    return value


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()


def ordinary_file(root, name):
    target = root / relative_name(name)
    cursor = target
    while cursor != root:
        if cursor.is_symlink() or getattr(cursor, "is_junction", lambda: False)():
            raise ContractError(f"证据路径含链接: {name}")
        cursor = cursor.parent
    if not target.resolve().is_relative_to(root) or not target.is_file():
        raise ContractError(f"证据文件缺失或越界: {name}")
    return target


def prepare_project_input(source_index: Path, bundle_roots: list[Path], output: Path) -> Path:
    source_index, output = absolute_path(source_index), absolute_path(output)
    if output.exists():
        raise ContractError("输出目录已存在，请选新的工作目录以保留既有观察")
    records, spellings = {}, {}
    for supplied_root in bundle_roots:
        root = absolute_path(supplied_root)
        if output.is_relative_to(root):
            raise ContractError("工作目录请选择证据包以外的位置，保留输入目录")
        manifest = require_mapping(load_json(ordinary_file(root, "bundle-manifest.json")), "bundle-manifest")
        if manifest.get("schemaVersion") != "zelos.input-bundle.v1":
            raise ContractError("证据包需要 zelos.input-bundle.v1 清单")
        for item in require_sequence(manifest.get("files"), "bundle.files"):
            item = require_mapping(item, "bundle.files[]")
            name = relative_name(item.get("path"))
            if name in {"bundle-manifest.json", "prepared-project.json"}:
                raise ContractError(f"证据路径与整理清单冲突: {name}")
            if not re.fullmatch(r"[a-f0-9]{64}", str(item.get("sha256", ""))) or type(item.get("bytes")) is not int or not 0 <= item["bytes"] <= 128 * 1024 ** 2:
                raise ContractError(f"证据摘要或大小无效: {name}")
            parts = name.split("/")
            for n in range(1, len(parts) + 1):
                spelling = "/".join(parts[:n])
                key = unicodedata.normalize("NFC", spelling).casefold()
                if key in spellings and spellings[key] != spelling:
                    raise ContractError(f"证据路径大小写或 Unicode 冲突: {name}")
                spellings[key] = spelling
            if name in records:
                raise ContractError(f"证据包路径重复: {name}")
            records[name] = {**item, "source": ordinary_file(root, name)}
    if not records or len(records) > 20000 or sum(item["bytes"] for item in records.values()) > 1024 ** 3:
        raise ContractError("证据包文件数或总大小超出项目容量")
    for name in records:
        if any(parent.as_posix() in records for parent in PurePosixPath(name).parents):
            raise ContractError(f"证据文件与目录冲突: {name}")
    index_record = records.get("source-index.json")
    if not index_record or index_record["source"].resolve() != source_index:
        raise ContractError("source-index 必须来自所选原件的证据包清单")
    # Verify every supplied file before creating a working tree, including the
    # source index and conversion proofs that bind the page to its original.
    for item in records.values():
        if item["source"].stat().st_size != item["bytes"] or digest(item["source"]) != item["sha256"]:
            raise ContractError(f"证据大小或 SHA256 校验失败: {item['path']}")
    source = require_mapping(load_json(source_index), "source-index")
    if source.get("schemaVersion") != "xdterminal.drawing-project-source.v1" or not re.fullmatch(r"[a-f0-9]{64}", str(source.get("sha256", ""))) or source.get("sourceId") != "sha256:" + source["sha256"]:
        raise ContractError("原件索引身份无效")
    count = source.get("pageCount")
    if source.get("kind") not in {"pdf", "cad", "image"} or type(count) is not int or not 1 <= count <= 1000:
        raise ContractError("原件类型或页数无效")
    pages = require_sequence(source.get("pages"), "source.pages")
    if [item.get("page") for item in pages] != list(range(1, count + 1)):
        raise ContractError("原件页范围需要按序且完整")
    prepared_pages = []
    for page in pages:
        assets = {relative_name(item["path"]): item["sha256"] for item in require_sequence(page.get("assets"), "page.assets")}
        for name, sha in assets.items():
            if name not in records or records[name]["sha256"] != sha:
                raise ContractError(f"图页资产缺失或摘要冲突: {name}")
        for key in ("manifest", "views", "nativeText"):
            if relative_name(page.get(key)) not in assets:
                raise ContractError(f"图页索引缺少已校验资产: {key}")
        manifest = load_json(records[page["manifest"]]["source"])
        if not re.fullmatch(r"[a-f0-9]{64}", str(page.get("inputSha256", ""))) or manifest.get("source", {}).get("sha256") != page["inputSha256"]:
            raise ContractError("图页 manifest 的 SHA256 与原件索引冲突")
        if manifest.get("page_count") != 1 or [p.get("page") for p in manifest.get("pages", [])] != [1]:
            raise ContractError("逐页 manifest 应对应该页 PDF 的页码 1")
        parent = PurePosixPath(page["manifest"]).parent
        for key in ("page_image", "overview_image"):
            name = (parent / relative_name(manifest["pages"][0].get(key))).as_posix()
            if name not in assets:
                raise ContractError(f"逐页 manifest 的图像缺少已校验资产: {name}")
        prepared_pages.append({key: page[key] for key in ("page", "inputSha256", "manifest", "views", "nativeText")})
    output.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=".prepared-", dir=output.parent))
    try:
        for name, item in records.items():
            target = staging / name
            target.parent.mkdir(parents=True, exist_ok=True)
            # Separate bytes ensure later crop/merge operations preserve inputs.
            shutil.copyfile(item["source"], target)
            if target.stat().st_size != item["bytes"] or digest(target) != item["sha256"]:
                raise ContractError(f"复制期间证据发生变化: {name}")
        write_json(staging / "prepared-project.json", {
            "schemaVersion": "xdterminal.prepared-project.v1", "sourceId": source["sourceId"],
            "scope": {"kind": source["kind"], "pageCount": count}, "pages": prepared_pages,
            "files": [{key: item[key] for key in ("path", "sha256", "bytes")} for item in records.values()],
        })
        publish_prepared_directory(staging, output)
    finally:
        # This directory was just allocated above; never remove supplied inputs.
        if staging.exists() and staging.parent == output.parent and staging.name.startswith(".prepared-"):
            shutil.rmtree(staging)
    return output / "prepared-project.json"


def main():
    parser = argparse.ArgumentParser(description="校验分包并整理为标准裁图/合并脚本的工作目录")
    parser.add_argument("--source-index", type=absolute_path, required=True)
    parser.add_argument("--bundle", type=absolute_path, action="append", required=True)
    parser.add_argument("--output-dir", type=absolute_path, required=True)
    args = parser.parse_args()
    try:
        output = prepare_project_input(args.source_index, args.bundle, args.output_dir)
        print(json.dumps({"valid": True, "preparedProject": str(output)}, ensure_ascii=False))
        return 0
    except (ContractError, KeyError, TypeError, OSError) as exc:
        print(json.dumps({"valid": False, "errors": [str(exc)]}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
