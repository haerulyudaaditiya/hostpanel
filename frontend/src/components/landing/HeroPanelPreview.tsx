import { Database, FileCode2, FolderOpen, Globe, Lock } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

type PreviewTab = "domains" | "databases" | "files";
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
];

const PREVIEW_DOMAINS: readonly PreviewDomainRow[] = [
  { id: "tokobatik", subdomain: "tokobatik", defaultPhp: "8.3", note: "Toko Online" },
  { id: "kantin-kampus", subdomain: "kantin-kampus", defaultPhp: "8.4", note: "Pemesanan Kantin" },
  { id: "portofolio-rani", subdomain: "portofolio-rani", defaultPhp: "8.2", note: "Portofolio" },
];

const PHP_OPTIONS: readonly PhpVersion[] = ["8.2", "8.3", "8.4"];

interface PreviewDatabaseRow {
  id: "tokobatik_db" | "kantin_db";
  name: string;
  secondaryName: string;
  tablesCount: string;
  note: string;
}

const PREVIEW_DATABASES: readonly PreviewDatabaseRow[] = [
  {
    id: "tokobatik_db",
    name: "tokobatik_db",
    secondaryName: "kantin_db",
    tablesCount: "12 tabel",
    note: "Toko Online",
  },
  {
    id: "kantin_db",
    name: "kantin_db",
    secondaryName: "tokobatik_db",
    tablesCount: "8 tabel",
    note: "Pemesanan Kantin",
  },
];

interface PreviewFileRow {
  name: string;
  kind: "dir" | "file";
  size: string;
  typeLabel: string;
  summary: string;
}

const PREVIEW_FILES: readonly PreviewFileRow[] = [
  {
    name: "kantin-kampus/app/",
    kind: "dir",
    size: "6 file",
    typeLabel: "Folder",
    summary: "Direktori aplikasi proyek",
  },
  {
    name: "public/index.php",
    kind: "file",
    size: "1.8 KB",
    typeLabel: "Kode Web",
    summary: "Siap disunting di browser",
  },
  {
    name: "public/.htaccess",
    kind: "file",
    size: "512 B",
    typeLabel: "Konfigurasi",
    summary: "Aturan rewrite URL aktif",
  },
  {
    name: "config/database.php",
    kind: "file",
    size: "1.2 KB",
    typeLabel: "Konfigurasi",
    summary: "Koneksi MariaDB lokal",
  },
];

const FILE_TRY_CHOICES = ["public/index.php", "public/.htaccess", "config/database.php"] as const;

interface HeroPanelPreviewProps {
  baseDomain: string;
}

export function HeroPanelPreview({ baseDomain }: HeroPanelPreviewProps) {
  const previewDomain =
    !baseDomain || baseDomain === "example.my.id" ? "hostp.my.id" : baseDomain;

  const [activeTab, setActiveTab] = useState<PreviewTab>("domains");
  const [activeRowId, setActiveRowId] = useState<string>("tokobatik");
  const [activeDbId, setActiveDbId] = useState<PreviewDatabaseRow["id"]>("tokobatik_db");
  const [activeFileName, setActiveFileName] = useState<string>("public/index.php");
  const [phpMap, setPhpMap] = useState<Record<string, PhpVersion>>({
    tokobatik: "8.3",
    "kantin-kampus": "8.4",
    "portofolio-rani": "8.2",
  });

  const baseId = useId();
  const tabRefs = useRef<Partial<Record<PreviewTab, HTMLButtonElement | null>>>({});
  const reduceMotion = useReducedMotion();

  function handlePhpSwitch(rowId: string, ver: PhpVersion) {
    setActiveRowId(rowId);
    setPhpMap((prev) => ({ ...prev, [rowId]: ver }));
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
  const activeDb =
    PREVIEW_DATABASES.find((db) => db.id === activeDbId) ?? PREVIEW_DATABASES[0];
  const selectedFile =
    PREVIEW_FILES.find((file) => file.name === activeFileName) ?? PREVIEW_FILES[1];

  const statusMeta =
    activeTab === "domains"
      ? `HTTPS otomatis · PHP ${activePhp}`
      : activeTab === "databases"
        ? `127.0.0.1:3306 · ${activeDb.tablesCount}`
        : `${selectedFile.size} · ${selectedFile.typeLabel}`;

  const liveOutputPrimary =
    activeTab === "domains"
      ? `https://${activeRow.subdomain}.${previewDomain}`
      : activeTab === "databases"
        ? `mysql://${activeDb.name}@127.0.0.1:3306`
        : `/${activeRow.subdomain}/${selectedFile.name}`;

  const liveOutputNote =
    activeTab === "domains"
      ? activeRow.note
      : activeTab === "databases"
        ? activeDb.note
        : selectedFile.summary;

  return (
    <div className="relative flex min-h-[440px] flex-col overflow-hidden rounded-[20px] border border-border/60 bg-[#E6EFEA] p-4 sm:min-h-[480px] sm:p-6 lg:min-h-[500px] lg:p-7 xl:min-h-[520px] xl:p-8 dark:bg-[#0E1412]">
      <img
        src="/assets/landing-hero-light.webp"
        alt=""
        aria-hidden="true"
        decoding="sync"
        loading="eager"
        fetchPriority="high"
        className="pointer-events-none select-none absolute inset-0 h-full w-full object-cover object-center dark:hidden"
      />
      <img
        src="/assets/landing-hero-dark.webp"
        alt=""
        aria-hidden="true"
        decoding="sync"
        loading="eager"
        fetchPriority="high"
        className="pointer-events-none select-none absolute inset-0 hidden h-full w-full object-cover object-center dark:block"
      />

      <div className="relative z-10 flex w-full flex-1 flex-col justify-between overflow-hidden rounded-lg border border-black/10 bg-surface text-[#101A17] shadow-[0_12px_32px_-16px_rgba(14,17,16,0.16)] dark:border-white/10 dark:bg-[#111614] dark:text-[#EFF3F1] dark:shadow-none">
        <div className="flex flex-1 flex-col">
          <div
            role="tablist"
            aria-label="Pratinjau modul HostPanel"
            className="flex items-center gap-1 overflow-x-auto border-b border-border-hairline px-3 sm:px-5"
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
                    "relative inline-flex min-h-11 shrink-0 items-center gap-1.5 px-4 text-[13px] font-medium transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:min-h-12 sm:px-5 cursor-pointer",
                    selected
                      ? "text-[#101A17] dark:text-[#EFF3F1]"
                      : "text-[#55645E] [@media(hover:hover)]:hover:text-[#101A17] dark:text-[#8EA099] dark:[@media(hover:hover)]:hover:text-[#EFF3F1]",
                  )}
                >
                  {tab.id === "domains" ? (
                    <Globe className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  ) : tab.id === "databases" ? (
                    <Database
                      className="h-3.5 w-3.5 shrink-0"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  ) : (
                    <FolderOpen
                      className="h-3.5 w-3.5 shrink-0"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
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
                      className="absolute inset-x-3 bottom-0 h-[2px] bg-brand-accent"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          <div
            role="tabpanel"
            aria-labelledby={`${baseId}-tab-${activeTab}`}
            className="flex-1 p-4 sm:p-6"
          >
            <m.div
              key={activeTab}
              initial={reduceMotion ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduceMotion ? { duration: 0 } : { duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              {activeTab === "domains" ? (
                <div className="divide-y divide-border-hairline rounded-[12px] border border-border-hairline">
                  {PREVIEW_DOMAINS.map((row) => {
                    const currentPhp = phpMap[row.id] ?? row.defaultPhp;
                    const isSelectedRow = activeRow.id === row.id;
                    return (
                      <div
                        key={row.id}
                        className={cn(
                          "flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-3 transition-colors duration-150 ease-[var(--ease-out)] sm:py-3.5",
                          isSelectedRow && "bg-brand-accent-soft",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveRowId(row.id)}
                          className="min-w-0 flex-1 rounded-[6px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer"
                        >
                          <p className="truncate font-mono text-[13px] font-medium text-[#101A17] dark:text-[#EFF3F1]">
                            {row.subdomain}.{previewDomain}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-[#55645E] dark:text-[#8EA099] tabular-nums">
                            <span className="font-medium text-status-active">Aktif</span>
                            <span>
                              {" "}
                              · {row.note} · PHP {currentPhp}
                            </span>
                          </p>
                        </button>

                        <div
                          role="group"
                          aria-label={`Versi PHP untuk ${row.subdomain}.${previewDomain}`}
                          className="inline-flex items-center gap-0.5 rounded-[8px] border border-border-hairline bg-[#F4F6F4] p-0.5 dark:bg-[#0B100E]"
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
                                  "min-h-9 min-w-[38px] rounded-[6px] px-2 font-mono text-[11px] tabular-nums transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:min-h-7 cursor-pointer",
                                  selected
                                    ? "border border-border-hairline bg-surface font-semibold text-brand-accent dark:bg-[#1D2421]"
                                    : "border border-transparent text-[#55645E] [@media(hover:hover)]:hover:text-[#101A17] dark:text-[#8EA099] dark:[@media(hover:hover)]:hover:text-[#EFF3F1]",
                                )}
                              >
                                {ver}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {activeTab === "databases" ? (
                <div className="space-y-3.5">
                  <div className="divide-y divide-border-hairline rounded-[12px] border border-border-hairline">
                    {PREVIEW_DATABASES.map((db) => {
                      const isSelected = db.id === activeDb.id;
                      return (
                        <button
                          key={db.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setActiveDbId(db.id)}
                          className={cn(
                            "flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
                            isSelected
                              ? "bg-brand-accent-soft"
                              : "[@media(hover:hover)]:hover:bg-[#F4F6F4] dark:[@media(hover:hover)]:hover:bg-[rgba(255,255,255,0.03)]",
                          )}
                        >
                          <div className="min-w-0">
                            <p className="truncate font-mono text-[13px] font-semibold text-[#101A17] dark:text-[#EFF3F1]">
                              {db.name}
                            </p>
                            <p className="mt-0.5 font-mono text-[11px] text-[#55645E] dark:text-[#8EA099] tabular-nums">
                              127.0.0.1:3306 · {db.tablesCount} · {db.note}
                            </p>
                          </div>
                          <span className="shrink-0 font-mono text-[11px] font-medium text-status-active">
                            Aktif
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 gap-3 rounded-[12px] border border-border-hairline p-4 sm:grid-cols-3 sm:gap-2">
                    <div>
                      <p className="text-[11px] font-medium text-text-muted">Akses Web</p>
                      <p className="mt-0.5 font-mono text-[12.5px] font-semibold text-brand-accent">
                        phpMyAdmin
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-medium text-text-muted">Database Lain</p>
                      <p className="mt-0.5 font-mono text-[12.5px] font-semibold">
                        {activeDb.secondaryName}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-medium text-text-muted">Isolasi</p>
                      <p className="mt-0.5 font-mono text-[12.5px] font-semibold">Terpisah</p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-md border border-border-hairline bg-[#F4F6F4] px-3.5 py-2.5 text-[11.5px] text-[#4B5853] dark:bg-[#0B100E] dark:text-[#9AA6A1]">
                    <span>Password ditampilkan satu kali agar kredensial tetap aman</span>
                    <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                  </div>
                </div>
              ) : null}

              {activeTab === "files" ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 px-0.5 font-mono text-[11.5px] text-[#55645E] dark:text-[#8EA099]">
                    <span className="truncate text-[#101A17] dark:text-[#EFF3F1]">
                      {activeRow.subdomain}.{previewDomain} / {selectedFile.name}
                    </span>
                    <span className="shrink-0 text-brand-accent">{selectedFile.typeLabel}</span>
                  </div>

                  <div className="divide-y divide-border-hairline rounded-[12px] border border-border-hairline">
                    {PREVIEW_FILES.map((item) => {
                      const isSelected = item.name === activeFileName;
                      return (
                        <button
                          key={item.name}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setActiveFileName(item.name)}
                          className={cn(
                            "flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left text-[12.5px] transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:py-3.5 cursor-pointer",
                            isSelected
                              ? "bg-brand-accent-soft"
                              : "[@media(hover:hover)]:hover:bg-[#F4F6F4] dark:[@media(hover:hover)]:hover:bg-[rgba(255,255,255,0.03)]",
                          )}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {item.kind === "dir" ? (
                              <FolderOpen
                                className="h-3.5 w-3.5 shrink-0 text-brand-accent"
                                strokeWidth={1.5}
                                aria-hidden="true"
                              />
                            ) : (
                              <FileCode2
                                className={cn(
                                  "h-3.5 w-3.5 shrink-0",
                                  isSelected
                                    ? "text-brand-accent"
                                    : "text-[#55645E] dark:text-[#8EA099]",
                                )}
                                strokeWidth={1.5}
                                aria-hidden="true"
                              />
                            )}
                            <span className="truncate font-mono text-[#101A17] dark:text-[#EFF3F1]">
                              {item.name}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] tabular-nums text-[#55645E] dark:text-[#8EA099]">
                            <span>{item.size}</span>
                            <span>{item.typeLabel}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </m.div>
          </div>
        </div>

        <div className="border-t border-border-hairline bg-[#F7FAF8] px-4 py-4 dark:bg-[#0D1210] sm:px-6 sm:py-5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[11.5px] tabular-nums sm:text-[12px]">
            <span className="font-medium text-status-active">Aktif</span>
            <span className="text-[#55645E] dark:text-[#8EA099]" aria-hidden="true">
              ·
            </span>
            <span className="text-[#4B5853] dark:text-[#9AA6A1]">{statusMeta}</span>
          </div>

          <p
            key={liveOutputPrimary}
            className="panel-tab-enter mt-2 truncate font-mono text-[13px] text-[#101A17] dark:text-[#EFF3F1] sm:text-[13.5px]"
          >
            <span>{liveOutputPrimary}</span>
            <span className="text-[#55645E] dark:text-[#8EA099]"> · {liveOutputNote}</span>
          </p>

          <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 font-mono text-[11.5px] text-[#55645E] dark:text-[#8EA099]">
              Pratinjau:
            </span>
            {activeTab === "domains"
              ? PREVIEW_DOMAINS.map((row) => {
                  const selected = row.id === activeRow.id;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setActiveRowId(row.id)}
                      className={cn(
                        "inline-flex min-h-8 items-center rounded-[6px] px-2 font-mono text-[11px] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:min-h-7 cursor-pointer",
                        selected
                          ? "bg-brand-accent-soft font-medium text-brand-accent"
                          : "text-[#55645E] [@media(hover:hover)]:hover:bg-black/[0.04] [@media(hover:hover)]:hover:text-[#101A17] dark:text-[#8EA099] dark:[@media(hover:hover)]:hover:bg-[rgba(255,255,255,0.05)] dark:[@media(hover:hover)]:hover:text-[#EFF3F1]",
                      )}
                    >
                      {row.subdomain}
                    </button>
                  );
                })
              : activeTab === "databases"
                ? PREVIEW_DATABASES.map((db) => {
                    const selected = db.id === activeDb.id;
                    return (
                      <button
                        key={db.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setActiveDbId(db.id)}
                        className={cn(
                          "inline-flex min-h-8 items-center rounded-[6px] px-2 font-mono text-[11px] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:min-h-7 cursor-pointer",
                          selected
                            ? "bg-brand-accent-soft font-medium text-brand-accent"
                            : "text-[#55645E] [@media(hover:hover)]:hover:bg-black/[0.04] [@media(hover:hover)]:hover:text-[#101A17] dark:text-[#8EA099] dark:[@media(hover:hover)]:hover:bg-[rgba(255,255,255,0.05)] dark:[@media(hover:hover)]:hover:text-[#EFF3F1]",
                        )}
                      >
                        {db.name}
                      </button>
                    );
                  })
                : FILE_TRY_CHOICES.map((fileName) => {
                    const selected = fileName === activeFileName;
                    return (
                      <button
                        key={fileName}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setActiveFileName(fileName)}
                        className={cn(
                          "inline-flex min-h-8 items-center rounded-[6px] px-2 font-mono text-[11px] transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:min-h-7 cursor-pointer",
                          selected
                            ? "bg-brand-accent-soft font-medium text-brand-accent"
                            : "text-[#55645E] [@media(hover:hover)]:hover:bg-black/[0.04] [@media(hover:hover)]:hover:text-[#101A17] dark:text-[#8EA099] dark:[@media(hover:hover)]:hover:bg-[rgba(255,255,255,0.05)] dark:[@media(hover:hover)]:hover:text-[#EFF3F1]",
                        )}
                      >
                        {fileName}
                      </button>
                    );
                  })}
          </div>
        </div>
      </div>
    </div>
  );
}
