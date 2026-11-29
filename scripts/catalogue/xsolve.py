"""xSolve: how hard a perfume is to guess, from 0 (easy) to 1 (hard). Pure: a frame of source rows
in, one score per row out, so the import's unit and mutation tests can cover it without a database.

The score weighs four parts, each from 0 to 1, computed for perfumes with enough ratings:
obscurity (few ratings across the catalogue), rarity within the perfume's gender, how many notes
it has, and how rare its notes are. Note statistics count every row of the source."""

from typing import Any

import numpy as np
import pandas as pd

from .text import clean_note, extract_list, normalize_text

# Scored perfumes only (owner rule: "Obliczaj xSolve tylko dla eligible (Rating >= 400)").
ELIGIBLE_MIN_RATINGS = 400
OBSCURITY_WEIGHT = 0.40
GENDER_WEIGHT = 0.30
NOTE_COUNT_WEIGHT = 0.15
NOTE_RARITY_WEIGHT = 0.15
# A perfume whose gender has no scored perfumes is neither rare nor common within it.
UNKNOWN_GENDER_RARITY = 0.5
GENDERS = ("male", "female", "unisex")
PYRAMID = ("Top Notes", "Middle Notes", "Base Notes")


def _note_lists(perfumes: pd.DataFrame) -> "pd.Series[Any]":
    """Notes of the whole pyramid; the main accords when a perfume lists no pyramid."""
    pyramid = perfumes.apply(
        lambda row: [note for column in PYRAMID for note in extract_list(row.get(column))], axis=1
    )
    accords = (
        perfumes["Main Accords"]
        .fillna("")
        .astype(str)
        .apply(lambda text: [clean_note(s) for s in text.split(",") if clean_note(s)])
    )
    return pyramid.where(pyramid.apply(len) > 0, accords)


def _gender_rarity(gender_ratings: dict[str, Any], gender: str, rating: int) -> float:
    """Share of scored perfumes of the same gender with at least this many ratings."""
    ratings = gender_ratings.get(gender)
    if ratings is None or len(ratings) == 0:
        return UNKNOWN_GENDER_RARITY
    return float(1.0 - np.searchsorted(ratings, rating) / len(ratings))


def _average_note_rarity(notes: "pd.Series[Any]") -> "pd.Series[float]":
    """Mean of (1 - share of the note among all note occurrences) per perfume; 0 without notes."""
    all_notes = [note for row in notes for note in row]
    shares = pd.Series(all_notes, dtype=object).value_counts() / len(all_notes)
    return notes.apply(lambda row: float(np.mean([1.0 - shares[n] for n in row])) if row else 0.0)


def xsolve_scores(perfumes: pd.DataFrame) -> "pd.Series[float]":
    """Score per row (same index); NaN for perfumes below ELIGIBLE_MIN_RATINGS.

    Needs the columns Rating Count, Gender, Main Accords and the three pyramid columns. Raises
    when no perfume reaches the threshold, because the obscurity scale has no reference then.
    """
    ratings = perfumes["Rating Count"]
    eligible = ratings >= ELIGIBLE_MIN_RATINGS
    scored = ratings[eligible]
    genders = perfumes["Gender"].apply(normalize_text)
    notes = _note_lists(perfumes)

    p99 = np.percentile(scored, 99)  # at least ELIGIBLE_MIN_RATINGS, so never 0
    obscurity = 1.0 - np.log1p(np.minimum(scored, p99)) / np.log1p(p99)

    gender_ratings = {g: np.sort(ratings[eligible & (genders == g)].to_numpy()) for g in GENDERS}
    gender_rarity = pd.Series(
        [
            _gender_rarity(gender_ratings, g, r)
            for g, r in zip(genders[eligible], scored, strict=True)
        ],
        index=scored.index,
        dtype=float,
    )

    note_count = notes.apply(len)
    note_count_factor = np.log1p(note_count[eligible]) / np.log1p(max(note_count.max(), 1))

    average_rarity = _average_note_rarity(notes)
    p95 = np.percentile(average_rarity, 95)
    note_rarity = (average_rarity[eligible] / p95).clip(upper=1) if p95 > 0 else 0.0

    # Each part is between 0 and 1 and the weights add up to 1, so the score is too.
    score = (
        obscurity * OBSCURITY_WEIGHT
        + gender_rarity * GENDER_WEIGHT
        + note_count_factor * NOTE_COUNT_WEIGHT
        + note_rarity * NOTE_RARITY_WEIGHT
    )
    return pd.Series(score, dtype=float).reindex(perfumes.index)
