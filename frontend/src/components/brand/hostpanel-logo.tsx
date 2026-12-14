import { cn } from "@/lib/utils";

interface HostpanelLogoProps {
  size?: "sm" | "md";
  showWordmark?: boolean;
  className?: string;
}

export function HostpanelLogo({
  size = "md",
  showWordmark = true,
  className,
}: HostpanelLogoProps) {
  const markSize = size === "sm" ? "h-6 w-6" : "h-7 w-7";

  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <svg
        viewBox="0 0 28 28"
        fill="none"
        aria-hidden="true"
        className={cn(markSize, "shrink-0")}
      >
        <rect width="28" height="28" rx="7" className="fill-text-primary" />
        <rect x="6" y="7" width="16" height="5" rx="1.5" className="fill-canvas" />
        <rect
          x="6"
          y="16"
          width="10.5"
          height="5"
          rx="1.5"
          className="fill-canvas opacity-60"
        />
        <circle cx="19.75" cy="18.5" r="2.25" className="fill-brand-accent" />
      </svg>
      {showWordmark ? (
        <span
          className={cn(
            "font-semibold tracking-tight text-text-primary",
            size === "sm" ? "text-sm" : "text-[15px]",
          )}
        >
          HostPanel
        </span>
      ) : null}
    </span>
  );
}
