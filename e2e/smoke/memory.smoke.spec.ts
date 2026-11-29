import { test, expect, type Page } from "@playwright/test";

const RELOAD_COUNT = 5;
// A real leak grows the heap with every reload; cache and JIT warm-up stay well below this.
// 25 CI runs up to 2026-11-29 measured 0.69 to 1.46 (initial heap 4.3 to 7.4 MB).
const MAX_HEAP_GROWTH_FACTOR = 2;

/**
 * Reads the used JS heap size after a forced garbage collection, so the figure counts retained
 * memory only. It asks the DevTools protocol (Chromium, which the smoke project uses), because
 * `performance.memory` rounds to coarse buckets without a browser flag and read 10 MB before
 * and after five reloads.
 */
async function readUsedHeapBytes(page: Page): Promise<number> {
  const session = await page.context().newCDPSession(page);
  await session.send("HeapProfiler.collectGarbage");
  const { usedSize } = await session.send("Runtime.getHeapUsage");
  await session.detach();
  return usedSize;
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
    expect(finalHeap).toBeLessThan(initialHeap * MAX_HEAP_GROWTH_FACTOR);
  });
});
