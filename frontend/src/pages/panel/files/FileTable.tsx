import {
  AlertTriangle,
  Copy,
  Download,
  FileArchive,
  FilePenLine,
  FolderInput,
  FolderOpen,
  FolderPlus,
  MoreHorizontal,
  PackageOpen,
  Pencil,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SkeletonTableRows } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api, type FileEntry } from "@/lib/api";
import { formatBytes, formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import { EntryIcon, isZipFile } from "./file-utils";

interface FileTableProps {
  currentPath: string;
  entries: FileEntry[];
  filteredEntries: FileEntry[];
  selectedPaths: string[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onBackToRoot: () => void;
  onResetFilter: () => void;
  onUploadClick: () => void;
  onNewFolderClick: () => void;
  onToggleRow: (path: string) => void;
  onToggleAll: () => void;
  onOpenFolder: (path: string) => void;
  onEditFile: (entry: FileEntry) => void;
  onExtractZip: (entry: FileEntry) => void;
  onRename: (entry: FileEntry) => void;
  onMove: (entry: FileEntry) => void;
  onDuplicate: (entry: FileEntry) => void;
  onCopy: (entry: FileEntry) => void;
  onCompress: (entry: FileEntry) => void;
  onDelete: (entry: FileEntry) => void;
}

export function FileTable({
  currentPath,
  entries,
  filteredEntries,
  selectedPaths,
  loading,
  error,
  onRetry,
  onBackToRoot,
  onResetFilter,
  onUploadClick,
  onNewFolderClick,
  onToggleRow,
  onToggleAll,
  onOpenFolder,
  onEditFile,
  onExtractZip,
  onRename,
  onMove,
  onDuplicate,
  onCopy,
  onCompress,
  onDelete,
}: FileTableProps) {
  const closedByPointerRef = useRef(false);
  const pendingModalRef = useRef(false);

  if (loading) {
    return (
      <div aria-busy="true">
        <SkeletonTableRows rows={6} cols={5} />
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="px-6 py-14 text-center">
        <div className="mx-auto flex max-w-sm flex-col items-center">
          <AlertTriangle className="h-8 w-8 text-destructive" strokeWidth={1.5} />
          <p className="mt-3 text-sm font-semibold text-text-primary">Gagal memuat folder</p>
          <p className="mt-1 text-sm text-text-secondary">{error}</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
              Coba lagi
            </Button>
            {currentPath !== "/" ? (
              <Button type="button" variant="ghost" size="sm" onClick={onBackToRoot}>
                Kembali ke folder utama
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const allSelected =
    filteredEntries.length > 0 &&
    filteredEntries.every((entry) => selectedPaths.includes(entry.path));

  return (
    <div className="flex flex-1 flex-col">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-12">
              <label className="inline-flex h-11 w-11 items-center justify-center cursor-pointer sm:h-7 sm:w-7">
                <input
                  type="checkbox"
                  aria-label="Pilih semua file"
                  checked={allSelected}
                  disabled={filteredEntries.length === 0}
                  onChange={onToggleAll}
                  className="h-4 w-4 rounded border-border-strong accent-brand-accent cursor-pointer"
                />
              </label>
            </TableHead>
            <TableHead>Nama</TableHead>
            <TableHead data-numeric className="w-28">
              Ukuran
            </TableHead>
            <TableHead className="w-40">Diubah</TableHead>
            <TableHead className="w-16 text-right">
              <span className="sr-only">Aksi</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={5} className="py-14 text-center">
                <div className="mx-auto flex max-w-sm flex-col items-center">
                  <FolderOpen className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
                  <p className="mt-3 text-sm font-semibold text-text-primary">
                    Folder ini masih kosong
                  </p>
                  <p className="mt-1 text-sm text-text-secondary">
                    Unggah file atau buat folder baru di dalam{" "}
                    <span className="font-mono text-xs">{currentPath}</span>.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={onUploadClick}>
                      <Upload className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Unggah File</span>
                    </Button>
                    <Button type="button" variant="secondary" size="sm" onClick={onNewFolderClick}>
                      <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Folder Baru</span>
                    </Button>
                  </div>
                </div>
              </TableCell>
            </TableRow>
          ) : filteredEntries.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={5} className="py-14 text-center">
                <div className="mx-auto flex max-w-sm flex-col items-center">
                  <Search className="h-8 w-8 text-text-muted" strokeWidth={1.5} />
                  <p className="mt-3 text-sm font-semibold text-text-primary">
                    Tidak ada file yang cocok dengan pencarian
                  </p>
                  <p className="mt-1 text-sm text-text-secondary">
                    Coba kata kunci lain untuk mencari di dalam folder ini.
                  </p>
                  <div className="mt-4">
                    <Button type="button" variant="secondary" size="sm" onClick={onResetFilter}>
                      Reset filter
                    </Button>
                  </div>
                </div>
              </TableCell>
            </TableRow>
          ) : (
            filteredEntries.map((entry) => {
              const checked = selectedPaths.includes(entry.path);
              const zip = isZipFile(entry);
              return (
                <TableRow
                  key={entry.path}
                  className={cn(checked && "bg-brand-accent-soft hover:bg-brand-accent-soft")}
                >
                  <TableCell>
                    <label className="inline-flex h-11 w-11 items-center justify-center cursor-pointer sm:h-7 sm:w-7">
                      <input
                        type="checkbox"
                        aria-label={`Pilih ${entry.name}`}
                        checked={checked}
                        onChange={() => onToggleRow(entry.path)}
                        className="h-4 w-4 rounded border-border-strong accent-brand-accent cursor-pointer"
                      />
                    </label>
                  </TableCell>
                  <TableCell>
                    {entry.type === "dir" ? (
                      <button
                        type="button"
                        onClick={() => onOpenFolder(entry.path)}
                        className="inline-flex min-w-0 items-center gap-2.5 text-left font-mono text-xs font-medium text-text-primary hover:underline focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded cursor-pointer"
                      >
                        <EntryIcon entry={entry} />
                        <span className="truncate">{entry.name}/</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => (zip ? onExtractZip(entry) : onEditFile(entry))}
                        className="inline-flex min-w-0 items-center gap-2.5 text-left font-mono text-xs text-text-primary hover:underline focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded cursor-pointer"
                      >
                        <EntryIcon entry={entry} />
                        <span className="truncate">{entry.name}</span>
                      </button>
                    )}
                  </TableCell>
                  <TableCell data-numeric className="whitespace-nowrap font-mono text-xs text-text-secondary">
                    {entry.type === "dir" ? "-" : formatBytes(entry.size)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-xs text-text-secondary tabular-nums">
                    {formatTimestamp(entry.mod_time)}
                  </TableCell>
                  <TableCell className="text-right">
                    <DropdownMenu modal={false}>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Aksi untuk ${entry.name}`}
                        >
                          <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        onPointerDownOutside={() => {
                          closedByPointerRef.current = true;
                        }}
                        onCloseAutoFocus={(event) => {
                          if (pendingModalRef.current) {
                            event.preventDefault();
                            pendingModalRef.current = false;
                            closedByPointerRef.current = false;
                            return;
                          }
                          if (closedByPointerRef.current) {
                            event.preventDefault();
                            closedByPointerRef.current = false;
                          }
                        }}
                      >
                        {entry.type === "dir" ? (
                          <DropdownMenuItem
                            onPointerDown={() => {
                              closedByPointerRef.current = true;
                            }}
                            onSelect={() => onOpenFolder(entry.path)}
                          >
                            <FolderOpen className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                            <span>Buka Folder</span>
                          </DropdownMenuItem>
                        ) : null}

                        {entry.type === "dir" ? (
                          <DropdownMenuItem asChild>
                            <a
                              href={api.panelDownloadUrl(entry.path)}
                              download={`${entry.name}.zip`}
                              onPointerDown={() => {
                                closedByPointerRef.current = true;
                              }}
                            >
                              <Download className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                              <span>Unduh (.zip)</span>
                            </a>
                          </DropdownMenuItem>
                        ) : null}

                        {entry.type === "file" && !zip ? (
                          <DropdownMenuItem
                            onPointerDown={() => {
                              closedByPointerRef.current = true;
                            }}
                            onSelect={() => onEditFile(entry)}
                          >
                            <FilePenLine className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                            <span>Edit</span>
                          </DropdownMenuItem>
                        ) : null}

                        {zip ? (
                          <DropdownMenuItem
                            onPointerDown={() => {
                              closedByPointerRef.current = true;
                            }}
                            onSelect={() => {
                              pendingModalRef.current = true;
                              onExtractZip(entry);
                            }}
                          >
                            <PackageOpen className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                            <span>Ekstrak ZIP</span>
                          </DropdownMenuItem>
                        ) : null}

                        {entry.type === "file" ? (
                          <DropdownMenuItem asChild>
                            <a
                              href={api.panelDownloadUrl(entry.path)}
                              download={entry.name}
                              onPointerDown={() => {
                                closedByPointerRef.current = true;
                              }}
                            >
                              <Download className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                              <span>Unduh</span>
                            </a>
                          </DropdownMenuItem>
                        ) : null}

                        <DropdownMenuSeparator />

                        <DropdownMenuItem
                          onPointerDown={() => {
                            closedByPointerRef.current = true;
                          }}
                          onSelect={() => {
                            pendingModalRef.current = true;
                            onRename(entry);
                          }}
                        >
                          <Pencil className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                          <span>Ubah Nama</span>
                        </DropdownMenuItem>

                        <DropdownMenuItem
                          onPointerDown={() => {
                            closedByPointerRef.current = true;
                          }}
                          onSelect={() => {
                            pendingModalRef.current = true;
                            onMove(entry);
                          }}
                        >
                          <FolderInput className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                          <span>Pindahkan</span>
                        </DropdownMenuItem>

                        <DropdownMenuItem
                          onPointerDown={() => {
                            closedByPointerRef.current = true;
                          }}
                          onSelect={() => onDuplicate(entry)}
                        >
                          <Copy className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                          <span>Duplikat</span>
                        </DropdownMenuItem>

                        <DropdownMenuItem
                          onPointerDown={() => {
                            closedByPointerRef.current = true;
                          }}
                          onSelect={() => {
                            pendingModalRef.current = true;
                            onCopy(entry);
                          }}
                        >
                          <Copy className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                          <span>Salin ke...</span>
                        </DropdownMenuItem>

                        <DropdownMenuItem
                          onPointerDown={() => {
                            closedByPointerRef.current = true;
                          }}
                          onSelect={() => {
                            pendingModalRef.current = true;
                            onCompress(entry);
                          }}
                        >
                          <FileArchive className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                          <span>Kompres (.zip)</span>
                        </DropdownMenuItem>

                        <DropdownMenuSeparator />

                        <DropdownMenuItem
                          onPointerDown={() => {
                            closedByPointerRef.current = true;
                          }}
                          onSelect={() => {
                            pendingModalRef.current = true;
                            onDelete(entry);
                          }}
                          className="text-destructive data-[highlighted]:bg-destructive/10"
                        >
                          <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                          <span>Hapus</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
      <div className="mt-auto flex items-center justify-between border-t border-border-hairline px-4 py-2.5 font-mono text-[11px] tabular-nums text-text-muted">
        <span>
          {filteredEntries.length} dari {entries.length} item
        </span>
        {selectedPaths.length > 0 ? <span>{selectedPaths.length} dipilih</span> : null}
      </div>
    </div>
  );
}
