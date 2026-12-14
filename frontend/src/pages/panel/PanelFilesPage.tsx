import {
  ChevronRight,
  CornerLeftUp,
  Download,
  FileArchive,
  FileCode2,
  FilePenLine,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  KeyRound,
  PackageOpen,
  Pencil,
  RefreshCw,
  Terminal,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from "react";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { EmptyState } from "@/components/shared/empty-state";
import { Modal } from "@/components/shared/modal";
import { OneTimePasswordModal, type OneTimeExtraField } from "@/components/shared/one-time-password-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SkeletonLogLines, SkeletonTableRows } from "@/components/ui/skeleton";
import {
  ApiError,
  api,
  type FileEntry,
  type PanelOverview,
  type SFTPResetResult,
} from "@/lib/api";
import { formatBytes, formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

const CodeEditor = lazy(() => import("@/components/panel/code-editor"));

const MAX_UPLOAD_CAP_MB = 95;
const MAX_EDITABLE_BYTES = 1024 * 1024;
const EASE_OUT = [0.23, 1, 0.32, 1] as const;

interface UploadProgressState {
  percent: number;
  loaded: number;
  total: number;
  fileCount: number;
}

function splitBreadcrumbs(dirPath: string): Array<{ label: string; path: string }> {
  const crumbs: Array<{ label: string; path: string }> = [{ label: "root", path: "/" }];
  const trimmed = dirPath.replace(/^\/+|\/+$/g, "");
  if (!trimmed) {
    return crumbs;
  }
  let acc = "";
  for (const seg of trimmed.split("/")) {
    acc += `/${seg}`;
    crumbs.push({ label: seg, path: acc });
  }
  return crumbs;
}

function parentDirOf(itemPath: string): string {
  const trimmed = itemPath.replace(/\/+$/, "");
  const idx = trimmed.lastIndexOf("/");
  if (idx <= 0) {
    return "/";
  }
  return trimmed.slice(0, idx);
}

function joinDirPath(dir: string, name: string): string {
  return dir === "/" ? `/${name}` : `${dir.replace(/\/+$/, "")}/${name}`;
}

function isZipFile(entry: FileEntry): boolean {
  return entry.type === "file" && entry.name.toLowerCase().endsWith(".zip");
}

function isCodeFile(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.endsWith(".php") ||
    lower.endsWith(".html") ||
    lower.endsWith(".htm") ||
    lower.endsWith(".css") ||
    lower.endsWith(".js") ||
    lower.endsWith(".ts") ||
    lower.endsWith(".jsx") ||
    lower.endsWith(".tsx") ||
    lower.endsWith(".json") ||
    lower.endsWith(".sql") ||
    lower.endsWith(".xml") ||
    lower.endsWith(".env") ||
    lower.endsWith(".htaccess")
  );
}

function renderEntryIcon(entry: FileEntry) {
  if (entry.type === "dir") {
    return <Folder className="h-4 w-4 shrink-0 text-brand-accent" strokeWidth={1.75} />;
  }
  if (isZipFile(entry)) {
    return <FileArchive className="h-4 w-4 shrink-0 text-status-pending" strokeWidth={1.75} />;
  }
  if (isCodeFile(entry.name)) {
    return <FileCode2 className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.75} />;
  }
  return <FileText className="h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.75} />;
}

export function PanelFilesPage() {
  const reduceMotion = useReducedMotion();
  const [currentPath, setCurrentPath] = useState("/");
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const dragCounterRef = useRef(0);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [mkdirSaving, setMkdirSaving] = useState(false);
  const [mkdirError, setMkdirError] = useState<string | null>(null);

  const [renameTarget, setRenameTarget] = useState<FileEntry | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [moveOpen, setMoveOpen] = useState(false);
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

  const [singleDeleteTarget, setSingleDeleteTarget] = useState<FileEntry | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [resettingSftp, setResettingSftp] = useState(false);
  const [sftpModal, setSftpModal] = useState<SFTPResetResult | null>(null);

  const mkdirInputId = useId();
  const renameInputId = useId();
  const moveDestInputId = useId();
  const extractDestInputId = useId();

  const loadDirectory = useCallback(async (targetPath: string, silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const [ov, listing] = await Promise.all([api.panelOverview(), api.panelListFiles(targetPath)]);
      setOverview(ov);
      setCurrentPath(listing.path);
      setEntries(listing.entries);
      setSelectedPaths([]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load directory.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadDirectory(currentPath, false);
  }, [currentPath, loadDirectory]);

  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
    };
  }, []);

  const breadcrumbs = useMemo(() => splitBreadcrumbs(currentPath), [currentPath]);
  const allSelected = entries.length > 0 && selectedPaths.length === entries.length;
  const effectiveUploadMB = overview
    ? Math.min(overview.plan.max_upload_mb, MAX_UPLOAD_CAP_MB)
    : MAX_UPLOAD_CAP_MB;
  const remainingQuotaMB = overview
    ? Math.max(0, overview.plan.disk_quota_mb - overview.disk_used_mb)
    : 0;
  const siblingFolders = useMemo(
    () => entries.filter((entry) => entry.type === "dir"),
    [entries],
  );

  function navigateTo(nextPath: string) {
    if (nextPath === currentPath) {
      void loadDirectory(nextPath, true);
      return;
    }
    setCurrentPath(nextPath);
  }

  function toggleRow(path: string) {
    setSelectedPaths((prev) =>
      prev.includes(path) ? prev.filter((item) => item !== path) : [...prev, path],
    );
  }

  function toggleAll() {
    if (allSelected) {
      setSelectedPaths([]);
      return;
    }
    setSelectedPaths(entries.map((entry) => entry.path));
  }

  async function handleUploadFileList(files: File[]) {
    if (files.length === 0) {
      return;
    }
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setUploading(true);
    setError(null);
    setUploadProgress({ percent: 0, loaded: 0, total: totalBytes, fileCount: files.length });

    try {
      const res = await api.panelUploadFilesWithProgress(
        currentPath,
        files,
        ({ percent, loaded, total }) => {
          setUploadProgress({ percent, loaded, total, fileCount: files.length });
        },
        controller.signal,
      );
      toast.success(`Uploaded ${res.files.length} file${res.files.length === 1 ? "" : "s"} to ${res.path}`);
      await loadDirectory(currentPath, true);
    } catch (err) {
      if (err instanceof ApiError && err.code === "UPLOAD_ABORTED") {
        toast.info("Upload cancelled");
      } else {
        const message = err instanceof ApiError ? err.message : "File upload failed.";
        setError(message);
        toast.error(message);
      }
    } finally {
      uploadAbortRef.current = null;
      setUploading(false);
      setUploadProgress(null);
    }
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (uploading) {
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
    if (uploading) {
      return;
    }
    const dropped = Array.from(event.dataTransfer.files);
    void handleUploadFileList(dropped);
  }

  async function handleMkdirSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setMkdirError("Folder name is required.");
      return;
    }
    setMkdirSaving(true);
    setMkdirError(null);
    try {
      const created = await api.panelCreateDir(currentPath, trimmed);
      setMkdirOpen(false);
      toast.success(`Created folder ${created.name}`);
      await loadDirectory(currentPath, true);
    } catch (err) {
      setMkdirError(err instanceof ApiError ? err.message : "Failed to create folder.");
    } finally {
      setMkdirSaving(false);
    }
  }

  function openRenameModal(entry: FileEntry) {
    setRenameTarget(entry);
    setRenameName(entry.name);
    setRenameError(null);
  }

  async function handleRenameSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!renameTarget) {
      return;
    }
    const trimmed = renameName.trim();
    if (!trimmed) {
      setRenameError("New name is required.");
      return;
    }
    if (trimmed.includes("/") || trimmed.includes("\\")) {
      setRenameError("Enter a filename without slashes.");
      return;
    }

    const toPath = joinDirPath(parentDirOf(renameTarget.path), trimmed);
    setRenameSaving(true);
    setRenameError(null);
    try {
      await api.panelRenameFile(renameTarget.path, toPath);
      setRenameTarget(null);
      toast.success(`Renamed to ${trimmed}`);
      await loadDirectory(currentPath, true);
    } catch (err) {
      setRenameError(err instanceof ApiError ? err.message : "Failed to rename item.");
    } finally {
      setRenameSaving(false);
    }
  }

  function openBulkMoveModal() {
    setMoveDestDir(currentPath);
    setMoveError(null);
    setMoveOpen(true);
  }

  async function handleBulkMoveSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const dest = moveDestDir.trim() || "/";
    setMoveSaving(true);
    setMoveError(null);
    try {
      const res = await api.panelBulkMoveFiles(selectedPaths, dest);
      setMoveOpen(false);
      toast.success(`Moved ${res.moved} item${res.moved === 1 ? "" : "s"} to ${dest}`);
      await loadDirectory(currentPath, true);
    } catch (err) {
      setMoveError(err instanceof ApiError ? err.message : "Failed to move selected items.");
    } finally {
      setMoveSaving(false);
    }
  }

  function openExtractModal(entry: FileEntry) {
    setExtractTarget(entry);
    setExtractDestDir(currentPath);
    setExtractError(null);
  }

  async function handleExtractSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!extractTarget) {
      return;
    }
    const dest = extractDestDir.trim() || "/";
    setExtracting(true);
    setExtractError(null);
    try {
      const res = await api.panelExtractArchive(extractTarget.path, dest);
      setExtractTarget(null);
      toast.success(
        `Extracted ${res.files_extracted} file${res.files_extracted === 1 ? "" : "s"} (${formatBytes(res.bytes_extracted)})`,
      );
      await loadDirectory(currentPath, true);
    } catch (err) {
      setExtractError(err instanceof ApiError ? err.message : "Failed to extract ZIP archive.");
    } finally {
      setExtracting(false);
    }
  }

  async function openTextEditor(entry: FileEntry) {
    setEditorTarget(entry);
    setEditorLoading(true);
    setEditorLoadError(null);
    setEditorSaveError(null);
    setEditorOriginal("");
    setEditorDraft("");

    try {
      const content = await api.panelGetFileContent(entry.path);
      setEditorOriginal(content.content);
      setEditorDraft(content.content);
    } catch (err) {
      setEditorLoadError(err instanceof ApiError ? err.message : "Unable to load file content.");
    } finally {
      setEditorLoading(false);
    }
  }

  const editorDirty =
    editorTarget !== null && !editorLoading && !editorLoadError && editorDraft !== editorOriginal;

  async function saveEditorContent() {
    if (!editorTarget || editorSaving || !editorDirty) {
      return;
    }
    const byteLength = new TextEncoder().encode(editorDraft).length;
    if (byteLength > MAX_EDITABLE_BYTES) {
      setEditorSaveError("Content exceeds the 1 MB UTF-8 editor limit.");
      return;
    }

    setEditorSaving(true);
    setEditorSaveError(null);
    try {
      await api.panelSaveFileContent(editorTarget.path, editorDraft);
      setEditorOriginal(editorDraft);
      const savedName = editorTarget.name;
      setEditorTarget(null);
      toast.success(`Saved ${savedName}`);
      await loadDirectory(currentPath, true);
    } catch (err) {
      setEditorSaveError(err instanceof ApiError ? err.message : "Failed to save file.");
    } finally {
      setEditorSaving(false);
    }
  }

  function handleSaveEditor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveEditorContent();
  }

  async function handleConfirmSingleDelete() {
    if (!singleDeleteTarget) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      const removedName = singleDeleteTarget.name;
      await api.panelDeleteFile(singleDeleteTarget.path);
      setSingleDeleteTarget(null);
      toast.success(`Deleted ${removedName}`);
      await loadDirectory(currentPath, true);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Failed to delete item.");
    } finally {
      setDeleting(false);
    }
  }

  async function handleConfirmBulkDelete() {
    if (selectedPaths.length === 0) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await api.panelBulkDeleteFiles(selectedPaths);
      setBulkDeleteOpen(false);
      toast.success(`Deleted ${res.deleted} item${res.deleted === 1 ? "" : "s"}`);
      await loadDirectory(currentPath, true);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Failed to delete selected items.");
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
      const message = err instanceof ApiError ? err.message : "Failed to reset SFTP password.";
      setError(message);
      toast.error(message);
    } finally {
      setResettingSftp(false);
    }
  }

  const editorLineCount = editorDraft === "" ? 1 : editorDraft.split("\n").length;
  const editorByteCount = useMemo(() => new TextEncoder().encode(editorDraft).length, [editorDraft]);

  const sftpExtraFields: OneTimeExtraField[] = sftpModal
    ? [
        { label: "SFTP Host", value: sftpModal.host, copyable: true },
        { label: "Port", value: String(sftpModal.port), copyable: true },
        { label: "Username", value: sftpModal.username, copyable: true },
      ]
    : [];

  return (
    <div className={cn("space-y-5", selectedPaths.length > 0 && "pb-20")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">File Manager</h2>
            {overview ? (
              <span className="rounded-md border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-secondary tabular-nums">
                {overview.disk_used_mb.toFixed(1)} / {overview.plan.disk_quota_mb} MB
              </span>
            ) : null}
          </div>
          <p className="text-sm text-text-secondary">
            Browse your home directory, upload files, extract ZIP archives, and edit code.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadDirectory(currentPath, true)}
            disabled={loading || refreshing}
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", (loading || refreshing) && "animate-spin")}
              strokeWidth={1.75}
            />
            <span>Refresh</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              setNewFolderName("");
              setMkdirError(null);
              setMkdirOpen(true);
            }}
            disabled={loading}
          >
            <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>New Folder</span>
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            loading={uploading}
          >
            {uploading ? null : <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />}
            <span>{uploading ? "Uploading..." : "Upload Files"}</span>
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

      {/* Breadcrumb bar */}
      <div className="surface-card flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2">
        <nav aria-label="Directory breadcrumb" className="flex flex-wrap items-center gap-1 font-mono text-xs">
          {breadcrumbs.map((crumb, index) => {
            const isLast = index === breadcrumbs.length - 1;
            return (
              <div key={crumb.path} className="flex items-center gap-1">
                {index > 0 ? <ChevronRight className="h-3.5 w-3.5 text-text-muted" strokeWidth={1.75} /> : null}
                <button
                  type="button"
                  onClick={() => navigateTo(crumb.path)}
                  className={cn(
                    "rounded-md px-2 py-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                    isLast
                      ? "bg-surface-inset font-medium text-text-primary"
                      : "text-text-secondary hover:bg-surface-hover hover:text-text-primary",
                  )}
                >
                  {crumb.label}
                </button>
              </div>
            );
          })}
        </nav>

        {currentPath !== "/" ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => navigateTo(parentDirOf(currentPath))}
          >
            <CornerLeftUp className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Up</span>
          </Button>
        ) : null}
      </div>

      {/* Magnetic dropzone & live upload progress */}
      <div
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "rounded-lg border border-dashed px-4 py-3.5 transition-[border-color,background-color] duration-150",
          dragActive
            ? "border-brand-accent bg-brand-accent-soft"
            : "border-border-strong bg-surface",
        )}
      >
        <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <Upload
              className={cn(
                "h-4 w-4 shrink-0 transition-colors duration-150",
                dragActive ? "text-brand-accent" : "text-text-secondary",
              )}
              strokeWidth={1.75}
            />
            <div className="text-xs">
              <p className="font-medium text-text-primary">
                {uploading && uploadProgress
                  ? `Uploading ${uploadProgress.fileCount} file${uploadProgress.fileCount === 1 ? "" : "s"} to ${currentPath}`
                  : dragActive
                    ? `Release to upload into ${currentPath}`
                    : `Drag and drop files here to upload into ${currentPath}`}
              </p>
              <p className="mt-0.5 font-mono text-text-muted tabular-nums">
                {uploading && uploadProgress
                  ? `${uploadProgress.percent}% (${formatBytes(uploadProgress.loaded)} / ${formatBytes(uploadProgress.total)})`
                  : `Max ${effectiveUploadMB} MB per upload / ${remainingQuotaMB.toFixed(1)} MB quota free`}
              </p>
            </div>
          </div>

          {uploading ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => uploadAbortRef.current?.abort()}
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Cancel</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <span>Select Files</span>
            </Button>
          )}
        </div>

        {uploading && uploadProgress ? (
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-inset">
            <div
              className="h-full rounded-full bg-brand-accent transition-[width] duration-150 ease-[var(--ease-out)]"
              style={{ width: `${uploadProgress.percent}%` }}
            />
          </div>
        ) : null}
      </div>

      {/* Conditional SFTP Info Card (strictly hidden when sftp_enabled=false) */}
      {overview?.sftp_enabled ? (
        <section
          aria-label="SFTP FileZilla connection"
          className="surface-card rounded-lg p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Terminal className="h-4 w-4 text-text-secondary" strokeWidth={1.75} />
              <div>
                <h3 className="text-sm font-medium text-text-primary">SFTP Access (FileZilla)</h3>
                <p className="text-xs text-text-secondary">
                  Connect over SSH File Transfer Protocol inside your chrooted home directory.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={resettingSftp}
              onClick={() => void handleResetSFTP()}
            >
              {resettingSftp ? null : <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />}
              <span>{resettingSftp ? "Resetting..." : "Reset SFTP Password"}</span>
            </Button>
          </div>

          <dl className="mt-3 grid gap-3 border-t border-border-hairline pt-3 text-xs sm:grid-cols-4">
            <div>
              <dt className="text-text-muted">Protocol</dt>
              <dd className="mt-1 font-mono text-text-primary">SFTP</dd>
            </div>
            <div>
              <dt className="text-text-muted">Host</dt>
              <dd className="mt-1 flex items-center gap-1">
                <span className="truncate font-mono text-text-primary select-all">{overview.sftp_host}</span>
                {overview.sftp_host ? (
                  <CopyButton
                    value={overview.sftp_host}
                    variant="ghost"
                    size="icon"
                    showLabel={false}
                    label="Copy SFTP host"
                    copiedMessage="SFTP host copied"
                    className="h-6 w-6"
                  />
                ) : null}
              </dd>
            </div>
            <div>
              <dt className="text-text-muted">Port</dt>
              <dd className="mt-1 flex items-center gap-1">
                <span className="font-mono text-text-primary tabular-nums">{overview.sftp_port}</span>
                {overview.sftp_port ? (
                  <CopyButton
                    value={String(overview.sftp_port)}
                    variant="ghost"
                    size="icon"
                    showLabel={false}
                    label="Copy SFTP port"
                    copiedMessage="SFTP port copied"
                    className="h-6 w-6"
                  />
                ) : null}
              </dd>
            </div>
            <div>
              <dt className="text-text-muted">Username</dt>
              <dd className="mt-1 flex items-center gap-1">
                <span className="truncate font-mono text-text-primary select-all">{overview.sftp_username}</span>
                {overview.sftp_username ? (
                  <CopyButton
                    value={overview.sftp_username}
                    variant="ghost"
                    size="icon"
                    showLabel={false}
                    label="Copy SFTP username"
                    copiedMessage="SFTP username copied"
                    className="h-6 w-6"
                  />
                ) : null}
              </dd>
            </div>
          </dl>
        </section>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      ) : null}

      {/* File table */}
      {loading ? (
        <div className="surface-card rounded-lg">
          <SkeletonTableRows rows={5} cols={4} />
        </div>
      ) : entries.length === 0 ? (
        <EmptyState
          icon="files"
          title="Directory is empty"
          description={`Upload files or create a new folder inside ${currentPath}.`}
          action={
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setNewFolderName("");
                setMkdirError(null);
                setMkdirOpen(true);
              }}
            >
              <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>New Folder</span>
            </Button>
          }
        />
      ) : (
        <div className="surface-card overflow-x-auto rounded-lg">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border-hairline bg-surface-inset text-[11px] font-medium uppercase tracking-wider text-text-muted">
                <th className="w-10 px-4 py-2.5">
                  <input
                    type="checkbox"
                    aria-label="Select all entries"
                    checked={allSelected}
                    onChange={toggleAll}
                    className="h-3.5 w-3.5 rounded border-border-hairline accent-brand-accent cursor-pointer"
                  />
                </th>
                <th className="px-4 py-2.5">Name</th>
                <th className="px-4 py-2.5">Size</th>
                <th className="px-4 py-2.5">Modified</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-hairline">
              {entries.map((entry) => {
                const checked = selectedPaths.includes(entry.path);
                const zip = isZipFile(entry);
                return (
                  <tr
                    key={entry.path}
                    className={cn(
                      "transition-colors hover:bg-surface-hover/50",
                      checked && "bg-brand-accent-soft",
                    )}
                  >
                    <td className="px-4 py-2.5">
                      <input
                        type="checkbox"
                        aria-label={`Select ${entry.name}`}
                        checked={checked}
                        onChange={() => toggleRow(entry.path)}
                        className="h-3.5 w-3.5 rounded border-border-hairline accent-brand-accent cursor-pointer"
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      {entry.type === "dir" ? (
                        <button
                          type="button"
                          onClick={() => navigateTo(entry.path)}
                          className="inline-flex items-center gap-2 font-mono text-xs font-medium text-text-primary hover:underline cursor-pointer"
                        >
                          {renderEntryIcon(entry)}
                          <span>{entry.name}/</span>
                        </button>
                      ) : (
                        <div className="inline-flex items-center gap-2 font-mono text-xs text-text-primary">
                          {renderEntryIcon(entry)}
                          <span>{entry.name}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-text-secondary tabular-nums">
                      {entry.type === "dir" ? "-" : formatBytes(entry.size)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-text-secondary tabular-nums">
                      {formatTimestamp(entry.mod_time)}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        {entry.type === "file" && !zip ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void openTextEditor(entry)}
                            title="Edit file"
                          >
                            <FilePenLine className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Edit</span>
                          </Button>
                        ) : null}

                        {zip ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => openExtractModal(entry)}
                          >
                            <PackageOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Extract</span>
                          </Button>
                        ) : null}

                        {entry.type === "file" ? (
                          <a
                            href={api.panelDownloadUrl(entry.path)}
                            download={entry.name}
                            title={`Download ${entry.name}`}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span className="sr-only">Download {entry.name}</span>
                          </a>
                        ) : null}

                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => openRenameModal(entry)}
                          aria-label={`Rename ${entry.name}`}
                          title="Rename"
                        >
                          <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </Button>

                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => {
                            setDeleteError(null);
                            setSingleDeleteTarget(entry);
                          }}
                          aria-label={`Delete ${entry.name}`}
                          title="Delete"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Floating bulk action dock */}
      <AnimatePresence>
        {selectedPaths.length > 0 ? (
          <m.div
            key="bulk-dock"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            role="toolbar"
            aria-label="Selected files actions"
            className="surface-raised fixed bottom-[max(1.25rem,env(safe-area-inset-bottom))] left-1/2 z-30 flex w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-lg px-3.5 py-2.5"
          >
            <span className="pr-1 font-mono text-xs font-medium text-text-primary tabular-nums whitespace-nowrap">
              {selectedPaths.length} selected
            </span>
            <span className="h-4 w-px bg-border-hairline" aria-hidden="true" />
            <Button type="button" variant="secondary" size="sm" onClick={openBulkMoveModal}>
              <FolderInput className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Move</span>
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => {
                setDeleteError(null);
                setBulkDeleteOpen(true);
              }}
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Delete</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelectedPaths([])}
            >
              <span>Clear</span>
            </Button>
          </m.div>
        ) : null}
      </AnimatePresence>

      {/* New Folder modal */}
      <Modal
        open={mkdirOpen}
        onClose={() => setMkdirOpen(false)}
        title="New Folder"
        description={`Create a folder inside ${currentPath}`}
        dismissible={!mkdirSaving}
      >
        <form onSubmit={handleMkdirSubmit} className="space-y-4">
          <div>
            <Label htmlFor={mkdirInputId}>Folder Name</Label>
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
            <Button type="button" variant="secondary" onClick={() => setMkdirOpen(false)} disabled={mkdirSaving}>
              Cancel
            </Button>
            <Button type="submit" loading={mkdirSaving}>
              {mkdirSaving ? "Creating..." : "Create Folder"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Rename modal */}
      <Modal
        open={renameTarget !== null}
        onClose={() => setRenameTarget(null)}
        title="Rename Item"
        description={renameTarget ? `Current path: ${renameTarget.path}` : undefined}
        dismissible={!renameSaving}
      >
        <form onSubmit={handleRenameSubmit} className="space-y-4">
          <div>
            <Label htmlFor={renameInputId}>New Name</Label>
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
            <Button type="button" variant="secondary" onClick={() => setRenameTarget(null)} disabled={renameSaving}>
              Cancel
            </Button>
            <Button type="submit" loading={renameSaving}>
              {renameSaving ? "Renaming..." : "Rename"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Bulk Move modal */}
      <Modal
        open={moveOpen}
        onClose={() => setMoveOpen(false)}
        title="Move Selected Items"
        description={`Move ${selectedPaths.length} selected item${selectedPaths.length === 1 ? "" : "s"} to another folder inside your home directory.`}
        dismissible={!moveSaving}
      >
        <form onSubmit={handleBulkMoveSubmit} className="space-y-4">
          <div>
            <Label htmlFor={moveDestInputId}>Destination Directory</Label>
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
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setMoveDestDir("/")}
                className="rounded border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-[11px] text-text-secondary hover:text-text-primary cursor-pointer"
              >
                /
              </button>
              {siblingFolders
                .filter((dir) => !selectedPaths.includes(dir.path))
                .map((dir) => (
                  <button
                    key={dir.path}
                    type="button"
                    onClick={() => setMoveDestDir(dir.path)}
                    className="rounded border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-[11px] text-text-secondary hover:text-text-primary cursor-pointer"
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
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={() => setMoveOpen(false)} disabled={moveSaving}>
              Cancel
            </Button>
            <Button type="submit" loading={moveSaving}>
              {moveSaving ? "Moving..." : "Move Items"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Extract ZIP modal */}
      <Modal
        open={extractTarget !== null}
        onClose={() => setExtractTarget(null)}
        title="Extract ZIP"
        description={extractTarget ? `Archive: ${extractTarget.path}` : undefined}
        dismissible={!extracting}
      >
        <form onSubmit={handleExtractSubmit} className="space-y-4">
          <div>
            <Label htmlFor={extractDestInputId}>Destination Directory</Label>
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
            <p className="mt-1.5 text-[11px] text-text-muted">
              Archive entries are checked against Zip Slip, symlinks, and remaining disk quota ({remainingQuotaMB.toFixed(1)} MB free).
            </p>
          </div>
          {extractError ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {extractError}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={() => setExtractTarget(null)} disabled={extracting}>
              Cancel
            </Button>
            <Button type="submit" loading={extracting}>
              {extracting ? "Extracting..." : "Extract ZIP"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* CodeMirror 6 Editor modal */}
      <Modal
        open={editorTarget !== null}
        onClose={() => setEditorTarget(null)}
        title={editorTarget ? `Edit ${editorTarget.name}` : "Edit File"}
        description={editorTarget ? editorTarget.path : undefined}
        dismissible={!editorSaving}
        maxWidthClass="max-w-4xl"
      >
        {editorLoading ? (
          <SkeletonLogLines lines={12} />
        ) : editorLoadError ? (
          <div className="space-y-4">
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
            >
              {editorLoadError}
            </div>
            <div className="flex justify-end">
              <Button type="button" variant="secondary" onClick={() => setEditorTarget(null)}>
                Close
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSaveEditor} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-text-muted tabular-nums">
              <span>
                {editorLineCount} lines / {formatBytes(editorByteCount)} / 1 MiB UTF-8
              </span>
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline">Ctrl/Cmd+S to save</span>
                {editorDirty ? (
                  <span className="rounded-sm border border-status-pending/40 bg-status-pending/10 px-1.5 py-0.5 text-status-pending">
                    Unsaved changes
                  </span>
                ) : (
                  <span className="text-text-secondary">Saved</span>
                )}
              </div>
            </div>

            <Suspense fallback={<SkeletonLogLines lines={12} />}>
              <CodeEditor
                filename={editorTarget?.name ?? ""}
                value={editorDraft}
                onChange={setEditorDraft}
                readOnly={editorSaving}
                onSaveShortcut={() => void saveEditorContent()}
              />
            </Suspense>

            {editorSaveError ? (
              <p role="alert" className="text-xs font-medium text-destructive">
                {editorSaveError}
              </p>
            ) : null}

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Button type="button" variant="secondary" onClick={() => setEditorTarget(null)} disabled={editorSaving}>
                Cancel
              </Button>
              <Button type="submit" loading={editorSaving} disabled={!editorDirty}>
                {editorSaving ? "Saving..." : "Save File"}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <DestructiveConfirmModal
        open={singleDeleteTarget !== null}
        onClose={() => setSingleDeleteTarget(null)}
        title="Delete Item"
        description={
          singleDeleteTarget
            ? `Permanently deletes ${singleDeleteTarget.path}${singleDeleteTarget.type === "dir" ? " and all of its contents" : ""}.`
            : ""
        }
        targetLabel="item name"
        targetValue={singleDeleteTarget?.name ?? ""}
        confirmLabel="Delete"
        submitting={deleting}
        error={deleteError}
        onConfirm={handleConfirmSingleDelete}
      />

      <DestructiveConfirmModal
        open={bulkDeleteOpen}
        onClose={() => setBulkDeleteOpen(false)}
        title="Delete Selected Items"
        description={`Permanently deletes ${selectedPaths.length} selected item${selectedPaths.length === 1 ? "" : "s"} from your home directory.`}
        targetLabel="confirmation phrase"
        targetValue={`DELETE ${selectedPaths.length} ITEMS`}
        confirmLabel="Delete Selected"
        submitting={deleting}
        error={deleteError}
        onConfirm={handleConfirmBulkDelete}
      />

      {sftpModal ? (
        <OneTimePasswordModal
          open={true}
          title="SFTP Password Reset"
          description="Use these credentials in FileZilla or any SFTP client."
          extraFields={sftpExtraFields}
          passwordLabel="SFTP Password"
          password={sftpModal.password}
          note="Password authentication is chrooted to your home directory."
          onAcknowledge={() => setSftpModal(null)}
        />
      ) : null}
    </div>
  );
}
