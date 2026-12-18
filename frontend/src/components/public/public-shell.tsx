import { Menu, X } from 'lucide-react';
import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { HostpanelLogo } from '@/components/brand/hostpanel-logo';
import { ThemeToggle } from '@/components/shared/theme-toggle';
import { buttonVariants } from '@/components/ui/button';
import { getDefaultRouteForUser, useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

const FOOTER_CLOUD_MASK =
  'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.20) 22%, rgba(0,0,0,0.72) 52%, black 82%)';

const LANDING_SECTIONS = [
  { id: 'stack', label: 'Teknologi', to: '/#stack' },
  { id: 'arsitektur', label: 'Arsitektur', to: '/#arsitektur' },
  { id: 'paket', label: 'Paket', to: '/#paket' },
  { id: 'faq', label: 'FAQ', to: '/#faq' },
] as const;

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
  const { user, loading, authHint } = useAuth();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeSection, setActiveSection] = useState<string | null>(null);

  const isDocsActive =
    location.pathname === '/docs' || location.pathname.startsWith('/docs/');
  const isHome = location.pathname === '/';
  const effectiveHint = user
    ? user.role === 'admin'
      ? 'admin'
      : 'user'
    : loading
      ? authHint
      : 'guest';
  const ctaTarget = user
    ? getDefaultRouteForUser(user)
    : effectiveHint === 'admin'
      ? '/admin'
      : effectiveHint === 'user'
        ? '/panel'
        : '/register';
  const ctaLabel =
    effectiveHint === 'admin'
      ? 'Panel Admin'
      : effectiveHint === 'user'
        ? 'Buka Panel'
        : 'Daftar';

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname, location.hash]);

  useEffect(() => {
    if (!isHome) {
      setActiveSection(null);
      return;
    }

    const sectionEls = LANDING_SECTIONS.map((s) =>
      document.getElementById(s.id)
    ).filter((el): el is HTMLElement => el !== null);
    if (sectionEls.length === 0) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (window.scrollY < 140) {
          setActiveSection(null);
          return;
        }
        const visible = entries.filter((entry) => entry.isIntersecting);
        if (visible.length === 0) {
          return;
        }
        visible.sort(
          (a, b) =>
            Math.abs(a.boundingClientRect.top) -
            Math.abs(b.boundingClientRect.top)
        );
        setActiveSection(visible[0].target.id);
      },
      { rootMargin: '-22% 0px -58% 0px', threshold: [0, 0.25] }
    );

    for (const el of sectionEls) {
      observer.observe(el);
    }

    function handleScroll() {
      if (window.scrollY < 140) {
        setActiveSection(null);
      }
    }

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', handleScroll);
    };
  }, [isHome]);

  useEffect(() => {
    if (!mobileMenuOpen) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen]);

  function handleSectionClick(
    event: MouseEvent<HTMLAnchorElement>,
    itemId: string,
    itemTo: string
  ) {
    if (!isHome) {
      return;
    }
    event.preventDefault();
    setMobileMenuOpen(false);
    const target = document.getElementById(itemId);
    if (!target) {
      return;
    }
    const prefersReduced = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    target.scrollIntoView({
      behavior: prefersReduced ? 'auto' : 'smooth',
      block: 'start',
    });
    window.history.replaceState(null, '', itemTo);
  }

  function handleLogoClick(event: MouseEvent<HTMLAnchorElement>) {
    if (!isHome) {
      return;
    }
    event.preventDefault();
    setMobileMenuOpen(false);
    const prefersReduced = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
    window.history.replaceState(null, '', '/');
  }

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-text-primary overflow-x-clip">
      {topBanner}

      <header className="sticky top-0 z-40 border-b border-border-hairline bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex h-[72px] max-w-[1380px] items-center justify-between gap-4 px-5 sm:h-20 sm:px-8 lg:px-10">
          <div className="flex min-w-0 items-center gap-2">
            {headerLeftExtra}
            <Link
              to="/"
              onClick={handleLogoClick}
              className="inline-flex shrink-0 items-center rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
            >
              <HostpanelLogo
                size="md"
                iconClassName="h-[28px] w-[28px]"
                wordmarkClassName="text-base font-semibold sm:text-[1.0625rem]"
              />
            </Link>
          </div>

          <nav
            aria-label="Navigasi utama"
            className="hidden items-center gap-6 text-sm font-medium lg:gap-8 md:flex"
          >
            {LANDING_SECTIONS.map((item) => {
              const active = isHome && activeSection === item.id;
              return (
                <Link
                  key={item.id}
                  to={item.to}
                  onClick={(e) => handleSectionClick(e, item.id, item.to)}
                  aria-current={active ? 'location' : undefined}
                  className={cn(
                    'rounded-[6px] px-1 py-0.5 transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
                    active
                      ? 'text-brand-accent'
                      : 'text-text-secondary [@media(hover:hover)]:hover:text-text-primary'
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
            <Link
              to="/docs"
              className={cn(
                'rounded-[6px] px-1 py-0.5 transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
                isDocsActive
                  ? 'text-brand-accent'
                  : 'text-text-secondary [@media(hover:hover)]:hover:text-text-primary'
              )}
            >
              Dokumentasi
            </Link>
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            {headerExtra}
            <ThemeToggle className="h-11 w-11 sm:h-10 sm:w-10" />
            <Link
              to={ctaTarget}
              className={cn(
                buttonVariants({ variant: 'primary', size: 'sm' }),
                'hidden h-10 rounded-[10px] px-5 text-sm font-medium sm:inline-flex'
              )}
            >
              {ctaLabel}
            </Link>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-label={
                mobileMenuOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'
              }
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-[10px] border border-border-strong bg-transparent text-text-secondary transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas md:hidden cursor-pointer"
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
            className="border-t border-border-hairline bg-canvas px-5 py-3 sm:px-8 md:hidden"
          >
            <div className="flex flex-col gap-1">
              {LANDING_SECTIONS.map((item) => {
                const active = isHome && activeSection === item.id;
                return (
                  <Link
                    key={item.id}
                    to={item.to}
                    onClick={(e) => handleSectionClick(e, item.id, item.to)}
                    className={cn(
                      'flex min-h-11 items-center rounded-[10px] px-3 text-sm font-medium transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
                      active
                        ? 'bg-surface-active text-text-primary'
                        : 'text-text-secondary [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary'
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
              <Link
                to="/docs"
                onClick={() => setMobileMenuOpen(false)}
                className={cn(
                  'flex min-h-11 items-center rounded-[10px] px-3 text-sm font-medium transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
                  isDocsActive
                    ? 'bg-surface-active text-text-primary'
                    : 'text-text-secondary [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary'
                )}
              >
                Dokumentasi
              </Link>
            </div>
            <div className="mt-3 flex flex-col gap-2 border-t border-border-hairline pt-3">
              {effectiveHint === 'guest' ? (
                <Link
                  to="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    buttonVariants({ variant: 'secondary' }),
                    'h-11 w-full rounded-[10px]'
                  )}
                >
                  Masuk
                </Link>
              ) : null}
              <Link
                to={ctaTarget}
                onClick={() => setMobileMenuOpen(false)}
                className={cn(
                  buttonVariants({ variant: 'primary' }),
                  'h-11 w-full rounded-[10px]'
                )}
              >
                {ctaLabel}
              </Link>
            </div>
          </nav>
        ) : null}
      </header>

      <div className={cn('flex-1', mainClassName)}>{children}</div>

      <footer className="relative flex min-h-[72vh] w-full flex-col justify-between overflow-hidden border-t border-border-hairline bg-[#F2F4F2] sm:min-h-[80vh] dark:bg-[#0E1110]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-0 h-[76%] w-full select-none"
          style={{
            maskImage: FOOTER_CLOUD_MASK,
            WebkitMaskImage: FOOTER_CLOUD_MASK,
          }}
        >
          <img
            src="/assets/footer-dither-light.webp"
            alt=""
            aria-hidden="true"
            decoding="sync"
            className="pointer-events-none select-none h-full w-full object-cover object-bottom opacity-95 dark:hidden"
          />
          <img
            src="/assets/footer-dither-dark.webp"
            alt=""
            aria-hidden="true"
            decoding="sync"
            className="pointer-events-none select-none hidden h-full w-full object-cover object-bottom opacity-90 dark:block"
          />
        </div>

        <div className="relative z-20 mx-auto grid w-full max-w-[1380px] grid-cols-1 gap-10 px-5 pt-16 pb-12 sm:px-8 sm:pt-20 md:grid-cols-12 lg:px-10">
          <div className="space-y-3 md:col-span-5">
            <HostpanelLogo size="md" />
            <p className="max-w-xs text-[13px] leading-relaxed text-text-secondary">
              Panel kontrol Shared Hosting untuk aplikasi PHP multi-versi,
              database MariaDB, dan manajemen file dalam container terisolasi.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 md:col-span-7">
            <div>
              <p className="mb-3 font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-muted">
                PLATFORM
              </p>
              <ul className="space-y-2 text-[13px] text-text-secondary">
                {LANDING_SECTIONS.map((item) => (
                  <li key={item.id}>
                    <Link to={item.to} className="hover:text-text-primary">
                      {item.label}
                    </Link>
                  </li>
                ))}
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
                  <Link
                    to="/docs/mulai-cepat"
                    className="hover:text-text-primary"
                  >
                    Panduan Memulai
                  </Link>
                </li>
                <li>
                  <Link
                    to="/docs/domains-dan-php"
                    className="hover:text-text-primary"
                  >
                    Domain & PHP
                  </Link>
                </li>
                <li>
                  <Link
                    to="/docs/sftp-dan-terminal"
                    className="hover:text-text-primary"
                  >
                    Akses SFTP
                  </Link>
                </li>
                <li>
                  <Link
                    to="/docs/mariadb-dan-koneksi"
                    className="hover:text-text-primary"
                  >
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
                    Ringkasan Dokumentasi
                  </Link>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex w-full flex-1 items-end justify-center px-2 pt-12 pb-5 sm:px-4 sm:pb-7">
          <p
            aria-hidden="true"
            className="pointer-events-none w-full select-none whitespace-nowrap text-center text-[clamp(4.5rem,20.2vw,20.5rem)] font-bold leading-[1.02] tracking-[-0.055em] text-[#102620]/[0.26] dark:text-[#EAF5F1]/[0.28]"
          >
            hostpanel
          </p>
        </div>

        <div className="relative z-20 w-full bg-gradient-to-t from-[#F2F4F2]/95 via-[#F2F4F2]/80 to-transparent dark:from-[#0E1110]/95 dark:via-[#0E1110]/82 dark:to-transparent">
          <div className="mx-auto flex w-full max-w-[1380px] flex-col items-center justify-between gap-3 px-5 py-5 text-[13px] text-[#2A3833] sm:flex-row sm:px-8 sm:py-6 lg:px-10 dark:text-[#C5D1CC]">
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
