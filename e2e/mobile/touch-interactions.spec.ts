import { devices, type Page } from "@playwright/test";

import { fillAndSearch } from "../support/autocomplete";
import { expect, test } from "../support/fresh-player";
import { expectHydrated } from "../support/hydration";

// Touch and small-screen checks on two phone profiles. Each test plays as a new anonymous player
// (fresh-player), so today's game is open for it. The device settings go into each describe
// block: a `use()` at the top level of the file applies to every test in it, so two of them
// overwrite each other. The browser type stays the project's (Chromium); only the viewport,
// user agent, scale and touch support come from the device.

/** A device profile without its browser type, which a describe block cannot change. */
function phone(name: "iPhone 13" | "Pixel 5") {
  const { defaultBrowserType: _browser, ...profile } = devices[name];
  return { ...profile, hasTouch: true };
}

/** Opens the English game and returns its input once it reacts to input. */
async function openGame(page: Page) {
  await page.goto("/en");
  const input = page.getByTestId("game-input");
  await expectHydrated(input);
  return input;
}

test.describe("Touch on an Android phone (Pixel 5)", () => {
  test.use(phone("Pixel 5"));

  test("a tapped suggestion makes a guess", async ({ page }) => {
    const input = await openGame(page);
    // The attempt counter ("1 / 6") is rendered twice (two layouts), one of them hidden.
    const firstAttempt = page
      .getByText(/\b1\s*\/\s*6\b/)
      .filter({ visible: true });
    await expect(firstAttempt).toHaveCount(1);

    await input.tap();
    await fillAndSearch(page, input, "Chanel");
    const suggestion = page.locator('[role="option"]').first();
    await expect(suggestion).toBeVisible();
    await suggestion.tap();

    await expect(firstAttempt, "the tapped guess was not recorded").toHaveCount(
      0,
      { timeout: 15_000 },
    );
  });

  test("the focused input stays in view above the keyboard", async ({
    page,
  }) => {
    const input = await openGame(page);
    await input.tap();
    await expect(input).toBeFocused();
    await expect(input).toBeInViewport();
  });

  test("the page does not scroll sideways", async ({ page }) => {
    await openGame(page);
    const widths = await page.evaluate(() => ({
      body: document.body.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(widths.body).toBeLessThanOrEqual(widths.viewport);
  });

  test("header, main and footer fit the viewport width", async ({ page }) => {
    await openGame(page);
    const viewportWidth = await page.evaluate(() => window.innerWidth);
    for (const name of ["header", "main", "footer"]) {
      const box = await page.locator(name).first().boundingBox();
      expect(box, `${name} is not rendered`).not.toBeNull();
      expect(box?.width ?? Infinity).toBeLessThanOrEqual(viewportWidth);
    }
  });

  test("the menu opens on tap", async ({ page }) => {
    await openGame(page);
    await page.getByRole("button", { exact: true, name: "Menu" }).tap();
    // The menu dropdown is invisible until the button opens it.
    await expect(page.getByRole("button", { name: "Sign In" })).toBeVisible();
  });

  test("the viewport fits the device and allows zoom", async ({ page }) => {
    await page.goto("/en");
    const viewportMeta = page.locator('meta[name="viewport"]');
    await expect(viewportMeta).toHaveAttribute("content", /width=device-width/);
    // Blocking zoom fails WCAG 1.4.4 (resize text).
    await expect(viewportMeta).not.toHaveAttribute(
      "content",
      /user-scalable=(no|0)|maximum-scale=1(\.0)?(,|$)/,
    );
  });

  test("body text is at least 14px", async ({ page }) => {
    await openGame(page);
    const bodyFontSize = await page.evaluate(() =>
      Number.parseFloat(globalThis.getComputedStyle(document.body).fontSize),
    );
    expect(bodyFontSize).toBeGreaterThanOrEqual(14);
  });
});

test.describe("Touch on an iPhone (iPhone 13 profile)", () => {
  test.use(phone("iPhone 13"));

  test("the input takes focus on tap", async ({ page }) => {
    const input = await openGame(page);
    await input.tap();
    await expect(input).toBeFocused();
  });

  test("header and footer stay visible", async ({ page }) => {
    await openGame(page);
    await expect(page.locator("header").first()).toBeVisible();
    await expect(page.locator("footer").first()).toBeVisible();
  });

  test("the page reports touch support", async ({ page }) => {
    await page.goto("/en");
    expect(await page.evaluate(() => "ontouchstart" in globalThis)).toBe(true);
  });

  test("layout shift stays below 0.25 while the page settles", async ({
    page,
  }) => {
    await openGame(page);
    const cls = await page.evaluate(
      async () =>
        await new Promise<number>((resolve) => {
          let total = 0;
          const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              const shift = entry as PerformanceEntry & {
                hadRecentInput?: boolean;
                value?: number;
              };
              if (shift.hadRecentInput !== true) total += shift.value ?? 0;
            }
          });
          observer.observe({ buffered: true, type: "layout-shift" });
          setTimeout(() => {
            observer.disconnect();
            resolve(total);
          }, 2000);
        }),
    );
    expect(cls).toBeLessThan(0.25);
  });
});
