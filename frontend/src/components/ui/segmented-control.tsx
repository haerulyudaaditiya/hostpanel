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
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center gap-1 rounded-[10px] border border-border-hairline bg-surface-inset p-1",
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
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
              event.preventDefault();
              const dir = event.key === "ArrowRight" ? 1 : -1;
              const enabled = options.filter((o) => !o.disabled);
              const current = enabled.findIndex((o) => o.value === value);
              const next = enabled[(current + dir + enabled.length) % enabled.length];
              if (next) {
                onChange(next.value);
                const group = event.currentTarget.closest('[role="radiogroup"]');
                group?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[options.indexOf(next)]?.focus();
              }
            }}
            className={cn(
              "inline-flex items-center justify-center whitespace-nowrap rounded-[8px] py-1",
              size === "sm" ? "min-h-8 px-2.5" : "min-h-10 px-3",
              "text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
              mono && "font-mono tabular-nums",
              selected
                ? "bg-surface text-text-primary shadow-[var(--shadow-surface)]"
                : "text-text-secondary hover:text-text-primary",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
