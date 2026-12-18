import { AlertCircle, CheckCircle2 } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { cn } from "@/lib/utils";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

interface AuthShellProps {
  title: string;
  description: string;
  contentMaxWidth?: string;
  artworkTitle?: [string, string];
  artworkDescription?: string;
  children: ReactNode;
}

export function AuthShell({
  title,
  description,
  contentMaxWidth = "max-w-[380px]",
  artworkTitle = ["Satu panel.", "Kendali penuh server."],
  artworkDescription = "Kelola domain, database MariaDB, file web, dan akses SFTP dalam ruang hosting terisolasi.",
  children,
}: AuthShellProps) {
  const location = useLocation();
  const reduceMotion = useReducedMotion();

  return (
    <div className="min-h-screen bg-canvas text-text-primary lg:grid lg:grid-cols-2">
      <aside className="relative hidden overflow-hidden border-r border-border-hairline lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:justify-between">
        <img
          src="/assets/auth-gateway-light.webp"
          alt=""
          aria-hidden="true"
          decoding="sync"
          className="pointer-events-none select-none absolute inset-0 h-full w-full object-cover object-center opacity-95 dark:hidden"
        />
        <img
          src="/assets/auth-gateway-dark.webp"
          alt=""
          aria-hidden="true"
          decoding="sync"
          className="pointer-events-none select-none absolute inset-0 hidden h-full w-full object-cover object-center opacity-95 dark:block"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#F2F6F2]/96 via-[#F2F6F2]/72 via-40% to-transparent dark:from-[#0C1110]/96 dark:via-[#0C1110]/70 dark:via-40% dark:to-transparent"
        />

        <div className="relative z-10 p-7">
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 rounded-[10px] border border-[rgba(16,26,23,0.10)] bg-white/92 px-3.5 py-2 shadow-[0_2px_10px_rgba(16,24,20,0.06)] backdrop-blur-md transition-[opacity,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:opacity-90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas dark:border-white/10 dark:bg-[#141A18]/85 dark:shadow-none"
          >
            <HostpanelLogo size="sm" />
          </Link>
        </div>

        <div className="relative z-10 max-w-[480px] p-8 xl:p-10">
          <p className="text-[32px] xl:text-[38px] font-semibold leading-[1.08] tracking-[-0.03em] text-text-primary">
            <span className="block">{artworkTitle[0]}</span>
            <span className="block">{artworkTitle[1]}</span>
          </p>
          <p className="mt-3 max-w-[400px] text-[13.5px] leading-relaxed text-text-secondary">
            {artworkDescription}
          </p>
        </div>
      </aside>

      <div className="flex min-h-screen flex-col bg-canvas">
        <div className="px-5 pt-5 lg:hidden">
          <Link
            to="/"
            className="inline-flex min-h-11 items-center rounded-[8px] px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
          >
            <HostpanelLogo size="sm" />
          </Link>
        </div>

        <main className="flex flex-1 items-center justify-center px-5 py-10 sm:px-10">
          <m.section
            key={location.pathname}
            initial={reduceMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.16, ease: EASE_OUT }}
            className={cn("w-full", contentMaxWidth)}
          >
            <div className="mb-6">
              <h1 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
                {title}
              </h1>
              <p className="mt-1.5 text-[14px] text-text-secondary">{description}</p>
            </div>
            {children}
          </m.section>
        </main>
      </div>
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
          initial={reduceMotion ? false : { opacity: 0, height: 0 }}
          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, height: "auto" }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, height: 0 }}
          transition={reduceMotion ? { duration: 0 } : { duration: 0.16, ease: EASE_OUT }}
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
            transition={reduceMotion ? { duration: 0 } : { duration: 0.26, ease: EASE_OUT }}
            className={cn(
              "mb-4 flex items-start gap-2.5 rounded-[10px] border px-3.5 py-3 text-sm text-text-primary",
              isError
                ? "border-destructive/35 bg-destructive/10"
                : "border-status-active/35 bg-status-active/10",
            )}
          >
            {isError ? (
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
                strokeWidth={1.5}
              />
            ) : (
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-status-active"
                strokeWidth={1.5}
              />
            )}
            <span>{message}</span>
          </m.div>
        </m.div>
      ) : null}
    </AnimatePresence>
  );
}
