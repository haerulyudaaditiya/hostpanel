import { AlertTriangle, Plus } from "lucide-react";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { EmptyState } from "@/components/shared/empty-state";
import { Modal } from "@/components/shared/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QuotaMeter } from "@/components/ui/quota-meter";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SkeletonTableRows } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError, api, type BackupScope, type ClientBackup } from "@/lib/api";
import { formatBytes, formatTimestamp } from "@/lib/format";

const SCOPE_OPTIONS: { value: BackupScope; label: string }[] = [
  { value: "full", label: "Lengkap (File & Database)" },
  { value: "files", label: "File Saja" },
  { value: "databases", label: "Database Saja" },
];

const SCOPE_LABEL: Record<BackupScope, string> = {
  full: "Lengkap",
  files: "File Saja",
  databases: "Database Saja",
};

export function PanelBackupsPage() {
  const [backups, setBackups] = useState<ClientBackup[]>([]);
  const [maxSlots, setMaxSlots] = useState(3);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createScope, setCreateScope] = useState<BackupScope>("full");
  const [createNote, setCreateNote] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [restoreTarget, setRestoreTarget] = useState<ClientBackup | null>(null);
  const [restoreFiles, setRestoreFiles] = useState(true);
  const [restoreDatabases, setRestoreDatabases] = useState(true);
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<ClientBackup | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const scopeLabelId = useId();
  const noteInputId = useId();
  const restoreFilesId = useId();
  const restoreDbsId = useId();

  const loadBackups = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await api.panelListBackups();
      setBackups(res.backups);
      setMaxSlots(res.max_slots);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat daftar cadangan.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBackups(false);
  }, [loadBackups]);

  const atLimit = backups.length >= maxSlots;

  function openCreateModal() {
    setCreateScope("full");
    setCreateNote("");
    setCreateError(null);
    setCreateOpen(true);
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      const created = await api.panelCreateBackup({
        scope: createScope,
        note: createNote.trim(),
      });
      setCreateOpen(false);
      toast.success(`Cadangan ${created.filename} berhasil dibuat`);
      await loadBackups(true);
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Gagal membuat cadangan.");
    } finally {
      setCreating(false);
    }
  }

  function openRestoreModal(backup: ClientBackup) {
    setRestoreTarget(backup);
    setRestoreFiles(backup.scope !== "databases");
    setRestoreDatabases(backup.scope !== "files");
    setRestoreError(null);
  }

  async function handleRestore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!restoreTarget) return;
    if (!restoreFiles && !restoreDatabases) {
      setRestoreError("Pilih minimal satu jenis data untuk dipulihkan.");
      return;
    }
    setRestoring(true);
    setRestoreError(null);
    try {
      const res = await api.panelRestoreBackup(restoreTarget.id, {
        restore_files: restoreFiles,
        restore_databases: restoreDatabases,
      });
      setRestoreTarget(null);
      const parts: string[] = [];
      if (restoreFiles) {
        parts.push(`${res.restored_files} file`);
      }
      if (restoreDatabases) {
        parts.push(`${res.restored_databases.length} database`);
      }
      toast.success(`Pemulihan selesai (${parts.join(", ")})`);
      if (res.skipped_databases.length > 0) {
        toast.info(
          `Database dilewati karena tidak lagi aktif di akun: ${res.skipped_databases.join(", ")}`,
        );
      }
    } catch (err) {
      setRestoreError(err instanceof ApiError ? err.message : "Gagal memulihkan cadangan.");
    } finally {
      setRestoring(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.panelDeleteBackup(deleteTarget.id);
      const removedName = deleteTarget.filename;
      setDeleteTarget(null);
      toast.success(`Cadangan ${removedName} dihapus`);
      await loadBackups(true);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Gagal menghapus cadangan.");
    } finally {
      setDeleting(false);
    }
  }

  function renderDetails(backup: ClientBackup): string {
    const segments: string[] = [];
    if (backup.scope !== "databases") {
      segments.push(`${backup.files_count} file`);
    }
    if (backup.scope !== "files") {
      if (backup.databases.length > 0) {
        segments.push(backup.databases.join(", "));
      } else {
        segments.push("0 database");
      }
    }
    return segments.join(" · ");
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            Cadangan
          </h2>
          <p className="mt-1 text-[14px] text-text-secondary">
            Buat, unduh, dan pulihkan cadangan file serta database akun Anda.
          </p>
        </div>
        <Button type="button" onClick={openCreateModal} disabled={loading || atLimit}>
          <Plus className="h-4 w-4" strokeWidth={1.5} />
          <span>Buat Cadangan</span>
        </Button>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadBackups(true)}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      <section
        aria-label="Ringkasan slot cadangan"
        className="surface-card rounded-lg px-5 py-4"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-[12.5px] font-medium text-text-muted">Slot Cadangan</p>
          <p className="font-mono text-sm font-medium tabular-nums text-text-primary">
            {loading ? "-" : `${backups.length} / ${maxSlots} slot terpakai`}
          </p>
        </div>
        {!loading ? (
          <QuotaMeter
            used={backups.length}
            max={maxSlots}
            label="Slot cadangan terpakai"
            className="mt-2.5"
          />
        ) : null}
        <p className="mt-2 text-xs text-text-secondary">
          {atLimit
            ? "Slot cadangan penuh. Hapus salah satu cadangan lama sebelum membuat yang baru."
            : "Setiap akun dapat menyimpan hingga 3 arsip cadangan sekaligus."}
        </p>
      </section>

      <div className="surface-card overflow-hidden rounded-lg">
        {loading ? (
          <div aria-busy="true">
            <SkeletonTableRows rows={3} cols={5} />
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Tanggal Dibuat</TableHead>
                <TableHead>Cakupan</TableHead>
                <TableHead>Rincian</TableHead>
                <TableHead className="text-right">Ukuran</TableHead>
                <TableHead className="text-right">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {backups.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={5} className="p-0">
                    <EmptyState
                      icon="generic"
                      className="rounded-none border-0 bg-transparent py-12"
                      title="Belum ada cadangan"
                      description="Buat cadangan pertama untuk menyimpan salinan file dan database Anda."
                      action={
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={openCreateModal}
                        >
                          <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>Buat Cadangan</span>
                        </Button>
                      }
                    />
                  </TableCell>
                </TableRow>
              ) : (
                backups.map((backup) => (
                  <TableRow key={backup.id}>
                    <TableCell className="whitespace-nowrap">
                      <p className="font-mono text-xs tabular-nums text-text-primary">
                        {formatTimestamp(backup.created_at)}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-text-muted max-w-[220px]">
                        {backup.filename}
                      </p>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs font-medium text-text-primary">
                      {SCOPE_LABEL[backup.scope] ?? backup.scope}
                    </TableCell>
                    <TableCell className="min-w-[200px]">
                      <p className="text-xs text-text-primary">{renderDetails(backup)}</p>
                      {backup.note ? (
                        <p className="mt-0.5 text-xs text-text-muted">{backup.note}</p>
                      ) : null}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right font-mono text-xs tabular-nums text-text-secondary">
                      {formatBytes(backup.size_bytes)}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <a
                          href={api.panelBackupDownloadUrl(backup.id)}
                          className="inline-flex h-11 sm:h-8 items-center rounded-md border border-border-hairline bg-surface px-2.5 text-xs font-medium text-text-primary [@media(hover:hover)]:hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          Unduh
                        </a>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => openRestoreModal(backup)}
                        >
                          Pulihkan
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="text-destructive [@media(hover:hover)]:hover:bg-destructive/10 [@media(hover:hover)]:hover:text-destructive"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(backup);
                          }}
                        >
                          Hapus
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        )}
      </div>

      <Modal
        open={createOpen}
        onClose={() => {
          if (!creating) {
            setCreateOpen(false);
            setCreateError(null);
          }
        }}
        title="Buat Cadangan"
        description="Pilih data yang akan dicadangkan ke arsip .zip."
        dismissible={!creating}
      >
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
          <div>
            <span id={scopeLabelId} className="block text-xs font-medium text-text-secondary">
              Cakupan Cadangan
            </span>
            <SegmentedControl
              ariaLabelledBy={scopeLabelId}
              size="sm"
              className="mt-2 flex-wrap"
              value={createScope}
              onChange={(val) => setCreateScope(val)}
              options={SCOPE_OPTIONS.map((opt) => ({ ...opt, disabled: creating }))}
            />
          </div>

          <div>
            <Label htmlFor={noteInputId}>Catatan (Opsional)</Label>
            <Input
              id={noteInputId}
              value={createNote}
              onChange={(e) => setCreateNote(e.target.value)}
              maxLength={120}
              placeholder="Contoh: Sebelum update aplikasi"
              disabled={creating}
              className="mt-1.5"
            />
            <p className="mt-1 text-right font-mono text-[11px] tabular-nums text-text-muted">
              {createNote.length}/120
            </p>
          </div>

          {createError ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {createError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCreateOpen(false)}
              disabled={creating}
            >
              Batal
            </Button>
            <Button type="submit" loading={creating}>
              {creating ? "Membuat..." : "Buat Cadangan"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={restoreTarget !== null}
        onClose={() => {
          if (!restoring) {
            setRestoreTarget(null);
            setRestoreError(null);
          }
        }}
        title="Pulihkan Cadangan"
        description={
          restoreTarget
            ? `Pulihkan data dari arsip ${restoreTarget.filename}.`
            : undefined
        }
        dismissible={!restoring}
      >
        <form onSubmit={(e) => void handleRestore(e)} className="space-y-4">
          <div
            role="note"
            className="flex items-start gap-2.5 rounded-md border border-status-pending/30 bg-status-pending/10 px-3.5 py-3 text-xs text-text-primary"
          >
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-status-pending"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <p className="leading-relaxed">
              File dan tabel database yang cocok dengan isi cadangan akan ditimpa. Pastikan Anda
              telah menyimpan salinan data terbaru bila diperlukan.
            </p>
          </div>

          <div className="space-y-2.5">
            <label
              htmlFor={restoreFilesId}
              className="flex cursor-pointer items-start gap-3 rounded-md border border-border-hairline bg-surface-inset p-3"
            >
              <input
                id={restoreFilesId}
                type="checkbox"
                checked={restoreFiles}
                disabled={restoring || restoreTarget?.scope === "databases"}
                onChange={(e) => setRestoreFiles(e.target.checked)}
                className="mt-0.5 h-4 w-4 cursor-pointer accent-primary"
              />
              <span>
                <span className="block text-sm font-medium text-text-primary">Pulihkan File</span>
                <span className="mt-0.5 block text-xs text-text-secondary">
                  {restoreTarget?.scope === "databases"
                    ? "Arsip ini tidak berisi file."
                    : `${restoreTarget?.files_count ?? 0} file akan dipulihkan ke folder akun.`}
                </span>
              </span>
            </label>

            <label
              htmlFor={restoreDbsId}
              className="flex cursor-pointer items-start gap-3 rounded-md border border-border-hairline bg-surface-inset p-3"
            >
              <input
                id={restoreDbsId}
                type="checkbox"
                checked={restoreDatabases}
                disabled={restoring || restoreTarget?.scope === "files"}
                onChange={(e) => setRestoreDatabases(e.target.checked)}
                className="mt-0.5 h-4 w-4 cursor-pointer accent-primary"
              />
              <span>
                <span className="block text-sm font-medium text-text-primary">
                  Pulihkan Database
                </span>
                <span className="mt-0.5 block text-xs text-text-secondary">
                  {restoreTarget?.scope === "files"
                    ? "Arsip ini tidak berisi database."
                    : restoreTarget && restoreTarget.databases.length > 0
                      ? restoreTarget.databases.join(", ")
                      : "Tidak ada database di arsip ini."}
                </span>
              </span>
            </label>
          </div>

          {restoreError ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {restoreError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setRestoreTarget(null)}
              disabled={restoring}
            >
              Batal
            </Button>
            <Button
              type="submit"
              loading={restoring}
              disabled={restoring || (!restoreFiles && !restoreDatabases)}
            >
              {restoring ? "Memulihkan..." : "Pulihkan Sekarang"}
            </Button>
          </div>
        </form>
      </Modal>

      <DestructiveConfirmModal
        open={deleteTarget !== null}
        onClose={() => {
          if (!deleting) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        title="Hapus Cadangan"
        description={
          deleteTarget
            ? `Arsip cadangan ${deleteTarget.filename} akan dihapus permanen.`
            : ""
        }
        targetLabel="nama file cadangan"
        targetValue={deleteTarget?.filename ?? ""}
        confirmLabel="Hapus Cadangan"
        submitting={deleting}
        error={deleteError}
        onConfirm={handleDelete}
      />
    </div>
  );
}
