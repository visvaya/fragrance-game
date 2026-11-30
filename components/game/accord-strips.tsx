import { useTranslations } from "next-intl";

/** Accords with a translation and a `--accord-<key>` color. */
const ACCORD_KEYS = [
  "animal",
  "aquatic",
  "chypre",
  "citrus",
  "creamy",
  "earthy",
  "floral",
  "fougere",
  "fresh",
  "fruity",
  "gourmand",
  "green",
  "leathery",
  "oriental",
  "powdery",
  "resinous",
  "smoky",
  "spicy",
  "sweet",
  "synthetic",
  "woody",
] as const;

type AccordKey = (typeof ACCORD_KEYS)[number];

/** The key of an accord name from the catalogue ("Fougère" is "fougere"); undefined for an unlisted one. */
function accordKeyOf(accord: string): AccordKey | undefined {
  const plain = accord.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();
  return ACCORD_KEYS.find((key) => key === plain);
}

// Geometry in units of the 400 x 400 view box.
const BOTTOM_Y = 352;
const LONGEST_STRIP = 290;
const LENGTH_STEP = 20;
const STRIP_WIDTH = 56;
const STRIP_PITCH = 64;
const FIRST_STRIP_X = 44;
const FAN_DEGREES = 2;
const MIDDLE_RANK = 2;
/** Share of the strip that the scent colors. */
const DIPPED_SHARE = 0.62;

type StripProperties = Readonly<{
  fill: string;
  /** Null while the accord is hidden. */
  label: string | null;
  rank: number;
}>;

function Strip({ fill, label, rank }: StripProperties) {
  const length = LONGEST_STRIP - rank * LENGTH_STEP;
  const dipped = length * DIPPED_SHARE;
  const x = FIRST_STRIP_X + rank * STRIP_PITCH;
  const center = x + STRIP_WIDTH / 2;
  return (
    <g
      transform={`rotate(${(rank - MIDDLE_RANK) * FAN_DEGREES} ${center} ${BOTTOM_Y + 10})`}
    >
      <rect
        fill="var(--strip-paper)"
        height={length}
        rx={3}
        stroke="var(--strip-line)"
        width={STRIP_WIDTH}
        x={x}
        y={BOTTOM_Y - length}
      />
      {label === null ? (
        <>
          <rect
            fill="none"
            height={dipped - 10}
            rx={3}
            stroke="var(--strip-line)"
            strokeDasharray="4 5"
            width={STRIP_WIDTH - 16}
            x={x + 8}
            y={BOTTOM_Y - dipped}
          />
          <text
            className="font-sans font-semibold"
            fill="var(--strip-ink)"
            fillOpacity={0.7}
            fontSize={18}
            textAnchor="middle"
            x={center}
            y={BOTTOM_Y - 30}
          >
            ?
          </text>
        </>
      ) : (
        <>
          <rect
            fill={fill}
            height={dipped - 1}
            rx={3}
            width={STRIP_WIDTH - 2}
            x={x + 1}
            y={BOTTOM_Y - dipped}
          />
          <text
            className="font-hand font-semibold"
            fill="var(--strip-ink)"
            fontSize={26}
            transform={`translate(${center + 8} ${BOTTOM_Y - 18}) rotate(-90)`}
          >
            {label}
          </text>
        </>
      )}
    </g>
  );
}

/**
 * Main accords as perfume test strips, strongest and longest first; a hidden accord is an
 * undipped strip with a question mark.
 */
export function AccordStrips({
  accords,
}: Readonly<{ accords: readonly (string | null)[] }>) {
  const t = useTranslations("RevealImage");
  const strips = accords.map((accord) => {
    const key = accord === null ? undefined : accordKeyOf(accord);
    return {
      fill: key ? `var(--accord-${key})` : "var(--strip-line)",
      label: key ? t(`accords.${key}`) : accord,
    };
  });
  const spoken = strips
    .map(({ label }) => label ?? t("accordHidden"))
    .join(", ");

  return (
    <svg
      aria-label={t("accordsAlt", { accords: spoken })}
      className="block size-full"
      role="img"
      viewBox="0 0 400 400"
    >
      {strips.map((strip, rank) => (
        // eslint-disable-next-line react/no-array-index-key -- the rank is the identity: hidden accords have no other
        <Strip key={rank} {...strip} rank={rank} />
      ))}
    </svg>
  );
}
