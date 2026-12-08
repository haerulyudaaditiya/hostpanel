import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, api, type AdminResources } from "@/lib/api";
import { formatTimestamp } from "@/lib/format";

export function AdminResourcesPage() {
  const [resources, setResources] = useState<AdminResources>({ domains: [], databases: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const searchId = useId();

  const loadResources = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.adminResources();
      setResources(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load global resources.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadResources();
  }, [loadResources]);

  const trimmedQuery = query.trim().toLowerCase();

  const filteredDomains = useMemo(() => {
    if (!trimmedQuery) {
      return resources.domains;
    }
    return resources.domains.filter(
      (d) =>
        d.full_domain.toLowerCase().includes(trimmedQuery) ||
        d.username.toLowerCase().includes(trimmedQuery) ||
        d.php_version.toLowerCase().includes(trimmedQuery),
    );
  }, [resources.domains, trimmedQuery]);

  const filteredDatabases = useMemo(() => {
    if (!trimmedQuery) {
      return resources.databases;
    }
    return resources.databases.filter(
      (db) =>
        db.db_name.toLowerCase().includes(trimmedQuery) ||
        db.db_user.toLowerCase().includes(trimmedQuery) ||
        (db.username ?? "").toLowerCase().includes(trimmedQuery),
    );
  }, [resources.databases, trimmedQuery]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-text-primary">Global Resources</h1>
          <p className="text-sm text-text-secondary">
            Read-only inventory of all provisioned client domains and MariaDB databases.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={searchId} className="sr-only">
            Filter domains and databases
          </label>
          <Input
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by user, domain, or DB..."
            className="w-56 sm:w-64"
          />
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadResources()} disabled={loading}>
            <RefreshCw className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} strokeWidth={1.75} />
            <span>Refresh</span>
          </Button>
        </div>
      </div>

      {error ? (
        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {/* Domains Table */}
      <section className="space-y-2.5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-xs font-medium uppercase tracking-wider text-text-muted">Client Domains</h2>
          <span className="font-mono text-xs text-text-muted tabular-nums">
            {filteredDomains.length} total
          </span>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-label="Global domains table"
          className="overflow-x-auto rounded-md border border-border-hairline bg-surface"
        >
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border-hairline bg-surface-inset text-xs font-medium text-text-secondary">
                <th className="px-4 py-3">Domain</th>
                <th className="px-4 py-3">Owner</th>
                <th className="px-4 py-3">PHP Version</th>
                <th className="px-4 py-3">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-hairline">
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center font-mono text-xs text-text-muted">
                    Loading domains...
                  </td>
                </tr>
              ) : filteredDomains.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-sm text-text-muted">
                    {trimmedQuery ? "No domains match the current filter." : "No client domains have been created yet."}
                  </td>
                </tr>
              ) : (
                filteredDomains.map((d) => (
                  <tr key={d.id} className="hover:bg-surface-raised/50">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-text-primary">{d.full_domain}</td>
                    <td className="px-4 py-3 font-mono text-xs text-text-secondary">{d.username}</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-sm border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-primary tabular-nums">
                        PHP {d.php_version}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-text-muted tabular-nums whitespace-nowrap">
                      {formatTimestamp(d.created_at)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Databases Table */}
      <section className="space-y-2.5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-xs font-medium uppercase tracking-wider text-text-muted">MariaDB Databases</h2>
          <span className="font-mono text-xs text-text-muted tabular-nums">
            {filteredDatabases.length} total
          </span>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-label="Global databases table"
          className="overflow-x-auto rounded-md border border-border-hairline bg-surface"
        >
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border-hairline bg-surface-inset text-xs font-medium text-text-secondary">
                <th className="px-4 py-3">Database Name</th>
                <th className="px-4 py-3">DB User</th>
                <th className="px-4 py-3">Owner</th>
                <th className="px-4 py-3">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-hairline">
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center font-mono text-xs text-text-muted">
                    Loading databases...
                  </td>
                </tr>
              ) : filteredDatabases.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-sm text-text-muted">
                    {trimmedQuery
                      ? "No databases match the current filter."
                      : "No client MariaDB databases have been created yet."}
                  </td>
                </tr>
              ) : (
                filteredDatabases.map((db) => (
                  <tr key={db.id} className="hover:bg-surface-raised/50">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-text-primary">{db.db_name}</td>
                    <td className="px-4 py-3 font-mono text-xs text-text-secondary">{db.db_user}</td>
                    <td className="px-4 py-3 font-mono text-xs text-text-secondary">{db.username ?? "-"}</td>
                    <td className="px-4 py-3 font-mono text-xs text-text-muted tabular-nums whitespace-nowrap">
                      {formatTimestamp(db.created_at)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
