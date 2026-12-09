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
} from "lucide-react";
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
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { Modal } from "@/components/shared/modal";
import { OneTimePasswordModal, type OneTimeExtraField } from "@/components/shared/one-time-password-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ApiError,
  api,
  type FileEntry,
  type PanelOverview,
  type SFTPResetResult,
} from "@/lib/api";
import { formatBytes, formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

const MAX_UPLOAD_CAP_MB = 95;
const MAX_EDITABLE_BYTES = 1024 * 1024;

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
    lower.endsWith(".json") ||
    lower.endsWith(".sql") ||
    lower.endsWith(".xml") ||
    lower.endsWith(".env") ||
    lower.endsWith(".htaccess")
  );
}

function renderEntryIcon(entry: FileEntry) {
  if (entry.type === "dir") {
    return <Folder className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.75} />;
  }
  if (isZipFile(entry)) {
    return <FileArchive className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.75} />;
  }
  if (isCodeFile(entry.name)) {
    return <FileCode2 className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.75} />;
  }
  return <FileText className="h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.75} />;
}

export function PanelFilesPage() {
  const [currentPath, setCurrentPath] = useState("/");
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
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

  const loadDirectory = useCallback(async (targetPath: string) => {
    setLoading(true);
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
    }
  }, []);

  useEffect(() => {
    void loadDirectory(currentPath);
  }, [currentPath, loadDirectory]);

  const breadcrumbs = useMemo(() => splitBreadcrumbs(currentPath), [currentPath]);
  const allSelected = entries.length > 0 && selectedPaths.length === entries.length;
  const effectiveUploadMB = overview ? Math.min(overview.plan.max_upload_mb, MAX_UPLOAD_CAP_MB) : MAX_UPLOAD_CAP_MB;
  const remainingQuotaMB = overview
    ? Math.max(0, overview.plan.disk_quota_mb - overview.disk_used_mb)
    : 0;
  const siblingFolders = useMemo(
    () => entries.filter((entry) => entry.type === "dir"),
    [entries],
  );

  function navigateTo(nextPath: string) {
    setNotice(null);
    if (nextPath === currentPath) {
      void loadDirectory(nextPath);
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
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.panelUploadFiles(currentPath, files);
      await loadDirectory(currentPath);
      setNotice(`Uploaded ${res.files.length} file${res.files.length === 1 ? "" : "s"} to ${res.path}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "File upload failed.");
    } finally {
      setUploading(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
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
      await loadDirectory(currentPath);
      setNotice(`Created folder ${created.path}.`);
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
      const res = await api.panelRenameFile(renameTarget.path, toPath);
      setRenameTarget(null);
      await loadDirectory(currentPath);
      setNotice(`Renamed to ${res.path}.`);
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
      await loadDirectory(currentPath);
      setNotice(`Moved ${res.moved} item${res.moved === 1 ? "" : "s"} to ${dest}.`);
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
      await loadDirectory(currentPath);
      setNotice(
        `Extracted ${res.files_extracted} file${res.files_extracted === 1 ? "" : "s"} (${formatBytes(res.bytes_extracted)}) into ${res.dest_dir}.`,
      );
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

  async function handleSaveEditor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editorTarget) {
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
      const savedPath = editorTarget.path;
      setEditorTarget(null);
      await loadDirectory(currentPath);
      setNotice(`Saved ${savedPath}.`);
    } catch (err) {
      setEditorSaveError(err instanceof ApiError ? err.message : "Failed to save file.");
    } finally {
      setEditorSaving(false);
    }
  }

  async function handleConfirmSingleDelete() {
    if (!singleDeleteTarget) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.panelDeleteFile(singleDeleteTarget.path);
      const removedPath = singleDeleteTarget.path;
      setSingleDeleteTarget(null);
      await loadDirectory(currentPath);
      setNotice(`Deleted ${removedPath}.`);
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
      await loadDirectory(currentPath);
      setNotice(`Deleted ${res.deleted} item${res.deleted === 1 ? "" : "s"}.`);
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
      setError(err instanceof ApiError ? err.message : "Failed to reset SFTP password.");
    } finally {
      setResettingSftp(false);
    }
  }

  const editorDirty = editorTarget !== null && !editorLoading && !editorLoadError && editorDraft !== editorOriginal;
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg font-semibold tracking-tight text-text-primary">File Manager</h1>
            {overview ? (
              <span className="rounded-sm border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-secondary tabular-nums">
                {overview.disk_used_mb.toFixed(1)} / {overview.plan.disk_quota_mb} MB
              </span>
            ) : null}
          </div>
          <p className="text-sm text-text-secondary">
            Browse your home directory, upload files, extract ZIP archives, and edit config files.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadDirectory(currentPath)} disabled={loading}>
            <RefreshCw className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} strokeWidth={1.75} />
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
            disabled={uploading}
          >
            <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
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
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-hairline bg-surface px-3 py-2">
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
                    "rounded px-1.5 py-0.5 transition-colors",
                    isLast
                      ? "bg-surface-inset font-medium text-text-primary"
                      : "text-text-secondary hover:bg-surface-inset hover:text-text-primary",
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

      {/* Drag-and-drop upload zone */}
      <div
        onDragOver={(event) => {
          event.preventDefault();
          if (!uploading) {
            setDragActive(true);
          }
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className={cn(
          "flex flex-col items-start justify-between gap-3 rounded-md border border-dashed px-4 py-3 transition-colors sm:flex-row sm:items-center",
          dragActive
            ? "border-text-primary bg-surface-inset"
            : "border-border-hairline bg-surface",
        )}
      >
        <div className="flex items-center gap-3">
          <Upload className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.75} />
          <div className="text-xs">
            <p className="font-medium text-text-primary">
              {uploading
                ? "Uploading files..."
                : `Drag and drop files here to upload into ${currentPath}`}
            </p>
            <p className="mt-0.5 font-mono text-text-muted tabular-nums">
              Max {effectiveUploadMB} MB per upload · {remainingQuotaMB.toFixed(1)} MB quota remaining
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
        >
          <span>Select Files</span>
        </Button>
      </div>

      {/* Conditional SFTP Info Card (strictly hidden when sftp_enabled=false) */}
      {overview?.sftp_enabled ? (
        <section
          aria-label="SFTP FileZilla connection"
          className="rounded-md border border-border-hairline bg-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-text-secondary" strokeWidth={1.75} />
              <div>
                <h2 className="text-sm font-medium text-text-primary">SFTP Access (FileZilla)</h2>
                <p className="text-xs text-text-secondary">
                  Connect over SSH File Transfer Protocol inside your chrooted home directory.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handleResetSFTP()}
              disabled={resettingSftp}
            >
              <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>{resettingSftp ? "Resetting..." : "Reset SFTP Password"}</span>
            </Button>
          </div>

          <dl className="mt-3 grid gap-3 border-t border-border-hairline pt-3 text-xs sm:grid-cols-4">
            <div>
              <dt className="text-text-muted">Protocol</dt>
              <dd className="mt-0.5 font-mono text-text-primary">SFTP</dd>
            </div>
            <div>
              <dt className="text-text-muted">Host</dt>
              <dd className="mt-0.5 font-mono text-text-primary select-all">{overview.sftp_host}</dd>
            </div>
            <div>
              <dt className="text-text-muted">Port</dt>
              <dd className="mt-0.5 font-mono text-text-primary tabular-nums">{overview.sftp_port}</dd>
            </div>
            <div>
              <dt className="text-text-muted">Username</dt>
              <dd className="mt-0.5 font-mono text-text-primary select-all">{overview.sftp_username}</dd>
            </div>
          </dl>
        </section>
      ) : null}

      {notice ? (
        <div className="rounded-md border border-status-active/30 bg-status-active/10 px-4 py-2.5 text-xs text-text-primary">
          {notice}
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {selectedPaths.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border-hairline bg-surface-inset px-4 py-2.5">
          <span className="font-mono text-xs text-text-primary tabular-nums">
            {selectedPaths.length} item{selectedPaths.length === 1 ? "" : "s"} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={openBulkMoveModal}>
              <FolderInput className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Move Selected</span>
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
              <span>Delete Selected</span>
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedPaths([])}>
              <span>Clear</span>
            </Button>
          </div>
        </div>
      ) : null}

      {/* File table */}
      <div className="overflow-x-auto rounded-md border border-border-hairline bg-surface">
        {loading ? (
          <div className="p-6 text-center font-mono text-xs text-text-muted">Loading directory...</div>
        ) : entries.length === 0 ? (
          <div className="p-8 text-center">
            <Folder className="mx-auto h-6 w-6 text-text-muted" strokeWidth={1.75} />
            <p className="mt-2 text-sm font-medium text-text-primary">Directory is empty</p>
            <p className="mt-1 text-xs text-text-secondary">
              Upload files or create a new folder in <span className="font-mono">{currentPath}</span>.
            </p>
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border-hairline bg-surface-inset text-[11px] font-medium uppercase tracking-wider text-text-muted">
                <th className="w-10 px-4 py-2.5">
                  <input
                    type="checkbox"
                    aria-label="Select all entries"
                    checked={allSelected}
                    onChange={toggleAll}
                    className="h-3.5 w-3.5 rounded border-border-hairline accent-text-primary"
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
                  <tr key={entry.path} className={cn("hover:bg-surface-inset/50", checked && "bg-surface-inset/40")}>
                    <td className="px-4 py-2.5">
                      <input
                        type="checkbox"
                        aria-label={`Select ${entry.name}`}
                        checked={checked}
                        onChange={() => toggleRow(entry.path)}
                        className="h-3.5 w-3.5 rounded border-border-hairline accent-text-primary"
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      {entry.type === "dir" ? (
                        <button
                          type="button"
                          onClick={() => navigateTo(entry.path)}
                          className="inline-flex items-center gap-2 font-mono text-xs font-medium text-text-primary hover:underline"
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
                            title="Edit text file"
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
                            className="inline-flex h-8 items-center justify-center rounded-md px-2 text-xs text-text-secondary transition-colors hover:bg-surface-inset hover:text-text-primary"
                          >
                            <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span className="sr-only">Download {entry.name}</span>
                          </a>
                        ) : null}

                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => openRenameModal(entry)}
                          aria-label={`Rename ${entry.name}`}
                          title="Rename"
                        >
                          <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </Button>

                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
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
        )}
      </div>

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
              spellCheck={false}
              disabled={mkdirSaving}
              className="mt-1.5 font-mono"
              autoFocus
            />
          </div>
          {mkdirError ? (
            <p role="alert" className="text-xs text-destructive">
              {mkdirError}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={() => setMkdirOpen(false)} disabled={mkdirSaving}>
              Cancel
            </Button>
            <Button type="submit" disabled={mkdirSaving}>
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
              spellCheck={false}
              disabled={renameSaving}
              className="mt-1.5 font-mono"
              autoFocus
            />
          </div>
          {renameError ? (
            <p role="alert" className="text-xs text-destructive">
              {renameError}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={() => setRenameTarget(null)} disabled={renameSaving}>
              Cancel
            </Button>
            <Button type="submit" disabled={renameSaving}>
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
              spellCheck={false}
              disabled={moveSaving}
              className="mt-1.5 font-mono"
              autoFocus
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setMoveDestDir("/")}
                className="rounded border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-[11px] text-text-secondary hover:text-text-primary"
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
                    className="rounded border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-[11px] text-text-secondary hover:text-text-primary"
                  >
                    {dir.path}
                  </button>
                ))}
            </div>
          </div>
          {moveError ? (
            <p role="alert" className="text-xs text-destructive">
              {moveError}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={() => setMoveOpen(false)} disabled={moveSaving}>
              Cancel
            </Button>
            <Button type="submit" disabled={moveSaving}>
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
              spellCheck={false}
              disabled={extracting}
              className="mt-1.5 font-mono"
              autoFocus
            />
            <p className="mt-1.5 text-[11px] text-text-muted">
              Archive entries are verified against Zip Slip, symlinks, and remaining disk quota ({remainingQuotaMB.toFixed(1)} MB free).
            </p>
          </div>
          {extractError ? (
            <p role="alert" className="text-xs text-destructive">
              {extractError}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={() => setExtractTarget(null)} disabled={extracting}>
              Cancel
            </Button>
            <Button type="submit" disabled={extracting}>
              {extracting ? "Extracting..." : "Extract ZIP"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Text Editor modal */}
      <Modal
        open={editorTarget !== null}
        onClose={() => setEditorTarget(null)}
        title={editorTarget ? `Edit ${editorTarget.name}` : "Edit File"}
        description={editorTarget ? editorTarget.path : undefined}
        dismissible={!editorSaving}
        maxWidthClass="max-w-3xl"
      >
        {editorLoading ? (
          <div className="py-8 text-center font-mono text-xs text-text-muted">Loading file content...</div>
        ) : editorLoadError ? (
          <div className="space-y-4">
            <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">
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
                {editorLineCount} lines · {formatBytes(editorByteCount)} / 1 MiB UTF-8
              </span>
              {editorDirty ? (
                <span className="rounded-sm border border-status-pending/40 bg-status-pending/10 px-1.5 py-0.5 text-status-pending">
                  Unsaved changes
                </span>
              ) : (
                <span>Saved</span>
              )}
            </div>

            <textarea
              value={editorDraft}
              onChange={(event) => setEditorDraft(event.target.value)}
              spellCheck={false}
              disabled={editorSaving}
              rows={16}
              className="w-full rounded-md border border-border-hairline bg-surface-inset p-3 font-mono text-xs leading-5 text-text-primary focus:outline-none focus:ring-1 focus:ring-text-secondary"
            />

            {editorSaveError ? (
              <p role="alert" className="text-xs text-destructive">
                {editorSaveError}
              </p>
            ) : null}

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Button type="button" variant="secondary" onClick={() => setEditorTarget(null)} disabled={editorSaving}>
                Cancel
              </Button>
              <Button type="submit" disabled={editorSaving || !editorDirty}>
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
