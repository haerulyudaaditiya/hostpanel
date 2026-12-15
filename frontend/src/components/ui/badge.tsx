import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type BadgeTone = "active" | "pending" | "danger" | "info" | "neutral";

const PILL_TONE: Record<BadgeTone, string> = {
  active:
    "border-[#1E8E6E]/25 bg-[#E3F5EE] text-[#18634E] dark:border-[#74E3BE]/22 dark:bg-[#132620] dark:text-[#74E3BE]",
  pending:
    "border-[#9A6214]/25 bg-[#FEF3DC] text-[#85520D] dark:border-[#E8A33D]/24 dark:bg-[#261E11] dark:text-[#F0B45A]",
  danger:
    "border-[#C62F36]/25 bg-[#FDECEC] text-[#A8242B] dark:border-[#E55353]/26 dark:bg-[#2A1516] dark:text-[#F27D7D]",
  info:
    "border-[#2563EB]/25 bg-[#EBF2FE] text-[#1D4ED8] dark:border-[#60A5FA]/26 dark:bg-[#132033] dark:text-[#93C5FD]",
  neutral: "border-border-hairline bg-surface-inset text-text-secondary",
};

const DOT: Record<BadgeTone, string> = {
  active: "bg-[#1E8E6E] dark:bg-status-active",
  pending: "bg-[#B7791F] dark:bg-status-pending",
  danger: "bg-[#C62F36] dark:bg-status-suspended",
  info: "bg-[#2563EB] dark:bg-[#60A5FA]",
  neutral: "bg-text-muted",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  dot?: boolean;
  pulse?: boolean;
}

/** Status badge: button-corner radius, dot plus text, never colour alone. */
export function Badge({
  tone = "neutral",
  dot = true,
  pulse = false,
  className,
  children,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[12px] font-medium leading-none",
        PILL_TONE[tone],
        className,
      )}
      {...props}
    >
      {dot ? (
        <span
          aria-hidden="true"
          className={cn(
            "h-1.5 w-1.5 shrink-0 rounded-full",
            DOT[tone],
            pulse && tone === "active" && "animate-status-breathe",
          )}
        />
      ) : null}
      {children}
    </span>
  );
}

export const StatusPill = Badge;
