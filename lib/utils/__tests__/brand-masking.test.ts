import { describe, expect, it } from "vitest";

import { MASK_CHAR } from "@/lib/constants";

import { maskYear } from "../brand-masking";

const countDigits = (string_: string) =>
  // eslint-disable-next-line unicorn/prefer-spread -- Array.from required; spread operator on string violates @typescript-eslint/no-misused-spread
  Array.from(string_).filter((c) => c !== MASK_CHAR).length;

describe("maskYear", () => {
  describe("null handling", () => {
    it("returns null for null year", () => {
      expect(maskYear(null, 1)).toBeNull();
      expect(maskYear(null, 3)).toBeNull();
      expect(maskYear(null, 6)).toBeNull();
    });
  });

  describe("digit-by-digit reveal", () => {
    it(`shows "${MASK_CHAR.repeat(4)}" at attempt 1`, () => {
      expect(maskYear(1979, 1)).toBe(MASK_CHAR.repeat(4));
      expect(maskYear(2015, 1)).toBe(MASK_CHAR.repeat(4));
      expect(maskYear(1921, 1)).toBe(MASK_CHAR.repeat(4));
    });

    it("reveals first digit at attempt 2", () => {
      expect(maskYear(1979, 2)).toBe(`1${MASK_CHAR.repeat(3)}`);
      expect(maskYear(2015, 2)).toBe(`2${MASK_CHAR.repeat(3)}`);
      expect(maskYear(1921, 2)).toBe(`1${MASK_CHAR.repeat(3)}`);
    });

    it("reveals two digits at attempt 3", () => {
      expect(maskYear(1979, 3)).toBe(`19${MASK_CHAR.repeat(2)}`);
      expect(maskYear(2015, 3)).toBe(`20${MASK_CHAR.repeat(2)}`);
      expect(maskYear(1921, 3)).toBe(`19${MASK_CHAR.repeat(2)}`);
    });

    it("reveals three digits at attempt 4", () => {
      expect(maskYear(1979, 4)).toBe(`197${MASK_CHAR}`);
      expect(maskYear(2015, 4)).toBe(`201${MASK_CHAR}`);
      expect(maskYear(1921, 4)).toBe(`192${MASK_CHAR}`);
    });

    it("reveals full year at attempt 5", () => {
      expect(maskYear(1979, 5)).toBe("1979");
      expect(maskYear(2015, 5)).toBe("2015");
      expect(maskYear(1921, 5)).toBe("1921");
    });

    it("reveals full year at attempt 6 and beyond", () => {
      expect(maskYear(1979, 6)).toBe("1979");
      expect(maskYear(2015, 7)).toBe("2015");
      expect(maskYear(1921, 10)).toBe("1921");
    });
  });

  describe("edge cases", () => {
    it("handles 3-digit years (edge case, unlikely but possible)", () => {
      // Although perfumes are unlikely to have 3-digit years, test robustness
      expect(maskYear(999, 1)).toBe(MASK_CHAR.repeat(4));
      expect(maskYear(999, 2)).toBe(`9${MASK_CHAR.repeat(3)}`);
      expect(maskYear(999, 3)).toBe(`99${MASK_CHAR.repeat(2)}`);
      expect(maskYear(999, 4)).toBe(`999${MASK_CHAR}`);
      expect(maskYear(999, 5)).toBe("999");
    });

    it("handles 5-digit years (edge case, unlikely)", () => {
      expect(maskYear(12_345, 1)).toBe(MASK_CHAR.repeat(4));
      expect(maskYear(12_345, 2)).toBe(`1${MASK_CHAR.repeat(3)}`);
      expect(maskYear(12_345, 3)).toBe(`12${MASK_CHAR.repeat(2)}`);
      expect(maskYear(12_345, 4)).toBe(`123${MASK_CHAR}`);
      expect(maskYear(12_345, 5)).toBe("12345");
    });

    it("handles attempt 0 or negative (shows full mask)", () => {
      expect(maskYear(1979, 0)).toBe(MASK_CHAR.repeat(4));
      expect(maskYear(2015, -1)).toBe(MASK_CHAR.repeat(4));
    });
  });

  describe("realistic perfume year examples", () => {
    it("masks classic perfume years (1900s)", () => {
      const classicYears = [
        { name: "Chanel No. 5", year: 1921 },
        { name: "Shalimar", year: 1925 },
        { name: "Miss Dior", year: 1947 },
        { name: "Eau Sauvage", year: 1966 },
      ];

      for (const { year } of classicYears) {
        expect(maskYear(year, 1)).toBe(MASK_CHAR.repeat(4));
        expect(maskYear(year, 2)).toBe(`1${MASK_CHAR.repeat(3)}`);
        expect(maskYear(year, 3)).toBe(`19${MASK_CHAR.repeat(2)}`);
        expect(maskYear(year, 5)).toBe(year.toString());
      }
    });

    it("masks modern perfume years (2000s)", () => {
      const modernYears = [
        { name: "La Vie Est Belle", year: 2010 },
        { name: "Sauvage", year: 2015 },
        { name: "Contemporary Release", year: 2021 },
      ];

      for (const { year } of modernYears) {
        expect(maskYear(year, 1)).toBe(MASK_CHAR.repeat(4));
        expect(maskYear(year, 2)).toBe(`2${MASK_CHAR.repeat(3)}`);
        expect(maskYear(year, 3)).toBe(`20${MASK_CHAR.repeat(2)}`);
        expect(maskYear(year, 5)).toBe(year.toString());
      }
    });
  });

  describe("consistency between attempts", () => {
    it("never reveals fewer digits on later attempts", () => {
      const year = 1979;

      const mask1 = maskYear(year, 1);
      const mask2 = maskYear(year, 2);
      const mask3 = maskYear(year, 3);
      const mask4 = maskYear(year, 4);
      const mask5 = maskYear(year, 5);

      expect(countDigits(mask1!)).toBeLessThanOrEqual(countDigits(mask2!));
      expect(countDigits(mask2!)).toBeLessThanOrEqual(countDigits(mask3!));
      expect(countDigits(mask3!)).toBeLessThanOrEqual(countDigits(mask4!));
      expect(countDigits(mask4!)).toBeLessThanOrEqual(countDigits(mask5!));
    });

    it("preserves revealed digits from previous attempts", () => {
      const year = 1979;

      // Digit revealed at attempt 2 should still be there at attempt 3
      const mask2 = maskYear(year, 2); // "1⎵⎵⎵"
      const mask3 = maskYear(year, 3); // "19⎵⎵"

      expect(mask3?.startsWith("1")).toBe(true);
      expect(mask3?.[0]).toBe(mask2?.[0]); // First char preserved
    });
  });
});
