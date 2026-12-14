import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Menu,
  Search,
  X,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { CopyButton } from "@/components/shared/copy-button";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { buttonVariants } from "@/components/ui/button";
import { DitherArtwork } from "@/components/ui/dither-artwork";
import { api, type PanelOverview } from "@/lib/api";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { cn } from "@/lib/utils";

interface TocItem {
  id: string;
  label: string;
}

interface DocsTopic {
  id: string;
  group: string;
  title: string;
  lead: string;
  toc: readonly TocItem[];
  keywords: string;
}

const DOC_TOPICS: readonly DocsTopic[] = [
  {
    id: "ringkasan",
    group: "MULAI CEPAT",
    title: "Ringkasan",
    lead: "Gambaran arsitektur layanan hosting PHP, database MariaDB, dan batas operasional pada HostPanel.",
    toc: [
      { id: "arsitektur", label: "Arsitektur Hosting" },
      { id: "spesifikasi", label: "Spesifikasi & Batas" },
    ],
    keywords: "ringkasan overview arsitektur apache php mariadb",
  },
  {
    id: "alur-deploy",
    group: "MULAI CEPAT",
    title: "Alur Deploy Pertama",
    lead: "Tiga langkah tercepat untuk menayangkan proyek PHP atau HTML dari komputer lokal ke subdomain aktif.",
    toc: [
      { id: "langkah-1", label: "1. Buat Subdomain" },
      { id: "langkah-2", label: "2. Unggah & Ekstrak ZIP" },
      { id: "langkah-3", label: "3. Verifikasi & Cek Log" },
    ],
    keywords: "deploy pertama upload zip extract subdomain launch",
  },
  {
    id: "subdomain-php",
    group: "HOSTING & PHP",
    title: "Subdomain & Versi PHP",
    lead: "Setiap subdomain memiliki VirtualHost Apache dan soket PHP-FPM terpisah yang dapat diganti inline.",
    toc: [
      { id: "aturan-subdomain", label: "Aturan Penamaan" },
      { id: "multi-php", label: "Multi-PHP 8.2 / 8.3 / 8.4" },
    ],
    keywords: "subdomain domain php 8.2 8.3 8.4 fpm vhost",
  },
  {
    id: "file-manager",
    group: "HOSTING & PHP",
    title: "File Manager & Batas Upload",
    lead: "Kelola file web langsung dari browser dengan editor kode, unggah multi-file, dan ekstraksi arsip ZIP.",
    toc: [
      { id: "batas-upload", label: "Batas Unggah & Ekstraksi" },
      { id: "direktori-sistem", label: "Direktori Terlindungi" },
    ],
    keywords: "file manager upload zip extract editor batas 95mb",
  },
  {
    id: "koneksi-mariadb",
    group: "DATABASE & AKSES",
    title: "Koneksi MariaDB",
    lead: "Hubungkan aplikasi PHP ke database MariaDB lokal menggunakan PDO atau mysqli dengan host 127.0.0.1.",
    toc: [
      { id: "format-kredensial", label: "Format Nama & Host" },
      { id: "snippet-pdo", label: "Snippet PHP PDO" },
      { id: "snippet-mysqli", label: "Snippet mysqli" },
    ],
    keywords: "database mariadb mysql pdo mysqli phpmyadmin 127.0.0.1",
  },
  {
    id: "sftp-terminal",
    group: "DATABASE & AKSES",
    title: "SFTP & Web Terminal",
    lead: "Status dan panduan penggunaan akses SFTP (FileZilla) serta Web Terminal sesuai konfigurasi server.",
    toc: [
      { id: "akses-sftp", label: "Koneksi SFTP" },
      { id: "web-terminal", label: "Web Terminal" },
    ],
    keywords: "sftp filezilla ssh port 22 web terminal ttyd",
  },
  {
    id: "error-logs",
    group: "OPERASIONAL",
    title: "Membaca Error Logs",
    lead: "Diagnosis cepat error 500, warning PHP, dan masalah rewrite Apache melalui log terisolasi per akun.",
    toc: [
      { id: "lokasi-log", label: "Lokasi & Format Log" },
      { id: "cara-debug", label: "Langkah Debugging" },
    ],
    keywords: "error log 500 apache php debug .logs/error.log",
  },
  {
    id: "kuota-paket",
    group: "OPERASIONAL",
    title: "Kuota & Batas Paket",
    lead: "Cara kerja batas disk, jumlah subdomain, database MariaDB, dan tindakan saat kuota mencapai 90% atau 100%.",
    toc: [
      { id: "ambang-peringatan", label: "Ambang Peringatan" },
      { id: "perubahan-paket", label: "Perubahan Paket" },
    ],
    keywords: "kuota quota disk limit upgrade paket starter",
  },
];

const GROUP_ORDER = [
  "MULAI CEPAT",
  "HOSTING & PHP",
  "DATABASE & AKSES",
  "OPERASIONAL",
] as const;

function CopySpecRow({
  badge,
  value,
  hint,
}: {
  badge: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-border-hairline bg-surface-inset px-3 py-2.5">
      <span className="inline-flex shrink-0 items-center rounded-md border border-border-strong bg-surface px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-brand-accent">
        {badge}
      </span>
      <code className="min-w-0 flex-1 truncate font-mono text-xs text-text-primary">{value}</code>
      {hint ? <span className="hidden text-[11px] text-text-muted sm:inline">{hint}</span> : null}
      <CopyButton
        value={value}
        variant="ghost"
        size="sm"
        label="Salin"
        copiedMessage={`${badge} disalin`}
        className="h-7 px-2 text-[11px]"
      />
    </div>
  );
}

function CodeBlock({
  badge,
  title,
  code,
}: {
  badge: string;
  title: string;
  code: string;
}) {
  return (
    <div className="overflow-hidden rounded-[12px] border border-border-hairline bg-surface-inset">
      <div className="flex items-center justify-between gap-2 border-b border-border-hairline px-3.5 py-2">
        <div className="flex items-center gap-2">
          <span className="rounded border border-border-strong bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-brand-accent">
            {badge}
          </span>
          <span className="font-mono text-[11px] text-text-muted">{title}</span>
        </div>
        <CopyButton
          value={code}
          variant="ghost"
          size="sm"
          label="Salin"
          copiedMessage={`${badge} disalin`}
          className="h-7 px-2 text-[11px]"
        />
      </div>
      <pre className="overflow-x-auto p-4 font-mono text-xs leading-6 text-text-primary">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function SpecTable({ rows }: { rows: readonly [string, string, string][] }) {
  return (
    <div className="overflow-x-auto rounded-[12px] border border-border-hairline bg-surface">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border-hairline text-xs font-medium text-text-muted">
            <th className="px-4 py-2.5">Parameter</th>
            <th className="px-4 py-2.5">Nilai / Batas</th>
            <th className="px-4 py-2.5">Keterangan</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-hairline text-xs">
          {rows.map(([param, val, note]) => (
            <tr key={param}>
              <td className="px-4 py-3 font-medium text-text-primary whitespace-nowrap">{param}</td>
              <td className="px-4 py-3 font-mono text-text-primary tabular-nums whitespace-nowrap">
                {val}
              </td>
              <td className="px-4 py-3 text-text-secondary">{note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DocSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-20 space-y-3 border-b border-border-hairline pb-8 last:border-b-0">
      <h2 className="text-lg font-semibold tracking-tight text-text-primary">{title}</h2>
      {children}
    </section>
  );
}

export function DocsPage() {
  const { user } = useAuth();
  const reduceMotion = useReducedMotion();
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeTopicId, setActiveTopicId] = useState<string>(DOC_TOPICS[0].id);
  const [activeAnchor, setActiveAnchor] = useState<string>(DOC_TOPICS[0].toc[0].id);
  const [baseDomain, setBaseDomain] = useState("example.my.id");
  const [overview, setOverview] = useState<PanelOverview | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .publicStatus()
      .then((status) => {
        if (!cancelled && status.base_domain) {
          setBaseDomain(status.base_domain);
        }
      })
      .catch(() => {
        // Fallback baseDomain already set.
      });

    if (user && user.role !== "admin" && user.status === "active") {
      api
        .panelOverview()
        .then((ov) => {
          if (!cancelled) {
            setOverview(ov);
            if (ov.base_domain) {
              setBaseDomain(ov.base_domain);
            }
          }
        })
        .catch(() => {
          // Optional account metadata on public docs.
        });
    }

    return () => {
      cancelled = true;
    };
  }, [user]);

  const activeTopicIndex = DOC_TOPICS.findIndex((t) => t.id === activeTopicId);
  const activeTopic = DOC_TOPICS[activeTopicIndex >= 0 ? activeTopicIndex : 0];
  const prevTopic = activeTopicIndex > 0 ? DOC_TOPICS[activeTopicIndex - 1] : null;
  const nextTopic =
    activeTopicIndex >= 0 && activeTopicIndex < DOC_TOPICS.length - 1
      ? DOC_TOPICS[activeTopicIndex + 1]
      : null;

  useEffect(() => {
    setActiveAnchor(activeTopic.toc[0].id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [activeTopic.id, activeTopic.toc]);

  useEffect(() => {
    const elements = activeTopic.toc
      .map((item) => document.getElementById(item.id))
      .filter((el): el is HTMLElement => el !== null);
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((e) => e.isIntersecting);
        if (visible?.target.id) {
          setActiveAnchor(visible.target.id);
        }
      },
      { rootMargin: "-18% 0px -65% 0px", threshold: 0.1 },
    );

    for (const el of elements) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [activeTopic]);

  const trimmedQuery = query.trim().toLowerCase();

  const groupedTopics = useMemo(() => {
    return GROUP_ORDER.map((group) => ({
      group,
      items: DOC_TOPICS.filter((topic) => {
        if (topic.group !== group) return false;
        if (!trimmedQuery) return true;
        return (
          topic.title.toLowerCase().includes(trimmedQuery) ||
          topic.lead.toLowerCase().includes(trimmedQuery) ||
          topic.keywords.toLowerCase().includes(trimmedQuery)
        );
      }),
    })).filter((g) => g.items.length > 0);
  }, [trimmedQuery]);

  const username = user?.username ?? "username";
  const dbSample = `${username}_app`;
  const phpVersions = overview?.enabled_php_versions ?? ["8.2", "8.3", "8.4"];
  const maxUploadMb = overview?.plan.max_upload_mb ?? 95;
  const webTerminalUrl = overview?.web_terminal_url.trim() ?? "";

  const pdoSnippet = `<?php
$dsn = "mysql:host=127.0.0.1;dbname=${dbSample};charset=utf8mb4";
$pdo = new PDO($dsn, "${dbSample}", "PASSWORD_DATABASE_ANDA", [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
]);`;

  const mysqliSnippet = `<?php
$conn = new mysqli("127.0.0.1", "${dbSample}", "PASSWORD_DATABASE_ANDA", "${dbSample}");
if ($conn->connect_error) {
    die("Koneksi gagal: " . $conn->connect_error);
}`;

  function selectTopic(id: string) {
    setActiveTopicId(id);
    setDrawerOpen(false);
  }

  function renderSidebarContent() {
    return (
      <div className="space-y-5">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
            strokeWidth={1.5}
          />
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari panduan..."
            aria-label="Cari panduan dokumentasi"
            className="h-9 w-full rounded-[10px] border border-border-hairline bg-surface-inset pl-8 pr-9 text-xs text-text-primary placeholder:text-text-muted transition-[border-color,box-shadow] duration-150 hover:border-border-strong focus:outline-none focus-visible:outline-none focus-visible:border-brand-accent focus-visible:ring-1 focus-visible:ring-brand-accent"
          />
          <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-border-hairline bg-surface px-1.5 py-0.5 font-mono text-[10px] text-text-muted">
            /
          </kbd>
        </div>

        <nav aria-label="Daftar dokumentasi" className="space-y-5">
          {groupedTopics.length === 0 ? (
            <p className="px-2 text-xs text-text-muted">Tidak ada topik yang cocok.</p>
          ) : (
            groupedTopics.map(({ group, items }) => (
              <div key={group} className="space-y-1">
                <p className="px-2.5 pb-1 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-text-muted">
                  {group}
                </p>
                {items.map((topic) => {
                  const active = topic.id === activeTopic.id;
                  return (
                    <button
                      key={topic.id}
                      type="button"
                      onClick={() => selectTopic(topic.id)}
                      className={cn(
                        "flex w-full items-center rounded-[8px] border px-2.5 py-1.5 text-left text-[13px] transition-colors focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer",
                        active
                          ? "border-brand-accent/20 bg-brand-accent/12 font-medium text-brand-accent"
                          : "border-transparent text-text-secondary hover:bg-surface-hover hover:text-text-primary",
                      )}
                    >
                      {topic.title}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </nav>
      </div>
    );
  }

  function renderTopicContent() {
    switch (activeTopic.id) {
      case "ringkasan":
        return (
          <>
            <DocSection id="arsitektur" title="Arsitektur Hosting">
              <p className="text-sm leading-relaxed text-text-secondary">
                HostPanel mengelola container Ubuntu 24.04 terisolasi dengan Apache2 (
                <code className="font-mono text-xs text-text-primary">mpm_event</code>), PHP-FPM
                multi-versi, MariaDB, dan phpMyAdmin. Setiap akun memiliki direktori root dan log
                error tersendiri.
              </p>
              <div className="space-y-2 pt-1">
                <CopySpecRow badge="DOMAIN" value={`*.${baseDomain}`} hint="Wildcard HTTPS" />
                <CopySpecRow badge="PHP" value={phpVersions.join(" | ")} hint="Per subdomain" />
                <CopySpecRow badge="MARIADB" value="127.0.0.1:3306" hint="Koneksi lokal" />
              </div>
            </DocSection>

            <DocSection id="spesifikasi" title="Spesifikasi & Batas">
              <SpecTable
                rows={[
                  ["Web Server", "Apache2 + mod_rewrite", "Mendukung .htaccess standar PHP"],
                  ["Runtime PHP", `PHP ${phpVersions.join(", ")}`, "Mode ondemand per subdomain"],
                  ["Database", "MariaDB (InnoDB)", "Batas nama 32 karakter"],
                  ["Batas Upload", `<= ${maxUploadMb} MB`, "Maksimum sistem 95 MB"],
                  ["SFTP", overview?.sftp_enabled ? "Aktif" : "Opsional", "Port 22 ChrootDirectory"],
                ]}
              />
            </DocSection>
          </>
        );

      case "alur-deploy":
        return (
          <>
            <DocSection id="langkah-1" title="1. Buat Subdomain">
              <p className="text-sm leading-relaxed text-text-secondary">
                Buka halaman <Link to="/panel/domains?create=1" className="text-brand-accent hover:underline">Domains</Link>,
                klik <strong>Buat Subdomain</strong>, masukkan nama tanpa titik (contoh{" "}
                <code className="font-mono text-xs text-text-primary">tugas1</code>), lalu pilih
                versi PHP yang sesuai dengan proyek Anda.
              </p>
              <CopySpecRow badge="FORMAT" value={`https://nama-proyek.${baseDomain}`} />
            </DocSection>
            <DocSection id="langkah-2" title="2. Unggah & Ekstrak ZIP">
              <p className="text-sm leading-relaxed text-text-secondary">
                Di menu <Link to="/panel/files" className="text-brand-accent hover:underline">Files</Link>,
                masuk ke direktori subdomain Anda, unggah arsip <code className="font-mono text-xs text-text-primary">.zip</code>{" "}
                (maksimal {maxUploadMb} MB), lalu gunakan tombol <strong>Extract</strong>.
              </p>
            </DocSection>
            <DocSection id="langkah-3" title="3. Verifikasi & Cek Log">
              <p className="text-sm leading-relaxed text-text-secondary">
                Buka alamat subdomain di browser. Jika tampil halaman kosong atau HTTP 500, buka
                menu <Link to="/panel/logs" className="text-brand-accent hover:underline">Logs</Link>{" "}
                untuk membaca pesan error PHP terbaru.
              </p>
            </DocSection>
          </>
        );

      case "subdomain-php":
        return (
          <>
            <DocSection id="aturan-subdomain" title="Aturan Penamaan Subdomain">
              <p className="text-sm leading-relaxed text-text-secondary">
                Subdomain hanya mendukung satu level (tanpa titik) agar tercakup sertifikat HTTPS
                wildcard <code className="font-mono text-xs text-text-primary">*.{baseDomain}</code>.
              </p>
              <SpecTable
                rows={[
                  ["Karakter Diizinkan", "a-z, 0-9, tanda hubung (-)", "Panjang 1 sampai 32 karakter"],
                  ["Awal / Akhir", "Huruf atau angka", "Tidak boleh diawali/diakhiri -"],
                  ["Nama Dicadangkan", "www, pma, admin, panel, api", "Diblokir otomatis sistem"],
                ]}
              />
            </DocSection>
            <DocSection id="multi-php" title="Multi-PHP 8.2 / 8.3 / 8.4">
              <p className="text-sm leading-relaxed text-text-secondary">
                Gunakan segmented switcher di baris tabel Domains untuk berpindah soket PHP-FPM
                secara instan tanpa menghapus file di <code className="font-mono text-xs text-text-primary">public_html</code>.
              </p>
              <CopySpecRow badge="PHP 8.4" value="Cocok untuk proyek baru & Laravel terbaru" />
              <CopySpecRow badge="PHP 8.3" value="Rekomendasi default untuk kompatibilitas luas" />
              <CopySpecRow badge="PHP 8.2" value="Cocok untuk CodeIgniter / skrip warisan" />
            </DocSection>
          </>
        );

      case "file-manager":
        return (
          <>
            <DocSection id="batas-upload" title="Batas Unggah & Ekstraksi">
              <p className="text-sm leading-relaxed text-text-secondary">
                Ukuran unggahan dibatasi per paket (saat ini{" "}
                <span className="font-mono text-xs text-text-primary">{maxUploadMb} MB</span>) dan
                maksimum global 95 MB agar tetap berada di bawah batas 100 MB proxy.
              </p>
              <SpecTable
                rows={[
                  ["Editor Teks", "CodeMirror 6 (UTF-8)", "Maksimal 1 MiB per file"],
                  ["Ekstraksi ZIP", "Aman dari Zip Slip & Symlink", "Dibatasi sisa kuota disk"],
                  ["Bulk Action", "Pindah & Hapus Massal", "Floating dock saat item dipilih"],
                ]}
              />
            </DocSection>
            <DocSection id="direktori-sistem" title="Direktori Terlindungi">
              <p className="text-sm leading-relaxed text-text-secondary">
                Folder internal <code className="font-mono text-xs text-text-primary">.logs</code> dan{" "}
                <code className="font-mono text-xs text-text-primary">.tmp</code> disembunyikan dan
                diblokir dari akses baca/tulis/hapus File Manager demi stabilitas server.
              </p>
            </DocSection>
          </>
        );

      case "koneksi-mariadb":
        return (
          <>
            <DocSection id="format-kredensial" title="Format Nama & Host">
              <p className="text-sm leading-relaxed text-text-secondary">
                Nama database dan user MariaDB selalu diawali username akun Anda dan dibatasi
                maksimal 32 karakter. Password hanya ditampilkan sekali saat pembuatan atau reset.
              </p>
              <div className="space-y-2">
                <CopySpecRow badge="HOST" value="127.0.0.1" hint="Gunakan 127.0.0.1 di PHP" />
                <CopySpecRow badge="DB NAME" value={dbSample} hint="Contoh format" />
              </div>
            </DocSection>
            <DocSection id="snippet-pdo" title="Snippet PHP PDO">
              <CodeBlock badge="PDO" title="config/database.php" code={pdoSnippet} />
            </DocSection>
            <DocSection id="snippet-mysqli" title="Snippet mysqli">
              <CodeBlock badge="MYSQLI" title="koneksi.php" code={mysqliSnippet} />
            </DocSection>
          </>
        );

      case "sftp-terminal":
        return (
          <>
            <DocSection id="akses-sftp" title="Koneksi SFTP">
              <p className="text-sm leading-relaxed text-text-secondary">
                {overview?.sftp_enabled
                  ? "SFTP aktif di server ini. Gunakan detail berikut pada FileZilla atau WinSCP."
                  : "SFTP saat ini tidak diaktifkan oleh administrator. Gunakan Web File Manager untuk mengelola file."}
              </p>
              {overview?.sftp_enabled ? (
                <div className="space-y-2">
                  <CopySpecRow badge="SFTP" value={`sftp://${overview.sftp_host ?? baseDomain}:${overview.sftp_port ?? 22}`} />
                  <CopySpecRow badge="USER" value={overview.sftp_username ?? username} />
                </div>
              ) : null}
            </DocSection>
            <DocSection id="web-terminal" title="Web Terminal">
              <p className="text-sm leading-relaxed text-text-secondary">
                {webTerminalUrl
                  ? "Web Terminal tersedia dan dapat dibuka dari sidebar Hosting atau Command Palette (Ctrl+K)."
                  : "Web Terminal belum dikonfigurasi pada server ini."}
              </p>
              {webTerminalUrl ? (
                <a
                  href={webTerminalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonVariants({ variant: "secondary", size: "sm" })}
                >
                  <span>Buka Web Terminal</span>
                  <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                </a>
              ) : null}
            </DocSection>
          </>
        );

      case "error-logs":
        return (
          <>
            <DocSection id="lokasi-log" title="Lokasi & Format Log">
              <p className="text-sm leading-relaxed text-text-secondary">
                Error Apache dan PHP-FPM untuk seluruh subdomain akun Anda digabung ke satu file
                log yang dapat dibaca melalui menu <Link to="/panel/logs" className="text-brand-accent hover:underline">Logs</Link>.
              </p>
              <CopySpecRow badge="LOG" value=".logs/error.log" hint="Tail 50-500 baris" />
            </DocSection>
            <DocSection id="cara-debug" title="Langkah Debugging">
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-text-secondary">
                <li>Pilih rentang 100 atau 200 baris bila pesan fatal tertutup peringatan baru.</li>
                <li>Aktifkan mode <strong>Wrap</strong> untuk membaca stack trace panjang di layar sempit.</li>
                <li>Periksa kecocokan ekstensi atau sintaks dengan versi PHP subdomain Anda.</li>
              </ul>
            </DocSection>
          </>
        );

      default:
        return (
          <>
            <DocSection id="ambang-peringatan" title="Ambang Peringatan Kuota">
              <SpecTable
                rows={[
                  ["< 90%", "Normal (Soft Mint)", "Operasional berjalan penuh"],
                  ["90% - 99%", "Peringatan (Amber)", "Muncul notifikasi lonceng & tautan kelola"],
                  ["100%", "Penuh (Merah)", "Pembuatan resource baru diblokir"],
                ]}
              />
            </DocSection>
            <DocSection id="perubahan-paket" title="Perubahan Paket">
              <p className="text-sm leading-relaxed text-text-secondary">
                Upgrade paket dan penambahan kuota dilakukan melalui administrator hosting. Sertakan
                username akun Anda (<code className="font-mono text-xs text-text-primary">{username}</code>)
                saat meminta penyesuaian.
              </p>
            </DocSection>
          </>
        );
    }
  }

  return (
    <div className="min-h-screen bg-canvas text-text-primary flex flex-col">
      {/* Sticky Public Navbar */}
      <header className="sticky top-0 z-30 border-b border-border-hairline bg-canvas/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-[1380px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Buka navigasi dokumentasi"
              className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] border border-border-hairline bg-surface text-text-secondary hover:bg-surface-hover lg:hidden cursor-pointer"
            >
              <Menu className="h-4 w-4" strokeWidth={1.5} />
            </button>
            <Link
              to={user ? getDefaultRouteForUser(user) : "/"}
              className="inline-flex items-center rounded-md focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent"
            >
              <HostpanelLogo size="sm" />
            </Link>
          </div>

          <nav aria-label="Navigasi utama" className="hidden items-center gap-1 md:flex">
            <span className="rounded-[8px] bg-surface-active px-3 py-1.5 text-xs font-medium text-text-primary">
              Dokumentasi
            </span>
            <Link
              to="/panel"
              className="rounded-[8px] px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary"
            >
              Panel
            </Link>
            <Link
              to="/panel/support"
              className="rounded-[8px] px-3 py-1.5 text-xs font-medium text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary"
            >
              Support
            </Link>
          </nav>

          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Link
              to={user ? getDefaultRouteForUser(user) : "/login"}
              className={buttonVariants({ variant: "primary", size: "sm" })}
            >
              {user ? "Dashboard" : "Masuk"}
            </Link>
          </div>
        </div>
      </header>

      {/* Mobile Docs Drawer */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-50 flex w-72 max-w-[82vw] flex-col border-r border-border-hairline bg-sidebar p-4 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <HostpanelLogo size="sm" />
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Tutup navigasi"
                className="inline-flex h-10 w-10 items-center justify-center rounded-[10px] text-text-secondary hover:bg-surface-hover cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">{renderSidebarContent()}</div>
          </aside>
        </div>
      ) : null}

      {/* 3-Column Docs Body */}
      <div className="mx-auto flex w-full max-w-[1380px] flex-1 gap-8 px-4 py-8 sm:px-6 lg:px-8 lg:py-10">
        {/* Left Sticky Sidebar */}
        <aside className="hidden lg:block lg:w-[240px] lg:shrink-0">
          <div className="sticky top-22">{renderSidebarContent()}</div>
        </aside>

        {/* Center Main Content */}
        <main className="min-w-0 flex-1">
          <div className="mx-auto max-w-[740px] space-y-8">
            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-1.5 font-mono text-[11px] text-text-muted"
            >
              <span>{activeTopic.group}</span>
              <ChevronRight className="h-3 w-3" strokeWidth={1.5} />
              <span className="text-text-secondary">{activeTopic.title}</span>
            </nav>

            {/* Full-bleed Dither Hero Banner */}
            <div className="relative h-[180px] overflow-hidden rounded-[14px] border border-border-hairline bg-surface">
              <DitherArtwork
                variant="network-grid"
                mask="fade-bottom"
                className="absolute inset-0"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-surface/90 via-surface/20 to-transparent"
              />
              <div className="absolute bottom-4 left-4">
                <span className="inline-flex items-center rounded-full border border-border-strong bg-canvas/85 px-3 py-1 font-mono text-[10px] font-medium tracking-[0.12em] text-text-primary backdrop-blur-sm">
                  DOKUMENTASI HOSTPANEL · V1
                </span>
              </div>
            </div>

            <header className="space-y-2 border-b border-border-hairline pb-6">
              <h1 className="text-[32px] font-semibold leading-tight tracking-[-0.03em] text-text-primary sm:text-[36px]">
                {activeTopic.id === "ringkasan" ? "Dokumentasi HostPanel" : activeTopic.title}
              </h1>
              <p className="text-base leading-relaxed text-text-secondary">{activeTopic.lead}</p>
            </header>

            <div className="space-y-8">{renderTopicContent()}</div>

            {/* Prev / Next Cards */}
            <div className="grid gap-3 border-t border-border-hairline pt-6 sm:grid-cols-2">
              {prevTopic ? (
                <button
                  type="button"
                  onClick={() => selectTopic(prevTopic.id)}
                  className="flex flex-col items-start rounded-[12px] border border-border-hairline bg-surface p-4 text-left transition-colors hover:border-border-strong hover:bg-surface-hover cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-text-muted">
                    <ArrowLeft className="h-3 w-3" strokeWidth={1.5} />
                    Sebelumnya
                  </span>
                  <span className="mt-1 text-sm font-medium text-text-primary">
                    {prevTopic.title}
                  </span>
                </button>
              ) : (
                <div />
              )}
              {nextTopic ? (
                <button
                  type="button"
                  onClick={() => selectTopic(nextTopic.id)}
                  className="flex flex-col items-end rounded-[12px] border border-border-hairline bg-surface p-4 text-right transition-colors hover:border-border-strong hover:bg-surface-hover cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-text-muted">
                    Berikutnya
                    <ArrowRight className="h-3 w-3" strokeWidth={1.5} />
                  </span>
                  <span className="mt-1 text-sm font-medium text-text-primary">
                    {nextTopic.title}
                  </span>
                </button>
              ) : null}
            </div>
          </div>
        </main>

        {/* Right Sticky TOC Rail */}
        <aside className="hidden xl:block xl:w-[210px] xl:shrink-0">
          <div className="sticky top-22 space-y-6">
            <nav aria-label="Di halaman ini" className="space-y-2">
              <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-text-muted">
                DI HALAMAN INI
              </p>
              <ul className="relative space-y-0.5 border-l border-border-hairline">
                {activeTopic.toc.map((item) => {
                  const active = activeAnchor === item.id;
                  return (
                    <li key={item.id} className="relative">
                      {active ? (
                        <m.span
                          layoutId="docs-toc-indicator"
                          transition={
                            reduceMotion
                              ? { duration: 0 }
                              : { type: "spring", stiffness: 460, damping: 36 }
                          }
                          aria-hidden="true"
                          className="absolute -left-px top-1 bottom-1 w-0.5 rounded-full bg-brand-accent"
                        />
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          setActiveAnchor(item.id);
                          document
                            .getElementById(item.id)
                            ?.scrollIntoView({ behavior: "smooth", block: "start" });
                        }}
                        className={cn(
                          "block w-full py-1.5 pl-3 text-left text-xs transition-colors focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer",
                          active
                            ? "font-medium text-text-primary"
                            : "text-text-muted hover:text-text-primary",
                        )}
                      >
                        {item.label}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>

            <div className="rounded-[12px] border border-border-hairline bg-surface p-4">
              <p className="text-xs font-semibold text-text-primary">Butuh bantuan?</p>
              <p className="mt-1 text-xs leading-relaxed text-text-secondary">
                Cek jawaban kendala umum di FAQ atau hubungi admin hosting Anda.
              </p>
              <Link
                to="/panel/support"
                className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-brand-accent hover:opacity-80"
              >
                <span>Buka Support</span>
                <ArrowRight className="h-3 w-3" strokeWidth={1.5} />
              </Link>
            </div>
          </div>
        </aside>
      </div>

      {/* Editorial Footer with Giant Wordmark */}
      <footer className="mt-12 border-t border-border-hairline bg-canvas">
        <div className="mx-auto max-w-[1380px] px-4 py-10 sm:px-6 lg:px-8">
          <div className="grid gap-8 md:grid-cols-4">
            <div className="space-y-2.5">
              <HostpanelLogo size="sm" />
              <p className="max-w-xs text-xs leading-relaxed text-text-secondary">
                Control panel shared hosting PHP & MariaDB yang tenang, cepat, dan terisolasi.
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold text-text-primary">Platform</p>
              <ul className="mt-3 space-y-2 text-xs text-text-secondary">
                <li><Link to="/panel" className="hover:text-text-primary">Dashboard</Link></li>
                <li><Link to="/panel/domains" className="hover:text-text-primary">Domains</Link></li>
                <li><Link to="/panel/databases" className="hover:text-text-primary">Databases</Link></li>
              </ul>
            </div>
            <div>
              <p className="text-xs font-semibold text-text-primary">Dokumentasi</p>
              <ul className="mt-3 space-y-2 text-xs text-text-secondary">
                <li>
                  <button type="button" onClick={() => selectTopic("alur-deploy")} className="hover:text-text-primary cursor-pointer">
                    Alur Deploy Pertama
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => selectTopic("koneksi-mariadb")} className="hover:text-text-primary cursor-pointer">
                    Koneksi MariaDB
                  </button>
                </li>
                <li>
                  <button type="button" onClick={() => selectTopic("error-logs")} className="hover:text-text-primary cursor-pointer">
                    Membaca Error Logs
                  </button>
                </li>
              </ul>
            </div>
            <div>
              <p className="text-xs font-semibold text-text-primary">Dukungan</p>
              <ul className="mt-3 space-y-2 text-xs text-text-secondary">
                <li><Link to="/panel/support" className="hover:text-text-primary">Support & FAQ</Link></li>
                <li><Link to="/panel/settings" className="hover:text-text-primary">Pengaturan Akun</Link></li>
              </ul>
            </div>
          </div>
        </div>

        <div className="relative overflow-hidden border-t border-border-hairline py-8 sm:py-10">
          <DitherArtwork
            variant="network-grid"
            mask="none"
            className="absolute inset-0 opacity-15 dark:opacity-25"
          />
          <div className="relative z-10 mx-auto max-w-[1380px] px-4 sm:px-6 lg:px-8">
            <p
              aria-hidden="true"
              className="select-none font-bold leading-none tracking-[-0.05em] text-text-primary/[0.08] dark:text-text-primary/[0.09] text-[clamp(4.5rem,14vw,11rem)]"
            >
              hostpanel
            </p>
            <p className="mt-4 font-mono text-[11px] text-text-muted">
              © {new Date().getFullYear()} HostPanel. Shared Hosting Control Panel.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
