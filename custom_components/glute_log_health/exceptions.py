"""Integration-specific errors."""


class SummaryConflictError(Exception):
    """An accepted summary conflicts with the persisted source or timestamp."""
