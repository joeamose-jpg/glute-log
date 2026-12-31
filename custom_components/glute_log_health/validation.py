"""Strict, dependency-free validation for Glute Log summaries."""
from __future__ import annotations

import json
import math
import re
import unicodedata
from datetime import date, datetime, timedelta, timezone
from typing import Any

MAX_BODY_BYTES = 16 * 1024
MAX_FOOD_ENTRIES = 24
MAX_FOOD_NAME_LENGTH = 80
MAX_FOOD_NUTRIENT = 100_000
_FIELDS_V1 = {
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
_FIELDS_V2 = _FIELDS_V1 | {"food_log"}
_FOOD_LOG_FIELDS = {"window_days", "truncated", "entries"}
_FOOD_ENTRY_FIELDS = {"date", "name", "kcal", "protein_g", "carbs_g", "fat_g"}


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


def _food_log(value: Any, updated_at: datetime) -> dict[str, Any]:
    """Validate the bounded, itemized v2 food window without logging its contents."""
    if not isinstance(value, dict) or set(value) != _FOOD_LOG_FIELDS:
        raise SummaryValidationError("food_log must contain exactly window_days, truncated and entries")
    if type(value["window_days"]) is not int or value["window_days"] != 7:
        raise SummaryValidationError("food_log.window_days must be 7")
    if type(value["truncated"]) is not bool:
        raise SummaryValidationError("food_log.truncated must be a boolean")
    entries = value["entries"]
    if not isinstance(entries, list) or len(entries) > MAX_FOOD_ENTRIES:
        raise SummaryValidationError("food_log.entries must contain at most 24 entries")

    # The app dates entries in its local calendar, while updated_at is UTC. Permit
    # a one-day timezone boundary on either end, then enforce a maximum 7-date span.
    # This validates the stated rolling window without assuming HA and phone zones match.
    try:
        utc_day = updated_at.astimezone(timezone.utc).date()
        lower_bound = utc_day - timedelta(days=7)
        upper_bound = utc_day + timedelta(days=1)
    except (OverflowError, ValueError) as err:
        # datetime/date arithmetic can overflow for otherwise parseable edge-year
        # timestamps or offsets. Convert that into an ordinary schema rejection so
        # HTTP callers receive 400 and invalid persisted state follows startup's
        # established ConfigEntryNotReady path, never an uncaught 500.
        raise SummaryValidationError("updated_at is outside the supported food-log date range") from err
    clean_entries: list[dict[str, Any]] = []
    entry_days: list[date] = []
    for item in entries:
        if not isinstance(item, dict) or set(item) != _FOOD_ENTRY_FIELDS:
            raise SummaryValidationError("each food entry must contain exactly date, name and four nutrient fields")
        entry_date = _date_or_none(item["date"], "food entry date")
        if entry_date is None:
            raise SummaryValidationError("food entry date cannot be null")
        parsed_date = date.fromisoformat(entry_date)
        if parsed_date < lower_bound or parsed_date > upper_bound:
            raise SummaryValidationError("food entry date is outside the recent food window")
        name = item["name"]
        if not isinstance(name, str):
            raise SummaryValidationError("food entry name must be text")
        name = name.strip()
        if not name or len(name) > MAX_FOOD_NAME_LENGTH or any(unicodedata.category(ch) == "Cc" for ch in name):
            raise SummaryValidationError("food entry name is empty, too long or contains control characters")
        clean_entry: dict[str, Any] = {"date": entry_date, "name": name}
        for field in ("kcal", "protein_g", "carbs_g", "fat_g"):
            nutrient = item[field]
            if nutrient is None:
                clean_entry[field] = None
                continue
            if isinstance(nutrient, bool) or not isinstance(nutrient, (int, float)):
                raise SummaryValidationError(f"food entry {field} must be a number or null")
            if (
                (isinstance(nutrient, float) and not math.isfinite(nutrient))
                or nutrient < 0
                or nutrient > MAX_FOOD_NUTRIENT
            ):
                raise SummaryValidationError(f"food entry {field} is outside the allowed range")
            clean_entry[field] = nutrient
        clean_entries.append(clean_entry)
        entry_days.append(parsed_date)

    if entry_days and (max(entry_days) - min(entry_days)).days >= 7:
        raise SummaryValidationError("food entries must fit within a seven-calendar-day window")
    return {"window_days": 7, "truncated": value["truncated"], "entries": clean_entries}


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
    """Validate exact v1/v2 payloads and return a fresh normalized object."""
    if not isinstance(value, dict) or set(value) != {"version", "source_id", "updated_at", "data"}:
        raise SummaryValidationError("payload must contain exactly version, source_id, updated_at and data")
    version = value["version"]
    if type(version) is not int or version not in (1, 2):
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
    expected_fields = _FIELDS_V1 if version == 1 else _FIELDS_V2
    if not isinstance(data, dict) or set(data) != expected_fields:
        raise SummaryValidationError("data does not match the exact supported version schema")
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
    if version == 2:
        clean_data["food_log"] = _food_log(data["food_log"], parsed_updated)

    normalized_updated = parsed_updated.isoformat()
    return {"version": version, "source_id": source_id, "updated_at": normalized_updated, "data": clean_data}
