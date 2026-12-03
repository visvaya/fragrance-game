// @vitest-environment node
/**
 * The data API (PostgREST) serves only the server: every request made with a client role
 * (anon, or a signed-in player as authenticated) is rejected by the pre-request check before
 * its own query is planned, so no filter sent by a browser reaches the database.
 * One request per role and relation, with a cheap regular-expression filter, so the test puts
 * no load on the database it runs against (the local stack in CI, production in the nightly run).
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { createAdminClient } from "../server";

const integration =
  // eslint-disable-next-line no-restricted-properties -- integration test environment check
  process.env.VITEST_INTEGRATION === "true" ? describe : describe.skip;

const PRE_REQUEST_MESSAGE = "the data API is available to the server only";

/** Tables, views and materialized views of public, read from the committed schema fingerprint. */
const relations = readFileSync(
  path.join(process.cwd(), "supabase/schema-fingerprint.txt"),
  "utf8",
)
  .split("\n")
  .flatMap((line) => {
    const match = /^02 relation \| (\S+) kind=[rvm] /.exec(line);
    return match?.[1] ? [match[1]] : [];
  });

const signUpSchema = z.object({
  access_token: z.string().min(1),
  user: z.object({ id: z.string().min(1) }),
});
const errorSchema = z.object({ code: z.string(), message: z.string() });

integration("data API is closed to the client roles", () => {
  // eslint-disable-next-line no-restricted-properties -- integration test environment
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  // eslint-disable-next-line no-restricted-properties -- integration test environment
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
  // eslint-disable-next-line no-restricted-properties -- integration test environment
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  let playerToken = "";
  let playerId = "";

  beforeAll(async () => {
    // A player session through the admin key, the way the e2e setup gets one (no captcha).
    const response = await fetch(`${supabaseUrl}/auth/v1/signup`, {
      body: JSON.stringify({ data: { is_test_user: true } }),
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    const session = signUpSchema.parse(await response.json());
    playerToken = session.access_token;
    playerId = session.user.id;
  });

  afterAll(async () => {
    if (!playerId) return;
    const { error } = await createAdminClient().auth.admin.deleteUser(playerId);
    if (error) throw error;
  });

  it("reads the relations from the fingerprint", () => {
    expect(relations).toContain("brands");
    expect(relations).toContain("game_sessions");
  });

  it.each(["anon", "authenticated"] as const)(
    "rejects every relation for %s before the query runs",
    async (role) => {
      const token = role === "anon" ? anonKey : playerToken;
      // In parallel: one round trip per relation in sequence outlasts the test timeout
      // against a remote database.
      const bodies = await Promise.all(
        relations.map(async (relation) => {
          const response = await fetch(
            `${supabaseUrl}/rest/v1/${relation}?select=*&limit=1&id=match.%5Ea`,
            { headers: { apikey: anonKey, Authorization: `Bearer ${token}` } },
          );
          return [relation, errorSchema.parse(await response.json())] as const;
        }),
      );
      for (const [relation, body] of bodies) {
        expect(body, `${role} ${relation}`).toEqual({
          code: "42501",
          message: PRE_REQUEST_MESSAGE,
        });
      }
    },
  );

  it("still serves the server role", async () => {
    const { error } = await createAdminClient()
      .from("brands")
      .select("id")
      .limit(1);
    expect(error).toBeNull();
  });
});
