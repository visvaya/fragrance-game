// Run with: pnpm exec vitest run scripts/check-freshness.test.ts
import assert from "node:assert/strict";
import { it } from "vitest";
import {
  checkItems,
  engineFloor,
  formatReport,
  newestEligible,
  nodeFloorResult,
  parseVersion,
  readPin,
  type FetchJson,
} from "./check-freshness";
import { eolResult } from "./freshness-eol";
import { parseList, type FreshnessList } from "./freshness-list";

const NOW = Date.parse("2026-11-15T12:00:00Z");
const daysAgo = (days: number): string =>
  new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString();

it("a stable version is read from a version or a tag; pre-releases are not versions", () => {
  assert.deepEqual(parseVersion("v8.30.1"), [8, 30, 1]);
  assert.deepEqual(parseVersion("rust-v1.2.3"), [1, 2, 3]);
  assert.deepEqual(parseVersion("12.21.0"), [12, 21, 0]);
  assert.equal(parseVersion("2.0.0-rc.1"), undefined);
  assert.equal(parseVersion("nightly"), undefined);
  assert.equal(parseVersion(undefined), undefined);
});

it("the newest eligible release skips releases younger than the release age", () => {
  const releases = [
    { publishedAt: daysAgo(30), version: "v1.9.0" },
    { publishedAt: daysAgo(8), version: "v1.10.0" },
    { publishedAt: daysAgo(2), version: "v1.11.0" },
    { publishedAt: daysAgo(20), version: "v2.0.0-beta.1" },
  ];
  assert.deepEqual(
    newestEligible(releases, { minAgeDays: 7, nowMs: NOW }),
    [1, 10, 0],
  );
  assert.deepEqual(
    newestEligible(releases, { minAgeDays: 0, nowMs: NOW }),
    [1, 11, 0],
  );
  assert.equal(
    newestEligible(releases, { minAgeDays: 60, nowMs: NOW }),
    undefined,
  );
});

it("a pin is read through the first capture group, and a lost pattern reads as undefined", () => {
  const workflow =
    'env:\n  GITLEAKS_VERSION: "8.30.1"\n  GITLEAKS_SHA256: abc\n';
  assert.deepEqual(
    readPin(workflow, 'GITLEAKS_VERSION:[ "]*([0-9.]+)'),
    [8, 30, 1],
  );
  assert.equal(
    readPin(workflow, 'ACTIONLINT_VERSION:[ "]*([0-9.]+)'),
    undefined,
  );
  assert.deepEqual(
    readPin(
      '{ "packageManager": "pnpm@12.14.0" }',
      '"packageManager": "pnpm@([0-9.]+)"',
    ),
    [12, 14, 0],
  );
});

it("the engines floor is the first full version of the range", () => {
  assert.deepEqual(engineFloor("^26.12.1"), [26, 12, 1]);
  assert.deepEqual(engineFloor(">=26.13.1 <27"), [26, 13, 1]);
  assert.equal(engineFloor(">=26"), undefined);
});

const NODE_INDEX = [
  { security: false, version: "v27.0.0" },
  { security: true, version: "v26.13.1" },
  { security: false, version: "v26.13.0" },
  { security: true, version: "v26.12.1" },
  { security: true, version: "v24.22.1" },
];

it("a floor below the newest security release of the .nvmrc line is outdated", () => {
  const result = nodeFloorResult({
    engines: "^26.12.1",
    index: NODE_INDEX,
    nvmrc: "26\n",
  });
  assert.equal(result.status, "outdated");
  assert.match(result.text, /set engines.node to \^26\.13\.1 /);
});

it("the suggested range keeps the operator the project uses", () => {
  const result = nodeFloorResult({
    engines: ">=26.12.1",
    index: NODE_INDEX,
    nvmrc: "26",
  });
  assert.match(result.text, /set engines.node to >=26\.13\.1 /);
});

it("a floor at the newest security release, or a line without one, is current", () => {
  assert.equal(
    nodeFloorResult({ engines: "^26.13.1", index: NODE_INDEX, nvmrc: "26" })
      .status,
    "ok",
  );
  assert.equal(
    nodeFloorResult({ engines: "^28.0.0", index: NODE_INDEX, nvmrc: "v28" })
      .status,
    "ok",
  );
});

it("a floor that cannot be read is reported, not passed", () => {
  assert.equal(
    nodeFloorResult({ engines: "^26.13.1", index: NODE_INDEX, nvmrc: "lts/*" })
      .status,
    "unreadable",
  );
  assert.equal(
    nodeFloorResult({ engines: ">=26", index: NODE_INDEX, nvmrc: "26" }).status,
    "unreadable",
  );
});

const LIST = {
  items: [
    { mechanism: "dependabot", name: "npm dependencies", where: "npm, /" },
    {
      mechanism: "check-latest",
      name: "Node patch",
      where: ".nvmrc line, setup-node check-latest",
    },
    { check: { nodeFloor: true }, mechanism: "job", name: "Node floor" },
    {
      check: {
        file: "package.json",
        npm: "pnpm",
        pattern: '"packageManager": "pnpm@([0-9.]+)"',
      },
      howToBump: "set packageManager to the new version and run pnpm install",
      mechanism: "job",
      name: "pnpm",
    },
    {
      check: {
        file: ".github/workflows/security.yml",
        github: "gitleaks/gitleaks",
        pattern: 'GITLEAKS_VERSION:[ "]*([0-9.]+)',
      },
      howToBump: "update GITLEAKS_VERSION and GITLEAKS_SHA256",
      mechanism: "job",
      name: "gitleaks",
    },
    {
      check: {
        file: ".github/zizmor-requirements.txt",
        pattern: "zizmor==([0-9.]+)",
        pypi: "zizmor",
      },
      howToBump: "update the version and the hashes in the requirements line",
      mechanism: "job",
      name: "zizmor",
    },
    {
      check: { eol: "nodejs", file: ".nvmrc", pattern: "^ *v?([0-9]+)" },
      howToBump: "move .nvmrc to the newest LTS line",
      mechanism: "job",
      name: "Node line",
    },
  ],
  minimumReleaseAgeDays: 7,
};

// endoflife.date lists releases newest first.
const NODE_LINES = [
  { eolFrom: "2029-06-01", isEol: false, isLts: false, name: "27" },
  { eolFrom: "2029-04-30", isEol: false, isLts: true, name: "26" },
  { eolFrom: "2026-06-01", isEol: true, isLts: false, name: "25" },
  { eolFrom: "2027-04-30", isEol: false, isLts: true, name: "24" },
  { eolFrom: "2026-04-30", isEol: true, isLts: true, name: "22" },
];
const DEBIAN_LINES = [
  { codename: "Trixie", eolFrom: null, isLts: false, name: "13" },
  { codename: "Bookworm", eolFrom: "2026-07-11", isLts: false, name: "12" },
];
const CLAMAV_LINES = [
  { eolFrom: "2028-01-01", isLts: true, name: "1.5" },
  { eolFrom: "2027-08-15", isLts: true, name: "1.4" },
];

it("a supported line far from its end is current", () => {
  assert.deepEqual(eolResult({ cycle: "26", lines: NODE_LINES, nowMs: NOW }), {
    status: "ok",
    text: "line 26 supported until 2029-04-30",
  });
});

it("a line within a year of its end is outdated only when a newer line of its kind exists", () => {
  const near = eolResult({ cycle: "24", lines: NODE_LINES, nowMs: NOW });
  assert.equal(near.status, "outdated");
  assert.match(near.text, /support ends 2027-04-30, newest supported 26/);
  // 27 is still supported then, but a regular line is no move for an LTS project.
  const newestLts = eolResult({
    cycle: "26",
    lines: NODE_LINES,
    nowMs: Date.parse("2028-12-01T00:00:00Z"),
  });
  assert.equal(newestLts.status, "ok");
  assert.match(newestLts.text, /no newer supported LTS line yet/);
  // A newer line that has already ended is no move either.
  const regular = eolResult({
    cycle: "2",
    lines: [
      { eolFrom: "2026-01-01", isEol: true, isLts: false, name: "3" },
      { eolFrom: "2027-01-01", isEol: false, isLts: false, name: "2" },
    ],
    nowMs: NOW,
  });
  assert.equal(regular.status, "ok");
  assert.match(regular.text, /no newer supported line yet/);
});

it("an end date that cannot be read is reported, not passed", () => {
  assert.equal(
    eolResult({
      cycle: "2",
      lines: [{ eolFrom: "soon", isLts: false, name: "2" }],
      nowMs: NOW,
    }).status,
    "unreadable",
  );
});

it("a line out of support is outdated; codenames and versions inside a line are found", () => {
  assert.equal(
    eolResult({ cycle: "22", lines: NODE_LINES, nowMs: NOW }).status,
    "outdated",
  );
  const bookworm = eolResult({
    cycle: "bookworm",
    lines: DEBIAN_LINES,
    nowMs: NOW,
  });
  assert.equal(bookworm.status, "outdated");
  assert.match(bookworm.text, /line 12 out of support since 2026-07-11/);
  assert.match(
    eolResult({ cycle: "1.4.6", lines: CLAMAV_LINES, nowMs: NOW }).text,
    /line 1\.4 support ends 2027-08-15, newest supported 1\.5/,
  );
  assert.match(
    eolResult({ cycle: "trixie", lines: DEBIAN_LINES, nowMs: NOW }).text,
    /no announced end date/,
  );
});

it("a line that cannot be read or is not listed is reported, not passed", () => {
  assert.equal(
    eolResult({ cycle: undefined, lines: NODE_LINES, nowMs: NOW }).status,
    "unreadable",
  );
  assert.equal(
    eolResult({ cycle: "19", lines: NODE_LINES, nowMs: NOW }).status,
    "unreadable",
  );
});

it("a valid list parses; every item needs a mechanism and every non-job item says where", () => {
  assert.equal(parseList(LIST).ok, true);
  const broken = parseList({
    items: [
      { mechanism: "renovate", name: "a" },
      { mechanism: "dependabot", name: "b" },
      { check: { file: "x", pattern: "(1)" }, mechanism: "job", name: "c" },
      {
        check: { file: "x", npm: "d", pattern: "(1)" },
        mechanism: "job",
        name: "d",
      },
      {
        check: { eol: "nodejs", file: "x", npm: "e", pattern: "(1)" },
        howToBump: "move",
        mechanism: "job",
        name: "e",
      },
      {
        check: { eol: "nodejs", file: "x", pattern: "(1)" },
        mechanism: "job",
        name: "f",
      },
    ],
  });
  assert.equal(broken.ok, false);
  assert.deepEqual(broken.error, [
    "a: mechanism must be one of dependabot, check-latest, job, manual",
    "a: where must say which configuration keeps it current",
    "b: where must say which configuration keeps it current",
    "c: a job check needs nodeFloor: true, or file, pattern and one of github, npm, pypi or eol",
    "c: howToBump is missing",
    "d: howToBump is missing",
    "e: a job check needs nodeFloor: true, or file, pattern and one of github, npm, pypi or eol",
    "f: howToBump is missing",
  ]);
  assert.equal(parseList({ items: [] }).ok, false);
});

const FILES: Record<string, string> = {
  ".github/workflows/security.yml": "env:\n  GITLEAKS_VERSION: 8.30.1\n",
  ".github/zizmor-requirements.txt": "zizmor==1.30.0 --hash=sha256:abc\n",
  ".nvmrc": "26\n",
  "package.json": JSON.stringify(
    { engines: { node: "^26.13.1" }, packageManager: "pnpm@12.14.0" },
    null,
    2,
  ),
};
const RESPONSES: Record<string, unknown> = {
  "https://api.github.com/repos/gitleaks/gitleaks/releases?per_page=100": [
    {
      draft: false,
      prerelease: false,
      published_at: daysAgo(50),
      tag_name: "v8.30.1",
    },
    {
      draft: false,
      prerelease: false,
      published_at: daysAgo(3),
      tag_name: "v8.31.0",
    },
  ],
  "https://endoflife.date/api/v1/products/nodejs": {
    result: { releases: NODE_LINES },
  },
  "https://nodejs.org/dist/index.json": NODE_INDEX,
  "https://pypi.org/pypi/zizmor/json": {
    releases: {
      "1.30.0": [{ upload_time_iso_8601: daysAgo(60) }],
      "1.31.0": [{ upload_time_iso_8601: daysAgo(20) }],
      "1.32.0": [{ upload_time_iso_8601: daysAgo(15), yanked: true }],
      "1.33.0": [],
    },
  },
  "https://registry.npmjs.org/pnpm": {
    time: {
      "12.14.0": daysAgo(40),
      "12.21.0": daysAgo(10),
      "13.0.0": daysAgo(1),
    },
    versions: { "12.14.0": {}, "12.21.0": {}, "13.0.0": {} },
  },
};

const readFixture = (file: string): string => {
  const content = FILES[file];
  if (content === undefined)
    throw Object.assign(new Error(`ENOENT: ${file}`), { code: "ENOENT" });
  return content;
};
const fetchFixture: FetchJson = async (url, schema) =>
  schema.parse(await Promise.resolve(RESPONSES[url]));
const parsedList = (): FreshnessList => {
  const list = parseList(LIST);
  if (!list.ok) throw new Error(list.error.join("; "));
  return list.value;
};

it("only job items are checked, with the release age applied to pins", async () => {
  const results = await checkItems({
    fetchJson: fetchFixture,
    list: parsedList(),
    nowMs: NOW,
    readText: readFixture,
  });
  assert.deepEqual(
    results.map(({ name, status }) => [name, status]),
    [
      ["Node floor", "ok"],
      ["pnpm", "outdated"],
      ["gitleaks", "ok"],
      ["zizmor", "outdated"],
      ["Node line", "ok"],
    ],
  );
  assert.equal(results[4]?.text, "line 26 supported until 2029-04-30");
  assert.match(results[3]?.text ?? "", /pinned 1\.30\.0, latest 1\.31\.0/);
  assert.match(
    results[1]?.text ?? "",
    /pinned 12\.14\.0, latest 12\.21\.0: set packageManager/,
  );
});

it("the Node floor reads .node-version when the repository has no .nvmrc", async () => {
  const list = parsedList();
  const results = await checkItems({
    fetchJson: fetchFixture,
    // The line item reads .nvmrc by its own pattern; this test is about the floor only.
    list: {
      ...list,
      items: list.items.filter((item) => item.name !== "Node line"),
    },
    nowMs: NOW,
    readText: (file) =>
      readFixture(
        file === ".node-version"
          ? ".nvmrc"
          : file === ".nvmrc"
            ? ".missing"
            : file,
      ),
  });
  assert.equal(results[0]?.status, "ok");
});

it("the report fails on any item that is not current and names it", () => {
  const report = formatReport([
    { name: "gitleaks", status: "ok", text: "pinned 8.30.1, latest 8.30.1" },
    {
      name: "pnpm",
      status: "outdated",
      text: "pinned 12.14.0, latest 12.21.0: bump",
    },
  ]);
  assert.equal(report.exitCode, 1);
  assert.equal(
    report.text,
    "gitleaks: pinned 8.30.1, latest 8.30.1\npnpm: OUTDATED, pinned 12.14.0, latest 12.21.0: bump\n",
  );
  assert.equal(
    formatReport([{ name: "x", status: "ok", text: "fine" }]).exitCode,
    0,
  );
});

it("a network failure propagates so the caller exits with 2", async () => {
  await assert.rejects(
    checkItems({
      fetchJson: async () => {
        await Promise.resolve();
        throw new Error("503 from api");
      },
      list: parsedList(),
      nowMs: NOW,
      readText: readFixture,
    }),
    /503/,
  );
});

it("pre-releases without a hyphen (PyPI rc, alpha, beta) are not stable", () => {
  assert.equal(parseVersion("1.33.0rc1"), undefined);
  assert.equal(parseVersion("2.0.0b2"), undefined);
  assert.equal(parseVersion("1.32.0")?.join("."), "1.32.0");
});

it("the floor of a range is its lowest lower bound, whatever the order", () => {
  assert.equal(engineFloor("<27.0.0 >=26.12.1")?.join("."), "26.12.1");
  assert.equal(engineFloor(">= 26.12.1 < 27")?.join("."), "26.12.1");
  assert.equal(engineFloor(">=26.13.1 >=26.12.1")?.join("."), "26.13.1");
  assert.equal(engineFloor("26.12.1 - 26.14.0")?.join("."), "26.12.1");
  assert.equal(engineFloor("^24.12.0 || ^26.12.1")?.join("."), "24.12.0");
  assert.equal(engineFloor("26"), undefined);
  // An alternative without a full version leaves the floor unknown instead of being skipped.
  assert.equal(engineFloor("^26.13.1 || 24"), undefined);
});
