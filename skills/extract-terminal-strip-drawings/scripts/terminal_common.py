from __future__ import annotations

import json
import math
import os
import re
import time
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence


class ContractError(ValueError):
    """Raised when an input artifact violates the terminal extraction contract."""


def publish_prepared_directory(staging: Path, output: Path) -> None:
    """Windows may briefly hold an open handle after the final page write."""
    for attempt in range(6):
        try:
            staging.rename(output)
            return
        except OSError as error:
            if getattr(error, "winerror", None) not in (5, 32, 33) or output.exists() or attempt == 5:
                raise
            time.sleep(0.05 * (attempt + 1))


def resolve_result_pointer(result: Any, pointer: str) -> Any:
    """Resolve a JSON Pointer against the inner result, including null values."""
    if not pointer.startswith("/") or re.search(r"~(?:[^01]|$)", pointer):
        raise ValueError("invalid JSON Pointer")
    current = result
    for part in pointer[1:].split("/"):
        key = part.replace("~1", "/").replace("~0", "~")
        if isinstance(current, Mapping):
            if key not in current:
                raise ValueError("missing member")
            current = current[key]
        elif isinstance(current, list) and re.fullmatch(r"0|[1-9][0-9]*", key):
            last = str(len(current) - 1)
            if not current or len(key) > len(last) or (len(key) == len(last) and key > last):
                raise ValueError("array index out of range")
            current = current[int(key)]
        else:
            raise ValueError("target is not a container or index is invalid")
    return current


def absolute_path(path: Path | str) -> Path:
    """Keep native Windows file operations usable inside deep task workspaces."""
    value = os.path.abspath(os.path.expanduser(os.fspath(path)))
    if os.name == "nt" and not value.startswith("\\\\?\\"):
        value = "\\\\?\\UNC\\" + value[2:] if value.startswith("\\\\") else "\\\\?\\" + value
    return Path(value).resolve()


def load_json(path: Path) -> Any:
    path = absolute_path(path)
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise ContractError(f"JSON 文件不存在: {path}") from exc
    except json.JSONDecodeError as exc:
        raise ContractError(
            f"JSON 无法解析: {path} (line {exc.lineno}, column {exc.colno})"
        ) from exc


def write_json(path: Path, value: Any) -> None:
    path = absolute_path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(value, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    temporary.replace(path)


def require_mapping(value: Any, name: str) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise ContractError(f"{name} 必须是 JSON 对象")
    return value


def require_sequence(value: Any, name: str) -> Sequence[Any]:
    if not isinstance(value, Sequence) or isinstance(value, (str, bytes, bytearray)):
        raise ContractError(f"{name} 必须是 JSON 数组")
    return value


def validate_bbox(value: Any, name: str = "bbox_norm") -> list[float]:
    sequence = require_sequence(value, name)
    if len(sequence) != 4:
        raise ContractError(f"{name} 必须包含 4 个数值")
    try:
        bbox = [float(item) for item in sequence]
    except (TypeError, ValueError) as exc:
        raise ContractError(f"{name} 必须包含数值") from exc
    if not all(math.isfinite(item) for item in bbox):
        raise ContractError(f"{name} 不能包含 NaN 或无穷值")
    x0, y0, x1, y1 = bbox
    if not (0.0 <= x0 < x1 <= 1.0 and 0.0 <= y0 < y1 <= 1.0):
        raise ContractError(f"{name} 必须满足 0<=x0<x1<=1 且 0<=y0<y1<=1: {bbox}")
    return bbox


def bbox_center(bbox: Sequence[float]) -> tuple[float, float]:
    return ((bbox[0] + bbox[2]) / 2.0, (bbox[1] + bbox[3]) / 2.0)


def bbox_iou(first: Sequence[float], second: Sequence[float]) -> float:
    left = max(first[0], second[0])
    top = max(first[1], second[1])
    right = min(first[2], second[2])
    bottom = min(first[3], second[3])
    intersection = max(0.0, right - left) * max(0.0, bottom - top)
    first_area = max(0.0, first[2] - first[0]) * max(0.0, first[3] - first[1])
    second_area = max(0.0, second[2] - second[0]) * max(0.0, second[3] - second[1])
    union = first_area + second_area - intersection
    return 0.0 if union <= 0 else intersection / union


def transform_bbox(
    local_bbox: Sequence[float],
    container_page_bbox: Sequence[float],
) -> list[float]:
    """Map a normalized box inside a crop/tile to normalized page coordinates."""
    local = validate_bbox(local_bbox, "local bbox_norm")
    container = validate_bbox(container_page_bbox, "container page_bbox_norm")
    width = container[2] - container[0]
    height = container[3] - container[1]
    return [
        container[0] + local[0] * width,
        container[1] + local[1] * height,
        container[0] + local[2] * width,
        container[1] + local[3] * height,
    ]


def bbox_to_pixels(
    bbox: Sequence[float], width: int, height: int
) -> tuple[int, int, int, int]:
    normalized = validate_bbox(bbox)
    x0 = max(0, min(width - 1, int(round(normalized[0] * width))))
    y0 = max(0, min(height - 1, int(round(normalized[1] * height))))
    x1 = max(x0 + 1, min(width, int(round(normalized[2] * width))))
    y1 = max(y0 + 1, min(height, int(round(normalized[3] * height))))
    return x0, y0, x1, y1


def unique_strings(values: Iterable[Any]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        text = str(value).strip()
        if text and text not in seen:
            seen.add(text)
            result.append(text)
    return result


def relative_posix(path: Path, root: Path) -> str:
    return path.resolve().relative_to(root.resolve()).as_posix()
