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


# Genders, a perfume with only main accords (P6), one without a gender (P8), note qualifiers and
# spellings, and perfumes on both sides of the 400-rating threshold (P6 at 400, P9 at 399).
SOURCE = catalogue(
    [
        ("P1", 1000, "Unisex", "Bergamot, Lemon", "Rose", "Musk", ""),
        ("P2", 50, "Male", "Orange", "Cedar", "Amber", ""),
        ("P3", 500, "Female", "Rose Absolute", "Jasmine", "Musk", ""),
        ("P4", 10, "Unisex", "Lemon", "Rose", "Musk", ""),
        ("P5", 2400, "Male", "Lavender", "Geranium, Sage", "Tonka Bean, Vetiver", ""),
        ("P6", 400, "Male", None, None, None, "Citrus, Woody"),
        ("P7", 7000, "Female", "Pear", "Iris (Orris)", "Patchouli, Musk", ""),
        ("P8", 650, None, "Saffron", "Oud", "Ambergris", ""),
        ("P9", 399, "Female", "Waterlily", "Rose", "Musk", ""),
        ("P10", 900, "Unisex", "Pink Pepper", "Rose", "Leather, Musk", ""),
    ]
)

# Computed by the import's earlier implementation (a method on the whole pipeline frame) before
# it moved into this module; the move must not change a single score.
EXPECTED = {
    "P1": 0.5098228373884928,
    "P3": 0.6702820942039521,
    "P5": 0.49674358280480485,
    "P6": 0.6699393055048466,
    "P7": 0.42905484207377087,
    "P8": 0.5220321039620277,
    "P10": 0.665735894975465,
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
    obscurity_b = 1.0 - math.log1p(500) / math.log1p(p99)
    assert scores["A"] == pytest.approx(0.0 * 0.4 + 0.5 * 0.3)
    assert scores["B"] == pytest.approx(obscurity_b * 0.4 + 1.0 * 0.3)
