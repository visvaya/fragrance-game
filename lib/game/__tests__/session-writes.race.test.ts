// @vitest-environment node
// Node, not jsdom: createAdminClient reads server-side env vars that the browser context blocks.
/**
 * Concurrent writes of one player's game session on a real database: two parallel starts, two
 * parallel moves from the same state and two parallel finishes of one session. The mocked unit tests cannot show what Postgres and
 * PostgREST do when two requests race, so these run on a local stack only (they create and delete
 * a user): `VITEST_INTEGRATION=true` and a database on localhost.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";

import {
  insertGameSession,
  isNoRowMatched,
  isUniqueViolation,
  recordGameResult,
  updateGameSession,
} from "../session-writes";

const isLocalDatabase = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(
  env.NEXT_PUBLIC_SUPABASE_URL,
);
const runOnLocalStack =
  // eslint-disable-next-line no-restricted-properties -- integration test switch, not app configuration
  process.env.VITEST_INTEGRATION === "true" && isLocalDatabase
    ? describe
    : describe.skip;

runOnLocalStack("game session writes under concurrency", () => {
  const admin = createAdminClient();
  let playerId = "";
  let challengeId = "";

  beforeAll(async () => {
    const { data: user, error } = await admin.auth.admin.createUser({
      email: `race-${randomUUID()}@example.test`,
      email_confirm: true,
    });
    if (error) throw error;
    playerId = user.user.id;

    const { data: challenge } = await admin
      .from("daily_challenges")
      .select("id")
      .limit(1)
      .single();
    if (!challenge) throw new Error("The local stack has no daily challenge");
    challengeId = challenge.id;
  });

  afterAll(async () => {
    // The player row and its sessions go with the user (ON DELETE CASCADE).
    if (playerId) await admin.auth.admin.deleteUser(playerId);
  });

  const newSession = (nonce: string) => ({
    attempts_count: 0,
    challenge_id: challengeId,
    guesses: [],
    last_guess: null,
    last_nonce: nonce,
    start_time: new Date().toISOString(),
    status: "active",
  });

  it("creates one session when two starts race, the other sees the unique violation", async () => {
    const results = await Promise.all([
      insertGameSession(playerId, newSession("nonce-a")),
      insertGameSession(playerId, newSession("nonce-b")),
    ]);

    expect(results.filter((r) => r.error === null)).toHaveLength(1);
    expect(results.filter((r) => isUniqueViolation(r.error))).toHaveLength(1);
    const { count } = await admin
      .from("game_sessions")
      .select("id", { count: "exact", head: true })
      .eq("player_id", playerId);
    expect(count).toBe(1);
  });

  it("applies one of two moves made from the same state, the other sees no matching row", async () => {
    const { data: session } = await admin
      .from("game_sessions")
      .select("id, last_nonce")
      .eq("player_id", playerId)
      .limit(1)
      .single();
    if (!session?.last_nonce)
      throw new Error("The session from the previous test is missing");
    const target = {
      expectedNonce: session.last_nonce,
      playerId,
      sessionId: session.id,
    };

    const results = await Promise.all(
      ["move-1", "move-2"].map(async (nonce) =>
        updateGameSession(target, { attempts_count: 1, last_nonce: nonce }),
      ),
    );

    const applied = results.filter((r) => r.error === null);
    expect(applied).toHaveLength(1);
    expect(results.filter((r) => isNoRowMatched(r.error))).toHaveLength(1);
    const { data: stored } = await admin
      .from("game_sessions")
      .select("attempts_count, last_nonce")
      .eq("id", session.id)
      .limit(1)
      .single();
    expect(stored).toEqual({
      attempts_count: 1,
      last_nonce: applied[0]?.data?.last_nonce,
    });
  });

  it("stores one result when two finishes of the same session race", async () => {
    const { data: session } = await admin
      .from("game_sessions")
      .select("id")
      .eq("player_id", playerId)
      .limit(1)
      .single();
    if (!session) throw new Error("The session from the first test is missing");
    const result = {
      attempts: 1,
      challenge_id: challengeId,
      score: 1000,
      session_id: session.id,
      status: "won",
      time_seconds: 30,
    };

    await Promise.all([
      recordGameResult(playerId, result),
      recordGameResult(playerId, result),
    ]);

    const { count } = await admin
      .from("game_results")
      .select("id", { count: "exact", head: true })
      .eq("session_id", session.id);
    expect(count).toBe(1);
  });
});
