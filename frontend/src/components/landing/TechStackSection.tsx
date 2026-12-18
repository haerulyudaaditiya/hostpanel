import {
  ArrowRight,
  CheckCircle2,
  Code2,
  Database,
  FileCode2,
  FolderOpen,
  Globe,
  Layers,
  Terminal,
  type LucideIcon,
} from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Reveal } from "@/components/landing/Reveal";
import { cn } from "@/lib/utils";

type TechStackId =
  | "laravel"
  | "codeigniter"
  | "wordpress"
  | "native-php"
  | "mariadb"
  | "files-sftp";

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
    id: "laravel",
    name: "Laravel",
    tag: "PHP 8.2 - 8.4",
    icon: Layers,
    windowTitle: "~/tokobatik · .env",
    snippet: (domain) =>
      [
        "# .env produksi di HostPanel",
        `APP_URL=https://tokobatik.${domain}`,
        "DB_CONNECTION=mysql",
        "DB_HOST=127.0.0.1",
        "DB_PORT=3306",
        "DB_DATABASE=tokobatik_db",
        "DB_USERNAME=tokobatik_db",
      ].join("\n"),
    runtimeTitle: "Konfigurasi aktif di HostPanel",
    runtimeLines: [
      { label: "root", value: "public/ · PHP 8.2 / 8.3 / 8.4" },
      { label: "database", value: "127.0.0.1:3306 · MariaDB lokal" },
    ],
    footerNote: "Arahkan subdomain ke folder public/ dari menu Domain",
  },
  {
    id: "codeigniter",
    name: "CodeIgniter 4",
    tag: "PHP 8.2 - 8.4",
    icon: Code2,
    windowTitle: "~/kantin-kampus · App.php",
    snippet: (domain) =>
      [
        "// app/Config/App.php",
        `public string $baseURL = 'https://kantin-kampus.${domain}/';`,
        "",
        "// app/Config/Database.php",
        "'hostname' => '127.0.0.1',",
        "'port'     => 3306,",
        "'DBDriver' => 'MySQLi',",
      ].join("\n"),
    runtimeTitle: "Routing bersih aktif otomatis",
    runtimeLines: [
      { label: "root", value: "public/ · Rewrite URL aktif" },
      { label: "runtime", value: "PHP 8.2 / 8.3 / 8.4 per subdomain" },
    ],
    footerNote: "Ubah versi PHP per subdomain tanpa mengganggu proyek lain",
  },
  {
    id: "wordpress",
    name: "WordPress",
    tag: "CMS",
    icon: Globe,
    windowTitle: "~/tokobatik · wp-config.php",
    snippet: () =>
      [
        "// Ekstrak ZIP langsung lewat File Manager",
        "define( 'DB_NAME', 'tokobatik_wp' );",
        "define( 'DB_USER', 'tokobatik_wp' );",
        "define( 'DB_PASSWORD', '<YOUR_DB_PASSWORD>' );",
        "define( 'DB_HOST', '127.0.0.1' );",
      ].join("\n"),
    runtimeTitle: "Paket CMS dapat dipasang dari browser",
    runtimeLines: [
      { label: "arsip", value: "Unggah & ekstrak ZIP di File Manager" },
      { label: "database", value: "Kelola tabel & impor SQL via phpMyAdmin" },
    ],
    footerNote: "Mendukung tema, plugin, dan impor basis data SQL",
  },
  {
    id: "native-php",
    name: "Native PHP",
    tag: "CUSTOM",
    icon: FileCode2,
    windowTitle: "~/kantin-kampus · database.php",
    snippet: () =>
      [
        "// config/database.php",
        "$pdo = new PDO(",
        "  'mysql:host=127.0.0.1;port=3306;dbname=kantin_db;charset=utf8mb4',",
        "  'kantin_db',",
        "  '<YOUR_DB_PASSWORD>'",
        ");",
      ].join("\n"),
    runtimeTitle: "Struktur ringan untuk tugas & proyek custom",
    runtimeLines: [
      { label: "root", value: "public_html/ · Terisolasi per akun" },
      { label: "debug", value: "Pantau log error PHP langsung dari panel" },
    ],
    footerNote: "Cocok untuk proyek kuliah, portofolio, dan aplikasi ringan",
  },
  {
    id: "mariadb",
    name: "MariaDB & phpMyAdmin",
    tag: "DATABASE",
    icon: Database,
    windowTitle: "~/mariadb · 127.0.0.1:3306",
    snippet: (domain) =>
      [
        "# Kredensial privat per database",
        "Host      : 127.0.0.1",
        "Port      : 3306",
        "Database  : tokobatik_db",
        "Pengguna  : tokobatik_db",
        `phpMyAdmin: https://pma.${domain}`,
      ].join("\n"),
    runtimeTitle: "Database terisolasi per akun",
    runtimeLines: [
      { label: "akses", value: "Kredensial terpisah untuk tiap database" },
      { label: "keamanan", value: "Password tampil satu kali saat dibuat" },
    ],
    footerNote: "Kelola tabel, kueri, dan ekspor SQL lewat phpMyAdmin",
  },
  {
    id: "files-sftp",
    name: "File Manager & SFTP",
    tag: "KELOLA FILE",
    icon: FolderOpen,
    windowTitle: "~/tokobatik · sftp",
    snippet: (domain) =>
      [
        "# Kelola file dari browser atau SFTP",
        "# Upload, ekstrak ZIP, dan editor teks bawaan",
        `sftp -P 2222 tokobatik@${domain}`,
      ].join("\n"),
    runtimeTitle: "Akses file aman di ruang privat",
    runtimeLines: [
      { label: "browser", value: "Ekstrak ZIP & editor kode hingga 1 MiB" },
      { label: "upload", value: "Mengikuti kuota paket hingga 95 MB" },
    ],
    footerNote: "Akses SFTP port 2222 tersedia bila diaktifkan administrator",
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
  if (trimmed.startsWith("#") || trimmed.startsWith("//")) {
    return <span className="text-[#55645E] dark:text-[#788A83]">{line}</span>;
  }
  if (trimmed.startsWith("define(")) {
    const firstQuote = line.indexOf("'");
    const secondQuote = firstQuote >= 0 ? line.indexOf("'", firstQuote + 1) : -1;
    if (firstQuote >= 0 && secondQuote > firstQuote) {
      return (
        <>
          <span className="text-[#1D6F5A] dark:text-[#74E3BE]">{line.slice(0, firstQuote)}</span>
          <span className="text-[#2E6B3E] dark:text-[#A8DFC6]">
            {line.slice(firstQuote, secondQuote + 1)}
          </span>
          <span className="text-[#101A17] dark:text-[#EFF3F1]">{line.slice(secondQuote + 1)}</span>
        </>
      );
    }
  }
  if (trimmed.startsWith("sftp ")) {
    return (
      <>
        <span className="text-[#1D6F5A] dark:text-[#74E3BE]">sftp</span>
        <span className="text-[#2E6B3E] dark:text-[#A8DFC6]">{line.slice(4)}</span>
      </>
    );
  }
  const arrowIdx = line.indexOf("=>");
  if (arrowIdx > 0) {
    return (
      <>
        <span className="text-[#1D6F5A] dark:text-[#74E3BE]">{line.slice(0, arrowIdx)}</span>
        <span className="text-[#55645E] dark:text-[#788A83]">=&gt;</span>
        <span className="text-[#2E6B3E] dark:text-[#A8DFC6]">{line.slice(arrowIdx + 2)}</span>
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
  if (colonIdx > 0 && !line.includes("https://") && !line.includes("mysql:")) {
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
  const [activeId, setActiveId] = useState<TechStackId>("laravel");
  const itemRefs = useRef<Partial<Record<TechStackId, HTMLButtonElement | null>>>({});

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
    <section
      id="stack"
      className="scroll-mt-24 border-t border-border-hairline"
    >
      <div className="mx-auto w-full max-w-[1380px] px-5 py-24 sm:px-8 lg:px-10 lg:py-32">
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[minmax(0,0.86fr)_minmax(0,1.14fr)] lg:gap-16 xl:gap-20">
          <Reveal>
            <p className="font-mono text-xs font-medium uppercase tracking-[0.14em] text-brand-accent">
              DUKUNGAN TEKNOLOGI
            </p>
            <h2 className="mt-3 text-3xl font-semibold leading-[1.06] tracking-[-0.03em] [text-wrap:balance] sm:text-4xl lg:text-[2.75rem]">
              <span className="block text-text-primary">Pakai stack favorit Anda.</span>
              <span className="block text-text-muted">Jalan langsung tanpa repot.</span>
            </h2>
            <p className="mt-4 max-w-md text-[15px] leading-relaxed text-text-secondary [text-wrap:pretty] sm:text-base">
              Lingkungan hosting sudah dikonfigurasi untuk aplikasi web populer. Atur koneksi,
              unggah proyek, dan langsung jalankan.
            </p>

            <div
              role="group"
              aria-label="Pilih teknologi yang didukung"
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
                      "group flex min-h-12 w-full items-center justify-between gap-3 rounded-[12px] px-3 py-2.5 text-left transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
                      isSelected
                        ? "bg-[#E5EDE8] text-text-primary dark:bg-[#1B2220]"
                        : "text-text-secondary [@media(hover:hover)]:hover:bg-surface-hover/65 [@media(hover:hover)]:hover:text-text-primary",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-3">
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
                        className="h-4 w-4 shrink-0 text-text-primary transition-transform duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:group-hover:translate-x-0.5"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                    ) : (
                      <span className="shrink-0 font-mono text-[11px] uppercase tracking-[0.06em] text-text-muted tabular-nums">
                        {item.tag}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </Reveal>

          <Reveal delay={0.1} className="min-w-0">
            <div className="overflow-hidden rounded-[18px] border border-border-hairline bg-white shadow-[0_14px_40px_-16px_rgba(16,24,20,0.10),0_2px_6px_-2px_rgba(16,24,20,0.04)] dark:bg-[#131817] dark:shadow-[0_20px_50px_-18px_rgba(0,0,0,0.65)]">
              <div className="flex items-center justify-between gap-3 border-b border-border-hairline bg-surface-inset/50 px-4 py-3">
                <span className="inline-flex min-w-0 items-center gap-2 font-mono text-[12px] text-text-secondary">
                  <Terminal className="h-3.5 w-3.5 shrink-0 text-brand-accent" strokeWidth={1.5} aria-hidden="true" />
                  <span className="truncate">{activeItem.windowTitle}</span>
                </span>
                <span className="shrink-0 font-mono text-[10.5px] uppercase tracking-[0.08em] text-text-muted">
                  {activeItem.tag}
                </span>
              </div>

              <div
                key={activeItem.id}
                className="panel-tab-enter min-h-[300px] overflow-x-auto p-5 font-mono text-[12.5px] leading-[1.8] sm:min-h-[320px] sm:p-7 sm:text-[13px]"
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
                  <p className="font-medium text-[#1D6F5A] dark:text-[#74E3BE]">
                    * {activeItem.runtimeTitle}
                  </p>
                  {activeItem.runtimeLines.map((meta) => (
                    <p key={meta.label} className="flex flex-wrap gap-x-4 text-[12px]">
                      <span className="w-20 shrink-0 text-text-muted">{meta.label}</span>
                      <span className="text-text-primary tabular-nums">{meta.value}</span>
                    </p>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-hairline bg-surface-inset/50 px-5 py-3 font-mono text-[12px]">
                <span className="text-text-muted">{activeItem.footerNote}</span>
                <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-brand-accent">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  <span>Tervalidasi</span>
                </span>
              </div>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
