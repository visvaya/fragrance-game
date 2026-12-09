import "server-only";

import { after } from "next/server";

import * as Sentry from "@sentry/nextjs";
import { PostHog } from "posthog-node";
import * as z from "zod";

import { env } from "@/lib/env";
import { isPreviewDeployment } from "@/lib/public-env";

/** What PostHog answers to a bulk person deletion; other fields are ignored. */
const bulkDeleteResponseSchema = z.looseObject({
  // PostHog answers 202 even when it could not delete some persons.
  deletion_errors: z.array(z.unknown()).max(0).optional(),
  persons_found: z.number(),
  persons_queued_for_deletion: z.number(),
});

// Initialize PostHog client
// Leveraging singleton pattern by module caching in Node.js
let posthogClient: PostHog | null = null;

const POSTHOG_REQUEST_TIMEOUT_MS = 2000;
/**
 * Longest one event keeps the function busy after the response: two 2 s attempts and the
 * wait between them. A `Retry-After` header can stretch that wait to 30 s; past the budget
 * the send is abandoned and the event is lost.
 */
const POSTHOG_SEND_BUDGET_MS = 4500;

/** Waits for a send at most `POSTHOG_SEND_BUDGET_MS`, so a throttled PostHog cannot hold the function. */
async function withinSendBudget(
  send: Promise<unknown> | undefined,
): Promise<void> {
  const cancel = new AbortController();
  const deadline = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, POSTHOG_SEND_BUDGET_MS);
    cancel.signal.addEventListener("abort", () => clearTimeout(timer), {
      once: true,
    });
  });
  try {
    await Promise.race([send, deadline]);
  } finally {
    cancel.abort();
  }
}

/** The shared client, or null on a preview deployment, whose test games stay out of analytics. */
function getPostHogClient(): PostHog | null {
  if (isPreviewDeployment()) return null;
  // eslint-disable-next-line fp/no-mutation -- necessary for singleton pattern
  posthogClient ??= new PostHog(env.NEXT_PUBLIC_POSTHOG_KEY, {
    // Analytics must not hold a function open: fail fast. A lost event is retried once
    // (after about 100 ms, or what `Retry-After` asks, capped by the send budget), other
    // requests not at all.
    captureMaxRetries: 1,
    fetchRetryCount: 0,
    requestTimeout: POSTHOG_REQUEST_TIMEOUT_MS,
    ...(env.NEXT_PUBLIC_POSTHOG_HOST
      ? { host: env.NEXT_PUBLIC_POSTHOG_HOST }
      : {}),
  });
  return posthogClient;
}

/**
 * Tracks a server-side analytics event via posthog-node, after the response is sent
 * (`after()`, so a slow PostHog never delays a move or a page). Must run inside a request.
 * Uses captureImmediate() so the singleton client stays alive across multiple
 * calls within the same serverless invocation – preventing silent event loss
 * when trackEvent/identifyUser are called sequentially.
 */
export function trackEvent(
  eventName: string,
  properties?: Record<string, unknown>,
  distinctId = "anon_user",
): void {
  after(async () => {
    try {
      await withinSendBudget(
        getPostHogClient()?.captureImmediate({
          distinctId,
          event: eventName,
          ...(properties ? { properties } : {}),
        }),
      );
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Unknown error";
      console.error(
        "Failed to track event (sanitized):",
        errorMessage.replaceAll("\n", " "),
      );
    }
  });
}

/**
 * Identifies a user in PostHog with optional properties, after the response is sent.
 * Uses identifyImmediate() to keep the client alive for subsequent calls.
 */
export function identifyUser(
  distinctId: string,
  properties?: Record<string, unknown>,
): void {
  after(async () => {
    try {
      await withinSendBudget(
        getPostHogClient()?.identifyImmediate({
          distinctId,
          properties: properties ?? {},
        }),
      );
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Unknown error";
      console.error(
        "Failed to identify user (sanitized):",
        errorMessage.replaceAll("\n", " "),
      );
    }
  });
}

/** Asks PostHog's private API to delete the person; reports a refusal or an odd answer to Sentry. */
async function requestPersonDeletion(
  distinctId: string,
  projectId: string,
  apiKey: string,
): Promise<void> {
  // The private API lives on the app host, not on the ingestion host.
  const host = env.NEXT_PUBLIC_POSTHOG_UI_HOST ?? "https://eu.posthog.com";
  // eslint-disable-next-line no-restricted-globals -- PostHog's private REST API; posthog-node has no call for it
  const response = await fetch(
    `${host}/api/projects/${projectId}/persons/bulk_delete/`,
    {
      body: JSON.stringify({
        delete_events: true,
        delete_recordings: true,
        distinct_ids: [distinctId],
      }),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      method: "POST",
      signal: AbortSignal.timeout(POSTHOG_SEND_BUDGET_MS),
    },
  );
  const answer = response.ok
    ? bulkDeleteResponseSchema.safeParse(await response.json())
    : null;
  if (!answer?.success) {
    Sentry.captureException(new Error("PostHog person deletion failed"), {
      extra: { distinctId, status: response.status },
    });
  }
}

/**
 * Deletes a player's person, events and recordings from PostHog, after the response is sent.
 * Needs a personal API key and the project id; without them the deletion is reported to Sentry
 * (the id is the pseudonymous user id Sentry already holds) so it can be finished by hand.
 * Preview deployments send no analytics, so they have nothing to delete.
 * @param distinctId - The PostHog distinct id of the player, their user id.
 */
export function deleteAnalyticsPerson(distinctId: string): void {
  if (isPreviewDeployment()) return;
  after(async () => {
    const apiKey = env.POSTHOG_PERSONAL_API_KEY;
    const projectId = env.POSTHOG_PROJECT_ID;
    if (!apiKey || !projectId) {
      Sentry.captureMessage("PostHog person deletion skipped: no API key", {
        extra: { distinctId },
        level: "warning",
      });
      return;
    }
    try {
      await requestPersonDeletion(distinctId, projectId, apiKey);
    } catch (error) {
      Sentry.captureException(error, { extra: { distinctId } });
    }
  });
}
