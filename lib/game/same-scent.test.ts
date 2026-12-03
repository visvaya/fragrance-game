import { describe, expect, it } from "vitest";

import { isSameScent, type ScentRow } from "@/lib/game/same-scent";

const answer: ScentRow = {
  base_notes: ["Vanilla", "Musk"],
  brand_id: "brand-ysl",
  middle_notes: ["Rose"],
  name: "Opium pour Homme",
  release_year: 1995,
  top_notes: ["Bergamot"],
};

const twin = (overrides: Partial<ScentRow> = {}): ScentRow => ({
  ...answer,
  ...overrides,
});

describe("isSameScent", () => {
  it("accepts a row that differs from the answer in no compared field", () => {
    expect(isSameScent(twin(), answer)).toBe(true);
  });

  it("ignores the case and the outer spaces of the name", () => {
    expect(isSameScent(twin({ name: "  OPIUM pour homme " }), answer)).toBe(
      true,
    );
  });

  it("treats a missing note list as an empty one", () => {
    const bare = { ...answer, base_notes: null, middle_notes: [] };
    expect(
      isSameScent(twin({ base_notes: [], middle_notes: null }), bare),
    ).toBe(true);
  });

  it.each([
    ["another brand", { brand_id: "brand-other" }],
    ["another name", { name: "Opium" }],
    ["another year", { release_year: 1996 }],
    ["an unknown year", { release_year: null }],
    ["another top note", { top_notes: ["Lemon"] }],
    ["another middle note", { middle_notes: ["Jasmine"] }],
    ["another base note", { base_notes: ["Vanilla", "Amber"] }],
    ["an extra note", { top_notes: ["Bergamot", "Lemon"] }],
  ])("rejects %s", (_label, overrides) => {
    expect(isSameScent(twin(overrides), answer)).toBe(false);
  });

  it("accepts the same notes listed in another order", () => {
    expect(isSameScent(twin({ base_notes: ["Musk", "Vanilla"] }), answer)).toBe(
      true,
    );
  });

  it("rejects two perfumes of an unknown year", () => {
    expect(
      isSameScent(twin({ release_year: null }), {
        ...answer,
        release_year: null,
      }),
    ).toBe(false);
  });
});
