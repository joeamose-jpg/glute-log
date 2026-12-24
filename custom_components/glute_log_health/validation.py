"""Strict, dependency-free validation for Glute Log summaries."""
from __future__ import annotations

import json
import math
import re
from datetime import date, datetime
from typing import Any

MAX_BODY_BYTES = 16 * 1024
_FIELDS = {
    "last_workout_date",
    "last_workout_type",
    "workouts_this_week",
    "workout_goal",
    "sleep_date",
    "sleep_hours",
    "nutrition_date",
    "calories",
    "protein",
}


class SummaryValidationError(ValueError):
    """The request does not match the public summary contract."""


def _pairs_no_duplicates(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            raise SummaryValidationError("duplicate JSON key")
        result[key] = value
    return result


def _date_or_none(value: Any, field: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise SummaryValidationError(f"{field} must be an ISO date or null")
    try:
        date.fromisoformat(value)
    except ValueError as err:
        raise SummaryValidationError(f"{field} must be an ISO date or null") from err
    return value


def _number_or_none(value: Any, field: str) -> float | int | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise SummaryValidationError(f"{field} must be a number or null")
    if (isinstance(value, float) and not math.isfinite(value)) or value < 0:
        raise SummaryValidationError(f"{field} must be a finite nonnegative number or null")
    return value


def validate_summary_bytes(body: bytes) -> dict[str, Any]:
    """Decode and validate one bounded JSON request, returning normalized data."""
    if not isinstance(body, bytes) or len(body) > MAX_BODY_BYTES:
        raise SummaryValidationError("body exceeds 16 KB")
    try:
        raw = json.loads(body.decode("utf-8"), object_pairs_hook=_pairs_no_duplicates)
    except (UnicodeDecodeError, json.JSONDecodeError) as err:
        raise SummaryValidationError("body must be valid UTF-8 JSON") from err
    return validate_summary(raw)


def validate_summary(value: Any) -> dict[str, Any]:
    """Validate the exact version-1 payload and return a fresh normalized object."""
    if not isinstance(value, dict) or set(value) != {"version", "source_id", "updated_at", "data"}:
        raise SummaryValidationError("payload must contain exactly version, source_id, updated_at and data")
    if type(value["version"]) is not int or value["version"] != 1:
        raise SummaryValidationError("unsupported version")

    source_id = value["source_id"]
    if not isinstance(source_id, str) or not source_id.strip() or len(source_id) > 128:
        raise SummaryValidationError("source_id must be a nonempty string of at most 128 characters")

    updated_at = value["updated_at"]
    if not isinstance(updated_at, str) or len(updated_at) > 64:
        raise SummaryValidationError("updated_at must be an ISO 8601 timestamp")
    try:
        parsed_updated = datetime.fromisoformat(updated_at.replace("Z", "+00:00"))
    except ValueError as err:
        raise SummaryValidationError("updated_at must be an ISO 8601 timestamp") from err
    if parsed_updated.tzinfo is None or parsed_updated.utcoffset() is None:
        raise SummaryValidationError("updated_at must include a timezone")

    data = value["data"]
    if not isinstance(data, dict) or set(data) != _FIELDS:
        raise SummaryValidationError("data must contain exactly the supported summary fields")
    workout_type = data["last_workout_type"]
    if workout_type not in (None, "A", "B"):
        raise SummaryValidationError("last_workout_type must be A, B or null")
    workouts = data["workouts_this_week"]
    if type(workouts) is not int or workouts < 0:
        raise SummaryValidationError("workouts_this_week must be a nonnegative integer")
    goal = data["workout_goal"]
    if type(goal) is not int or goal not in (2, 3):
        raise SummaryValidationError("workout_goal must be 2 or 3")

    clean_data = {
        "last_workout_date": _date_or_none(data["last_workout_date"], "last_workout_date"),
        "last_workout_type": workout_type,
        "workouts_this_week": workouts,
        "workout_goal": goal,
        "sleep_date": _date_or_none(data["sleep_date"], "sleep_date"),
        "sleep_hours": _number_or_none(data["sleep_hours"], "sleep_hours"),
        "nutrition_date": _date_or_none(data["nutrition_date"], "nutrition_date"),
        "calories": _number_or_none(data["calories"], "calories"),
        "protein": _number_or_none(data["protein"], "protein"),
    }
    # Reject non-standard JSON numbers and normalize timestamps consistently for comparisons.
    normalized_updated = parsed_updated.isoformat()
    return {"version": 1, "source_id": source_id, "updated_at": normalized_updated, "data": clean_data}
