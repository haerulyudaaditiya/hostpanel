import type { InputHTMLAttributes, Ref } from "react";
import { cn } from "@/lib/utils";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  ref?: Ref<HTMLInputElement>;
}

export function Input({ className, type = "text", ref, ...props }: InputProps) {
  return (
    <input
      ref={ref}
      type={type}
      className={cn(
        "flex min-h-11 sm:min-h-9 w-full rounded-md border border-input bg-surface dark:bg-surface-inset px-3 py-1.5 text-sm text-text-primary placeholder:text-text-muted transition-[border-color,background-color,box-shadow] duration-150 ease-[var(--ease-out)] hover:border-border-strong focus-visible:border-brand-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive/25",
        className,
      )}
      {...props}
    />
  );
}
