import { cn } from "@/lib/utils";

export function quotaPercent(used: number, max: number): number {
  if (max <= 0) return 0;
  return Math.min(100, Math.max(0, (used / max) * 100));
}

/** 70% context, 90% warning, 100% exit path is the caller's copy. */
export function quotaTone(percent: number): { bar: string; text: string } {
  if (percent >= 100) return { bar: "bg-status-suspended", text: "text-status-suspended" };
  if (percent >= 90) return { bar: "bg-status-pending", text: "text-status-pending" };
  if (percent >= 70) return { bar: "bg-status-pending", text: "text-status-pending" };
  return { bar: "bg-status-active", text: "text-status-active" };
}

interface QuotaMeterProps {
  used: number;
  max: number;
  label: string;
  className?: string;
}

export function QuotaMeter({ used, max, label, className }: QuotaMeterProps) {
  const percent = quotaPercent(used, max);
  const tone = quotaTone(percent);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuenow={Math.round(percent)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-surface-inset", className)}
    >
      <div
        className={cn("h-full rounded-full transition-[width] duration-300 ease-[var(--ease-out)]", tone.bar)}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}
