import { describe, expect, it } from "vitest";

import { groupBy, sortedCopy } from "../collections";

describe("sortedCopy", () => {
  it("returns a sorted copy and leaves the input in place", () => {
    const input = [3, 1, 2];
    expect(sortedCopy(input, (a, b) => a - b)).toEqual([1, 2, 3]);
    expect(input).toEqual([3, 1, 2]);
  });

  it("uses code unit order without a compare function, as Array#toSorted does", () => {
    expect(sortedCopy(["b", "B", "a"])).toEqual(["B", "a", "b"]);
  });
});

describe("groupBy", () => {
  it("keeps groups in first-seen order and items in input order", () => {
    const groups = groupBy(["bx", "a1", "by", "a2"], (item) => item[0]);
    expect([...groups.entries()]).toEqual([
      ["b", ["bx", "by"]],
      ["a", ["a1", "a2"]],
    ]);
  });
});
