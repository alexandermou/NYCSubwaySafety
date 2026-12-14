"""Compute a complaint rate from two independently sourced totals."""
from dataclasses import dataclass
from datetime import date
from typing import Optional


@dataclass(frozen=True)
class Coverage:
    start: date
    end: date  # inclusive
    system: str
    geography: str  # canonical area or station complex ID

    def __post_init__(self):
        if self.end < self.start or not self.system.strip() or not self.geography.strip():
            raise ValueError("Invalid coverage")


def per_million(*, complaints: Optional[int], trips: Optional[int],
                complaint_scope: Coverage, trip_scope: Coverage) -> Optional[float]:
    """Return None for unavailable data. Reject incompatible or invalid totals."""
    if complaint_scope != trip_scope:
        raise ValueError("Period, system and geography must match")
    for value in (complaints, trips):
        if value is not None and (type(value) is not int or value < 0):
            raise ValueError("Expected a nonnegative whole count or None")
    if complaints is None or trips is None or trips == 0:
        return None
    return complaints * 1_000_000 / trips
