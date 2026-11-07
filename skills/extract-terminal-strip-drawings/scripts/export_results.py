from __future__ import annotations

import argparse
import hashlib
import re
import unicodedata
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping, Sequence

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.page import PageMargins

from terminal_common import absolute_path, ContractError, load_json, require_mapping, require_sequence, resolve_result_pointer, validate_bbox, write_json


INVALID_SHEET_CHARS = re.compile(r"[\\/*?:\[\]]")
BUSINESS_HEADERS = ["左侧连接线", "端子号", "右侧连接线", "短接"]
CONNECTIVITY_HEADERS = ["直接电缆", "直接芯线", "连接位置", "远端去向", "连接说明"]
OVERVIEW_SHEET = "识别概览"
REVIEW_SHEET = "人工复核"
CABLE_SHEET = "电缆清单"
TOPOLOGY_SHEET = "连接拓扑"


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def field_text(field: Mapping[str, Any]) -> str:
    value = field.get("value")
    return "" if value is None else str(value)


def safe_sheet_name(preferred: str, fallback: str, used: set[str]) -> str:
    candidate = INVALID_SHEET_CHARS.sub("_", preferred.strip()) if preferred.strip() else fallback
    candidate = candidate[:31] or fallback[:31]
    base = candidate
    suffix = 2
    while candidate.casefold() in used:
        tail = f"-{suffix}"
        candidate = base[: 31 - len(tail)] + tail
        suffix += 1
    used.add(candidate.casefold())
    return candidate


def style_sheet(sheet, widths: Sequence[int]) -> None:
    header_fill = PatternFill("solid", fgColor="1F4E78")
    header_font = Font(color="FFFFFF", bold=True)
    for cell in sheet[1]:
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")
    sheet.row_dimensions[1].height = 24
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions
    for index, width in enumerate(widths, start=1):
        sheet.column_dimensions[get_column_letter(index)].width = width
    for row in sheet.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = Alignment(vertical="top", wrap_text=True)


def terminal_key(node: Mapping[str, Any]) -> tuple[str, str] | None:
    terminal_ref = node.get("terminal_ref")
    if not isinstance(terminal_ref, Mapping):
        return None
    strip_id = str(terminal_ref.get("strip_id", "")).strip()
    row_id = str(terminal_ref.get("row_id", "")).strip()
    if not strip_id or not row_id:
        return None
    return strip_id, row_id


def connection_position(orientation: str, side: str) -> str:
    if orientation == "vertical":
        return {"left": "左", "right": "右"}.get(side, "")
    if orientation == "horizontal":
        return {"left": "上", "right": "下"}.get(side, "")
    return ""


def terminal_connection_values(
    result: Mapping[str, Any], strip: Mapping[str, Any]
) -> dict[str, list[str]]:
    network = result.get("connection_network")
    if not isinstance(network, Mapping):
        return {}
    cables, conductors, nodes = connection_indexes(result)
    rows_by_key = {
        (str(item["strip_id"]), str(row["row_id"])): row
        for item in result.get("terminal_strips", [])
        if isinstance(item, Mapping)
        for row in item.get("rows", [])
        if isinstance(row, Mapping)
    }
    row_order = {
        key: int(row.get("sequence_index", 0)) for key, row in rows_by_key.items()
    }
    direct_by_terminal: dict[tuple[str, str], list[tuple[Any, ...]]] = {}
    jumper_neighbors: dict[tuple[str, str], set[tuple[str, str]]] = {}
    other_edge_types: dict[tuple[str, str], set[str]] = {}

    for raw_edge in network.get("edges", []):
        if not isinstance(raw_edge, Mapping):
            continue
        start = nodes.get(str(raw_edge.get("from_node_id", "")), {})
        end = nodes.get(str(raw_edge.get("to_node_id", "")), {})
        terminal_nodes = [
            node
            for node in (start, end)
            if isinstance(node, Mapping) and node.get("node_type") == "terminal_port"
        ]
        edge_type = str(raw_edge.get("edge_type", ""))
        if edge_type == "core_branch":
            for terminal_node in terminal_nodes:
                key = terminal_key(terminal_node)
                if key is None:
                    continue
                conductor_id = str(
                    raw_edge.get("conductor_id")
                    or terminal_node.get("conductor_id")
                    or ""
                )
                conductor = conductors.get(conductor_id, {})
                cable_id = str(
                    raw_edge.get("cable_id")
                    or terminal_node.get("cable_id")
                    or conductor.get("cable_id")
                    or ""
                )
                cable = cables.get(cable_id, {})
                terminal_ref = terminal_node.get("terminal_ref") or {}
                direct_by_terminal.setdefault(key, []).append(
                    (
                        cable_id,
                        conductor_id,
                        field_text(cable.get("label", {})),
                        field_text(conductor.get("label", {})),
                        field_text(cable.get("remote_destination", {})),
                        str(terminal_ref.get("side", "")),
                        key,
                    )
                )
        elif edge_type == "jumper" and len(terminal_nodes) == 2:
            first = terminal_key(terminal_nodes[0])
            second = terminal_key(terminal_nodes[1])
            if first is not None and second is not None:
                jumper_neighbors.setdefault(first, set()).add(second)
                jumper_neighbors.setdefault(second, set()).add(first)
        else:
            for terminal_node in terminal_nodes:
                key = terminal_key(terminal_node)
                if key is not None and edge_type:
                    other_edge_types.setdefault(key, set()).add(edge_type)

    def jumper_component(start: tuple[str, str]) -> set[tuple[str, str]]:
        component: set[tuple[str, str]] = set()
        pending = [start]
        while pending:
            current = pending.pop()
            if current in component:
                continue
            component.add(current)
            pending.extend(jumper_neighbors.get(current, set()) - component)
        return component

    def terminal_number(key: tuple[str, str]) -> str:
        return field_text(rows_by_key.get(key, {}).get("terminal_no", {}))

    side_names = {"left": "左侧", "right": "右侧"}
    strip_id = str(strip["strip_id"])
    strip_orientation = str((strip.get("orientation") or {}).get("value", ""))
    result_rows: dict[str, list[str]] = {}
    for row in strip.get("rows", []):
        row_id = str(row["row_id"])
        key = (strip_id, row_id)
        component = jumper_component(key)
        records = {
            record
            for component_key in component
            for record in direct_by_terminal.get(component_key, [])
        }
        ordered_records = sorted(
            records,
            key=lambda record: (
                str(record[2]),
                str(record[3]),
                str(record[4]),
                row_order.get(record[6], 0),
                str(record[0]),
                str(record[1]),
            ),
        )
        direct_records = direct_by_terminal.get(key, [])
        ordered_direct_records = sorted(
            set(direct_records),
            key=lambda record: (
                str(record[2]),
                str(record[3]),
                str(record[4]),
                str(record[0]),
                str(record[1]),
            ),
        )
        neighbors = sorted(
            jumper_neighbors.get(key, set()),
            key=lambda item: (row_order.get(item, 0), terminal_number(item), item),
        )
        notes: list[str] = []
        if direct_records:
            side_codes = sorted(
                {str(record[5]) for record in direct_records if str(record[5])},
                key=lambda value: ({"left": 0, "right": 1}.get(value, 2), value),
            )
            sides = [side_names.get(value, value) for value in side_codes]
            notes.append(f"直接连接（{'、'.join(sides)}）" if sides else "直接连接")
            if neighbors:
                neighbor_numbers = [terminal_number(item) for item in neighbors]
                notes.append(
                    "短接至端子" + "、".join(value for value in neighbor_numbers if value)
                )
        elif ordered_records:
            source_keys = sorted(
                {record[6] for record in ordered_records},
                key=lambda item: (row_order.get(item, 0), terminal_number(item), item),
            )
            source_numbers = [terminal_number(item) for item in source_keys]
            jumper_label = field_text(row.get("jumper", {}))
            prefix = f"经短接{jumper_label}" if jumper_label else "经短接"
            connection_details = "；".join(
                " / ".join(
                    value
                    for value in (str(record[2]), str(record[3]), str(record[4]))
                    if value
                )
                for record in ordered_records
            )
            notes.append(
                "无直接电缆接入；"
                + prefix
                + "连接端子"
                + "、".join(value for value in source_numbers if value)
                + (f"（{connection_details}）" if connection_details else "")
            )
        elif neighbors:
            neighbor_numbers = [terminal_number(item) for item in neighbors]
            notes.append(
                "短接至端子"
                + "、".join(value for value in neighbor_numbers if value)
                + "（未关联电缆）"
            )
        elif other_edge_types.get(key):
            notes.append("存在非电缆连接")
        elif not any(
            field_text(row.get(field_name, {}))
            for field_name in ("left_line", "right_line", "jumper")
        ):
            notes.append("无可见连接")
        else:
            notes.append("未关联电缆")

        result_rows[row_id] = [
            "\n".join(str(record[2]) for record in ordered_direct_records),
            "\n".join(str(record[3]) for record in ordered_direct_records),
            "\n".join(
                connection_position(strip_orientation, str(record[5]))
                for record in ordered_direct_records
            ),
            "\n".join(str(record[4]) for record in ordered_direct_records),
            "；".join(note for note in notes if note),
        ]
    return result_rows


def strip_business_rows(
    result: Mapping[str, Any], strip: Mapping[str, Any]
) -> list[list[Any]]:
    rows = sorted(strip.get("rows", []), key=lambda item: int(item["sequence_index"]))
    connection_values = terminal_connection_values(result, strip)
    include_connectivity = result.get("connection_network") is not None
    business_rows: list[list[Any]] = []
    for row in rows:
        values = [
            field_text(row["left_line"]),
            field_text(row["terminal_no"]),
            field_text(row["right_line"]),
            field_text(row["jumper"]),
            int(row["sequence_index"]),
            str(row["row_id"]),
            "需复核" if row.get("needs_review") else "通过",
            ",".join(row.get("review_reasons", [])),
            field_text(row.get("function_text", {})),
        ]
        if include_connectivity:
            values.extend(connection_values.get(str(row["row_id"]), ["", "", "", "", ""]))
        business_rows.append(values)
    return business_rows


def connection_indexes(
    result: Mapping[str, Any],
) -> tuple[dict[str, Mapping[str, Any]], dict[str, Mapping[str, Any]], dict[str, Mapping[str, Any]]]:
    network = result.get("connection_network") or {}
    cables = {
        str(item["cable_id"]): item
        for item in network.get("cables", [])
        if isinstance(item, Mapping)
    }
    conductors = {
        str(item["conductor_id"]): item
        for item in network.get("conductors", [])
        if isinstance(item, Mapping)
    }
    nodes = {
        str(item["node_id"]): item
        for item in network.get("nodes", [])
        if isinstance(item, Mapping)
    }
    return cables, conductors, nodes


def configure_terminal_sheet_for_print(sheet, column_count: int, row_count: int) -> None:
    sheet.page_setup.orientation = "landscape"
    sheet.page_setup.paperSize = sheet.PAPERSIZE_A4
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 1 if row_count <= 40 else 0
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.page_margins = PageMargins(
        left=0.2,
        right=0.2,
        top=0.35,
        bottom=0.35,
        header=0.15,
        footer=0.15,
    )
    sheet.print_options.horizontalCentered = True
    sheet.print_title_rows = "1:1"
    sheet.print_area = f"A1:{get_column_letter(column_count)}{sheet.max_row}"
    sheet.sheet_view.zoomScale = 85


def cable_rows(result: Mapping[str, Any]) -> list[list[Any]]:
    network = result.get("connection_network") or {}
    rows: list[list[Any]] = []
    for cable in sorted(
        network.get("cables", []), key=lambda item: str(item.get("cable_id", ""))
    ):
        rows.append(
            [
                str(cable["cable_id"]),
                field_text(cable.get("label", {})),
                field_text(cable.get("remote_destination", {})),
                len(cable.get("conductor_ids", [])),
                int(cable["page"]),
                "需复核" if cable.get("needs_review") else "通过",
                ",".join(cable.get("review_reasons", [])),
                ",".join(cable.get("evidence_ids", [])),
            ]
        )
    return rows


def topology_rows(result: Mapping[str, Any]) -> list[list[Any]]:
    network = result.get("connection_network") or {}
    cables, conductors, nodes = connection_indexes(result)
    terminal_rows = {
        (str(strip["strip_id"]), str(row["row_id"])): row
        for strip in result.get("terminal_strips", [])
        for row in strip.get("rows", [])
    }
    rows: list[list[Any]] = []
    for edge in sorted(network.get("edges", []), key=lambda item: str(item.get("edge_id", ""))):
        start = nodes.get(str(edge.get("from_node_id", "")), {})
        end = nodes.get(str(edge.get("to_node_id", "")), {})
        terminal_node = next(
            (node for node in (start, end) if node.get("node_type") == "terminal_port"),
            {},
        )
        terminal_ref = terminal_node.get("terminal_ref") or {}
        strip_id = str(terminal_ref.get("strip_id", ""))
        row_id = str(terminal_ref.get("row_id", ""))
        terminal_row = terminal_rows.get((strip_id, row_id), {})
        conductor = conductors.get(str(edge.get("conductor_id", "")), {})
        cable = cables.get(
            str(edge.get("cable_id") or conductor.get("cable_id") or ""), {}
        )
        rows.append(
            [
                str(edge["edge_id"]),
                str(edge["edge_type"]),
                field_text(cable.get("label", {})),
                field_text(conductor.get("label", {})),
                str(edge["from_node_id"]),
                str(edge["to_node_id"]),
                strip_id,
                row_id,
                field_text(terminal_row.get("terminal_no", {})),
                str(terminal_ref.get("side", "")),
                field_text(cable.get("remote_destination", {})),
                "需复核" if edge.get("needs_review") else "通过",
                ",".join(edge.get("review_reasons", [])),
                ",".join(edge.get("evidence_ids", [])),
            ]
        )
    return rows


def build_workbook(
    result: Mapping[str, Any], result_sha256: str | None
) -> tuple[Workbook, dict[str, list[list[Any]]]]:
    workbook = Workbook()
    overview = workbook.active
    overview.title = OVERVIEW_SHEET
    overview.append(
        ["端子排ID", "工作表", "页码", "名称", "方向", "阅读顺序", "端子行数", "状态", "用途/功能"]
    )
    used_sheet_names = {
        name.casefold()
        for name in (OVERVIEW_SHEET, REVIEW_SHEET, CABLE_SHEET, TOPOLOGY_SHEET)
    }
    expected_by_sheet: dict[str, list[list[Any]]] = {}
    for strip_index, strip in enumerate(
        require_sequence(result.get("terminal_strips"), "terminal-result.terminal_strips"),
        start=1,
    ):
        strip = require_mapping(strip, "terminal-result.terminal_strips[]")
        preferred = field_text(strip["strip_name"])
        fallback = f"P{int(strip['page']):03d}-TS{strip_index:03d}"
        sheet_name = safe_sheet_name(preferred, fallback, used_sheet_names)
        sheet = workbook.create_sheet(sheet_name)
        # A-H 保持 v1.0 位置不变；v1.1 语义与连接字段只追加在末尾。
        headers = BUSINESS_HEADERS + ["序号", "行ID", "状态", "复核原因", "功能说明"]
        has_connectivity = result.get("connection_network") is not None
        if has_connectivity:
            headers += CONNECTIVITY_HEADERS
        sheet.append(headers)
        expected_rows = strip_business_rows(result, strip)
        expected_by_sheet[sheet_name] = [headers, *expected_rows]
        for values in expected_rows:
            sheet.append(values)
            text_columns = [1, 2, 3, 4, 6, 7, 8, 9]
            if has_connectivity:
                text_columns.extend((10, 11, 12, 13, 14))
            for column in text_columns:
                cell = sheet.cell(sheet.max_row, column)
                cell.number_format = "@"
                cell.quotePrefix = True
        widths = [26, 14, 26, 20, 9, 34, 10, 34, 26]
        if has_connectivity:
            widths.extend((18, 18, 10, 32, 34))
        style_sheet(sheet, widths)
        if has_connectivity:
            for row_index, values in enumerate(expected_rows, start=2):
                connection_note = str(values[13] or "")
                sheet.row_dimensions[row_index].height = (
                    45 if len(connection_note) > 34 else 30
                )
            for technical_column in ("E", "F", "H"):
                sheet.column_dimensions[technical_column].hidden = True
                sheet.column_dimensions[technical_column].outlineLevel = 1
            sheet.sheet_properties.outlinePr.summaryRight = True
            configure_terminal_sheet_for_print(sheet, len(headers), len(expected_rows))
        overview.append(
            [
                str(strip["strip_id"]),
                sheet_name,
                int(strip["page"]),
                preferred,
                str(strip["orientation"]["value"]),
                str(strip["order_direction"]),
                len(expected_rows),
                "需复核" if strip.get("needs_review") else "通过",
                field_text(strip.get("purpose", {})),
            ]
        )
    style_sheet(overview, [32, 24, 9, 20, 12, 18, 12, 10, 24])

    if result.get("connection_network") is not None:
        cable_sheet = workbook.create_sheet(CABLE_SHEET)
        cable_headers = [
            "电缆ID",
            "电缆编号",
            "远端去向",
            "导体数",
            "页码",
            "状态",
            "复核原因",
            "证据ID",
        ]
        cable_sheet.append(cable_headers)
        expected_cable_rows = cable_rows(result)
        expected_by_sheet[CABLE_SHEET] = [cable_headers, *expected_cable_rows]
        for values in expected_cable_rows:
            cable_sheet.append(values)
            for column in (1, 2, 3, 6, 7, 8):
                cell = cable_sheet.cell(cable_sheet.max_row, column)
                cell.number_format = "@"
                cell.quotePrefix = True
        style_sheet(cable_sheet, [30, 18, 32, 10, 8, 10, 34, 54])

        topology_sheet = workbook.create_sheet(TOPOLOGY_SHEET)
        topology_headers = [
            "边ID",
            "边类型",
            "电缆编号",
            "导体标识",
            "起点",
            "终点",
            "端子排ID",
            "行ID",
            "端子号",
            "侧别",
            "远端去向",
            "状态",
            "复核原因",
            "证据ID",
        ]
        topology_sheet.append(topology_headers)
        expected_topology_rows = topology_rows(result)
        expected_by_sheet[TOPOLOGY_SHEET] = [topology_headers, *expected_topology_rows]
        for values in expected_topology_rows:
            topology_sheet.append(values)
            for column in range(1, 15):
                cell = topology_sheet.cell(topology_sheet.max_row, column)
                cell.number_format = "@"
                cell.quotePrefix = True
        style_sheet(
            topology_sheet,
            [30, 18, 18, 18, 30, 30, 28, 34, 12, 10, 32, 10, 34, 54],
        )

    review_sheet = workbook.create_sheet(REVIEW_SHEET)
    review_sheet.append(["复核ID", "JSON路径", "原因码", "说明", "候选值", "证据ID", "状态"])
    for item in result.get("review_queue", []):
        review_sheet.append(
            [
                str(item["review_id"]),
                str(item["target_path"]),
                str(item["reason_code"]),
                str(item["message"]),
                ",".join(item.get("candidates", [])),
                ",".join(item.get("evidence_ids", [])),
                str(item["status"]),
            ]
        )
    style_sheet(review_sheet, [18, 56, 34, 34, 24, 48, 10])

    if len(workbook.worksheets) > 1:
        workbook.active = 1

    if result_sha256:
        workbook.properties.identifier = result_sha256
        workbook.properties.keywords = f"terminal-result-sha256:{result_sha256}"
        workbook.properties.description = "由 terminal-result.json 确定性生成"
    # Drawing identifiers such as '=F10-X0(AC):2' are literal data. A text
    # number format or quotePrefix alone does not stop openpyxl from storing
    # a leading '=' string as a formula, which reads back as an empty value.
    for sheet in workbook.worksheets:
        for row in sheet.iter_rows():
            for cell in row:
                if isinstance(cell.value, str):
                    cell.data_type = "s"
    return workbook, expected_by_sheet


def save_workbook(workbook: Workbook, path: Path) -> None:
    temporary = path.with_suffix(".tmp.xlsx")
    workbook.save(temporary)
    temporary.replace(path)


def verify_workbook(
    workbook_path: Path, expected_by_sheet: Mapping[str, Sequence[Sequence[Any]]]
) -> list[str]:
    mismatches: list[str] = []
    workbook = load_workbook(workbook_path, data_only=True)
    try:
        data_sheets = [
            name for name in workbook.sheetnames if name not in {OVERVIEW_SHEET, REVIEW_SHEET}
        ]
        if set(data_sheets) != set(expected_by_sheet):
            mismatches.append("数据 Sheet 集合与 JSON 确定性导出集合不一致")
        for sheet_name, expected_rows in expected_by_sheet.items():
            if sheet_name not in workbook.sheetnames:
                mismatches.append(f"缺少工作表: {sheet_name}")
                continue
            sheet = workbook[sheet_name]
            expected_column_count = max((len(row) for row in expected_rows), default=0)
            if sheet.max_row != len(expected_rows):
                mismatches.append(
                    f"{sheet_name} 行数不一致: expected={len(expected_rows)} actual={sheet.max_row}"
                )
            if sheet.max_column != expected_column_count:
                mismatches.append(
                    f"{sheet_name} 列数不一致: expected={expected_column_count} actual={sheet.max_column}"
                )
            actual_rows = list(
                sheet.iter_rows(
                    min_row=1,
                    max_row=len(expected_rows),
                    max_col=expected_column_count,
                    values_only=True,
                )
            )
            for row_index, (expected, actual) in enumerate(zip(expected_rows, actual_rows), start=1):
                normalized_expected = ["" if value is None else value for value in expected]
                normalized_actual = ["" if value is None else value for value in actual]
                if normalized_expected != normalized_actual:
                    mismatches.append(f"{sheet_name}!{row_index} 内容不一致")
            if (
                sheet_name not in {CABLE_SHEET, TOPOLOGY_SHEET}
                and expected_rows
                and list(expected_rows[0])[-len(CONNECTIVITY_HEADERS) :]
                == CONNECTIVITY_HEADERS
            ):
                if sheet.page_setup.orientation != "landscape":
                    mismatches.append(f"{sheet_name} 未设置横向打印")
                if sheet.page_setup.fitToWidth != 1:
                    mismatches.append(f"{sheet_name} 未设置单页宽度")
                if not sheet.sheet_properties.pageSetUpPr.fitToPage:
                    mismatches.append(f"{sheet_name} 未启用适应页面")
                for technical_column in ("E", "F", "H"):
                    if not sheet.column_dimensions[technical_column].hidden:
                        mismatches.append(f"{sheet_name} 技术列 {technical_column} 未折叠")
    finally:
        workbook.close()
    return mismatches


def validate_result_semantics(result: Mapping[str, Any]) -> list[str]:
    """Check cross-field claims after the structural schema has succeeded."""
    errors = []
    for index, item in enumerate(result["review_queue"]):
        try:
            resolve_result_pointer(result, item["target_path"])
        except ValueError:
            errors.append(f"/review_queue/{index}/target_path: 复核路径需从当前结果根定位到实际字段：{item['target_path']}")
    identity_reasons = {"ambiguous_grouping", "manual_review_required"}
    identity_reviews = {
        item["target_path"] for item in result["review_queue"]
        if item["status"] == "open" and item["reason_code"] in identity_reasons
    }
    strips_by_page: dict[int, list[Mapping[str, Any]]] = {page["page"]: [] for page in result["pages"]}
    row_locations: dict[tuple[int | float, ...], str] = {}
    for index, strip in enumerate(result["terminal_strips"]):
        strip_path = f"/terminal_strips/{index}"
        terminal_numbers: dict[str, list[tuple[str, Mapping[str, Any]]]] = {}
        try:
            validate_bbox(strip["bbox_norm"], f"{strip_path}/bbox_norm")
        except ContractError as exc:
            errors.append(str(exc))
        for row_index, row in enumerate(strip["rows"]):
            number = unicodedata.normalize("NFKC", field_text(row["terminal_no"])).strip()
            if number:
                terminal_numbers.setdefault(number, []).append((
                    f"{strip_path}/rows/{row_index}/terminal_no", row["terminal_no"]))
            row_path = f"{strip_path}/rows/{row_index}/row_bbox_norm"
            try:
                bounds = validate_bbox(row["row_bbox_norm"], row_path)
            except ContractError as exc:
                errors.append(str(exc))
                continue
            # Physical rows share page coordinates across strips. Catch copied
            # strip origins without guessing alignment or rewriting source data.
            location = (strip["page"], *bounds)
            previous = row_locations.get(location)
            if previous is not None:
                errors.append(f"{row_path}: 重复物理行范围，与 {previous} 完全重合；请按原图恢复各行的页面坐标")
            else:
                row_locations[location] = row_path
        for number, occurrences in terminal_numbers.items():
            if len(occurrences) < 2:
                continue
            paths = ", ".join(pointer for pointer, _ in occurrences)
            for pointer, field in occurrences:
                if (field["needs_review"] and identity_reasons.intersection(field["review_reasons"])
                        and pointer in identity_reviews):
                    continue
                errors.append(
                    f"{pointer}: 重复端子号 {number}，涉及 {paths}；请逐行核对原图编号与物理位置，"
                    "或为每个 terminal_no 保留 needs_review、ambiguous_grouping/manual_review_required "
                    "及指向该字段的开放复核项")
        if strip["page"] not in strips_by_page:
            errors.append(f"/terminal_strips/{index}/page: 对应页面缺失")
        else:
            strips_by_page[strip["page"]].append(strip)
    for index, page in enumerate(result["pages"]):
        strips = strips_by_page[page["page"]]
        counts = {"terminal_region_count": len(strips), "structured_row_count": sum(len(strip["rows"]) for strip in strips)}
        for key, actual in counts.items():
            if page[key] != actual:
                errors.append(f"/pages/{index}/{key}: 声明 {page[key]}，实际成果为 {actual}")
    network = result.get("connection_network")
    if network is not None:
        # Direct Agent drafts join the same semantic gate as script-merged
        # topology. Report errors without repairing or mutating caller data.
        from connection_network import validate_network, topology_review_state

        for collection, id_field in (("cables", "cable_id"), ("conductors", "conductor_id"),
                                     ("nodes", "node_id"), ("edges", "edge_id")):
            seen = set()
            for index, item in enumerate(network[collection]):
                pointer = f"/connection_network/{collection}/{index}"
                if item[id_field] in seen:
                    errors.append(f"{pointer}/{id_field}: 重复网络对象 ID：{item[id_field]}")
                seen.add(item[id_field])
                if "page" in item and item["page"] not in strips_by_page:
                    errors.append(f"{pointer}/page: 对应页面缺失")
        topology_errors, topology_reviews = validate_network(network, result["terminal_strips"],
                                             {item["evidence_id"] for item in result["evidence"]})
        errors.extend(f"{item['target_path']}: {item['code']}: {item['message']}" for item in topology_errors)
        open_reviews = {(item["target_path"], item["reason_code"]) for item in result["review_queue"] if item["status"] == "open"}
        for review in topology_reviews:
            # Ancestors inherit their leaf's reason; retain one actionable
            # queue entry at that leaf rather than duplicating each ancestor.
            represented = any(reason == review["reason_code"] and
                              (pointer == review["target_path"] or pointer.startswith(review["target_path"] + "/"))
                              for pointer, reason in open_reviews)
            if not represented:
                errors.append(f"{review['target_path']}: {review['reason_code']}: 已发现的拓扑缺项需保留对应开放复核项，按原图补齐连接或明确保留待复核")
        for pointer, reasons in topology_review_state(result, topology_reviews).items():
            target = resolve_result_pointer(result, pointer)
            for reason in reasons:
                if target.get("needs_review") is not True or reason not in target.get("review_reasons", []):
                    errors.append(f"{pointer}/needs_review: {reason}: 拓扑复核状态需保留在当前字段及所属行、排、页和网络")
        if topology_reviews and result["result_status"] not in {"needs_review", "invalid"}:
            errors.append("/result_status: 已发现的拓扑缺项需保留 needs_review")
    return errors


def validate_final_result(result: Mapping[str, Any], schema_path: Path) -> list[str]:
    try:
        from jsonschema import Draft202012Validator
    except ImportError as exc:
        raise ContractError("缺少 jsonschema；请在项目根目录执行 uv sync --locked") from exc
    schema = load_json(schema_path)
    errors = []
    for item in sorted(Draft202012Validator(schema).iter_errors(result), key=lambda error: list(error.path)):
        pointer = "/" + "/".join(str(part) for part in item.absolute_path)
        errors.append(f"{pointer}: {item.message}")
    if not errors:
        errors.extend(validate_result_semantics(result))
    return errors


def statistics(result: Mapping[str, Any]) -> dict[str, int]:
    strips = result.get("terminal_strips", [])
    network = result.get("connection_network") or {}
    return {
        "page_count": len(result.get("pages", [])),
        "terminal_strip_count": len(strips),
        "terminal_row_count": sum(len(strip.get("rows", [])) for strip in strips),
        "review_item_count": len(result.get("review_queue", [])),
        "evidence_count": len(result.get("evidence", [])),
        "cable_count": len(network.get("cables", [])),
        "conductor_count": len(network.get("conductors", [])),
        "connection_edge_count": len(network.get("edges", [])),
    }


def recognition_report(result: Mapping[str, Any], result_sha256: str, excel_consistent: bool) -> str:
    counts = statistics(result)
    lines = [
        "# 端子排图纸识别报告",
        "",
        f"- 结果状态：`{result['result_status']}`",
        f"- 源文件：`{result['document']['source']['name']}`",
        f"- 源文件 SHA-256：`{result['document']['source']['sha256']}`",
        f"- 最终 JSON SHA-256：`{result_sha256}`",
        f"- 页面数：{counts['page_count']}",
        f"- 端子排数：{counts['terminal_strip_count']}",
        f"- 端子行数：{counts['terminal_row_count']}",
        f"- 证据数：{counts['evidence_count']}",
        f"- 电缆数：{counts['cable_count']}",
        f"- 导体数：{counts['conductor_count']}",
        f"- 拓扑边数：{counts['connection_edge_count']}",
        f"- 人工复核项：{counts['review_item_count']}",
        f"- JSON 到 Excel 一致性：{'通过' if excel_consistent else '失败'}",
        "",
        "## 校验问题",
        "",
    ]
    issues = list(result["validation"].get("errors", [])) + list(
        result["validation"].get("warnings", [])
    )
    if not issues:
        lines.append("无。")
    else:
        for item in issues:
            lines.append(
                f"- `{item['code']}` `{item['target_path']}`：{item['message']}"
            )
    lines.append("")
    return "\n".join(lines)


def export_results(
    draft_path: Path,
    output_dir: Path | None = None,
    schema_path: Path | None = None,
) -> dict[str, Path]:
    draft_path = absolute_path(draft_path)
    task_root = draft_path.parent
    output_dir = absolute_path(output_dir) if output_dir else task_root
    output_dir.mkdir(parents=True, exist_ok=True)
    schema_path = (
        absolute_path(schema_path)
        if schema_path
        else Path(__file__).resolve().parents[1] / "references" / "terminal-result.schema.json"
    )
    draft = require_mapping(load_json(draft_path), "terminal-result draft")
    validation = require_mapping(draft.get("validation"), "terminal-result.validation")
    validation_report_path = output_dir / "validation-report.json"
    report_path = output_dir / "recognition-report.md"
    if draft.get("result_status") == "invalid" or validation.get("errors"):
        draft_sha256 = sha256_file(draft_path)
        write_json(
            output_dir / "review-queue.json",
            {
                "schema_version": draft["schema_version"],
                "document_sha256": draft["document"]["source"]["sha256"],
                "result_json_sha256": draft_sha256,
                "items": draft.get("review_queue", []),
            },
        )
        write_json(
            validation_report_path,
            {
                "schema_version": draft["schema_version"],
                "generated_at_utc": utc_now(),
                "draft_valid": False,
                "excel_generated": False,
                "excel_consistent": None,
                "errors": validation.get("errors", []),
                "warnings": validation.get("warnings", []),
            },
        )
        report_path.write_text(
            recognition_report(draft, draft_sha256, False), encoding="utf-8"
        )
        raise ContractError("草稿结果为 invalid；未生成有效 Excel")

    preliminary_path = output_dir / "terminal-result.preliminary.xlsx"
    preliminary_workbook, preliminary_expected = build_workbook(draft, None)
    save_workbook(preliminary_workbook, preliminary_path)
    preliminary_mismatches = verify_workbook(preliminary_path, preliminary_expected)
    if preliminary_mismatches:
        write_json(
            validation_report_path,
            {
                "schema_version": draft["schema_version"],
                "generated_at_utc": utc_now(),
                "draft_valid": True,
                "excel_generated": True,
                "excel_consistent": False,
                "excel_mismatches": preliminary_mismatches,
            },
        )
        raise ContractError("初步 Excel 回读与草稿 JSON 不一致")

    final_result = deepcopy(draft)
    final_result["validation"]["excel_consistent"] = True
    final_result["validation"]["checked_at_utc"] = utc_now()
    final_result_path = output_dir / "terminal-result.json"
    write_json(final_result_path, final_result)
    schema_errors = validate_final_result(final_result, schema_path)
    if schema_errors:
        write_json(
            validation_report_path,
            {
                "schema_version": draft["schema_version"],
                "generated_at_utc": utc_now(),
                "draft_valid": True,
                "final_schema_valid": False,
                "excel_generated": True,
                "excel_consistent": True,
                "schema_errors": schema_errors,
            },
        )
        raise ContractError("最终 terminal-result.json 未通过 Schema")

    final_sha256 = sha256_file(final_result_path)
    workbook_path = output_dir / "terminal-result.xlsx"
    final_workbook, final_expected = build_workbook(final_result, final_sha256)
    save_workbook(final_workbook, workbook_path)
    final_mismatches = verify_workbook(workbook_path, final_expected)
    if final_mismatches:
        raise ContractError("最终 Excel 回读与 terminal-result.json 不一致")

    review_queue_path = output_dir / "review-queue.json"
    write_json(
        review_queue_path,
        {
            "schema_version": final_result["schema_version"],
            "document_sha256": final_result["document"]["source"]["sha256"],
            "result_json_sha256": final_sha256,
            "items": final_result["review_queue"],
        },
    )
    write_json(
        validation_report_path,
        {
            "schema_version": final_result["schema_version"],
            "generated_at_utc": utc_now(),
            "draft_valid": True,
            "final_schema_valid": True,
            "excel_generated": True,
            "excel_consistent": True,
            "excel_mismatches": [],
            "result_json_sha256": final_sha256,
            "errors": final_result["validation"]["errors"],
            "warnings": final_result["validation"]["warnings"],
        },
    )
    report_path.write_text(
        recognition_report(final_result, final_sha256, True), encoding="utf-8"
    )
    preliminary_path.unlink(missing_ok=True)
    return {
        "result": final_result_path,
        "excel": workbook_path,
        "review_queue": review_queue_path,
        "validation_report": validation_report_path,
        "recognition_report": report_path,
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="从草稿 JSON 生成 Excel，回读一致后提交最终 terminal-result.json"
    )
    parser.add_argument("--result", type=Path, required=True, help="terminal-result.draft.json")
    parser.add_argument("--output-dir", type=Path)
    parser.add_argument("--schema", type=Path)
    return parser


def main() -> int:
    args = build_parser().parse_args()
    try:
        outputs = export_results(args.result, args.output_dir, args.schema)
    except ContractError as exc:
        raise SystemExit(str(exc)) from exc
    for name, path in outputs.items():
        print(f"{name}: {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
