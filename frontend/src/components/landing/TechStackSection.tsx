import {
  ArrowRight,
  Box,
  Code2,
  Database,
  FolderOpen,
  Server,
  Shield,
  Terminal,
  type LucideIcon,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Reveal } from "@/components/landing/Reveal";
import { cn } from "@/lib/utils";

type TechStackId = "php" | "mariadb" | "apache" | "lxd" | "sftp" | "cloudflare";

interface RuntimeMetaLine {
  label: string;
  value: string;
}

interface TechStackItem {
  id: TechStackId;
  name: string;
  tag: string;
  icon: LucideIcon;
  windowTitle: string;
  snippet: (domain: string) => string;
  runtimeTitle: string;
  runtimeLines: readonly [RuntimeMetaLine, RuntimeMetaLine];
  footerNote: string;
}

const TECH_STACK_ITEMS: readonly TechStackItem[] = [
  {
    id: "php",
    name: "PHP 8.2 - 8.4",
    tag: "Runtime",
    icon: Code2,
    windowTitle: "php8.3-fpm · pool.conf",
    snippet: () =>
      [
        "; PHP-FPM ondemand per subdomain",
        "pm = ondemand",
        "php_admin_value[memory_limit] = 128M",
        "php_admin_value[max_execution_time] = 30",
        "php_admin_flag[display_errors] = off",
      ].join("\n"),
    runtimeTitle: "Fleksibel per proyek",
    runtimeLines: [
      { label: "framework", value: "Laravel, CodeIgniter 4, WordPress, Native PHP" },
      { label: "kontrol", value: "Pilih versi PHP & lihat ekstensi aktif di panel" },
    ],
    footerNote: "Ganti versi PHP per subdomain tanpa memengaruhi situs lain",
  },
  {
    id: "mariadb",
    name: "MariaDB",
    tag: "Database",
    icon: Database,
    windowTitle: "mariadb · 127.0.0.1:3306",
    snippet: () =>
      [
        "# Koneksi lokal privat per database",
        "DB_CONNECTION=mysql",
        "DB_HOST=127.0.0.1",
        "DB_PORT=3306",
        "DB_DATABASE=hp12345_app",
        "DB_USERNAME=hp12345_app",
      ].join("\n"),
    runtimeTitle: "Isolasi hak akses database",
    runtimeLines: [
      { label: "kapasitas", value: "Pemantauan ukuran database real-time" },
      { label: "kelola", value: "phpMyAdmin, reset password, dan cadangan SQL" },
    ],
    footerNote: "Kredensial dibuat terpisah dan tampil satu kali saat pembuatan",
  },
  {
    id: "apache",
    name: "Apache2",
    tag: "Web Server",
    icon: Server,
    windowTitle: "apache2 · mpm_event",
    snippet: (domain) =>
      [
        `# Routing subdomain *.${domain}`,
        "DocumentRoot /home/hosting/hp12345/tokobatik/public_html/public",
        "Options SymLinksIfOwnerMatch",
        "AllowOverride All",
        "# Maintenance mode: HTTP 503 + Retry-After: 300",
      ].join("\n"),
    runtimeTitle: "Konfigurasi web server rapi",
    runtimeLines: [
      { label: "routing", value: "mod_rewrite aktif & subfolder Document Root" },
      { label: "log", value: "Stream error log dan access log per subdomain" },
    ],
    footerNote: "Aktifkan mode pemeliharaan sementara langsung dari menu Domain",
  },
  {
    id: "lxd",
    name: "LXD Container",
    tag: "Isolasi",
    icon: Box,
    windowTitle: "lxd · hosting-server (Ubuntu 24.04)",
    snippet: () =>
      [
        "# Pemisahan layanan dari panel utama",
        "host      : binary Go + SQLite (WAL)",
        "container : Apache2 + PHP-FPM + MariaDB + SFTP",
        "root      : /home/hosting/hp12345/",
        "quota     : batas disk & proses per akun",
      ].join("\n"),
    runtimeTitle: "Lingkungan terpisah dari host",
    runtimeLines: [
      { label: "sistem", value: "Ubuntu 24.04 LTS di dalam kontainer khusus" },
      { label: "keamanan", value: "Isolasi izin direktori antar pengguna" },
    ],
    footerNote: "Mencegah gangguan atau akses silang antar akun di server yang sama",
  },
  {
    id: "sftp",
    name: "SFTP & File Manager",
    tag: "Akses File",
    icon: FolderOpen,
    windowTitle: "sftp · port 2222",
    snippet: (domain) =>
      [
        "# Akses lewat klien SFTP atau browser",
        `sftp -P 2222 hp12345@${domain}`,
        "sftp> ls public_html/",
        "# File Manager: editor teks, ekstrak & kompres ZIP",
      ].join("\n"),
    runtimeTitle: "Dua jalur pengelolaan file",
    runtimeLines: [
      { label: "browser", value: "Unggah, unduh folder ZIP, dan editor kode" },
      { label: "sftp", value: "Password SFTP dikelola mandiri di Pengaturan" },
    ],
    footerNote: "Direktori SFTP terkunci langsung ke ruang file milik akun",
  },
  {
    id: "cloudflare",
    name: "Cloudflare Tunnel",
    tag: "Jaringan",
    icon: Shield,
    windowTitle: "cloudflared · ingress",
    snippet: (domain) =>
      [
        "# Tunnel terenkripsi keluar tanpa port publik",
        `hostname : *.${domain}`,
        "protocol : HTTPS otomatis",
        "proteksi : Turnstile + batas permintaan",
      ].join("\n"),
    runtimeTitle: "Origin terlindungi dari pemindaian langsung",
    runtimeLines: [
      { label: "tls", value: "Sertifikat HTTPS aktif otomatis pada tiap subdomain" },
      { label: "cache", value: "Aset statis disajikan cepat melalui jaringan tepi" },
    ],
    footerNote: "Akses web dan panel dilindungi header keamanan ketat",
  },
];

interface TechStackSectionProps {
  baseDomain: string;
}

function renderSnippetLine(line: string): ReactNode {
  if (!line) {
    return " ";
  }
  const trimmed = line.trim();
  if (trimmed.startsWith("#") || trimmed.startsWith(";")) {
    return <span className="text-[#55645E] dark:text-[#788A83]">{line}</span>;
  }
  if (trimmed.startsWith("sftp ") || trimmed.startsWith("sftp>")) {
    const splitIdx = trimmed.startsWith("sftp>") ? 5 : 4;
    return (
      <>
        <span className="text-[#1D6F5A] dark:text-[#74E3BE]">{line.slice(0, splitIdx)}</span>
        <span className="text-[#2E6B3E] dark:text-[#A8DFC6]">{line.slice(splitIdx)}</span>
      </>
    );
  }
  const eqIdx = line.indexOf("=");
  if (eqIdx > 0) {
    return (
      <>
        <span className="text-[#1D6F5A] dark:text-[#74E3BE]">{line.slice(0, eqIdx)}</span>
        <span className="text-[#55645E] dark:text-[#788A83]">=</span>
        <span className="text-[#2E6B3E] dark:text-[#A8DFC6]">{line.slice(eqIdx + 1)}</span>
      </>
    );
  }
  const colonIdx = line.indexOf(":");
  if (colonIdx > 0 && !line.includes("https://")) {
    return (
      <>
        <span className="text-[#1D6F5A] dark:text-[#74E3BE]">{line.slice(0, colonIdx + 1)}</span>
        <span className="text-[#2E6B3E] dark:text-[#A8DFC6]">{line.slice(colonIdx + 1)}</span>
      </>
    );
  }
  return <span className="text-[#101A17] dark:text-[#EFF3F1]">{line}</span>;
}

export function TechStackSection({ baseDomain }: TechStackSectionProps) {
  const displayDomain = !baseDomain || baseDomain === "example.my.id" ? "hostp.my.id" : baseDomain;
  const [activeId, setActiveId] = useState<TechStackId>("php");
  const itemRefs = useRef<Partial<Record<TechStackId, HTMLButtonElement | null>>>({});
  const reduceMotion = useReducedMotion();

  const activeItem =
    TECH_STACK_ITEMS.find((item) => item.id === activeId) ?? TECH_STACK_ITEMS[0];
  const snippetLines = activeItem.snippet(displayDomain).split("\n");

  function handleItemKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex = currentIndex;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % TECH_STACK_ITEMS.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + TECH_STACK_ITEMS.length) % TECH_STACK_ITEMS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = TECH_STACK_ITEMS.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextItem = TECH_STACK_ITEMS[nextIndex];
    setActiveId(nextItem.id);
    itemRefs.current[nextItem.id]?.focus();
  }

  return (
    <section id="stack" className="scroll-mt-24 border-t border-border-hairline">
      <div className="mx-auto w-full max-w-[1380px] px-5 py-24 sm:px-8 lg:px-10 lg:py-32">
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[minmax(0,0.86fr)_minmax(0,1.14fr)] lg:gap-16 xl:gap-20">
          <Reveal>
            <h2 className="text-3xl font-semibold leading-[1.06] tracking-[-0.03em] [text-wrap:balance] sm:text-4xl lg:text-[2.75rem]">
              <span className="block text-text-primary">Stack produksi yang teruji.</span>
              <span className="block text-text-muted">Dikelola dalam satu antarmuka.</span>
            </h2>
            <p className="mt-4 max-w-md text-[15px] leading-relaxed text-text-secondary [text-wrap:pretty] sm:text-base">
              Enam komponen inti yang bekerja bersama untuk menjalankan aplikasi PHP modern secara
              stabil dan terisolasi.
            </p>

            <div
              role="group"
              aria-label="Pilih komponen teknologi"
              className="mt-9 space-y-1.5"
            >
              {TECH_STACK_ITEMS.map((item, idx) => {
                const Icon = item.icon;
                const isSelected = item.id === activeItem.id;
                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      itemRefs.current[item.id] = el;
                    }}
                    type="button"
                    aria-pressed={isSelected}
                    tabIndex={isSelected ? 0 : -1}
                    onClick={() => setActiveId(item.id)}
                    onKeyDown={(e) => handleItemKeyDown(e, idx)}
                    className={cn(
                      "group relative flex min-h-12 w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
                      isSelected
                        ? "text-text-primary"
                        : "text-text-secondary [@media(hover:hover)]:hover:bg-surface-hover/65 [@media(hover:hover)]:hover:text-text-primary",
                    )}
                  >
                    {isSelected ? (
                      <m.span
                        layoutId="tech-stack-active-bg"
                        transition={
                          reduceMotion
                            ? { duration: 0 }
                            : { type: "spring", stiffness: 500, damping: 38 }
                        }
                        aria-hidden="true"
                        className="absolute inset-0 rounded-lg bg-[#E5EDE8] dark:bg-[#1B2220]"
                      />
                    ) : null}

                    <span className="relative z-10 flex min-w-0 items-center gap-3">
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0 transition-colors duration-150",
                          isSelected
                            ? "text-brand-accent"
                            : "text-text-muted [@media(hover:hover)]:group-hover:text-text-primary",
                        )}
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      <span className="truncate text-[14.5px] font-medium">{item.name}</span>
                    </span>

                    {isSelected ? (
                      <ArrowRight
                        className="relative z-10 h-4 w-4 shrink-0 text-text-primary transition-transform duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:group-hover:translate-x-0.5"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                    ) : (
                      <span className="relative z-10 shrink-0 font-mono text-[11px] text-text-muted tabular-nums">
                        {item.tag}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </Reveal>

          <Reveal delay={0.08} className="min-w-0">
            <div className="overflow-hidden rounded-lg border border-border-hairline bg-surface dark:bg-[#131817]">
              <div className="flex items-center justify-between gap-3 border-b border-border-hairline bg-surface-inset/50 px-4 py-3">
                <span className="inline-flex min-w-0 items-center gap-2 font-mono text-[12px] text-text-secondary">
                  <Terminal
                    className="h-3.5 w-3.5 shrink-0 text-brand-accent"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <span className="truncate">{activeItem.windowTitle}</span>
                </span>
                <span className="shrink-0 font-mono text-[11px] text-text-muted">
                  {activeItem.tag}
                </span>
              </div>

              <m.div
                key={activeItem.id}
                initial={reduceMotion ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={
                  reduceMotion ? { duration: 0 } : { duration: 0.16, ease: [0.22, 1, 0.36, 1] }
                }
                className="min-h-[300px] overflow-x-auto p-5 font-mono text-[12.5px] leading-[1.8] sm:min-h-[320px] sm:p-7 sm:text-[13px]"
              >
                <pre className="tabular-nums">
                  <code className="block space-y-0.5">
                    {snippetLines.map((line, idx) => (
                      <span key={idx} className="block whitespace-pre">
                        {renderSnippetLine(line)}
                      </span>
                    ))}
                  </code>
                </pre>

                <div className="mt-6 space-y-1.5 border-t border-border-hairline/70 pt-5">
                  <p className="font-medium text-brand-accent">{activeItem.runtimeTitle}</p>
                  {activeItem.runtimeLines.map((meta) => (
                    <p key={meta.label} className="flex flex-wrap gap-x-4 text-[12px]">
                      <span className="w-24 shrink-0 text-text-muted">{meta.label}</span>
                      <span className="text-text-primary tabular-nums">{meta.value}</span>
                    </p>
                  ))}
                </div>
              </m.div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-hairline bg-surface-inset/50 px-5 py-3 font-mono text-[12px]">
                <span className="text-text-muted">{activeItem.footerNote}</span>
                <span className="shrink-0 font-medium text-status-active">Tersedia</span>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
