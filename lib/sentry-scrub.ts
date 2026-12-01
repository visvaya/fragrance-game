import type { ErrorEvent } from "@sentry/nextjs";

import { RATE_LIMIT_MESSAGE_PREFIX } from "@/lib/rate-limit-error";

/** Keys whose values never leave the app: any key containing one of these, in any case. */
const SENSITIVE_KEY_PARTS = ["email", "password", "token", "secret", "key"];

/** Errors the game throws on purpose (anti-replay nonce mismatch, rate limit); not bugs. */
const EXPECTED_ERROR_PREFIXES = ["CONFLICT:", RATE_LIMIT_MESSAGE_PREFIX];

/**
 * Replaces the values of sensitive keys with "[REDACTED]", at any depth of objects and arrays.
 * @param data - Breadcrumb data or any nested value.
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
      return SENSITIVE_KEY_PARTS.some((part) => lowerKey.includes(part))
        ? [key, "[REDACTED]"]
        : [key, redactSensitive(value)];
    }),
  );
}

/**
 * The `beforeSend` of every Sentry runtime: drops expected business errors, redacts sensitive
 * breadcrumb data and removes the user's email and IP address.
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

  return {
    ...event,
    ...(breadcrumbs ? { breadcrumbs } : {}),
    ...(event.user ? { user } : {}),
  };
}
