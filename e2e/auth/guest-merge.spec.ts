import { loadSupabaseAdminConfig } from "../global-setup";
import {
  createE2eAdminClient,
  deleteTestUser,
  type E2eAdminClient,
} from "../support/admin";
import { expect, test } from "../support/fresh-player";
import { guessFirstSuggestion } from "../support/guess";
import { expectHydrated } from "../support/hydration";

// A guest who signs in to an account is asked about the games played without it. The guest is the
// fresh player of the browser context; the account is created here.

// The account's session passes through this test, and CI artifacts are public.
test.use({ screenshot: "off", trace: "off", video: "off" });

const PASSWORD = "StrongPass123!";
let admin: E2eAdminClient;
let email: string;
let accountId = "";

test.beforeEach(async ({}, testInfo) => {
  const config = loadSupabaseAdminConfig();
  if (!config) throw new Error("No Supabase Admin API configuration");
  admin = createE2eAdminClient(config);
  email = `merge-${testInfo.workerIndex}-${Date.now()}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password: PASSWORD,
  });
  if (error) throw error;
  accountId = data.user.id;
});

test.afterEach(async () => {
  if (accountId) await deleteTestUser(admin, accountId);
});

test("A guest's game moves to the account after signing in", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const attemptCells = page.locator('[id^="attempt-"]');
  await page.goto("/en");
  await guessFirstSuggestion(page, "Chanel");
  await expect(attemptCells).toHaveCount(1, { timeout: 30_000 });

  await page.goto("/auth/login");
  await expectHydrated(page.locator('form button[type="submit"]').first());
  // The form refuses to submit without a captcha token.
  await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveValue(
    /.+/,
    { timeout: 15_000 },
  );
  await page.getByPlaceholder("mail@example.com").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign In" }).click();

  const question = page.getByRole("dialog", {
    name: "You have games played without an account",
  });
  await expect(question).toBeVisible({ timeout: 20_000 });
  const reloaded = page.waitForEvent("load");
  await question.getByRole("button", { name: "Add to my account" }).click();
  await reloaded;

  await expect(attemptCells).toHaveCount(1, { timeout: 20_000 });
  await expect(question).toBeHidden();
  const { data: sessions } = await admin
    .from("game_sessions")
    .select("attempts_count")
    .eq("player_id", accountId)
    .limit(2);
  expect(sessions).toEqual([{ attempts_count: 1 }]);
});
