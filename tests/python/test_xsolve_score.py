import math
from typing import Any

import pandas as pd
import pytest

from scripts.catalogue.xsolve import xsolve_scores

COLUMNS = [
    "Name",
    "Rating Count",
    "Gender",
    "Top Notes",
    "Middle Notes",
    "Base Notes",
    "Main Accords",
]


def catalogue(rows: list[tuple[Any, ...]]) -> pd.DataFrame:
    return pd.DataFrame(rows, columns=COLUMNS).set_index("Name", drop=False)


def obscurity(rating: int, p99: float) -> float:
    return 1.0 - math.log1p(min(rating, p99)) / math.log1p(p99)


# Genders, perfumes with only main accords (P6) or a one-note pyramid beside them (P11), one
# without a gender (P8), note qualifiers and spellings, the rarest notes (P12, its note rarity
# capped at 1) and perfumes on both sides of the 400-rating threshold (P6 at 400, P9 at 399).
SOURCE = catalogue(
    [
        ("P1", 1000, "Unisex", "Bergamot, Lemon", "Rose", "Musk", ""),
        ("P2", 50, "Male", "Orange", "Cedar", "Amber, Musk", ""),
        ("P3", 500, "Female", "Rose Absolute", "Jasmine", "Musk", ""),
        ("P4", 10, "Unisex", "Lemon", "Rose", "Musk", ""),
        ("P5", 2400, "Male", "Lavender", "Geranium, Sage", "Tonka Bean, Vetiver, Musk", ""),
        ("P6", 400, "Male", None, None, None, "Warm Spicy, Woody, Rose"),
        ("P7", 7000, "Female", "Pear", "Iris (Orris)", "Patchouli, Musk", ""),
        ("P8", 650, None, "Saffron", "Oud", "Ambergris, Musk", ""),
        ("P9", 399, "Female", "Waterlily", "Rose", "Musk", ""),
        ("P10", 900, "Unisex", "Pink Pepper", "Rose", "Leather, Musk", ""),
        ("P11", 1200, "Female", "Rose", None, None, "Musky, Powdery"),
        ("P12", 800, "Unisex", "Yuzu", "Hinoki", "Oakmoss", ""),
    ]
)

# Computed by the import's earlier implementation (a method on the whole pipeline frame) before
# it moved into this module; the move must not change a single score.
EXPECTED = {
    "P1": 0.4487845380678648,
    "P3": 0.6596308118183346,
    "P5": 0.49395551560198525,
    "P6": 0.6796850147664084,
    "P7": 0.3693445782556798,
    "P8": 0.5248605917096411,
    "P10": 0.5545000005791197,
    "P11": 0.4614909211962623,
    "P12": 0.6529529094196148,
}


def test_scores_match_the_earlier_implementation() -> None:
    scores = xsolve_scores(SOURCE)

    assert scores.index.equals(SOURCE.index)
    for name, expected in EXPECTED.items():
        assert scores[name] == pytest.approx(expected, rel=1e-12), name


def test_perfumes_below_the_rating_threshold_get_no_score() -> None:
    scores = xsolve_scores(SOURCE)

    assert scores[["P2", "P4", "P9"]].isna().all()
    assert scores.notna().sum() == len(EXPECTED)


def test_fewer_ratings_make_a_perfume_harder() -> None:
    # Same gender and pyramid: only the rating count differs.
    scores = xsolve_scores(
        catalogue(
            [
                ("Popular", 9000, "Male", "Lemon", "Rose", "Musk", ""),
                ("Obscure", 450, "Male", "Lemon", "Rose", "Musk", ""),
            ]
        )
    )

    assert scores["Obscure"] > scores["Popular"]
    assert 0.0 <= scores["Popular"] < scores["Obscure"] <= 1.0


def test_main_accords_stand_in_for_a_missing_pyramid() -> None:
    with_accords = catalogue(
        [
            ("A", 1000, "Male", "Lemon", "Rose", "Musk", ""),
            ("B", 1000, "Male", None, None, None, "Citrus, Woody"),
        ]
    )
    without_accords = with_accords.assign(**{"Main Accords": ["", ""]})

    assert xsolve_scores(with_accords)["B"] > xsolve_scores(without_accords)["B"]


def test_a_catalogue_without_notes_scores_on_ratings_and_gender_only() -> None:
    # No note statistics exist, so note count and note rarity add nothing (the earlier
    # implementation scored every perfume 1.0 here).
    scores = xsolve_scores(
        catalogue(
            [
                ("A", 1000, "Male", None, None, None, None),
                ("B", 500, "Male", None, None, None, None),
            ]
        )
    )

    p99 = 1000 - 0.01 * 500  # 99th percentile of the scored rating counts
    assert scores["A"] == pytest.approx(obscurity(1000, p99) * 0.4 + 0.5 * 0.3)
    assert scores["B"] == pytest.approx(obscurity(500, p99) * 0.4 + 1.0 * 0.3)


def test_a_perfume_alone_in_its_gender_is_rare_within_it() -> None:
    # One note each: full note count factor; each note is half of all notes, so the note rarity
    # is at its 95th percentile and counts fully.
    scores = xsolve_scores(
        catalogue(
            [
                ("A", 1000, "Male", "Lemon", None, None, None),
                ("B", 500, "Female", "Rose", None, None, None),
            ]
        )
    )

    p99 = 1000 - 0.01 * 500
    assert scores["A"] == pytest.approx(obscurity(1000, p99) * 0.4 + 0.3 + 0.15 + 0.15)
    assert scores["B"] == pytest.approx(obscurity(500, p99) * 0.4 + 0.3 + 0.15 + 0.15)


def test_a_perfume_without_notes_does_not_change_the_note_scale_of_others() -> None:
    scores = xsolve_scores(
        catalogue(
            [
                ("A", 1000, "Male", "Lemon", "Rose", "Musk", None),
                ("B", 500, "Male", None, None, None, None),
            ]
        )
    )

    # A: popular (obscurity 0), half of its gender at or above it, all notes counted, note
    # rarity above the 95th percentile, capped at 1. B: no note parts.
    p99 = 1000 - 0.01 * 500
    assert scores["A"] == pytest.approx(0.0 + 0.5 * 0.3 + 0.15 + 0.15)
    assert scores["B"] == pytest.approx(obscurity(500, p99) * 0.4 + 1.0 * 0.3)
