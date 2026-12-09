import { Check, Copy, FileText, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { Button } from "@/components/ui/button";
import { ApiError, api, type ErrorLogResponse } from "@/lib/api";
import { cn } from "@/lib/utils";

const LINE_OPTIONS = [50, 100, 200, 500] as const;

export function PanelLogsPage() {
  const [lineCount, setLineCount] = useState<number>(50);
  const [logData, setLogData] = useState<ErrorLogResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);

  const loadLogs = useCallback(async (lines: number) => {
    setLoading(true);
    setError(null);
    setCopied(false);
    try {
      const res = await api.panelGetErrorLog(lines);
      setLogData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load error log.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs(lineCount);
  }, [lineCount, loadLogs]);

  async function handleCopy() {
    if (!logData || logData.content === "") {
      return;
    }
    try {
      await navigator.clipboard.writeText(logData.content);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function handleConfirmClear() {
    setClearing(true);
    setClearError(null);
    try {
      await api.panelClearErrorLog();
      setClearOpen(false);
      await loadLogs(lineCount);
    } catch (err) {
      setClearError(err instanceof ApiError ? err.message : "Failed to clear error log.");
    } finally {
      setClearing(false);
    }
  }

  const hasEntries = logData !== null && logData.exists && logData.lines.length > 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg font-semibold tracking-tight text-text-primary">Error Log</h1>
            <span className="rounded-sm border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-secondary">
              .logs/error.log
            </span>
          </div>
          <p className="text-sm text-text-secondary">
            Tail of your combined Apache and PHP-FPM error log.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Line count"
            className="inline-flex rounded-md border border-border-hairline bg-surface-inset p-0.5"
          >
            {LINE_OPTIONS.map((opt) => {
              const active = lineCount === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setLineCount(opt)}
                  disabled={loading}
                  className={cn(
                    "rounded px-2 py-1 font-mono text-xs tabular-nums transition-colors",
                    active
                      ? "bg-surface font-medium text-text-primary border border-border-hairline"
                      : "text-text-secondary hover:text-text-primary border border-transparent",
                  )}
                >
                  {opt}
                </button>
              );
            })}
          </div>

          <Button type="button" variant="secondary" size="sm" onClick={() => void loadLogs(lineCount)} disabled={loading}>
            <RefreshCw className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} strokeWidth={1.75} />
            <span>Refresh</span>
          </Button>

          <Button type="button" variant="secondary" size="sm" onClick={() => void handleCopy()} disabled={!hasEntries}>
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-status-active" strokeWidth={1.75} />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Copy</span>
              </>
            )}
          </Button>

          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => {
              setClearError(null);
              setClearOpen(true);
            }}
            disabled={!hasEntries || loading}
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Clear Log</span>
          </Button>
        </div>
      </div>

      {error ? (
        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {logData?.truncated && hasEntries ? (
        <div className="rounded-md border border-border-hairline bg-surface px-4 py-2 font-mono text-xs text-text-secondary tabular-nums">
          Showing the most recent {logData.lines.length} lines (tail capped at 64 KiB).
        </div>
      ) : null}

      <div className="overflow-hidden rounded-md border border-border-hairline bg-surface">
        {loading && !logData ? (
          <div className="p-6 text-center font-mono text-xs text-text-muted">Loading error log...</div>
        ) : !hasEntries ? (
          <div className="p-8 text-center">
            <FileText className="mx-auto h-6 w-6 text-text-muted" strokeWidth={1.75} />
            <p className="mt-2 text-sm font-medium text-text-primary">No error log entries</p>
            <p className="mt-1 text-xs text-text-secondary">
              PHP warnings, fatal errors, and Apache vhost errors for your domains appear here.
            </p>
          </div>
        ) : (
          <div className="max-h-[65vh] overflow-auto bg-surface-inset p-4">
            <table className="w-full border-collapse font-mono text-xs leading-5">
              <tbody>
                {logData.lines.map((line, index) => (
                  <tr key={`${index}-${line.slice(0, 24)}`} className="align-top hover:bg-surface/40">
                    <td className="select-none pr-4 text-right text-text-muted tabular-nums">
                      {index + 1}
                    </td>
                    <td className="whitespace-pre-wrap break-all text-text-primary">{line}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <DestructiveConfirmModal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="Clear Error Log"
        description="Truncates .logs/error.log to zero bytes. Existing log entries cannot be recovered."
        targetLabel="log file"
        targetValue="error.log"
        confirmLabel="Clear Log"
        submitting={clearing}
        error={clearError}
        onConfirm={handleConfirmClear}
      />
    </div>
  );
}
