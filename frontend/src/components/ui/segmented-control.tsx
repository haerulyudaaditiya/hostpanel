import { m, useReducedMotion } from "motion/react";
import { useId } from "react";
import { cn } from "@/lib/utils";

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
  mono?: boolean;
  size?: "sm" | "default";
}

/** For 2-4 mutually exclusive options, e.g. PHP 8.2 | 8.3 | 8.4. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
  mono = false,
  size = "default",
}: SegmentedControlProps<T>) {
  const pillId = useId();
  const reduceMotion = useReducedMotion();
  const focusableValue = options.some((o) => !o.disabled && o.value === value)
    ? value
    : options.find((o) => !o.disabled)?.value;

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center gap-1 rounded-[10px] border border-[rgba(16,26,23,0.08)] bg-[#E9ECE9] p-1 dark:border-border-hairline dark:bg-surface-inset",
        className,
      )}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={option.value === focusableValue ? 0 : -1}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              const enabled = options.filter((o) => !o.disabled);
              if (enabled.length === 0) return;
              const current = enabled.findIndex((o) => o.value === option.value);
              let next: SegmentedOption<T> | undefined;

              if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                next = enabled[(current + 1) % enabled.length];
              } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                next = enabled[(current - 1 + enabled.length) % enabled.length];
              } else if (event.key === "Home") {
                next = enabled[0];
              } else if (event.key === "End") {
                next = enabled[enabled.length - 1];
              } else {
                return;
              }

              event.preventDefault();
              if (next) {
                onChange(next.value);
                const group = event.currentTarget.closest('[role="radiogroup"]');
                group
                  ?.querySelectorAll<HTMLButtonElement>('[role="radio"]')
                  [options.indexOf(next)]?.focus();
              }
            }}
            className={cn(
              "relative inline-flex items-center justify-center whitespace-nowrap rounded-[8px] py-1",
              size === "sm" ? "min-h-10 sm:min-h-7 px-2.5" : "min-h-10 sm:min-h-8 px-3",
              "text-xs font-medium transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
              mono && "font-mono tabular-nums",
              selected
                ? "text-text-primary"
                : "text-text-secondary [@media(hover:hover)]:hover:text-text-primary",
            )}
          >
            {selected ? (
              <m.span
                layoutId={pillId}
                transition={
                  reduceMotion
                    ? { duration: 0 }
                    : { type: "spring", stiffness: 440, damping: 35 }
                }
                aria-hidden="true"
                className="absolute inset-0 rounded-[8px] bg-white shadow-[0_1px_2px_rgba(16,24,20,0.08)] dark:bg-surface-active dark:shadow-none"
              />
            ) : null}
            <span className="relative z-10">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
