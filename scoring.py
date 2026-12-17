"""Sample-accurate event scoring for a single scoring segment."""

from fractions import Fraction
from statistics import median
from typing import Sequence


def match_events(
    reference: Sequence[int],
    predicted: Sequence[int],
    sr: int,
    tolerance_ms: float = 30,
) -> list[tuple[int, int]]:
    """Return chronological pairs maximizing matches, then minimizing total error."""
    if sr <= 0:
        raise ValueError("Sample rate must be positive")
    tolerance = Fraction(str(tolerance_ms)) * sr / 1000
    if tolerance < 0:
        raise ValueError("Tolerance must be nonnegative")
    tolerance_samples = int(tolerance)

    targets = sorted(reference)
    candidates = sorted(set(predicted))
    if not targets or not candidates:
        return []

    # Uncrossing pairs on a timeline cannot increase their absolute error or
    # move either pair outside the tolerance. Optimize over ordered prefixes.
    width = len(candidates) + 1
    previous = [(0, 0)] * width
    directions = [bytearray(width) for _ in range(len(targets) + 1)]
    skip_target, skip_candidate, pair = 0, 1, 2

    for row, target in enumerate(targets, 1):
        current = [(0, 0)] * width
        for column, candidate in enumerate(candidates, 1):
            best = previous[column]
            direction = skip_target
            if current[column - 1] > best:
                best = current[column - 1]
                direction = skip_candidate

            error = abs(candidate - target)
            if error <= tolerance_samples:
                count, negative_error = previous[column - 1]
                paired = (count + 1, negative_error - error)
                if paired > best:
                    best = paired
                    direction = pair

            current[column] = best
            directions[row][column] = direction
        previous = current

    matches = []
    row, column = len(targets), len(candidates)
    while row and column:
        direction = directions[row][column]
        if direction == pair:
            matches.append((targets[row - 1], candidates[column - 1]))
            row -= 1
            column -= 1
        elif direction == skip_candidate:
            column -= 1
        else:
            row -= 1
    matches.reverse()
    return matches


def score_events(
    reference: Sequence[int],
    predicted: Sequence[int],
    sr: int,
    duration_samples: int | None = None,
    *,
    tolerance_ms: float = 30,
) -> dict:
    """Score one segment using source samples. Undefined metrics are None.

    P90 uses linear interpolation. The 15 ms hit rate uses all targets as
    its denominator. Signed error is prediction minus reference.
    """
    if duration_samples is not None and duration_samples < 0:
        raise ValueError("Segment duration must be nonnegative")

    matches = match_events(reference, predicted, sr, tolerance_ms)
    hits = len(matches)
    false_positives = len(predicted) - hits
    false_negatives = len(reference) - hits
    signed = [prediction - target for target, prediction in matches]
    absolute = sorted(abs(error) for error in signed)
    within_15ms = sum(error * 1000 <= 15 * sr for error in absolute)
    minutes = duration_samples / sr / 60 if duration_samples else None

    p90 = None
    if absolute:
        lower, remainder = divmod(9 * (len(absolute) - 1), 10)
        upper = min(lower + 1, len(absolute) - 1)
        p90 = (absolute[lower] + (absolute[upper] - absolute[lower]) * remainder / 10)
        p90 *= 1000 / sr

    return {
        "matches": matches,
        "hits": hits,
        "false_positives": false_positives,
        "false_negatives": false_negatives,
        "precision": hits / len(predicted) if predicted else None,
        "recall": hits / len(reference) if reference else None,
        "hits_within_15ms": within_15ms,
        "hit_rate_15ms": within_15ms / len(reference) if reference else None,
        "median_absolute_error_ms": median(absolute) * 1000 / sr if absolute else None,
        "p90_absolute_error_ms": p90,
        "median_signed_error_ms": median(signed) * 1000 / sr if signed else None,
        "false_positives_per_minute": false_positives / minutes if minutes else None,
        "false_negatives_per_minute": false_negatives / minutes if minutes else None,
    }
