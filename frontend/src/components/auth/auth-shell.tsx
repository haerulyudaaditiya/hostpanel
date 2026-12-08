import { Server } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";

interface AuthShellProps {
  title: string;
  description: string;
  topAction?: ReactNode;
  maxWidthClass?: string;
  children: ReactNode;
}

export function AuthShell({
  title,
  description,
  topAction,
  maxWidthClass = "max-w-md",
  children,
}: AuthShellProps) {
  return (
    <div className="min-h-screen bg-canvas text-text-primary flex flex-col">
      <header className="border-b border-border-hairline">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm px-1 py-0.5"
          >
            <Server className="h-4 w-4 text-text-primary" strokeWidth={1.75} />
            <span>HostPanel</span>
          </Link>
          {topAction ? <div className="flex items-center gap-3">{topAction}</div> : null}
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:px-6 sm:py-12">
        <section
          className={cn(
            "w-full rounded-md border border-border-hairline bg-surface p-6 sm:p-8",
            maxWidthClass,
          )}
        >
          <div className="mb-6">
            <h1 className="text-xl font-semibold tracking-tight text-text-primary">{title}</h1>
            <p className="mt-1 text-sm text-text-secondary">{description}</p>
          </div>
          {children}
        </section>
      </main>
    </div>
  );
}
