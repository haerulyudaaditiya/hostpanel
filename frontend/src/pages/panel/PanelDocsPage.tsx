import { ArrowRight, ArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CopyButton } from "@/components/shared/copy-button";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { DitherArtwork } from "@/components/ui/dither-artwork";
import { api, type PanelOverview } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

const DOC_SECTIONS = [
  { id: "mulai-cepat", label: "Mulai Cepat" },
  { id: "php-upload", label: "Versi PHP & Batas Unggah" },
  { id: "mariadb", label: "Koneksi Database MariaDB" },
  { id: "sftp-terminal", label: "Akses SFTP & Web Terminal" },
] as const;

type DocSectionId = (typeof DOC_SECTIONS)[number]["id"];

function CodeBlock({
  label,
  code,
  copiedMessage,
}: {
  label: string;
  code: string;
  copiedMessage: string;
}) {
  return (
    <div className="overflow-hidden rounded-[12px] border border-border-hairline bg-surface-inset">
      <div className="flex items-center justify-between gap-2 border-b border-border-hairline px-3.5 py-2">
        <span className="font-mono text-[11px] font-medium text-text-muted">{label}</span>
        <CopyButton
          value={code}
          variant="ghost"
          size="sm"
          label="Salin"
          copiedMessage={copiedMessage}
          className="h-7 px-2 text-[11px]"
        />
      </div>
      <pre className="overflow-x-auto p-4 font-mono text-xs leading-6 text-text-primary">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function PanelDocsPage() {
  const { user } = useAuth();
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [activeId, setActiveId] = useState<DocSectionId>("mulai-cepat");

  useEffect(() => {
    let cancelled = false;
    api
      .panelOverview()
      .then((data) => {
        if (!cancelled) {
          setOverview(data);
        }
      })
      .catch(() => {
        // Keep documentation readable even if overview request fails.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const elements = DOC_SECTIONS.map((s) => document.getElementById(s.id)).filter(
      (el): el is HTMLElement => el !== null,
    );
    if (elements.length === 0) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((entry) => entry.isIntersecting);
        if (visible?.target.id) {
          setActiveId(visible.target.id as DocSectionId);
        }
      },
      { rootMargin: "-20% 0px -65% 0px", threshold: 0.1 },
    );

    for (const el of elements) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, []);

  const username = user?.username ?? "username";
  const dbSampleName = `${username}_app`;
  const phpVersions = overview?.enabled_php_versions ?? ["8.2", "8.3", "8.4"];
  const maxUploadMb = overview?.plan.max_upload_mb ?? 95;
  const webTerminalUrl = overview?.web_terminal_url.trim() ?? "";

  const pdoSnippet = `<?php
$host = "127.0.0.1";
$db   = "${dbSampleName}";
$user = "${dbSampleName}";
$pass = "PASSWORD_DATABASE_ANDA";

$dsn = "mysql:host=$host;dbname=$db;charset=utf8mb4";
$pdo = new PDO($dsn, $user, $pass, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
]);`;

  const mysqliSnippet = `<?php
$conn = new mysqli(
    "127.0.0.1",
    "${dbSampleName}",
    "PASSWORD_DATABASE_ANDA",
    "${dbSampleName}"
);

if ($conn->connect_error) {
    die("Koneksi gagal: " . $conn->connect_error);
}`;

  function handleJump(id: DocSectionId) {
    setActiveId(id);
    const el = document.getElementById(id);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div className="w-full space-y-6 pb-16">
      {/* Banner Header */}
      <section className="relative overflow-hidden rounded-[14px] border border-border-hairline bg-surface p-6 sm:p-8">
        <DitherArtwork
          variant="network-grid"
          className="absolute inset-y-0 right-0 hidden w-[48%] sm:block"
        />
        <div className="relative z-10 max-w-xl">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-text-muted">
            PANDUAN HOSTING · V1
          </p>
          <h2 className="mt-2 text-[26px] font-semibold leading-tight tracking-[-0.02em] text-text-primary">
            Dokumentasi HostPanel
          </h2>
          <p className="mt-1.5 text-sm text-text-secondary">
            Langkah praktis deploy proyek PHP, mengatur versi runtime, koneksi MariaDB, dan akses file.
          </p>
        </div>
      </section>

      {/* 2-Column Editorial Layout */}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_210px]">
        <div className="min-w-0 space-y-10">
          {/* Section 1: Mulai Cepat */}
          <section
            id="mulai-cepat"
            className="scroll-mt-20 border-b border-border-hairline pb-10"
          >
            <h3 className="text-lg font-semibold tracking-tight text-text-primary">Mulai Cepat</h3>
            <p className="mt-1 text-sm text-text-secondary">
              Tiga langkah standar untuk menayangkan aplikasi PHP atau HTML Anda di HostPanel.
            </p>
            <ol className="mt-5 grid gap-3 sm:grid-cols-3">
              {[
                {
                  step: "01",
                  title: "Buat Subdomain",
                  desc: "Daftarkan subdomain baru di menu Domains dan pilih versi PHP awal.",
                  to: "/panel/domains?create=1",
                  cta: "Buka Domains",
                },
                {
                  step: "02",
                  title: "Unggah & Ekstrak ZIP",
                  desc: "Masuk ke folder subdomain di Files, unggah arsip proyek .zip, lalu ekstrak.",
                  to: "/panel/files",
                  cta: "Buka Files",
                },
                {
                  step: "03",
                  title: "Pantau Error Log",
                  desc: "Jika muncul halaman putih atau error 500, periksa baris terbaru di menu Logs.",
                  to: "/panel/logs",
                  cta: "Buka Logs",
                },
              ].map((item) => (
                <li
                  key={item.step}
                  className="flex flex-col justify-between rounded-[12px] border border-border-hairline bg-surface p-4"
                >
                  <div>
                    <span className="font-mono text-[11px] font-medium text-brand-accent">
                      {item.step}
                    </span>
                    <h4 className="mt-1.5 text-sm font-semibold text-text-primary">{item.title}</h4>
                    <p className="mt-1 text-xs leading-relaxed text-text-secondary">{item.desc}</p>
                  </div>
                  <Link
                    to={item.to}
                    className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-text-primary transition-colors hover:text-brand-accent focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
                  >
                    <span>{item.cta}</span>
                    <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </Link>
                </li>
              ))}
            </ol>
          </section>

          {/* Section 2: Versi PHP & Batas Unggah */}
          <section
            id="php-upload"
            className="scroll-mt-20 border-b border-border-hairline pb-10"
          >
            <h3 className="text-lg font-semibold tracking-tight text-text-primary">
              Versi PHP & Batas Unggah
            </h3>
            <p className="mt-1 text-sm text-text-secondary">
              Setiap subdomain memiliki soket PHP-FPM terpisah yang dapat diganti kapan saja langsung
              dari tabel Domains tanpa menghapus file.
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="rounded-[12px] border border-border-hairline bg-surface p-4">
                <p className="text-xs font-medium text-text-muted">Versi PHP tersedia</p>
                <p className="mt-1.5 font-mono text-sm font-medium text-text-primary tabular-nums">
                  PHP {phpVersions.join(" · ")}
                </p>
                <p className="mt-2 text-xs text-text-secondary">
                  Pilih versi lewat switcher inline di baris domain. Perubahan langsung berlaku pada
                  request berikutnya.
                </p>
              </div>
              <div className="rounded-[12px] border border-border-hairline bg-surface p-4">
                <p className="text-xs font-medium text-text-muted">Batas unggah paket Anda</p>
                <p className="mt-1.5 font-mono text-sm font-medium text-text-primary tabular-nums">
                  {maxUploadMb} MB per unggahan
                </p>
                <p className="mt-2 text-xs text-text-secondary">
                  Batas sistem dijaga maksimal 95 MB agar permintaan tetap aman di bawah batas
                  proxy 100 MB.
                </p>
              </div>
            </div>
          </section>

          {/* Section 3: Koneksi Database MariaDB */}
          <section id="mariadb" className="scroll-mt-20 border-b border-border-hairline pb-10">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold tracking-tight text-text-primary">
                  Koneksi Database MariaDB
                </h3>
                <p className="mt-1 text-sm text-text-secondary">
                  Gunakan host <code className="font-mono text-xs text-text-primary">127.0.0.1</code>{" "}
                  untuk koneksi dari aplikasi PHP Anda. Nama database dan user selalu memakai awalan{" "}
                  <code className="font-mono text-xs text-text-primary">{username}_</code>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Link
                  to="/panel/databases"
                  className={buttonVariants({ variant: "secondary", size: "sm" })}
                >
                  Kelola Databases
                </Link>
                {overview?.pma_url ? (
                  <a
                    href={overview.pma_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    <span>phpMyAdmin</span>
                    <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </a>
                ) : null}
              </div>
            </div>

            <div className="mt-5 space-y-4">
              <CodeBlock
                label="PHP PDO (Direkomendasikan)"
                code={pdoSnippet}
                copiedMessage="Snippet PDO disalin"
              />
              <CodeBlock
                label="PHP mysqli"
                code={mysqliSnippet}
                copiedMessage="Snippet mysqli disalin"
              />
            </div>
          </section>

          {/* Section 4: Akses SFTP & Web Terminal */}
          <section id="sftp-terminal" className="scroll-mt-20">
            <h3 className="text-lg font-semibold tracking-tight text-text-primary">
              Akses SFTP & Web Terminal
            </h3>
            <p className="mt-1 text-sm text-text-secondary">
              Status akses langsung berdasarkan konfigurasi server untuk akun{" "}
              <code className="font-mono text-xs text-text-primary">{username}</code>.
            </p>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="rounded-[12px] border border-border-hairline bg-surface p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-text-primary">SFTP (FileZilla)</p>
                  <Badge tone={overview?.sftp_enabled ? "active" : "neutral"}>
                    {overview?.sftp_enabled ? "Aktif" : "Nonaktif"}
                  </Badge>
                </div>
                {overview?.sftp_enabled ? (
                  <dl className="mt-3 space-y-1.5 font-mono text-xs text-text-secondary tabular-nums">
                    <div className="flex justify-between gap-2">
                      <dt>Host</dt>
                      <dd className="text-text-primary">{overview.sftp_host ?? "-"}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Port</dt>
                      <dd className="text-text-primary">{overview.sftp_port ?? 22}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt>Username</dt>
                      <dd className="text-text-primary">{overview.sftp_username ?? username}</dd>
                    </div>
                  </dl>
                ) : (
                  <p className="mt-2.5 text-xs text-text-secondary">
                    SFTP saat ini dimatikan oleh administrator. Gunakan Web File Manager di menu
                    Files untuk mengunggah dan mengekstrak arsip proyek.
                  </p>
                )}
              </div>

              <div className="rounded-[12px] border border-border-hairline bg-surface p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-text-primary">Web Terminal</p>
                  <Badge tone={webTerminalUrl ? "active" : "neutral"}>
                    {webTerminalUrl ? "Tersedia" : "Tidak aktif"}
                  </Badge>
                </div>
                {webTerminalUrl ? (
                  <div className="mt-2.5 space-y-3">
                    <p className="text-xs text-text-secondary">
                      Akses shell langsung di tab baru untuk menjalankan perintah utilitas proyek
                      Anda.
                    </p>
                    <a
                      href={webTerminalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonVariants({ variant: "secondary", size: "sm" })}
                    >
                      <span>Buka Web Terminal</span>
                      <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </a>
                  </div>
                ) : (
                  <p className="mt-2.5 text-xs text-text-secondary">
                    Web Terminal belum dikonfigurasi pada server ini. Pengelolaan file dan database
                    tersedia langsung melalui menu panel.
                  </p>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* Sticky Right Rail */}
        <aside className="hidden lg:block">
          <nav aria-label="Di halaman ini" className="sticky top-20 space-y-2">
            <p className="text-xs font-medium text-text-muted">Di halaman ini</p>
            <ul className="space-y-0.5 border-l border-border-hairline">
              {DOC_SECTIONS.map((section) => {
                const active = activeId === section.id;
                return (
                  <li key={section.id}>
                    <button
                      type="button"
                      onClick={() => handleJump(section.id)}
                      className={cn(
                        "-ml-px block w-full border-l-2 py-1.5 pl-3 text-left text-xs transition-colors focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer",
                        active
                          ? "border-brand-accent font-medium text-text-primary"
                          : "border-transparent text-text-muted hover:text-text-primary",
                      )}
                    >
                      {section.label}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
        </aside>
      </div>
    </div>
  );
}
