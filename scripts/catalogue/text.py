"""Pure text rules of the catalogue import: repair of broken source text and of names, years and
variant words the source kept only in the Parfumo address. No I/O, so the import's mutation tests
and the import-linter contract can cover it on its own."""

import re
import unicodedata
from typing import Any
from urllib.parse import unquote

# UTF-8 text decoded as CP1250 somewhere upstream: an i with circumflex arrives as U+0102 U+00AE
# (seen in the Concentration column of the source file in 2026-11). A lead character of such a
# pair followed by a Latin-1, Latin Extended or punctuation character marks a broken sequence.
_MOJIBAKE_LEADS = "".join(map(chr, (0x102, 0xC3, 0xC4, 0x139, 0xC5, 0xE2)))
_MOJIBAKE_TAILS = chr(0x80) + "-" + chr(0x2FF) + chr(0x2000) + "-" + chr(0x20FF)
MOJIBAKE = re.compile(f"[{_MOJIBAKE_LEADS}][{_MOJIBAKE_TAILS}]")
# Names the source spells differently from the product line.
E_ACUTE, E_MACRON, A_MACRON = chr(0xE9), chr(0x113), chr(0x101)
NAME_FIXES = {
    "SeeByChlo" + E_ACUTE: "See by Chlo" + E_ACUTE,
    # An e with a macron where the name has an e with an acute accent (2026-11 source file).
    "Est" + E_MACRON + "e": "Est" + E_ACUTE + "e",
    "Azur" + E_MACRON + "e": "Azur" + E_ACUTE + "e",
    "Olymp" + E_MACRON + "a": "Olymp" + E_ACUTE + "a",
    "M" + E_MACRON + "t" + A_MACRON + "l": "M" + E_ACUTE + "tal",
    "P" + E_MACRON + "trole": "P" + E_ACUTE + "trole",
    # A spreadsheet read the Lush name "25:43" as a time of day.
    "25:43:00": "25:43",
    # The Possets name "3:5:8" read as a time (owner review 2026-11-26).
    "03:05:08": "3:5:8",
}


def _repair_token(match: re.Match[str]) -> str:
    token = match.group(0)
    try:
        return token.encode("cp1250").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return token


def repair_text(value: Any) -> Any:
    """Undo CP1250 mojibake and known misspelt names; anything that is not a string passes."""
    if not isinstance(value, str):
        return value
    repaired = MOJIBAKE.sub(_repair_token, value)
    for wrong, right in NAME_FIXES.items():
        repaired = repaired.replace(wrong, right)
    return repaired


# The source drops some variant words from Name and Concentration but keeps them at the end of
# the Parfumo address (".../Azzaro_pour_Homme_Eau_de_Toilette_Intense" is named "Azzaro pour
# Homme", "Eau de Toilette"). Address word -> display spelling; older addresses drop accented
# letters ("Extrme"), newer ones fold them ("extreme"). Only words seen as a trailing variant in
# the 2026-11 source file; anything else at the end of an address is left for manual review.
VARIANT_WORDS = {
    "intense": "Intense",
    "intensa": "Intensa",
    "concentree": "Concentrée",
    "fraiche": "Fraîche",
    "frache": "Fraîche",
    "legere": "Légère",
    "lgre": "Légère",
    "absolue": "Absolue",
    "elixir": "Elixir",
    "tendre": "Tendre",
    "poudree": "Poudrée",
    "rouge": "Rouge",
    "extreme": "Extrême",
    "extrme": "Extrême",
}
PARFUMO_PERFUMES = "https://www.parfumo.com/Perfumes/"
MISSING_CONCENTRATION = "Unknown"


def _words(text: str) -> list[str]:
    return [word for word in re.split(r"[\W_]+", text) if word]


def _address_forms(word: str) -> set[str]:
    """How a name word can appear in an address: accents folded or accented letters dropped."""
    lower = word.lower()
    folded = "".join(c for c in unicodedata.normalize("NFD", lower) if not unicodedata.combining(c))
    dropped = "".join(c for c in lower if c.isascii())
    return {form for form in (folded, dropped) if form}


def _address_words(url: Any) -> list[str] | None:
    """Words of the perfume part of a Parfumo address (.../Perfumes/<brand>/<perfume>), or None."""
    if not isinstance(url, str) or not url.startswith(PARFUMO_PERFUMES):
        return None
    parts = url[len(PARFUMO_PERFUMES) :].strip("/").split("/")
    if len(parts) < 2:
        return None
    return _words(unquote(parts[-1]))


def _match_words(address: list[str], words: list[str], start: int) -> int | None:
    """Position after `words` matched in order from `start`, or None."""
    at = start
    for word in words:
        forms = _address_forms(word)
        if not forms:
            continue
        if at >= len(address) or address[at] not in forms:
            return None
        at += 1
    return at


# A spreadsheet turned some names into formula errors (Polish and English Excel spell them
# differently); the Parfumo address still holds the name. 27 rows in the 2026-11 source file.
SPREADSHEET_ERRORS = {"#NAZWA?", "#NAME?"}


def restore_broken_name(name: str, concentration: str, year: int, url: Any) -> tuple[str, int]:
    """Name rebuilt from the address when the source holds a spreadsheet error, and the year.

    The concentration is dropped from the address words, words in lower case get a capital, and a
    year equal to the number the name starts with (copied from the name, "1902") becomes unknown.
    Accents the address dropped stay lost.
    """
    words = _address_words(url) if name in SPREADSHEET_ERRORS else None
    if not words:
        return name, year
    if concentration and concentration != MISSING_CONCENTRATION:
        drop = [word.lower() for word in _words(concentration)]
        lower = [word.lower() for word in words]
        for start in range(len(words) - len(drop) + 1):
            if lower[start : start + len(drop)] == drop:
                words = words[:start] + words[start + len(drop) :]
                break
    if not words:
        return name, year
    rebuilt = " ".join(word if word != word.lower() else word.capitalize() for word in words)
    return rebuilt, 0 if words[0] == str(year) else year


def year_from_address(name: str, year: int, url: Any) -> int:
    """The year that follows the name in the address, when the source has none.

    Yearly limited editions ("Flowerbomb Limited Edition") carry their year only in the address;
    without it they share one key and deduplication keeps one of them. 562 rows in the 2026-11
    source file.
    """
    words = _address_words(url) if year <= 0 else None
    # A number after "No." or "#" is part of the name ("Green Tea No. 1900").
    if not words or re.search(r"(\bN[or]\.?|N" + chr(0xB0) + r"|#)\s*$", name):
        return year
    address = [word.lower() for word in words]
    after_name = _match_words(address, _words(name), 0)
    if after_name is None or after_name >= len(address):
        return year
    token = address[after_name]
    if len(token) == 4 and token.isdigit() and 1900 <= int(token) <= 2099:
        return int(token)
    return year


def restore_variant(name: str, concentration: str, year: int, url: Any) -> tuple[str, str]:
    """Name and concentration with the variant word(s) the source kept only in the address.

    The variant joins the concentration when it follows the concentration in the address
    ("Eau de Toilette Intense"), otherwise the name ("Body Intense").
    """
    words = _address_words(url)
    if words is None:
        return name, concentration
    address = [word.lower() for word in words]
    after_name = _match_words(address, _words(name), 0)
    if after_name is None:
        return name, concentration
    if year > 0 and after_name < len(address) and address[after_name] == str(year):
        after_name += 1
    after_concentration = None
    if concentration and concentration != MISSING_CONCENTRATION:
        after_concentration = _match_words(address, _words(concentration), after_name)
    joins_concentration = after_concentration is not None and after_concentration > after_name
    rest = address[after_concentration if joins_concentration else after_name :]
    while rest and rest[-1].isdigit():
        rest.pop()
    if not rest or any(word not in VARIANT_WORDS for word in rest):
        return name, concentration
    # "Ange ou Demon", "Eau de Toilette Tendre" at ".../Ange_ou_Demon_Tendre" lost nothing; when
    # only some of the words are already there, where the rest belongs is unclear.
    known = {form for word in _words(f"{name} {concentration}") for form in _address_forms(word)}
    if any(word in known for word in rest):
        return name, concentration
    variant = " ".join(VARIANT_WORDS[word] for word in rest)
    if joins_concentration:
        return name, f"{concentration} {variant}"
    return f"{name} {variant}", concentration


def normalize_text(text: Any) -> str:
    """Lowercase, strip, single internal spaces; anything that is not a string becomes empty."""
    if not isinstance(text, str):
        return ""
    return re.sub(r"\s+", " ", text.lower().strip())


# Marketing qualifiers the source appends to note names ("Bergamot Absolute", "Rose CO2").
_NOTE_QUALIFIERS = re.compile(
    r"\b(scenttrek|absolute|resinoid|material|concrete|nectar|orpur|oxide|otto|co2)\b",
    re.IGNORECASE,
)

# One spelling per note and perfumer: guess feedback compares them across perfumes (measured on
# the 2026-11 catalogue; spellings that differ only in case are already equal there).
ITEM_SPELLINGS = {
    "Waterlily": "Water lily",
    "Nathalie Lawson": "Nathalie Lorson",
    "Nelly Hachem Ruiz": "Nelly Hachem-Ruiz",
}


def clean_note(note_text: str) -> str:
    """A note name without trademark signs, marketing qualifiers and parenthesised remarks."""
    if not note_text:
        return ""
    t = re.sub(r"[™®]", "", str(note_text).strip())
    t = re.sub(r"\bLa Réunion\b", "", t, flags=re.IGNORECASE)
    t = _NOTE_QUALIFIERS.sub("", t)
    t = re.sub(r"\(.*?\)", "", t)
    t = re.sub(r"\s+", " ", t).strip()
    return re.sub(r"[,\-]$", "", t).strip()


def extract_list(text_blob: Any) -> list[str]:
    """Items of a comma-separated source cell, cleaned, in one spelling, without repeats."""
    if not isinstance(text_blob, str) or text_blob == "":
        return []
    items = (clean_note(s.strip()) for s in text_blob.split(",") if s.strip())
    return list(dict.fromkeys(ITEM_SPELLINGS.get(c, c) for c in items if c))
