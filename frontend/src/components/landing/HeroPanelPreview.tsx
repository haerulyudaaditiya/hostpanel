import {
  Archive,
  Check,
  Copy,
  Database,
  Download,
  FileCode2,
  FolderArchive,
  FolderOpen,
  Globe,
  Lock,
  Plus,
  RotateCcw,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

type PreviewTab = "domains" | "databases" | "files" | "backups";
type PhpVersion = "8.2" | "8.3" | "8.4";

interface PreviewDomainRow {
  id: string;
  subdomain: string;
  defaultPhp: PhpVersion;
  note: string;
}

const PREVIEW_TABS: readonly { id: PreviewTab; label: string }[] = [
  { id: "domains", label: "Domain" },
  { id: "databases", label: "Database" },
  { id: "files", label: "File Manager" },
  { id: "backups", label: "Cadangan" },
];

const PREVIEW_DOMAINS: readonly PreviewDomainRow[] = [
  { id: "tokobatik", subdomain: "tokobatik", defaultPhp: "8.3", note: "Toko Online" },
  { id: "kantin-kampus", subdomain: "kantin-kampus", defaultPhp: "8.4", note: "Pemesanan Kantin" },
  { id: "portofolio-rani", subdomain: "portofolio-rani", defaultPhp: "8.2", note: "Portofolio" },
];

const PHP_OPTIONS: readonly PhpVersion[] = ["8.2", "8.3", "8.4"];

interface PreviewDatabaseRow {
  id: string;
  name: string;
  sizeLabel: string;
  sizeMB: number;
  tablesCount: string;
  note: string;
}

const PREVIEW_DATABASES: readonly PreviewDatabaseRow[] = [
  {
    id: "hp12345_toko",
    name: "hp12345_toko",
    sizeLabel: "18,4 MB",
    sizeMB: 18.4,
    tablesCount: "12 tabel",
    note: "Toko Online",
  },
  {
    id: "hp12345_kantin",
    name: "hp12345_kantin",
    sizeLabel: "6,2 MB",
    sizeMB: 6.2,
    tablesCount: "8 tabel",
    note: "Pemesanan Kantin",
  },
];

interface PreviewFileRow {
  name: string;
  size: string;
  typeLabel: string;
  isArchive?: boolean;
  snippet: string;
}

const INITIAL_FILES: readonly PreviewFileRow[] = [
  {
    name: "public_html/index.php",
    size: "1,8 KB",
    typeLabel: "PHP",
    snippet: [
      "<?php",
      "require_once __DIR__ . '/../config/database.php';",
      "$produk = $pdo->query('SELECT nama, harga FROM produk LIMIT 12');",
      "header('Content-Type: text/html; charset=utf-8');",
    ].join("\n"),
  },
  {
    name: "public_html/.htaccess",
    size: "512 B",
    typeLabel: "Konfigurasi",
    snippet: [
      "RewriteEngine On",
      "RewriteCond %{REQUEST_FILENAME} !-f",
      "RewriteCond %{REQUEST_FILENAME} !-d",
      "RewriteRule ^ index.php [L,QSA]",
    ].join("\n"),
  },
  {
    name: "config/database.php",
    size: "1,2 KB",
    typeLabel: "Konfigurasi",
    snippet: [
      "<?php",
      "$dsn = 'mysql:host=127.0.0.1;port=3306;dbname=hp12345_toko';",
      "$pdo = new PDO($dsn, 'hp12345_toko', getenv('DB_PASSWORD'));",
      "$pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);",
    ].join("\n"),
  },
];

const SIMULATED_ZIP_FILE: PreviewFileRow = {
  name: "proyek-backup.zip",
  size: "1,4 MB",
  typeLabel: "Arsip ZIP",
  isArchive: true,
  snippet: [
    "# Arsip simulasi siap diunduh",
    "public_html/index.php   (1,8 KB)",
    "public_html/.htaccess   (512 B)",
    "config/database.php     (1,2 KB)",
  ].join("\n"),
};

interface BackupSnapshot {
  id: string;
  filename: string;
  scope: string;
  size: string;
  createdAt: string;
}

const INITIAL_BACKUPS: readonly BackupSnapshot[] = [
  {
    id: "bk-full-1",
    filename: "backup-full-2026-12-22.zip",
    scope: "Penuh",
    size: "24,8 MB",
    createdAt: "22 Des 2026",
  },
  {
    id: "bk-db-2",
    filename: "backup-db-2026-12-20.zip",
    scope: "Database",
    size: "4,1 MB",
    createdAt: "20 Des 2026",
  },
];

function formatTotalMB(mb: number): string {
  return `${mb.toFixed(1).replace(".", ",")} MB`;
}

interface HeroPanelPreviewProps {
  baseDomain: string;
}

export function HeroPanelPreview({ baseDomain }: HeroPanelPreviewProps) {
  const previewDomain =
    !baseDomain || baseDomain === "example.my.id" ? "hostp.my.id" : baseDomain;

  const [activeTab, setActiveTab] = useState<PreviewTab>("domains");
  const [activeRowId, setActiveRowId] = useState<string>("tokobatik");
  const [phpMap, setPhpMap] = useState<Record<string, PhpVersion>>({
    tokobatik: "8.3",
    "kantin-kampus": "8.4",
    "portofolio-rani": "8.2",
  });
  const [maintenanceMap, setMaintenanceMap] = useState<Record<string, boolean>>({
    tokobatik: false,
    "kantin-kampus": false,
    "portofolio-rani": false,
  });

  const [activeDbId, setActiveDbId] = useState<string>(PREVIEW_DATABASES[0].id);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const [files, setFiles] = useState<PreviewFileRow[]>([...INITIAL_FILES]);
  const [activeFileName, setActiveFileName] = useState<string>(INITIAL_FILES[0].name);

  const [backups, setBackups] = useState<BackupSnapshot[]>([...INITIAL_BACKUPS]);
  const [lastBackupAction, setLastBackupAction] = useState<string | null>(null);

  const baseId = useId();
  const tabRefs = useRef<Partial<Record<PreviewTab, HTMLButtonElement | null>>>({});
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const hasZipFile = files.some((item) => item.name === SIMULATED_ZIP_FILE.name);

  function copyWithFeedback(key: string, text: string) {
    const markCopied = () => {
      setCopiedKey(key);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey(null);
      }, 1800);
    };

    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(markCopied).catch(markCopied);
    } else {
      markCopied();
    }
  }

  function handlePhpSwitch(rowId: string, ver: PhpVersion) {
    setActiveRowId(rowId);
    setPhpMap((prev) => ({ ...prev, [rowId]: ver }));
  }

  function handleMaintenanceToggle(rowId: string) {
    setActiveRowId(rowId);
    setMaintenanceMap((prev) => ({ ...prev, [rowId]: !prev[rowId] }));
  }

  function handleCopyDbCredentials(db: PreviewDatabaseRow) {
    setActiveDbId(db.id);
    const snippet = [
      "DB_HOST=127.0.0.1",
      "DB_PORT=3306",
      `DB_DATABASE=${db.name}`,
      `DB_USERNAME=${db.name}`,
    ].join("\n");
    copyWithFeedback(`db:${db.id}`, snippet);
  }

  function handleToggleZip() {
    if (hasZipFile) {
      setFiles([...INITIAL_FILES]);
      if (activeFileName === SIMULATED_ZIP_FILE.name) {
        setActiveFileName(INITIAL_FILES[0].name);
      }
      return;
    }
    setFiles([...INITIAL_FILES, SIMULATED_ZIP_FILE]);
    setActiveFileName(SIMULATED_ZIP_FILE.name);
  }

  function handleCreateBackup() {
    if (backups.length >= 3) {
      setBackups([...INITIAL_BACKUPS]);
      setLastBackupAction("Slot simulasi ke-3 dihapus");
      return;
    }
    const created: BackupSnapshot = {
      id: "bk-full-3",
      filename: "backup-full-2026-12-23.zip",
      scope: "Penuh",
      size: "25,2 MB",
      createdAt: "Baru saja",
    };
    setBackups((prev) => [created, ...prev]);
    setLastBackupAction(`${created.filename} dibuat (simulasi)`);
  }

  function handleDownloadBackup(snapshot: BackupSnapshot) {
    setLastBackupAction(`${snapshot.filename} siap diunduh (simulasi)`);
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % PREVIEW_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + PREVIEW_TABS.length) % PREVIEW_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = PREVIEW_TABS.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextTab = PREVIEW_TABS[nextIndex];
    setActiveTab(nextTab.id);
    tabRefs.current[nextTab.id]?.focus();
  }

  const activeRow =
    PREVIEW_DOMAINS.find((row) => row.id === activeRowId) ?? PREVIEW_DOMAINS[0];
  const activePhp = phpMap[activeRow.id] ?? activeRow.defaultPhp;
  const activeMaintenance = Boolean(maintenanceMap[activeRow.id]);

  const activeDb =
    PREVIEW_DATABASES.find((db) => db.id === activeDbId) ?? PREVIEW_DATABASES[0];
  const totalDbMB = PREVIEW_DATABASES.reduce((sum, item) => sum + item.sizeMB, 0);

  const selectedFile =
    files.find((file) => file.name === activeFileName) ?? files[0] ?? INITIAL_FILES[0];
  const isCodeCopied = copiedKey === `file:${selectedFile.name}`;

  const footerStatusText =
    activeTab === "domains"
      ? activeMaintenance
        ? "503 Pemeliharaan"
        : "200 OK"
      : "Aktif";
  const footerStatusTone =
    activeTab === "domains" && activeMaintenance ? "text-status-pending" : "text-status-active";

  const statusMeta =
    activeTab === "domains"
      ? `HTTPS otomatis · PHP ${activePhp}`
      : activeTab === "databases"
        ? `127.0.0.1:3306 · ${activeDb.sizeLabel} · ${activeDb.tablesCount}`
        : activeTab === "files"
          ? `${selectedFile.size} · ${selectedFile.typeLabel}`
          : `${backups.length} / 3 slot terpakai`;

  const liveOutputPrimary =
    activeTab === "domains"
      ? `https://${activeRow.subdomain}.${previewDomain}`
      : activeTab === "databases"
        ? `mysql://${activeDb.name}@127.0.0.1:3306`
        : activeTab === "files"
          ? `/${activeRow.subdomain}/${selectedFile.name}`
          : lastBackupAction ?? `/${activeRow.subdomain}/${backups[0]?.filename ?? ""}`;

  return (
    <div className="flex w-full flex-col justify-between border border-border-hairline bg-surface text-text-primary">
      <div className="flex flex-1 flex-col">
        <div
          role="tablist"
          aria-label="Pratinjau modul HostPanel"
          className="flex items-center overflow-x-auto border-b border-border-hairline bg-canvas"
        >
          {PREVIEW_TABS.map((tab, idx) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                id={`${baseId}-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={cn(
                  "relative inline-flex min-h-11 shrink-0 items-center gap-1.5 border-r border-border-hairline px-3.5 text-[12.5px] font-medium transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-4 sm:text-[13px] cursor-pointer",
                  selected
                    ? "bg-surface text-text-primary"
                    : "text-text-muted [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary",
                )}
              >
                {tab.id === "domains" ? (
                  <Globe className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                ) : tab.id === "databases" ? (
                  <Database className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                ) : tab.id === "files" ? (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <Archive className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                )}
                <span>{tab.label}</span>
                {selected ? (
                  <m.span
                    layoutId="hero-preview-tab-indicator"
                    transition={
                      reduceMotion
                        ? { duration: 0 }
                        : { type: "spring", stiffness: 520, damping: 38 }
                    }
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-brand-accent"
                  />
                ) : null}
              </button>
            );
          })}
        </div>

        <div
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-${activeTab}`}
          className="min-h-[300px] flex-1 p-4 sm:p-5"
        >
          <m.div
            key={activeTab}
            initial={reduceMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          >
            {activeTab === "domains" ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 border border-border-hairline bg-surface-inset px-3 py-2 font-mono text-[11.5px]">
                  <span className="truncate text-text-secondary">
                    https://{activeRow.subdomain}.{previewDomain}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 font-medium tabular-nums",
                      activeMaintenance ? "text-status-pending" : "text-status-active",
                    )}
                  >
                    {activeMaintenance ? "503 Pemeliharaan" : "200 OK"}
                  </span>
                </div>

                <div className="divide-y divide-border-hairline border border-border-hairline">
                  {PREVIEW_DOMAINS.map((row) => {
                    const currentPhp = phpMap[row.id] ?? row.defaultPhp;
                    const isMaint = Boolean(maintenanceMap[row.id]);
                    const isSelectedRow = activeRow.id === row.id;
                    return (
                      <div
                        key={row.id}
                        className={cn(
                          "flex flex-col gap-2.5 px-3.5 py-3 transition-colors duration-150 sm:flex-row sm:items-center sm:justify-between",
                          isSelectedRow && "bg-surface-inset",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveRowId(row.id)}
                          className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                        >
                          <p className="truncate font-mono text-[12.5px] font-medium text-text-primary sm:text-[13px]">
                            {row.subdomain}.{previewDomain}
                          </p>
                          <p className="mt-0.5 text-[11.5px] text-text-muted tabular-nums">
                            <span
                              className={cn(
                                "font-medium",
                                isMaint ? "text-status-pending" : "text-status-active",
                              )}
                            >
                              {isMaint ? "503 Pemeliharaan" : "200 OK"}
                            </span>
                            <span>
                              {" "}
                              · {row.note} · PHP {currentPhp}
                            </span>
                          </p>
                        </button>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <div
                            role="group"
                            aria-label={`Versi PHP untuk ${row.subdomain}.${previewDomain}`}
                            className="inline-flex items-center border border-border-hairline bg-canvas"
                          >
                            {PHP_OPTIONS.map((ver) => {
                              const selected = currentPhp === ver;
                              return (
                                <button
                                  key={ver}
                                  type="button"
                                  aria-pressed={selected}
                                  onClick={() => handlePhpSwitch(row.id, ver)}
                                  className={cn(
                                    "min-h-8 min-w-[34px] border-r border-border-hairline px-2 font-mono text-[11px] last:border-r-0 tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-7 cursor-pointer",
                                    selected
                                      ? "bg-surface-active font-semibold text-brand-accent"
                                      : "text-text-muted [@media(hover:hover)]:hover:text-text-primary",
                                  )}
                                >
                                  {ver}
                                </button>
                              );
                            })}
                          </div>

                          <button
                            type="button"
                            aria-pressed={isMaint}
                            onClick={() => handleMaintenanceToggle(row.id)}
                            className={cn(
                              "inline-flex min-h-8 items-center border px-2.5 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-7 cursor-pointer",
                              isMaint
                                ? "border-status-pending/40 bg-status-pending/10 text-status-pending"
                                : "border-border-hairline bg-canvas text-text-secondary [@media(hover:hover)]:hover:text-text-primary",
                            )}
                          >
                            {isMaint ? "Aktifkan" : "Pemeliharaan"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {activeTab === "databases" ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="text-text-muted">Total ukuran real-time</span>
                  <span className="font-mono font-semibold text-text-primary tabular-nums">
                    {formatTotalMB(totalDbMB)}
                  </span>
                </div>

                <div className="divide-y divide-border-hairline border border-border-hairline">
                  {PREVIEW_DATABASES.map((db) => {
                    const isSelected = db.id === activeDb.id;
                    const isCopied = copiedKey === `db:${db.id}`;
                    return (
                      <div
                        key={db.id}
                        className={cn(
                          "flex flex-col gap-2.5 px-3.5 py-3 transition-colors duration-150 sm:flex-row sm:items-center sm:justify-between",
                          isSelected && "bg-surface-inset",
                        )}
                      >
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setActiveDbId(db.id)}
                          className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                        >
                          <p className="truncate font-mono text-[13px] font-semibold text-text-primary">
                            {db.name}
                          </p>
                          <p className="mt-0.5 text-[11.5px] text-text-muted tabular-nums">
                            <span className="font-medium text-status-active">Aktif</span>
                            <span>
                              {" "}
                              · {db.sizeLabel} · {db.tablesCount} · {db.note}
                            </span>
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleCopyDbCredentials(db)}
                          className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 border border-border-hairline bg-canvas px-3 text-[11.5px] font-medium text-text-primary transition-colors duration-150 [@media(hover:hover)]:hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8 cursor-pointer"
                        >
                          {isCopied ? (
                            <Check className="h-3.5 w-3.5 text-status-active" strokeWidth={1.75} aria-hidden="true" />
                          ) : (
                            <Copy className="h-3.5 w-3.5 text-text-muted" strokeWidth={1.5} aria-hidden="true" />
                          )}
                          <span>{isCopied ? "Disalin" : "Salin Kredensial"}</span>
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between gap-2 border border-border-hairline bg-surface-inset px-3.5 py-2.5 text-[11.5px] text-text-secondary">
                  <span>Password hanya tampil satu kali saat pembuatan database</span>
                  <Lock className="h-3.5 w-3.5 shrink-0 text-text-muted" strokeWidth={1.5} aria-hidden="true" />
                </div>
              </div>
            ) : null}

            {activeTab === "files" ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="truncate font-mono text-[11.5px] text-text-secondary">
                    {activeRow.subdomain}.{previewDomain} / {selectedFile.name}
                  </span>
                  <button
                    type="button"
                    onClick={handleToggleZip}
                    className={cn(
                      "inline-flex min-h-9 items-center gap-1.5 border px-2.5 text-[11.5px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8 cursor-pointer",
                      hasZipFile
                        ? "border-brand-accent/40 bg-brand-accent-soft text-brand-accent"
                        : "border-border-hairline bg-canvas text-text-primary [@media(hover:hover)]:hover:bg-surface-hover",
                    )}
                  >
                    <FolderArchive className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                    <span>{hasZipFile ? "Hapus ZIP" : "Kompres ZIP"}</span>
                  </button>
                </div>

                <div className="divide-y divide-border-hairline border border-border-hairline">
                  {files.map((item) => {
                    const isSelected = item.name === activeFileName;
                    return (
                      <button
                        key={item.name}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setActiveFileName(item.name)}
                        className={cn(
                          "flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-[12.5px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                          isSelected
                            ? "bg-surface-inset"
                            : "[@media(hover:hover)]:hover:bg-surface-hover",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          {item.isArchive ? (
                            <FolderArchive
                              className={cn(
                                "h-3.5 w-3.5 shrink-0",
                                isSelected ? "text-brand-accent" : "text-status-active",
                              )}
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                          ) : (
                            <FileCode2
                              className={cn(
                                "h-3.5 w-3.5 shrink-0",
                                isSelected ? "text-brand-accent" : "text-text-muted",
                              )}
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                          )}
                          <span className="truncate font-mono text-text-primary">{item.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-text-muted tabular-nums">
                          {item.size}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="border border-border-hairline bg-surface-inset">
                  <div className="flex items-center justify-between border-b border-border-hairline px-3 py-1.5">
                    <span className="font-mono text-[11px] text-text-muted">
                      {selectedFile.typeLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyWithFeedback(`file:${selectedFile.name}`, selectedFile.snippet)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-text-secondary [@media(hover:hover)]:hover:text-text-primary cursor-pointer"
                    >
                      {isCodeCopied ? (
                        <Check className="h-3 w-3 text-status-active" strokeWidth={1.75} aria-hidden="true" />
                      ) : (
                        <Copy className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                      )}
                      <span>{isCodeCopied ? "Disalin" : "Salin"}</span>
                    </button>
                  </div>
                  <div className="overflow-x-auto p-3">
                    <pre className="font-mono text-[11px] leading-[1.6] text-text-secondary">
                      <code>{selectedFile.snippet}</code>
                    </pre>
                  </div>
                </div>
              </div>
            ) : null}

            {activeTab === "backups" ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[12px] text-text-secondary tabular-nums">
                    Slot arsip:{" "}
                    <span className="font-semibold text-text-primary">{backups.length} / 3</span>
                  </p>
                  <button
                    type="button"
                    onClick={handleCreateBackup}
                    className="inline-flex min-h-9 items-center gap-1.5 border border-border-hairline bg-canvas px-3 text-[11.5px] font-medium text-text-primary transition-colors duration-150 [@media(hover:hover)]:hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8 cursor-pointer"
                  >
                    {backups.length >= 3 ? (
                      <>
                        <RotateCcw className="h-3.5 w-3.5 text-text-muted" strokeWidth={1.5} aria-hidden="true" />
                        <span>Reset Simulasi</span>
                      </>
                    ) : (
                      <>
                        <Plus className="h-3.5 w-3.5 text-brand-accent" strokeWidth={1.5} aria-hidden="true" />
                        <span>Buat Cadangan</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="divide-y divide-border-hairline border border-border-hairline">
                  {backups.map((snap) => (
                    <div
                      key={snap.id}
                      className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-mono text-[12px] font-medium text-text-primary">
                          {snap.filename}
                        </p>
                        <p className="mt-0.5 text-[11.5px] text-text-muted tabular-nums">
                          <span className="font-medium text-status-active">{snap.scope}</span>
                          <span>
                            {" "}
                            · {snap.size} · {snap.createdAt}
                          </span>
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleDownloadBackup(snap)}
                        className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 border border-border-hairline bg-canvas px-2.5 text-[11.5px] font-medium text-text-secondary transition-colors duration-150 [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                        <span>Unduh</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </m.div>
        </div>
      </div>

      <div className="border-t border-border-hairline bg-canvas px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] tabular-nums">
          <span className={cn("font-medium", footerStatusTone)}>{footerStatusText}</span>
          <span className="text-text-muted" aria-hidden="true">
            ·
          </span>
          <span className="text-text-secondary">{statusMeta}</span>
        </div>

        <p
          key={liveOutputPrimary}
          className="panel-tab-enter mt-1 truncate font-mono text-[12px] text-text-primary"
        >
          {liveOutputPrimary}
        </p>
      </div>
    </div>
  );
}
