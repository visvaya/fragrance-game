import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { z } from "zod";

import {
  buildSessionCookies,
  loadSupabaseAdminConfig,
  parseProjectReference,
  type AuthSession,
} from "../global-setup";
import {
  createE2eAdminClient,
  deleteTestUser,
  type E2eAdminClient,
} from "../support/admin";
import { expectHydrated } from "../support/hydration";

// What an account holder does to stay in control: resets a forgotten password from the e-mail and
// signs another device out. Needs the local stack with a mail catcher (the local-supabase action
// with mail: "true"); the nightly run starts it.

const config = loadSupabaseAdminConfig();
const mailpitUrl = process.env.E2E_MAILPIT_URL;

test.skip(
  !config || !mailpitUrl,
  "Needs the Supabase Admin API and E2E_MAILPIT_URL",
);

// Sessions and reset links pass through these tests, and CI artifacts are public.
test.use({ screenshot: "off", trace: "off", video: "off" });

const OLD_PASSWORD = "OldStrongPass123!";
const NEW_PASSWORD = "NewStrongPass456!";
/** Sent by the second device's sign-in, so its row in the list differs from the browser's. */
const PHONE_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

const sessionSchema = z.looseObject({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  user: z.looseObject({ id: z.string() }),
});
const searchSchema = z.object({
  messages: z.array(z.object({ ID: z.string() })),
});
const messageSchema = z.object({ HTML: z.string() });

function requireConfig() {
  if (!config) throw new Error("No Supabase Admin API configuration");
  return config;
}

let admin: E2eAdminClient;
let email: string;
let userId = "";

test.beforeEach(async ({}, testInfo) => {
  admin = createE2eAdminClient(requireConfig());
  email = `account-${testInfo.workerIndex}-${Date.now()}@example.com`;
  userId = await createTestUser(true);
});

/** Creates the test user with the old password; unconfirmed, as after a sign-up whose link nobody opened. */
async function createTestUser(confirmed: boolean): Promise<string> {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: confirmed,
    password: OLD_PASSWORD,
  });
  if (error) throw error;
  return data.user.id;
}

test.afterEach(async () => {
  if (userId) await deleteTestUser(admin, userId);
});

/** Signs in with a password from Node; the service role key skips the captcha. */
async function signIn(
  password: string,
  userAgent = "node",
): Promise<{ session: AuthSession | undefined; status: number }> {
  const { serviceRoleKey, supabaseUrl } = requireConfig();
  const response = await fetch(
    `${supabaseUrl}/auth/v1/token?grant_type=password`,
    {
      body: JSON.stringify({ email, password }),
      headers: {
        apikey: serviceRoleKey,
        authorization: `Bearer ${serviceRoleKey}`,
        "content-type": "application/json",
        "user-agent": userAgent,
      },
      method: "POST",
    },
  );
  const parsed = sessionSchema.safeParse(await response.json());
  return { session: parsed.data, status: response.status };
}

async function signedInSession(userAgent?: string): Promise<AuthSession> {
  const { session, status } = await signIn(OLD_PASSWORD, userAgent);
  if (!session) throw new Error(`Sign-in answered ${status}`);
  return session;
}

/** The session as cookies of the browser under test. */
function cookiesOf(session: AuthSession) {
  const projectReference = parseProjectReference(requireConfig().supabaseUrl);
  if (!projectReference) throw new Error("Unknown Supabase URL");
  return buildSessionCookies(session, projectReference);
}

/** Whether the auth server, which every server action asks, still accepts the session. */
async function isAccepted(session: AuthSession): Promise<boolean> {
  const { data } = await admin.auth.getUser(session.access_token);
  return data.user !== null;
}

/** The link in the newest e-mail to the test user. */
async function linkFromEmail(): Promise<string> {
  let id = "";
  await expect
    .poll(
      async () => {
        const found = await fetch(
          `${mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
        );
        id = searchSchema.parse(await found.json()).messages[0]?.ID ?? "";
        return id;
      },
      { timeout: 20_000 },
    )
    .not.toBe("");
  const message = await fetch(`${mailpitUrl}/api/v1/message/${id}`);
  const { HTML } = messageSchema.parse(await message.json());
  const link = /href="([^"]*\/auth\/v1\/verify[^"]*)"/.exec(HTML)?.[1];
  if (!link) throw new Error("The e-mail has no verification link");
  return link.replaceAll("&amp;", "&");
}

test("A forgotten password is reset from the e-mail and other devices are signed out", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const otherDevice = await signedInSession();

  await page.goto("/auth/forgot-password");
  await expectHydrated(page.locator('form button[type="submit"]').first());
  // The form refuses to submit without a captcha token.
  await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveValue(
    /.+/,
    { timeout: 15_000 },
  );
  await page.getByPlaceholder("mail@example.com").fill(email);
  await page.getByRole("button", { name: "Send Reset Link" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();

  await page.goto(await linkFromEmail());
  await expect(page).toHaveURL(/\/auth\/reset-password$/);
  await expectHydrated(page.locator('form button[type="submit"]').first());
  await page.getByLabel("New Password").fill(NEW_PASSWORD);
  await page.getByLabel("Confirm Password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Reset Password" }).click();
  await expect(page).toHaveURL(/\/(en|pl)\/?$/);

  expect((await signIn(OLD_PASSWORD)).status).toBe(400);
  expect((await signIn(NEW_PASSWORD)).status).toBe(200);
  expect(await isAccepted(otherDevice)).toBe(false);
});

test("A password sent before the address was proven does not survive the owner's sign-up", async ({
  page,
}) => {
  test.setTimeout(90_000);
  // Someone else registered the address first, with a password of their choice.
  await deleteTestUser(admin, userId);
  userId = await createTestUser(false);

  await page.goto("/auth/register");
  await expectHydrated(page.locator('form button[type="submit"]').first());
  await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveValue(
    /.+/,
    { timeout: 15_000 },
  );
  await page.getByPlaceholder("mail@example.com").fill(email);
  await page.getByRole("button", { name: "Sign Up" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();

  await page.goto(await linkFromEmail());
  await expect(page).toHaveURL(/\/auth\/set-password$/);
  // The other party's password stops working once the owner asks for the link, even before the
  // owner sets a password.
  expect((await signIn(OLD_PASSWORD)).status).toBe(400);
  await expectHydrated(page.locator('form button[type="submit"]').first());
  await page.getByLabel("Password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("Confirm Password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Set Password" }).click();
  await expect(page).toHaveURL(/\/(en|pl)\/?$/);

  expect((await signIn(OLD_PASSWORD)).status).toBe(400);
  expect((await signIn(NEW_PASSWORD)).status).toBe(200);
});

test("Revoking a session signs that device out at once", async ({
  context,
  page,
}) => {
  const thisDevice = await signedInSession();
  const phone = await signedInSession(PHONE_USER_AGENT);
  await context.addCookies(cookiesOf(thisDevice));

  await page.goto("/en");
  const menuButton = page.locator('button[aria-label="Menu"]');
  await expectHydrated(menuButton);
  await menuButton.click();
  await page.getByRole("button", { name: "Active sessions" }).click();
  const dialog = page.getByRole("dialog", { name: "Active sessions" });
  await expect(
    dialog.getByRole("button", { exact: true, name: "Sign out" }),
  ).toHaveCount(1);

  await dialog
    .locator("div.rounded-lg.border", { hasText: "Safari on iOS" })
    .getByRole("button", { exact: true, name: "Sign out" })
    .click();
  await expect(page.getByText("Signed out of that device")).toBeVisible();

  expect(await isAccepted(phone)).toBe(false);
  expect(await isAccepted(thisDevice)).toBe(true);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`The sessions dialog and the deletion sign-in step pass axe (${colorScheme})`, async ({
    context,
    page,
  }) => {
    const thisDevice = await signedInSession();
    await signedInSession(PHONE_USER_AGENT);
    await context.addCookies(cookiesOf(thisDevice));
    await page.emulateMedia({ colorScheme });

    await page.goto("/en");
    const menuButton = page.locator('button[aria-label="Menu"]');
    await expectHydrated(menuButton);
    await menuButton.click();
    await page.getByRole("button", { name: "Active sessions" }).click();
    // Unnamed: the dialog's name changes to "Delete account" at the deletion step.
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("button", { exact: true, name: "Sign out" }),
    ).toHaveCount(1);
    // The header menu fades out while the dialog opens; scanning mid-fade reads it as low contrast.
    await expect(page.getByText("Your Profile", { exact: true })).toBeHidden();

    const scan = async () =>
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze()
      ).violations;
    expect(await scan()).toEqual([]);

    await dialog.getByRole("button", { name: "Delete account" }).click();
    await expect(dialog.getByText(/^Step 1 of 2:/)).toBeFocused();
    // The captcha placeholder leaves the accessibility tree once the widget has loaded.
    await expect(dialog.getByRole("status")).toHaveCount(0);
    expect(await scan()).toEqual([]);
  });
}

// 320 px: the narrowest phones still sold; 360 px: common Android; 390 px: current iPhones.
for (const width of [320, 360, 390]) {
  test(`The sessions dialog fits a ${width} px screen, also at the deletion sign-in step`, async ({
    context,
    page,
  }) => {
    await page.setViewportSize({ height: 800, width });
    const thisDevice = await signedInSession();
    await signedInSession(PHONE_USER_AGENT);
    await context.addCookies(cookiesOf(thisDevice));

    await page.goto("/en");
    const menuButton = page.locator('button[aria-label="Menu"]');
    await expectHydrated(menuButton);
    await menuButton.click();
    await page.getByRole("button", { name: "Active sessions" }).click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("button", { exact: true, name: "Sign out" }),
    ).toHaveCount(1);

    // The header and the scroll area's content against the dialog's inner (padding) edges: content
    // past the right one touches the border or is cut off, and both margins must be equal. The
    // scroll area itself spans the padding, so its bar sits there.
    const layout = async () =>
      dialog.evaluate((root) => {
        const box = root.getBoundingClientRect();
        const style = getComputedStyle(root);
        const left =
          box.left +
          Number.parseFloat(style.borderLeftWidth) +
          Number.parseFloat(style.paddingLeft);
        const right =
          box.right -
          Number.parseFloat(style.borderRightWidth) -
          Number.parseFloat(style.paddingRight);
        const content = root.querySelector(
          "[data-slot=scroll-area-viewport] > div > div",
        );
        if (!content) return { error: "no scroll area content" };
        const contentBox = content.getBoundingClientRect();
        const contentStyle = getComputedStyle(content);
        return {
          leftMargin: Math.round(
            contentBox.left +
              Number.parseFloat(contentStyle.paddingLeft) -
              left,
          ),
          rightMargin: Math.round(
            right -
              (contentBox.right - Number.parseFloat(contentStyle.paddingRight)),
          ),
          spilling: [
            ...root.querySelectorAll("[data-slot=dialog-header] *"),
            ...content.querySelectorAll("*"),
          ]
            .filter(
              (element) => element.getBoundingClientRect().right > right + 0.5,
            )
            .map((element) => element.outerHTML.slice(0, 80)),
        };
      });

    expect(await layout()).toEqual({
      leftMargin: 0,
      rightMargin: 0,
      spilling: [],
    });

    await dialog.getByRole("button", { name: "Delete account" }).click();
    await expect(
      dialog.getByRole("heading", { name: "Delete account" }),
    ).toBeVisible();
    await expect(dialog.getByText(/^Step 1 of 2:/)).toBeFocused();
    // The captcha placeholder leaves the accessibility tree once Turnstile's frame exists.
    await expect(dialog.getByRole("status")).toHaveCount(0);
    expect(await layout()).toEqual({
      leftMargin: 0,
      rightMargin: 0,
      spilling: [],
    });
  });
}
