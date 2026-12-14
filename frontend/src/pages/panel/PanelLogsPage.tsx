import { RefreshCw, Trash2, WrapText } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { SkeletonLogLines } from "@/components/ui/skeleton";
import { ApiError, api, type ErrorLogResponse } from "@/lib/api";
import { cn } from "@/lib/utils";

const LINE_OPTIONS = [50, 100, 200, 500] as const;

export function PanelLogsPage() {
  const reduceMotion = useReducedMotion();
  const [lineCount, setLineCount] = useState<number>(50);
  const [wrapLines, setWrapLines] = useState(true);
  const [logData, setLogData] = useState<ErrorLogResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);

  const loadLogs = useCallback(async (lines: number) => {
    setLoading(true);
    setError(null);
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

  async function handleConfirmClear() {
    setClearing(true);
    setClearError(null);
    try {
      await api.panelClearErrorLog();
      setClearOpen(false);
      toast.success("Error log cleared");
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
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">Error Log</h2>
            <span className="rounded-md border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-secondary">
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
            className="relative inline-flex items-center rounded-md border border-border-hairline bg-surface-inset p-0.5"
          >
            {LINE_OPTIONS.map((opt) => {
              const active = lineCount === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setLineCount(opt)}
                  disabled={loading}
                  aria-pressed={active}
                  className={cn(
                    "relative rounded-sm px-2.5 py-1 font-mono text-xs font-medium tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 cursor-pointer",
                    active ? "text-text-primary" : "text-text-secondary hover:text-text-primary",
                  )}
                >
                  {active ? (
                    <m.span
                      layoutId="logs-line-pill"
                      transition={
                        reduceMotion
                          ? { duration: 0 }
                          : { type: "spring", stiffness: 500, damping: 36 }
                      }
                      aria-hidden="true"
                      className="surface-card absolute inset-0 rounded-sm"
                    />
                  ) : null}
                  <span className="relative z-10">{opt}</span>
                </button>
              );
            })}
          </div>

          <Button
            type="button"
            variant={wrapLines ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={wrapLines}
            onClick={() => setWrapLines((prev) => !prev)}
          >
            <WrapText className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Wrap</span>
          </Button>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadLogs(lineCount)}
            disabled={loading}
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", loading && "animate-spin")}
              strokeWidth={1.75}
            />
            <span>Refresh</span>
          </Button>

          <CopyButton
            value={logData?.content ?? ""}
            label="Copy"
            copiedMessage="Error log copied"
            className={cn(!hasEntries && "pointer-events-none opacity-50")}
          />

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
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      ) : null}

      {loading && !logData ? (
        <div className="surface-card rounded-lg">
          <SkeletonLogLines lines={10} />
        </div>
      ) : !hasEntries ? (
        <EmptyState
          icon="logs"
          title="No error log entries"
          description="PHP warnings, fatal errors, and Apache vhost errors for your domains appear here."
        />
      ) : (
        <div className="surface-card overflow-hidden rounded-lg">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface px-4 py-2 font-mono text-[11px] text-text-muted tabular-nums">
            <span>{logData.lines.length} line(s)</span>
            <span>{logData.truncated ? "Tail capped at 64 KiB" : "End of file"}</span>
          </div>
          <div className="max-h-[65vh] overflow-auto bg-surface-inset">
            <table className="w-full border-collapse font-mono text-xs leading-5">
              <tbody>
                {logData.lines.map((line, index) => (
                  <tr
                    key={`${index}-${line.slice(0, 24)}`}
                    className="align-top transition-colors hover:bg-surface-hover/60"
                  >
                    <td className="w-12 select-none border-r border-border-hairline px-3 py-0.5 text-right text-text-muted tabular-nums">
                      {index + 1}
                    </td>
                    <td
                      className={cn(
                        "px-3 py-0.5 text-text-primary",
                        wrapLines ? "whitespace-pre-wrap break-all" : "whitespace-pre",
                      )}
                    >
                      {line}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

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
