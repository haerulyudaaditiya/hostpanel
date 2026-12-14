import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import type { ComponentPropsWithoutRef } from "react";
import { cn } from "@/lib/utils";

export const TooltipProvider = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;

export function TooltipContent({
  className,
  sideOffset = 6,
  ...props
}: ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        sideOffset={sideOffset}
        className={cn(
          "popover-content z-50 rounded-md border border-border-hairline bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground shadow-sm origin-[var(--radix-tooltip-content-transform-origin)]",
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  );
}
