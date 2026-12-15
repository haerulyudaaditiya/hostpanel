import { cn } from "@/lib/utils";

interface HostpanelLogoProps {
  size?: "sm" | "md";
  showWordmark?: boolean;
  className?: string;
  iconClassName?: string;
  wordmarkClassName?: string;
}

export function HostpanelLogo({
  size = "md",
  showWordmark = true,
  className,
  iconClassName,
  wordmarkClassName,
}: HostpanelLogoProps) {
  const markSize = size === "sm" ? "h-6 w-6" : "h-7 w-7";

  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <svg
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className={cn(markSize, "shrink-0 text-text-primary", iconClassName)}
      >
        <rect x="3.8" y="5" width="5.4" height="22" rx="2.7" fill="currentColor" />
        <rect x="16.4" y="5" width="5.4" height="22" rx="2.7" fill="currentColor" />
        <polygon points="8.4,16.4 17.2,11.8 17.2,16.4 8.4,21.0" fill="currentColor" />
        <circle cx="26.2" cy="11.4" r="2.2" fill="var(--brand-accent)" />
      </svg>
      {showWordmark ? (
        <span
          className={cn(
            "font-semibold tracking-[-0.025em] text-text-primary leading-none",
            size === "sm" ? "text-sm" : "text-[15.5px]",
            wordmarkClassName,
          )}
        >
          HostPanel
        </span>
      ) : null}
    </span>
  );
}
