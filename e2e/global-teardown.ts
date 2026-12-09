import { existsSync, readFileSync, unlinkSync } from "node:fs";

import { loadSupabaseAdminConfig, TEST_USER_IDS_FILE } from "./global-setup";
import { createE2eAdminClient, deleteTestUser } from "./support/admin";

import type { FullConfig } from "@playwright/test";

/**
 * Playwright global teardown – deletes anonymous test users created by globalSetup.
 *
 * Reads user IDs saved by globalSetup and calls DELETE /auth/v1/admin/users/{id}
 * for each one, so test accounts do not stay among the players. A game a test user
 * finished stays in the anonymous per-puzzle counts that an account deletion leaves.
 * Test users are also flagged with user_metadata.is_test_user=true as a secondary
 * guard – statistics queries can filter on that field even if teardown was skipped.
 */
// eslint-disable-next-line import-x/no-default-export -- Playwright requires default export for globalTeardown
export default async function globalTeardown(
  _config: FullConfig,
): Promise<void> {
  if (!existsSync(TEST_USER_IDS_FILE)) {
    console.warn(
      "[E2E globalTeardown] No test user IDs file found – skipping cleanup",
    );
    return;
  }

  const config = loadSupabaseAdminConfig();
  if (!config) {
    console.warn(
      "[E2E globalTeardown] Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY: skipping cleanup",
    );
    return;
  }

  let userIds: string[];
  try {
    const raw = JSON.parse(readFileSync(TEST_USER_IDS_FILE, "utf8")) as {
      userIds: string[];
    };
    userIds = raw.userIds;
  } catch {
    console.warn(
      "[E2E globalTeardown] Failed to parse test user IDs file: skipping cleanup",
    );
    return;
  }

  console.log(`[E2E globalTeardown] Deleting ${userIds.length} test users...`);

  const admin = createE2eAdminClient(config);
  const results = await Promise.allSettled(
    userIds.map(async (userId) => deleteTestUser(admin, userId)),
  );

  const failed = results.filter((r) => r.status === "rejected").length;
  if (failed > 0) {
    console.warn(`[E2E globalTeardown] ${failed} user deletion(s) failed`);
  }

  // Clean up the IDs file regardless of deletion outcome.
  unlinkSync(TEST_USER_IDS_FILE);
}
