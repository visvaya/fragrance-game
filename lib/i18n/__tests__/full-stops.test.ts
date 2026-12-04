import { describe, expect, it } from "vitest";

import enMessages from "@/messages/en.json";
import plMessages from "@/messages/pl.json";

import { strings } from "./message-strings";

/**
 * Punctuation rule (owner, 2026-12-02): a toast of one sentence has no full stop, a message of
 * two or more sentences has full stops, and sentences in dialogs and other running text end with
 * one. Only what the catalogue structure allows is checked; which keys are toasts is decided by
 * their names below.
 */

/** Namespaces that hold only toast texts. */
const TOAST_PREFIXES = ["Auth.errors.", "GameActions."];
/** Names of the results that toasts report, such as `success`, `revokeError` or `successDescription`. */
const TOAST_NAME =
  /(?:^|\.)(?:success|error|failed|successDescription|\w+Error|\w+Success)$/;
/** Toasts whose names follow neither rule. */
const TOAST_KEYS = new Set([
  "Footer.comingSoon",
  "Header.comingSoon",
  "Header.signedOut",
  "PuzzleDay.changedNotice",
  "PuzzleDay.changedNoticeResumable",
]);
const isToastKey = (key: string) =>
  TOAST_KEYS.has(key) ||
  TOAST_PREFIXES.some((prefix) => key.startsWith(prefix)) ||
  TOAST_NAME.test(key);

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

  it("recognises the toasts of the game", () => {
    const toasts = entries.map(([key]) => key).filter((key) => isToastKey(key));
    expect(toasts).toEqual(
      expect.arrayContaining([
        "Auth.errors.invalid_credentials",
        "Auth.forgotPassword.successDescription",
        "Auth.login.failed",
        "GameActions.rateLimitError",
        "Migration.success",
        "Sessions.revokeSuccess",
      ]),
    );
  });

  it("leaves the full stop off a toast of one sentence", () => {
    const withStop = entries
      .filter(([key]) => isToastKey(key))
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
