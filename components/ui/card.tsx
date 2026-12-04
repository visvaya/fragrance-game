import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/** A bordered surface for grouped content; extra props go to the root `div`. */
function Card({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex flex-col gap-6 rounded-xl border bg-card py-6 text-card-foreground shadow-sm",
        className,
      )}
      data-slot="card"
      {...props}
    />
  );
}

export { Card };
