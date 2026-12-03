import { useTranslations } from "next-intl";

import type { DifficultyLevel } from "@/lib/game/scoring";

/**
 * Star rating and label of the answer's difficulty.
 * @param root0
 * @param root0.level - Star level, 1 (beginner) to 5 (expert).
 */
export function DifficultyDisplay({
  level,
}: Readonly<{ level: DifficultyLevel }>) {
  const t = useTranslations("Difficulty");
  const labels = {
    1: t("beginner"),
    2: t("easy"),
    3: t("medium"),
    4: t("hard"),
    5: t("expert"),
  };

  return (
    <div className="flex items-center justify-center gap-2">
      <span className="text-xs tracking-wide text-muted-foreground uppercase">
        {t("label")}
      </span>
      <div className="flex text-sm text-amber-500">
        {Array.from({ length: 5 }, (_, i) => (
          <span
            className={i < level ? "opacity-100" : "opacity-20"}
            key={`star-${i}`}
          >
            ★
          </span>
        ))}
      </div>
      <span className="text-xs font-semibold text-foreground/80">
        {labels[level]}
      </span>
    </div>
  );
}
