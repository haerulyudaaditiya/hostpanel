import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type BadgeTone = "active" | "pending" | "danger" | "info" | "neutral";

const PILL_TONE: Record<BadgeTone, string> = {
  active: "border-status-active/25 bg-status-active/12 text-brand-accent",
  pending: "border-status-pending/25 bg-status-pending/12 text-status-pending",
  danger: "border-destructive/25 bg-destructive/12 text-destructive",
  info: "border-status-info/25 bg-status-info/12 text-status-info",
  neutral: "border-border-hairline bg-surface-inset text-text-secondary",
};

const DOT: Record<BadgeTone, string> = {
  active: "bg-status-active",
  pending: "bg-status-pending",
  danger: "bg-status-suspended",
  info: "bg-status-info",
  neutral: "bg-text-muted",
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  dot?: boolean;
}

/** Status badge: button-corner radius, dot plus text, never colour alone. */
export function Badge({
  tone = "neutral",
  dot = true,
  className,
  children,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-[12px] font-medium leading-none",
        PILL_TONE[tone],
        className,
      )}
      {...props}
    >
      {dot ? (
        <span
          aria-hidden="true"
          className={cn("h-1.5 w-1.5 shrink-0 rounded-full", DOT[tone])}
        />
      ) : null}
      {children}
    </span>
  );
}
