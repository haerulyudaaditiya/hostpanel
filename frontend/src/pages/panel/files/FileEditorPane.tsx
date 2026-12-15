import { AlertTriangle, Save, X } from "lucide-react";
import { Suspense, lazy, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { SkeletonLogLines } from "@/components/ui/skeleton";
import type { FileEntry } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { EntryIcon, detectLanguageLabel } from "./file-utils";

const CodeEditor = lazy(() => import("@/components/panel/code-editor"));

interface FileEditorPaneProps {
  entry: FileEntry;
  loading: boolean;
  loadError: string | null;
  saveError: string | null;
  saving: boolean;
  dirty: boolean;
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onClose: () => void;
}

export function FileEditorPane({
  entry,
  loading,
  loadError,
  saveError,
  saving,
  dirty,
  value,
  onChange,
  onSave,
  onClose,
}: FileEditorPaneProps) {
  const lineCount = value === "" ? 1 : value.split("\n").length;
  const charCount = value.length;
  const byteCount = useMemo(() => new TextEncoder().encode(value).length, [value]);
  const language = detectLanguageLabel(entry.name);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.isComposing || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") {
        return;
      }
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [cmdk-root]') !== null) {
        return;
      }
      event.preventDefault();
      if (dirty && !saving && !loading && !loadError) {
        onSave();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [dirty, saving, loading, loadError, onSave]);

  return (
    <div className="flex flex-1 flex-col">
      {/* Editor Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline bg-surface px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <EntryIcon entry={entry} />
          <div className="min-w-0">
            <p className="truncate font-mono text-xs font-medium text-text-primary">{entry.path}</p>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px]">
              {dirty ? (
                <>
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-status-pending"
                  />
                  <span className="text-status-pending">Belum disimpan</span>
                </>
              ) : (
                <span className="text-text-muted">Tersimpan</span>
              )}
              <span className="hidden text-text-muted sm:inline">· Ctrl+S / Cmd+S</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={saving}>
            <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Tutup</span>
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={saving}
            disabled={!dirty || loading || loadError !== null}
            onClick={onSave}
          >
            {saving ? null : <Save className="h-3.5 w-3.5" strokeWidth={1.5} />}
            <span>{saving ? "Menyimpan..." : "Simpan"}</span>
          </Button>
        </div>
      </div>

      {/* Editor Body */}
      <div className="flex-1 bg-white dark:bg-surface-inset">
        {loading ? (
          <div aria-busy="true">
            <SkeletonLogLines lines={14} />
          </div>
        ) : loadError ? (
          <div role="alert" className="px-6 py-14 text-center">
            <div className="mx-auto flex max-w-sm flex-col items-center">
              <AlertTriangle className="h-8 w-8 text-destructive" strokeWidth={1.5} />
              <p className="mt-3 text-sm font-semibold text-text-primary">
                Berkas tidak dapat dibuka di editor
              </p>
              <p className="mt-1 text-sm text-text-secondary">{loadError}</p>
              <div className="mt-4">
                <Button type="button" variant="secondary" size="sm" onClick={onClose}>
                  Kembali ke daftar
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <Suspense fallback={<SkeletonLogLines lines={14} />}>
            <CodeEditor
              filename={entry.name}
              value={value}
              onChange={onChange}
              readOnly={saving}
              height="min(58vh, 520px)"
              frameless
            />
          </Suspense>
        )}
      </div>

      {saveError ? (
        <div
          role="alert"
          className="border-t border-destructive/30 bg-destructive/10 px-4 py-2 text-xs font-medium text-destructive"
        >
          {saveError}
        </div>
      ) : null}

      {/* Monospace Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline bg-surface px-4 py-2 font-mono text-[11px] text-text-muted tabular-nums">
        <span>
          {lineCount} baris · {charCount} karakter · {formatBytes(byteCount)} / 1 MiB
        </span>
        <span>UTF-8 · {language}</span>
      </div>
    </div>
  );
}
