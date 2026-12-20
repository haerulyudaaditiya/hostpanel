import { FileArchive, FileCode2, FileText, Folder } from "lucide-react";
import type { FileEntry } from "@/lib/api";
import { cn } from "@/lib/utils";

export const MAX_UPLOAD_CAP_MB = 95;
export const MAX_EDITABLE_BYTES = 1024 * 1024;

export function normalizeDirPath(raw: string | null): string {
  if (!raw) return "/";
  const cleaned = raw.replace(/\\/g, "/").replace(/\/+/g, "/").trim();
  if (!cleaned || cleaned === "/") return "/";
  const withoutTrailing = cleaned.replace(/\/+$/, "");
  return withoutTrailing.startsWith("/") ? withoutTrailing : `/${withoutTrailing}`;
}

export function splitBreadcrumbs(dirPath: string): Array<{ label: string; path: string }> {
  const crumbs: Array<{ label: string; path: string }> = [{ label: "Folder utama", path: "/" }];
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

export function parentDirOf(itemPath: string): string {
  const trimmed = itemPath.replace(/\/+$/, "");
  const idx = trimmed.lastIndexOf("/");
  if (idx <= 0) {
    return "/";
  }
  return trimmed.slice(0, idx);
}

export function joinDirPath(dir: string, name: string): string {
  return dir === "/" ? `/${name}` : `${dir.replace(/\/+$/, "")}/${name}`;
}

export function isZipFile(entry: FileEntry): boolean {
  return entry.type === "file" && entry.name.toLowerCase().endsWith(".zip");
}

export function isCodeFile(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.endsWith(".php") ||
    lower.endsWith(".phtml") ||
    lower.endsWith(".html") ||
    lower.endsWith(".htm") ||
    lower.endsWith(".css") ||
    lower.endsWith(".js") ||
    lower.endsWith(".mjs") ||
    lower.endsWith(".cjs") ||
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

export function detectLanguageLabel(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".php") || lower.endsWith(".phtml")) return "PHP";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "HTML";
  if (lower.endsWith(".css")) return "CSS";
  if (lower.endsWith(".json")) return "JSON";
  if (lower.endsWith(".sql")) return "SQL";
  if (lower.endsWith(".tsx")) return "TSX";
  if (lower.endsWith(".ts")) return "TypeScript";
  if (lower.endsWith(".jsx")) return "JSX";
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) return "JavaScript";
  if (lower.endsWith(".xml")) return "XML";
  if (lower.endsWith(".env")) return "ENV";
  if (lower.endsWith(".htaccess")) return "Apache";
  return "Teks";
}

export function EntryIcon({ entry, className }: { entry: FileEntry; className?: string }) {
  if (entry.type === "dir") {
    return (
      <Folder
        aria-hidden="true"
        className={cn("h-4 w-4 shrink-0 text-brand-accent", className)}
        strokeWidth={1.5}
      />
    );
  }
  if (isZipFile(entry)) {
    return (
      <FileArchive
        aria-hidden="true"
        className={cn("h-4 w-4 shrink-0 text-status-pending", className)}
        strokeWidth={1.5}
      />
    );
  }
  if (isCodeFile(entry.name)) {
    return (
      <FileCode2
        aria-hidden="true"
        className={cn("h-4 w-4 shrink-0 text-text-secondary", className)}
        strokeWidth={1.5}
      />
    );
  }
  return (
    <FileText
      aria-hidden="true"
      className={cn("h-4 w-4 shrink-0 text-text-muted", className)}
      strokeWidth={1.5}
    />
  );
}
