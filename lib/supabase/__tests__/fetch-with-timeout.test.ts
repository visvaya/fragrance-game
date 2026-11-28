import { describe, expect, it } from "vitest";

import { fetchWithTimeout } from "../fetch-with-timeout";

/** A fetch that answers after `delayMs`, or rejects with the signal's reason once it aborts. */
function slowFetch(delayMs: number) {
  return async (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(new Response("ok")), delayMs);
      init?.signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        const reason: unknown = init.signal?.reason;
        reject(reason instanceof Error ? reason : new Error("aborted"));
      });
    });
}

describe("fetchWithTimeout", () => {
  it("returns the response when it arrives in time", async () => {
    const response = await fetchWithTimeout(
      200,
      slowFetch(5),
    )("https://db.test");

    expect(await response.text()).toBe("ok");
  });

  it("gives up with a TimeoutError when the server does not answer in time", async () => {
    await expect(
      fetchWithTimeout(20, slowFetch(5000))("https://db.test"),
    ).rejects.toMatchObject({ name: "TimeoutError" });
  });

  it("still stops when the caller aborts first", async () => {
    const controller = new AbortController();
    const request = fetchWithTimeout(5000, slowFetch(5000))("https://db.test", {
      signal: controller.signal,
    });

    controller.abort(new Error("caller gave up"));

    await expect(request).rejects.toThrow("caller gave up");
  });
});
