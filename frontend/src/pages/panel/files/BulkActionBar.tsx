import { Copy, Download, FileArchive, FolderInput, Trash2 } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { Button, buttonVariants } from "@/components/ui/button";
import { api, type FileEntry } from "@/lib/api";

const EASE_OUT = [0.23, 1, 0.32, 1] as const;

interface BulkActionBarProps {
  selectedEntries: FileEntry[];
  onMove: () => void;
  onCopy: () => void;
  onCompress: () => void;
  onDelete: () => void;
  onClear: () => void;
}

export function BulkActionBar({
  selectedEntries,
  onMove,
  onCopy,
  onCompress,
  onDelete,
  onClear,
}: BulkActionBarProps) {
  const reduceMotion = useReducedMotion();
  const singleEntry = selectedEntries.length === 1 ? selectedEntries[0] : null;
  const singleIsDir = singleEntry?.type === "dir";

  return (
    <AnimatePresence>
      {selectedEntries.length > 0 ? (
        <m.div
          key="files-bulk-bar"
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }}
          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.98 }}
          transition={{ duration: 0.16, ease: EASE_OUT }}
          role="toolbar"
          aria-label="Aksi untuk file terpilih"
          className="surface-raised fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-30 flex w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-[12px] px-3.5 py-2.5"
        >
          <span className="pr-1 font-mono text-xs font-medium text-text-primary tabular-nums whitespace-nowrap">
            {selectedEntries.length} dipilih
          </span>
          <span className="h-4 w-px bg-border-hairline" aria-hidden="true" />
          <Button type="button" variant="secondary" size="sm" onClick={onMove}>
            <FolderInput className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Pindahkan</span>
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={onCopy}>
            <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Salin</span>
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={onCompress}>
            <FileArchive className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Kompres (.zip)</span>
          </Button>
          {singleEntry ? (
            <a
              href={api.panelDownloadUrl(singleEntry.path)}
              download={singleIsDir ? `${singleEntry.name}.zip` : singleEntry.name}
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>{singleIsDir ? "Unduh (.zip)" : "Unduh"}</span>
            </a>
          ) : null}
          <Button type="button" variant="destructive-outline" size="sm" onClick={onDelete}>
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Hapus Terpilih</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onClear}>
            <span>Batal pilih</span>
          </Button>
        </m.div>
      ) : null}
    </AnimatePresence>
  );
}
