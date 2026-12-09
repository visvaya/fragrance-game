import { NextRequest } from "next/server";

import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  captureException,
  captureMessage,
  queries,
  resolveQuery,
  revalidateTag,
} = vi.hoisted(() => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  queries: [] as { calls: unknown[][]; table: string }[],
  resolveQuery: vi.fn(),
  revalidateTag: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ env: { CRON_SECRET: "test-cron-secret" } }));
vi.mock("next/cache", () => ({ revalidateTag }));
vi.mock("@sentry/nextjs", () => ({ captureException, captureMessage }));

/**
 * A chainable query builder that records every call; awaiting it asks
 * `resolveQuery(table, calls)` for the response.
 */
function makeQuery(table: string, calls: unknown[][] = []): unknown {
  const query = { calls, table };
  queries.push(query);
  const builder: unknown = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "then") {
          return async (
            onFulfilled: (value: unknown) => unknown,
            onRejected: (reason: unknown) => unknown,
          ) =>
            Promise.resolve(resolveQuery(table, query.calls)).then(
              onFulfilled,
              onRejected,
            );
        }
        return (...args: unknown[]) => {
          query.calls.push([prop, ...args]);
          return builder;
        };
      },
    },
  );
  return builder;
}

vi.mock("@/lib/supabase/server", () => ({
  createAdminClient: () => ({
    from: (table: string) => makeQuery(table),
    rpc: (fn: string, args: unknown) => makeQuery(fn, [["rpc", args]]),
  }),
}));

import { GET } from "../route";

const PERFUME_ID = "11111111-1111-4111-8111-111111111111";
const PICK = "choose_daily_perfume";
const FREEZE = "freeze_closed_puzzle_stats";
const PICKED = {
  perfume_id: PERFUME_ID,
  unused_for_a_year: 30,
  xsolve_score: 0.42,
};

const firstSelect = (calls: unknown[][]): unknown =>
  calls.find(([method]) => method === "select")?.[1];
const isInsert = (calls: unknown[][]): boolean =>
  calls.some(([method]) => method === "insert");

/** Responses of a healthy database where no challenge exists yet. */
function healthyResponse(table: string, calls: unknown[][]): unknown {
  if (table === PICK) return { data: PICKED, error: null };
  if (table === FREEZE) return { data: 3, error: null };
  if (isInsert(calls)) return { data: { id: "new-challenge" }, error: null };
  return firstSelect(calls) === "id, challenge_number, perfume_id"
    ? { data: null, error: null }
    : { data: { challenge_number: 7 }, error: null };
}

const callCron = async () =>
  GET(
    new NextRequest("http://localhost:3000/api/cron/generate-daily", {
      headers: { Authorization: "Bearer test-cron-secret" },
    }),
  );

const inserted = () =>
  queries.filter((query) => isInsert(query.calls)).map((query) => query.table);
const insertedRows = () =>
  queries.flatMap((query) =>
    query.calls.filter(([method]) => method === "insert").map(([, row]) => row),
  );
const pickArgs = () =>
  queries
    .filter((query) => query.table === PICK)
    .map((query) => query.calls[0]?.[1]);

describe("generate-daily cron failures", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queries.length = 0;
    resolveQuery.mockImplementation(healthyResponse);
    // The route logs each step.
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  it("creates the missing challenges from a healthy database", async () => {
    const response = await callCron();

    expect(response.status).toBe(200);
    expect(inserted()).toEqual(["daily_challenges", "daily_challenges"]);
    expect(captureException).not.toHaveBeenCalled();
  });

  it("freezes the statistics of closed puzzles after creating the challenges", async () => {
    const response = await callCron();

    expect(await response.json()).toMatchObject({ frozenPuzzles: 3 });
    expect(queries.filter((query) => query.table === FREEZE)).toHaveLength(1);
  });

  it("reports a failed freeze without failing the run or the puzzles", async () => {
    resolveQuery.mockImplementation((table: string, calls: unknown[][]) =>
      table === FREEZE
        ? { data: null, error: { message: "lock timeout" } }
        : healthyResponse(table, calls),
    );

    const response = await callCron();

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ frozenPuzzles: null });
    expect(inserted()).toEqual(["daily_challenges", "daily_challenges"]);
    expect(captureException).toHaveBeenCalledOnce();
  });

  it("stores the difficulty the puzzle was published with", async () => {
    await callCron();

    expect(insertedRows()).toEqual([
      expect.objectContaining({
        perfume_id: PERFUME_ID,
        snapshot_metadata: { xsolve: 0.42 },
      }),
      expect.objectContaining({ snapshot_metadata: { xsolve: 0.42 } }),
    ]);
  });

  it("dates and stamps both puzzles from one reading of the clock", async () => {
    vi.useFakeTimers({
      now: new Date("2026-03-10T23:59:59.900Z"),
      toFake: ["Date"],
    });
    // The run crosses midnight while the database answers.
    resolveQuery.mockImplementation((table: string, calls: unknown[][]) => {
      vi.setSystemTime(new Date("2026-03-11T00:00:05Z"));
      return healthyResponse(table, calls);
    });

    try {
      await callCron();

      expect(pickArgs()).toEqual([
        { puzzle_date: "2026-03-10" },
        { puzzle_date: "2026-03-11" },
      ]);
      const seedHash = `auto-${Date.parse("2026-03-10T23:59:59.900Z")}`;
      expect(insertedRows()).toEqual([
        expect.objectContaining({
          challenge_date: "2026-03-10",
          grace_deadline_at_utc: "2026-03-10T23:59:59.999Z",
          seed_hash: seedHash,
        }),
        expect.objectContaining({
          challenge_date: "2026-03-11",
          grace_deadline_at_utc: "2026-03-11T23:59:59.999Z",
          seed_hash: seedHash,
        }),
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("warns once when fewer than 30 perfumes have rested for a year", async () => {
    const stocks = [30, 29];
    resolveQuery.mockImplementation((table: string, calls: unknown[][]) =>
      table === PICK
        ? {
            data: { ...PICKED, unused_for_a_year: stocks.shift() },
            error: null,
          }
        : healthyResponse(table, calls),
    );

    const response = await callCron();

    expect(response.status).toBe(200);
    expect(captureMessage).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      extra: { unused_for_a_year: 29 },
      fingerprint: ["generate-daily-low-stock"],
      level: "warning",
      tags: { cron: "generate-daily" },
    });
  });

  it("does not warn when 30 perfumes have rested for a year", async () => {
    await callCron();

    expect(captureMessage).not.toHaveBeenCalled();
  });

  it("does not warn when both puzzles already exist", async () => {
    resolveQuery.mockImplementation(() => ({
      data: { challenge_number: 7, id: "existing", perfume_id: PERFUME_ID },
      error: null,
    }));

    const response = await callCron();

    expect(response.status).toBe(200);
    expect(pickArgs()).toEqual([]);
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it("fails without inserting when no perfume is eligible", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    resolveQuery.mockImplementation((table: string, calls: unknown[][]) =>
      table === PICK
        ? { data: null, error: null }
        : healthyResponse(table, calls),
    );

    const response = await callCron();

    expect(response.status).toBe(500);
    expect(pickArgs()).toHaveLength(1);
    expect(inserted()).toEqual([]);
    expect(captureException).toHaveBeenCalledOnce();
  });

  it("fails and reports when the existing-challenge lookup errors", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    resolveQuery.mockImplementation((table: string, calls: unknown[][]) =>
      firstSelect(calls) === "id, challenge_number, perfume_id"
        ? { data: null, error: { message: "connection reset" } }
        : healthyResponse(table, calls),
    );

    const response = await callCron();

    expect(response.status).toBe(500);
    expect(inserted()).toEqual([]);
    expect(captureException).toHaveBeenCalledOnce();
  });

  it("fails instead of picking at random when the perfume pick errors", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    resolveQuery.mockImplementation((table: string, calls: unknown[][]) =>
      table === PICK
        ? { data: null, error: { message: "timeout" } }
        : healthyResponse(table, calls),
    );

    const response = await callCron();

    expect(response.status).toBe(500);
    expect(inserted()).toEqual([]);
    expect(captureException).toHaveBeenCalledOnce();
  });

  it("fails instead of numbering from 1 when the challenge number lookup errors", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    resolveQuery.mockImplementation((table: string, calls: unknown[][]) =>
      firstSelect(calls) === "challenge_number"
        ? { data: null, error: { message: "timeout" } }
        : healthyResponse(table, calls),
    );

    const response = await callCron();

    expect(response.status).toBe(500);
    expect(inserted()).toEqual([]);
    expect(captureException).toHaveBeenCalledOnce();
  });

  it("numbers the first puzzle of an empty table 1", async () => {
    resolveQuery.mockImplementation((table: string, calls: unknown[][]) =>
      firstSelect(calls) === "challenge_number"
        ? { data: null, error: null }
        : healthyResponse(table, calls),
    );

    const response = await callCron();

    expect(response.status).toBe(200);
    expect(insertedRows()[0]).toMatchObject({ challenge_number: 1 });
  });

  it("refreshes the cached puzzle when tomorrow fails after today was saved", async () => {
    vi.spyOn(console, "error").mockReturnValue(undefined);
    resolveQuery.mockImplementation((table: string, calls: unknown[][]) =>
      table === PICK && inserted().length > 0
        ? { data: null, error: { message: "timeout" } }
        : healthyResponse(table, calls),
    );

    const response = await callCron();

    expect(response.status).toBe(500);
    expect(inserted()).toEqual(["daily_challenges"]);
    expect(revalidateTag).toHaveBeenCalledWith("daily-challenge", {});
  });
});
