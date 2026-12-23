import { useId, useRef, type PointerEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface AmbientBackdropProps {
  variant?: "hero" | "cta";
  className?: string;
}

export function AmbientBackdrop({ variant = "hero", className }: AmbientBackdropProps) {
  const patternId = useId();
  const isHero = variant === "hero";

  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none select-none absolute inset-0 overflow-hidden",
        className,
      )}
    >
      <div
        className={cn(
          "ambient-mist-a absolute rounded-[40%_60%_55%_45%]",
          isHero
            ? "-top-44 -left-32 h-[520px] w-[620px] bg-[radial-gradient(circle,rgba(29,111,90,0.12)_0%,rgba(29,111,90,0.03)_45%,transparent_72%)] dark:bg-[radial-gradient(circle,rgba(116,227,190,0.14)_0%,rgba(29,111,90,0.06)_48%,transparent_74%)]"
            : "-top-36 -left-24 h-[380px] w-[460px] bg-[radial-gradient(circle,rgba(29,111,90,0.1)_0%,transparent_70%)] dark:bg-[radial-gradient(circle,rgba(116,227,190,0.12)_0%,transparent_72%)]",
        )}
      />

      <div
        className={cn(
          "ambient-mist-b absolute rounded-[55%_45%_40%_60%]",
          isHero
            ? "top-1/4 -right-36 h-[480px] w-[560px] bg-[radial-gradient(circle,rgba(29,111,90,0.10)_0%,rgba(29,111,90,0.02)_46%,transparent_72%)] dark:bg-[radial-gradient(circle,rgba(29,111,90,0.22)_0%,rgba(116,227,190,0.05)_50%,transparent_74%)]"
            : "-bottom-36 right-1/4 h-[340px] w-[420px] bg-[radial-gradient(circle,rgba(29,111,90,0.08)_0%,transparent_70%)] dark:bg-[radial-gradient(circle,rgba(116,227,190,0.09)_0%,transparent_72%)]",
        )}
      />

      {isHero ? (
        <div className="ambient-mist-a absolute -bottom-48 left-1/3 h-[420px] w-[520px] bg-[radial-gradient(circle,rgba(29,111,90,0.06)_0%,transparent_70%)] dark:bg-[radial-gradient(circle,rgba(20,66,52,0.28)_0%,transparent_72%)]" />
      ) : null}

      <div className="ambient-grid-mask absolute inset-0">
        <svg className="h-full w-full opacity-[0.36] dark:opacity-[0.28]" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <pattern id={patternId} width="64" height="64" patternUnits="userSpaceOnUse">
              <path
                d="M 64 0 L 0 0 0 64"
                fill="none"
                stroke="var(--brand-accent)"
                strokeOpacity="0.22"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${patternId})`} />
        </svg>

        <div
          className={cn(
            "ambient-beam-x absolute left-0 h-px w-[34%] bg-gradient-to-r from-transparent via-brand-accent/70 to-transparent",
            isHero ? "top-[28%]" : "top-[36%]",
          )}
        />
        <div
          className={cn(
            "ambient-beam-y absolute top-0 w-px h-[36%] bg-gradient-to-b from-transparent via-brand-accent/60 to-transparent",
            isHero ? "left-[62%]" : "left-[44%]",
          )}
        />
      </div>
    </div>
  );
}

interface SpotlightFrameProps {
  children: ReactNode;
  className?: string;
}

export function SpotlightFrame({ children, className }: SpotlightFrameProps) {
  const ref = useRef<HTMLDivElement>(null);

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${event.clientX - rect.left}px`);
    el.style.setProperty("--my", `${event.clientY - rect.top}px`);
  }

  return (
    <div
      ref={ref}
      onPointerMove={handlePointerMove}
      className={cn("group/spotlight relative", className)}
    >
      <div
        aria-hidden="true"
        className="spotlight-overlay pointer-events-none absolute inset-0 z-20 rounded-[inherit] opacity-0 transition-opacity duration-300 [@media(hover:hover)]:group-hover/spotlight:opacity-100"
      />
      {children}
    </div>
  );
}
