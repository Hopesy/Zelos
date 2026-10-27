"""Lightweight label checks shared by recognition and the host delivery bundle."""
from __future__ import annotations

import re
from typing import Any, Mapping


def validate_conductor_labels(network: Mapping[str, Any]) -> list[dict[str, str]]:
    """Reject generated row identifiers accidentally exported as visible core labels."""
    errors: list[dict[str, str]] = []
    for index, conductor in enumerate(network.get("conductors", [])):
        value = str(conductor.get("label", {}).get("value") or "").strip()
        if re.fullmatch(r"p\d+-r\d+-row-\d+", value):
            errors.append({
                "code": "CONDUCTOR_LABEL_INTERNAL_ID",
                "target_path": f"/connection_network/conductors/{index}/label",
                "message": "芯号包含内部行 ID；请读取分支处的可见芯号，未读清时保留空值与复核项",
            })
    return errors
