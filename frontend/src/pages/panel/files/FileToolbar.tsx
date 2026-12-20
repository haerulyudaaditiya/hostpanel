import {
  ChevronRight,
  CornerLeftUp,
  FilePlus,
  FolderPlus,
  FolderTree,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { cn } from "@/lib/utils";
import { parentDirOf, splitBreadcrumbs } from "./file-utils";

interface FileToolbarProps {
  currentPath: string;
  query: string;
  loading: boolean;
  refreshing: boolean;
  mobileTreeOpen: boolean;
  onQueryChange: (value: string) => void;
  onNavigate: (path: string) => void;
  onOpenMobileTree: () => void;
  onNewFolder: () => void;
  onNewFile: () => void;
  onRefresh: () => void;
}

export function FileToolbar({
  currentPath,
  query,
  loading,
  refreshing,
  mobileTreeOpen,
  onQueryChange,
  onNavigate,
  onOpenMobileTree,
  onNewFolder,
  onNewFile,
  onRefresh,
}: FileToolbarProps) {
  const searchId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);

  const breadcrumbs = splitBreadcrumbs(currentPath);

  return (
    <div className="sticky top-0 z-10 space-y-2.5 border-b border-border-hairline bg-surface px-4 py-3">
      {/* Row 1: Mobile tree trigger + Breadcrumb + Up */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onOpenMobileTree}
            aria-label="Buka pohon folder"
            aria-expanded={mobileTreeOpen}
            className="min-h-11 lg:hidden shrink-0"
          >
            <FolderTree className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Folder</span>
          </Button>

          <nav
            aria-label="Breadcrumb direktori"
            className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto whitespace-nowrap py-0.5 font-mono text-xs"
          >
            {breadcrumbs.map((crumb, index) => {
              const isLast = index === breadcrumbs.length - 1;
              return (
                <div key={crumb.path} className="flex shrink-0 items-center gap-0.5">
                  {index > 0 ? (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-text-muted" strokeWidth={1.5} />
                  ) : null}
                  <button
                    type="button"
                    aria-current={isLast ? "location" : undefined}
                    onClick={() => onNavigate(crumb.path)}
                    className={cn(
                      "min-h-11 sm:min-h-7 rounded-[6px] px-1.5 py-1 transition-colors focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer",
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
        </div>

        {currentPath !== "/" ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onNavigate(parentDirOf(currentPath))}
            className="min-h-11 sm:min-h-8 shrink-0"
          >
            <CornerLeftUp className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Naik</span>
          </Button>
        ) : null}
      </div>

      {/* Row 2: Search + secondary actions */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
            strokeWidth={1.5}
          />
          <Label htmlFor={searchId} className="sr-only">
            Cari dalam folder ini
          </Label>
          <Input
            ref={searchInputRef}
            id={searchId}
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Cari dalam folder ini..."
            autoComplete="off"
            className="pl-9 pr-9"
          />
          {query ? (
            <button
              type="button"
              onClick={() => onQueryChange("")}
              aria-label="Bersihkan pencarian"
              className="absolute right-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer sm:right-2 sm:h-6 sm:w-6"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-border-hairline bg-surface-inset px-1.5 py-0.5 font-mono text-[10px] text-text-muted dark:bg-surface">
              /
            </kbd>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onNewFolder}
            disabled={loading}
            className="h-11 sm:h-9"
          >
            <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Folder Baru</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onNewFile}
            disabled={loading}
            className="h-11 sm:h-9"
          >
            <FilePlus className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>File Baru</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onRefresh}
            disabled={loading || refreshing}
            aria-label="Muat ulang direktori"
            className="h-11 sm:h-9"
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", (loading || refreshing) && "animate-spin motion-reduce:animate-none")}
              strokeWidth={1.5}
            />
            <span className="hidden sm:inline">Muat ulang</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
