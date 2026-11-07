"""Canonical terminal and topology field normalization."""
import re
from typing import Any, Mapping
from terminal_common import unique_strings

FIELD_REVIEW_THRESHOLD = 0.80


def normalize_nullable_text(value: Any) -> str | None:
    if value is None:
        return None
    # Normalize only typographically equivalent signs in business fields. Raw
    # image/model evidence remains unchanged; never substitute I/1 or G/C.
    text = str(value).strip().translate(str.maketrans({"−": "-", "－": "-", "‐": "-", "‑": "-", "＋": "+"}))
    # Spaces around a printed address separator do not change either address.
    text = re.sub(r"\s*/\s*", "/", text)
    return text or None


def normalize_field(
    raw_field: Mapping[str, Any],
    evidence_id_map: Mapping[str, str],
    *,
    required: bool,
) -> dict[str, Any]:
    value = normalize_nullable_text(raw_field.get("value"))
    confidence_value = raw_field.get("confidence")
    confidence = None if confidence_value is None else float(confidence_value)
    evidence_ids = unique_strings(
        evidence_id_map[str(item)] for item in raw_field.get("evidence_ids", [])
    )
    candidates = [
        {
            "value": normalize_nullable_text(candidate["value"]),
            "confidence": float(candidate["confidence"]),
            "evidence_ids": unique_strings(
                evidence_id_map[str(item)] for item in candidate.get("evidence_ids", [])
            ),
        }
        for candidate in raw_field.get("candidates", [])
    ]
    reasons = unique_strings(raw_field.get("review_reasons", []))
    needs_review = bool(raw_field.get("needs_review", False))
    if value is not None and confidence is not None and confidence < FIELD_REVIEW_THRESHOLD:
        needs_review = True
        reasons.append("low_confidence")
    if candidates:
        needs_review = True
        reasons.append("multiple_candidates")
    if required and value is None:
        needs_review = True
        reasons.append("missing_required_field")
    return {
        "value": value,
        "confidence": confidence,
        "evidence_ids": evidence_ids,
        "candidates": candidates,
        "needs_review": needs_review,
        "review_reasons": unique_strings(reasons),
    }
