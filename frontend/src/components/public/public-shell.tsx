import { Menu, X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { buttonVariants } from "@/components/ui/button";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

const FOOTER_CLOUD_MASK =
  "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.20) 22%, rgba(0,0,0,0.72) 52%, black 82%)";

interface PublicShellProps {
  children: ReactNode;
  topBanner?: ReactNode;
  headerLeftExtra?: ReactNode;
  headerExtra?: ReactNode;
  mainClassName?: string;
}

export function PublicShell({
  children,
  topBanner,
  headerLeftExtra,
  headerExtra,
  mainClassName,
}: PublicShellProps) {
  const { user } = useAuth();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isDocsActive = location.pathname === "/docs" || location.pathname.startsWith("/docs/");
  const ctaTarget = user ? getDefaultRouteForUser(user) : "/register";
  const ctaLabel = user ? "Buka Konsol" : "Mulai Gratis";

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname, location.hash]);

  useEffect(() => {
    if (!mobileMenuOpen) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileMenuOpen]);

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-text-primary overflow-x-clip">
      {topBanner}

      <header className="sticky top-0 z-40 border-b border-border-hairline bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1260px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2">
            {headerLeftExtra}
            <Link
              to="/"
              className="inline-flex shrink-0 items-center rounded-[6px] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent"
            >
              <HostpanelLogo
                size="md"
                iconClassName="h-[26px] w-[26px]"
                wordmarkClassName="text-[16px]"
              />
            </Link>
          </div>

          <nav
            aria-label="Navigasi utama"
            className="hidden items-center gap-7 text-[13.5px] font-medium md:flex"
          >
            <Link
              to="/#fitur"
              className="rounded-[6px] px-1 py-0.5 text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent"
            >
              Fitur
            </Link>
            <Link
              to="/#paket"
              className="rounded-[6px] px-1 py-0.5 text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent"
            >
              Paket
            </Link>
            <Link
              to="/docs"
              className={cn(
                "rounded-[6px] px-1 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent",
                isDocsActive
                  ? "text-text-primary"
                  : "text-text-secondary hover:text-text-primary",
              )}
            >
              Dokumentasi
            </Link>
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            {headerExtra}
            <ThemeToggle className="h-9 w-9 rounded-[10px] border border-border-hairline bg-surface" />
            <Link
              to={ctaTarget}
              className={cn(
                buttonVariants({ variant: "primary", size: "sm" }),
                "hidden h-9 rounded-[10px] px-4 text-[13.5px] font-medium sm:inline-flex",
              )}
            >
              {ctaLabel}
            </Link>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? "Tutup menu navigasi" : "Buka menu navigasi"}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-[10px] border border-border-hairline bg-surface text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent md:hidden cursor-pointer"
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" strokeWidth={1.5} />
              ) : (
                <Menu className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>
          </div>
        </div>

        {mobileMenuOpen ? (
          <nav
            aria-label="Navigasi seluler"
            className="border-t border-border-hairline bg-canvas px-4 py-3 md:hidden"
          >
            <div className="flex flex-col gap-1">
              <Link
                to="/#fitur"
                onClick={() => setMobileMenuOpen(false)}
                className="flex min-h-11 items-center rounded-[10px] px-3 text-sm font-medium text-text-secondary hover:bg-surface-hover hover:text-text-primary"
              >
                Fitur
              </Link>
              <Link
                to="/#paket"
                onClick={() => setMobileMenuOpen(false)}
                className="flex min-h-11 items-center rounded-[10px] px-3 text-sm font-medium text-text-secondary hover:bg-surface-hover hover:text-text-primary"
              >
                Paket
              </Link>
              <Link
                to="/docs"
                onClick={() => setMobileMenuOpen(false)}
                className={cn(
                  "flex min-h-11 items-center rounded-[10px] px-3 text-sm font-medium",
                  isDocsActive
                    ? "bg-surface-active text-text-primary"
                    : "text-text-secondary hover:bg-surface-hover hover:text-text-primary",
                )}
              >
                Dokumentasi
              </Link>
            </div>
            <div className="mt-3 flex flex-col gap-2 border-t border-border-hairline pt-3">
              {!user ? (
                <Link
                  to="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    buttonVariants({ variant: "secondary" }),
                    "h-11 w-full rounded-[10px]",
                  )}
                >
                  Masuk
                </Link>
              ) : null}
              <Link
                to={ctaTarget}
                onClick={() => setMobileMenuOpen(false)}
                className={cn(
                  buttonVariants({ variant: "primary" }),
                  "h-11 w-full rounded-[10px]",
                )}
              >
                {ctaLabel}
              </Link>
            </div>
          </nav>
        ) : null}
      </header>

      <div className={cn("flex-1", mainClassName)}>{children}</div>

      <footer className="relative flex min-h-[72vh] w-full flex-col justify-between overflow-hidden border-t border-border-hairline bg-[#F2F4F2] sm:min-h-[80vh] dark:bg-[#0E1110]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[76%] w-full select-none"
          style={{ maskImage: FOOTER_CLOUD_MASK, WebkitMaskImage: FOOTER_CLOUD_MASK }}
        >
          <img
            src="/assets/footer-dither-light.webp"
            alt=""
            aria-hidden="true"
            decoding="sync"
            className="pointer-events-none select-none h-full w-full object-cover object-bottom dark:hidden"
          />
          <img
            src="/assets/footer-dither-dark.webp"
            alt=""
            aria-hidden="true"
            decoding="sync"
            className="pointer-events-none select-none hidden h-full w-full object-cover object-bottom dark:block"
          />
        </div>

        <div className="relative z-20 mx-auto grid w-full max-w-[1260px] grid-cols-1 gap-10 px-6 pt-16 pb-12 sm:pt-20 md:grid-cols-12 lg:px-8">
          <div className="space-y-3 md:col-span-5">
            <HostpanelLogo size="md" />
            <p className="max-w-xs text-[13px] leading-relaxed text-text-secondary">
              Panel kontrol shared hosting untuk aplikasi PHP multi-versi, database MariaDB, dan
              manajemen berkas dalam container terisolasi.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 md:col-span-7">
            <div>
              <p className="mb-3 font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-muted">
                PLATFORM
              </p>
              <ul className="space-y-2 text-[13px] text-text-secondary">
                <li>
                  <Link to="/" className="hover:text-text-primary">
                    Beranda
                  </Link>
                </li>
                <li>
                  <Link to="/#fitur" className="hover:text-text-primary">
                    Fitur
                  </Link>
                </li>
                <li>
                  <Link to="/#paket" className="hover:text-text-primary">
                    Paket
                  </Link>
                </li>
                <li>
                  <Link to="/login" className="hover:text-text-primary">
                    Masuk Konsol
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <p className="mb-3 font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-muted">
                DOKUMENTASI
              </p>
              <ul className="space-y-2 text-[13px] text-text-secondary">
                <li>
                  <Link to="/docs/mulai-cepat" className="hover:text-text-primary">
                    Panduan Memulai
                  </Link>
                </li>
                <li>
                  <Link to="/docs/domains-dan-php" className="hover:text-text-primary">
                    Domain & PHP
                  </Link>
                </li>
                <li>
                  <Link to="/docs/sftp-dan-terminal" className="hover:text-text-primary">
                    Akses SFTP
                  </Link>
                </li>
                <li>
                  <Link to="/docs/mariadb-dan-koneksi" className="hover:text-text-primary">
                    Database MariaDB
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <p className="mb-3 font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-muted">
                LEGAL
              </p>
              <ul className="space-y-2 text-[13px] text-text-secondary">
                <li>
                  <Link to="/docs/terms" className="hover:text-text-primary">
                    Ketentuan Layanan
                  </Link>
                </li>
                <li>
                  <Link to="/docs/privacy" className="hover:text-text-primary">
                    Kebijakan Privasi
                  </Link>
                </li>
                <li>
                  <Link to="/docs" className="hover:text-text-primary">
                    Ringkasan Docs
                  </Link>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="relative z-20 flex w-full flex-1 items-end justify-center px-2 pt-12 pb-5 sm:px-4 sm:pb-7">
          <p
            aria-hidden="true"
            className="pointer-events-none w-full select-none whitespace-nowrap text-center text-[clamp(4.5rem,20.2vw,20.5rem)] font-bold leading-[1.02] tracking-[-0.055em] text-[#142923]/[0.14] dark:text-[#E6F1ED]/[0.18]"
          >
            hostpanel
          </p>
        </div>

        <div className="relative z-20 w-full bg-gradient-to-t from-[#F2F4F2]/88 via-[#F2F4F2]/65 to-transparent dark:from-[#0E1110]/88 dark:via-[#0E1110]/65 dark:to-transparent">
          <div className="mx-auto flex w-full max-w-[1260px] flex-col items-center justify-between gap-3 px-6 py-5 text-[13px] text-text-secondary sm:flex-row sm:py-6 lg:px-8">
            <span>© 2026 HostPanel</span>
            <div className="flex flex-wrap items-center justify-center gap-5">
              <Link to="/docs/terms" className="hover:text-text-primary">
                Ketentuan Layanan
              </Link>
              <Link to="/docs/privacy" className="hover:text-text-primary">
                Kebijakan Privasi
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
