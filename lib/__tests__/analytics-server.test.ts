import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockCaptureImmediate, mockIdentifyImmediate, MockPostHog } = vi.hoisted(
  () => {
    const _mockCaptureImmediate = vi.fn().mockResolvedValue(undefined);
    const _mockIdentifyImmediate = vi.fn().mockResolvedValue(undefined);
    // Must use regular function (not arrow) so `new PostHog()` is constructable
    const _MockPostHog = vi.fn(function MockPostHogCtor(this: any) {
      this.captureImmediate = _mockCaptureImmediate;
      this.identifyImmediate = _mockIdentifyImmediate;
    });
    return {
      mockCaptureImmediate: _mockCaptureImmediate,
      mockIdentifyImmediate: _mockIdentifyImmediate,
      MockPostHog: _MockPostHog,
    };
  },
);

vi.mock("posthog-node", () => ({ PostHog: MockPostHog }));

// after() only runs inside a request, so the test keeps its callbacks and runs them on demand.
const afterCallbacks = vi.hoisted(() => [] as (() => Promise<void>)[]);

vi.mock("next/server", () => ({
  after: (callback: () => Promise<void>) => afterCallbacks.push(callback),
}));

const runAfterCallbacks = async () =>
  Promise.all(afterCallbacks.splice(0).map(async (callback) => callback()));

type MockEnv = {
  NEXT_PUBLIC_POSTHOG_HOST: string;
  NEXT_PUBLIC_POSTHOG_KEY: string;
  NEXT_PUBLIC_POSTHOG_UI_HOST?: string;
  POSTHOG_PERSONAL_API_KEY?: string;
  POSTHOG_PROJECT_ID?: string;
};

const mockEnv = vi.hoisted((): MockEnv => ({
  NEXT_PUBLIC_POSTHOG_HOST: "https://app.posthog.com",
  NEXT_PUBLIC_POSTHOG_KEY: "phc_test_key",
  NEXT_PUBLIC_POSTHOG_UI_HOST: "https://eu.posthog.com",
  POSTHOG_PERSONAL_API_KEY: "phx_secret",
  POSTHOG_PROJECT_ID: "12345",
}));

vi.mock("@/lib/env", () => ({ env: mockEnv }));

const { mockCaptureException, mockCaptureMessage } = vi.hoisted(() => ({
  mockCaptureException: vi.fn(),
  mockCaptureMessage: vi.fn(),
}));

vi.mock("@sentry/nextjs", () => ({
  captureException: mockCaptureException,
  captureMessage: mockCaptureMessage,
}));

const deployment = vi.hoisted(() => ({ preview: false }));

vi.mock("@/lib/public-env", () => ({
  isPreviewDeployment: () => deployment.preview,
}));

// Import after mocks are in place
import {
  deleteAnalyticsPerson,
  identifyUser,
  trackEvent,
} from "../analytics-server";

describe("analytics-server", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    afterCallbacks.length = 0;
    // Restore default successful implementations
    mockCaptureImmediate.mockResolvedValue(undefined);
    mockIdentifyImmediate.mockResolvedValue(undefined);
    deployment.preview = false;
  });

  it("sends nothing from a preview deployment, so test games stay out of the analytics", async () => {
    deployment.preview = true;

    trackEvent("game_started", { mode: "daily" }, "user-1");
    identifyUser("user-1");
    await runAfterCallbacks();

    expect(mockCaptureImmediate).not.toHaveBeenCalled();
    expect(mockIdentifyImmediate).not.toHaveBeenCalled();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates the client to fail fast and retry an event once, so a slow PostHog cannot hold the function open", async () => {
    vi.resetModules();
    const fresh = await import("../analytics-server");

    fresh.trackEvent("game_started");
    await runAfterCallbacks();

    expect(MockPostHog).toHaveBeenCalledWith(
      "phc_test_key",
      expect.objectContaining({
        captureMaxRetries: 1,
        fetchRetryCount: 0,
        requestTimeout: 2000,
      }),
    );
  });

  it("clears the budget timer when the send settles first", async () => {
    vi.useFakeTimers();
    try {
      mockCaptureImmediate.mockResolvedValue(undefined);
      trackEvent("game_started");
      await runAfterCallbacks();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops waiting for a send after 4.5 s, so a throttled PostHog cannot hold the function", async () => {
    vi.useFakeTimers();
    try {
      mockCaptureImmediate.mockReturnValue(new Promise(vi.fn()));
      mockIdentifyImmediate.mockReturnValue(new Promise(vi.fn()));
      trackEvent("game_started");
      identifyUser("user-1");
      const settled = vi.fn();
      void runAfterCallbacks().then(settled);

      await vi.advanceTimersByTimeAsync(4499);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  describe("trackEvent", () => {
    it("returns before the event is sent and sends it once the response is done", () => {
      mockCaptureImmediate.mockReturnValue(new Promise(vi.fn()));

      trackEvent("game_started", { mode: "daily" }, "user-1");

      expect(afterCallbacks).toHaveLength(1);
      expect(mockCaptureImmediate).not.toHaveBeenCalled();

      void runAfterCallbacks();

      expect(mockCaptureImmediate).toHaveBeenCalledWith({
        distinctId: "user-1",
        event: "game_started",
        properties: { mode: "daily" },
      });
    });

    it("calls captureImmediate with event name and properties", async () => {
      const props = { attempt: 2, perfumeId: "abc-123" };

      trackEvent("game_guess", props, "user-xyz");
      await runAfterCallbacks();

      expect(mockCaptureImmediate).toHaveBeenCalledWith({
        distinctId: "user-xyz",
        event: "game_guess",
        properties: props,
      });
    });

    it("uses anon_user as default distinctId", async () => {
      trackEvent("page_view");
      await runAfterCallbacks();

      expect(mockCaptureImmediate).toHaveBeenCalledWith(
        expect.objectContaining({ distinctId: "anon_user" }),
      );
    });

    it("passes custom distinctId when provided", async () => {
      trackEvent("game_won", {}, "custom-user-id");
      await runAfterCallbacks();

      expect(mockCaptureImmediate).toHaveBeenCalledWith(
        expect.objectContaining({ distinctId: "custom-user-id" }),
      );
    });

    it("does not throw when captureImmediate rejects with Error", async () => {
      mockCaptureImmediate.mockRejectedValueOnce(
        new Error("PostHog network timeout"),
      );
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {
        /* no-op */
      });

      trackEvent("game_lost");
      await expect(runAfterCallbacks()).resolves.toEqual([undefined]);

      expect(consoleSpy).toHaveBeenCalledWith(
        "Failed to track event (sanitized):",
        "PostHog network timeout",
      );
    });

    it("handles non-Error rejection with 'Unknown error' message", async () => {
      mockCaptureImmediate.mockRejectedValueOnce("string rejection");
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {
        /* no-op */
      });

      trackEvent("game_start");
      await expect(runAfterCallbacks()).resolves.toEqual([undefined]);

      expect(consoleSpy).toHaveBeenCalledWith(
        "Failed to track event (sanitized):",
        "Unknown error",
      );
    });
  });

  describe("identifyUser", () => {
    it("calls identifyImmediate with distinctId and properties", async () => {
      const props = { email: "test@example.com", plan: "free" };

      identifyUser("user-abc", props);
      await runAfterCallbacks();

      expect(mockIdentifyImmediate).toHaveBeenCalledWith({
        distinctId: "user-abc",
        properties: props,
      });
    });

    it("passes empty object as properties when none provided", async () => {
      identifyUser("user-abc");
      await runAfterCallbacks();

      expect(mockIdentifyImmediate).toHaveBeenCalledWith({
        distinctId: "user-abc",
        properties: {},
      });
    });

    it("does not throw when identifyImmediate rejects with Error", async () => {
      mockIdentifyImmediate.mockRejectedValueOnce(
        new Error("PostHog connection refused"),
      );
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {
        /* no-op */
      });

      identifyUser("user-xyz");
      await expect(runAfterCallbacks()).resolves.toEqual([undefined]);

      expect(consoleSpy).toHaveBeenCalledWith(
        "Failed to identify user (sanitized):",
        "PostHog connection refused",
      );
    });

    it("handles non-Error rejection with 'Unknown error' message", async () => {
      mockIdentifyImmediate.mockRejectedValueOnce(42);
      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {
        /* no-op */
      });

      identifyUser("user-xyz");
      await expect(runAfterCallbacks()).resolves.toEqual([undefined]);

      expect(consoleSpy).toHaveBeenCalledWith(
        "Failed to identify user (sanitized):",
        "Unknown error",
      );
    });
  });

  describe("singleton client", () => {
    it("reuses the same PostHog instance across multiple calls", async () => {
      // The module is already loaded – PostHog was constructed once on first call.
      // Each subsequent call must NOT construct a new instance.
      const callsBefore = MockPostHog.mock.calls.length;

      trackEvent("event-a");
      trackEvent("event-b");
      identifyUser("user-1");
      await runAfterCallbacks();

      // No additional constructor calls after the singleton was created
      expect(MockPostHog.mock.calls).toHaveLength(callsBefore);
    });
  });

  describe("deleteAnalyticsPerson", () => {
    const mockFetch = vi.fn();

    beforeEach(() => {
      mockEnv.POSTHOG_PERSONAL_API_KEY = "phx_secret";
      mockEnv.POSTHOG_PROJECT_ID = "12345";
      mockEnv.NEXT_PUBLIC_POSTHOG_UI_HOST = "https://eu.posthog.com";
      mockFetch.mockReset();
      mockFetch.mockResolvedValue(
        Response.json(
          { persons_found: 1, persons_queued_for_deletion: 1 },
          { status: 202 },
        ),
      );
      vi.stubGlobal("fetch", mockFetch);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("asks PostHog to delete the person with their events and recordings, after the response", async () => {
      deleteAnalyticsPerson("user-1");
      expect(mockFetch).not.toHaveBeenCalled();
      await runAfterCallbacks();

      expect(mockFetch).toHaveBeenCalledOnce();
      const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(
        "https://eu.posthog.com/api/projects/12345/persons/bulk_delete/",
      );
      expect(init.method).toBe("POST");
      expect(init.headers).toMatchObject({
        Authorization: "Bearer phx_secret",
        "Content-Type": "application/json",
      });
      expect(JSON.parse(init.body as string)).toEqual({
        delete_events: true,
        delete_recordings: true,
        distinct_ids: ["user-1"],
      });
      expect(mockCaptureException).not.toHaveBeenCalled();
    });

    it("uses the EU app host when none is configured", async () => {
      delete mockEnv.NEXT_PUBLIC_POSTHOG_UI_HOST;
      deleteAnalyticsPerson("user-1");
      await runAfterCallbacks();

      expect(mockFetch.mock.calls[0]?.[0]).toBe(
        "https://eu.posthog.com/api/projects/12345/persons/bulk_delete/",
      );
    });

    it.each(["POSTHOG_PERSONAL_API_KEY", "POSTHOG_PROJECT_ID"])(
      "reports the skipped deletion to Sentry, with the id to finish it by hand, when %s is missing",
      async (name) => {
        Reflect.deleteProperty(mockEnv, name);
        deleteAnalyticsPerson("user-1");
        await runAfterCallbacks();

        expect(mockFetch).not.toHaveBeenCalled();
        expect(mockCaptureMessage).toHaveBeenCalledWith(
          "PostHog person deletion skipped: no API key",
          { extra: { distinctId: "user-1" }, level: "warning" },
        );
      },
    );

    it("reports an error response to Sentry without the key", async () => {
      mockFetch.mockResolvedValue(new Response("denied", { status: 403 }));
      deleteAnalyticsPerson("user-1");
      await runAfterCallbacks();

      expect(mockCaptureException).toHaveBeenCalledOnce();
      const [error, context] = mockCaptureException.mock.calls[0] as [
        Error,
        { extra: unknown },
      ];
      expect(context.extra).toEqual({ distinctId: "user-1", status: 403 });
      expect(JSON.stringify([error.message, context])).not.toContain(
        "phx_secret",
      );
    });

    it("reports a response of an unexpected shape to Sentry", async () => {
      mockFetch.mockResolvedValue(
        Response.json({ persons_found: "many" }, { status: 202 }),
      );
      deleteAnalyticsPerson("user-1");
      await runAfterCallbacks();

      expect(mockCaptureException).toHaveBeenCalledOnce();
    });

    it("reports persons PostHog could not delete, though it answered 202", async () => {
      mockFetch.mockResolvedValue(
        Response.json(
          {
            deletion_errors: [{ distinct_id: "user-1" }],
            persons_found: 1,
            persons_queued_for_deletion: 0,
          },
          { status: 202 },
        ),
      );
      deleteAnalyticsPerson("user-1");
      await runAfterCallbacks();

      expect(mockCaptureException).toHaveBeenCalledOnce();
      const [error, context] = mockCaptureException.mock.calls[0] as [
        Error,
        { extra: unknown },
      ];
      expect(context.extra).toEqual({ distinctId: "user-1", status: 202 });
      expect(JSON.stringify([error.message, context])).not.toContain(
        "phx_secret",
      );
    });

    it("reports a request that timed out", async () => {
      const timeout = new DOMException(
        "The operation timed out.",
        "TimeoutError",
      );
      mockFetch.mockRejectedValue(timeout);
      deleteAnalyticsPerson("user-1");
      await runAfterCallbacks();

      expect(mockCaptureException).toHaveBeenCalledExactlyOnceWith(timeout, {
        extra: { distinctId: "user-1" },
      });
    });

    it("reports a failed request to Sentry instead of throwing", async () => {
      mockFetch.mockRejectedValue(new Error("network down"));
      deleteAnalyticsPerson("user-1");
      await expect(runAfterCallbacks()).resolves.toEqual([undefined]);

      expect(mockCaptureException).toHaveBeenCalledOnce();
    });

    it("does nothing on a preview deployment", async () => {
      deployment.preview = true;
      deleteAnalyticsPerson("user-1");
      await runAfterCallbacks();

      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockCaptureMessage).not.toHaveBeenCalled();
    });
  });
});
