import {
  ArrowUpRight,
  Database,
  FileText,
  FolderOpen,
  Globe,
  Megaphone,
  RefreshCw,
  Terminal,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CopyButton } from "@/components/shared/copy-button";
import { StatusBadge } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ApiError, api, formatIDR, type PanelOverview } from "@/lib/api";
import { cn } from "@/lib/utils";

function clampPercent(used: number, max: number): number {
  if (max <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, (used / max) * 100));
}

function quotaTone(percent: number): { bar: string; text: string } {
  if (percent >= 90) {
    return { bar: "bg-status-suspended", text: "text-status-suspended" };
  }
  if (percent >= 75) {
    return { bar: "bg-status-pending", text: "text-status-pending" };
  }
  return { bar: "bg-status-active", text: "text-status-active" };
}

interface QuotaCardProps {
  label: string;
  usedLabel: string;
  percent: number;
  hint: string;
}

function QuotaCard({ label, usedLabel, percent, hint }: QuotaCardProps) {
  const tone = quotaTone(percent);
  return (
    <div className="surface-card rounded-lg p-5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-medium text-text-secondary">{label}</p>
        <span className={cn("font-mono text-xs font-medium tabular-nums", tone.text)}>
          {percent.toFixed(0)}%
        </span>
      </div>
      <p className="mt-2 font-mono text-xl font-semibold tracking-tight text-text-primary tabular-nums">
        {usedLabel}
      </p>
      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-inset">
        <div
          className={cn("h-full rounded-full transition-[width] duration-300 ease-[var(--ease-out)]", tone.bar)}
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="mt-2 text-xs text-text-muted">{hint}</p>
    </div>
  );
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

  const webTerminalUrl = overview?.web_terminal_url.trim() ?? "";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-text-primary">Account Overview</h2>
          <p className="text-sm text-text-secondary">
            Resource quotas, active plan details, and direct workspace links.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void loadOverview(true)}
          disabled={refreshing}
        >
          <RefreshCw
            className={cn("h-3.5 w-3.5", refreshing && "animate-spin")}
            strokeWidth={1.75}
          />
          <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
        </Button>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      ) : null}

      {loading && !overview ? (
        <div className="space-y-6" aria-busy="true">
          <div className="grid gap-4 md:grid-cols-3">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <SkeletonCard className="h-44" />
            <SkeletonCard className="h-44" />
          </div>
        </div>
      ) : overview ? (
        <>
          {overview.announcement ? (
            <div className="flex items-start gap-3 rounded-lg border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-sm text-text-primary">
              <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-status-pending" strokeWidth={1.75} />
              <p className="whitespace-pre-wrap">{overview.announcement}</p>
            </div>
          ) : null}

          <section aria-label="Resource quotas" className="grid gap-4 md:grid-cols-3">
            <QuotaCard
              label="Disk Storage"
              usedLabel={`${overview.disk_used_mb.toFixed(1)} / ${overview.plan.disk_quota_mb} MB`}
              percent={clampPercent(overview.disk_used_mb, overview.plan.disk_quota_mb)}
              hint={`${Math.max(0, overview.plan.disk_quota_mb - overview.disk_used_mb).toFixed(1)} MB remaining`}
            />
            <QuotaCard
              label="Domains"
              usedLabel={`${overview.domains_count} / ${overview.plan.max_domains}`}
              percent={clampPercent(overview.domains_count, overview.plan.max_domains)}
              hint={`${Math.max(0, overview.plan.max_domains - overview.domains_count)} slot(s) available`}
            />
            <QuotaCard
              label="MariaDB Databases"
              usedLabel={`${overview.databases_count} / ${overview.plan.max_databases}`}
              percent={clampPercent(overview.databases_count, overview.plan.max_databases)}
              hint={`${Math.max(0, overview.plan.max_databases - overview.databases_count)} slot(s) available`}
            />
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="surface-card rounded-lg p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold text-text-primary">{overview.plan.name}</h3>
                    <StatusBadge tone="active" label="Active" pulse />
                  </div>
                  <p className="mt-1 font-mono text-xs text-text-secondary tabular-nums">
                    {formatIDR(overview.plan.price_idr)}
                  </p>
                </div>
              </div>

              <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-border-hairline pt-4 text-xs sm:grid-cols-2">
                <div>
                  <dt className="text-text-muted">Base Domain</dt>
                  <dd className="mt-1 flex items-center gap-1.5">
                    <span className="truncate font-mono text-text-primary">{overview.base_domain}</span>
                    <CopyButton
                      value={overview.base_domain}
                      variant="ghost"
                      size="icon"
                      showLabel={false}
                      label="Copy base domain"
                      copiedMessage="Base domain copied"
                      className="h-6 w-6"
                    />
                  </dd>
                </div>
                <div>
                  <dt className="text-text-muted">Max Upload Size</dt>
                  <dd className="mt-1 font-mono text-text-primary tabular-nums">
                    {overview.plan.max_upload_mb} MB
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-text-muted">Enabled PHP Versions</dt>
                  <dd className="mt-1.5 flex flex-wrap gap-1.5">
                    {overview.enabled_php_versions.map((ver) => (
                      <span
                        key={ver}
                        className="rounded-md border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-primary tabular-nums"
                      >
                        PHP {ver}
                      </span>
                    ))}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="surface-card flex flex-col justify-between gap-4 rounded-lg p-5">
              <div>
                <h3 className="text-base font-semibold text-text-primary">Quick Actions</h3>
                <p className="mt-1 text-sm text-text-secondary">
                  Jump directly to hosting tools and external consoles.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Link to="/panel/domains">
                  <Button type="button" size="sm">
                    <Globe className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Domains</span>
                  </Button>
                </Link>
                <Link to="/panel/databases">
                  <Button type="button" variant="secondary" size="sm">
                    <Database className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Databases</span>
                  </Button>
                </Link>
                <Link to="/panel/files">
                  <Button type="button" variant="secondary" size="sm">
                    <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>File Manager</span>
                  </Button>
                </Link>
                <Link to="/panel/logs">
                  <Button type="button" variant="secondary" size="sm">
                    <FileText className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Error Logs</span>
                  </Button>
                </Link>
                {overview.pma_url ? (
                  <a href={overview.pma_url} target="_blank" rel="noopener noreferrer">
                    <Button type="button" variant="outline" size="sm">
                      <span>phpMyAdmin</span>
                      <ArrowUpRight className="h-3.5 w-3.5 text-text-muted" strokeWidth={1.75} />
                    </Button>
                  </a>
                ) : null}
                {webTerminalUrl ? (
                  <a href={webTerminalUrl} target="_blank" rel="noopener noreferrer">
                    <Button type="button" variant="outline" size="sm">
                      <Terminal className="h-3.5 w-3.5 text-brand-accent" strokeWidth={1.75} />
                      <span>Open Web Terminal</span>
                      <ArrowUpRight className="h-3.5 w-3.5 text-text-muted" strokeWidth={1.75} />
                    </Button>
                  </a>
                ) : null}
              </div>

              {overview.sftp_enabled ? (
                <div className="flex items-center justify-between gap-3 rounded-md border border-border-hairline bg-surface-inset px-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-text-primary">SFTP Endpoint</p>
                    <p className="mt-0.5 truncate font-mono text-text-secondary tabular-nums">
                      {overview.sftp_username}@{overview.sftp_host}:{overview.sftp_port}
                    </p>
                  </div>
                  <CopyButton
                    value={`${overview.sftp_username}@${overview.sftp_host}:${overview.sftp_port}`}
                    variant="ghost"
                    size="icon"
                    showLabel={false}
                    label="Copy SFTP endpoint"
                    copiedMessage="SFTP endpoint copied"
                  />
                </div>
              ) : null}
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
