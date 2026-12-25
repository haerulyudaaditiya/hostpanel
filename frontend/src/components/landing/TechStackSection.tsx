import {
  ArrowRight,
  Box,
  Code2,
  Database,
  FolderOpen,
  Layers,
  Server,
  Shield,
  Terminal,
  type LucideIcon,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Reveal } from "@/components/landing/Reveal";
import { SegmentedControl, type SegmentedOption } from "@/components/ui/segmented-control";
import { cn } from "@/lib/utils";

type StackCategory = "runtime" | "data" | "security";
type TechStackId = "php" | "apache" | "panel" | "mariadb" | "sftp" | "lxd" | "cloudflare";

interface RuntimeMetaLine {
  label: string;
  value: string;
}

interface TechStackItem {
  id: TechStackId;
  category: StackCategory;
  name: string;
  tag: string;
  icon: LucideIcon;
  windowTitle: string;
  snippet: (domain: string) => string;
  runtimeTitle: string;
  runtimeLines: readonly [RuntimeMetaLine, RuntimeMetaLine];
  footerNote: string;
}

const CATEGORY_OPTIONS: SegmentedOption<StackCategory>[] = [
  { value: "runtime", label: "Runtime Web" },
  { value: "data", label: "Database & File" },
  { value: "security", label: "Keamanan & Isolasi" },
];

const TECH_STACK_ITEMS: readonly TechStackItem[] = [
  {
    id: "php",
    category: "runtime",
    name: "PHP 8.2 / 8.3 / 8.4",
    tag: "Runtime",
    icon: Code2,
    windowTitle: "php8.3 · pool.conf",
    snippet: () =>
      [
        "; Konfigurasi PHP terpisah per subdomain",
        "memory_limit = 128M",
        "max_execution_time = 30",
        "display_errors = off",
        "upload_max_filesize = sesuai paket",
      ].join("\n"),
    runtimeTitle: "Fleksibel per proyek",
    runtimeLines: [
      { label: "framework", value: "Laravel, CodeIgniter 4, WordPress, Native PHP" },
      { label: "kontrol", value: "Ganti versi PHP, aksi cepat Laravel/CI4, dan Cron Jobs (WIB)" },
    ],
    footerNote: "Perubahan versi PHP satu situs tidak memengaruhi situs lain",
  },
  {
    id: "apache",
    category: "runtime",
    name: "Apache2",
    tag: "Web Server",
    icon: Server,
    windowTitle: "apache2 · site.conf",
    snippet: (domain) =>
      [
        `# Routing subdomain *.${domain}`,
        "DocumentRoot /home/hosting/hp12345/tokobatik/public_html/public",
        "AllowOverride All",
        "Options SymLinksIfOwnerMatch",
        "# Mode pemeliharaan: HTTP 503 + Retry-After: 300",
      ].join("\n"),
    runtimeTitle: "Routing aplikasi rapi",
    runtimeLines: [
      { label: "routing", value: "Aturan .htaccess & subfolder Document Root" },
      { label: "log", value: "Stream error log dan access log per subdomain" },
    ],
    footerNote: "Mode pemeliharaan sementara aktif satu klik dari menu Domain",
  },
  {
    id: "panel",
    category: "runtime",
    name: "Go + React",
    tag: "Control Panel",
    icon: Layers,
    windowTitle: "hostpanel · runtime",
    snippet: () =>
      [
        "# Panel ringan dengan alur deploy modern",
        "backend  : Go (binary tunggal) + SQLite",
        "deploy   : Git Deploy (GitHub App + Composer)",
        "tooling  : Editor .env, Cron Jobs (WIB), Aksi Cepat",
        "tema     : Light & Dark mode sinkron",
      ].join("\n"),
    runtimeTitle: "Antarmuka cepat & bersih",
    runtimeLines: [
      { label: "deploy", value: "Git Deploy (GitHub App + Composer) & editor .env" },
      { label: "otomasi", value: "Cron Jobs (WIB) & aksi cepat Laravel / CodeIgniter 4" },
    ],
    footerNote: "Seluruh aksi panel tercatat otomatis pada riwayat aktivitas",
  },
  {
    id: "mariadb",
    category: "data",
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
        "DB_DATABASE=hp12345_toko",
        "DB_USERNAME=hp12345_toko",
      ].join("\n"),
    runtimeTitle: "Isolasi hak akses database",
    runtimeLines: [
      { label: "kapasitas", value: "Pemantauan ukuran database real-time" },
      { label: "kelola", value: "phpMyAdmin, reset password, dan cadangan SQL" },
    ],
    footerNote: "Kredensial dibuat terpisah dan tampil satu kali saat pembuatan",
  },
  {
    id: "sftp",
    category: "data",
    name: "SFTP & File Manager",
    tag: "Akses File",
    icon: FolderOpen,
    windowTitle: "sftp · port 2222",
    snippet: (domain) =>
      [
        "# Akses lewat klien SFTP atau browser",
        `sftp -P 2222 hp12345@${domain}`,
        "sftp> ls public_html/",
        "# File Manager: editor teks, salin, ekstrak & kompres ZIP",
      ].join("\n"),
    runtimeTitle: "Dua jalur pengelolaan file",
    runtimeLines: [
      { label: "browser", value: "Unggah, unduh folder ZIP, dan editor kode" },
      { label: "sftp", value: "Password SFTP dikelola mandiri di Pengaturan" },
    ],
    footerNote: "Direktori SFTP terkunci langsung ke ruang file milik akun",
  },
  {
    id: "lxd",
    category: "security",
    name: "LXD Container",
    tag: "Isolasi",
    icon: Box,
    windowTitle: "lxd · hosting-server (Ubuntu 24.04)",
    snippet: () =>
      [
        "# Pemisahan layanan dari host panel",
        "host      : HostPanel control plane",
        "container : Apache2 + PHP + MariaDB + SFTP",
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
    id: "cloudflare",
    category: "security",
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
    return <span className="text-text-muted">{line}</span>;
  }
  if (trimmed.startsWith("sftp ") || trimmed.startsWith("sftp>")) {
    const splitIdx = trimmed.startsWith("sftp>") ? 5 : 4;
    return (
      <>
        <span className="text-brand-accent">{line.slice(0, splitIdx)}</span>
        <span className="text-text-primary">{line.slice(splitIdx)}</span>
      </>
    );
  }
  const eqIdx = line.indexOf("=");
  if (eqIdx > 0) {
    return (
      <>
        <span className="text-brand-accent">{line.slice(0, eqIdx)}</span>
        <span className="text-text-muted">=</span>
        <span className="text-text-primary">{line.slice(eqIdx + 1)}</span>
      </>
    );
  }
  const colonIdx = line.indexOf(":");
  if (colonIdx > 0 && !line.includes("https://")) {
    return (
      <>
        <span className="text-brand-accent">{line.slice(0, colonIdx + 1)}</span>
        <span className="text-text-primary">{line.slice(colonIdx + 1)}</span>
      </>
    );
  }
  return <span className="text-text-primary">{line}</span>;
}

export function TechStackSection({ baseDomain }: TechStackSectionProps) {
  const displayDomain = !baseDomain || baseDomain === "example.my.id" ? "hostp.my.id" : baseDomain;
  const [activeCategory, setActiveCategory] = useState<StackCategory>("runtime");
  const [activeId, setActiveId] = useState<TechStackId>("php");
  const itemRefs = useRef<Partial<Record<TechStackId, HTMLButtonElement | null>>>({});
  const reduceMotion = useReducedMotion();

  const categoryItems = TECH_STACK_ITEMS.filter((item) => item.category === activeCategory);
  const activeItem =
    categoryItems.find((item) => item.id === activeId) ?? categoryItems[0] ?? TECH_STACK_ITEMS[0];
  const snippetLines = activeItem.snippet(displayDomain).split("\n");

  function handleCategoryChange(nextCategory: StackCategory) {
    setActiveCategory(nextCategory);
    const firstInCategory = TECH_STACK_ITEMS.find((item) => item.category === nextCategory);
    if (firstInCategory) {
      setActiveId(firstInCategory.id);
    }
  }

  function handleItemKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex = currentIndex;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % categoryItems.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + categoryItems.length) % categoryItems.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = categoryItems.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextItem = categoryItems[nextIndex];
    setActiveId(nextItem.id);
    itemRefs.current[nextItem.id]?.focus();
  }

  return (
    <section id="stack" className="scroll-mt-24 border-t border-border-hairline">
      <div className="mx-auto w-full max-w-[1380px] px-5 py-20 sm:px-8 lg:px-10 lg:py-28">
        <Reveal className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-semibold leading-[1.06] tracking-[-0.03em] [text-wrap:balance] sm:text-4xl lg:text-[2.75rem]">
              <span className="text-text-primary">Stack produksi yang teruji.</span>{" "}
              <span className="text-text-muted">Spesifikasi terbuka di satu tempat.</span>
            </h2>
            <p className="mt-4 text-[15px] leading-relaxed text-text-secondary [text-wrap:pretty] sm:text-base">
              Telusuri komponen runtime web, database, dan lapisan isolasi yang menopang setiap
              situs di HostPanel.
            </p>
          </div>

          <SegmentedControl
            options={CATEGORY_OPTIONS}
            value={activeCategory}
            onChange={handleCategoryChange}
            ariaLabel="Kategori teknologi"
            className="self-start overflow-x-auto lg:self-end"
          />
        </Reveal>

        <div className="mt-10 grid grid-cols-1 items-start gap-8 lg:mt-12 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)] lg:gap-12">
          <Reveal delay={0.04}>
            <div
              role="group"
              aria-label="Pilih komponen teknologi"
              className="divide-y divide-border-hairline rounded-lg border border-border-hairline bg-surface p-2"
            >
              {categoryItems.map((item, idx) => {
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
                      "group relative flex min-h-14 w-full items-center justify-between gap-3 rounded-md px-3.5 py-3 text-left transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
                      isSelected
                        ? "text-text-primary"
                        : "text-text-secondary [@media(hover:hover)]:hover:text-text-primary",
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
                        className="absolute inset-0 rounded-md bg-brand-accent-soft"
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
                        className="relative z-10 h-4 w-4 shrink-0 text-brand-accent transition-transform duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:group-hover:translate-x-0.5"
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

          <Reveal delay={0.1} className="min-w-0">
            <div className="landing-focal-card overflow-hidden rounded-xl">
              <div className="flex items-center justify-between gap-3 border-b border-border-hairline bg-surface-inset px-4 py-3 sm:px-5">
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
                className="min-h-[280px] overflow-x-auto p-5 font-mono text-[12.5px] leading-[1.8] sm:min-h-[300px] sm:p-7 sm:text-[13px]"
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

                <div className="mt-6 space-y-1.5 border-t border-border-hairline pt-5">
                  <p className="font-sans text-[13.5px] font-semibold text-brand-accent">
                    {activeItem.runtimeTitle}
                  </p>
                  {activeItem.runtimeLines.map((meta) => (
                    <p key={meta.label} className="flex flex-wrap gap-x-4 text-[12px]">
                      <span className="w-24 shrink-0 text-text-muted">{meta.label}</span>
                      <span className="font-sans text-text-primary tabular-nums">{meta.value}</span>
                    </p>
                  ))}
                </div>
              </m.div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-hairline bg-surface-inset px-5 py-3 text-[12px]">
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
