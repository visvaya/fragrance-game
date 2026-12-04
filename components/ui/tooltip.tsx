"use client";

import type { ComponentProps } from "react";

import * as TooltipPrimitive from "@radix-ui/react-tooltip";

import { cn } from "@/lib/utils";

/** Radix tooltip provider; tooltips open after `delayDuration` ms, 0 by default. */
function TooltipProvider({
  delayDuration = 0,
  ...props
}: ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  );
}

/** Radix tooltip root; holds the open state of one tooltip. */
function Tooltip({ ...props }: ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

/** Element that shows the tooltip on hover or focus. */
function TooltipTrigger({
  ...props
}: ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

/** Tooltip bubble with an arrow, rendered in a portal; `sideOffset` is its gap from the trigger in px. */
function TooltipContent({
  children,
  className,
  sideOffset = 6,
  ...props
}: ComponentProps<typeof TooltipPrimitive.Content>) {
  const tooltipClassName = cn(
    // eslint-disable-next-line better-tailwindcss/no-unknown-classes -- glass-panel is a custom CSS design token defined in globals.css
    "glass-panel z-50 overflow-hidden rounded-md px-3 py-1.5 text-xs text-foreground duration-300 animate-in fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
    className,
  );
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        className={tooltipClassName}
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
