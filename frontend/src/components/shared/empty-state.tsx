import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type EmptyStateIcon = "domains" | "databases" | "files" | "logs" | "users" | "generic";

interface EmptyStateProps {
  icon?: EmptyStateIcon;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

function EmptyStateArtwork({ kind }: { kind: EmptyStateIcon }) {
  return (
    <svg
      viewBox="0 0 64 48"
      fill="none"
      aria-hidden="true"
      className="h-12 w-16 text-text-muted"
    >
      <rect
        x="6"
        y="6"
        width="52"
        height="36"
        rx="6"
        className="fill-surface-inset stroke-border-strong"
        strokeWidth="1.25"
      />
      {kind === "domains" ? (
        <>
          <line x1="6" y1="15" x2="58" y2="15" className="stroke-border-strong" strokeWidth="1.25" />
          <circle cx="13" cy="10.5" r="1.5" className="fill-border-strong" />
          <circle cx="18.5" cy="10.5" r="1.5" className="fill-border-strong" />
          <rect x="14" y="22" width="24" height="4" rx="1.5" className="fill-border-strong" />
          <rect x="14" y="30" width="14" height="3.5" rx="1.5" className="fill-brand-accent opacity-60" />
        </>
      ) : kind === "databases" ? (
        <>
          <ellipse cx="32" cy="17" rx="13" ry="4" className="stroke-border-strong" strokeWidth="1.25" />
          <path d="M19 17v14c0 2.2 5.8 4 13 4s13-1.8 13-4V17" className="stroke-border-strong" strokeWidth="1.25" />
          <path d="M19 24c0 2.2 5.8 4 13 4s13-1.8 13-4" className="stroke-brand-accent opacity-60" strokeWidth="1.25" />
        </>
      ) : kind === "files" ? (
        <>
          <path
            d="M16 18a3 3 0 0 1 3-3h8l3 4h15a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H19a3 3 0 0 1-3-3V18Z"
            className="stroke-border-strong"
            strokeWidth="1.25"
          />
          <line x1="23" y1="27" x2="41" y2="27" className="stroke-brand-accent opacity-60" strokeWidth="1.5" strokeLinecap="round" />
        </>
      ) : kind === "logs" ? (
        <>
          <line x1="15" y1="17" x2="43" y2="17" className="stroke-border-strong" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="15" y1="24" x2="49" y2="24" className="stroke-border-strong" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="15" y1="31" x2="31" y2="31" className="stroke-brand-accent opacity-60" strokeWidth="1.5" strokeLinecap="round" />
        </>
      ) : kind === "users" ? (
        <>
          <circle cx="32" cy="19" r="5" className="stroke-border-strong" strokeWidth="1.25" />
          <path d="M21 34c0-4.4 4.9-7 11-7s11 2.6 11 7" className="stroke-brand-accent opacity-60" strokeWidth="1.25" strokeLinecap="round" />
        </>
      ) : (
        <>
          <rect x="16" y="16" width="32" height="6" rx="2" className="stroke-border-strong" strokeWidth="1.25" />
          <rect x="16" y="26" width="20" height="6" rx="2" className="stroke-brand-accent opacity-60" strokeWidth="1.25" />
        </>
      )}
    </svg>
  );
}

export function EmptyState({
  icon = "generic",
  title,
  description,
  action,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-[14px] border border-dashed border-border-strong bg-surface px-6 py-12 text-center",
        className,
      )}
    >
      <EmptyStateArtwork kind={icon} />
      <h3 className="mt-4 text-sm font-semibold text-text-primary">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-text-secondary">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
