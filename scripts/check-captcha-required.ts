// Checks that the production auth server refuses an anonymous sign-up without a Turnstile token. The
// local stack proves the wiring with test keys; only a request to production proves that its own
// setting is on. If the sign-up goes through, the created account is deleted and the check fails.
// Usage: node scripts/check-captcha-required.ts   (NEXT_PUBLIC_SUPABASE_URL,
// NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY in the environment)
// Exit codes: 0 the captcha is required, 1 it is not, 2 inconclusive or not configured.
import { z } from "zod";

import { isMainModule } from "./is-main.ts";

const REQUEST_TIMEOUT_MS = 20_000;

const signUpBodySchema = z.looseObject({
  error_code: z.string().optional(),
  msg: z.string().optional(),
  user: z.looseObject({ id: z.string() }).nullish(),
});

type Verdict =
  | { kind: "required" }
  | { kind: "not-required"; userId: string }
  | { detail: string; kind: "inconclusive" };

/**
 * What the answer to a sign-up without a token says.
 * @param status - HTTP status.
 * @param body - Parsed JSON body, or null when there is none.
 */
export function captchaVerdict(status: number, body: unknown): Verdict {
  const parsed = signUpBodySchema.safeParse(body);
  const answer = parsed.success ? parsed.data : {};
  if (
    status >= 400 &&
    /captcha/i.test(`${answer.error_code ?? ""} ${answer.msg ?? ""}`)
  ) {
    return { kind: "required" };
  }
  if (status < 400 && answer.user)
    return { kind: "not-required", userId: answer.user.id };
  return {
    detail: `HTTP ${status}${answer.error_code ? ` ${answer.error_code}` : ""}`,
    kind: "inconclusive",
  };
}

async function deleteUser(
  url: string,
  serviceRoleKey: string,
  userId: string,
): Promise<boolean> {
  const response = await fetch(
    `${url}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
    {
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
      method: "DELETE",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );
  return z.boolean().parse(response.ok);
}

async function main(): Promise<number> {
  const {
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
    NEXT_PUBLIC_SUPABASE_URL: url,
    SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
  } = process.env;
  // A missing secret often arrives as an empty string.
  if (!anonKey || !url || !serviceRoleKey) {
    console.error("The Supabase URL or a key is not set.");
    return 2;
  }
  // The answer may hold session tokens, so only the verdict is printed.
  const response = await fetch(`${url}/auth/v1/signup`, {
    body: JSON.stringify({ data: { is_test_user: true } }),
    headers: { apikey: anonKey, "Content-Type": "application/json" },
    method: "POST",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body: unknown = z
    .unknown()
    .parse(await response.json().catch(() => null));
  const verdict = captchaVerdict(response.status, body);
  if (verdict.kind === "required") {
    console.warn("An anonymous sign-up without a captcha token is refused.");
    return 0;
  }
  if (verdict.kind === "inconclusive") {
    console.error(
      `Inconclusive answer to a sign-up without a captcha token: ${verdict.detail}.`,
    );
    return 2;
  }
  const deleted = await deleteUser(url, serviceRoleKey, verdict.userId);
  console.error(
    `An anonymous sign-up without a captcha token was accepted; the test account was ${deleted ? "deleted" : `NOT deleted (${verdict.userId})`}.`,
  );
  return 1;
}

if (isMainModule(import.meta.url, process.argv[1]))
  process.exitCode = await main();
