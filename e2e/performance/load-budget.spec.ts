import { test, expect } from "@playwright/test";

const LOAD_BUDGET_MS = 3000;

/**
 * Load time of the home page in the nightly run. The heap check of repeated loads is a blocking
 * smoke test (`e2e/smoke/memory.smoke.spec.ts`); a timing budget stays here, because runner
 * load makes it too noisy to gate a pull request.
 */
test.describe("Performance", () => {
  test("home page shows its heading within the load budget", async ({
    page,
  }) => {
    test.skip(
      !process.env.CI,
      "The budget applies to the production build in CI.",
    );

    const start = Date.now();
    await page.goto("/");
    await expect(page.locator("h1")).toBeVisible();
    const loadTime = Date.now() - start;

    console.log(`[performance] h1 visible after ${loadTime}ms`);
    expect(loadTime).toBeLessThan(LOAD_BUDGET_MS);
  });
});
