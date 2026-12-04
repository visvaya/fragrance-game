/**
 * In-memory Supabase doubles for the game server actions: the player's client only
 * authenticates, the service-role client serves every data read and records every
 * insert and update.
 * Test files still declare their own `vi.mock` calls for `@/lib/supabase/server`.
 */
import { vi } from "vitest";

import { createAdminClient, createClient } from "@/lib/supabase/server";

export const USER_ID = "11111111-1111-4111-8111-111111111111";
export const CHALLENGE_ID = "550e8400-e29b-41d4-a716-446655440000";
export const SESSION_ID = "22222222-2222-4222-8222-222222222222";
export const ANSWER_ID = "33333333-3333-4333-8333-333333333333";
export const GUESS_ID = "44444444-4444-4444-8444-444444444444";
export const NONCE = "12345";
const FAR_DEADLINE = "2099-01-01T00:00:00Z";
const STATEMENT_TIMEOUT = {
  code: "57014",
  message: "canceling statement due to statement timeout",
};

const PERFUME_ROW = {
  base_notes: ["Vanilla"],
  brand_id: "brand-1",
  brands: { name: "Chanel" },
  concentration_id: "c1",
  concentrations: { name: "Eau de Parfum" },
  gender: "Feminine",
  is_linear: false,
  middle_notes: ["Rose"],
  name: "Coco",
  perfumers: ["Jacques Polge"],
  release_year: 2001,
  top_notes: ["Bergamot"],
  xsolve_score: 0.5,
};

/** A `game_sessions` row as both clients see it. */
export type Session = {
  attempts_count: number;
  challenge_id: string;
  guesses: unknown[];
  id: string;
  last_guess: null;
  last_nonce: string;
  metadata?: unknown;
  player_id: string;
  start_time: string;
  status: string;
};
type Result = { data: unknown; error: unknown };
export type Query = {
  columns: string;
  eqs: Record<string, unknown>;
  op: string;
  table: string;
  values: Record<string, unknown>;
};
/** The user `auth.getUser()` returns; `is_anonymous` marks a guest. */
export type SignedInUser = { id: string; is_anonymous?: boolean };
/** An insert, an update, or a database function call (`table` holds the function name). */
export type Write = Query & { op: "insert" | "update" | "rpc" };
type AdminOptions = {
  /** `challenge_date` of the requested challenge; `null` means no such challenge. */
  challengeDate?: string | null;
  /** The `challenge_date` read fails with a database error. */
  challengeReadFails?: boolean;
  /** `finish_game_session` fails with a database error. */
  finishFails?: boolean;
  /** The session insert fails with this error and writes no row. */
  insertError?: { code: string; message: string };
  /** The resume lookup by player and challenge fails with this error. */
  lookupError?: { code: string; message: string };
  /** `snapshot_metadata` of the challenge row; an empty object when omitted. */
  snapshot?: Record<string, unknown>;
  /** Row a parallel start stored before the failed insert; the resume lookup then finds it. */
  storedByParallelStart?: Record<string, unknown> | null;
  /** The challenge timing read (deadline, answer, snapshot) finds no row; the answer read still does. */
  timingMissing?: boolean;
  updateFails?: boolean;
  /** Session updates and `finish_game_session` match no row (another move came first). */
  updateMatchesNoRow?: boolean;
};
/** The tests pin the clock to midday UTC of TODAY, so no date crosses a day boundary. */
export const NOW = new Date("2026-10-04T12:00:00Z");
const TODAY = "2026-10-04";
export const FUTURE_DATE = "2999-01-01";
export const PAST_DATE = "2000-01-01";

/** Rows both clients see: the session found by the resume lookup and the current one. */
type SharedRows = { existing: unknown; session: Record<string, unknown> };

/** An active session of the signed-in player with `attemptsCount` moves made. */
export const makeSession = (attemptsCount: number): Session => ({
  attempts_count: attemptsCount,
  challenge_id: CHALLENGE_ID,
  guesses: [],
  id: SESSION_ID,
  last_guess: null,
  last_nonce: NONCE,
  player_id: USER_ID,
  start_time: "2026-10-03T00:00:00Z",
  status: "active",
});

/** What the actions use from a Supabase client. */
type ClientDouble = {
  auth: { getUser: () => Promise<unknown> };
  from: (table: string) => Record<string, unknown>;
  rpc: (name: string, args: Record<string, unknown>) => Record<string, unknown>;
};

/**
 * Supabase client double. With `writes === null` it is the player's client and any
 * data read or write throws; otherwise every insert, update and function call is
 * recorded in `writes`.
 */
const makeClient = (
  resolve: (query: Query) => Result,
  writes: Write[] | null,
  user?: SignedInUser,
): ClientDouble => {
  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: user ?? { id: USER_ID } },
        error: null,
      }),
    },
    from: (table: string) => {
      if (writes === null) {
        throw new Error(
          `the player's client must not read the data API (${table})`,
        );
      }
      const eqs: Record<string, unknown> = {};
      let columns = "";
      let op = "select";
      let values: Record<string, unknown> = {};
      const chain: Record<string, unknown> = {};
      const settle = async () =>
        await Promise.resolve(resolve({ columns, eqs, op, table, values }));
      const write =
        (kind: "insert" | "update") => (payload: Record<string, unknown>) => {
          op = kind;
          values = payload;
          writes.push({ columns, eqs, op: kind, table, values: payload });
          return chain;
        };
      const forbidden = (kind: string) => () => {
        throw new Error(`unexpected ${kind} on ${table}`);
      };
      chain["select"] = (selected?: string) => {
        if (op === "select") columns = selected ?? "";
        return chain;
      };
      // One session per player and challenge: the player's lookup by player id takes the
      // only row, so it neither orders nor limits.
      const playerLookup = () =>
        table === "game_sessions" &&
        op === "select" &&
        "player_id" in eqs &&
        !("id" in eqs);
      for (const method of ["limit", "order"]) {
        chain[method] = () => {
          if (playerLookup()) forbidden(method)();
          return chain;
        };
      }
      chain["insert"] = write("insert");
      chain["update"] = write("update");
      chain["upsert"] = forbidden("upsert");
      chain["delete"] = forbidden("delete");
      chain["in"] = () => {
        if (op === "select") op = "in";
        return chain;
      };
      chain["eq"] = (column: string, value: unknown) => {
        eqs[column] = value;
        return chain;
      };
      chain["single"] = settle;
      chain["maybeSingle"] = settle;
      // eslint-disable-next-line unicorn/no-thenable -- the chain is awaited directly like a Supabase query
      chain["then"] = async (
        onFulfilled: (value: Result) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) => await settle().then(onFulfilled, onRejected);
      return chain;
    },
    rpc: (name: string, args: Record<string, unknown>) => {
      if (writes === null) {
        throw new Error(`the player's client must not call ${name}`);
      }
      const call: Query = {
        columns: "",
        eqs: {},
        op: "rpc",
        table: name,
        values: args,
      };
      writes.push({ ...call, op: "rpc" });
      return { single: async () => await Promise.resolve(resolve(call)) };
    },
  };
};

/**
 * A session read by id (a move) or by player and challenge (the resume lookup). Like the
 * query's owner filter, it returns a row only when its `player_id` matches.
 */
function readSession(
  db: SharedRows,
  options: AdminOptions,
  eqs: Record<string, unknown>,
): Result {
  const byId = "id" in eqs;
  if (!byId && options.lookupError !== undefined) {
    return { data: null, error: options.lookupError };
  }
  const row = (byId ? db.session : db.existing) as {
    player_id?: unknown;
  } | null;
  if (row !== null && row.player_id === eqs["player_id"]) {
    return { data: row, error: null };
  }
  return byId
    ? { data: null, error: { code: "PGRST116", message: "0 rows" } }
    : { data: null, error: null };
}

/** Columns the availability check of a new session reads from the base table. */
const STARTABLE_COLUMNS = "challenge_date, grace_deadline_at_utc, mode";

/**
 * The availability check reads the challenge date (today unless overridden), grace deadline
 * and mode from the base table. The public view never answers that read, so a check that
 * went back to the view would see no challenge.
 */
function readChallengeDate(options: AdminOptions): Result {
  if (options.challengeReadFails === true) {
    return { data: null, error: STATEMENT_TIMEOUT };
  }
  const challengeDate =
    options.challengeDate === undefined ? TODAY : options.challengeDate;
  return {
    data:
      challengeDate === null
        ? null
        : {
            challenge_date: challengeDate,
            grace_deadline_at_utc: FAR_DEADLINE,
            mode: "daily",
          },
    error: null,
  };
}

/** The public view: no row for a `challenge_date` read, else today's challenge. */
function readPublicChallenge(columns: string): Result {
  if (columns === STARTABLE_COLUMNS) return { data: null, error: null };
  return {
    data: {
      challenge_date: TODAY,
      grace_deadline_at_utc: FAR_DEADLINE,
      id: CHALLENGE_ID,
      mode: "daily",
      snapshot_metadata: {},
    },
    error: null,
  };
}

/** Applies a session insert or update to the shared rows, or returns the configured error. */
function writeSession(
  db: SharedRows,
  options: AdminOptions,
  op: string,
  values: Record<string, unknown>,
): Result {
  if (op !== "insert" && options.updateMatchesNoRow === true) {
    return { data: null, error: { code: "PGRST116", message: "0 rows" } };
  }
  if (
    (op === "update" && options.updateFails === true) ||
    (op === "rpc" && options.finishFails === true)
  ) {
    return { data: null, error: STATEMENT_TIMEOUT };
  }
  if (op === "insert" && options.insertError !== undefined) {
    db.existing = options.storedByParallelStart ?? null;
    return { data: null, error: options.insertError };
  }
  db.session = { ...db.session, ...values };
  if (op === "insert") db.existing = db.session;
  return { data: db.session, error: null };
}

/** The service role reads the catalog and applies session writes to the shared rows. */
function adminResolver(db: SharedRows, options: AdminOptions) {
  return ({ columns, eqs, op, table, values }: Query): Result => {
    switch (table) {
      case "daily_challenges": {
        if (columns === STARTABLE_COLUMNS) return readChallengeDate(options);
        if (columns !== "perfume_id" && options.timingMissing === true) {
          return { data: null, error: null };
        }
        return {
          data: {
            grace_deadline_at_utc: FAR_DEADLINE,
            perfume_id: ANSWER_ID,
            snapshot_metadata: options.snapshot ?? {},
          },
          error: null,
        };
      }
      case "daily_challenges_public": {
        return readPublicChallenge(columns);
      }
      case "finish_game_session": {
        const result = values["p_result"] as Record<string, unknown>;
        return writeSession(db, options, op, {
          attempts_count: result["attempts"],
          guesses: values["p_guesses"],
          last_guess: values["p_last_guess"],
          last_nonce: values["p_new_nonce"],
          status: result["status"],
        });
      }
      case "game_sessions": {
        return op === "select"
          ? readSession(db, options, eqs)
          : writeSession(db, options, op, values);
      }
      case "perfume_assets": {
        return {
          data: Object.fromEntries(
            [1, 2, 3, 4, 5, 6].map((step) => [
              `image_key_step_${step}`,
              `a/${step}.avif`,
            ]),
          ),
          error: null,
        };
      }
      case "perfumes": {
        // The guessed perfume differs from the answer by name, so a guess is a miss, not the
        // same scent in another concentration.
        const guessedRow = { ...PERFUME_ROW, id: GUESS_ID, name: "No 5" };
        if (op === "in") return { data: [guessedRow], error: null };
        return {
          data: eqs["id"] === GUESS_ID ? guessedRow : PERFUME_ROW,
          error: null,
        };
      }
      default: {
        return {
          data: null,
          error: { message: `unexpected read of ${table}` },
        };
      }
    }
  };
}

/**
 * Wires both client doubles to one in-memory session. A new session (`existing`
 * omitted) starts from `session` and takes the inserted values, nonce included.
 */
export const useClients = (setup: {
  admin?: AdminOptions;
  existing?: Session;
  /** Every select the service role answers is recorded here. */
  reads?: Query[];
  session: Session;
  user?: SignedInUser;
}): Write[] => {
  const db: SharedRows = {
    existing: setup.existing ?? null,
    session: setup.session,
  };
  const writes: Write[] = [];
  vi.mocked(createClient).mockResolvedValue(
    makeClient(() => ({ data: null, error: null }), null, setup.user) as never,
  );
  const resolveAdmin = adminResolver(db, setup.admin ?? {});
  vi.mocked(createAdminClient).mockReturnValue(
    makeClient((query) => {
      if (query.op === "select") setup.reads?.push(query);
      return resolveAdmin(query);
    }, writes) as never,
  );
  return writes;
};
