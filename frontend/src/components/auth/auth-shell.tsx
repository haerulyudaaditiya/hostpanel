import { AlertCircle, CheckCircle2 } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { cn } from "@/lib/utils";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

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
  const location = useLocation();
  const reduceMotion = useReducedMotion();

  return (
    <div className="min-h-screen bg-canvas text-text-primary flex flex-col">
      <header className="border-b border-border-hairline bg-canvas">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            to="/"
            className="inline-flex items-center rounded-md px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <HostpanelLogo size="sm" />
          </Link>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            {topAction ? <div className="flex items-center gap-2">{topAction}</div> : null}
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:px-6 sm:py-12">
        <m.section
          key={location.pathname}
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16, ease: EASE_OUT }}
          className={cn("surface-card w-full rounded-lg p-6 sm:p-8", maxWidthClass)}
        >
          <div className="mb-6">
            <h1 className="text-xl font-semibold tracking-tight text-text-primary">{title}</h1>
            <p className="mt-1.5 text-sm text-text-secondary">{description}</p>
          </div>
          {children}
        </m.section>
      </main>
    </div>
  );
}

interface AuthAlertProps {
  message: string | null;
  tone?: "error" | "success";
  shakeKey?: number;
  className?: string;
}

export function AuthAlert({
  message,
  tone = "error",
  shakeKey = 0,
  className,
}: AuthAlertProps) {
  const reduceMotion = useReducedMotion();
  const isError = tone === "error";

  return (
    <AnimatePresence initial={false}>
      {message ? (
        <m.div
          key="auth-alert"
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, height: "auto" }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
          transition={{ duration: 0.16, ease: EASE_OUT }}
          className={cn("overflow-hidden", className)}
        >
          <m.div
            key={shakeKey}
            role={isError ? "alert" : "status"}
            initial={false}
            animate={
              isError && shakeKey > 0 && !reduceMotion
                ? { x: [0, -4, 4, -3, 2, 0] }
                : { x: 0 }
            }
            transition={{ duration: 0.26, ease: EASE_OUT }}
            className={cn(
              "mb-4 flex items-start gap-2.5 rounded-md border bg-surface-inset px-3.5 py-3 text-sm text-text-primary",
              isError ? "border-destructive/40" : "border-border-hairline",
            )}
          >
            {isError ? (
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
                strokeWidth={1.75}
              />
            ) : (
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-status-active"
                strokeWidth={1.75}
              />
            )}
            <span>{message}</span>
          </m.div>
        </m.div>
      ) : null}
    </AnimatePresence>
  );
}
