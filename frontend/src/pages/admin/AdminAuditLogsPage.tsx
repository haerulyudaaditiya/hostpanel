import { ChevronLeft, ChevronRight, RefreshCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge, type StatusTone } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SkeletonTableRows } from "@/components/ui/skeleton";
import { ApiError, api, type AuditLogPage } from "@/lib/api";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 25;

function auditActionTone(action: string): StatusTone {
  const normalized = action.toLowerCase();
  if (
    normalized.includes("delete") ||
    (normalized.includes("suspend") && !normalized.includes("unsuspend"))
  ) {
    return "danger";
  }
  if (
    normalized.includes("approve") ||
    normalized.includes("unsuspend") ||
    normalized.includes("create")
  ) {
    return "active";
  }
  if (
    normalized.includes("reset") ||
    normalized.includes("update") ||
    normalized.includes("switch") ||
    normalized.includes("announcement")
  ) {
    return "pending";
  }
  return "neutral";
}

export function AdminAuditLogsPage() {
  const [page, setPage] = useState<AuditLogPage>({
    items: [],
    total: 0,
    limit: PAGE_SIZE,
    offset: 0,
  });
  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const searchId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);

  const loadLogs = useCallback(async (nextOffset: number, silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await api.adminListAuditLogs(PAGE_SIZE, nextOffset);
      setPage(data);
      setHasLoaded(true);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Failed to load audit logs.";
      setError(message);
      if (silent) {
        toast.error(message);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs(offset, hasLoaded);
  }, [loadLogs, offset, hasLoaded]);

  const trimmedQuery = query.trim().toLowerCase();

  const filteredItems = useMemo(() => {
    if (!trimmedQuery) {
      return page.items;
    }
    return page.items.filter(
      (entry) =>
        (entry.actor_username ?? "system").toLowerCase().includes(trimmedQuery) ||
        entry.action.toLowerCase().includes(trimmedQuery) ||
        entry.target_type.toLowerCase().includes(trimmedQuery) ||
        entry.target_id.toLowerCase().includes(trimmedQuery) ||
        entry.details.toLowerCase().includes(trimmedQuery) ||
        entry.ip_address.toLowerCase().includes(trimmedQuery),
    );
  }, [page.items, trimmedQuery]);

  const startRow = page.total === 0 ? 0 : page.offset + 1;
  const endRow = Math.min(page.offset + page.items.length, page.total);
  const totalPages = Math.max(1, Math.ceil(page.total / PAGE_SIZE));
  const currentPage = page.total === 0 ? 1 : Math.floor(page.offset / PAGE_SIZE) + 1;
  const hasPrev = offset > 0;
  const hasNext = offset + PAGE_SIZE < page.total;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">Audit Logs</h2>
            {hasLoaded ? (
              <span className="rounded-md border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-secondary tabular-nums">
                {page.total} events
              </span>
            ) : null}
          </div>
          <p className="text-sm text-text-secondary">
            Immutable record of administrative actions, targets, and source IP addresses.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <label htmlFor={searchId} className="sr-only">
              Filter audit logs on current page
            </label>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
              strokeWidth={1.75}
            />
            <Input
              ref={searchInputRef}
              id={searchId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter current page..."
              className="h-9 pl-9 pr-8 text-xs"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear filter"
                className="absolute right-2 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text-primary cursor-pointer"
              >
                <X className="h-3 w-3" strokeWidth={1.75} />
              </button>
            ) : null}
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadLogs(offset, true)}
            disabled={loading || refreshing}
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", (loading || refreshing) && "animate-spin")}
              strokeWidth={1.75}
            />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      ) : null}

      {loading && !hasLoaded ? (
        <div className="surface-card overflow-hidden rounded-lg">
          <SkeletonTableRows rows={6} cols={6} />
        </div>
      ) : filteredItems.length === 0 ? (
        <EmptyState
          icon="logs"
          title={trimmedQuery ? "No matching audit entries" : "No audit logs recorded"}
          description={
            trimmedQuery
              ? "No events on this page match your filter."
              : "Administrative actions such as approvals, plan changes, and resets will appear here."
          }
          action={
            trimmedQuery ? (
              <Button type="button" variant="secondary" size="sm" onClick={() => setQuery("")}>
                Clear filter
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label="Audit logs table"
          className={cn(
            "surface-card overflow-x-auto rounded-lg transition-opacity duration-150",
            refreshing && "opacity-65",
          )}
        >
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border-hairline bg-surface-inset text-xs font-medium text-text-secondary">
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Target</th>
                <th className="px-4 py-3">Details</th>
                <th className="px-4 py-3">IP Address</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-hairline">
              {filteredItems.map((entry) => {
                const targetValue = `${entry.target_type}:${entry.target_id}`;
                return (
                  <tr
                    key={entry.id}
                    className="transition-colors duration-100 hover:bg-surface-hover/50"
                  >
                    <td className="px-4 py-3 font-mono text-xs text-text-muted tabular-nums whitespace-nowrap">
                      {formatTimestamp(entry.created_at)}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-text-primary whitespace-nowrap">
                      {entry.actor_username ?? "system"}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusBadge
                        tone={auditActionTone(entry.action)}
                        label={entry.action}
                        className="font-mono"
                      />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <span className="font-mono text-xs text-text-secondary">{targetValue}</span>
                        <CopyButton
                          value={targetValue}
                          variant="ghost"
                          size="icon"
                          showLabel={false}
                          label={`Copy target ${targetValue}`}
                          copiedMessage="Target copied"
                          className="h-6 w-6"
                        />
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {entry.details ? (
                        <span
                          title={entry.details}
                          className="block max-w-xs truncate font-mono text-xs text-text-secondary"
                        >
                          {entry.details}
                        </span>
                      ) : (
                        <span className="font-mono text-xs text-text-muted">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {entry.ip_address ? (
                        <div className="flex items-center gap-1">
                          <span className="font-mono text-xs text-text-muted tabular-nums">
                            {entry.ip_address}
                          </span>
                          <CopyButton
                            value={entry.ip_address}
                            variant="ghost"
                            size="icon"
                            showLabel={false}
                            label={`Copy IP ${entry.ip_address}`}
                            copiedMessage="IP address copied"
                            className="h-6 w-6"
                          />
                        </div>
                      ) : (
                        <span className="font-mono text-xs text-text-muted">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono text-xs text-text-muted tabular-nums">
          Showing {startRow}-{endRow} of {page.total} · Page {currentPage} of {totalPages}
        </p>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!hasPrev || loading || refreshing}
            onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
          >
            <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Previous</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!hasNext || loading || refreshing}
            onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
          >
            <span>Next</span>
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
          </Button>
        </div>
      </div>
    </div>
  );
}
