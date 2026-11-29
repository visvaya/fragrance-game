import { test, expect, type Page } from "@playwright/test";

const RELOAD_COUNT = 5;
// A real leak grows the heap with every reload; cache and JIT warm-up stay well below this.
const MAX_HEAP_GROWTH_FACTOR = 3;

/**
 * Reads the used JS heap size after a forced garbage collection, so the figure counts retained
 * memory only; `performance.memory` exists only in Chromium, which the smoke project uses.
 */
async function readUsedHeapBytes(page: Page): Promise<number | undefined> {
  const session = await page.context().newCDPSession(page);
  await session.send("HeapProfiler.collectGarbage");
  await session.detach();
  return page.evaluate(
    () =>
      (globalThis.performance as { memory?: { usedJSHeapSize: number } }).memory
        ?.usedJSHeapSize,
  );
}

test.describe("Memory @smoke", () => {
  test("repeated game loads keep the heap within budget", async ({ page }) => {
    await page.goto("/en");
    await expect(page.locator("main")).toBeVisible();
    const initialHeap = await readUsedHeapBytes(page);
    expect(initialHeap).toBeGreaterThan(0);

    for (let i = 0; i < RELOAD_COUNT; i++) {
      await page.reload();
      await expect(page.locator("main")).toBeVisible();
    }

    const finalHeap = await readUsedHeapBytes(page);
    console.log(`[memory] heap bytes: ${initialHeap} -> ${finalHeap}`);
    expect(finalHeap).toBeLessThan(
      Number(initialHeap) * MAX_HEAP_GROWTH_FACTOR,
    );
  });
});
