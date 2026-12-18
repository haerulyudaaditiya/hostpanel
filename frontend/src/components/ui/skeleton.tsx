import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("skeleton-shimmer rounded-[10px]", className)}
      {...props}
    />
  );
}

export function SkeletonCard({ className }: { className?: string }) {
  return (
    <div className={cn("surface-card rounded-[14px] p-5 space-y-3", className)} aria-hidden="true">
      <Skeleton className="h-3.5 w-24" />
      <Skeleton className="h-7 w-32" />
      <Skeleton className="h-3 w-40" />
    </div>
  );
}

export function SkeletonTableRows({ rows = 4, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div className="space-y-2.5 p-4" aria-hidden="true">
      {Array.from({ length: rows }).map((_, rowIdx) => (
        <div key={rowIdx} className="flex items-center gap-4">
          {Array.from({ length: cols }).map((__, colIdx) => (
            <Skeleton
              key={colIdx}
              className={cn("h-4", colIdx === 0 ? "flex-1 max-w-xs" : "w-20")}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export function SkeletonLogLines({ lines = 6 }: { lines?: number }) {
  const widths = ["w-4/5", "w-11/12", "w-2/3", "w-5/6", "w-3/4", "w-10/12"];
  return (
    <div className="space-y-2 p-4" aria-hidden="true">
      {Array.from({ length: lines }).map((_, idx) => (
        <Skeleton key={idx} className={cn("h-3.5", widths[idx % widths.length])} />
      ))}
    </div>
  );
}
