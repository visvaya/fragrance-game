// @vitest-environment node
import { createServer, type RequestListener, type Server } from "node:http";

import * as Sentry from "@sentry/nextjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real client against a local server: the mocks of the setup file cannot fail the way it does.
vi.unmock("@upstash/redis");
vi.unmock("@upstash/ratelimit");
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

const SLOWEST_ANSWER_MS = 3000;

const quotaExceeded: RequestListener = (_request, response) => {
  response.writeHead(400, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ error: "ERR max requests limit exceeded" }));
};
const neverAnswers: RequestListener = vi.fn();
const dropsConnection: RequestListener = (request) => {
  request.socket.destroy();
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

  it("reports one outage once", async () => {
    const { checkRateLimit } = await loadWithRedis(quotaExceeded);

    await checkRateLimit("submitGuess", "user-1");
    await checkRateLimit("skipAttempt", "user-1");

    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });
});
