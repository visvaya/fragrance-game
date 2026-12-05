// Rejects a commit whose author or committer is not the owner, in a checkout that opted in:
//        git config hooks.ownerIdentities "<email> [<email> ...]"
// Without that setting every identity passes, so anyone else can still commit.
// Usage: tsx scripts/check-identity.ts   (pre-commit)
import { execFileSync } from "node:child_process";

import { isMainModule } from "./is-main";

/** The author or committer of the commit being made, as `git var` prints it without the time. */
export type Identity = { ident: string; role: string };

/**
 * E-mails of the `hooks.ownerIdentities` setting.
 * @param setting - Value of the setting; empty when the checkout has not opted in.
 */
export function ownerEmails(setting: string): string[] {
  return setting.split(/[\s,]+/).filter(Boolean);
}

/**
 * One problem per identity whose e-mail is not an owner's; none when no owner is configured.
 * @param identities - Author and committer of the commit.
 * @param owners - Allowed e-mails.
 */
export function identityProblems(
  identities: Identity[],
  owners: string[],
): string[] {
  const allowed = new Set(owners.map((email) => email.toLowerCase()));
  if (allowed.size === 0) return [];
  return identities
    .filter(
      ({ ident }) =>
        !allowed.has(/<([^>]*)>/.exec(ident)?.[1]?.toLowerCase() ?? ""),
    )
    .map(
      ({ ident, role }) =>
        `${role} is "${ident}"; commit with one of the e-mails in git config hooks.ownerIdentities`,
    );
}

const git = (args: string[]): string =>
  execFileSync("git", args, { encoding: "utf8" }).trim();

function configuredSetting(): string {
  try {
    return git(["config", "--get", "hooks.ownerIdentities"]);
  } catch {
    // git config exits with 1 when the setting is missing.
    return "";
  }
}

const currentIdentities = (): Identity[] =>
  [
    { role: "author", variable: "GIT_AUTHOR_IDENT" },
    { role: "committer", variable: "GIT_COMMITTER_IDENT" },
  ].map(({ role, variable }) => ({
    ident: git(["var", variable]).replace(/\s+\d+\s+[+-]\d{4}$/, ""),
    role,
  }));

if (isMainModule(import.meta.url, process.argv[1])) {
  const problems = identityProblems(
    currentIdentities(),
    ownerEmails(configuredSetting()),
  );
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}
