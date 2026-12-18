import { FileText, RefreshCw, Search, Trash2, WrapText, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SkeletonLogLines } from "@/components/ui/skeleton";
import { ApiError, api, type ErrorLogResponse } from "@/lib/api";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { cn } from "@/lib/utils";

type LineCount = "50" | "100" | "200" | "500";
type LevelFilter = "all" | "error" | "warn";
type LogSeverity = "error" | "warn" | "info";

const LINE_OPTIONS: { value: LineCount; label: string }[] = [
  { value: "50", label: "50" },
  { value: "100", label: "100" },
  { value: "200", label: "200" },
  { value: "500", label: "500" },
];

const LEVEL_OPTIONS: { value: LevelFilter; label: string }[] = [
  { value: "all", label: "Semua" },
  { value: "error", label: "Error" },
  { value: "warn", label: "Warning" },
];

const ERROR_RE = /\b(fatal|error|exception|uncaught|critical|emerg|alert|parse error)\b/i;
const WARN_RE = /\b(warn|warning|deprecated|notice)\b/i;

function classifyLogLine(line: string): LogSeverity {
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

export function PanelLogsPage() {
  const [lineCount, setLineCount] = useState<LineCount>("50");
  const [levelFilter, setLevelFilter] = useState<LevelFilter>("all");
  const [query, setQuery] = useState("");
  const [wrapLines, setWrapLines] = useState(true);
  const [logData, setLogData] = useState<ErrorLogResponse | null>(null);
  const [lastLoadedAt, setLastLoadedAt] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);

  const searchId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);

  const loadLogs = useCallback(async (lines: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.panelGetErrorLog(lines);
      setLogData(res);
      setLastLoadedAt(formatWIBTime(new Date()));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat catatan error log.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs(Number(lineCount));
  }, [lineCount, loadLogs]);

  async function handleConfirmClear() {
    setClearing(true);
    setClearError(null);
    try {
      await api.panelClearErrorLog();
      setClearOpen(false);
      toast.success("File error log dibersihkan");
      await loadLogs(Number(lineCount));
    } catch (err) {
      setClearError(err instanceof ApiError ? err.message : "Gagal membersihkan error log.");
    } finally {
      setClearing(false);
    }
  }

  const parsedLines = useMemo(() => {
    if (!logData || !logData.exists) return [];
    return logData.lines.map((text, idx) => ({
      lineNo: idx + 1,
      text,
      severity: classifyLogLine(text),
    }));
  }, [logData]);

  const counts = useMemo(() => {
    let errors = 0;
    let warns = 0;
    for (const item of parsedLines) {
      if (item.severity === "error") errors += 1;
      else if (item.severity === "warn") warns += 1;
    }
    return { total: parsedLines.length, errors, warns };
  }, [parsedLines]);

  const visibleLines = useMemo(() => {
    const q = query.trim().toLowerCase();
    return parsedLines.filter((item) => {
      if (levelFilter === "error" && item.severity !== "error") return false;
      if (levelFilter === "warn" && item.severity !== "warn") return false;
      if (q && !item.text.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [parsedLines, levelFilter, query]);

  const hasEntries = counts.total > 0;
  const hasActiveFilter = query.trim() !== "" || levelFilter !== "all";
  const refreshing = loading && logData !== null;
  const copyPayload = useMemo(
    () => visibleLines.map((item) => item.text).join("\n"),
    [visibleLines],
  );

  function resetFilters() {
    setQuery("");
    setLevelFilter("all");
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            Log
          </h2>
          <p className="mt-1 text-[14px] text-text-secondary">
            Pantau catatan error Apache dan PHP untuk mendiagnosis masalah aplikasi Anda.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => void loadLogs(Number(lineCount))}
            disabled={loading}
          >
            <RefreshCw
              className={cn("h-4 w-4", loading && "animate-spin motion-reduce:animate-none")}
              strokeWidth={1.5}
            />
            <span>Muat ulang</span>
          </Button>
          <Button
            type="button"
            variant="destructive-outline"
            onClick={() => {
              setClearError(null);
              setClearOpen(true);
            }}
            disabled={!hasEntries || loading}
          >
            <Trash2 className="h-4 w-4" strokeWidth={1.5} />
            <span>Bersihkan Log</span>
          </Button>
        </div>
      </div>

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
            onClick={() => void loadLogs(Number(lineCount))}
          >
            Coba lagi
          </Button>
        </div>
      ) : null}

      {/* 1-Row Filter Toolbar */}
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
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter log pada tampilan ini..."
            autoComplete="off"
            className="bg-white pl-9 pr-9 dark:bg-surface-inset"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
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
          <SegmentedControl
            ariaLabel="Filter tingkat log"
            size="sm"
            value={levelFilter}
            onChange={setLevelFilter}
            options={LEVEL_OPTIONS}
          />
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
          <CopyButton
            value={copyPayload}
            variant="secondary"
            size="sm"
            label="Salin"
            copiedMessage="Log disalin"
            disabled={visibleLines.length === 0}
          />
        </div>
      </div>

      {/* Editorial Log Console Surface */}
      <div className="surface-card overflow-hidden rounded-[14px]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline px-4 py-2.5 font-mono text-[12px] text-text-muted tabular-nums">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-text-secondary">.logs/error.log</span>
            <span>·</span>
            <span>{visibleLines.length} baris</span>
            {hasEntries ? (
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
            {logData?.truncated ? (
              <>
                <span>·</span>
                <span>dibatasi 64 KiB</span>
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
            className={cn("transition-opacity duration-150", refreshing && "opacity-70")}
          >
            {!hasEntries ? (
              <div className="bg-surface-inset px-6 py-14 text-center">
                <div className="mx-auto flex max-w-sm flex-col items-center">
                  <FileText className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
                  <p className="mt-3 text-sm font-semibold text-text-primary">
                    Belum ada catatan error
                  </p>
                  <p className="mt-1 text-sm text-text-secondary">
                    Catatan error Apache dan PHP dari subdomain Anda akan muncul di sini.
                  </p>
                  <div className="mt-4">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => void loadLogs(Number(lineCount))}
                      disabled={loading}
                    >
                      <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Muat ulang</span>
                    </Button>
                  </div>
                </div>
              </div>
            ) : visibleLines.length === 0 ? (
              <div className="bg-surface-inset px-6 py-14 text-center">
                <div className="mx-auto flex max-w-sm flex-col items-center">
                  <Search className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
                  <p className="mt-3 text-sm font-semibold text-text-primary">
                    Tidak ada baris yang cocok
                  </p>
                  <p className="mt-1 text-sm text-text-secondary">
                    Tidak ditemukan baris log yang sesuai dengan filter{" "}
                    {hasActiveFilter ? "pencarian atau tingkat log saat ini." : "aktif."}
                  </p>
                  <div className="mt-4">
                    <Button type="button" variant="secondary" size="sm" onClick={resetFilters}>
                      Reset filter
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="max-h-[65vh] overflow-auto bg-surface-inset">
                <table className="w-full border-collapse font-mono text-[12.5px] leading-relaxed">
                  <tbody>
                    {visibleLines.map((item) => (
                      <tr
                        key={`${item.lineNo}-${item.text.slice(0, 24)}`}
                        className={cn(
                          "align-top border-l-2 transition-colors hover:bg-surface-hover/60",
                          item.severity === "error"
                            ? "border-l-destructive bg-[#FDECEC]/65 dark:bg-destructive/10"
                            : item.severity === "warn"
                              ? "border-l-status-pending bg-[#FEF3DC]/70 dark:bg-status-pending/10"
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
