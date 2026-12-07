import { describe, expect, it } from "vitest";

import { groupBy, sortedCopy } from "../collections";
import { withResolvers } from "../../__tests__/helpers/with-resolvers";

describe("sortedCopy", () => {
  it("returns a sorted copy and leaves the input in place", () => {
    const input = [3, 1, 2];
    expect(sortedCopy(input, (a, b) => a - b)).toEqual([1, 2, 3]);
    expect(input).toEqual([3, 1, 2]);
  });

  it("uses the default string order without a compare function", () => {
    expect(sortedCopy(["b", "a", "c"])).toEqual(["a", "b", "c"]);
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

describe("withResolvers", () => {
  it("settles the promise through the returned functions", async () => {
    const done = withResolvers<number>();
    done.resolve(7);
    await expect(done.promise).resolves.toBe(7);
    const failed = withResolvers<number>();
    failed.reject(new Error("no"));
    await expect(failed.promise).rejects.toThrow("no");
  });
});
