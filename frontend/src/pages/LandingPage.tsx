import { ArrowRight, Megaphone } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { AmbientBackdrop } from "@/components/landing/AmbientBackdrop";
import { ArchitectureDiagramSection } from "@/components/landing/ArchitectureDiagramSection";
import { GetStartedSection } from "@/components/landing/GetStartedSection";
import { HeroPanelPreview } from "@/components/landing/HeroPanelPreview";
import { FaqAndCtaSection, PlansSection } from "@/components/landing/PlansAndFaqSections";
import { TechStackSection } from "@/components/landing/TechStackSection";
import { PublicShell } from "@/components/public/public-shell";
import { buttonVariants } from "@/components/ui/button";
import { api, type Plan, type PublicStatus } from "@/lib/api";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { formatApiError } from "@/lib/error-messages";
import { cn } from "@/lib/utils";

const HERO_EASE = [0.22, 1, 0.36, 1] as const;

export function LandingPage() {
  const { user, loading, authHint } = useAuth();
  const location = useLocation();
  const reduceMotion = useReducedMotion();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [status, setStatus] = useState<PublicStatus | null>(null);

  const loadPlans = useCallback(async () => {
    setPlansLoading(true);
    setPlansError(null);
    try {
      const data = await api.listPublicPlans();
      setPlans(data);
    } catch (err) {
      setPlansError(
        formatApiError(err, "Gagal terhubung ke server untuk memuat daftar paket."),
      );
    } finally {
      setPlansLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      const [plansRes, statusRes] = await Promise.allSettled([
        api.listPublicPlans(),
        api.publicStatus(),
      ]);
      if (!active) return;

      if (plansRes.status === "fulfilled") {
        setPlans(plansRes.value);
        setPlansError(null);
      } else {
        const err = plansRes.reason;
        setPlansError(
          formatApiError(err, "Gagal terhubung ke server untuk memuat daftar paket."),
        );
      }
      setPlansLoading(false);

      if (statusRes.status === "fulfilled") {
        setStatus(statusRes.value);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!location.hash) return;
    const rawId = location.hash.slice(1);
    const resolvedId = rawId === "fitur" ? "arsitektur" : rawId;
    const frameId = window.requestAnimationFrame(() => {
      const target = document.getElementById(resolvedId);
      if (!target) return;
      const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ behavior: prefersReduced ? "auto" : "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [location.hash]);

  const effectiveHint = user
    ? user.role === "admin"
      ? "admin"
      : "user"
    : loading
      ? authHint
      : "guest";
  const primaryCtaTarget = user
    ? getDefaultRouteForUser(user)
    : effectiveHint === "admin"
      ? "/admin"
      : effectiveHint === "user"
        ? "/panel"
        : "/register";
  const primaryCtaLabel =
    effectiveHint === "admin"
      ? "Panel Admin"
      : effectiveHint === "user"
        ? "Buka Panel"
        : "Daftar Akun";
  const baseDomain = status?.base_domain?.trim() || "hostp.my.id";
  const announcement = status?.announcement?.trim() || "";

  const announcementBanner = announcement ? (
    <div className="border-b border-border-hairline bg-surface-inset px-5 py-2 text-center text-[12.5px] text-text-secondary sm:px-8 lg:px-10">
      <div className="mx-auto flex max-w-[1380px] items-center justify-center gap-2">
        <Megaphone className="h-3.5 w-3.5 shrink-0 text-brand-accent" strokeWidth={1.5} aria-hidden="true" />
        <span>{announcement}</span>
      </div>
    </div>
  ) : undefined;

  return (
    <PublicShell topBanner={announcementBanner}>
      <section className="relative overflow-hidden">
        <AmbientBackdrop variant="hero" />
        <div className="relative z-10 mx-auto w-full max-w-[1380px] px-5 py-12 sm:px-8 sm:py-16 lg:flex lg:min-h-[calc(100dvh-5rem)] lg:items-center lg:px-10 lg:py-20">
          <div className="grid w-full grid-cols-1 items-center gap-10 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)] xl:gap-14">
          <m.div
            initial={reduceMotion ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.42, ease: HERO_EASE }}
            className="min-w-0"
          >
            <h1 className="text-[2.625rem] font-semibold leading-[1.02] tracking-[-0.035em] [text-wrap:balance] sm:text-[3.5rem] lg:text-[4rem] xl:text-[4.25rem]">
              <span className="block text-text-primary">Terbitkan situs web lebih cepat.</span>
              <span className="block text-text-muted">Semua kontrol di satu panel.</span>
            </h1>

            <p className="mt-6 max-w-[34rem] text-base leading-relaxed text-text-secondary [text-wrap:pretty] sm:text-lg">
              Hosting siap pakai untuk mahasiswa, developer, dan UMKM. Kelola alamat situs, file
              proyek, cadangan, dan aktivitas harian langsung dari browser tanpa konfigurasi
              server manual.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                to={primaryCtaTarget}
                className={cn(
                  buttonVariants({ variant: "primary" }),
                  "group h-11 sm:h-12 rounded-md px-6 text-[15px]",
                )}
              >
                <span>{primaryCtaLabel}</span>
                <ArrowRight
                  className="h-4 w-4 transition-transform duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:group-hover:translate-x-0.5"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </Link>
              <Link
                to="/docs"
                className={cn(
                  buttonVariants({ variant: "secondary" }),
                  "h-11 sm:h-12 rounded-md px-6 text-[15px]",
                )}
              >
                <span>Baca Dokumentasi</span>
              </Link>
            </div>

            <dl className="mt-8 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-border-hairline pt-6 sm:grid-cols-4">
              <div>
                <dt className="text-[13px] font-medium text-text-primary">HTTPS otomatis</dt>
                <dd className="mt-0.5 text-[12px] text-text-muted">Aktif tiap subdomain</dd>
              </div>
              <div>
                <dt className="text-[13px] font-medium text-text-primary">Pembayaran QRIS</dt>
                <dd className="mt-0.5 text-[12px] text-text-muted">Transfer & e-wallet</dd>
              </div>
              <div>
                <dt className="text-[13px] font-medium text-text-primary">Backup mandiri</dt>
                <dd className="mt-0.5 text-[12px] text-text-muted">Hingga 3 slot arsip</dd>
              </div>
              <div>
                <dt className="text-[13px] font-medium text-text-primary">Isolasi per akun</dt>
                <dd className="mt-0.5 text-[12px] text-text-muted">Ruang file & data terpisah</dd>
              </div>
            </dl>
          </m.div>

          <m.div
            initial={reduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={
              reduceMotion ? { duration: 0 } : { duration: 0.48, delay: 0.06, ease: HERO_EASE }
            }
            className="min-w-0"
          >
            <HeroPanelPreview baseDomain={baseDomain} />
          </m.div>
          </div>
        </div>
      </section>

      <PlansSection
        baseDomain={baseDomain}
        plans={plans}
        plansLoading={plansLoading}
        plansError={plansError}
        onRetryPlans={() => void loadPlans()}
        isAuthenticated={Boolean(user)}
        primaryCtaTarget={primaryCtaTarget}
        primaryCtaLabel={primaryCtaLabel}
      />

      <GetStartedSection
        baseDomain={baseDomain}
        status={status}
        isAuthenticated={Boolean(user)}
        primaryCtaTarget={primaryCtaTarget}
        primaryCtaLabel={primaryCtaLabel}
      />

      <ArchitectureDiagramSection baseDomain={baseDomain} />

      <TechStackSection baseDomain={baseDomain} />

      <FaqAndCtaSection
        status={status}
        primaryCtaTarget={primaryCtaTarget}
        primaryCtaLabel={primaryCtaLabel}
      />
    </PublicShell>
  );
}
