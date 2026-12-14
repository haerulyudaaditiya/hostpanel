import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type BadgeTone = "active" | "pending" | "danger" | "neutral";

const DOT: Record<BadgeTone, string> = {
  active: "bg-status-active",
  pending: "bg-status-pending",
  danger: "bg-status-suspended",
  neutral: "bg-text-muted",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  dot?: boolean;
}

/** Status pill: dot plus text, never colour alone. */
export function Badge({ tone = "neutral", dot = true, className, children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border border-border-hairline bg-surface-inset px-2.5 py-0.5 text-xs font-medium text-text-primary",
        className,
      )}
      {...props}
    >
      {dot ? <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", DOT[tone])} /> : null}
      {children}
    </span>
  );
}

export const StatusPill = Badge;
