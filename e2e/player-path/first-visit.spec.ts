import { expect, type Page, test } from "@playwright/test";
import { z } from "zod";

import messages from "../../messages/en.json";
import { loadSupabaseAdminConfig } from "../global-setup";
import { createE2eAdminClient, deleteTestUser } from "../support/admin";
import { blockTurnstile, stubTurnstile } from "../support/turnstile-stub";

// The path of a real first visit: no session, so the game gets a Turnstile token and signs in
// anonymously with it, as on production. The other specs start with a session from the Admin
// API, which skips the captcha. Runs on a local stack that requires a captcha, with Cloudflare's
// always-pass test keys (the local-supabase action with captcha: "true"). The failure tests
// replace Cloudflare's script (see support/turnstile-stub.ts), so they need no failing site key.

const signUpRequestSchema = z.looseObject({
  gotrue_meta_security: z.looseObject({ captcha_token: z.string().min(1) }),
});
const signUpResponseSchema = z.looseObject({
  user: z.looseObject({ id: z.string() }),
});
const authErrorSchema = z.looseObject({
  error_code: z.string().optional(),
  msg: z.string().optional(),
});

/** Admin API configuration, or an error naming what is missing. */
function requireAdminConfig(): { serviceRoleKey: string; supabaseUrl: string } {
  const config = loadSupabaseAdminConfig();
  if (!config) {
    throw new Error(
      "Player-path tests need NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY",
    );
  }
  return config;
}

/** Players the tests signed up through the browser, deleted after each test. */
const createdUserIds: string[] = [];

/** Notes the user of a sign-up that should have failed, so the test does not leave it behind. */
function rememberCreatedUser(body: unknown): void {
  const accepted = signUpResponseSchema.safeParse(body);
  if (accepted.success) createdUserIds.push(accepted.data.user.id);
}

test.afterEach(async () => {
  const admin = createE2eAdminClient(requireAdminConfig());
  for (const userId of createdUserIds.splice(0)) {
    await deleteTestUser(admin, userId);
  }
});

test("A first-time player passes Turnstile, signs in and makes a guess", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const signUp = page.waitForResponse(
    (response) =>
      response.url().includes("/auth/v1/signup") &&
      response.request().method() === "POST",
    { timeout: 45_000 },
  );

  await page.goto("/", { waitUntil: "domcontentloaded" });
  const input = page.getByTestId("game-input");
  await expect(input).toBeVisible({ timeout: 15_000 });

  const response = await signUp;
  expect(
    signUpRequestSchema.safeParse(response.request().postDataJSON()).success,
    "the sign-up carried no Turnstile token",
  ).toBe(true);
  expect(response.status(), "the auth server refused the sign-up").toBe(200);
  const { user } = signUpResponseSchema.parse(await response.json());
  createdUserIds.push(user.id);

  // The attempt counter ("Attempt: 1 / 6") is rendered twice (two layouts), one of them hidden.
  const firstAttempt = page
    .getByText(/\b1\s*\/\s*6\b/)
    .filter({ visible: true });
  await expect(firstAttempt, "a new player starts at attempt 1").toHaveCount(1);

  await input.fill("Chanel");
  const suggestions = page.locator('[role="option"]');
  await expect(
    suggestions.first(),
    "autocomplete returned no suggestions",
  ).toBeVisible({ timeout: 15_000 });
  await suggestions.first().click();

  await expect(firstAttempt, "the guess was not recorded").toHaveCount(0, {
    timeout: 15_000,
  });
});

/** The dialog the game shows when the check fails. */
const captchaDialog = (page: Page) => page.getByRole("alertdialog");

test("A failed Turnstile check explains why and offers a reload", async ({
  page,
}) => {
  // An uncaught exception or a logged captcha error would mean the failure was not handled.
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /turnstile|sign-in/i.test(message.text()))
      problems.push(message.text());
  });
  await stubTurnstile(page, ["fail"]);

  await page.goto("/", { waitUntil: "domcontentloaded" });

  const dialog = captchaDialog(page);
  await expect(dialog, "the failed check showed no dialog").toBeVisible({
    timeout: 15_000,
  });
  await expect(dialog).toContainText(messages.Auth.captchaErrors.challenge);
  await expect(dialog).toBeFocused();
  await expect(
    dialog.getByRole("button", { name: messages.Auth.register.captchaReload }),
  ).toBeVisible();
  expect(problems, "the failed check was not handled cleanly").toEqual([]);
});

test("A blocked Turnstile script is reported as such", async ({ page }) => {
  await blockTurnstile(page);

  await page.goto("/", { waitUntil: "domcontentloaded" });

  await expect(captchaDialog(page)).toContainText(
    messages.Auth.captchaErrors.blocked,
    { timeout: 15_000 },
  );
});

test("Reloading after a failed check runs it again and starts the game", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await stubTurnstile(page, ["fail", "pass"]);
  const signUp = page.waitForResponse(
    (response) =>
      response.url().includes("/auth/v1/signup") &&
      response.request().method() === "POST",
    { timeout: 45_000 },
  );

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await captchaDialog(page)
    .getByRole("button", { name: messages.Auth.register.captchaReload })
    .click({ timeout: 15_000 });

  const response = await signUp;
  expect(response.status(), "the auth server refused the sign-up").toBe(200);
  const { user } = signUpResponseSchema.parse(await response.json());
  createdUserIds.push(user.id);
  await expect(page.getByTestId("game-input")).toBeEnabled({
    timeout: 15_000,
  });
  await expect(captchaDialog(page)).toHaveCount(0);
});

test("The auth server refuses an anonymous sign-up without a Turnstile token", async () => {
  // From the environment only (the local-supabase action sets both), not from an env file.
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  expect(supabaseUrl, "NEXT_PUBLIC_SUPABASE_URL is not set").toBeTruthy();
  expect(anonKey, "NEXT_PUBLIC_SUPABASE_ANON_KEY is not set").toBeTruthy();

  const response = await fetch(`${supabaseUrl ?? ""}/auth/v1/signup`, {
    body: "{}",
    headers: { apikey: anonKey ?? "", "Content-Type": "application/json" },
    method: "POST",
  });
  const body = authErrorSchema.parse(await response.json());
  rememberCreatedUser(body);

  expect(response.status, JSON.stringify(body)).toBe(400);
  expect(`${body.error_code ?? ""} ${body.msg ?? ""}`).toMatch(/captcha/i);
});
