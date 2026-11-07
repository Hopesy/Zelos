"""Validated normalized page/view transforms for drawing inputs and topology."""
import math
from typing import Any, Sequence
from terminal_common import ContractError, require_sequence, validate_bbox

SUPPORTED_ROTATIONS = {0, 90, 180, 270}


def _normalized_point(value: Any, name: str) -> list[float]:
    point = require_sequence(value, name)
    if len(point) != 2:
        raise ContractError(f"{name} 必须包含两个坐标")
    try:
        result = [float(point[0]), float(point[1])]
    except (TypeError, ValueError) as exc:
        raise ContractError(f"{name} 必须包含数值") from exc
    if not all(math.isfinite(item) and 0.0 <= item <= 1.0 for item in result):
        raise ContractError(f"{name} 必须是 0-1 范围内的有限坐标")
    return result


def normalize_rotation(value: Any, name: str = "rotation_degrees") -> int:
    try:
        if isinstance(value, float) and not value.is_integer():
            raise ValueError
        rotation = int(value or 0) % 360
    except (TypeError, ValueError) as exc:
        raise ContractError(f"{name} 必须是 0/90/180/270") from exc
    if rotation not in SUPPORTED_ROTATIONS:
        raise ContractError(f"{name} 必须是 0/90/180/270: {value}")
    return rotation


def rotate_point(point: Sequence[float], rotation_degrees: int) -> list[float]:
    """Map a source-crop normalized point into the clockwise-rotated OCR view."""
    x, y = _normalized_point(point, "source point")
    rotation = normalize_rotation(rotation_degrees)
    if rotation == 0:
        return [x, y]
    if rotation == 90:
        return [1.0 - y, x]
    if rotation == 180:
        return [1.0 - x, 1.0 - y]
    return [y, 1.0 - x]


def inverse_rotate_point(point: Sequence[float], rotation_degrees: int) -> list[float]:
    """Map a normalized OCR-view point back into its unrotated source crop."""
    u, v = _normalized_point(point, "view point")
    rotation = normalize_rotation(rotation_degrees)
    if rotation == 0:
        return [u, v]
    if rotation == 90:
        return [v, 1.0 - u]
    if rotation == 180:
        return [1.0 - u, 1.0 - v]
    return [1.0 - v, u]


def page_point_to_view(
    point_norm: Sequence[float],
    page_bbox_norm: Sequence[float],
    rotation_degrees: int,
) -> list[float]:
    """Map a page-normalized point inside a view crop into view-normalized space."""
    x, y = _normalized_point(point_norm, "page point")
    bbox = validate_bbox(page_bbox_norm, "page_bbox_norm")
    local = [
        (x - bbox[0]) / (bbox[2] - bbox[0]),
        (y - bbox[1]) / (bbox[3] - bbox[1]),
    ]
    tolerance = 1e-9
    if not all(-tolerance <= item <= 1.0 + tolerance for item in local):
        raise ContractError("page point 不在 view 的 page_bbox_norm 内")
    return rotate_point([max(0.0, min(1.0, item)) for item in local], rotation_degrees)


def view_point_to_page(
    point_norm: Sequence[float],
    page_bbox_norm: Sequence[float],
    rotation_degrees: int,
) -> list[float]:
    """Map a view-normalized point back into page-normalized space."""
    local = inverse_rotate_point(point_norm, rotation_degrees)
    bbox = validate_bbox(page_bbox_norm, "page_bbox_norm")
    return [
        bbox[0] + local[0] * (bbox[2] - bbox[0]),
        bbox[1] + local[1] * (bbox[3] - bbox[1]),
    ]
