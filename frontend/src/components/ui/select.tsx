import { ChevronDown } from "lucide-react";
import type { Ref, SelectHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  ref?: Ref<HTMLSelectElement>;
  wrapperClassName?: string;
}

export function Select({ className, wrapperClassName, children, ref, ...props }: SelectProps) {
  return (
    <div className={cn("relative inline-flex w-full sm:w-auto", wrapperClassName)}>
      <select
        ref={ref}
        className={cn(
          "flex min-h-11 sm:min-h-9 w-full appearance-none rounded-md border border-input bg-surface dark:bg-surface-inset pl-3 pr-8 py-1.5 text-sm text-text-primary transition-[border-color,background-color,box-shadow] duration-150 ease-[var(--ease-out)] hover:border-border-strong focus-visible:border-brand-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive/25 cursor-pointer",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
        strokeWidth={1.5}
      />
    </div>
  );
}
