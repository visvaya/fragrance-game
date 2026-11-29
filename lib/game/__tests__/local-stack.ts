import { randomUUID } from "node:crypto";

import { describe } from "vitest";
import { z } from "zod";

import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";

const isLocalDatabase = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(
  env.NEXT_PUBLIC_SUPABASE_URL,
);

/**
 * `describe` for tests that write to a real database: they create and delete users, so they run
 * only with `VITEST_INTEGRATION=true` against a local stack, never against a hosted project.
 */
export const describeOnLocalStack =
  // eslint-disable-next-line no-restricted-properties -- integration test switch, not app configuration
  process.env.VITEST_INTEGRATION === "true" && isLocalDatabase
    ? describe
    : describe.skip;

/**
 * Creates a registered (not anonymous) user with a confirmed throwaway email.
 * @returns The user's id.
 */
export async function createRegisteredUser(): Promise<string> {
  const { data, error } = await createAdminClient().auth.admin.createUser({
    email: `race-${randomUUID()}@example.test`,
    email_confirm: true,
  });
  if (error) throw error;
  return data.user.id;
}

/**
 * Creates an anonymous user the way the game does, through the sign-up endpoint with the service
 * role key, which skips the captcha.
 * @returns The user's id.
 */
export async function createAnonymousUser(): Promise<string> {
  const response = await fetch(
    `${env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/signup`,
    {
      body: JSON.stringify({ data: { is_test_user: true } }),
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    },
  );
  if (!response.ok) {
    throw new Error(`Anonymous sign-up failed: ${response.status}`);
  }
  return z
    .object({ user: z.object({ id: z.string() }) })
    .parse(await response.json()).user.id;
}

/**
 * Reads the id of a daily challenge of the local stack's seed.
 * @returns The id.
 */
export async function anyChallengeId(): Promise<string> {
  const { data } = await createAdminClient()
    .from("daily_challenges")
    .select("id")
    .limit(1)
    .single();
  if (!data) throw new Error("The local stack has no daily challenge");
  return data.id;
}

/**
 * Deletes test users; their players rows, sessions and results go with them (ON DELETE CASCADE).
 * @param ids - Ids of the users to delete.
 */
export async function deleteUsers(ids: readonly string[]): Promise<void> {
  const admin = createAdminClient();
  await Promise.all(ids.map(async (id) => admin.auth.admin.deleteUser(id)));
}
