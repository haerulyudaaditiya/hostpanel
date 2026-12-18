import { ArrowRight, Globe, Mail } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { Reveal } from "@/components/landing/Reveal";
import { buttonVariants } from "@/components/ui/button";
import { formatIDR, type Plan, type PublicStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

interface GetStartedSectionProps {
  baseDomain: string;
  plans: Plan[];
  status: PublicStatus | null;
  isAuthenticated: boolean;
  primaryCtaTarget: string;
  primaryCtaLabel: string;
}

const diskFormatter = new Intl.NumberFormat("id-ID");

const FALLBACK_PLANS: readonly Plan[] = [
  {
    id: 1,
    name: "Starter Mahasiswa",
    price_idr: 20000,
    disk_quota_mb: 1024,
    max_upload_mb: 64,
    max_domains: 1,
    max_databases: 2,
    is_active: true,
    created_at: "",
    updated_at: "",
  },
  {
    id: 2,
    name: "Bisnis UMKM",
    price_idr: 45000,
    disk_quota_mb: 5120,
    max_upload_mb: 64,
    max_domains: 3,
    max_databases: 5,
    is_active: true,
    created_at: "",
    updated_at: "",
  },
];

function formatDiskSummary(mb: number): string {
  if (mb >= 1024 && mb % 1024 === 0) {
    return `${mb / 1024} GB Disk`;
  }
  return `${diskFormatter.format(mb)} MB Disk`;
}

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.105-2.96l-3.88-3.05c-1.09.73-2.49 1.16-4.225 1.16-3.24 0-5.99-2.19-6.97-5.13H1.02v3.14C3.05 21.2 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.02A7.18 7.18 0 0 1 4.65 12c0-.7.13-1.39.38-2.02V6.84H1.02A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.02 5.16l4.01-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.84l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.8 1.02 6.84l4.01 3.14C6.01 6.94 8.76 4.75 12 4.75Z"
      />
    </svg>
  );
}

const SUBDOMAIN_DEMO_RE = /^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$/;
const RESERVED_DEMO_NAMES = new Set([
  "www",
  "pma",
  "phpmyadmin",
  "admin",
  "panel",
  "api",
  "mail",
  "ftp",
  "sftp",
]);

export function GetStartedSection({
  baseDomain,
  plans,
  status,
  isAuthenticated,
  primaryCtaTarget,
  primaryCtaLabel,
}: GetStartedSectionProps) {
  const displayDomain = !baseDomain || baseDomain === "example.my.id" ? "hostp.my.id" : baseDomain;
  const availablePlans = plans.length > 0 ? plans : FALLBACK_PLANS;
  const [selectedPlanId, setSelectedPlanId] = useState<number | null>(null);
  const [demoSubdomain, setDemoSubdomain] = useState("tokobatik");
  const sectionId = useId();

  const cleanedSubdomain = demoSubdomain.trim().toLowerCase();
  const subdomainState = !cleanedSubdomain
    ? "empty"
    : RESERVED_DEMO_NAMES.has(cleanedSubdomain)
      ? "reserved"
      : SUBDOMAIN_DEMO_RE.test(cleanedSubdomain)
        ? "valid"
        : "invalid";

  const activePlan =
    availablePlans.find((plan) => plan.id === selectedPlanId) ?? availablePlans[0];
  const planQuery = plans.length > 0 ? `?plan=${encodeURIComponent(String(activePlan.id))}` : "";
  const registerTarget = `/register${planQuery}`;
  const googleStartHref = `/api/auth/google/start${planQuery}`;
  const googleEnabled = Boolean(status?.google_oauth_enabled);

  return (
    <section className="border-t border-border-hairline">
      <div className="mx-auto w-full max-w-[1380px] px-5 py-20 sm:px-8 lg:px-10 lg:py-28">
        <Reveal>
          <h2 className="text-3xl font-semibold leading-[1.08] tracking-[-0.03em] text-text-primary [text-wrap:balance] sm:text-4xl lg:text-[2.75rem]">
            Tiga langkah sampai website online.
          </h2>
        </Reveal>

        <div className="mt-12 grid grid-cols-1 gap-8 lg:mt-14 lg:grid-cols-3">
          <Reveal delay={0.05} className="flex flex-col">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-brand-accent/30 bg-brand-accent-soft font-mono text-xs font-semibold text-brand-accent tabular-nums">
                1
              </span>
              <span className="h-px flex-1 bg-border-hairline" aria-hidden="true" />
            </div>

            <h3 className="mt-5 text-xl font-semibold tracking-[-0.015em] text-text-primary">
              Daftar atau masuk
            </h3>
            <p className="mt-2 text-[14.5px] leading-relaxed text-text-secondary">
              Masuk cepat menggunakan akun Google atau daftar dengan alamat email dan password
              pilihan Anda.
            </p>

            <div className="mt-auto pt-6">
              <div className="surface-card flex min-h-[212px] flex-col justify-between rounded-[16px] p-5">
                {isAuthenticated ? (
                  <>
                    <div className="space-y-2.5">
                      <Link
                        to={primaryCtaTarget}
                        className={cn(
                          buttonVariants({ variant: "primary" }),
                          "group h-11 sm:h-10 sm:min-h-10 w-full rounded-[10px] text-[13px]",
                        )}
                      >
                        <span>
                          {primaryCtaTarget === "/admin" ? "Buka Panel Admin" : "Buka Panel Anda"}
                        </span>
                        <ArrowRight
                          className="h-4 w-4 shrink-0 transition-transform duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:group-hover:translate-x-0.5"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      </Link>

                      <Link
                        to="/docs"
                        className={cn(
                          buttonVariants({ variant: "secondary" }),
                          "h-11 sm:h-10 sm:min-h-10 w-full rounded-[10px] text-[13px]",
                        )}
                      >
                        Baca Dokumentasi
                      </Link>
                    </div>

                    <p className="border-t border-border-hairline pt-3 font-mono text-[11px] text-text-muted">
                      Sesi akun Anda sedang aktif
                    </p>
                  </>
                ) : (
                  <>
                    <div className="space-y-2.5">
                      {googleEnabled ? (
                        <a
                          href={googleStartHref}
                          className={cn(
                            buttonVariants({ variant: "outline" }),
                            "h-11 sm:h-10 sm:min-h-10 w-full rounded-[10px] text-[13px]",
                          )}
                        >
                          <GoogleIcon className="h-4 w-4 shrink-0" />
                          <span>Masuk dengan Google</span>
                        </a>
                      ) : (
                        <Link
                          to="/login"
                          className={cn(
                            buttonVariants({ variant: "outline" }),
                            "h-11 sm:h-10 sm:min-h-10 w-full rounded-[10px] text-[13px]",
                          )}
                        >
                          <GoogleIcon className="h-4 w-4 shrink-0" />
                          <span>Masuk dengan Google</span>
                        </Link>
                      )}

                      <Link
                        to={registerTarget}
                        className={cn(
                          buttonVariants({ variant: "primary" }),
                          "h-11 sm:h-10 sm:min-h-10 w-full rounded-[10px] text-[13px]",
                        )}
                      >
                        <Mail className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                        <span>Daftar dengan Email</span>
                      </Link>
                    </div>

                    <p className="border-t border-border-hairline pt-3 text-[12px] text-text-muted">
                      Sudah punya akun?{" "}
                      <Link
                        to="/login"
                        className="rounded-sm font-medium text-text-primary underline underline-offset-4 transition-opacity duration-150 [@media(hover:hover)]:hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
                      >
                        Masuk
                      </Link>
                    </p>
                  </>
                )}
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.11} className="flex flex-col">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-brand-accent/30 bg-brand-accent-soft font-mono text-xs font-semibold text-brand-accent tabular-nums">
                2
              </span>
              <span className="h-px flex-1 bg-border-hairline" aria-hidden="true" />
            </div>

            <h3 className="mt-5 text-xl font-semibold tracking-[-0.015em] text-text-primary">
              Tentukan paket
            </h3>
            <p className="mt-2 text-[14.5px] leading-relaxed text-text-secondary">
              Tentukan paket kapasitas dan nama ruang akun sesuai kebutuhan proyek atau usaha Anda.
            </p>

            <div className="mt-auto pt-6">
              <div className="surface-card flex min-h-[212px] flex-col justify-between rounded-[16px] p-5">
                <div
                  role="group"
                  aria-label="Pilih pratinjau paket"
                  className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-border-hairline"
                >
                  {availablePlans.map((plan) => {
                    const isSelected = plan.id === activePlan.id;
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedPlanId(plan.id)}
                        className={cn(
                          "-mb-px inline-flex min-h-11 items-center border-b-2 text-[13px] transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:min-h-9 cursor-pointer",
                          isSelected
                            ? "border-brand-accent font-semibold text-brand-accent"
                            : "border-transparent text-text-muted [@media(hover:hover)]:hover:text-text-primary",
                        )}
                      >
                        {plan.name}
                      </button>
                    );
                  })}
                </div>

                <div key={activePlan.id} className="panel-tab-enter py-2">
                  <p className="font-mono text-[24px] font-semibold tracking-[-0.02em] text-text-primary tabular-nums">
                    {formatIDR(activePlan.price_idr)}
                  </p>
                  <p className="mt-1 font-mono text-[11.5px] text-text-secondary tabular-nums">
                    {formatDiskSummary(activePlan.disk_quota_mb)} · {activePlan.max_domains} Domain
                    {" · "}
                    {activePlan.max_databases} Database · Upload {activePlan.max_upload_mb} MB
                  </p>
                  <p className="mt-1.5 text-[11.5px] text-text-muted">
                    Aktif setelah disetujui admin
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-hairline pt-3 text-[12px]">
                  <Link
                    to={isAuthenticated ? primaryCtaTarget : registerTarget}
                    className="rounded-sm font-medium text-brand-accent transition-opacity duration-150 [@media(hover:hover)]:hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
                  >
                    <span>{isAuthenticated ? primaryCtaLabel : "Lanjut daftar"}</span>
                  </Link>
                  <a
                    href="#paket"
                    className="rounded-sm text-text-muted transition-colors duration-150 [@media(hover:hover)]:hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
                  >
                    Lihat rincian
                  </a>
                </div>
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.17} className="flex flex-col">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-accent font-mono text-xs font-semibold text-primary-foreground tabular-nums">
                3
              </span>
              <span className="h-px flex-1 bg-border-hairline" aria-hidden="true" />
            </div>

            <h3 className="mt-5 text-xl font-semibold tracking-[-0.015em] text-text-primary">
              Online dan mudah dikelola
            </h3>
            <p className="mt-2 text-[14.5px] leading-relaxed text-text-secondary">
              Buat subdomain, unggah proyek, dan website Anda langsung online dengan HTTPS otomatis.
            </p>

            <div className="mt-auto pt-6">
              <div className="landing-focal-card flex min-h-[212px] flex-col justify-between rounded-[16px] p-5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-brand-accent">
                    ALAMAT SUBDOMAIN
                  </p>
                  <span className="font-mono text-[10.5px] text-text-muted">Coba ketik nama</span>
                </div>

                <div className="space-y-2">
                  <div className="flex min-h-11 items-center gap-2 rounded-[10px] border border-border-hairline bg-surface-inset px-3 py-1.5 transition-[border-color,box-shadow] duration-150 focus-within:border-brand-accent focus-within:ring-2 focus-within:ring-ring/25">
                    <Globe
                      className="h-4 w-4 shrink-0 text-brand-accent"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <label htmlFor={`${sectionId}-subdomain`} className="sr-only">
                      Simulasi nama subdomain
                    </label>
                    <div className="flex min-w-0 flex-1 items-center font-mono text-[13px]">
                      <input
                        id={`${sectionId}-subdomain`}
                        type="text"
                        value={demoSubdomain}
                        onChange={(e) => setDemoSubdomain(e.target.value.toLowerCase())}
                        maxLength={32}
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder="proyekanda"
                        className="min-w-0 flex-1 bg-transparent font-medium text-text-primary placeholder:text-text-muted focus:outline-none"
                      />
                      <span className="shrink-0 text-text-muted">.{displayDomain}</span>
                    </div>
                  </div>

                  <p
                    className={cn(
                      "flex items-center gap-1.5 font-mono text-[11px]",
                      subdomainState === "valid"
                        ? "text-brand-accent"
                        : subdomainState === "empty"
                          ? "text-text-muted"
                          : "text-status-pending",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "h-1.5 w-1.5 shrink-0 rounded-full",
                        subdomainState === "valid"
                          ? "bg-brand-accent"
                          : subdomainState === "empty"
                            ? "bg-text-muted"
                            : "bg-status-pending",
                      )}
                    />
                    <span>
                      {subdomainState === "valid"
                        ? "HTTPS Aktif · Siap dibuat di panel"
                        : subdomainState === "empty"
                          ? "Ketik nama proyek untuk pratinjau alamat"
                          : subdomainState === "reserved"
                            ? "Nama dicadangkan sistem, pilih nama lain"
                            : "Gunakan huruf kecil, angka, atau tanda hubung"}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline pt-3 text-[12px]">
                  <span className="font-mono text-[11px] text-text-secondary tabular-nums">
                    Domain · Database · File Manager
                  </span>
                  <Link
                    to={isAuthenticated ? primaryCtaTarget : registerTarget}
                    className="rounded-sm font-medium text-brand-accent transition-opacity duration-150 [@media(hover:hover)]:hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
                  >
                    <span>{isAuthenticated ? primaryCtaLabel : "Mulai sekarang"}</span>
                  </Link>
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
