import { describe, expect, it } from "vitest";

import {
  type FragranceRow,
  rankSuggestions,
  relevanceScore,
  remaskSuggestions,
  searchKey,
  selectSuggestions,
  showsBrand,
  toSuggestions,
} from "@/lib/game/suggestions";
import type { PerfumeSuggestion } from "@/lib/types/game";
import { maskYear } from "@/lib/utils/brand-masking";

const row = (overrides: Partial<FragranceRow> = {}): FragranceRow => ({
  brand_name: "Dior",
  concentration: "EDT",
  id: "p1",
  name: "Sauvage",
  year: 2015,
  ...overrides,
});

const rows = (count: number, make: (index: number) => Partial<FragranceRow>) =>
  Array.from({ length: count }, (_, index) =>
    row({ id: `p${index}`, ...make(index) }),
  );

/** The search result for a list as the server ranked it, with the limit of an ordinary attempt. */
const shownOf = (
  list: PerfumeSuggestion[],
  query: string,
  isLastAttempt = false,
) => selectSuggestions(list, searchKey(query), { isLastAttempt, limit: 30 });

// Pairs as normalize_search_text returns them on the database (2026-12-01).
describe("searchKey", () => {
  it.each([
    ["N°5", "n5"],
    ["№5", "n5"],
    ["no5", "n5"],
    ["No 5", "no 5"],
    ["Nº 1", "n 1"],
    ["So…?", "so"],
    ["H&M", "hm"],
    ["H＆M", "hm"],
    ["L'Occitane", "loccitane"],
    ["L’Occitane", "loccitane"],
    ["9.0", "90"],
    ["A–B", "ab"],
    ["½", "12"],
    ["Œuvre", "oeuvre"],
    ["Straße", "strasse"],
    ["Łódź", "lodz"],
    ["Ørn Æ Đ ð ı", "orn ae d d i"],
    ["„x”", "x"],
    ["x\u2010y", "xy"],
    ["¿x?", "x"],
    ["ベビ", "ベビ"],
    ["?!.&", ""],
  ])("reads %s as the database does: %s", (text, key) => {
    expect(searchKey(text)).toBe(key);
  });

  it("joins the words around a dropped character with one space", () => {
    expect(searchKey(" Dolce & Gabbana ")).toBe("dolce gabbana");
  });
});

describe("punctuation in names", () => {
  const ids = (query: string, list: FragranceRow[]) => {
    const key = searchKey(query);
    return shownOf(
      rankSuggestions(toSuggestions(list, 5), key),
      query,
    ).suggestions.map((item) => item.perfume_id);
  };
  const number5 = row({ brand_name: "Chanel", id: "n5", name: "N°5" });
  const extra = row({ brand_name: "Other", id: "extra", name: "N5 Extra" });

  it.each(["n5", "no5", "N°5", "№5"])(
    "puts the exact name first for %s",
    (query) => {
      expect(ids(query, [extra, number5])).toEqual(["n5", "extra"]);
    },
  );

  it("keeps a brand next to a name that only contains its letters", () => {
    const list = [
      row({ brand_name: "Comme des Garçons", id: "exact", name: "H&M" }),
      row({ brand_name: "H&M", id: "brand", name: "Berries" }),
      row({ brand_name: "H&M", id: "cashmere", name: "Cashmere" }),
    ];
    expect(ids("hm", list)).toEqual(["exact", "brand", "cashmere"]);
  });

  it("matches nothing by punctuation alone", () => {
    const [suggestion] = toSuggestions([row()], 5);
    expect(suggestion && relevanceScore(suggestion, searchKey("&"))).toBe(0);
  });

  it("keeps the year hidden of names that differ by punctuation only", () => {
    const list = [
      row({ brand_name: "Commodity", id: "book", name: "Book", year: 2021 }),
      row({ brand_name: "Commodity", id: "plus", name: "Book+", year: 2021 }),
    ];
    expect(
      toSuggestions(list, 0).every(
        (item) => !item.display_name.includes("2021"),
      ),
    ).toBe(true);
  });

  it("shows names and brands as written", () => {
    const [suggestion] = toSuggestions([number5], 6);
    expect(suggestion?.display_name).toContain("Chanel - N°5");
    expect(suggestion?.name).toBe("N°5");
  });
});

describe("relevanceScore", () => {
  const [suggestion] = toSuggestions([row({ brand_name: "Tom Ford" })], 5);
  if (!suggestion) throw new Error("expected one suggestion");

  it("ranks exact, prefix, whole word, brand substring and name substring", () => {
    expect(relevanceScore(suggestion, "tom ford")).toBe(4);
    expect(relevanceScore(suggestion, "sauvage")).toBe(4);
    expect(relevanceScore(suggestion, "tom")).toBe(3);
    expect(relevanceScore(suggestion, "ford")).toBe(3);
    expect(relevanceScore(suggestion, "om fo")).toBe(2);
    expect(relevanceScore(suggestion, "auva")).toBe(1);
    expect(relevanceScore(suggestion, "laurent")).toBe(0);
  });
});

describe("relevanceScore of a query that joins brand and name", () => {
  const score = (brand_name: string, name: string, query: string) => {
    const [suggestion] = toSuggestions([row({ brand_name, name })], 5);
    if (!suggestion) throw new Error("expected one suggestion");
    return relevanceScore(suggestion, query);
  };

  it.each([
    ["Oud Wood", "tom ford oud wood", 4],
    ["Oud Wood", "oud wood tom ford", 4],
    ["Oud Wood", "tom ford oud", 3],
    ["Tobacco Oud", "tom ford oud", 2],
    ["Tobacco Oud", "tom tob", 2],
    ["Noir", "tom ford oud", 0],
  ])("scores Tom Ford %s for %s as %i", (name, query, expected) => {
    expect(score("Tom Ford", name, query)).toBe(expected);
  });

  it("leaves the score of a single word alone", () => {
    expect(score("Dior", "Miss Sauvage", "sauv")).toBe(1);
  });
});

describe("showsBrand", () => {
  it("hides the brand only when the name is it or starts with it as a word", () => {
    const shown = toSuggestions(
      [
        row({ id: "a", name: "Dior Homme" }),
        row({ id: "b", name: "Dior" }),
        row({ id: "c", name: "Diorissimo" }),
        row({ brand_name: "Azzaro", id: "d", name: "Couture Azzaro" }),
      ],
      5,
    ).map((item) => showsBrand(item));
    expect(shown).toEqual([false, false, true, true]);
  });
});

describe("toSuggestions", () => {
  it("masks the year by attempt and builds the display name", () => {
    const [suggestion] = toSuggestions([row()], 2);
    expect(suggestion).toEqual({
      brand_masked: "Dior",
      brand_norm: "dior",
      concentration: "EDT",
      display_name: `Dior - Sauvage EDT (${maskYear(2015, 2)})`,
      name: "Sauvage",
      name_norm: "sauvage",
      perfume_id: "p1",
      raw_year: 2015,
      year: maskYear(2015, 2),
    });
  });

  it("shows the plain year of variants that differ only by year", () => {
    const suggestions = toSuggestions(
      [row({ id: "a", year: 2015 }), row({ id: "b", year: 2018 })],
      1,
    );
    expect(suggestions.map((item) => item.year)).toEqual(["2015", "2018"]);
  });

  it("treats a concentration written into the name as the same variant", () => {
    const suggestions = toSuggestions(
      [
        row({
          concentration: "Parfum",
          id: "a",
          name: "Dior Homme",
          year: 2014,
        }),
        row({
          concentration: null,
          id: "b",
          name: "Dior Homme Parfum",
          year: 2024,
        }),
      ],
      1,
    );
    expect(suggestions.map((item) => item.year)).toEqual(["2014", "2024"]);
  });

  it("leaves the brand out of the display name when the name starts with it", () => {
    const [suggestion] = toSuggestions(
      [row({ name: "Dior Homme Sport", year: null })],
      5,
    );
    expect(suggestion?.display_name).toBe("Dior Homme Sport EDT");
  });

  it("leaves out a missing concentration and year", () => {
    const [suggestion] = toSuggestions(
      [row({ concentration: null, year: null })],
      5,
    );
    expect(suggestion?.display_name).toBe("Dior - Sauvage");
    expect(suggestion?.year).toBeNull();
  });
});

describe("remaskSuggestions", () => {
  it("re-masks cached suggestions for the current attempt", () => {
    const cached = toSuggestions([row()], 1);
    const [remasked] = remaskSuggestions(cached, 5);
    expect(remasked?.year).toBe("2015");
    expect(remasked?.display_name).toBe("Dior - Sauvage EDT (2015)");
  });

  it("matches toSuggestions for the same attempt", () => {
    const input = [
      row({ id: "a" }),
      row({ id: "b", year: 2018 }),
      row({ id: "c", name: "Fahrenheit" }),
    ];
    expect(remaskSuggestions(toSuggestions(input, 1), 3)).toEqual(
      toSuggestions(input, 3),
    );
  });
});

describe("rankSuggestions and selectSuggestions", () => {
  it("puts the best match first and keeps the order of equal scores", () => {
    const suggestions = toSuggestions(
      [
        row({ brand_name: "Oxford Lab", id: "a", name: "Blue" }),
        row({ brand_name: "Tom Ford", id: "b", name: "Oud" }),
        row({ brand_name: "Ford Co", id: "c", name: "Red" }),
      ],
      5,
    );
    expect(
      rankSuggestions(suggestions, "ford").map((item) => item.perfume_id),
    ).toEqual(["b", "c", "a"]);
  });

  it("keeps variants of one name together, ordered by year", () => {
    const suggestions = toSuggestions(
      [
        row({
          concentration: null,
          id: "a",
          name: "Dior Homme Parfum",
          year: 2024,
        }),
        row({ id: "b", name: "Dior Homme Sport", year: 2008 }),
        row({
          concentration: "Parfum",
          id: "c",
          name: "Dior Homme",
          year: 2014,
        }),
        row({
          concentration: null,
          id: "d",
          name: "Dior Homme Parfum",
          year: null,
        }),
      ],
      5,
    );
    expect(
      rankSuggestions(suggestions, "dior homme").map((item) => item.perfume_id),
    ).toEqual(["c", "a", "d", "b"]);
  });

  it("drops irrelevant suggestions, or keeps all when none is relevant", () => {
    const suggestions = toSuggestions(
      [row({ id: "a" }), row({ brand_name: "Chanel", id: "b", name: "Bleu" })],
      5,
    );
    const ranked = rankSuggestions(suggestions, "sauvage");
    expect(
      shownOf(ranked, "sauvage").suggestions.map((item) => item.perfume_id),
    ).toEqual(["a"]);
    expect(shownOf(ranked, "zzz").suggestions).toHaveLength(2);
  });

  it("cuts at 10 but never inside a group of same-name variants", () => {
    const list = toSuggestions(
      [
        ...rows(9, (index) => ({ name: `Sauvage ${index}` })),
        ...rows(3, (index) => ({
          id: `v${index}`,
          name: "Sauvage X",
          year: 2000 + index,
        })),
        row({ id: "last", name: "Sauvage Z" }),
      ],
      5,
    );
    const { hiddenCount, mayHaveMore, suggestions } = shownOf(list, "sauvage");
    expect({ hiddenCount, mayHaveMore }).toEqual({
      hiddenCount: 1,
      mayHaveMore: false,
    });
    expect(suggestions.map((item) => item.perfume_id)).toEqual([
      ...Array.from({ length: 9 }, (_, index) => `p${index}`),
      "v0",
      "v1",
      "v2",
    ]);
  });

  it("shows up to 30 exact name matches when there are at least 10", () => {
    const list = toSuggestions(
      [
        ...rows(35, (index) => ({ brand_name: `Brand ${index}`, name: "Oud" })),
        row({ id: "other", name: "Oud Wood" }),
      ],
      5,
    );
    const { hiddenCount, mayHaveMore, suggestions } = shownOf(list, "Oud");
    expect(suggestions).toHaveLength(30);
    expect(suggestions.every((item) => item.name === "Oud")).toBe(true);
    expect({ hiddenCount, mayHaveMore }).toEqual({
      hiddenCount: 6,
      mayHaveMore: true,
    });
  });

  it.each(["eau du soir", "sisley eau du soir", "eau du soir sisley"])(
    "shows every version of a name for %s",
    (query) => {
      const list = toSuggestions(
        rows(23, (index) => ({
          brand_name: "Sisley",
          concentration: `Edition ${index}`,
          name: "Eau du Soir",
        })),
        5,
      );
      expect(shownOf(list, query).suggestions).toHaveLength(23);
    },
  );

  it("cuts the list of a brand, which is not an exact name", () => {
    const list = toSuggestions(
      rows(23, (index) => ({ brand_name: "Sisley", name: `Soir ${index}` })),
      5,
    );
    expect(shownOf(list, "sisley").suggestions).toHaveLength(10);
  });

  it("counts no hidden match for rows that do not match", () => {
    const list = toSuggestions(
      [
        ...rows(12, (index) => ({ name: `Sauvage ${index}` })),
        ...rows(18, (index) => ({
          brand_name: "Chanel",
          id: `c${index}`,
          name: `Bleu ${index}`,
        })),
      ],
      5,
    );
    const { hiddenCount, mayHaveMore } = shownOf(list, "sauvage");
    expect({ hiddenCount, mayHaveMore }).toEqual({
      hiddenCount: 2,
      mayHaveMore: false,
    });
  });

  it.each([
    ["si", true],
    ["sis", false],
    ["n°5", true],
    ["no5", true],
    ["h&m", true],
  ])("says whether %s may have more matches: %s", (query, mayHaveMore) => {
    const list = toSuggestions([row({ name: query })], 5);
    expect(shownOf(list, query).mayHaveMore).toBe(mayHaveMore);
  });

  it("shows everything on the last attempt", () => {
    const list = toSuggestions(
      rows(40, (index) => ({ name: `Sauvage ${index}` })),
      6,
    );
    const { hiddenCount, suggestions } = shownOf(list, "sauvage", true);
    expect(suggestions).toHaveLength(40);
    expect(hiddenCount).toBe(0);
  });
});
