import { ChevronRight, Folder, FolderOpen, HardDrive } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { api, type FileEntry } from "@/lib/api";
import { cn } from "@/lib/utils";
import { splitBreadcrumbs } from "./file-utils";

interface FileTreeRailProps {
  currentPath: string;
  refreshToken: number;
  onNavigate: (path: string) => void;
}

export function FileTreeRail({ currentPath, refreshToken, onNavigate }: FileTreeRailProps) {
  const [childrenByPath, setChildrenByPath] = useState<Record<string, FileEntry[]>>({});
  const [loadingPaths, setLoadingPaths] = useState<Set<string>>(() => new Set());
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set(["/"]));
  const loadedOrInFlightRef = useRef<Set<string>>(new Set());

  const fetchDirs = useCallback(async (dirPath: string) => {
    loadedOrInFlightRef.current.add(dirPath);
    setLoadingPaths((prev) => {
      const next = new Set(prev);
      next.add(dirPath);
      return next;
    });
    try {
      const res = await api.panelListFiles(dirPath);
      const dirs = res.entries
        .filter((entry) => entry.type === "dir")
        .sort((a, b) => a.name.localeCompare(b.name));
      setChildrenByPath((prev) => ({ ...prev, [dirPath]: dirs }));
    } catch {
      // Keep tree resilient if a single subfolder cannot be listed.
      setChildrenByPath((prev) => ({ ...prev, [dirPath]: prev[dirPath] ?? [] }));
    } finally {
      setLoadingPaths((prev) => {
        const next = new Set(prev);
        next.delete(dirPath);
        return next;
      });
    }
  }, []);

  // Expand and load ancestors when currentPath changes.
  useEffect(() => {
    const ancestors = splitBreadcrumbs(currentPath).map((c) => c.path);
    setExpandedPaths((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const anc of ancestors) {
        if (!next.has(anc)) {
          next.add(anc);
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    for (const anc of ancestors) {
      if (!loadedOrInFlightRef.current.has(anc)) {
        void fetchDirs(anc);
      }
    }
  }, [currentPath, fetchDirs]);

  // Refresh expanded nodes when files/folders are mutated.
  useEffect(() => {
    if (refreshToken === 0) return;
    for (const expanded of expandedPaths) {
      void fetchDirs(expanded);
    }
  }, [refreshToken, fetchDirs]); // eslint-disable-line react-hooks/exhaustive-deps

  function toggleExpand(dirPath: string) {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) {
        next.delete(dirPath);
      } else {
        next.add(dirPath);
        if (!loadedOrInFlightRef.current.has(dirPath)) {
          void fetchDirs(dirPath);
        }
      }
      return next;
    });
  }

  function renderBranch(dirPath: string, depth: number) {
    const dirs = childrenByPath[dirPath] ?? [];
    const isLoading = loadingPaths.has(dirPath);

    if (isLoading && dirs.length === 0) {
      return (
        <div className="space-y-1 py-1" style={{ paddingLeft: `${depth * 14 + 20}px` }}>
          <Skeleton className="h-6 w-28 rounded-[6px]" />
          <Skeleton className="h-6 w-20 rounded-[6px]" />
        </div>
      );
    }

    return dirs.map((dir) => {
      const expanded = expandedPaths.has(dir.path);
      const active = currentPath === dir.path;
      const childLoading = loadingPaths.has(dir.path);
      const childDirs = childrenByPath[dir.path];
      const hasKnownEmpty = childDirs !== undefined && childDirs.length === 0;

      return (
        <div key={dir.path}>
          <div
            className={cn(
              "group flex min-h-11 items-center gap-0.5 rounded-[8px] pr-2 transition-colors lg:min-h-8",
              active
                ? "bg-surface font-medium text-text-primary shadow-[0_1px_2px_rgba(16,24,20,0.06)] dark:bg-surface-active dark:shadow-none"
                : "text-text-secondary hover:bg-surface-hover hover:text-text-primary",
            )}
            style={{ paddingLeft: `${depth * 12 + 4}px` }}
          >
            <button
              type="button"
              onClick={() => toggleExpand(dir.path)}
              aria-label={expanded ? `Ciutkan ${dir.name}` : `Buka ${dir.name}`}
              aria-expanded={expanded}
              className={cn(
                "inline-flex h-11 w-9 shrink-0 items-center justify-center rounded text-text-muted hover:text-text-primary focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer lg:h-6 lg:w-6",
                hasKnownEmpty && "opacity-30",
              )}
            >
              <ChevronRight
                aria-hidden="true"
                className={cn(
                  "h-3.5 w-3.5 transition-transform duration-150",
                  expanded && "rotate-90",
                )}
                strokeWidth={1.5}
              />
            </button>
            <button
              type="button"
              aria-current={active ? "location" : undefined}
              onClick={() => onNavigate(dir.path)}
              className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left font-mono text-xs focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded cursor-pointer"
            >
              {active || expanded ? (
                <FolderOpen
                  aria-hidden="true"
                  className={cn(
                    "h-3.5 w-3.5 shrink-0",
                    active ? "text-brand-accent" : "text-text-muted",
                  )}
                  strokeWidth={1.5}
                />
              ) : (
                <Folder
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0 text-text-muted"
                  strokeWidth={1.5}
                />
              )}
              <span className="truncate">{dir.name}</span>
            </button>
          </div>
          {expanded && (childLoading || (childDirs && childDirs.length > 0)) ? (
            <div className="space-y-0.5">{renderBranch(dir.path, depth + 1)}</div>
          ) : null}
        </div>
      );
    });
  }

  const rootActive = currentPath === "/";

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-border-hairline px-3.5 py-2.5">
        <p className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-muted">
          Folder
        </p>
      </div>
      <nav aria-label="Daftar folder" className="flex-1 space-y-0.5 overflow-y-auto p-2">
        <button
          type="button"
          aria-current={rootActive ? "location" : undefined}
          onClick={() => onNavigate("/")}
          className={cn(
            "flex min-h-11 w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left font-mono text-xs transition-colors focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer lg:min-h-8",
            rootActive
              ? "bg-surface font-medium text-text-primary shadow-[0_1px_2px_rgba(16,24,20,0.06)] dark:bg-surface-active dark:shadow-none"
              : "text-text-secondary hover:bg-surface-hover hover:text-text-primary",
          )}
        >
          <HardDrive
            aria-hidden="true"
            className={cn(
              "h-3.5 w-3.5 shrink-0",
              rootActive ? "text-brand-accent" : "text-text-muted",
            )}
            strokeWidth={1.5}
          />
          <span>Folder utama (/)</span>
        </button>
        <div className="space-y-0.5">{renderBranch("/", 1)}</div>
      </nav>
    </div>
  );
}
