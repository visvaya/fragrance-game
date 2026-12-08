import { sortedCopy } from "@/lib/utils/collections";
import { describe, expect, it } from "vitest";

import enMessages from "@/messages/en.json";
import plMessages from "@/messages/pl.json";

/**
 * Flattens a nested object into a flat object with dot-notation keys
 * Example: { a: { b: "value" } } => { "a.b": "value" }
 */
function flattenObject(
  object: Record<string, unknown>,
  prefix = "",
): Record<string, unknown> {
  const accumulator: Record<string, unknown> = {};
  for (const key of Object.keys(object)) {
    const prefixedKey = prefix ? `${prefix}.${key}` : key;
    const value = object[key];

    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      Object.assign(
        accumulator,
        flattenObject(value as Record<string, unknown>, prefixedKey),
      );
    } else {
      accumulator[prefixedKey] = value;
    }
  }

  return accumulator;
}

describe("Translation Keys Parity", () => {
  it("should have identical key structure in all locales", () => {
    const enKeys = sortedCopy(Object.keys(flattenObject(enMessages)), (a, b) =>
      a.localeCompare(b),
    );
    const plKeys = sortedCopy(Object.keys(flattenObject(plMessages)), (a, b) =>
      a.localeCompare(b),
    );

    // Both locales should have exactly the same keys
    expect(enKeys).toEqual(plKeys);
  });

  it("should have no missing translations in Polish", () => {
    const enFlat = flattenObject(enMessages);
    const plFlat = flattenObject(plMessages);

    const missingKeys = Object.keys(enFlat).filter((key) => !plFlat[key]);

    if (missingKeys.length > 0) {
      console.error("Missing Polish translations for keys:", missingKeys);
    }

    expect(missingKeys).toHaveLength(0);
  });

  it("should have no extra translations in Polish", () => {
    const enFlat = flattenObject(enMessages);
    const plFlat = flattenObject(plMessages);

    const extraKeys = Object.keys(plFlat).filter((key) => !enFlat[key]);

    if (extraKeys.length > 0) {
      console.error("Extra Polish translations (not in English):", extraKeys);
    }

    expect(extraKeys).toHaveLength(0);
  });

  it("should have no empty string values in English", () => {
    const enFlat = flattenObject(enMessages);

    const emptyKeys = Object.keys(enFlat).filter(
      (key) => enFlat[key] === "" || enFlat[key] === null,
    );

    if (emptyKeys.length > 0) {
      console.error("Empty values in English translations:", emptyKeys);
    }

    expect(emptyKeys).toHaveLength(0);
  });

  it("should have no empty string values in Polish", () => {
    const plFlat = flattenObject(plMessages);

    const emptyKeys = Object.keys(plFlat).filter(
      (key) => plFlat[key] === "" || plFlat[key] === null,
    );

    if (emptyKeys.length > 0) {
      console.error("Empty values in Polish translations:", emptyKeys);
    }

    expect(emptyKeys).toHaveLength(0);
  });

  it("should have valid JSON structure", () => {
    // This test verifies that both files can be parsed as JSON
    expect(enMessages).toBeDefined();
    expect(plMessages).toBeDefined();
    expect(typeof enMessages).toBe("object");
    expect(typeof plMessages).toBe("object");
  });

  it("should have consistent value types for each key", () => {
    const enFlat = flattenObject(enMessages);
    const plFlat = flattenObject(plMessages);

    // For each key, verify that both locales have the same value type
    const inconsistentKeys: string[] = [];

    for (const key of Object.keys(enFlat)) {
      const enType = typeof enFlat[key];
      const plType = typeof plFlat[key];

      if (enType !== plType) {
        inconsistentKeys.push(`${key}: en=${enType}, pl=${plType}`);
      }
    }

    if (inconsistentKeys.length > 0) {
      console.error("Inconsistent value types:", inconsistentKeys);
    }

    expect(inconsistentKeys).toHaveLength(0);
  });

  it("should have reasonable translation coverage", () => {
    const enFlat = flattenObject(enMessages);
    const totalKeys = Object.keys(enFlat).length;

    // We expect at least 30 translation keys for a meaningful app
    expect(totalKeys).toBeGreaterThanOrEqual(30);
  });

  it("should not contain placeholder text in production", () => {
    const placeholder = /TODO|FIXME|\[[^\]]*\]|xxx/i;
    const leftovers = [enMessages, plMessages].flatMap((messages) =>
      Object.entries(flattenObject(messages)).filter(([, value]) =>
        placeholder.test(String(value)),
      ),
    );

    expect(leftovers).toEqual([]);
  });
});

// The search matches perfume names and brands, so each of its hints names both.
describe("Search hints", () => {
  it.each(["hidden", "hiddenAtLeast", "hiddenMore", "queryTooShort"] as const)(
    "%s says that the search covers names and brands",
    (key) => {
      // The last sentence is the one that tells the player how to search.
      const advice = (text: string) => /[^.;]+\.?$/.exec(text)?.[0];

      expect(advice(enMessages.Game.input[key])).toMatch(
        /brand.*name|name.*brand/,
      );
      expect(advice(plMessages.Game.input[key])).toMatch(
        /mark.*nazw|nazw.*mar(?:k|ek)/,
      );
    },
  );
});

describe("Translation File Structure", () => {
  it("should have top-level categories", () => {
    const topLevelKeys = Object.keys(enMessages);

    // Verify we have major sections
    expect(topLevelKeys.length).toBeGreaterThan(0);

    // Common expected sections (adjust based on your app)
    const expectedSections = ["Metadata", "Common", "Game", "Header", "Footer"];

    for (const section of expectedSections) {
      expect(topLevelKeys).toContain(section);
    }
  });

  it("should have consistent nesting depth", () => {
    const enFlat = flattenObject(enMessages);
    const plFlat = flattenObject(plMessages);

    // Check that both files have similar structure complexity
    const enDepths = Object.keys(enFlat).map((key) => key.split(".").length);
    const plDepths = Object.keys(plFlat).map((key) => key.split(".").length);

    const enMaxDepth = Math.max(...enDepths);
    const plMaxDepth = Math.max(...plDepths);

    // Both should have similar max nesting depth
    expect(Math.abs(enMaxDepth - plMaxDepth)).toBeLessThanOrEqual(1);
  });
});
