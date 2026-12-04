import type { Page } from "@playwright/test";

const TURNSTILE_SCRIPT =
  "https://challenges.cloudflare.com/turnstile/v0/api.js*";

/** Cloudflare's dummy token, accepted by the always-pass test secret of the local stack. */
const DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

/** What the stubbed Turnstile does when the page renders its widget. */
export type TurnstileOutcome = "fail" | "pass";

/**
 * Replaces Cloudflare's Turnstile script with a stub that answers every widget the game renders
 * with the given outcome, so a failed check can be tested without a build that has a failing
 * site key. Only Cloudflare's script is faked: the widget wrapper, the captcha component and
 * the game's handling of the result are the real code. The nth load of the script gets the nth
 * outcome (the last one repeats), so a reload can behave differently from the first visit.
 * @param page - The page to stub.
 * @param outcomes - Outcome per script load.
 */
export async function stubTurnstile(
  page: Page,
  outcomes: readonly TurnstileOutcome[],
): Promise<void> {
  let loads = 0;
  await page.route(TURNSTILE_SCRIPT, async (route) => {
    const outcome = outcomes[Math.min(loads, outcomes.length - 1)];
    loads += 1;
    const onload = new URL(route.request().url()).searchParams.get("onload");
    // 300030 is Cloudflare's generic "challenge failed" code (see lib/auth/turnstile-error.ts).
    const answer =
      outcome === "pass"
        ? `params.callback(${JSON.stringify(DUMMY_TOKEN)})`
        : `params["error-callback"]("300030")`;
    await route.fulfill({
      body: `window.turnstile = {
  render(_container, params) {
    setTimeout(() => ${answer}, 0);
    return "stub-widget";
  },
  remove() {},
  reset() {},
  getResponse() {},
  isExpired() { return false; },
};
window[${JSON.stringify(onload)}]();`,
      contentType: "application/javascript",
    });
  });
}

/** Makes the Turnstile script fail to load, as an ad blocker or a blocked network would. */
export async function blockTurnstile(page: Page): Promise<void> {
  await page.route(TURNSTILE_SCRIPT, async (route) => route.abort());
}
