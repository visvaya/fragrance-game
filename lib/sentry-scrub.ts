import type { ErrorEvent } from "@sentry/nextjs";

import { RATE_LIMIT_MESSAGE_PREFIX } from "@/lib/rate-limit-error";

/** Keys whose values never leave the app: any key containing one of these, in any case. */
const SENSITIVE_KEY_PARTS = ["email", "password", "token", "secret", "key"];

/** Errors the game throws on purpose (anti-replay nonce mismatch, rate limit); not bugs. */
const EXPECTED_ERROR_PREFIXES = ["CONFLICT:", RATE_LIMIT_MESSAGE_PREFIX];

/** Breadcrumb data keys that hold an address. */
const URL_KEYS = new Set(["from", "to", "url"]);

/** An address without its fragment, which can carry login tokens from an e-mail link. */
const withoutFragment = (url: string): string => url.split("#", 1)[0] ?? url;

/**
 * Replaces the values of sensitive keys with "[REDACTED]", at any depth of objects and arrays.
 * @param data - Breadcrumb data or any nested value.
 * @internal
 */
export function redactSensitive(data: unknown): unknown {
  if (Array.isArray(data)) return data.map((item) => redactSensitive(item));
  if (data !== null && typeof data === "object") return redactRecord(data);
  return data;
}

/** Redacts one object level: sensitive keys are replaced, other values are redacted in turn. */
function redactRecord(record: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).map(([key, value]): [string, unknown] => {
      const lowerKey = key.toLowerCase();
      if (SENSITIVE_KEY_PARTS.some((part) => lowerKey.includes(part))) {
        return [key, "[REDACTED]"];
      }
      return URL_KEYS.has(lowerKey) && typeof value === "string"
        ? [key, withoutFragment(value)]
        : [key, redactSensitive(value)];
    }),
  );
}

/**
 * The `beforeSend` of every Sentry runtime: drops expected business errors, redacts sensitive
 * breadcrumb data, cuts address fragments and removes the user's email and IP address.
 * @param event - Event about to be sent.
 * @returns The event to send, or null to drop it.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent | null {
  const message = event.exception?.values?.[0]?.value ?? "";
  if (EXPECTED_ERROR_PREFIXES.some((prefix) => message.startsWith(prefix))) {
    return null;
  }

  const breadcrumbs = event.breadcrumbs?.map((crumb) =>
    crumb.data
      ? {
          ...crumb,
          data: redactRecord(crumb.data),
        }
      : crumb,
  );
  const { email: _email, ip_address: _ipAddress, ...user } = event.user ?? {};

  const requestUrl = event.request?.url;

  return {
    ...event,
    ...(breadcrumbs ? { breadcrumbs } : {}),
    ...(requestUrl === undefined
      ? {}
      : { request: { ...event.request, url: withoutFragment(requestUrl) } }),
    ...(event.user ? { user } : {}),
  };
}
