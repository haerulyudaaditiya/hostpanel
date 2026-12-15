import {
  AlertCircle,
  CheckCircle2,
  Code2,
  Database,
  FolderKanban,
  KeyRound,
  Server,
  Terminal,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

interface StackTile {
  label: string;
  icon: LucideIcon;
}

const STACK_TILES: StackTile[] = [
  { label: "Apache Web Server", icon: Server },
  { label: "Runtime PHP", icon: Code2 },
  { label: "Database MariaDB", icon: Database },
  { label: "File Manager", icon: FolderKanban },
  { label: "Akses SFTP Terisolasi", icon: KeyRound },
  { label: "Web Terminal", icon: Terminal },
];

interface AuthShellProps {
  title: string;
  description: string;
  topAction?: ReactNode;
  wide?: boolean;
  artworkTitle?: [string, string];
  artworkDescription?: string;
  children: ReactNode;
}

export function AuthShell({
  title,
  description,
  topAction,
  wide = false,
  artworkTitle = ["Satu panel.", "Kendali penuh server."],
  artworkDescription = "Kelola domain, database MariaDB, berkas web, dan akses SFTP dalam ruang hosting terisolasi tanpa kerumitan.",
  children,
}: AuthShellProps) {
  const location = useLocation();
  const reduceMotion = useReducedMotion();

  return (
    <div className="min-h-screen bg-canvas text-text-primary lg:grid lg:grid-cols-12">
      <aside
        className={cn(
          "relative hidden overflow-hidden border-r border-border-hairline lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:justify-between",
          wide ? "lg:col-span-5" : "lg:col-span-6",
        )}
      >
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
            className="inline-flex items-center gap-2.5 rounded-[10px] border border-[rgba(16,26,23,0.10)] bg-white/92 px-3.5 py-2 shadow-[0_2px_10px_rgba(16,24,20,0.06)] backdrop-blur-md transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent/40 focus-visible:ring-offset-2 dark:border-white/10 dark:bg-[#141A18]/85 dark:shadow-none"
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

          <div className="mt-6 flex items-center gap-2">
            {STACK_TILES.map(({ label, icon: Icon }) => (
              <Tooltip key={label}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={label}
                    className="flex h-8 w-8 items-center justify-center rounded-[8px] border border-[rgba(16,26,23,0.09)] bg-white/92 text-text-primary shadow-[0_1px_2px_rgba(16,24,20,0.04)] transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent/40 dark:border-white/10 dark:bg-[#171E1C]/90 dark:text-text-secondary dark:shadow-none dark:hover:text-text-primary"
                  >
                    <Icon className="h-4 w-4" strokeWidth={1.5} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">{label}</TooltipContent>
              </Tooltip>
            ))}
          </div>
        </div>
      </aside>

      <div
        className={cn(
          "col-span-12 flex min-h-screen flex-col bg-canvas",
          wide ? "lg:col-span-7" : "lg:col-span-6",
        )}
      >
        <header className="flex items-center justify-between gap-3 px-5 py-4 sm:px-8">
          <div className="lg:hidden">
            <Link
              to="/"
              className="inline-flex items-center rounded-[6px] px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent/40 focus-visible:ring-offset-2"
            >
              <HostpanelLogo size="sm" />
            </Link>
          </div>
          <div className="hidden lg:block" />

          <div className="flex items-center gap-3">
            <Link
              to="/docs"
              className="rounded-[6px] px-1.5 py-1 text-[13px] font-medium text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent/40 focus-visible:ring-offset-2"
            >
              Dokumentasi
            </Link>
            {topAction ? <div className="flex items-center gap-2">{topAction}</div> : null}
            <ThemeToggle />
          </div>
        </header>

        <main className="flex flex-1 items-center justify-center px-5 pb-12 pt-4 sm:px-10">
          <m.section
            key={location.pathname}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            className={cn("w-full", wide ? "max-w-[520px]" : "max-w-[380px]")}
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
