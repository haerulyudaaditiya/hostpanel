import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  Mail,
  MessageCircle,
  RefreshCw,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Reveal } from "@/components/landing/Reveal";
import { buttonVariants } from "@/components/ui/button";
import { SegmentedControl, type SegmentedOption } from "@/components/ui/segmented-control";
import { formatIDR, formatIDRAmount, type Plan, type PublicStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

type BillingPeriodOption = "1" | "3" | "6" | "12";

const BILLING_PERIOD_OPTIONS: SegmentedOption<BillingPeriodOption>[] = [
  { value: "1", label: "1 Bulan" },
  { value: "3", label: "3 Bulan" },
  { value: "6", label: "6 Bulan" },
  { value: "12", label: "12 Bulan" },
];

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

const FAQ_ITEMS: readonly FaqItem[] = [
  {
    id: "billing",
    question: "Bagaimana pembayaran QRIS dan siklus tagihan bekerja?",
    answer:
      "Pilih siklus 1, 3, atau 6 bulan lalu bayar melalui QRIS, transfer bank, atau e-wallet. Konfirmasi dikirim lewat WhatsApp agar admin dapat memproses aktivasi atau perpanjangan akun.",
  },
  {
    id: "upgrade",
    question: "Apakah paket bisa di-upgrade sendiri tanpa migrasi manual?",
    answer:
      "Ya. Ajukan upgrade ke paket lebih tinggi langsung dari halaman Tagihan (/panel/billing). Sisa masa aktif sebelumnya dikonversi otomatis ke paket baru, dan seluruh file serta database tetap aman.",
  },
  {
    id: "backup",
    question: "Apakah tersedia backup dan restore mandiri?",
    answer:
      "Setiap akun memiliki hingga 3 slot backup mandiri untuk menyimpan arsip file dan database. Anda dapat membuat, mengunduh, atau memulihkan cadangan langsung dari menu Cadangan.",
  },
  {
    id: "php",
    question: "Apakah mendukung multi-PHP dan mode pemeliharaan per situs?",
    answer:
      "Setiap subdomain dapat memilih versi PHP 8.2, 8.3, atau 8.4 secara terpisah, mengatur subfolder Document Root, serta mengaktifkan mode pemeliharaan sementara langsung dari menu Domain.",
  },
  {
    id: "security",
    question: "Bagaimana isolasi akun dan keamanan data dijaga?",
    answer:
      "Setiap akun berjalan di ruang file dan kredensial database terpisah sehingga tidak dapat diakses akun lain. Panel juga menyediakan verifikasi email, riwayat aktivitas akun, dan opsi keluar dari seluruh perangkat.",
  },
  {
    id: "quota",
    question: "Bagaimana jika kuota disk atau batas unggah proyek penuh?",
    answer:
      "Kemas proyek besar dalam arsip ZIP lalu ekstrak di File Manager (batas unggah mengikuti paket hingga 95 MB). Jika kuota disk mulai penuh, hapus file yang tidak dipakai atau tingkatkan paket dari halaman Tagihan.",
  },
];

function formatDiskQuota(mb: number): string {
  if (mb >= 1024 && mb % 1024 === 0) {
    return `${mb / 1024} GB`;
  }
  return `${mb} MB`;
}

interface PlansSectionProps {
  baseDomain: string;
  plans: Plan[];
  plansLoading: boolean;
  plansError: string | null;
  onRetryPlans: () => void;
  isAuthenticated?: boolean;
  primaryCtaTarget: string;
  primaryCtaLabel: string;
}

export function PlansSection({
  baseDomain,
  plans,
  plansLoading,
  plansError,
  onRetryPlans,
  isAuthenticated = false,
  primaryCtaTarget,
  primaryCtaLabel,
}: PlansSectionProps) {
  const displayDomain = !baseDomain || baseDomain === "example.my.id" ? "hostp.my.id" : baseDomain;
  const sectionRef = useRef<HTMLElement>(null);
  const [billingPeriod, setBillingPeriod] = useState<BillingPeriodOption>("1");
  const [barsVisible, setBarsVisible] = useState<boolean>(() => {
    if (typeof window === "undefined") {
      return true;
    }
    return (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      typeof IntersectionObserver === "undefined"
    );
  });

  useEffect(() => {
    if (barsVisible) {
      return;
    }
    const target = sectionRef.current;
    if (!target) {
      setBarsVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setBarsVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [barsVisible]);

  const billingMonths = Number(billingPeriod);
  const maxDiskQuota = Math.max(...plans.map((plan) => plan.disk_quota_mb), 1);

  let highlightedPlanId: number | null = null;
  if (plans.length >= 3) {
    highlightedPlanId = plans[1].id;
  } else if (plans.length === 2) {
    highlightedPlanId =
      plans[1].disk_quota_mb >= plans[0].disk_quota_mb ? plans[1].id : plans[0].id;
  }

  return (
    <section
      ref={sectionRef}
      id="paket"
      data-domain={baseDomain ? displayDomain : undefined}
      className="mx-auto w-full max-w-[1280px] scroll-mt-24 border-x border-b border-border-hairline"
    >
      <div className="border-b border-border-hairline bg-canvas p-6 sm:p-10 lg:p-12">
        <Reveal className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-semibold leading-[1.06] tracking-[-0.03em] [text-wrap:balance] sm:text-4xl">
              <span className="text-text-primary">Paket transparan.</span>{" "}
              <span className="text-text-muted">Pilih kuota sesuai kebutuhan.</span>
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-text-secondary [text-wrap:pretty]">
              Hitung estimasi biaya sesuai durasi proyek. Seluruh rincian kuota disk, subdomain,
              database, batas unggah, dan slot backup tercantum jelas tanpa biaya tersembunyi.
            </p>
          </div>

          <div className="flex flex-col items-start gap-2 lg:items-end">
            <span className="text-xs font-medium text-text-muted">Estimasi periode</span>
            <SegmentedControl
              options={BILLING_PERIOD_OPTIONS}
              value={billingPeriod}
              onChange={setBillingPeriod}
              ariaLabel="Pilih estimasi periode tagihan"
            />
          </div>
        </Reveal>
      </div>

      {plansLoading ? (
        <div
          className="grid grid-cols-1 gap-px bg-border-hairline md:grid-cols-2 lg:grid-cols-3"
          aria-busy="true"
        >
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="bg-surface p-6 sm:p-8">
              <div className="skeleton-shimmer h-6 w-36" />
              <div className="skeleton-shimmer mt-4 h-9 w-44" />
              <div className="skeleton-shimmer mt-6 h-1 w-full" />
              <div className="mt-6 space-y-3 border-y border-border-hairline py-4">
                <div className="skeleton-shimmer h-4 w-full" />
                <div className="skeleton-shimmer h-4 w-full" />
                <div className="skeleton-shimmer h-4 w-full" />
                <div className="skeleton-shimmer h-4 w-full" />
                <div className="skeleton-shimmer h-4 w-full" />
              </div>
              <div className="skeleton-shimmer mt-6 h-11 w-full" />
            </div>
          ))}
        </div>
      ) : plansError ? (
        <div className="flex flex-col items-start justify-between gap-4 bg-surface p-6 sm:flex-row sm:items-center sm:p-10">
          <div className="flex items-start gap-3">
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-status-suspended"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <div>
              <p className="text-[14.5px] font-medium text-text-primary">
                Daftar paket belum dapat dimuat dari server
              </p>
              <p className="mt-0.5 text-[13px] text-text-secondary">{plansError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRetryPlans}
            className={cn(buttonVariants({ variant: "secondary" }), "h-11 shrink-0 rounded-md px-4")}
          >
            <RefreshCw className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            <span>Muat ulang</span>
          </button>
        </div>
      ) : plans.length === 0 ? (
        <div className="bg-surface p-6 text-sm text-text-secondary sm:p-10">
          Belum ada paket aktif yang tersedia dari server saat ini. Hubungi admin untuk informasi
          lebih lanjut.
        </div>
      ) : (
        <div
          className={cn(
            "grid grid-cols-1 gap-px bg-border-hairline",
            plans.length === 1
              ? "grid-cols-1"
              : plans.length === 2
                ? "md:grid-cols-2"
                : "md:grid-cols-2 lg:grid-cols-3",
          )}
        >
          {plans.map((plan) => {
            const isHighlighted = plan.id === highlightedPlanId;
            const diskLabel = formatDiskQuota(plan.disk_quota_mb);
            const diskPercent = Math.max(
              16,
              Math.round((plan.disk_quota_mb / maxDiskQuota) * 100),
            );
            const periodTotal = plan.price_idr * billingMonths;
            const periodLabel = billingMonths === 1 ? "/bulan" : `/${billingMonths} bulan`;
            const subNote =
              billingMonths === 1
                ? "Tagihan bulanan tetap"
                : billingMonths === 12
                  ? `Estimasi tahunan (${formatIDR(plan.price_idr)}) · siklus tagihan 1, 3, atau 6 bulan`
                  : `Setara ${formatIDR(plan.price_idr)}`;

            return (
              <div
                key={plan.id}
                className={cn(
                  "flex flex-col bg-surface p-6 sm:p-8",
                  isHighlighted && "border-t-2 border-t-brand-accent",
                )}
              >
                <div>
                  <div className="flex items-baseline justify-between gap-3">
                    <h3 className="text-xl font-semibold tracking-[-0.015em] text-text-primary">
                      {plan.name}
                    </h3>
                    {isHighlighted ? (
                      <span className="shrink-0 text-xs font-medium text-brand-accent">
                        Paling Populer
                      </span>
                    ) : null}
                  </div>

                  {plan.price_idr > 0 ? (
                    <div className="mt-4">
                      <p className="flex items-baseline">
                        <span className="text-[2rem] font-semibold tracking-[-0.03em] text-text-primary tabular-nums">
                          {formatIDRAmount(periodTotal)}
                        </span>
                        <span className="ml-1.5 text-sm font-normal text-text-muted">
                          {periodLabel}
                        </span>
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-text-muted tabular-nums">
                        {subNote}
                      </p>
                    </div>
                  ) : null}

                  <div className="mt-6">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-text-muted">Ruang Disk</span>
                      <span className="font-medium text-text-primary tabular-nums">
                        {diskLabel}
                      </span>
                    </div>
                    <div
                      aria-hidden="true"
                      className="mt-2 h-1 w-full overflow-hidden bg-surface-active"
                    >
                      <div
                        className={cn(
                          "h-full transition-[width] duration-500 ease-[var(--ease-out)]",
                          isHighlighted ? "bg-brand-accent" : "bg-text-muted",
                        )}
                        style={{ width: barsVisible ? `${diskPercent}%` : "0%" }}
                      />
                    </div>
                  </div>

                  <dl className="mt-6 divide-y divide-border-hairline border-y border-border-hairline">
                    <div className="flex items-center justify-between gap-3 py-3">
                      <dt className="text-[13.5px] text-text-secondary">Disk</dt>
                      <dd className="text-[13.5px] font-medium text-text-primary tabular-nums">
                        {diskLabel}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 py-3">
                      <dt className="text-[13.5px] text-text-secondary">Subdomain</dt>
                      <dd className="text-[13.5px] font-medium text-text-primary tabular-nums">
                        {plan.max_domains} subdomain
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 py-3">
                      <dt className="text-[13.5px] text-text-secondary">Database</dt>
                      <dd className="text-[13.5px] font-medium text-text-primary tabular-nums">
                        {plan.max_databases} database
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 py-3">
                      <dt className="text-[13.5px] text-text-secondary">Batas Unggah</dt>
                      <dd className="text-[13.5px] font-medium text-text-primary tabular-nums">
                        {plan.max_upload_mb} MB
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 py-3">
                      <dt className="text-[13.5px] text-text-secondary">Backup Mandiri</dt>
                      <dd className="text-[13.5px] font-medium text-text-primary tabular-nums">
                        3 slot arsip
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="mt-auto pt-6">
                  <Link
                    to={isAuthenticated ? primaryCtaTarget : `/register?plan=${plan.id}`}
                    className={cn(
                      buttonVariants({ variant: isHighlighted ? "primary" : "secondary" }),
                      "group h-11 w-full rounded-md px-4 text-sm font-medium",
                    )}
                  >
                    <span>{isAuthenticated ? primaryCtaLabel : `Pilih ${plan.name}`}</span>
                    <ArrowRight
                      className="h-4 w-4 transition-transform duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:group-hover:translate-x-0.5"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="border-t border-border-hairline bg-surface-inset px-6 py-4 text-xs leading-relaxed text-text-muted sm:px-10 lg:px-12">
        Setiap paket mendukung pembayaran QRIS, transfer bank, atau e-wallet serta upgrade mandiri
        langsung dari halaman Tagihan.
      </div>
    </section>
  );
}

interface FaqAndCtaSectionProps {
  status: PublicStatus | null;
  primaryCtaTarget: string;
  primaryCtaLabel: string;
}

export function FaqAndCtaSection({
  status,
  primaryCtaTarget,
  primaryCtaLabel,
}: FaqAndCtaSectionProps) {
  const [openFaqId, setOpenFaqId] = useState<string>(FAQ_ITEMS[0].id);
  const faqBaseId = useId();
  const hasSupportWhatsApp = Boolean(status?.support_whatsapp_url?.trim());
  const hasSupportEmail = Boolean(status?.support_email?.trim());
  const hasSupportContact = hasSupportWhatsApp || hasSupportEmail;

  return (
    <>
      <section
        id="faq"
        aria-labelledby={`${faqBaseId}-heading`}
        className="mx-auto w-full max-w-[1280px] scroll-mt-24 border-x border-b border-border-hairline"
      >
        <div className="grid grid-cols-1 divide-y divide-border-hairline lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          <Reveal className="bg-canvas p-6 sm:p-10 lg:col-span-4 lg:p-12">
            <h2
              id={`${faqBaseId}-heading`}
              className="text-3xl font-semibold leading-[1.06] tracking-[-0.03em] sm:text-4xl"
            >
              <span className="block text-text-primary">Hal yang</span>
              <span className="block text-text-muted">sering ditanyakan.</span>
            </h2>
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-text-secondary">
              Jawaban ringkas tentang pembayaran QRIS, upgrade paket mandiri, backup, dan keamanan
              akun.
            </p>

            <div className="mt-6 flex flex-col items-start gap-1">
              {hasSupportWhatsApp && status?.support_whatsapp_url ? (
                <a
                  href={status.support_whatsapp_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group inline-flex min-h-10 items-center gap-2 text-sm font-medium text-text-primary transition-colors [@media(hover:hover)]:hover:text-brand-accent"
                >
                  <MessageCircle
                    className="h-4 w-4 shrink-0 text-brand-accent"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <span>Hubungi melalui WhatsApp</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-text-muted" strokeWidth={1.5} aria-hidden="true" />
                </a>
              ) : null}
              {hasSupportEmail && status?.support_email ? (
                <a
                  href={`mailto:${status.support_email}`}
                  className="group inline-flex min-h-10 items-center gap-2 text-sm font-medium text-text-primary transition-colors [@media(hover:hover)]:hover:text-brand-accent"
                >
                  <Mail
                    className="h-4 w-4 shrink-0 text-brand-accent"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <span>Kirim Email Bantuan</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-text-muted" strokeWidth={1.5} aria-hidden="true" />
                </a>
              ) : null}
              {!hasSupportContact ? (
                <Link
                  to="/docs"
                  className="group inline-flex min-h-10 items-center gap-2 text-sm font-medium text-text-primary transition-colors [@media(hover:hover)]:hover:text-brand-accent"
                >
                  <BookOpen
                    className="h-4 w-4 shrink-0 text-brand-accent"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <span>Baca Dokumentasi</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-text-muted" strokeWidth={1.5} aria-hidden="true" />
                </Link>
              ) : null}
            </div>
          </Reveal>

          <Reveal delay={0.06} className="divide-y divide-border-hairline bg-surface lg:col-span-8">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaqId === item.id;
              const triggerId = `${faqBaseId}-trigger-${item.id}`;
              const panelId = `${faqBaseId}-panel-${item.id}`;

              return (
                <div
                  key={item.id}
                  className={cn(
                    "transition-colors duration-150",
                    isOpen && "bg-surface-inset/60",
                  )}
                >
                  <h3>
                    <button
                      id={triggerId}
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setOpenFaqId(isOpen ? "" : item.id)}
                      className="group flex min-h-14 w-full items-start justify-between gap-4 px-6 py-5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-8 cursor-pointer"
                    >
                      <span
                        className={cn(
                          "w-7 shrink-0 pt-0.5 text-xs font-medium tabular-nums transition-colors",
                          isOpen
                            ? "text-brand-accent"
                            : "text-text-muted [@media(hover:hover)]:group-hover:text-text-primary",
                        )}
                      >
                        0{idx + 1}
                      </span>
                      <span className="flex-1 pr-3 text-left text-[15px] font-medium leading-snug text-text-primary sm:text-base">
                        {item.question}
                      </span>
                      <ChevronDown
                        className={cn(
                          "mt-0.5 h-4 w-4 shrink-0 transition-[transform,color] duration-200 ease-[var(--ease-out)]",
                          isOpen
                            ? "rotate-180 text-brand-accent"
                            : "text-text-muted [@media(hover:hover)]:group-hover:text-text-primary",
                        )}
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                    </button>
                  </h3>
                  <div
                    id={panelId}
                    aria-labelledby={triggerId}
                    className={cn(
                      "grid transition-[grid-template-rows,opacity] duration-200 ease-[var(--ease-out)]",
                      isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                    )}
                  >
                    <div className="overflow-hidden">
                      <p className="max-w-2xl px-6 pb-5 pl-[3.75rem] text-sm leading-relaxed text-text-secondary sm:px-8 sm:pl-[4.25rem] sm:text-[14.5px]">
                        {item.answer}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </Reveal>
        </div>
      </section>

      <section className="mx-auto w-full max-w-[1280px] border-x border-b border-border-hairline bg-surface">
        <div className="grid grid-cols-1 divide-y divide-border-hairline lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          <div className="p-8 sm:p-12 lg:col-span-8 lg:p-16">
            <h2 className="text-3xl font-semibold leading-[1.04] tracking-[-0.035em] sm:text-4xl lg:text-[2.75rem]">
              <span className="block text-text-primary">Siap menerbitkan proyek berikutnya?</span>
              <span className="block text-text-muted">Mulai dalam hitungan menit.</span>
            </h2>
            <p className="mt-5 max-w-lg text-[15px] leading-relaxed text-text-secondary sm:text-base">
              Buat akun, pilih paket yang sesuai, dan kelola seluruh situs Anda dari satu panel
              yang rapi.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                to={primaryCtaTarget}
                className={cn(
                  buttonVariants({ variant: "primary" }),
                  "group h-11 rounded-md px-6 text-sm font-medium",
                )}
              >
                <span>{primaryCtaLabel}</span>
                <ArrowUpRight
                  className="h-4 w-4 transition-transform duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:group-hover:translate-x-0.5 [@media(hover:hover)]:group-hover:-translate-y-0.5"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </Link>
              <Link
                to="/docs"
                className={cn(
                  buttonVariants({ variant: "secondary" }),
                  "h-11 rounded-md px-6 text-sm font-medium",
                )}
              >
                <span>Baca Dokumentasi</span>
              </Link>
            </div>
          </div>

          <dl className="divide-y divide-border-hairline bg-canvas lg:col-span-4">
            <div className="flex items-center justify-between px-6 py-5 sm:px-8">
              <dt className="text-xs font-medium text-text-muted">Aktivasi</dt>
              <dd className="text-sm font-medium text-text-primary">QRIS, transfer & e-wallet</dd>
            </div>
            <div className="flex items-center justify-between px-6 py-5 sm:px-8">
              <dt className="text-xs font-medium text-text-muted">Upgrade</dt>
              <dd className="text-sm font-medium text-text-primary">Mandiri di menu Tagihan</dd>
            </div>
            <div className="flex items-center justify-between px-6 py-5 sm:px-8">
              <dt className="text-xs font-medium text-text-muted">Cadangan</dt>
              <dd className="text-sm font-medium text-text-primary tabular-nums">Hingga 3 slot</dd>
            </div>
            <div className="flex items-center justify-between px-6 py-5 sm:px-8">
              <dt className="text-xs font-medium text-text-muted">Status</dt>
              <dd className="text-sm font-medium text-status-active">Siap digunakan</dd>
            </div>
          </dl>
        </div>
      </section>
    </>
  );
}
