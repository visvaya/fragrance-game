import { describe, expect, it } from "vitest";

import enMessages from "@/messages/en.json";
import plMessages from "@/messages/pl.json";

import { strings } from "./message-strings";

/**
 * Punctuation rule (owner, 2026-12-02): a toast of one sentence has no full stop, a message of
 * two or more sentences has full stops, and sentences in dialogs and other running text end with
 * one. Only what the catalogue structure allows is checked; which keys are toasts is listed here.
 */

/** Keys shown as a toast (title or description); keep in step with the `toast.*` calls. */
const TOAST_KEYS = [
  "Auth.errorWatcher.authError",
  "Auth.errorWatcher.linkNotExchanged",
  "Auth.errorWatcher.unknownError",
  "Auth.forgotPassword.captchaError",
  "Auth.forgotPassword.error",
  "Auth.forgotPassword.success",
  "Auth.forgotPassword.successDescription",
  "Auth.login.captchaError",
  "Auth.login.error",
  "Auth.login.failed",
  "Auth.login.success",
  "Auth.register.captchaError",
  "Auth.register.success",
  "Auth.register.successDescription",
  "Auth.register.unexpectedError",
  "Auth.resetPassword.error",
  "Auth.resetPassword.success",
  "Auth.resetPassword.successDescription",
  "Auth.setPassword.error",
  "Auth.setPassword.success",
  "Auth.setPassword.successDescription",
  "Footer.comingSoon",
  "GameActions.networkError",
  "GameActions.rateLimitError",
  "Header.comingSoon",
  "Header.signedOut",
  "Migration.declineError",
  "Migration.error",
  "Migration.success",
  "PuzzleDay.changedNotice",
  "PuzzleDay.changedNoticeResumable",
  "Sessions.fetchError",
  "Sessions.revokeError",
  "Sessions.revokeSuccess",
];

/** A sentence end inside the text: a stop, question or exclamation mark before a capital letter. */
const SENTENCE_BREAK = /[.!?…](?=\s+\p{Lu})/u;
const hasSeveralSentences = (text: string) => SENTENCE_BREAK.test(text);
/** A full stop, not the end of an ellipsis ("Loading..."). */
const endsWithFullStop = (text: string) =>
  text.endsWith(".") && !text.endsWith("..");

const catalogues = [
  ["English", enMessages],
  ["Polish", plMessages],
] as const;

describe.each(catalogues)("%s messages", (_name, messages) => {
  const entries = strings(messages);

  it("ends every message of several sentences with a stop, question or exclamation mark", () => {
    const missing = entries
      .filter(([, text]) => hasSeveralSentences(text))
      .filter(([, text]) => !/[.!?…]$/.test(text))
      .map(([key]) => key);
    expect(missing).toEqual([]);
  });

  it("lists only existing toast keys", () => {
    const keys = new Set(entries.map(([key]) => key));
    expect(TOAST_KEYS.filter((key) => !keys.has(key))).toEqual([]);
  });

  it("leaves the full stop off a toast of one sentence", () => {
    const withStop = entries
      .filter(([key]) => TOAST_KEYS.includes(key))
      .filter(([, text]) => !hasSeveralSentences(text))
      .filter(([, text]) => endsWithFullStop(text))
      .map(([key]) => key);
    expect(withStop).toEqual([]);
  });
});

describe("full stops in both languages", () => {
  it("ends the same messages with a full stop in English and Polish", () => {
    const polish = new Map(strings(plMessages));
    const differing = strings(enMessages)
      .filter(([key, text]) => {
        const other = polish.get(key);
        return (
          other !== undefined &&
          endsWithFullStop(text) !== endsWithFullStop(other)
        );
      })
      .map(([key]) => key);
    expect(differing).toEqual([]);
  });
});
