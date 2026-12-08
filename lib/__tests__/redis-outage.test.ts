// @vitest-environment node
import { createServer, type RequestListener, type Server } from "node:http";

import * as Sentry from "@sentry/nextjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real client against a local server: the mocks of the setup file cannot fail the way it does.
vi.unmock("@upstash/redis");
vi.unmock("@upstash/ratelimit");
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

const SLOWEST_ANSWER_MS = 3000;

/** Answers the first requests as given, the rest as the last one. */
const answering = (...answers: RequestListener[]): RequestListener => {
  const queue = [...answers];
  return (request, response) => {
    const answer = queue.length > 1 ? queue.shift() : queue[0];
    answer?.(request, response);
  };
};
const json =
  (status: number, body: unknown): RequestListener =>
  (_request, response) => {
    response.writeHead(status, { "Content-Type": "application/json" });
    response.end(JSON.stringify(body));
  };
const quotaExceeded = json(400, { error: "ERR max requests limit exceeded" });
/** The limiter's script result: remaining requests (negative: refused) and the limit. */
const limiterAnswers = (remaining: number) =>
  json(200, [{ result: [remaining, 10] }]);
const neverAnswers: RequestListener = vi.fn();
const dropsConnection: RequestListener = (request) => {
  request.socket.destroy();
};

/** Sends the request the given number of times, each after the previous one has finished. */
const inTurn = async (
  times: number,
  request: () => Promise<void>,
): Promise<void> => {
  if (times === 0) return;
  await request();
  await inTurn(times - 1, request);
};

let server: Server;

async function loadWithRedis(listener: RequestListener) {
  server = createServer(listener);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The test server has no port");
  }
  vi.stubEnv("UPSTASH_REDIS_REST_URL", `http://127.0.0.1:${address.port}`);
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "token");
  return import("../redis");
}

describe("checkRateLimit while Redis is down", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockReturnValue();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    server.closeAllConnections();
    server.close();
  });

  it.each([
    ["refuses commands over the plan's quota", quotaExceeded],
    ["never answers", neverAnswers],
    ["drops the connection", dropsConnection],
  ])("lets the move through when Redis %s", async (_case, listener) => {
    const { checkRateLimit } = await loadWithRedis(listener);
    const started = performance.now();

    await expect(
      checkRateLimit("submitGuess", "user-1"),
    ).resolves.toBeUndefined();

    expect(performance.now() - started).toBeLessThan(SLOWEST_ANSWER_MS);
  });

  it("keeps the search limit in memory while Redis refuses", async () => {
    const { checkRateLimit } = await loadWithRedis(quotaExceeded);
    const search = async () =>
      checkRateLimit("autocomplete_anon", "203.0.113.7");

    await inTurn(20, search);

    await expect(search()).rejects.toThrow("Rate limit exceeded");
    await expect(
      checkRateLimit("autocomplete_anon", "198.51.100.1"),
    ).resolves.toBeUndefined();
  });

  it("limits no move in memory while Redis refuses", async () => {
    const { checkRateLimit } = await loadWithRedis(quotaExceeded);

    await inTurn(30, async () => checkRateLimit("submitGuess", "user-1"));

    await expect(
      checkRateLimit("submitGuess", "user-1"),
    ).resolves.toBeUndefined();
  });

  it("reports one outage once", async () => {
    const { checkRateLimit } = await loadWithRedis(quotaExceeded);

    await checkRateLimit("submitGuess", "user-1");
    await checkRateLimit("skipAttempt", "user-1");

    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it("reports the next outage after Redis answered again", async () => {
    const { checkRateLimit } = await loadWithRedis(
      answering(quotaExceeded, limiterAnswers(5), quotaExceeded),
    );

    await checkRateLimit("submitGuess", "user-1");
    await checkRateLimit("submitGuess", "user-1");
    await checkRateLimit("submitGuess", "user-1");

    expect(Sentry.captureException).toHaveBeenCalledTimes(2);
  });

  it("does not take a refusal from memory for an answer of Redis", async () => {
    const { checkRateLimit } = await loadWithRedis(
      answering(limiterAnswers(-1), quotaExceeded),
    );
    const blocked = async () => checkRateLimit("submitGuess", "blocked-user");
    await expect(blocked()).rejects.toThrow("Rate limit exceeded");
    await checkRateLimit("submitGuess", "user-1");
    await expect(blocked()).rejects.toThrow("Rate limit exceeded");

    await checkRateLimit("submitGuess", "user-1");

    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it("keeps player ids and addresses out of the report", async () => {
    const { checkRateLimit } = await loadWithRedis(quotaExceeded);

    await checkRateLimit("autocomplete_anon", "203.0.113.7");

    const reported = JSON.stringify([
      vi
        .mocked(Sentry.captureException)
        .mock.calls.map(([error, hint]) => [
          String(error),
          error instanceof Error ? String(error.cause) : "",
          hint,
        ]),
      vi.mocked(console.error).mock.calls,
    ]);
    expect(reported).toContain("max requests limit exceeded");
    expect(reported).not.toContain("203.0.113.7");
  });

  it("sends Redis neither the address nor the player id it counts", async () => {
    const bodies: string[] = [];
    const recording: RequestListener = (request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        bodies.push(Buffer.concat(chunks).toString("utf8"));
        limiterAnswers(5)(request, response);
      });
    };
    const { checkRateLimit } = await loadWithRedis(recording);
    const playerId = "5f0c7a52-3c1e-4a8e-9a55-0d6f2a9f4b11";

    await checkRateLimit("autocomplete_anon", "203.0.113.7");
    await checkRateLimit("submitGuess", playerId);

    expect(bodies.length).toBeGreaterThan(0);
    expect(bodies.join("\n")).not.toContain("203.0.113.7");
    expect(bodies.join("\n")).not.toContain(playerId);
  });
});
