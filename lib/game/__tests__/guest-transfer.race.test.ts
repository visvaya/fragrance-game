// @vitest-environment node
// Node, not jsdom: createAdminClient reads server-side env vars that the browser context blocks.
/**
 * Moving a guest's games to an account (`transfer_guest_games`) while other writes race it, on a
 * real database: two merges of the same guest, a merge during a guest's move, and a merge during
 * the account's first move. Whatever order Postgres picks, the account ends with one session per
 * puzzle, the guest with none, and a move either lands in the surviving session or is told that
 * no row matched. Runs on a local stack only, like the other race tests.
 */
import { sortedCopy } from "@/lib/utils/collections";
import { afterEach, beforeAll, expect, it } from "vitest";
import { z } from "zod";

import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";

import {
  insertGameSession,
  isNoRowMatched,
  updateGameSession,
} from "../session-writes";

import {
  anyChallengeId,
  createAnonymousUser,
  createRegisteredUser,
  deleteUsers,
  describeOnLocalStack,
} from "./local-stack";

describeOnLocalStack("guest transfer under concurrency", () => {
  const admin = createAdminClient();
  let challengeId = "";
  let created: string[] = [];

  beforeAll(async () => {
    challengeId = await anyChallengeId();
  });

  afterEach(async () => {
    await deleteUsers(created);
    created = [];
  });

  /** A fresh guest and account, removed after the test. */
  const players = async () => {
    const guest = await createAnonymousUser();
    const account = await createRegisteredUser();
    created = [guest, account];
    return { account, guest };
  };

  /** Starts a session for the puzzle with `moves` moves and the given nonce. */
  const session = async (playerId: string, moves: number, nonce: string) => {
    const { data, error } = await insertGameSession(playerId, {
      attempts_count: moves,
      challenge_id: challengeId,
      guesses: [],
      last_guess: null,
      last_nonce: nonce,
      start_time: new Date().toISOString(),
      status: "active",
    });
    if (error || !data)
      throw new Error(`Session insert failed: ${error?.message}`);
    return data.id;
  };

  /**
   * Merges the guest into the account through PostgREST, as the server action does with the
   * service role. `error` is the HTTP status of a failed call; `moved` counts the moved sessions.
   */
  const transfer = async (guest: string, account: string) => {
    const response = await fetch(
      `${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/transfer_guest_games`,
      {
        body: JSON.stringify({
          p_account_id: account,
          p_guest_id: guest,
          p_mode: "merge",
        }),
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
          "Content-Type": "application/json",
        },
        method: "POST",
      },
    );
    if (!response.ok) return { error: response.status, moved: null };
    const { moved_sessions: moved } = z
      .object({ moved_sessions: z.number() })
      .parse(await response.json());
    return { error: null, moved };
  };

  /** Sessions of a player for the puzzle. */
  const sessionsOf = async (playerId: string) => {
    const { data } = await admin
      .from("game_sessions")
      .select("id, attempts_count, last_nonce, metadata")
      .eq("player_id", playerId)
      .eq("challenge_id", challengeId)
      .limit(5);
    return data ?? [];
  };

  it("moves the guest's game once when two merges race", async () => {
    const { account, guest } = await players();
    const guestSession = await session(guest, 2, "guest-nonce");

    const results = await Promise.all([
      transfer(guest, account),
      transfer(guest, account),
    ]);

    expect(results.map((r) => r.error)).toEqual([null, null]);
    const moved = sortedCopy(
      results.map((r) => r.moved),
      (a, b) => (a ?? 0) - (b ?? 0),
    );
    expect(moved).toEqual([0, 1]);
    expect(await sessionsOf(guest)).toEqual([]);
    expect(await sessionsOf(account)).toEqual([
      expect.objectContaining({
        id: guestSession,
        metadata: expect.objectContaining({ started_as_guest: true }),
      }),
    ]);
  });

  it("keeps a guest's move or reports it as stale when it races the merge", async () => {
    const { account, guest } = await players();
    const guestSession = await session(guest, 1, "before-move");

    const [move] = await Promise.all([
      updateGameSession(
        {
          expectedNonce: "before-move",
          playerId: guest,
          sessionId: guestSession,
        },
        { attempts_count: 2, last_nonce: "after-move" },
      ),
      transfer(guest, account),
    ]);

    expect(move.error === null || isNoRowMatched(move.error)).toBe(true);
    expect(await sessionsOf(guest)).toEqual([]);
    expect(await sessionsOf(account)).toEqual([
      expect.objectContaining(
        move.error === null
          ? { attempts_count: 2, id: guestSession, last_nonce: "after-move" }
          : { attempts_count: 1, id: guestSession, last_nonce: "before-move" },
      ),
    ]);
  });

  it("keeps one game when the account's first move races the merge", async () => {
    const { account, guest } = await players();
    const guestSession = await session(guest, 2, "guest-nonce");
    const accountSession = await session(account, 0, "account-empty");

    const [move] = await Promise.all([
      updateGameSession(
        {
          expectedNonce: "account-empty",
          playerId: account,
          sessionId: accountSession,
        },
        { attempts_count: 1, last_nonce: "account-moved" },
      ),
      transfer(guest, account),
    ]);

    expect(move.error === null || isNoRowMatched(move.error)).toBe(true);
    expect(await sessionsOf(guest)).toEqual([]);
    // The account's game wins once it has a move; otherwise the guest's game replaces it.
    expect(await sessionsOf(account)).toEqual([
      expect.objectContaining(
        move.error === null
          ? { attempts_count: 1, id: accountSession }
          : { attempts_count: 2, id: guestSession },
      ),
    ]);
  });
});
