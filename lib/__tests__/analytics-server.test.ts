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

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_POSTHOG_HOST: "https://app.posthog.com",
    NEXT_PUBLIC_POSTHOG_KEY: "phc_test_key",
  },
}));

const deployment = vi.hoisted(() => ({ preview: false }));

vi.mock("@/lib/public-env", () => ({
  isPreviewDeployment: () => deployment.preview,
}));

// Import after mocks are in place
import { identifyUser, trackEvent } from "../analytics-server";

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
});
