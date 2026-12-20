import {
  AlertTriangle,
  ArrowDownToLine,
  Download,
  FileText,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  Trash2,
  WrapText,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SkeletonLogLines } from "@/components/ui/skeleton";
import {
  ApiError,
  api,
  type ErrorLogResponse,
  type PanelAccessLogStatus,
  type PanelDomain,
  type PanelErrorLogLevel,
  type PanelLogType,
} from "@/lib/api";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { cn } from "@/lib/utils";

type LineCount = "100" | "200" | "500";
type LogLineAccent = "error" | "warn" | "success" | "info";

const LIVE_POLL_INTERVAL_MS = 3500;

const LOG_TYPE_OPTIONS: { value: PanelLogType; label: string }[] = [
  { value: "error", label: "Error Log" },
  { value: "access", label: "Access Log" },
];

const LINE_OPTIONS: { value: LineCount; label: string }[] = [
  { value: "100", label: "100" },
  { value: "200", label: "200" },
  { value: "500", label: "500" },
];

const LEVEL_OPTIONS: { value: PanelErrorLogLevel; label: string }[] = [
  { value: "all", label: "Semua Level" },
  { value: "error", label: "Error" },
  { value: "warning", label: "Warning" },
  { value: "notice", label: "Notice" },
];

const STATUS_OPTIONS: { value: PanelAccessLogStatus; label: string }[] = [
  { value: "all", label: "Semua Status" },
  { value: "2xx3xx", label: "2xx / 3xx" },
  { value: "4xx", label: "4xx" },
  { value: "5xx", label: "5xx" },
];

const APACHE_ERROR_LEVEL_RE = /\[[^\]\n]*:(error|crit|alert|emerg|warn|warning|notice|info)\]/i;
const ERROR_RE = /\b(fatal|parse error|uncaught|exception|critical|emerg|alert|error)\b/i;
const WARN_RE = /\b(warning|warn|deprecated)\b/i;
const ACCESS_STATUS_RE = /"(?:\\.|[^"\\])*"\s+(\d{3})\s+(?:\d+|-)(?:\s|$)/;

function classifyLogAccent(line: string, logType: PanelLogType): LogLineAccent {
  if (logType === "access") {
    const match = ACCESS_STATUS_RE.exec(line);
    if (!match) return "info";
    const code = Number(match[1]);
    if (code >= 500 && code <= 599) return "error";
    if (code >= 400 && code <= 499) return "warn";
    if (code >= 200 && code <= 399) return "success";
    return "info";
  }

  const bracket = APACHE_ERROR_LEVEL_RE.exec(line);
  if (bracket) {
    const tag = bracket[1].toLowerCase();
    if (tag === "error" || tag === "crit" || tag === "alert" || tag === "emerg") return "error";
    if (tag === "warn" || tag === "warning") return "warn";
    return "info";
  }
  if (ERROR_RE.test(line)) return "error";
  if (WARN_RE.test(line)) return "warn";
  return "info";
}

function formatWIBTime(date: Date): string {
  const formatted = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
  return `${formatted.replace(/\./g, ":")} WIB`;
}

function formatMaxReadLabel(maxBytes?: number): string {
  if (!maxBytes || maxBytes <= 0) return "512 KiB";
  return `${Math.round(maxBytes / 1024)} KiB`;
}

export function PanelLogsPage() {
  const [logType, setLogType] = useState<PanelLogType>("error");
  const [domains, setDomains] = useState<PanelDomain[]>([]);
  const [domainsLoaded, setDomainsLoaded] = useState(false);
  const [selectedSubdomain, setSelectedSubdomain] = useState("");
  const [lineCount, setLineCount] = useState<LineCount>("200");
  const [levelFilter, setLevelFilter] = useState<PanelErrorLogLevel>("all");
  const [statusFilter, setStatusFilter] = useState<PanelAccessLogStatus>("all");
  const [queryInput, setQueryInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [wrapLines, setWrapLines] = useState(true);
  const [autoScroll, setAutoScroll] = useState(true);

  const [liveEnabled, setLiveEnabled] = useState(false);
  const [livePaused, setLivePaused] = useState(false);
  const [tabHidden, setTabHidden] = useState(() =>
    typeof document !== "undefined" ? document.hidden : false,
  );
  const [liveNotice, setLiveNotice] = useState<string | null>(null);

  const [logData, setLogData] = useState<ErrorLogResponse | null>(null);
  const [lastLoadedAt, setLastLoadedAt] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);

  const searchId = useId();
  const subdomainId = useId();
  const filterSelectId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const logContainerRef = useRef<HTMLDivElement>(null);
  const inFlightRef = useRef(false);
  const hasLoadedRef = useRef(false);

  useSlashFocus(searchInputRef);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(queryInput.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  useEffect(() => {
    let active = true;
    async function loadDomains() {
      try {
        const list = await api.panelListDomains();
        if (!active) return;
        setDomains(list);
        if (list.length > 0) {
          setSelectedSubdomain((prev) => prev || list[0].subdomain);
        }
      } catch {
        // Ignore domain list fetch failure here; log endpoint still handles default behavior.
      } finally {
        if (active) setDomainsLoaded(true);
      }
    }
    void loadDomains();
    return () => {
      active = false;
    };
  }, []);

  const loadLogs = useCallback(
    async (options: { silent?: boolean; fromLive?: boolean } = {}) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;

      const silent = options.silent ?? false;
      if (silent || hasLoadedRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      if (!options.fromLive) {
        setError(null);
      }

      try {
        const res = await api.panelGetLogs({
          type: logType,
          subdomain: logType === "access" ? selectedSubdomain : undefined,
          lines: Number(lineCount),
          q: debouncedQuery,
          level: logType === "error" ? levelFilter : undefined,
          status: logType === "access" ? statusFilter : undefined,
        });
        setLogData(res);
        setError(null);
        hasLoadedRef.current = true;
        setLastLoadedAt(formatWIBTime(new Date()));
      } catch (err) {
        if (err instanceof ApiError && (err.status === 429 || err.status === 401)) {
          setLiveEnabled(false);
          setLivePaused(false);
          setLiveNotice(
            err.status === 429
              ? "Mode Live dijeda otomatis karena batas permintaan API (429) tercapai. Tunggu sejenak lalu muat ulang."
              : "Sesi autentikasi berakhir (401). Mode Live dihentikan; silakan masuk kembali.",
          );
        }
        setError(err instanceof ApiError ? err.message : "Gagal memuat catatan log.");
      } finally {
        inFlightRef.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [logType, selectedSubdomain, lineCount, debouncedQuery, levelFilter, statusFilter],
  );

  useEffect(() => {
    void loadLogs({ silent: hasLoadedRef.current });
  }, [loadLogs]);

  useEffect(() => {
    function handleVisibilityChange() {
      const hidden = document.hidden;
      setTabHidden(hidden);
      if (!hidden && liveEnabled && !livePaused) {
        void loadLogs({ silent: true, fromLive: true });
      }
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [liveEnabled, livePaused, loadLogs]);

  useEffect(() => {
    if (!liveEnabled || livePaused || tabHidden) return;
    const timer = window.setInterval(() => {
      void loadLogs({ silent: true, fromLive: true });
    }, LIVE_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [liveEnabled, livePaused, tabHidden, loadLogs]);

  const parsedLines = useMemo(() => {
    if (!logData || !logData.available) return [];
    return logData.lines.map((text, idx) => ({
      lineNo: idx + 1,
      text,
      accent: classifyLogAccent(text, logType),
    }));
  }, [logData, logType]);

  useEffect(() => {
    if (!autoScroll || parsedLines.length === 0) return;
    const el = logContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [autoScroll, parsedLines]);

  async function handleConfirmClear() {
    setClearing(true);
    setClearError(null);
    try {
      await api.panelClearErrorLog();
      setClearOpen(false);
      toast.success("File error log dibersihkan");
      await loadLogs({ silent: true });
    } catch (err) {
      setClearError(err instanceof ApiError ? err.message : "Gagal membersihkan error log.");
    } finally {
      setClearing(false);
    }
  }

  function handleDownloadSnapshot() {
    if (parsedLines.length === 0) return;
    const content = parsedLines.map((item) => item.text).join("\n") + "\n";
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const filePrefix =
      logType === "access" && (logData?.subdomain || selectedSubdomain)
        ? `${logData?.subdomain || selectedSubdomain}-access`
        : "error";
    link.href = url;
    link.download = `${filePrefix}-${stamp}.log`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  const counts = useMemo(() => {
    let errors = 0;
    let warns = 0;
    let success = 0;
    for (const item of parsedLines) {
      if (item.accent === "error") errors += 1;
      else if (item.accent === "warn") warns += 1;
      else if (item.accent === "success") success += 1;
    }
    return { total: parsedLines.length, errors, warns, success };
  }, [parsedLines]);

  const hasActiveFilter =
    debouncedQuery !== "" ||
    (logType === "error" ? levelFilter !== "all" : statusFilter !== "all");
  const isAvailable = logData?.available ?? false;
  const copyPayload = useMemo(
    () => parsedLines.map((item) => item.text).join("\n"),
    [parsedLines],
  );

  function resetFilters() {
    setQueryInput("");
    setDebouncedQuery("");
    setLevelFilter("all");
    setStatusFilter("all");
  }

  function toggleLive() {
    if (!liveEnabled) {
      setLiveNotice(null);
      setLivePaused(false);
      setLiveEnabled(true);
      void loadLogs({ silent: true, fromLive: true });
      return;
    }
    setLiveEnabled(false);
    setLivePaused(false);
  }

  const liveActive = liveEnabled && !livePaused && !tabHidden;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            Log
          </h2>
          <p className="mt-1 text-[14px] text-text-secondary">
            Pantau catatan error Apache/PHP dan access log HTTP secara langsung per subdomain.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={liveEnabled ? "primary" : "secondary"}
            onClick={toggleLive}
            aria-pressed={liveEnabled}
          >
            <Radio
              className={cn(
                "h-4 w-4",
                liveActive && "animate-pulse motion-reduce:animate-none",
              )}
              strokeWidth={1.5}
            />
            <span>{liveEnabled ? "Live Aktif" : "Mode Live"}</span>
          </Button>

          {liveEnabled ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setLivePaused((prev) => !prev)}
            >
              {livePaused ? (
                <>
                  <Play className="h-4 w-4" strokeWidth={1.5} />
                  <span>Lanjutkan</span>
                </>
              ) : (
                <>
                  <Pause className="h-4 w-4" strokeWidth={1.5} />
                  <span>Jeda</span>
                </>
              )}
            </Button>
          ) : null}

          <Button
            type="button"
            variant="secondary"
            onClick={() => void loadLogs({ silent: hasLoadedRef.current })}
            disabled={loading || refreshing}
          >
            <RefreshCw
              className={cn(
                "h-4 w-4",
                (loading || refreshing) && "animate-spin motion-reduce:animate-none",
              )}
              strokeWidth={1.5}
            />
            <span>Muat ulang</span>
          </Button>

          {logType === "error" ? (
            <Button
              type="button"
              variant="destructive-outline"
              onClick={() => {
                setClearError(null);
                setClearOpen(true);
              }}
              disabled={!isAvailable || parsedLines.length === 0 || loading}
            >
              <Trash2 className="h-4 w-4" strokeWidth={1.5} />
              <span>Bersihkan Log</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Live Notice (429 / 401 / Tab Hidden) */}
      {liveNotice ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-status-pending/40 bg-status-pending/10 px-4 py-3 text-sm text-text-primary"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-status-pending" strokeWidth={1.5} />
            <span>{liveNotice}</span>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={() => setLiveNotice(null)}>
            Tutup
          </Button>
        </div>
      ) : null}

      {/* Error State */}
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{error}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadLogs({ silent: false })}
          >
            Coba lagi
          </Button>
        </div>
      ) : null}

      {/* Type Switcher + Subdomain Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <SegmentedControl
            ariaLabel="Jenis log"
            value={logType}
            onChange={(next) => {
              setLogType(next);
              setError(null);
            }}
            options={LOG_TYPE_OPTIONS}
          />

          {logType === "access" && domains.length > 0 ? (
            <div className="flex items-center gap-2">
              <Label htmlFor={subdomainId} className="sr-only">
                Pilih subdomain
              </Label>
              <select
                id={subdomainId}
                value={selectedSubdomain}
                onChange={(e) => setSelectedSubdomain(e.target.value)}
                className="h-11 rounded-[10px] border border-border-hairline bg-white px-3 font-mono text-xs text-text-primary transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent dark:bg-surface-inset sm:h-9"
              >
                {domains.map((d) => (
                  <option key={d.id} value={d.subdomain}>
                    {d.full_domain}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        {liveEnabled ? (
          <div className="inline-flex items-center gap-2 rounded-full border border-border-hairline bg-surface-inset px-3 py-1 text-xs text-text-secondary">
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                liveActive
                  ? "bg-brand-accent animate-pulse motion-reduce:animate-none"
                  : "bg-status-pending",
              )}
            />
            <span>
              {livePaused
                ? "Live dijeda"
                : tabHidden
                  ? "Dijeda saat tab tersembunyi"
                  : "Polling tiap 3,5 dtk"}
            </span>
          </div>
        ) : null}
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center xl:justify-between">
        <div className="relative w-full xl:max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
            strokeWidth={1.5}
          />
          <Label htmlFor={searchId} className="sr-only">
            Filter log
          </Label>
          <Input
            ref={searchInputRef}
            id={searchId}
            type="text"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="Cari teks, IP, path, atau kode error..."
            autoComplete="off"
            className="bg-white pl-9 pr-9 dark:bg-surface-inset"
          />
          {queryInput ? (
            <button
              type="button"
              onClick={() => {
                setQueryInput("");
                setDebouncedQuery("");
              }}
              aria-label="Bersihkan pencarian"
              className="absolute right-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer sm:right-2 sm:h-6 sm:w-6"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-border-hairline bg-surface-inset px-1.5 py-0.5 font-mono text-[10px] text-text-muted dark:bg-surface">
              /
            </kbd>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor={filterSelectId} className="sr-only">
            {logType === "error" ? "Filter level error" : "Filter status HTTP"}
          </Label>
          {logType === "error" ? (
            <select
              id={filterSelectId}
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value as PanelErrorLogLevel)}
              className="h-11 rounded-[10px] border border-border-hairline bg-white px-3 text-sm text-text-primary transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent dark:bg-surface-inset sm:h-9"
            >
              {LEVEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          ) : (
            <select
              id={filterSelectId}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as PanelAccessLogStatus)}
              className="h-11 rounded-[10px] border border-border-hairline bg-white px-3 text-sm text-text-primary transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent dark:bg-surface-inset sm:h-9"
            >
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          )}

          <SegmentedControl
            ariaLabel="Jumlah baris log"
            size="sm"
            mono
            value={lineCount}
            onChange={setLineCount}
            options={LINE_OPTIONS}
          />

          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-pressed={wrapLines}
            onClick={() => setWrapLines((prev) => !prev)}
            className={cn(
              wrapLines && "border-brand-accent/40 bg-brand-accent/10 text-text-primary",
            )}
          >
            <WrapText className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Wrap</span>
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-pressed={autoScroll}
            onClick={() => setAutoScroll((prev) => !prev)}
            className={cn(
              autoScroll && "border-brand-accent/40 bg-brand-accent/10 text-text-primary",
            )}
          >
            <ArrowDownToLine className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Auto-scroll</span>
          </Button>

          <CopyButton
            value={copyPayload}
            variant="secondary"
            size="sm"
            label="Salin"
            copiedMessage="Log disalin"
            disabled={parsedLines.length === 0}
          />

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleDownloadSnapshot}
            disabled={parsedLines.length === 0}
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Unduh (.log)</span>
          </Button>
        </div>
      </div>

      {/* Editorial Log Console Surface */}
      <div className="surface-card overflow-hidden rounded-[14px]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline px-4 py-2.5 font-mono text-[12px] text-text-muted tabular-nums">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-text-secondary">
              {logData?.source ||
                (logType === "access" && selectedSubdomain
                  ? `.logs/${selectedSubdomain}-access.log`
                  : ".logs/error.log")}
            </span>
            <span>·</span>
            <span>{parsedLines.length} baris</span>
            {parsedLines.length > 0 && logType === "error" ? (
              <>
                <span>·</span>
                <span className={cn(counts.errors > 0 && "text-destructive")}>
                  {counts.errors} error
                </span>
                <span>·</span>
                <span className={cn(counts.warns > 0 && "text-status-pending")}>
                  {counts.warns} warning
                </span>
              </>
            ) : null}
            {parsedLines.length > 0 && logType === "access" ? (
              <>
                <span>·</span>
                <span className={cn(counts.success > 0 && "text-brand-accent")}>
                  {counts.success} 2xx/3xx
                </span>
                <span>·</span>
                <span className={cn(counts.warns > 0 && "text-status-pending")}>
                  {counts.warns} 4xx
                </span>
                <span>·</span>
                <span className={cn(counts.errors > 0 && "text-destructive")}>
                  {counts.errors} 5xx
                </span>
              </>
            ) : null}
            {logData?.truncated ? (
              <>
                <span>·</span>
                <span>dibatasi {formatMaxReadLabel(logData.max_read_bytes)}</span>
              </>
            ) : null}
          </div>
          <span>{lastLoadedAt || "Belum dimuat"}</span>
        </div>

        {loading && !logData ? (
          <div aria-busy="true">
            <SkeletonLogLines lines={10} />
          </div>
        ) : (
          <div
            aria-busy={refreshing || undefined}
            className={cn("transition-opacity duration-150", refreshing && "opacity-75")}
          >
            {logType === "access" && domainsLoaded && domains.length === 0 ? (
              <div className="bg-surface-inset px-6 py-14 text-center">
                <div className="mx-auto flex max-w-sm flex-col items-center">
                  <FileText className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
                  <p className="mt-3 text-sm font-semibold text-text-primary">
                    Belum ada subdomain aktif
                  </p>
                  <p className="mt-1 text-sm text-text-secondary">
                    Buat subdomain terlebih dahulu di menu Domain untuk mulai merekam access log.
                  </p>
                </div>
              </div>
            ) : !isAvailable ? (
              <div className="bg-surface-inset px-6 py-14 text-center">
                <div className="mx-auto flex max-w-md flex-col items-center">
                  <FileText className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
                  <p className="mt-3 text-sm font-semibold text-text-primary">
                    {logType === "access"
                      ? "Access log belum tersedia untuk subdomain ini"
                      : "File error log belum tersedia"}
                  </p>
                  <p className="mt-1 text-sm text-text-secondary">
                    {logType === "access"
                      ? "Subdomain yang dibuat sebelum pembaruan ini belum memiliki file access log per-subdomain, atau belum menerima trafik HTTP."
                      : "Catatan error Apache dan PHP dari subdomain Anda akan muncul di sini."}
                  </p>
                  <div className="mt-4">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void loadLogs({ silent: false })}
                      disabled={loading}
                    >
                      <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Muat ulang</span>
                    </Button>
                  </div>
                </div>
              </div>
            ) : parsedLines.length === 0 && hasActiveFilter ? (
              <div className="bg-surface-inset px-6 py-14 text-center">
                <div className="mx-auto flex max-w-sm flex-col items-center">
                  <Search className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
                  <p className="mt-3 text-sm font-semibold text-text-primary">
                    Tidak ada baris yang cocok
                  </p>
                  <p className="mt-1 text-sm text-text-secondary">
                    Tidak ditemukan baris log yang sesuai dengan filter pencarian atau status saat ini.
                  </p>
                  <div className="mt-4">
                    <Button type="button" variant="secondary" size="sm" onClick={resetFilters}>
                      Reset filter
                    </Button>
                  </div>
                </div>
              </div>
            ) : parsedLines.length === 0 ? (
              <div className="bg-surface-inset px-6 py-14 text-center">
                <div className="mx-auto flex max-w-sm flex-col items-center">
                  <FileText className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
                  <p className="mt-3 text-sm font-semibold text-text-primary">
                    {logType === "access"
                      ? "Belum ada catatan akses"
                      : "Belum ada catatan error"}
                  </p>
                  <p className="mt-1 text-sm text-text-secondary">
                    {logType === "access"
                      ? "Permintaan HTTP ke subdomain terpilih akan tercatat di sini."
                      : "Catatan error Apache dan PHP dari subdomain Anda akan muncul di sini."}
                  </p>
                  <div className="mt-4">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void loadLogs({ silent: false })}
                      disabled={loading}
                    >
                      <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Muat ulang</span>
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div ref={logContainerRef} className="max-h-[65vh] overflow-auto bg-surface-inset">
                <table className="w-full border-collapse font-mono text-[12.5px] leading-relaxed">
                  <tbody>
                    {parsedLines.map((item) => (
                      <tr
                        key={`${item.lineNo}-${item.text.slice(0, 24)}`}
                        className={cn(
                          "align-top border-l-2 transition-colors hover:bg-surface-hover/60",
                          item.accent === "error"
                            ? "border-l-destructive bg-[#FDECEC]/65 dark:bg-destructive/10"
                            : item.accent === "warn"
                              ? "border-l-status-pending bg-[#FEF3DC]/70 dark:bg-status-pending/10"
                              : item.accent === "success"
                                ? "border-l-brand-accent/70 bg-brand-accent/[0.04] dark:bg-brand-accent/[0.08]"
                                : "border-l-transparent",
                        )}
                      >
                        <td className="w-12 select-none border-r border-border-hairline px-3 py-1 text-right text-text-muted tabular-nums">
                          {item.lineNo}
                        </td>
                        <td
                          className={cn(
                            "px-3.5 py-1 text-text-primary",
                            wrapLines ? "whitespace-pre-wrap break-words" : "whitespace-pre",
                          )}
                        >
                          {item.text}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Typed Clear Confirmation */}
      <DestructiveConfirmModal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="Bersihkan Error Log"
        description="Mengosongkan .logs/error.log menjadi 0 byte. Catatan error yang sudah dihapus tidak dapat dipulihkan."
        targetLabel="file log"
        targetValue="error.log"
        confirmLabel="Bersihkan Log"
        submitting={clearing}
        error={clearError}
        onConfirm={handleConfirmClear}
      />
    </div>
  );
}
