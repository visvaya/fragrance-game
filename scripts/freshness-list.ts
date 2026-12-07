// The list of versioned items in .github/freshness.json: its types and the parser that turns the
// raw JSON into them, with one error message per invalid entry.
const MECHANISMS = ["dependabot", "check-latest", "job", "manual"] as const;
const SOURCES = ["github", "npm", "pypi"] as const;

export type Source = (typeof SOURCES)[number];
type Mechanism = (typeof MECHANISMS)[number];

/**
 * A job check: the Node floor, a pin read from a file and compared with one release source, or a
 * release line read from a file and compared with its end of support on endoflife.date.
 */
export type JobCheck =
  | { readonly kind: "nodeFloor" }
  | {
      readonly file: string;
      readonly kind: "eol";
      readonly pattern: string;
      readonly product: string;
    }
  | {
      readonly file: string;
      readonly kind: "pin";
      readonly packageName: string;
      readonly pattern: string;
      readonly source: Source;
    };

/** One versioned item of the list after parsing. */
export type FreshnessItem =
  | {
      readonly check: JobCheck;
      readonly howToBump: string;
      readonly mechanism: "job";
      readonly name: string;
    }
  | {
      readonly mechanism: Exclude<Mechanism, "job">;
      readonly name: string;
      readonly where: string;
    };

/** The parsed freshness list. */
export type FreshnessList = {
  readonly items: readonly FreshnessItem[];
  readonly minimumReleaseAgeDays: number;
};

/** Whether a value is a plain JSON object (not null, not an array). */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const textField = (
  record: Record<string, unknown>,
  key: string,
): string | undefined => {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
};

const isMechanism = (value: unknown): value is Mechanism =>
  MECHANISMS.some((mechanism) => mechanism === value);

const jobCheck = (check: Record<string, unknown>): JobCheck | undefined => {
  if (check["nodeFloor"] === true) return { kind: "nodeFloor" };
  const file = textField(check, "file");
  const pattern = textField(check, "pattern");
  const product = textField(check, "eol");
  const sources = SOURCES.filter((key) => typeof check[key] === "string");
  const [source] = sources;
  if (file === undefined || pattern === undefined) return undefined;
  if (product !== undefined)
    return sources.length === 0
      ? { file, kind: "eol", pattern, product }
      : undefined;
  if (source === undefined || sources.length !== 1) return undefined;
  return {
    file,
    kind: "pin",
    packageName: textField(check, source) ?? "",
    pattern,
    source,
  };
};

type ParsedItem = {
  readonly errors: readonly string[];
  readonly item?: FreshnessItem;
};

const parseJobItem = (
  record: Record<string, unknown>,
  label: string,
): ParsedItem => {
  const rawCheck = isRecord(record["check"]) ? record["check"] : {};
  const check = jobCheck(rawCheck);
  const howToBump = textField(record, "howToBump");
  const isPin =
    typeof rawCheck["file"] === "string" &&
    typeof rawCheck["pattern"] === "string";
  const errors = [
    ...(check === undefined
      ? [
          `${label}: a job check needs nodeFloor: true, or file, pattern and one of github, npm, pypi or eol`,
        ]
      : []),
    ...(isPin && howToBump === undefined
      ? [`${label}: howToBump is missing`]
      : []),
  ];
  const name = textField(record, "name");
  return errors.length > 0 || check === undefined || name === undefined
    ? { errors }
    : {
        errors,
        item: { check, howToBump: howToBump ?? "", mechanism: "job", name },
      };
};

const parseItem = (raw: unknown, index: number): ParsedItem => {
  const record = isRecord(raw) ? raw : {};
  const name = textField(record, "name");
  const label = name ?? `item ${index + 1}`;
  const mechanism = record["mechanism"];
  const where = textField(record, "where");
  const errors = [
    ...(name === undefined ? [`${label}: name is missing`] : []),
    ...(isMechanism(mechanism)
      ? []
      : [`${label}: mechanism must be one of ${MECHANISMS.join(", ")}`]),
    ...(mechanism !== "job" && where === undefined
      ? [`${label}: where must say which configuration keeps it current`]
      : []),
  ];
  if (mechanism === "job") {
    const job = parseJobItem(record, label);
    return { ...job, errors: [...errors, ...job.errors] };
  }
  return errors.length > 0 ||
    !isMechanism(mechanism) ||
    mechanism === "job" ||
    name === undefined ||
    where === undefined
    ? { errors }
    : { errors, item: { mechanism, name, where } };
};

/**
 * Parses the list at the boundary.
 * @param raw - The parsed JSON of the freshness list.
 */
export function parseList(
  raw: unknown,
):
  | { error: readonly string[]; ok: false }
  | { ok: true; value: FreshnessList } {
  const record = isRecord(raw) ? raw : {};
  const minimumReleaseAgeDays = record["minimumReleaseAgeDays"] ?? 7;
  const validAge =
    typeof minimumReleaseAgeDays === "number" &&
    Number.isInteger(minimumReleaseAgeDays) &&
    minimumReleaseAgeDays >= 0;
  const rawItems: readonly unknown[] = Array.isArray(record["items"])
    ? (record["items"] as unknown[])
    : [];
  const parsed = rawItems.map((item, index) => parseItem(item, index));
  const errors = [
    ...(validAge
      ? []
      : ["minimumReleaseAgeDays must be a whole number of days"]),
    ...(rawItems.length === 0
      ? ["items must list every versioned item of the project"]
      : []),
    ...parsed.flatMap((result) => result.errors),
  ];
  const items = parsed.flatMap((result) =>
    result.item === undefined ? [] : [result.item],
  );
  return errors.length > 0 || typeof minimumReleaseAgeDays !== "number"
    ? { error: errors, ok: false }
    : { ok: true, value: { items, minimumReleaseAgeDays } };
}
