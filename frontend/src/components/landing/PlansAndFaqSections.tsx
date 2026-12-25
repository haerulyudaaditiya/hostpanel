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
      "Ya. Ajukan upgrade ke paket lebih tinggi langsung dari menu Tagihan di Panel Klien. Sisa masa aktif sebelumnya dikonversi otomatis ke paket baru, dan seluruh file serta database tetap aman.",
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
      "Setiap subdomain dapat memilih versi PHP 8.2, 8.3, atau 8.4 secara terpisah, mengatur subfolder Document Root, serta mengaktifkan mode pemeliharaan sementara. Tersedia juga Git Deploy (GitHub App), Cron Jobs WIB, dan Aksi Cepat Framework untuk Laravel serta CodeIgniter 4.",
  },
  {
    id: "security",
    question: "Bagaimana isolasi akun dan keamanan data dijaga?",
    answer:
      "Setiap akun berjalan di ruang file dan kredensial database terpisah sehingga tidak dapat diakses akun lain. Panel juga menyediakan masuk lewat Google atau GitHub, 2FA opsional (TOTP), verifikasi email, riwayat aktivitas akun, dan opsi keluar dari seluruh perangkat.",
  },
  {
    id: "quota",
    question: "Bagaimana jika kuota disk atau batas unggah proyek penuh?",
    answer:
      "Kemas proyek besar dalam arsip ZIP lalu ekstrak di File Manager (batas unggah mengikuti paket hingga 95 MB). Sistem juga mengirim email peringatan otomatis saat pemakaian disk mencapai 85%, sehingga Anda bisa membersihkan file atau meningkatkan paket dari menu Tagihan sebelum penuh.",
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
      className="scroll-mt-24 bg-[#0D1110] text-[#EFF3F1] dark:border-y dark:border-white/[0.08] dark:bg-[#111615]"
    >
      <div className="mx-auto w-full max-w-[1380px] px-5 py-20 sm:px-8 lg:px-10 lg:py-28">
        <Reveal className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-semibold leading-[1.06] tracking-[-0.03em] [text-wrap:balance] sm:text-4xl lg:text-[2.75rem]">
              <span className="text-[#EFF3F1]">Paket transparan.</span>{" "}
              <span className="text-[#8B9892]">Pilih kuota sesuai kebutuhan.</span>
            </h2>
            <p className="mt-4 text-[15px] leading-relaxed text-[#9BA8A2] [text-wrap:pretty] sm:text-base">
              Hitung estimasi biaya sesuai durasi proyek. Seluruh rincian kuota disk, subdomain,
              database, batas unggah, dan slot backup tercantum jelas tanpa biaya tersembunyi.
            </p>
          </div>

          <div className="dark flex flex-col items-start gap-2 lg:items-end">
            <span className="text-xs font-medium text-[#9BA8A2]">Estimasi periode</span>
            <SegmentedControl
              options={BILLING_PERIOD_OPTIONS}
              value={billingPeriod}
              onChange={setBillingPeriod}
              ariaLabel="Pilih estimasi periode tagihan"
              className="border-white/[0.12] bg-[#161C1A]"
            />
          </div>
        </Reveal>

        <Reveal delay={0.08} className="mt-12">
          {plansLoading ? (
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-white/[0.09] bg-[#131917] p-7"
                >
                  <div className="skeleton-shimmer h-6 w-36 rounded-md bg-[rgba(255,255,255,0.06)]" />
                  <div className="skeleton-shimmer mt-4 h-9 w-44 rounded-md bg-[rgba(255,255,255,0.06)]" />
                  <div className="skeleton-shimmer mt-6 h-1.5 w-full rounded-sm bg-[rgba(255,255,255,0.06)]" />
                  <div className="mt-6 space-y-3 border-y border-white/[0.08] py-4">
                    <div className="skeleton-shimmer h-4 w-full rounded bg-[rgba(255,255,255,0.06)]" />
                    <div className="skeleton-shimmer h-4 w-full rounded bg-[rgba(255,255,255,0.06)]" />
                    <div className="skeleton-shimmer h-4 w-full rounded bg-[rgba(255,255,255,0.06)]" />
                    <div className="skeleton-shimmer h-4 w-full rounded bg-[rgba(255,255,255,0.06)]" />
                    <div className="skeleton-shimmer h-4 w-full rounded bg-[rgba(255,255,255,0.06)]" />
                  </div>
                  <div className="skeleton-shimmer mt-6 h-11 w-full rounded-md bg-[rgba(255,255,255,0.06)]" />
                </div>
              ))}
            </div>
          ) : plansError ? (
            <div className="flex flex-col items-start justify-between gap-4 rounded-lg border border-white/[0.1] bg-[#131917] p-6 sm:flex-row sm:items-center">
              <div className="flex items-start gap-3">
                <AlertCircle
                  className="mt-0.5 h-5 w-5 shrink-0 text-[#F07171]"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <div>
                  <p className="text-[14.5px] font-medium text-[#EFF3F1]">
                    Daftar paket belum dapat dimuat dari server
                  </p>
                  <p className="mt-0.5 text-[13px] text-[#9BA8A2]">{plansError}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onRetryPlans}
                className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-md border border-white/[0.16] bg-[#1B2320] px-4 text-sm font-medium text-[#EFF3F1] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] [@media(hover:hover)]:hover:bg-[#232D29] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#74E3BE] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0D1110] cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                <span>Muat ulang</span>
              </button>
            </div>
          ) : plans.length === 0 ? (
            <div className="rounded-lg border border-white/[0.1] bg-[#131917] p-6 text-sm text-[#9BA8A2]">
              Belum ada paket aktif yang tersedia dari server saat ini. Hubungi admin untuk
              informasi lebih lanjut.
            </div>
          ) : (
            <div
              className={cn(
                "grid grid-cols-1 gap-6",
                plans.length === 1
                  ? "max-w-lg"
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
                      "flex flex-col rounded-lg border bg-[#131917] p-7 transition-[border-color,transform] duration-200 ease-[var(--ease-out)] [@media(hover:hover)]:hover:-translate-y-0.5",
                      isHighlighted
                        ? "border-[#74E3BE]/60 border-t-2 border-t-[#74E3BE] bg-[#151D1A] [@media(hover:hover)]:hover:border-[#74E3BE]"
                        : "border-white/[0.1] [@media(hover:hover)]:hover:border-white/[0.22]",
                    )}
                  >
                    <div>
                      <div className="flex items-baseline justify-between gap-3">
                        <h3 className="text-xl font-semibold tracking-[-0.015em] text-[#EFF3F1]">
                          {plan.name}
                        </h3>
                        {isHighlighted ? (
                          <span className="shrink-0 text-xs font-medium text-[#74E3BE]">
                            Paling Populer
                          </span>
                        ) : null}
                      </div>

                      {plan.price_idr > 0 ? (
                        <div className="mt-4">
                          <p className="flex items-baseline">
                            <span className="text-[2rem] font-semibold tracking-[-0.03em] text-[#EFF3F1] tabular-nums">
                              {formatIDRAmount(periodTotal)}
                            </span>
                            <span className="ml-1.5 text-sm font-normal text-[#9BA8A2]">
                              {periodLabel}
                            </span>
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-[#8B9892] tabular-nums">
                            {subNote}
                          </p>
                        </div>
                      ) : null}

                      <div className="mt-6">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-[#9BA8A2]">Ruang Disk</span>
                          <span className="font-medium text-[#EFF3F1] tabular-nums">
                            {diskLabel}
                          </span>
                        </div>
                        <div
                          aria-hidden="true"
                          className="mt-2 h-1.5 w-full overflow-hidden rounded-sm bg-[rgba(255,255,255,0.10)]"
                        >
                          <div
                            className={cn(
                              "h-full rounded-sm transition-[width] duration-500 ease-[var(--ease-out)]",
                              isHighlighted ? "bg-[#74E3BE]" : "bg-[#74E3BE]/65",
                            )}
                            style={{ width: barsVisible ? `${diskPercent}%` : "0%" }}
                          />
                        </div>
                      </div>

                      <dl className="mt-6 divide-y divide-white/[0.08] border-y border-white/[0.08]">
                        <div className="flex items-center justify-between gap-3 py-3">
                          <dt className="text-[13.5px] text-[#9BA8A2]">Disk</dt>
                          <dd className="text-[13.5px] font-medium text-[#EFF3F1] tabular-nums">
                            {diskLabel}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3 py-3">
                          <dt className="text-[13.5px] text-[#9BA8A2]">Subdomain</dt>
                          <dd className="text-[13.5px] font-medium text-[#EFF3F1] tabular-nums">
                            {plan.max_domains} subdomain
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3 py-3">
                          <dt className="text-[13.5px] text-[#9BA8A2]">Database</dt>
                          <dd className="text-[13.5px] font-medium text-[#EFF3F1] tabular-nums">
                            {plan.max_databases} database
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3 py-3">
                          <dt className="text-[13.5px] text-[#9BA8A2]">Batas Unggah</dt>
                          <dd className="text-[13.5px] font-medium text-[#EFF3F1] tabular-nums">
                            {plan.max_upload_mb} MB
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-3 py-3">
                          <dt className="text-[13.5px] text-[#9BA8A2]">Backup Mandiri</dt>
                          <dd className="text-[13.5px] font-medium text-[#EFF3F1] tabular-nums">
                            3 slot arsip
                          </dd>
                        </div>
                      </dl>
                    </div>

                    <div className="mt-auto pt-6">
                      <Link
                        to={isAuthenticated ? primaryCtaTarget : `/register?plan=${plan.id}`}
                        className={cn(
                          "group inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md px-4 text-sm font-medium transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#74E3BE] focus-visible:ring-offset-2 focus-visible:ring-offset-[#131917]",
                          isHighlighted
                            ? "bg-[#74E3BE] text-[#0B1411] [@media(hover:hover)]:hover:bg-[#8CEAC9]"
                            : "border border-white/[0.16] bg-[#1B2320] text-[#EFF3F1] [@media(hover:hover)]:hover:bg-[#232D29]",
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

          <p className="mt-6 text-xs leading-relaxed text-[#8B9892]">
            Setiap paket mendukung pembayaran QRIS, transfer bank, atau e-wallet serta upgrade
            mandiri langsung dari menu Tagihan.
          </p>
        </Reveal>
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
  const openFaqIndex = FAQ_ITEMS.findIndex((entry) => entry.id === openFaqId);
  const hasSupportWhatsApp = Boolean(status?.support_whatsapp_url?.trim());
  const hasSupportEmail = Boolean(status?.support_email?.trim());
  const hasSupportContact = hasSupportWhatsApp || hasSupportEmail;

  return (
    <>
      <section
        id="faq"
        aria-labelledby={`${faqBaseId}-heading`}
        className="scroll-mt-24 border-t border-border-hairline"
      >
        <div className="mx-auto w-full max-w-[1380px] px-5 py-24 sm:px-8 sm:py-28 lg:px-10 lg:py-32">
          <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12 lg:gap-16">
            <Reveal className="lg:col-span-4">
              <h2
                id={`${faqBaseId}-heading`}
                className="text-3xl font-semibold leading-[1.08] tracking-[-0.03em] sm:text-4xl lg:text-[2.65rem]"
              >
                <span className="block text-text-primary">Hal yang</span>
                <span className="block text-text-muted">sering ditanyakan.</span>
              </h2>
              <p className="mt-5 max-w-xs text-sm leading-relaxed text-text-secondary sm:text-[0.95rem]">
                Jawaban ringkas tentang pembayaran QRIS, upgrade paket mandiri, backup, dan
                keamanan akun.
              </p>

              <div className="mt-5 flex flex-col items-start gap-1">
                {hasSupportWhatsApp && status?.support_whatsapp_url ? (
                  <a
                    href={status.support_whatsapp_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-medium text-text-primary transition-colors duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:text-brand-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
                  >
                    <MessageCircle
                      className="h-4 w-4 shrink-0 text-brand-accent"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <span>Hubungi melalui WhatsApp</span>
                    <ArrowUpRight
                      className="h-3.5 w-3.5 shrink-0 text-text-muted transition-transform duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:group-hover:translate-x-0.5 [@media(hover:hover)]:group-hover:-translate-y-0.5 [@media(hover:hover)]:group-hover:text-brand-accent"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  </a>
                ) : null}
                {hasSupportEmail && status?.support_email ? (
                  <a
                    href={`mailto:${status.support_email}`}
                    className="group inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-medium text-text-primary transition-colors duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:text-brand-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
                  >
                    <Mail
                      className="h-4 w-4 shrink-0 text-brand-accent"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <span>Kirim Email Bantuan</span>
                    <ArrowUpRight
                      className="h-3.5 w-3.5 shrink-0 text-text-muted transition-transform duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:group-hover:translate-x-0.5 [@media(hover:hover)]:group-hover:-translate-y-0.5 [@media(hover:hover)]:group-hover:text-brand-accent"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  </a>
                ) : null}
                {!hasSupportContact ? (
                  <Link
                    to="/docs"
                    className="group inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-medium text-text-primary transition-colors duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:text-brand-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
                  >
                    <BookOpen
                      className="h-4 w-4 shrink-0 text-brand-accent"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <span>Baca Dokumentasi</span>
                    <ArrowUpRight
                      className="h-3.5 w-3.5 shrink-0 text-text-muted transition-transform duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:group-hover:translate-x-0.5 [@media(hover:hover)]:group-hover:-translate-y-0.5 [@media(hover:hover)]:group-hover:text-brand-accent"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  </Link>
                ) : null}
              </div>
            </Reveal>

            <Reveal delay={0.08} className="space-y-2 lg:col-span-8">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaqId === item.id;
                const isBeforeOpen = openFaqIndex !== -1 && idx === openFaqIndex - 1;
                const isLast = idx === FAQ_ITEMS.length - 1;
                const showDivider = !isOpen && !isBeforeOpen && !isLast;
                const triggerId = `${faqBaseId}-trigger-${item.id}`;
                const panelId = `${faqBaseId}-panel-${item.id}`;

                return (
                  <div
                    key={item.id}
                    className={cn(
                      "transition-colors duration-200 ease-[var(--ease-out)]",
                      isOpen
                        ? "rounded-xl border border-border-hairline bg-surface-inset px-5 py-6 sm:px-7 dark:bg-[rgba(255,255,255,0.04)]"
                        : cn(
                            "rounded-lg px-2 py-4 sm:px-3 [@media(hover:hover)]:hover:bg-surface-hover/55",
                            showDivider && "border-b border-border/60",
                          ),
                    )}
                  >
                    <h3>
                      <button
                        id={triggerId}
                        type="button"
                        aria-expanded={isOpen}
                        aria-controls={panelId}
                        onClick={() => setOpenFaqId(isOpen ? "" : item.id)}
                        className="group flex min-h-11 w-full items-start justify-between gap-4 rounded-lg text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer"
                      >
                        <span
                          className={cn(
                            "w-7 shrink-0 pt-1 text-xs font-medium tabular-nums transition-colors duration-150",
                            isOpen
                              ? "text-brand-accent"
                              : "text-text-muted [@media(hover:hover)]:group-hover:text-text-primary",
                          )}
                        >
                          0{idx + 1}
                        </span>
                        <span className="flex-1 pr-3 text-left text-base font-medium leading-snug text-text-primary sm:text-[1.0625rem]">
                          {item.question}
                        </span>
                        <ChevronDown
                          className={cn(
                            "mt-1 h-4 w-4 shrink-0 transition-[transform,color] duration-200 ease-[var(--ease-out)]",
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
                        <p className="max-w-2xl pl-7 pr-4 pt-3 text-sm leading-relaxed text-text-secondary sm:pl-11 sm:pr-8 sm:text-[0.95rem]">
                          {item.answer}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </Reveal>
          </div>
        </div>
      </section>

      <section className="mx-auto flex w-full max-w-[1380px] items-center px-5 py-20 sm:px-8 sm:py-24 lg:px-10 lg:py-28">
        <Reveal y={16} duration={0.55} className="w-full">
          <div className="relative flex min-h-[420px] w-full items-start overflow-hidden rounded-[20px] border border-border-strong bg-surface shadow-[0_12px_40px_-24px_rgba(16,24,20,0.18)] sm:min-h-[440px] md:items-center lg:min-h-[440px] xl:min-h-[500px] dark:border-border-strong dark:bg-[#111514] dark:shadow-none">
            <img
              src="/assets/landing-cta-light.webp"
              alt=""
              aria-hidden="true"
              decoding="sync"
              className="cta-artwork-mask pointer-events-none select-none absolute inset-0 h-full w-full object-cover object-right-bottom md:object-right lg:object-contain lg:object-right dark:hidden"
            />
            <img
              src="/assets/landing-cta-dark.webp"
              alt=""
              aria-hidden="true"
              decoding="sync"
              className="cta-artwork-mask pointer-events-none select-none absolute inset-0 hidden h-full w-full object-cover object-right-bottom md:object-right lg:object-contain lg:object-right dark:block"
            />

            <div className="relative z-10 w-full max-w-[36rem] p-8 sm:p-14 lg:p-16 xl:p-20">
              <h2 className="text-3xl font-semibold leading-[1.03] tracking-[-0.035em] sm:text-4xl lg:text-[3.125rem] xl:text-[3.5rem]">
                <span className="block text-text-primary">Siap menerbitkan proyek</span>
                <span className="block text-text-muted">berikutnya?</span>
              </h2>
              <p className="mt-6 max-w-md text-base leading-relaxed text-text-secondary sm:text-lg">
                Buat akun, pilih paket yang sesuai, dan kelola seluruh situs Anda dari satu panel.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3.5 sm:mt-10">
                <Link
                  to={primaryCtaTarget}
                  className={cn(
                    buttonVariants({ variant: "primary" }),
                    "group h-12 rounded-md px-6 text-sm font-medium sm:text-[0.95rem]",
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
                    "h-12 rounded-md px-6 text-sm font-medium sm:text-[0.95rem]",
                  )}
                >
                  <span>Baca Dokumentasi</span>
                </Link>
              </div>
            </div>
          </div>
        </Reveal>
      </section>
    </>
  );
}
