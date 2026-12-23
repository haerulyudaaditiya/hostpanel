import { ArrowRight, Globe, Mail } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { Reveal } from "@/components/landing/Reveal";
import { buttonVariants } from "@/components/ui/button";
import type { PublicStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

interface GetStartedSectionProps {
  baseDomain: string;
  status: PublicStatus | null;
  isAuthenticated: boolean;
  primaryCtaTarget: string;
  primaryCtaLabel: string;
}

type JourneyStep = 1 | 2 | 3;

interface ActivationCheckpoint {
  id: "registered" | "verified" | "active";
  label: string;
  status: string;
  tone: "active" | "pending";
  detail: string;
}

const ACTIVATION_CHECKPOINTS: readonly ActivationCheckpoint[] = [
  {
    id: "registered",
    label: "Akun terdaftar",
    status: "Selesai",
    tone: "active",
    detail: "Identitas akun tersimpan dan siap melanjutkan proses aktivasi.",
  },
  {
    id: "verified",
    label: "Email terverifikasi",
    status: "Menunggu",
    tone: "pending",
    detail: "Klik tautan konfirmasi di kotak masuk untuk memvalidasi alamat email.",
  },
  {
    id: "active",
    label: "Ruang hosting aktif",
    status: "Otomatis",
    tone: "active",
    detail: "Setelah pembayaran dikonfirmasi admin, seluruh menu panel langsung terbuka.",
  },
];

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
  status,
  isAuthenticated,
  primaryCtaTarget,
  primaryCtaLabel,
}: GetStartedSectionProps) {
  const displayDomain = !baseDomain || baseDomain === "example.my.id" ? "hostp.my.id" : baseDomain;
  const [activeStep, setActiveStep] = useState<JourneyStep>(1);
  const [activeCheckpoint, setActiveCheckpoint] = useState<ActivationCheckpoint["id"]>("verified");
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

  const selectedCheckpoint =
    ACTIVATION_CHECKPOINTS.find((item) => item.id === activeCheckpoint) ??
    ACTIVATION_CHECKPOINTS[0];

  const registerTarget = "/register";
  const googleStartHref = "/api/auth/google/start";
  const googleEnabled = Boolean(status?.google_oauth_enabled);

  return (
    <section id="cara-kerja" className="scroll-mt-24 border-t border-border-hairline">
      <div className="mx-auto w-full max-w-[1380px] px-5 py-20 sm:px-8 lg:px-10 lg:py-28">
        <Reveal>
          <h2 className="text-3xl font-semibold leading-[1.08] tracking-[-0.03em] text-text-primary [text-wrap:balance] sm:text-4xl lg:text-[2.75rem]">
            Dari pendaftaran hingga situs tayang.
          </h2>
          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-text-secondary [text-wrap:pretty] sm:text-base">
            Alur aktivasi yang jelas di setiap tahap, tanpa konfigurasi manual di sisi server.
          </p>
        </Reveal>

        <div className="mt-12 grid grid-cols-1 gap-8 lg:mt-14 lg:grid-cols-3">
          <Reveal delay={0.05} className="flex flex-col">
            <div
              className="flex flex-col flex-1"
              onMouseEnter={() => setActiveStep(1)}
              onFocusCapture={() => setActiveStep(1)}
              onClick={() => setActiveStep(1)}
            >
              <div className="flex items-center gap-3">
                <span
                  className={cn(
                    "font-mono text-xs font-semibold tabular-nums transition-colors duration-150",
                    activeStep === 1 ? "text-brand-accent" : "text-text-muted",
                  )}
                >
                  01
                </span>
                <span className="h-px flex-1 bg-border-hairline" aria-hidden="true" />
              </div>

              <h3 className="mt-5 text-xl font-semibold tracking-[-0.015em] text-text-primary">
                Buat akun
              </h3>
              <p className="mt-2 text-[14.5px] leading-relaxed text-text-secondary">
                Daftar dengan email atau masuk lewat Google. Akun langsung disiapkan untuk tahap
                aktivasi.
              </p>

              <div className="mt-auto pt-6">
                <div
                  className={cn(
                    "surface-card flex min-h-[212px] flex-col justify-between rounded-lg p-5 transition-colors duration-150",
                    activeStep === 1 && "border-border-strong",
                  )}
                >
                  {isAuthenticated ? (
                    <>
                      <div className="space-y-2.5">
                        <Link
                          to={primaryCtaTarget}
                          className={cn(
                            buttonVariants({ variant: "primary" }),
                            "group h-11 sm:h-10 sm:min-h-10 w-full rounded-md text-[13px]",
                          )}
                        >
                          <span>
                            {primaryCtaTarget === "/admin" ? "Buka Panel Admin" : "Buka Panel"}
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
                            "h-11 sm:h-10 sm:min-h-10 w-full rounded-md text-[13px]",
                          )}
                        >
                          Baca Dokumentasi
                        </Link>
                      </div>

                      <p className="border-t border-border-hairline pt-3 font-mono text-[11px] text-status-active">
                        Sesi akun aktif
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
                              "h-11 sm:h-10 sm:min-h-10 w-full rounded-md text-[13px]",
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
                              "h-11 sm:h-10 sm:min-h-10 w-full rounded-md text-[13px]",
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
                            "h-11 sm:h-10 sm:min-h-10 w-full rounded-md text-[13px]",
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
            </div>
          </Reveal>

          <Reveal delay={0.11} className="flex flex-col">
            <div
              className="flex flex-col flex-1"
              onMouseEnter={() => setActiveStep(2)}
              onFocusCapture={() => setActiveStep(2)}
              onClick={() => setActiveStep(2)}
            >
              <div className="flex items-center gap-3">
                <span
                  className={cn(
                    "font-mono text-xs font-semibold tabular-nums transition-colors duration-150",
                    activeStep === 2 ? "text-brand-accent" : "text-text-muted",
                  )}
                >
                  02
                </span>
                <span className="h-px flex-1 bg-border-hairline" aria-hidden="true" />
              </div>

              <h3 className="mt-5 text-xl font-semibold tracking-[-0.015em] text-text-primary">
                Aktivasi terarah
              </h3>
              <p className="mt-2 text-[14.5px] leading-relaxed text-text-secondary">
                Verifikasi email dan selesaikan konfirmasi tagihan agar ruang hosting Anda
                diaktifkan.
              </p>

              <div className="mt-auto pt-6">
                <div
                  className={cn(
                    "surface-card flex min-h-[212px] flex-col justify-between rounded-lg p-5 transition-colors duration-150",
                    activeStep === 2 && "border-border-strong",
                  )}
                >
                  <div className="divide-y divide-border-hairline rounded-md border border-border-hairline">
                    {ACTIVATION_CHECKPOINTS.map((item) => {
                      const isSelected = item.id === activeCheckpoint;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setActiveCheckpoint(item.id)}
                          className={cn(
                            "flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[12.5px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
                            isSelected
                              ? "bg-brand-accent-soft text-text-primary"
                              : "text-text-secondary [@media(hover:hover)]:hover:bg-surface-hover",
                          )}
                        >
                          <span className="font-medium">{item.label}</span>
                          <span
                            className={cn(
                              "shrink-0 font-mono text-[11px] font-medium",
                              item.tone === "active"
                                ? "text-status-active"
                                : "text-status-pending",
                            )}
                          >
                            {item.status}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="border-t border-border-hairline pt-3">
                    <p
                      key={selectedCheckpoint.id}
                      className="panel-tab-enter text-[12px] leading-relaxed text-text-secondary"
                    >
                      {selectedCheckpoint.detail}
                    </p>
                    <a
                      href="#paket"
                      className="mt-2 inline-block rounded-sm text-[12px] font-medium text-brand-accent transition-opacity duration-150 [@media(hover:hover)]:hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
                    >
                      Lihat pilihan paket
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </Reveal>

          <Reveal delay={0.17} className="flex flex-col">
            <div
              className="flex flex-col flex-1"
              onMouseEnter={() => setActiveStep(3)}
              onFocusCapture={() => setActiveStep(3)}
              onClick={() => setActiveStep(3)}
            >
              <div className="flex items-center gap-3">
                <span
                  className={cn(
                    "font-mono text-xs font-semibold tabular-nums transition-colors duration-150",
                    activeStep === 3 ? "text-brand-accent" : "text-text-muted",
                  )}
                >
                  03
                </span>
                <span className="h-px flex-1 bg-border-hairline" aria-hidden="true" />
              </div>

              <h3 className="mt-5 text-xl font-semibold tracking-[-0.015em] text-text-primary">
                Situs langsung tayang
              </h3>
              <p className="mt-2 text-[14.5px] leading-relaxed text-text-secondary">
                Tentukan alamat subdomain di panel, unggah proyek, dan situs siap diakses lewat
                HTTPS.
              </p>

              <div className="mt-auto pt-6">
                <div
                  className={cn(
                    "landing-focal-card flex min-h-[212px] flex-col justify-between rounded-lg p-5 transition-colors duration-150",
                    activeStep === 3 && "border-brand-accent/70",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-text-secondary">Pratinjau alamat</p>
                    <span className="font-mono text-[11px] text-text-muted">Coba ketik nama</span>
                  </div>

                  <div className="space-y-2">
                    <div className="flex min-h-11 items-center gap-2 rounded-md border border-border-hairline bg-surface-inset px-3 py-1.5 transition-[border-color,box-shadow] duration-150 focus-within:border-brand-accent focus-within:ring-2 focus-within:ring-ring/25">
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
                        "font-mono text-[11px] font-medium",
                        subdomainState === "valid"
                          ? "text-status-active"
                          : subdomainState === "empty"
                            ? "text-text-muted"
                            : "text-status-pending",
                      )}
                    >
                      {subdomainState === "valid"
                        ? "HTTPS aktif · Siap dibuat di panel"
                        : subdomainState === "empty"
                          ? "Ketik nama proyek untuk pratinjau alamat"
                          : subdomainState === "reserved"
                            ? "Nama dicadangkan sistem, pilih nama lain"
                            : "Gunakan huruf kecil, angka, atau tanda hubung"}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline pt-3 text-[12px]">
                    <span className="font-mono text-[11px] text-text-secondary">Panel Klien</span>
                    <Link
                      to={isAuthenticated ? primaryCtaTarget : registerTarget}
                      className="rounded-sm font-medium text-brand-accent transition-opacity duration-150 [@media(hover:hover)]:hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
                    >
                      <span>{isAuthenticated ? primaryCtaLabel : "Mulai sekarang"}</span>
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
