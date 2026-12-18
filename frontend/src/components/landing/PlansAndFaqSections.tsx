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
import { formatIDR, type Plan, type PublicStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

const FAQ_ITEMS: readonly FaqItem[] = [
  {
    id: "approval",
    question: "Mengapa akun menunggu persetujuan setelah mendaftar?",
    answer:
      "Setiap pendaftaran baru ditinjau oleh administrator agar ruang hosting dan kuota paket siap digunakan dengan aman. Setelah disetujui, seluruh menu panel aktif secara otomatis.",
  },
  {
    id: "php-switch",
    question: "Bagaimana cara mengganti versi PHP untuk setiap subdomain?",
    answer:
      "Buka menu Domain di Panel Klien, lalu pilih versi yang tersedia langsung pada baris subdomain. Perubahan berlaku seketika tanpa mengganggu subdomain lain.",
  },
  {
    id: "upload-limit",
    question: "Bagaimana aturan batas ukuran upload file per permintaan?",
    answer:
      "Batas ukuran upload mengikuti kuota paket yang Anda pilih, dengan batas maksimal server 95 MB agar tetap aman di bawah batas 100 MB jaringan proxy. Untuk proyek besar, unggah arsip ZIP lalu ekstrak langsung di File Manager.",
  },
  {
    id: "database",
    question: "Bagaimana cara membuat dan mengelola database?",
    answer:
      "Buka menu Database, masukkan nama database baru, lalu salin password yang tampil satu kali. Anda dapat langsung mengelola tabel dan impor SQL melalui tombol phpMyAdmin di halaman yang sama.",
  },
  {
    id: "isolation",
    question: "Apakah file dan database antar pengguna terpisah aman?",
    answer:
      "Ya. Setiap akun memiliki ruang penyimpanan, kredensial database, dan pengaturan akses terpisah sehingga akun lain tidak dapat melihat atau membaca isi proyek Anda.",
  },
  {
    id: "sftp-terminal",
    question: "Bagaimana cara mengunggah dan menyunting file situs web?",
    answer:
      "Unggah file, ekstrak arsip ZIP, dan sunting kode dapat dilakukan langsung dari browser melalui File Manager. Jika administrator mengaktifkan akses tambahan, detail aksesnya tampil otomatis di Pengaturan.",
  },
  {
    id: "plan-upgrade",
    question: "Bagaimana cara meningkatkan kapasitas paket?",
    answer:
      "Hubungi administrator melalui kontak bantuan yang tersedia untuk menyesuaikan paket akun. Penambahan kuota disk, domain, dan database langsung aktif tanpa menghapus data yang sudah ada.",
  },
];

function formatDiskQuota(mb: number): string {
  if (mb >= 1024 && mb % 1024 === 0) {
    return `${mb / 1024} GB`;
  }
  return `${mb} MB`;
}

function splitFormattedPrice(priceIDR: number): { amount: string; period: string } | null {
  if (priceIDR <= 0) {
    return null;
  }
  const formatted = formatIDR(priceIDR);
  const slashIndex = formatted.indexOf("/");
  if (slashIndex === -1) {
    return { amount: formatted, period: "" };
  }
  return {
    amount: formatted.slice(0, slashIndex),
    period: formatted.slice(slashIndex),
  };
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

  const includedFeatures = [
    {
      title: "HTTPS otomatis",
      detail: "Setiap subdomain langsung aktif dengan koneksi terenkripsi.",
    },
    {
      title: "Subdomain otomatis",
      detail: `Langsung mendapat alamat di bawah *.${displayDomain}.`,
    },
    {
      title: "Panel kontrol lengkap",
      detail: "Atur domain, database, file, dan log error dari browser.",
    },
    {
      title: "Aktivasi didampingi admin",
      detail: "Peninjauan akun langsung agar hosting siap digunakan.",
    },
  ] as const;

  const maxDiskQuota = Math.max(...plans.map((plan) => plan.disk_quota_mb), 1);
  let highlightedPlanId: number | null = null;
  if (plans.length >= 2) {
    let bestPlan = plans[0];
    for (const plan of plans) {
      if (plan.disk_quota_mb >= bestPlan.disk_quota_mb) {
        bestPlan = plan;
      }
    }
    highlightedPlanId = bestPlan.id;
  }

  return (
    <section
      ref={sectionRef}
      id="paket"
      className="scroll-mt-24 bg-[#0D1110] text-[#EFF3F1] dark:border-y dark:border-white/[0.08] dark:bg-[#111615]"
    >
      <div className="mx-auto w-full max-w-[1380px] px-5 py-20 sm:px-8 lg:px-10 lg:py-28">
        <Reveal className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="font-mono text-xs font-medium uppercase tracking-[0.14em] text-[#74E3BE]">
              PAKET HOSTING
            </p>
            <h2 className="mt-3 text-3xl font-semibold leading-[1.08] tracking-[-0.03em] [text-wrap:balance] sm:text-4xl lg:text-[2.75rem]">
              <span className="text-[#EFF3F1]">Harga jelas.</span>{" "}
              <span className="text-[#8B9892]">Kuota sesuai kebutuhan.</span>
            </h2>
            <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#9BA8A2] [text-wrap:pretty] sm:text-base">
              Pilih kapasitas yang pas untuk proyek kuliah maupun operasional bisnis, tanpa biaya
              tersembunyi.
            </p>
          </div>

          <Link
            to="/docs"
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 self-start rounded-md text-sm font-medium text-[#EFF3F1] transition-colors duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:text-[#74E3BE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#74E3BE] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0D1110] lg:self-end"
          >
            <span>Baca dokumentasi paket</span>
            <ArrowUpRight className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          </Link>
        </Reveal>

        <div className="mt-12 grid grid-cols-1 items-start gap-8 lg:grid-cols-12 xl:gap-10">
          <Reveal delay={0.06} className="lg:col-span-4">
            <p className="font-mono text-[11.5px] uppercase tracking-[0.12em] text-[#9BA8A2]">
              Sudah termasuk di semua paket
            </p>

            <ol className="mt-5 divide-y divide-white/[0.09] border-y border-white/[0.09]">
              {includedFeatures.map((item, idx) => (
                <li key={item.title} className="group flex items-start gap-4 py-4">
                  <span className="w-4 shrink-0 pt-0.5 font-mono text-xs font-medium text-[#74E3BE] tabular-nums">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[14.5px] font-medium text-[#EFF3F1] transition-colors duration-150 [@media(hover:hover)]:group-hover:text-[#74E3BE]">
                      {item.title}
                    </p>
                    <p className="mt-1 text-[13.5px] leading-relaxed text-[#9BA8A2]">
                      {item.detail}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </Reveal>

          <Reveal delay={0.12} className="lg:col-span-8">
            {plansLoading ? (
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2" aria-busy="true">
                {[0, 1].map((idx) => (
                  <div
                    key={idx}
                    className="rounded-[18px] border border-white/[0.09] bg-[#131917] p-7"
                  >
                    <div className="skeleton-shimmer h-6 w-40 rounded-md bg-white/[0.06]" />
                    <div className="skeleton-shimmer mt-4 h-9 w-36 rounded-md bg-white/[0.06]" />
                    <div className="skeleton-shimmer mt-6 h-1.5 w-full rounded-full bg-white/[0.06]" />
                    <div className="mt-6 space-y-3 border-y border-white/[0.08] py-4">
                      <div className="skeleton-shimmer h-4 w-full rounded bg-white/[0.06]" />
                      <div className="skeleton-shimmer h-4 w-full rounded bg-white/[0.06]" />
                      <div className="skeleton-shimmer h-4 w-full rounded bg-white/[0.06]" />
                      <div className="skeleton-shimmer h-4 w-full rounded bg-white/[0.06]" />
                    </div>
                    <div className="skeleton-shimmer mt-6 h-11 w-full rounded-[10px] bg-white/[0.06]" />
                  </div>
                ))}
              </div>
            ) : plansError ? (
              <div className="flex flex-col items-start justify-between gap-4 rounded-[18px] border border-white/[0.1] bg-[#131917] p-6 sm:flex-row sm:items-center">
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
                  className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-[10px] border border-white/[0.16] bg-[#1B2320] px-4 text-sm font-medium text-[#EFF3F1] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] [@media(hover:hover)]:hover:bg-[#232D29] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#74E3BE] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0D1110] cursor-pointer"
                >
                  <RefreshCw className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                  <span>Muat ulang</span>
                </button>
              </div>
            ) : plans.length === 0 ? (
              <div className="rounded-[18px] border border-white/[0.1] bg-[#131917] p-6 text-sm text-[#9BA8A2]">
                Belum ada paket aktif yang tersedia dari server saat ini. Hubungi administrator
                untuk informasi lebih lanjut.
              </div>
            ) : (
              <div
                className={cn(
                  "grid grid-cols-1 gap-6",
                  plans.length === 1 ? "max-w-lg" : "md:grid-cols-2",
                )}
              >
                {plans.map((plan) => {
                  const priceParts = splitFormattedPrice(plan.price_idr);
                  const isHighlighted = plan.id === highlightedPlanId;
                  const diskLabel = formatDiskQuota(plan.disk_quota_mb);
                  const diskPercent = Math.max(
                    16,
                    Math.round((plan.disk_quota_mb / maxDiskQuota) * 100),
                  );

                  return (
                    <div
                      key={plan.id}
                      className={cn(
                        "flex flex-col rounded-[18px] border bg-[#131917] p-7 transition-[border-color,transform,box-shadow] duration-200 ease-[var(--ease-out)] [@media(hover:hover)]:hover:-translate-y-0.5",
                        isHighlighted
                          ? "border-[#74E3BE]/60 shadow-[0_0_0_1px_rgba(116,227,190,0.16),0_18px_40px_-24px_rgba(116,227,190,0.28)] [@media(hover:hover)]:hover:border-[#74E3BE]/85"
                          : "border-white/[0.1] [@media(hover:hover)]:hover:border-white/[0.22]",
                      )}
                    >
                      <div>
                        <h3 className="text-xl font-semibold tracking-[-0.015em] text-[#EFF3F1]">
                          {plan.name}
                        </h3>

                        {priceParts ? (
                          <p className="mt-4 flex items-baseline">
                            <span className="font-mono text-[2rem] font-semibold tracking-[-0.03em] text-[#EFF3F1] tabular-nums">
                              {priceParts.amount}
                            </span>
                            {priceParts.period ? (
                              <span className="ml-1 text-sm font-normal text-[#9BA8A2]">
                                {priceParts.period}
                              </span>
                            ) : null}
                          </p>
                        ) : null}

                        <div className="mt-6">
                          <div className="flex items-center justify-between gap-2 font-mono text-[12px]">
                            <span className="text-[#9BA8A2]">Kuota Disk</span>
                            <span className="font-medium text-[#EFF3F1] tabular-nums">
                              {diskLabel}
                            </span>
                          </div>
                          <div
                            aria-hidden="true"
                            className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10"
                          >
                            <div
                              className={cn(
                                "h-full rounded-full transition-[width] duration-500 ease-[var(--ease-out)]",
                                isHighlighted ? "bg-[#74E3BE]" : "bg-[#74E3BE]/65",
                              )}
                              style={{ width: barsVisible ? `${diskPercent}%` : "0%" }}
                            />
                          </div>
                        </div>

                        <dl className="mt-6 divide-y divide-white/[0.08] border-y border-white/[0.08]">
                          <div className="flex items-center justify-between gap-3 py-3">
                            <dt className="text-[13.5px] text-[#9BA8A2]">Kuota Disk</dt>
                            <dd className="font-mono text-[13.5px] font-medium text-[#EFF3F1] tabular-nums">
                              {diskLabel}
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-3 py-3">
                            <dt className="text-[13.5px] text-[#9BA8A2]">Batas Upload</dt>
                            <dd className="font-mono text-[13.5px] font-medium text-[#EFF3F1] tabular-nums">
                              {plan.max_upload_mb} MB
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-3 py-3">
                            <dt className="text-[13.5px] text-[#9BA8A2]">Maks. Domain</dt>
                            <dd className="font-mono text-[13.5px] font-medium text-[#EFF3F1] tabular-nums">
                              {plan.max_domains} subdomain
                            </dd>
                          </div>
                          <div className="flex items-center justify-between gap-3 py-3">
                            <dt className="text-[13.5px] text-[#9BA8A2]">Maks. Database</dt>
                            <dd className="font-mono text-[13.5px] font-medium text-[#EFF3F1] tabular-nums">
                              {plan.max_databases} database
                            </dd>
                          </div>
                        </dl>
                      </div>

                      <div className="mt-auto pt-6">
                        <Link
                          to={isAuthenticated ? primaryCtaTarget : `/register?plan=${plan.id}`}
                          className={cn(
                            "group inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-[10px] px-4 text-sm font-medium transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#74E3BE] focus-visible:ring-offset-2 focus-visible:ring-offset-[#131917]",
                            isHighlighted
                              ? "bg-[#74E3BE] text-[#0B1411] [@media(hover:hover)]:hover:bg-[#8CEAC9]"
                              : "border border-white/[0.16] bg-[#1B2320] text-[#EFF3F1] [@media(hover:hover)]:hover:bg-[#232D29]",
                          )}
                        >
                          <span>
                            {isAuthenticated ? primaryCtaLabel : `Pilih ${plan.name}`}
                          </span>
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
          </Reveal>
        </div>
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
        <div className="mx-auto w-full max-w-[1380px] px-5 py-24 sm:px-8 sm:py-28 lg:px-10 lg:py-36">
          <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12 lg:gap-16">
            <Reveal className="lg:col-span-4">
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-brand-accent">
                PERTANYAAN UMUM
              </p>
              <h2
                id={`${faqBaseId}-heading`}
                className="mt-3 text-3xl font-semibold leading-[1.08] tracking-[-0.03em] sm:text-4xl lg:text-[2.65rem]"
              >
                <span className="block text-text-primary">Hal yang</span>
                <span className="block text-text-muted">sering ditanyakan.</span>
              </h2>
              <p className="mt-5 max-w-xs text-sm leading-relaxed text-text-secondary sm:text-[0.95rem]">
                Jawaban ringkas mengenai aktivasi akun, pengaturan domain, kuota, dan keamanan.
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
                        ? "rounded-2xl bg-[#E9EFEC]/80 px-5 py-6 sm:px-7 dark:bg-white/[0.045]"
                        : cn(
                            "rounded-xl px-2 py-4 sm:px-3 [@media(hover:hover)]:hover:bg-surface-hover/55",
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
                            "w-7 shrink-0 pt-1 font-mono text-xs tabular-nums transition-colors duration-150",
                            isOpen
                              ? "text-brand-accent"
                              : "text-text-muted [@media(hover:hover)]:group-hover:text-text-primary",
                          )}
                        >
                          {idx + 1}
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
                        <p className="max-w-2xl pl-7 pr-4 pt-3 text-sm leading-relaxed text-text-secondary sm:pl-9 sm:pr-8 sm:text-[0.95rem]">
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

      <section className="mx-auto flex w-full max-w-[1380px] items-center px-5 py-20 sm:px-8 sm:py-24 lg:min-h-[calc(100dvh-5.5rem)] lg:px-10 lg:py-28">
        <Reveal y={16} duration={0.55} className="w-full">
          <div className="relative flex min-h-[440px] w-full items-start overflow-hidden rounded-[24px] border-[1.5px] border-brand-accent/45 bg-white shadow-[0_24px_60px_-20px_rgba(16,59,46,0.16)] sm:min-h-[460px] sm:rounded-[28px] md:items-center lg:min-h-[445px] xl:min-h-[560px] dark:border-brand-accent/35 dark:bg-[#111514] dark:shadow-[0_28px_70px_-20px_rgba(0,0,0,0.7)]">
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
            <h2 className="text-3xl font-semibold leading-[1.04] tracking-[-0.03em] sm:text-4xl lg:text-[3.25rem] xl:text-[3.75rem]">
              <span className="block text-text-primary">Mulai kelola website</span>
              <span className="block text-text-muted">Anda sekarang.</span>
            </h2>
            <p className="mt-6 max-w-md text-base leading-relaxed text-text-secondary sm:text-lg">
              Buat akun, pilih paket yang sesuai, dan jalankan proyek Anda dari satu panel.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3.5 sm:mt-10">
              <Link
                to={primaryCtaTarget}
                className={cn(
                  buttonVariants({ variant: "primary" }),
                  "group h-12 rounded-[10px] px-6 text-sm font-medium sm:text-[0.95rem]",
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
                  "h-12 rounded-[10px] px-6 text-sm font-medium sm:text-[0.95rem]",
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
