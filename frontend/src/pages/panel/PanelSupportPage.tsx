import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  Gauge,
  Mail,
  MessageCircle,
  Settings,
} from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CopyButton } from "@/components/shared/copy-button";
import { buttonVariants } from "@/components/ui/button";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

const HERO_ARTWORK_MASK =
  "linear-gradient(to right, transparent 0%, rgba(0,0,0,0.08) 34%, rgba(0,0,0,0.68) 64%, black 92%)";

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

const FAQ_ITEMS: readonly FaqItem[] = [
  {
    id: "upgrade-plan",
    question: "Bagaimana cara meningkatkan paket atau menambah kuota disk/domain?",
    answer:
      "Perubahan paket hosting dikelola oleh administrator server. Hubungi administrator dan sertakan ID Sistem atau email akun Anda beserta paket tujuan. Setelah paket diperbarui, batas disk, domain, database, dan upload langsung berlaku tanpa menghapus file atau database Anda.",
  },
  {
    id: "upload-limit",
    question: "Mengapa unggah file gagal atau terbatas di bawah 100 MB?",
    answer:
      "Setiap paket memiliki batas unggah per permintaan (maksimal 95 MB) agar tetap aman di bawah batas proxy 100 MB. Untuk proyek besar, hapus folder vendor atau cache sementara sebelum mengompres ke .zip, lalu unggah dalam beberapa bagian bila perlu.",
  },
  {
    id: "switch-php",
    question: "Bagaimana cara mengganti versi PHP untuk subdomain tertentu?",
    answer:
      "Buka menu Domain, cari baris subdomain yang ingin diubah, lalu pilih versi PHP 8.2, 8.3, atau 8.4 pada pilihan versi. HostPanel akan memperbarui soket PHP-FPM untuk VirtualHost tersebut secara otomatis tanpa menghapus file Anda.",
  },
  {
    id: "forgot-db-pass",
    question: "Bagaimana jika saya lupa password database MariaDB?",
    answer:
      "Password database tidak disimpan dalam teks biasa sehingga tidak dapat dilihat kembali. Buka menu Database, lalu gunakan aksi Reset Password pada database terkait untuk membuat password baru sekali tampil dan perbarui file konfigurasi aplikasi Anda.",
  },
  {
    id: "error-500",
    question: "Bagaimana cara melihat penyebab halaman error 500 di aplikasi PHP saya?",
    answer:
      "Buka menu Log untuk memantau Error Log (.logs/error.log) dan Access Log per subdomain. Anda dapat memilih jumlah baris (100, 200, atau 500), memfilter berdasarkan level error, status HTTP, atau kata kunci, mengaktifkan mode Live, serta menyalin atau mengunduh snapshot .log untuk debugging.",
  },
  {
    id: "pending-account",
    question: "Mengapa akun baru berstatus menunggu setelah mendaftar?",
    answer:
      "Setiap pendaftaran baru ditinjau terlebih dahulu oleh administrator sebelum direktori hosting dan kuota diaktifkan. Setelah disetujui, status akun berubah menjadi aktif dan seluruh menu panel dapat langsung digunakan.",
  },
];

const SHORTCUTS = [
  {
    title: "Panduan Teknis",
    description: "Langkah deploy ZIP, snippet koneksi PDO/mysqli, dan info SFTP.",
    to: "/docs",
    icon: BookOpen,
  },
  {
    title: "Pengaturan & Keamanan",
    description: "Kelola password panel, reset SFTP, aktivitas akun, dan preferensi tema.",
    to: "/panel/settings",
    icon: Settings,
  },
  {
    title: "Status Kuota & Domain",
    description: "Pantau sisa disk, slot domain/database, dan status layanan server.",
    to: "/panel",
    icon: Gauge,
  },
] as const;

export function PanelSupportPage() {
  const [openId, setOpenId] = useState<string | null>(FAQ_ITEMS[0].id);
  const [supportWhatsAppUrl, setSupportWhatsAppUrl] = useState("");
  const [supportEmail, setSupportEmail] = useState("");
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    let active = true;
    api
      .publicStatus()
      .then((status) => {
        if (!active) return;
        setSupportWhatsAppUrl(status.support_whatsapp_url.trim());
        setSupportEmail(status.support_email.trim());
      })
      .catch(() => {
        // Optional contact metadata; support page remains functional without it.
      });
    return () => {
      active = false;
    };
  }, []);

  function toggleItem(id: string) {
    setOpenId((prev) => (prev === id ? null : id));
  }

  return (
    <div className="w-full space-y-5 pb-16">
      <div>
        <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
          Bantuan & Dukungan
        </h2>
        <p className="mt-1 text-[14px] text-text-secondary">
          Panduan teknis, pintasan pengelolaan akun, dan jawaban kendala umum di HostPanel.
        </p>
      </div>

      {/* Banner */}
      <section className="surface-card relative overflow-hidden rounded-[14px] p-6 sm:p-8">
        <img
          src="/assets/hero-support-light.webp"
          alt=""
          aria-hidden="true"
          decoding="sync"
          className="pointer-events-none select-none absolute inset-0 h-full w-full object-cover object-right opacity-80 dark:hidden"
          style={{ maskImage: HERO_ARTWORK_MASK, WebkitMaskImage: HERO_ARTWORK_MASK }}
        />
        <img
          src="/assets/hero-support-dark.webp"
          alt=""
          aria-hidden="true"
          decoding="sync"
          className="pointer-events-none select-none absolute inset-0 hidden h-full w-full object-cover object-right opacity-75 dark:block"
          style={{ maskImage: HERO_ARTWORK_MASK, WebkitMaskImage: HERO_ARTWORK_MASK }}
        />
        <div className="relative z-10 max-w-xl">
          <h3 className="text-[22px] sm:text-[24px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            Butuh bantuan mengelola hosting Anda?
          </h3>
          <p className="mt-1.5 text-[14px] text-text-secondary">
            Periksa panduan teknis dan FAQ di bawah terlebih dahulu. Untuk perubahan paket,
            persetujuan akun, atau kendala server, hubungi administrator hosting Anda dengan
            menyertakan ID Sistem atau email akun.
          </p>
          <div className="mt-4">
            <a
              href="/docs"
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "secondary" })}
            >
              <BookOpen className="h-4 w-4" strokeWidth={1.5} />
              <span>Baca Dokumentasi</span>
              <ArrowUpRight className="h-4 w-4" strokeWidth={1.5} />
            </a>
          </div>
        </div>
      </section>

      {/* Shortcut Strip */}
      <section aria-label="Pintasan bantuan" className="grid gap-4 md:grid-cols-3">
        {SHORTCUTS.map((card) => {
          const Icon = card.icon;
          const isDocs = card.to === "/docs";
          const content = (
            <>
              <div>
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] bg-brand-accent/12 text-brand-accent">
                  <Icon className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                </span>
                <h3 className="mt-3.5 text-[15px] font-semibold text-text-primary">{card.title}</h3>
                <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
                  {card.description}
                </p>
              </div>
              <span className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-brand-accent group-hover:opacity-85">
                <span>Buka</span>
                {isDocs ? (
                  <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                ) : (
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                )}
              </span>
            </>
          );
          const cls =
            "surface-card group flex flex-col justify-between rounded-[14px] p-5 transition-colors hover:border-border-strong hover:bg-surface-hover focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent";

          return isDocs ? (
            <a
              key={card.to}
              href="/docs"
              target="_blank"
              rel="noopener noreferrer"
              className={cls}
            >
              {content}
            </a>
          ) : (
            <Link key={card.to} to={card.to} className={cls}>
              {content}
            </Link>
          );
        })}
      </section>

      {/* Admin Contact (when configured) */}
      {supportWhatsAppUrl || supportEmail ? (
        <section aria-labelledby="support-contact" className="surface-card rounded-[14px] p-5">
          <h3
            id="support-contact"
            className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary"
          >
            Kontak Administrator
          </h3>
          <div className="mt-3 divide-y divide-border-hairline">
            {supportWhatsAppUrl ? (
              <div className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-text-primary">WhatsApp Administrator</p>
                  <p className="text-[13px] text-text-muted">
                    Hubungi pengelola server untuk kendala akun, kuota, atau subdomain.
                  </p>
                </div>
                <a
                  href={supportWhatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-9")}
                >
                  <MessageCircle className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  <span>Hubungi melalui WhatsApp</span>
                </a>
              </div>
            ) : null}

            {supportEmail ? (
              <div className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-text-primary">Email Administrator</p>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span className="break-all font-mono text-[13px] text-text-secondary">
                      {supportEmail}
                    </span>
                    <CopyButton
                      value={supportEmail}
                      variant="ghost"
                      size="icon"
                      showLabel={false}
                      label="Salin email bantuan"
                      copiedMessage="Email bantuan disalin"
                      className="h-11 w-11 sm:h-7 sm:w-7"
                    />
                  </div>
                </div>
                <a
                  href={`mailto:${supportEmail}`}
                  className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-9")}
                >
                  <Mail className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  <span>Kirim Email</span>
                </a>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* FAQ Accordion */}
      <section aria-labelledby="support-faq" className="space-y-3">
        <div>
          <h3 id="support-faq" className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary">
            Tanya Jawab
          </h3>
          <p className="mt-0.5 text-[13px] text-text-muted">
            Jawaban operasional untuk kendala umum di HostPanel.
          </p>
        </div>

        <div className="surface-card divide-y divide-border-hairline overflow-hidden rounded-[14px]">
          {FAQ_ITEMS.map((item) => {
            const expanded = openId === item.id;
            const triggerId = `faq-trigger-${item.id}`;
            const panelId = `faq-panel-${item.id}`;
            return (
              <div key={item.id}>
                <button
                  id={triggerId}
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={panelId}
                  onClick={() => toggleItem(item.id)}
                  className="flex min-h-11 w-full items-center justify-between gap-4 px-5 py-4 text-left text-[14.5px] font-medium text-text-primary transition-colors hover:bg-surface-hover focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-accent cursor-pointer"
                >
                  <span>{item.question}</span>
                  <ChevronDown
                    aria-hidden="true"
                    className={cn(
                      "h-4 w-4 shrink-0 text-text-muted transition-transform duration-150",
                      expanded && "rotate-180",
                    )}
                    strokeWidth={1.5}
                  />
                </button>
                <AnimatePresence initial={false}>
                  {expanded ? (
                    <m.div
                      id={panelId}
                      role="region"
                      aria-labelledby={triggerId}
                      initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      animate={reduceMotion ? { opacity: 1 } : { height: "auto", opacity: 1 }}
                      exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      transition={
                        reduceMotion
                          ? { duration: 0.08 }
                          : { duration: 0.18, ease: [0.23, 1, 0.32, 1] }
                      }
                      className="overflow-hidden"
                    >
                      <div className="px-5 pb-4 text-sm leading-relaxed text-text-secondary">
                        {item.answer}
                      </div>
                    </m.div>
                  ) : null}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
