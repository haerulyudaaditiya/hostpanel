import { ArrowRight, Globe, Mail } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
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

interface StepMeta {
  num: JourneyStep;
  code: string;
  title: string;
  summary: string;
}

const JOURNEY_STEPS: readonly StepMeta[] = [
  {
    num: 1,
    code: "01",
    title: "Buat akun",
    summary: "Daftar dengan email atau masuk lewat akun Google tanpa formulir panjang.",
  },
  {
    num: 2,
    code: "02",
    title: "Aktivasi & tagihan",
    summary: "Verifikasi email dan selesaikan konfirmasi pembayaran agar ruang hosting dibuka.",
  },
  {
    num: 3,
    code: "03",
    title: "Situs langsung tayang",
    summary: "Tentukan alamat subdomain di panel, unggah file proyek, dan situs siap diakses.",
  },
];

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
    detail: "Identitas akun tersimpan dan siap melanjutkan proses verifikasi email.",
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
    label: "Konfirmasi tagihan & aktivasi",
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
  const reduceMotion = useReducedMotion();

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
          <h2 className="text-3xl font-semibold leading-[1.06] tracking-[-0.03em] text-text-primary [text-wrap:balance] sm:text-4xl lg:text-[2.75rem]">
            Dari pendaftaran hingga situs tayang.
          </h2>
          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-text-secondary [text-wrap:pretty] sm:text-base">
            Alur terstruktur dari pembuatan akun sampai alamat situs aktif, tanpa pengaturan manual
            di sisi server.
          </p>
        </Reveal>

        <div className="mt-12 grid grid-cols-1 items-start gap-8 lg:mt-14 lg:grid-cols-12 lg:gap-12">
          <Reveal delay={0.04} className="lg:col-span-5">
            <div
              role="group"
              aria-label="Tahapan mulai menggunakan HostPanel"
              className="divide-y divide-border-hairline border-y border-border-hairline"
            >
              {JOURNEY_STEPS.map((step) => {
                const isSelected = activeStep === step.num;
                return (
                  <button
                    key={step.num}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setActiveStep(step.num)}
                    className={cn(
                      "group relative flex w-full items-start gap-5 py-6 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
                      isSelected ? "text-text-primary" : "text-text-secondary",
                    )}
                  >
                    {isSelected ? (
                      <m.span
                        layoutId="journey-step-rail"
                        transition={
                          reduceMotion
                            ? { duration: 0 }
                            : { type: "spring", stiffness: 500, damping: 38 }
                        }
                        aria-hidden="true"
                        className="absolute inset-y-4 left-0 w-[2px] bg-brand-accent"
                      />
                    ) : null}
                    <span
                      className={cn(
                        "pl-4 text-3xl font-semibold leading-none tracking-[-0.03em] tabular-nums transition-colors duration-150 sm:text-4xl",
                        isSelected
                          ? "text-brand-accent"
                          : "text-text-muted [@media(hover:hover)]:group-hover:text-text-primary",
                      )}
                    >
                      {step.code}
                    </span>
                    <div className="min-w-0 flex-1 pr-2">
                      <p className="text-lg font-semibold tracking-[-0.015em] text-text-primary">
                        {step.title}
                      </p>
                      <p className="mt-1.5 text-[14px] leading-relaxed text-text-secondary">
                        {step.summary}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </Reveal>

          <Reveal delay={0.1} className="lg:col-span-7">
            <div className="landing-focal-card flex min-h-[300px] flex-col justify-between rounded-xl p-6 sm:p-8 lg:min-h-[332px]">
              <m.div
                key={activeStep}
                initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={
                  reduceMotion ? { duration: 0 } : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }
                }
                className="flex flex-1 flex-col justify-between gap-6"
              >
                {activeStep === 1 ? (
                  <>
                    <div className="flex items-baseline justify-between gap-3 border-b border-border-hairline pb-4">
                      <div>
                        <p className="text-xs font-medium text-text-muted">Langkah 01</p>
                        <h3 className="mt-1 text-xl font-semibold tracking-[-0.015em] text-text-primary">
                          Buat akun baru
                        </h3>
                      </div>
                      <span className="text-xs font-medium text-status-active tabular-nums">
                        Proses kurang dari 2 menit
                      </span>
                    </div>

                    {isAuthenticated ? (
                      <div className="space-y-4">
                        <p className="text-sm leading-relaxed text-text-secondary">
                          Anda sudah masuk. Buka panel untuk melanjutkan pengelolaan situs atau baca
                          dokumentasi penggunaan.
                        </p>
                        <div className="flex flex-wrap gap-3">
                          <Link
                            to={primaryCtaTarget}
                            className={cn(
                              buttonVariants({ variant: "primary" }),
                              "group h-11 rounded-md px-5 text-sm",
                            )}
                          >
                            <span>
                              {primaryCtaTarget === "/admin" ? "Buka Panel Admin" : "Buka Panel"}
                            </span>
                            <ArrowRight
                              className="h-4 w-4 transition-transform duration-150 [@media(hover:hover)]:group-hover:translate-x-0.5"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                          </Link>
                          <Link
                            to="/docs"
                            className={cn(
                              buttonVariants({ variant: "secondary" }),
                              "h-11 rounded-md px-5 text-sm",
                            )}
                          >
                            Baca Dokumentasi
                          </Link>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <p className="text-sm leading-relaxed text-text-secondary">
                          Pilih metode pendaftaran yang paling praktis. Anda langsung diarahkan ke
                          tahap pemilihan paket dan verifikasi email.
                        </p>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          {googleEnabled ? (
                            <a
                              href={googleStartHref}
                              className={cn(
                                buttonVariants({ variant: "outline" }),
                                "h-11 w-full rounded-md text-sm",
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
                                "h-11 w-full rounded-md text-sm",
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
                              "h-11 w-full rounded-md text-sm",
                            )}
                          >
                            <Mail
                              className="h-4 w-4 shrink-0"
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                            <span>Daftar dengan Email</span>
                          </Link>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline pt-4 text-[12.5px] text-text-muted">
                      <span>
                        Sudah punya akun?{" "}
                        <Link
                          to="/login"
                          className="rounded-sm font-medium text-text-primary underline underline-offset-4 [@media(hover:hover)]:hover:opacity-80"
                        >
                          Masuk ke panel
                        </Link>
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveStep(2)}
                        className="inline-flex items-center gap-1 font-medium text-brand-accent [@media(hover:hover)]:hover:opacity-80 cursor-pointer"
                      >
                        <span>Lihat langkah 02</span>
                        <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      </button>
                    </div>
                  </>
                ) : null}

                {activeStep === 2 ? (
                  <>
                    <div className="flex items-baseline justify-between gap-3 border-b border-border-hairline pb-4">
                      <div>
                        <p className="text-xs font-medium text-text-muted">Langkah 02</p>
                        <h3 className="mt-1 text-xl font-semibold tracking-[-0.015em] text-text-primary">
                          Aktivasi & konfirmasi tagihan
                        </h3>
                      </div>
                      <span className="text-xs font-medium text-status-pending">
                        Klik tahap untuk detail
                      </span>
                    </div>

                    <div className="space-y-4">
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
                                "flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-[13.5px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                                isSelected
                                  ? "bg-brand-accent-soft text-text-primary"
                                  : "text-text-secondary [@media(hover:hover)]:hover:bg-surface-hover",
                              )}
                            >
                              <span className="font-medium">{item.label}</span>
                              <span
                                className={cn(
                                  "shrink-0 text-xs font-medium",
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

                      <p
                        key={selectedCheckpoint.id}
                        className="panel-tab-enter text-sm leading-relaxed text-text-secondary"
                      >
                        {selectedCheckpoint.detail}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline pt-4 text-[12.5px]">
                      <a
                        href="#paket"
                        className="font-medium text-text-primary underline underline-offset-4 [@media(hover:hover)]:hover:opacity-80"
                      >
                        Kembali ke pilihan paket
                      </a>
                      <button
                        type="button"
                        onClick={() => setActiveStep(3)}
                        className="inline-flex items-center gap-1 font-medium text-brand-accent [@media(hover:hover)]:hover:opacity-80 cursor-pointer"
                      >
                        <span>Lihat langkah 03</span>
                        <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      </button>
                    </div>
                  </>
                ) : null}

                {activeStep === 3 ? (
                  <>
                    <div className="flex items-baseline justify-between gap-3 border-b border-border-hairline pb-4">
                      <div>
                        <p className="text-xs font-medium text-text-muted">Langkah 03</p>
                        <h3 className="mt-1 text-xl font-semibold tracking-[-0.015em] text-text-primary">
                          Situs langsung tayang
                        </h3>
                      </div>
                      <span className="text-xs font-medium text-text-muted">
                        Simulasi subdomain
                      </span>
                    </div>

                    <div className="space-y-3">
                      <p className="text-sm leading-relaxed text-text-secondary">
                        Coba ketik nama proyek Anda untuk melihat format alamat subdomain yang akan
                        aktif setelah ruang hosting terbuka.
                      </p>

                      <div className="flex min-h-12 items-center gap-2.5 rounded-md border border-border-hairline bg-surface-inset px-3.5 py-2 transition-[border-color,box-shadow] duration-150 focus-within:border-brand-accent focus-within:ring-2 focus-within:ring-ring/25">
                        <Globe
                          className="h-4 w-4 shrink-0 text-brand-accent"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        <label htmlFor={`${sectionId}-subdomain`} className="sr-only">
                          Simulasi nama subdomain
                        </label>
                        <div className="flex min-w-0 flex-1 items-center font-mono text-[13.5px]">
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
                          "text-[12.5px] font-medium",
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

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline pt-4 text-[12.5px]">
                      <span className="text-text-muted">Siap mengunggah proyek?</span>
                      <Link
                        to={isAuthenticated ? primaryCtaTarget : registerTarget}
                        className="inline-flex items-center gap-1 font-medium text-brand-accent [@media(hover:hover)]:hover:opacity-80"
                      >
                        <span>{isAuthenticated ? primaryCtaLabel : "Daftar sekarang"}</span>
                        <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                      </Link>
                    </div>
                  </>
                ) : null}
              </m.div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
