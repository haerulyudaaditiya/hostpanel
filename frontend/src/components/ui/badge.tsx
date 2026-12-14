import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type BadgeTone = "active" | "pending" | "danger" | "neutral";

const PILL_TONE: Record<BadgeTone, string> = {
  active:
    "border-[#1E8E6E]/20 bg-[#E3F5EE] text-[#18634E] dark:border-border-hairline dark:bg-surface-inset dark:text-text-primary",
  pending:
    "border-[#9A6214]/20 bg-[#FEF3DC] text-[#85520D] dark:border-border-hairline dark:bg-surface-inset dark:text-text-primary",
  danger:
    "border-[#C62F36]/20 bg-[#FDECEC] text-[#A8242B] dark:border-border-hairline dark:bg-surface-inset dark:text-text-primary",
  neutral: "border-border-hairline bg-surface-inset text-text-secondary",
};

const DOT: Record<BadgeTone, string> = {
  active: "bg-[#1E8E6E] dark:bg-status-active",
  pending: "bg-[#B7791F] dark:bg-status-pending",
  danger: "bg-[#C62F36] dark:bg-status-suspended",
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
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
        PILL_TONE[tone],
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
