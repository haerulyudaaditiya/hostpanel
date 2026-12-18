import { KeyRound, Terminal, Upload } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { Modal } from "@/components/shared/modal";
import {
  OneTimePasswordModal,
  type OneTimeExtraField,
} from "@/components/shared/one-time-password-modal";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QuotaMeter, quotaPercent } from "@/components/ui/quota-meter";
import {
  ApiError,
  api,
  type FileEntry,
  type PanelOverview,
  type SFTPResetResult,
} from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BulkActionBar } from "./files/BulkActionBar";
import { FileEditorPane } from "./files/FileEditorPane";
import { FileTable } from "./files/FileTable";
import { FileToolbar } from "./files/FileToolbar";
import { FileTreeRail } from "./files/FileTreeRail";
import { FileUploadPanel, type UploadItem } from "./files/FileUploadPanel";
import {
  MAX_EDITABLE_BYTES,
  MAX_UPLOAD_CAP_MB,
  joinDirPath,
  normalizeDirPath,
  parentDirOf,
} from "./files/file-utils";

export function PanelFilesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [currentPath, setCurrentPath] = useState<string>(() =>
    normalizeDirPath(searchParams.get("path")),
  );
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [treeRefreshToken, setTreeRefreshToken] = useState(0);
  const [mobileTreeOpen, setMobileTreeOpen] = useState(false);

  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const dragCounterRef = useRef(0);
  const [uploading, setUploading] = useState(false);
  const [uploadItems, setUploadItems] = useState<UploadItem[]>([]);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [mkdirSaving, setMkdirSaving] = useState(false);
  const [mkdirError, setMkdirError] = useState<string | null>(null);

  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const [newFileSaving, setNewFileSaving] = useState(false);
  const [newFileError, setNewFileError] = useState<string | null>(null);

  const [renameTarget, setRenameTarget] = useState<FileEntry | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [moveOpen, setMoveOpen] = useState(false);
  const [movePaths, setMovePaths] = useState<string[]>([]);
  const [moveDestDir, setMoveDestDir] = useState("/");
  const [moveSaving, setMoveSaving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);

  const [extractTarget, setExtractTarget] = useState<FileEntry | null>(null);
  const [extractDestDir, setExtractDestDir] = useState("/");
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  const [editorTarget, setEditorTarget] = useState<FileEntry | null>(null);
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorLoadError, setEditorLoadError] = useState<string | null>(null);
  const [editorOriginal, setEditorOriginal] = useState("");
  const [editorDraft, setEditorDraft] = useState("");
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorSaveError, setEditorSaveError] = useState<string | null>(null);

  const [unsavedModalOpen, setUnsavedModalOpen] = useState(false);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const loadSeqRef = useRef(0);
  const editorSeqRef = useRef(0);
  const savingRef = useRef(false);

  const [singleDeleteTarget, setSingleDeleteTarget] = useState<FileEntry | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [resettingSftp, setResettingSftp] = useState(false);
  const [sftpModal, setSftpModal] = useState<SFTPResetResult | null>(null);

  const mkdirInputId = useId();
  const newFileInputId = useId();
  const renameInputId = useId();
  const moveDestInputId = useId();
  const extractDestInputId = useId();

  const editorDirty =
    editorTarget !== null && !editorLoading && !editorLoadError && editorDraft !== editorOriginal;

  const loadDirectory = useCallback(async (targetPath: string, silent = false) => {
    const seq = ++loadSeqRef.current;
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    const [ovResult, listResult] = await Promise.allSettled([
      api.panelOverview(),
      api.panelListFiles(targetPath),
    ]);
    if (seq !== loadSeqRef.current) {
      return;
    }
    if (ovResult.status === "fulfilled") {
      setOverview(ovResult.value);
    }
    if (listResult.status === "fulfilled") {
      setCurrentPath(listResult.value.path);
      setEntries(listResult.value.entries);
      setSelectedPaths([]);
    } else {
      const err = listResult.reason;
      setEntries([]);
      setSelectedPaths([]);
      setError(err instanceof ApiError ? err.message : "Gagal memuat direktori.");
    }
    setLoading(false);
    setRefreshing(false);
  }, []);

  // Sync external URL ?path= changes (e.g., from Domains "Buka di Files").
  useEffect(() => {
    const paramPath = normalizeDirPath(searchParams.get("path"));
    if (paramPath !== currentPath) {
      setCurrentPath(paramPath);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  useEffect(() => {
    void loadDirectory(currentPath, false);
  }, [currentPath, loadDirectory]);

  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
    };
  }, []);

  const effectiveUploadMB = overview
    ? Math.min(overview.plan.max_upload_mb, MAX_UPLOAD_CAP_MB)
    : MAX_UPLOAD_CAP_MB;
  const remainingQuotaMB = overview
    ? Math.max(0, overview.plan.disk_quota_mb - overview.disk_used_mb)
    : 0;
  const diskPct = overview
    ? quotaPercent(overview.disk_used_mb, overview.plan.disk_quota_mb)
    : 0;

  const siblingFolders = useMemo(
    () => entries.filter((entry) => entry.type === "dir"),
    [entries],
  );

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) => entry.name.toLowerCase().includes(q));
  }, [entries, query]);

  const selectedEntries = useMemo(
    () => entries.filter((entry) => selectedPaths.includes(entry.path)),
    [entries, selectedPaths],
  );

  function syncPathParam(nextPath: string) {
    const normalized = normalizeDirPath(nextPath);
    if (normalized === "/") {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ path: normalized }, { replace: true });
    }
  }

  function guardUnsaved(action: () => void) {
    if (editorDirty) {
      pendingActionRef.current = action;
      setUnsavedModalOpen(true);
      return;
    }
    action();
  }

  function confirmDiscardChanges() {
    setUnsavedModalOpen(false);
    setEditorTarget(null);
    setEditorDraft("");
    setEditorOriginal("");
    setEditorSaveError(null);
    const pending = pendingActionRef.current;
    pendingActionRef.current = null;
    pending?.();
  }

  function navigateTo(nextPath: string) {
    const normalized = normalizeDirPath(nextPath);
    guardUnsaved(() => {
      setEditorTarget(null);
      setQuery("");
      setMobileTreeOpen(false);
      if (normalized === currentPath) {
        void loadDirectory(normalized, true);
        return;
      }
      setCurrentPath(normalized);
      syncPathParam(normalized);
    });
  }

  function toggleRow(path: string) {
    setSelectedPaths((prev) =>
      prev.includes(path) ? prev.filter((item) => item !== path) : [...prev, path],
    );
  }

  function toggleAll() {
    const visiblePaths = filteredEntries.map((entry) => entry.path);
    const allVisibleSelected =
      visiblePaths.length > 0 && visiblePaths.every((path) => selectedPaths.includes(path));
    if (allVisibleSelected) {
      setSelectedPaths((prev) => prev.filter((path) => !visiblePaths.includes(path)));
      return;
    }
    setSelectedPaths((prev) => [...new Set([...prev, ...visiblePaths])]);
  }

  async function handleUploadFileList(files: File[]) {
    if (files.length === 0 || uploading) {
      return;
    }

    const initialItems: UploadItem[] = files.map((file, idx) => ({
      id: `${Date.now()}-${idx}-${file.name}`,
      name: file.name,
      size: file.size,
      percent: 0,
      status: "queued",
    }));

    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploading(true);
    setUploadItems(initialItems);

    let uploadedCount = 0;
    let cancelled = false;

    for (let i = 0; i < files.length; i += 1) {
      if (controller.signal.aborted) {
        cancelled = true;
        break;
      }
      const file = files[i];
      const itemId = initialItems[i].id;

      if (file.size > effectiveUploadMB * 1024 * 1024) {
        setUploadItems((prev) =>
          prev.map((item) =>
            item.id === itemId
              ? {
                  ...item,
                  status: "error",
                  error: `Ukuran berkas melebihi batas unggah ${effectiveUploadMB} MB.`,
                }
              : item,
          ),
        );
        continue;
      }

      setUploadItems((prev) =>
        prev.map((item) => (item.id === itemId ? { ...item, status: "uploading", percent: 0 } : item)),
      );

      try {
        await api.panelUploadFilesWithProgress(
          currentPath,
          [file],
          ({ percent }) => {
            setUploadItems((prev) =>
              prev.map((item) => (item.id === itemId ? { ...item, percent } : item)),
            );
          },
          controller.signal,
        );
        uploadedCount += 1;
        setUploadItems((prev) =>
          prev.map((item) => (item.id === itemId ? { ...item, status: "done", percent: 100 } : item)),
        );
      } catch (err) {
        if (err instanceof ApiError && err.code === "UPLOAD_ABORTED") {
          cancelled = true;
          setUploadItems((prev) =>
            prev.map((item) =>
              item.status === "queued" || item.status === "uploading"
                ? { ...item, status: "cancelled" }
                : item,
            ),
          );
          break;
        }
        const message = err instanceof ApiError ? err.message : "Gagal mengunggah berkas.";
        setUploadItems((prev) =>
          prev.map((item) => (item.id === itemId ? { ...item, status: "error", error: message } : item)),
        );
      }
    }

    uploadAbortRef.current = null;
    setUploading(false);

    if (cancelled) {
      toast.info("Unggahan dibatalkan");
    } else if (uploadedCount > 0) {
      toast.success(`${uploadedCount} berkas diunggah ke ${currentPath}`);
    }

    if (uploadedCount > 0) {
      setTreeRefreshToken((prev) => prev + 1);
      await loadDirectory(currentPath, true);
    }
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (uploading || editorTarget !== null) {
      return;
    }
    dragCounterRef.current += 1;
    setDragActive(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setDragActive(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragCounterRef.current = 0;
    setDragActive(false);
    if (uploading || editorTarget !== null) {
      return;
    }
    const dropped = Array.from(event.dataTransfer.files);
    void handleUploadFileList(dropped);
  }

  async function handleMkdirSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setMkdirError("Nama folder wajib diisi.");
      return;
    }
    if (trimmed.includes("/") || trimmed.includes("\\")) {
      setMkdirError("Masukkan nama folder tanpa tanda garis miring.");
      return;
    }
    setMkdirSaving(true);
    setMkdirError(null);
    try {
      const created = await api.panelCreateDir(currentPath, trimmed);
      setMkdirOpen(false);
      toast.success(`Folder ${created.name} dibuat`);
      setTreeRefreshToken((prev) => prev + 1);
      await loadDirectory(currentPath, true);
    } catch (err) {
      setMkdirError(err instanceof ApiError ? err.message : "Gagal membuat folder.");
    } finally {
      setMkdirSaving(false);
    }
  }

  async function handleNewFileSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newFileName.trim();
    if (!trimmed) {
      setNewFileError("Nama berkas wajib diisi.");
      return;
    }
    if (trimmed.includes("/") || trimmed.includes("\\")) {
      setNewFileError("Masukkan nama berkas tanpa tanda garis miring.");
      return;
    }
    if (entries.some((entry) => entry.name === trimmed)) {
      setNewFileError(`Berkas atau folder "${trimmed}" sudah ada di direktori ini.`);
      return;
    }

    const fullPath = joinDirPath(currentPath, trimmed);
    setNewFileSaving(true);
    setNewFileError(null);
    try {
      await api.panelSaveFileContent(fullPath, "");
      setNewFileOpen(false);
      toast.success(`Berkas ${trimmed} dibuat`);
      await loadDirectory(currentPath, true);
      const createdEntry: FileEntry = {
        name: trimmed,
        path: fullPath,
        type: "file",
        size: 0,
        mod_time: new Date().toISOString(),
      };
      void openTextEditor(createdEntry);
    } catch (err) {
      setNewFileError(err instanceof ApiError ? err.message : "Gagal membuat berkas.");
    } finally {
      setNewFileSaving(false);
    }
  }

  function openRenameModal(entry: FileEntry) {
    setRenameTarget(entry);
    setRenameName(entry.name);
    setRenameError(null);
  }

  async function handleRenameSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!renameTarget) return;
    const trimmed = renameName.trim();
    if (!trimmed) {
      setRenameError("Nama baru wajib diisi.");
      return;
    }
    if (trimmed.includes("/") || trimmed.includes("\\")) {
      setRenameError("Masukkan nama tanpa tanda garis miring.");
      return;
    }

    const toPath = joinDirPath(parentDirOf(renameTarget.path), trimmed);
    setRenameSaving(true);
    setRenameError(null);
    try {
      await api.panelRenameFile(renameTarget.path, toPath);
      setRenameTarget(null);
      toast.success(`Nama diubah menjadi ${trimmed}`);
      setTreeRefreshToken((prev) => prev + 1);
      await loadDirectory(currentPath, true);
    } catch (err) {
      setRenameError(err instanceof ApiError ? err.message : "Gagal mengubah nama.");
    } finally {
      setRenameSaving(false);
    }
  }

  function openMoveDrawer(paths: string[]) {
    setMovePaths(paths);
    setMoveDestDir(currentPath);
    setMoveError(null);
    setMoveOpen(true);
  }

  async function handleMoveSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const dest = normalizeDirPath(moveDestDir);
    setMoveSaving(true);
    setMoveError(null);
    try {
      const res = await api.panelBulkMoveFiles(movePaths, dest);
      setMoveOpen(false);
      toast.success(`${res.moved} item dipindahkan ke ${dest}`);
      setTreeRefreshToken((prev) => prev + 1);
      await loadDirectory(currentPath, true);
    } catch (err) {
      setMoveError(err instanceof ApiError ? err.message : "Gagal memindahkan item.");
    } finally {
      setMoveSaving(false);
    }
  }

  function openExtractDrawer(entry: FileEntry) {
    setExtractTarget(entry);
    setExtractDestDir(currentPath);
    setExtractError(null);
  }

  async function handleExtractSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!extractTarget) return;
    const dest = normalizeDirPath(extractDestDir);
    setExtracting(true);
    setExtractError(null);
    try {
      const res = await api.panelExtractArchive(extractTarget.path, dest);
      setExtractTarget(null);
      toast.success(
        `${res.files_extracted} berkas diekstrak (${formatBytes(res.bytes_extracted)})`,
      );
      setTreeRefreshToken((prev) => prev + 1);
      await loadDirectory(currentPath, true);
    } catch (err) {
      setExtractError(err instanceof ApiError ? err.message : "Gagal mengekstrak arsip ZIP.");
    } finally {
      setExtracting(false);
    }
  }

  async function openTextEditor(entry: FileEntry) {
    guardUnsaved(() => {
      const seq = ++editorSeqRef.current;
      setEditorTarget(entry);
      setEditorSaveError(null);
      setEditorOriginal("");
      setEditorDraft("");

      if (entry.size > MAX_EDITABLE_BYTES) {
        setEditorLoading(false);
        setEditorLoadError(
          "Berkas melebihi batas editor 1 MiB. Gunakan aksi Download untuk mengunduh berkas.",
        );
        return;
      }

      setEditorLoading(true);
      setEditorLoadError(null);

      api
        .panelGetFileContent(entry.path)
        .then((content) => {
          if (seq !== editorSeqRef.current) return;
          setEditorOriginal(content.content);
          setEditorDraft(content.content);
        })
        .catch((err) => {
          if (seq !== editorSeqRef.current) return;
          setEditorLoadError(
            err instanceof ApiError ? err.message : "Tidak dapat membaca isi berkas.",
          );
        })
        .finally(() => {
          if (seq !== editorSeqRef.current) return;
          setEditorLoading(false);
        });
    });
  }

  async function saveEditorContent() {
    if (!editorTarget || editorSaving || savingRef.current || !editorDirty) {
      return;
    }
    const byteLength = new TextEncoder().encode(editorDraft).length;
    if (byteLength > MAX_EDITABLE_BYTES) {
      setEditorSaveError("Isi berkas melebihi batas editor 1 MiB UTF-8.");
      return;
    }

    savingRef.current = true;
    setEditorSaving(true);
    setEditorSaveError(null);
    try {
      await api.panelSaveFileContent(editorTarget.path, editorDraft);
      setEditorOriginal(editorDraft);
      toast.success(`${editorTarget.name} disimpan`);
      await loadDirectory(currentPath, true);
    } catch (err) {
      setEditorSaveError(err instanceof ApiError ? err.message : "Gagal menyimpan berkas.");
    } finally {
      savingRef.current = false;
      setEditorSaving(false);
    }
  }

  function closeEditor() {
    guardUnsaved(() => {
      setEditorTarget(null);
      setEditorLoadError(null);
      setEditorSaveError(null);
    });
  }

  async function handleConfirmSingleDelete() {
    if (!singleDeleteTarget) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const removedName = singleDeleteTarget.name;
      await api.panelDeleteFile(singleDeleteTarget.path);
      setSingleDeleteTarget(null);
      toast.success(`${removedName} dihapus`);
      setTreeRefreshToken((prev) => prev + 1);
      await loadDirectory(currentPath, true);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Gagal menghapus item.");
    } finally {
      setDeleting(false);
    }
  }

  async function handleConfirmBulkDelete() {
    if (selectedPaths.length === 0) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await api.panelBulkDeleteFiles(selectedPaths);
      setBulkDeleteOpen(false);
      toast.success(`${res.deleted} item dihapus`);
      setTreeRefreshToken((prev) => prev + 1);
      await loadDirectory(currentPath, true);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Gagal menghapus item terpilih.");
    } finally {
      setDeleting(false);
    }
  }

  async function handleResetSFTP() {
    setResettingSftp(true);
    setError(null);
    try {
      const result = await api.panelResetSFTPPassword();
      setSftpModal(result);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Gagal mengatur ulang password SFTP.";
      toast.error(message);
    } finally {
      setResettingSftp(false);
    }
  }

  const sftpExtraFields: OneTimeExtraField[] = sftpModal
    ? [
        { label: "SFTP Host", value: sftpModal.host, copyable: true },
        { label: "Port", value: String(sftpModal.port), copyable: true },
        { label: "Username", value: sftpModal.username, copyable: true },
      ]
    : [];

  return (
    <div className={cn("space-y-5", selectedPaths.length > 0 && !editorTarget && "pb-32 sm:pb-24")}>
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            File Manager
          </h2>
          <p className="mt-1 text-[14px] text-text-secondary">
            Kelola file website, unggah arsip ZIP, dan sunting kode langsung di browser.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {overview ? (
            <span className="font-mono text-xs text-text-muted tabular-nums">
              {overview.disk_used_mb.toFixed(1)} / {overview.plan.disk_quota_mb} MB · maks{" "}
              {effectiveUploadMB} MB
            </span>
          ) : null}
          <Button
            type="button"
            variant={editorTarget ? "secondary" : "primary"}
            onClick={() => fileInputRef.current?.click()}
            loading={uploading}
          >
            {uploading ? null : <Upload className="h-4 w-4" strokeWidth={1.5} />}
            <span>{uploading ? "Mengunggah..." : "Unggah File"}</span>
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(event) => {
              const picked = event.target.files ? Array.from(event.target.files) : [];
              event.target.value = "";
              void handleUploadFileList(picked);
            }}
          />
        </div>
      </div>

      {/* Thin Disk Quota Strip */}
      {overview ? (
        <div className="surface-card flex flex-col gap-2 rounded-[14px] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="shrink-0 text-[13px] font-medium text-text-secondary">Kuota disk</span>
            <QuotaMeter
              used={overview.disk_used_mb}
              max={overview.plan.disk_quota_mb}
              label="Kuota disk"
              className="max-w-xs"
            />
          </div>
          <p className="shrink-0 font-mono text-xs text-text-muted tabular-nums">
            {diskPct >= 100
              ? "Kuota disk penuh"
              : diskPct >= 90
                ? `Hampir penuh, sisa ${remainingQuotaMB.toFixed(1)} MB`
                : `Sisa ${remainingQuotaMB.toFixed(1)} MB tersedia`}
          </p>
        </div>
      ) : null}

      {/* 2-Pane Workspace */}
      <div
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="surface-card relative flex min-h-[520px] overflow-hidden rounded-[14px]"
      >
        {/* Left Desktop Directory Tree Rail */}
        <aside className="hidden w-[248px] shrink-0 flex-col border-r border-border-hairline bg-surface-inset/60 lg:flex">
          <FileTreeRail
            currentPath={currentPath}
            refreshToken={treeRefreshToken}
            onNavigate={navigateTo}
          />
        </aside>

        {/* Right Content Pane */}
        <div className="flex min-w-0 flex-1 flex-col">
          <FileToolbar
            currentPath={currentPath}
            query={query}
            loading={loading}
            refreshing={refreshing}
            mobileTreeOpen={mobileTreeOpen}
            onQueryChange={setQuery}
            onNavigate={navigateTo}
            onOpenMobileTree={() => setMobileTreeOpen(true)}
            onNewFolder={() => {
              setNewFolderName("");
              setMkdirError(null);
              setMkdirOpen(true);
            }}
            onNewFile={() => {
              setNewFileName("");
              setNewFileError(null);
              setNewFileOpen(true);
            }}
            onRefresh={() => {
              setTreeRefreshToken((prev) => prev + 1);
              void loadDirectory(currentPath, true);
            }}
          />

          <FileUploadPanel
            currentPath={currentPath}
            effectiveUploadMB={effectiveUploadMB}
            remainingQuotaMB={remainingQuotaMB}
            dragActive={dragActive}
            uploading={uploading}
            items={uploadItems}
            onCancel={() => uploadAbortRef.current?.abort()}
            onDismiss={() => setUploadItems([])}
          />

          {editorTarget ? (
            <FileEditorPane
              entry={editorTarget}
              loading={editorLoading}
              loadError={editorLoadError}
              saveError={editorSaveError}
              saving={editorSaving}
              dirty={editorDirty}
              value={editorDraft}
              onChange={setEditorDraft}
              onSave={() => void saveEditorContent()}
              onClose={closeEditor}
            />
          ) : (
            <FileTable
              currentPath={currentPath}
              entries={entries}
              filteredEntries={filteredEntries}
              selectedPaths={selectedPaths}
              loading={loading}
              error={error}
              onRetry={() => void loadDirectory(currentPath, false)}
              onBackToRoot={() => navigateTo("/")}
              onResetFilter={() => setQuery("")}
              onUploadClick={() => fileInputRef.current?.click()}
              onNewFolderClick={() => {
                setNewFolderName("");
                setMkdirError(null);
                setMkdirOpen(true);
              }}
              onToggleRow={toggleRow}
              onToggleAll={toggleAll}
              onOpenFolder={navigateTo}
              onEditFile={(entry) => void openTextEditor(entry)}
              onExtractZip={openExtractDrawer}
              onRename={openRenameModal}
              onMove={(entry) => openMoveDrawer([entry.path])}
              onDelete={(entry) => {
                setDeleteError(null);
                setSingleDeleteTarget(entry);
              }}
            />
          )}
        </div>
      </div>

      {/* Conditional SFTP Card (strictly hidden when sftp_enabled=false) */}
      {overview?.sftp_enabled ? (
        <section
          aria-label="Akses SFTP FileZilla"
          className="surface-card rounded-[14px] p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Terminal className="h-4 w-4 text-text-muted" strokeWidth={1.5} />
              <div>
                <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary">
                  Akses SFTP (FileZilla)
                </h3>
                <p className="text-[13px] text-text-secondary">
                  Gunakan protokol SFTP untuk mengelola direktori akun Anda dari klien desktop.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={resettingSftp}
              onClick={() => void handleResetSFTP()}
              className="h-11 sm:h-8"
            >
              {resettingSftp ? null : <KeyRound className="h-3.5 w-3.5" strokeWidth={1.5} />}
              <span>{resettingSftp ? "Mengatur ulang..." : "Reset Password SFTP"}</span>
            </Button>
          </div>
          <dl className="mt-3.5 grid gap-3 border-t border-border-hairline pt-3.5 text-xs sm:grid-cols-3">
            <div>
              <dt className="text-text-muted">Host</dt>
              <dd className="mt-1 flex items-center gap-1 font-mono text-text-primary">
                <span className="truncate select-all">{overview.sftp_host}</span>
                {overview.sftp_host ? (
                  <CopyButton
                    value={overview.sftp_host}
                    variant="ghost"
                    size="icon"
                    showLabel={false}
                    label="Salin host SFTP"
                    copiedMessage="Host SFTP disalin"
                    className="h-11 w-11 sm:h-6 sm:w-6"
                  />
                ) : null}
              </dd>
            </div>
            <div>
              <dt className="text-text-muted">Port</dt>
              <dd className="mt-1 flex items-center gap-1 font-mono text-text-primary tabular-nums">
                <span>{overview.sftp_port}</span>
                {overview.sftp_port ? (
                  <CopyButton
                    value={String(overview.sftp_port)}
                    variant="ghost"
                    size="icon"
                    showLabel={false}
                    label="Salin port SFTP"
                    copiedMessage="Port SFTP disalin"
                    className="h-11 w-11 sm:h-6 sm:w-6"
                  />
                ) : null}
              </dd>
            </div>
            <div>
              <dt className="text-text-muted">Username</dt>
              <dd className="mt-1 flex items-center gap-1 font-mono text-text-primary">
                <span className="truncate select-all">{overview.sftp_username}</span>
                {overview.sftp_username ? (
                  <CopyButton
                    value={overview.sftp_username}
                    variant="ghost"
                    size="icon"
                    showLabel={false}
                    label="Salin username SFTP"
                    copiedMessage="Username SFTP disalin"
                    className="h-11 w-11 sm:h-6 sm:w-6"
                  />
                ) : null}
              </dd>
            </div>
          </dl>
        </section>
      ) : null}

      {/* Floating Bulk Action Bar */}
      <BulkActionBar
        selectedEntries={editorTarget ? [] : selectedEntries}
        onMove={() => openMoveDrawer(selectedPaths)}
        onDelete={() => {
          setDeleteError(null);
          setBulkDeleteOpen(true);
        }}
        onClear={() => setSelectedPaths([])}
      />

      {/* Mobile Directory Tree Drawer */}
      <Drawer open={mobileTreeOpen} onOpenChange={setMobileTreeOpen}>
        <DrawerContent className="max-w-[320px]">
          <DrawerHeader title="Direktori" description="Pilih folder untuk membuka isinya." />
          <div className="flex-1 overflow-y-auto bg-surface-inset/40">
            <FileTreeRail
              currentPath={currentPath}
              refreshToken={treeRefreshToken}
              onNavigate={navigateTo}
            />
          </div>
        </DrawerContent>
      </Drawer>

      {/* Folder Baru Modal */}
      <Modal
        open={mkdirOpen}
        onClose={() => setMkdirOpen(false)}
        title="Folder Baru"
        description={`Buat folder baru di dalam ${currentPath}`}
        dismissible={!mkdirSaving}
      >
        <form onSubmit={(e) => void handleMkdirSubmit(e)} className="space-y-4">
          <div>
            <Label htmlFor={mkdirInputId}>Nama Folder</Label>
            <Input
              id={mkdirInputId}
              value={newFolderName}
              onChange={(event) => setNewFolderName(event.target.value)}
              placeholder="assets"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={mkdirSaving}
              className="mt-1.5 font-mono"
              autoFocus
            />
          </div>
          {mkdirError ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {mkdirError}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setMkdirOpen(false)}
              disabled={mkdirSaving}
            >
              Batal
            </Button>
            <Button type="submit" loading={mkdirSaving}>
              {mkdirSaving ? "Membuat..." : "Buat Folder"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* File Baru Modal */}
      <Modal
        open={newFileOpen}
        onClose={() => setNewFileOpen(false)}
        title="File Baru"
        description={`Buat berkas teks baru di dalam ${currentPath}`}
        dismissible={!newFileSaving}
      >
        <form onSubmit={(e) => void handleNewFileSubmit(e)} className="space-y-4">
          <div>
            <Label htmlFor={newFileInputId}>Nama Berkas</Label>
            <Input
              id={newFileInputId}
              value={newFileName}
              onChange={(event) => setNewFileName(event.target.value)}
              placeholder="index.php"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={newFileSaving}
              className="mt-1.5 font-mono"
              autoFocus
            />
          </div>
          {newFileError ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {newFileError}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setNewFileOpen(false)}
              disabled={newFileSaving}
            >
              Batal
            </Button>
            <Button type="submit" loading={newFileSaving}>
              {newFileSaving ? "Membuat..." : "Buat & Edit"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Rename Modal */}
      <Modal
        open={renameTarget !== null}
        onClose={() => setRenameTarget(null)}
        title="Rename Item"
        description={renameTarget ? `Path saat ini: ${renameTarget.path}` : undefined}
        dismissible={!renameSaving}
      >
        <form onSubmit={(e) => void handleRenameSubmit(e)} className="space-y-4">
          <div>
            <Label htmlFor={renameInputId}>Nama Baru</Label>
            <Input
              id={renameInputId}
              value={renameName}
              onChange={(event) => setRenameName(event.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={renameSaving}
              className="mt-1.5 font-mono"
              autoFocus
            />
          </div>
          {renameError ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {renameError}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setRenameTarget(null)}
              disabled={renameSaving}
            >
              Batal
            </Button>
            <Button type="submit" loading={renameSaving}>
              {renameSaving ? "Menyimpan..." : "Rename"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Pindah Drawer (460px) */}
      <Drawer
        open={moveOpen}
        onOpenChange={(open) => {
          if (!moveSaving) setMoveOpen(open);
        }}
      >
        <DrawerContent>
          <DrawerHeader
            title="Pindahkan Item"
            description={`Pindahkan ${movePaths.length} item terpilih ke direktori lain di dalam akun Anda.`}
          />
          <form onSubmit={(e) => void handleMoveSubmit(e)} className="flex min-h-0 flex-1 flex-col">
            <DrawerBody className="space-y-4">
              <div>
                <Label htmlFor={moveDestInputId}>Direktori Tujuan</Label>
                <Input
                  id={moveDestInputId}
                  value={moveDestDir}
                  onChange={(event) => setMoveDestDir(event.target.value)}
                  placeholder="/public_html"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={moveSaving}
                  className="mt-1.5 font-mono"
                  autoFocus
                />
                <div className="mt-2.5 flex flex-wrap gap-2 sm:gap-1.5">
                  <button
                    type="button"
                    onClick={() => setMoveDestDir("/")}
                    className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-[8px] border border-border-hairline bg-surface-inset px-3 py-1 font-mono text-xs text-text-secondary transition-colors duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:border-border-strong [@media(hover:hover)]:hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas active:scale-[0.98] cursor-pointer sm:min-h-7 sm:min-w-0 sm:rounded-[6px] sm:px-2 sm:text-[11px]"
                  >
                    /
                  </button>
                  {siblingFolders
                    .filter((dir) => !movePaths.includes(dir.path))
                    .map((dir) => (
                      <button
                        key={dir.path}
                        type="button"
                        onClick={() => setMoveDestDir(dir.path)}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-[8px] border border-border-hairline bg-surface-inset px-3 py-1 font-mono text-xs text-text-secondary transition-colors duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:border-border-strong [@media(hover:hover)]:hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas active:scale-[0.98] cursor-pointer sm:min-h-7 sm:min-w-0 sm:rounded-[6px] sm:px-2 sm:text-[11px]"
                      >
                        {dir.path}
                      </button>
                    ))}
                </div>
              </div>
              {moveError ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {moveError}
                </p>
              ) : null}
            </DrawerBody>
            <DrawerFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setMoveOpen(false)}
                disabled={moveSaving}
              >
                Batal
              </Button>
              <Button type="submit" loading={moveSaving}>
                {moveSaving ? "Memindahkan..." : "Pindahkan"}
              </Button>
            </DrawerFooter>
          </form>
        </DrawerContent>
      </Drawer>

      {/* Extract ZIP Drawer (460px) */}
      <Drawer
        open={extractTarget !== null}
        onOpenChange={(open) => {
          if (!extracting && !open) setExtractTarget(null);
        }}
      >
        <DrawerContent>
          <DrawerHeader
            title="Extract ZIP"
            description={extractTarget ? `Arsip: ${extractTarget.path}` : undefined}
          />
          <form onSubmit={(e) => void handleExtractSubmit(e)} className="flex min-h-0 flex-1 flex-col">
            <DrawerBody className="space-y-4">
              <div>
                <Label htmlFor={extractDestInputId}>Direktori Tujuan</Label>
                <Input
                  id={extractDestInputId}
                  value={extractDestDir}
                  onChange={(event) => setExtractDestDir(event.target.value)}
                  placeholder="/"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={extracting}
                  className="mt-1.5 font-mono"
                  autoFocus
                />
                <p className="mt-2 text-xs leading-relaxed text-text-muted tabular-nums">
                  Setiap entri arsip divalidasi terhadap Zip Slip, symlink, dan sisa kuota disk (
                  {remainingQuotaMB.toFixed(1)} MB tersedia).
                </p>
              </div>
              {extractError ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {extractError}
                </p>
              ) : null}
            </DrawerBody>
            <DrawerFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setExtractTarget(null)}
                disabled={extracting}
              >
                Batal
              </Button>
              <Button type="submit" loading={extracting}>
                {extracting ? "Mengekstrak..." : "Extract ZIP"}
              </Button>
            </DrawerFooter>
          </form>
        </DrawerContent>
      </Drawer>

      {/* Unsaved Changes Guard Modal */}
      <Modal
        open={unsavedModalOpen}
        onClose={() => {
          setUnsavedModalOpen(false);
          pendingActionRef.current = null;
        }}
        title="Perubahan Belum Disimpan"
        description={
          editorTarget
            ? `Berkas ${editorTarget.name} masih memiliki perubahan yang belum disimpan.`
            : undefined
        }
      >
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setUnsavedModalOpen(false);
              pendingActionRef.current = null;
            }}
          >
            Tetap Edit
          </Button>
          <Button type="button" variant="destructive" onClick={confirmDiscardChanges}>
            Buang Perubahan
          </Button>
        </div>
      </Modal>

      {/* Single Delete Confirmation */}
      <DestructiveConfirmModal
        open={singleDeleteTarget !== null}
        onClose={() => setSingleDeleteTarget(null)}
        title="Hapus Item"
        description={
          singleDeleteTarget
            ? `Menghapus permanen ${singleDeleteTarget.path}${singleDeleteTarget.type === "dir" ? " beserta seluruh isinya" : ""}.`
            : ""
        }
        targetLabel="nama item"
        targetValue={singleDeleteTarget?.name ?? ""}
        confirmLabel="Hapus"
        submitting={deleting}
        error={deleteError}
        onConfirm={handleConfirmSingleDelete}
      />

      {/* Bulk Delete Confirmation */}
      <DestructiveConfirmModal
        open={bulkDeleteOpen}
        onClose={() => setBulkDeleteOpen(false)}
        title="Hapus Item Terpilih"
        description={`Menghapus permanen ${selectedPaths.length} item terpilih dari direktori akun Anda.`}
        targetLabel="frasa konfirmasi"
        targetValue={`HAPUS ${selectedPaths.length} ITEM`}
        confirmLabel="Hapus Terpilih"
        submitting={deleting}
        error={deleteError}
        onConfirm={handleConfirmBulkDelete}
      />

      {/* SFTP One-Time Password Modal */}
      {sftpModal ? (
        <OneTimePasswordModal
          open={true}
          title="Password SFTP Diatur Ulang"
          description="Gunakan kredensial ini di FileZilla atau klien SFTP pilihan Anda."
          extraFields={sftpExtraFields}
          passwordLabel="Password SFTP Baru"
          password={sftpModal.password}
          note="Sesi SFTP dibatasi pada direktori akun Anda (ChrootDirectory)."
          onAcknowledge={() => setSftpModal(null)}
        />
      ) : null}
    </div>
  );
}
