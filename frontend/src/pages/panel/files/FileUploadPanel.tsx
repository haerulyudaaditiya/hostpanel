import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface UploadItem {
  id: string;
  name: string;
  size: number;
  percent: number;
  status: "queued" | "uploading" | "done" | "error" | "cancelled";
  error?: string;
}

interface FileUploadPanelProps {
  currentPath: string;
  effectiveUploadMB: number;
  remainingQuotaMB: number;
  dragActive: boolean;
  uploading: boolean;
  items: UploadItem[];
  onCancel: () => void;
  onDismiss: () => void;
}

export function FileUploadPanel({
  currentPath,
  effectiveUploadMB,
  remainingQuotaMB,
  dragActive,
  uploading,
  items,
  onCancel,
  onDismiss,
}: FileUploadPanelProps) {
  const completedCount = items.filter((item) => item.status === "done").length;
  const errorCount = items.filter((item) => item.status === "error").length;

  return (
    <>
      {dragActive ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-3 z-30 flex flex-col items-center justify-center rounded-[12px] border-2 border-dashed border-brand-accent bg-surface/92 px-6 text-center backdrop-blur-[2px]"
        >
          <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-brand-accent/12 text-brand-accent">
            <Upload className="h-5 w-5" strokeWidth={1.5} />
          </span>
          <p className="mt-3 text-sm font-semibold text-text-primary">
            Lepaskan berkas untuk mengunggah ke <span className="font-mono">{currentPath}</span>
          </p>
          <p className="mt-1 font-mono text-xs text-text-muted tabular-nums">
            Maksimal {effectiveUploadMB} MB per unggahan · Sisa kuota {remainingQuotaMB.toFixed(1)} MB
          </p>
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="border-b border-border-hairline bg-surface-inset/70 px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="status" aria-live="polite" className="text-xs">
              <span className="font-medium text-text-primary tabular-nums">
                {uploading
                  ? `Mengunggah ${items.length} berkas...`
                  : errorCount > 0
                    ? `Unggahan selesai: ${completedCount} berhasil, ${errorCount} gagal`
                    : `${completedCount} berkas berhasil diunggah`}
              </span>
              <span className="ml-2 font-mono text-[11px] text-text-muted tabular-nums">
                Maks {effectiveUploadMB} MB / berkas
              </span>
            </div>
            {uploading ? (
              <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Batalkan</span>
              </Button>
            ) : (
              <Button type="button" variant="ghost" size="sm" onClick={onDismiss}>
                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Tutup</span>
              </Button>
            )}
          </div>

          <ul className="mt-2.5 space-y-2">
            {items.map((item) => (
              <li
                key={item.id}
                className="rounded-[8px] border border-border-hairline bg-surface px-3 py-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    {item.status === "uploading" ? (
                      <Loader2
                        className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none text-brand-accent"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                    ) : item.status === "done" ? (
                      <CheckCircle2
                        aria-hidden="true"
                        className="h-3.5 w-3.5 shrink-0 text-status-active"
                        strokeWidth={1.5}
                      />
                    ) : item.status === "error" || item.status === "cancelled" ? (
                      <AlertTriangle
                        aria-hidden="true"
                        className="h-3.5 w-3.5 shrink-0 text-destructive"
                        strokeWidth={1.5}
                      />
                    ) : (
                      <Upload
                        aria-hidden="true"
                        className="h-3.5 w-3.5 shrink-0 text-text-muted"
                        strokeWidth={1.5}
                      />
                    )}
                    <span className="truncate font-mono text-text-primary">{item.name}</span>
                    <span className="shrink-0 font-mono text-[11px] text-text-muted tabular-nums">
                      {formatBytes(item.size)}
                    </span>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] text-text-secondary tabular-nums">
                    {item.status === "done"
                      ? "100%"
                      : item.status === "error"
                        ? "Gagal"
                        : item.status === "cancelled"
                          ? "Dibatalkan"
                          : `${item.percent}%`}
                  </span>
                </div>
                {item.status === "uploading" || item.status === "done" ? (
                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={item.status === "done" ? 100 : item.percent}
                    aria-label={`Progres unggah ${item.name}`}
                    className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-surface-active"
                  >
                    <div
                      className={cn(
                        "h-full rounded-full transition-[width] duration-150 ease-[var(--ease-out)]",
                        item.status === "done" ? "bg-status-active" : "bg-brand-accent",
                      )}
                      style={{ width: `${item.status === "done" ? 100 : item.percent}%` }}
                    />
                  </div>
                ) : null}
                {item.error ? (
                  <p className="mt-1 text-[11px] text-destructive">{item.error}</p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}
