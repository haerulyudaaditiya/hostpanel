import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ApiError, api, type AuditLogPage } from "@/lib/api";
import { formatTimestamp } from "@/lib/format";

const PAGE_SIZE = 25;

export function AdminAuditLogsPage() {
  const [page, setPage] = useState<AuditLogPage>({ items: [], total: 0, limit: PAGE_SIZE, offset: 0 });
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async (nextOffset: number) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.adminListAuditLogs(PAGE_SIZE, nextOffset);
      setPage(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load audit logs.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs(offset);
  }, [loadLogs, offset]);

  const startRow = page.total === 0 ? 0 : page.offset + 1;
  const endRow = Math.min(page.offset + page.items.length, page.total);
  const hasPrev = offset > 0;
  const hasNext = offset + PAGE_SIZE < page.total;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-text-primary">Audit Logs</h1>
          <p className="text-sm text-text-secondary">
            Immutable record of administrative actions, targets, and source IP addresses.
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={() => void loadLogs(offset)} disabled={loading}>
          <RefreshCw className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} strokeWidth={1.75} />
          <span>Refresh</span>
        </Button>
      </div>

      {error ? (
        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      <div
        tabIndex={0}
        role="region"
        aria-label="Audit logs table"
        className="overflow-x-auto rounded-md border border-border-hairline bg-surface"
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
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center font-mono text-xs text-text-muted">
                  Loading audit logs...
                </td>
              </tr>
            ) : page.items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-sm text-text-muted">
                  No administrative audit events recorded yet.
                </td>
              </tr>
            ) : (
              page.items.map((entry) => (
                <tr key={entry.id} className="hover:bg-surface-raised/50">
                  <td className="px-4 py-3 font-mono text-xs text-text-muted tabular-nums whitespace-nowrap">
                    {formatTimestamp(entry.created_at)}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-text-primary">
                    {entry.actor_username ?? "system"}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex rounded-sm border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-primary">
                      {entry.action}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-text-secondary">
                    {entry.target_type}:{entry.target_id}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-text-secondary">
                    {entry.details || "-"}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-text-muted tabular-nums whitespace-nowrap">
                    {entry.ip_address || "-"}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono text-xs text-text-muted tabular-nums">
          Showing {startRow}–{endRow} of {page.total}
        </p>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!hasPrev || loading}
            onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
          >
            <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Previous</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!hasNext || loading}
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
