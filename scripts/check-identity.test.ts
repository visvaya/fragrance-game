import { describe, expect, it } from "vitest";

import { identityProblems, ownerEmails } from "./check-identity";

const OWNER = "owner@example.com";
const identities = (author: string, committer: string) => [
  { ident: author, role: "author" },
  { ident: committer, role: "committer" },
];

describe("ownerEmails", () => {
  it("splits the configured value on spaces and commas", () => {
    expect(
      ownerEmails(" a@example.com, b@example.com  c@example.com\n"),
    ).toEqual(["a@example.com", "b@example.com", "c@example.com"]);
  });

  it("is empty when the checkout has not opted in", () => {
    expect(ownerEmails("")).toEqual([]);
  });
});

describe("identityProblems", () => {
  it("accepts any identity when no owner e-mail is configured", () => {
    expect(
      identityProblems(
        identities("Bot <bot@example.com>", "Bot <bot@example.com>"),
        [],
      ),
    ).toEqual([]);
  });

  it("accepts the owner's e-mail in any letter case", () => {
    const owner = `Owner <${OWNER.toUpperCase()}>`;

    expect(identityProblems(identities(owner, owner), [OWNER])).toEqual([]);
  });

  it("names each role whose e-mail is not the owner's", () => {
    const problems = identityProblems(
      identities(`Owner <${OWNER}>`, "Bot <bot@example.com>"),
      [OWNER],
    );

    expect(problems).toEqual([
      'committer is "Bot <bot@example.com>"; commit with one of the e-mails in git config hooks.ownerIdentities',
    ]);
  });

  it("rejects an identity without an e-mail", () => {
    expect(
      identityProblems(identities("Owner", `Owner <${OWNER}>`), [OWNER]),
    ).toHaveLength(1);
  });
});
