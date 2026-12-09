import { ArrowUpRight, Database, Globe, Megaphone, RefreshCw, Terminal } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ApiError, api, formatIDR, type PanelOverview } from "@/lib/api";

function clampPercent(used: number, max: number): number {
  if (max <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, (used / max) * 100));
}

export function PanelOverviewPage() {
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await api.panelOverview();
      setOverview(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load panel overview.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-text-primary">Account Overview</h1>
          <p className="text-sm text-text-secondary">
            Resource quotas, active hosting tier, and quick access to your workspace.
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={() => void loadOverview(true)} disabled={refreshing}>
          <RefreshCw className={refreshing ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} strokeWidth={1.75} />
          <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
        </Button>
      </div>

      {error ? (
        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {loading && !overview ? (
        <div className="rounded-md border border-border-hairline bg-surface p-6 font-mono text-xs text-text-muted">
          Loading account quotas...
        </div>
      ) : overview ? (
        <>
          {overview.announcement ? (
            <div className="flex items-start gap-3 rounded-md border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-sm text-text-primary">
              <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-status-pending" strokeWidth={1.75} />
              <p className="whitespace-pre-wrap">{overview.announcement}</p>
            </div>
          ) : null}

          {/* Monospace Quota Strip */}
          <section aria-label="Resource quotas" className="space-y-2.5">
            <h2 className="text-xs font-medium uppercase tracking-wider text-text-muted">Quota Usage</h2>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="rounded-md border border-border-hairline bg-surface p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-xs font-medium text-text-secondary">Disk Storage</p>
                  <span className="font-mono text-xs text-text-muted tabular-nums">
                    {clampPercent(overview.disk_used_mb, overview.plan.disk_quota_mb).toFixed(0)}%
                  </span>
                </div>
                <p className="mt-2 font-mono text-xl font-semibold text-text-primary tabular-nums">
                  {overview.disk_used_mb.toFixed(1)} / {overview.plan.disk_quota_mb} MB
                </p>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-inset">
                  <div
                    className="h-full bg-text-primary transition-[width] duration-200"
                    style={{ width: `${clampPercent(overview.disk_used_mb, overview.plan.disk_quota_mb)}%` }}
                  />
                </div>
              </div>

              <div className="rounded-md border border-border-hairline bg-surface p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-xs font-medium text-text-secondary">Domains</p>
                  <span className="font-mono text-xs text-text-muted tabular-nums">
                    {clampPercent(overview.domains_count, overview.plan.max_domains).toFixed(0)}%
                  </span>
                </div>
                <p className="mt-2 font-mono text-xl font-semibold text-text-primary tabular-nums">
                  {overview.domains_count} / {overview.plan.max_domains}
                </p>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-inset">
                  <div
                    className="h-full bg-text-primary transition-[width] duration-200"
                    style={{ width: `${clampPercent(overview.domains_count, overview.plan.max_domains)}%` }}
                  />
                </div>
              </div>

              <div className="rounded-md border border-border-hairline bg-surface p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-xs font-medium text-text-secondary">MariaDB Databases</p>
                  <span className="font-mono text-xs text-text-muted tabular-nums">
                    {clampPercent(overview.databases_count, overview.plan.max_databases).toFixed(0)}%
                  </span>
                </div>
                <p className="mt-2 font-mono text-xl font-semibold text-text-primary tabular-nums">
                  {overview.databases_count} / {overview.plan.max_databases}
                </p>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-inset">
                  <div
                    className="h-full bg-text-primary transition-[width] duration-200"
                    style={{ width: `${clampPercent(overview.databases_count, overview.plan.max_databases)}%` }}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Plan Summary & Quick Links */}
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-md border border-border-hairline bg-surface p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wider text-text-muted">Active Plan</p>
                  <h2 className="mt-1 text-base font-semibold text-text-primary">{overview.plan.name}</h2>
                </div>
                <span className="rounded-sm border border-border-hairline bg-surface-inset px-2.5 py-1 font-mono text-xs text-text-primary tabular-nums">
                  {formatIDR(overview.plan.price_idr)}
                </span>
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border-hairline pt-4 text-xs">
                <div>
                  <dt className="text-text-muted">Base Domain</dt>
                  <dd className="mt-0.5 font-mono text-text-primary">{overview.base_domain}</dd>
                </div>
                <div>
                  <dt className="text-text-muted">Max Upload Size</dt>
                  <dd className="mt-0.5 font-mono text-text-primary tabular-nums">{overview.plan.max_upload_mb} MB</dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-text-muted">Available PHP Versions</dt>
                  <dd className="mt-1 flex flex-wrap gap-1.5">
                    {overview.enabled_php_versions.map((ver) => (
                      <span
                        key={ver}
                        className="rounded-sm border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-primary tabular-nums"
                      >
                        PHP {ver}
                      </span>
                    ))}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="rounded-md border border-border-hairline bg-surface p-5 flex flex-col justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-text-muted">Quick Actions</p>
                <p className="mt-1 text-sm text-text-secondary">
                  Deploy subdomains, switch PHP-FPM versions, or open phpMyAdmin.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Link to="/panel/domains">
                  <Button type="button" size="sm">
                    <Globe className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Manage Domains</span>
                  </Button>
                </Link>
                <Link to="/panel/databases">
                  <Button type="button" variant="secondary" size="sm">
                    <Database className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Databases</span>
                  </Button>
                </Link>
                <a href={overview.pma_url} target="_blank" rel="noopener noreferrer">
                  <Button type="button" variant="secondary" size="sm">
                    <span>phpMyAdmin</span>
                    <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </Button>
                </a>
              </div>

              {overview.sftp_enabled ? (
                <div className="rounded-md border border-border-hairline bg-surface-inset p-3 text-xs">
                  <div className="flex items-center gap-1.5 font-medium text-text-primary">
                    <Terminal className="h-3.5 w-3.5 text-text-secondary" strokeWidth={1.75} />
                    <span>SFTP Connection</span>
                  </div>
                  <p className="mt-1 font-mono text-text-secondary tabular-nums">
                    {overview.sftp_username}@{overview.sftp_host}:{overview.sftp_port}
                  </p>
                </div>
              ) : null}
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
