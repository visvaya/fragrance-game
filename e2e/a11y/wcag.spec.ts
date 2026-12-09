import { existsSync } from "node:fs";
import path from "node:path";

import { AxeBuilder } from "@axe-core/playwright";
import { test, expect, type Page } from "@playwright/test";

// Dedicated a11y user – fresh game state, never played.
// Using a separate user prevents game-completion Defeat test (same parallel run)
// from exhausting 6 attempts on the primary user before a11y tests see the game page.
// Without storageState, the anonymous sign-in waits for Turnstile, which the test host cannot pass.
// Playwright runs from the project root and loads specs as CommonJS; import.meta
// would make Node parse the file as an ES module ("exports is not defined").
const DIR = path.join(process.cwd(), "e2e", "a11y");
const AUTH_FILE_A11Y = path.join(DIR, "..", ".auth", "user-a11y.json");
if (existsSync(AUTH_FILE_A11Y)) {
  test.use({ storageState: AUTH_FILE_A11Y });
}

/**
 * Automated accessibility tests (WCAG 2.1) for key pages.
 * We use `@axe-core/playwright` to audit the rendered DOM.
 */
test("homepage should have no serious accessibility violations", async ({
  page,
}) => {
  await page.goto("/");

  // Wait for the main element to load
  await expect(page.locator("main")).toBeVisible();

  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();

  expect(results.violations).toEqual([]);
});

/**
 * With no saved choice the game follows the system colour scheme, so both themes are scanned:
 * red text once read at about 2:1 in the dark one, unseen while only the light one was.
 */
const COLOR_SCHEMES = ["light", "dark"] as const;

/**
 * Opens a page in the given colour scheme, the way a player with that system setting gets it.
 * @param page - The test page.
 * @param colorScheme - The system colour scheme to emulate.
 * @param url - The page to open.
 */
const gotoInScheme = async (
  page: Page,
  colorScheme: (typeof COLOR_SCHEMES)[number],
  url: string,
): Promise<void> => {
  await page.emulateMedia({ colorScheme });
  await page.goto(url);
  await expect(page.locator("main")).toBeVisible();
  expect(
    await page.evaluate(() =>
      document.documentElement.classList.contains("dark"),
    ),
  ).toBe(colorScheme === "dark");
};

for (const colorScheme of COLOR_SCHEMES) {
  test(`game page should have no serious accessibility violations (${colorScheme})`, async ({
    page,
  }) => {
    await gotoInScheme(page, colorScheme, "/en");

    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();

    expect(results.violations).toEqual([]);
  });
}

test("motion stops when the player asks for less of it", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/en");
  await expect(page.locator("main")).toBeVisible();

  // The confetti sets its timing inline, which the rule has to win against as well.
  const timing = await page.evaluate(() => {
    const particle = document.createElement("div");
    particle.className =
      "animate-confetti-fall transition-opacity duration-500";
    particle.style.animationDelay = "2s";
    particle.style.animationDuration = "3s";
    document.body.append(particle);
    const style = getComputedStyle(particle);
    const seconds = [
      style.animationDelay,
      style.animationDuration,
      style.transitionDuration,
    ].map((value) => Number.parseFloat(value));
    particle.remove();
    return seconds;
  });

  for (const seconds of timing) expect(seconds).toBeLessThan(0.001);
});

for (const colorScheme of COLOR_SCHEMES) {
  test(`login modal should be accessible (${colorScheme})`, async ({
    page,
  }) => {
    // Use explicit locale to ensure consistent translations (Sign In, not Zaloguj się)
    await gotoInScheme(page, colorScheme, "/en");

    // Open the navigation menu first (Sign In is inside the menu dropdown)
    const menuButton = page.locator('button[aria-label="Menu"]');
    await expect(menuButton).toBeVisible({ timeout: 10_000 });
    await menuButton.click();

    // Wait for Sign In button to appear in the dropdown (dropdown uses CSS transition ~300ms)
    // The dropdown container is aria-hidden when closed and visible to AT when open.
    const signInButton = page.getByRole("button", { name: "Sign In" }).first();
    await expect(signInButton).toBeVisible({ timeout: 10_000 });
    await signInButton.click();

    // Wait for the auth modal to fully open.
    // We use [data-slot="dialog-content"] to specifically target the AuthModal's Dialog,
    // avoiding the Next.js dev error overlay which also has role="dialog".
    const authModal = page.locator('[data-slot="dialog-content"]');
    await expect(authModal).toBeVisible({ timeout: 10_000 });

    // The header menu fades out while the modal opens. Scanning mid-fade reads its half-transparent
    // text as low contrast, so wait until the menu is hidden ("Create Account" is only in the menu).
    // A text locator, not a role one: the open modal already marks the menu aria-hidden.
    await expect(
      page.getByText("Create Account", { exact: true }),
    ).toBeHidden();

    // Scan the full page while the modal is open. Tests 1 and 2 already verify the base
    // page has no violations; any violations here would be introduced by the open modal.
    // We avoid .include('[data-slot="dialog-content"]') because axe throws if the element
    // detaches from the DOM during the async scan (e.g. during closing animation).
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();

    expect(results.violations).toEqual([]);
  });
}
