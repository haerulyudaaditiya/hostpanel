import {
  ArrowUpRight,
  Database,
  FileText,
  FolderOpen,
  Globe,
  Megaphone,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CopyButton } from "@/components/shared/copy-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { QuotaMeter, quotaPercent, quotaTone } from "@/components/ui/quota-meter";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ApiError, api, formatIDR, type PanelOverview } from "@/lib/api";
import { cn } from "@/lib/utils";

function StatCell({
  label,
  value,
  hint,
  used,
  max,
}: {
  label: string;
  value: string;
  hint: string;
  used?: number;
  max?: number;
}) {
  const percent = used !== undefined && max !== undefined ? quotaPercent(used, max) : null;
  const tone = percent !== null ? quotaTone(percent) : null;
  return (
    <div className="px-5 py-4">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-mono text-[11px] font-medium uppercase tracking-wider text-text-muted">
          {label}
        </p>
        {percent !== null && tone ? (
          <span className={cn("font-mono text-xs tabular-nums", tone.text)}>
            {percent.toFixed(0)}%
          </span>
        ) : null}
      </div>
      <p className="mt-1.5 font-mono text-xl font-semibold tracking-tight tabular-nums text-text-primary">
        {value}
      </p>
      {used !== undefined && max !== undefined ? (
        <QuotaMeter used={used} max={max} label={label} className="mt-2.5" />
      ) : null}
      <p className="mt-2 text-xs text-text-muted">{hint}</p>
    </div>
  );
}

export function PanelOverviewPage() {
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [health, setHealth] = useState<"ok" | "down" | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [data, healthResult] = await Promise.allSettled([api.panelOverview(), api.health()]);
      if (data.status === "fulfilled") setOverview(data.value);
      else throw data.reason;
      setHealth(healthResult.status === "fulfilled" ? "ok" : "down");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat overview panel.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const webTerminalUrl = overview?.web_terminal_url.trim() ?? "";
  const diskPercent = overview
    ? quotaPercent(overview.disk_used_mb, overview.plan.disk_quota_mb)
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[28px] font-semibold tracking-tight text-text-primary">Overview</h2>
          <p className="mt-1 text-sm text-text-secondary">
            Plan, kuota, dan status hosting kamu dalam satu layar.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void load(true)}
          disabled={refreshing}
        >
          <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} strokeWidth={1.75} />
          <span>{refreshing ? "Memuat..." : "Refresh"}</span>
        </Button>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load(true)}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      {loading && !overview ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid gap-4 lg:grid-cols-3">
            <SkeletonCard className="h-48 lg:col-span-2" />
            <SkeletonCard className="h-48" />
          </div>
          <SkeletonCard className="h-32" />
        </div>
      ) : overview ? (
        <>
          {overview.announcement ? (
            <div className="flex items-start gap-3 rounded-xl border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-sm text-text-primary">
              <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-status-pending" strokeWidth={1.75} />
              <p className="whitespace-pre-wrap">{overview.announcement}</p>
            </div>
          ) : null}

          <div className="grid gap-4 lg:grid-cols-3">
            <section
              aria-label="Plan aktif"
              className="surface-card relative overflow-hidden rounded-2xl p-6 lg:col-span-2"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-1/2 bg-[radial-gradient(ellipse_at_top_right,var(--brand-accent-soft),transparent_65%)]"
              />
              <div className="relative">
                <p className="font-mono text-[11px] font-medium uppercase tracking-wider text-text-muted">
                  Plan aktif
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2.5">
                  <h3 className="text-2xl font-semibold tracking-tight text-text-primary">
                    {overview.plan.name}
                  </h3>
                  <Badge tone="active">Aktif</Badge>
                </div>
                <p className="mt-1 font-mono text-sm tabular-nums text-text-secondary">
                  {formatIDR(overview.plan.price_idr)}
                </p>
                <p className="mt-4 max-w-md text-sm text-text-secondary">
                  Sisa disk{" "}
                  <span className="font-mono tabular-nums text-text-primary">
                    {Math.max(0, overview.plan.disk_quota_mb - overview.disk_used_mb).toFixed(1)} MB
                  </span>{" "}
                  dari {overview.plan.disk_quota_mb} MB.
                  {diskPercent >= 90
                    ? " Kuota hampir penuh, hapus file besar atau naikkan plan."
                    : ""}
                </p>
                <div className="mt-5 flex flex-wrap gap-2">
                  <Link to="/panel/plan">
                    <Button type="button" size="sm">Lihat Plan</Button>
                  </Link>
                  <Link to="/panel/usage">
                    <Button type="button" variant="secondary" size="sm">Lihat Usage</Button>
                  </Link>
                </div>
              </div>
            </section>

            <Card className="p-6">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-brand-accent" strokeWidth={1.75} />
                <h3 className="text-[15px] font-semibold text-text-primary">Keamanan akun</h3>
              </div>
              <dl className="mt-4 space-y-3 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-text-secondary">SFTP</dt>
                  <dd>
                    <Badge tone={overview.sftp_enabled ? "active" : "neutral"}>
                      {overview.sftp_enabled ? "Aktif" : "Nonaktif"}
                    </Badge>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-text-secondary">Domain dasar</dt>
                  <dd className="flex min-w-0 items-center gap-1">
                    <span className="truncate font-mono text-xs text-text-primary">
                      {overview.base_domain}
                    </span>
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
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-text-secondary">PHP tersedia</dt>
                  <dd className="font-mono text-xs tabular-nums text-text-primary">
                    {overview.enabled_php_versions.join(" · ")}
                  </dd>
                </div>
              </dl>
              {overview.sftp_enabled && overview.sftp_host ? (
                <p className="mt-4 truncate rounded-[10px] border border-border-hairline bg-surface-inset px-3 py-2 font-mono text-xs tabular-nums text-text-secondary">
                  {overview.sftp_username}@{overview.sftp_host}:{overview.sftp_port}
                </p>
              ) : null}
            </Card>
          </div>

          <section
            aria-label="Kuota"
            className="surface-card grid divide-y divide-border-hairline rounded-2xl sm:grid-cols-2 sm:divide-y-0 xl:grid-cols-4 xl:divide-x"
          >
            <StatCell
              label="Disk"
              value={`${overview.disk_used_mb.toFixed(1)} / ${overview.plan.disk_quota_mb} MB`}
              hint={`${Math.max(0, overview.plan.disk_quota_mb - overview.disk_used_mb).toFixed(1)} MB tersisa`}
              used={overview.disk_used_mb}
              max={overview.plan.disk_quota_mb}
            />
            <StatCell
              label="Domains"
              value={`${overview.domains_count} / ${overview.plan.max_domains}`}
              hint={`${Math.max(0, overview.plan.max_domains - overview.domains_count)} slot tersedia`}
              used={overview.domains_count}
              max={overview.plan.max_domains}
            />
            <StatCell
              label="Databases"
              value={`${overview.databases_count} / ${overview.plan.max_databases}`}
              hint={`${Math.max(0, overview.plan.max_databases - overview.databases_count)} slot tersedia`}
              used={overview.databases_count}
              max={overview.plan.max_databases}
            />
            <StatCell
              label="Maksimum upload"
              value={`${overview.plan.max_upload_mb} MB`}
              hint="Per file, sesuai plan"
            />
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-6">
              <h3 className="text-[15px] font-semibold text-text-primary">Status layanan</h3>
              <ul className="mt-4 divide-y divide-border-hairline text-sm">
                <li className="flex items-center justify-between gap-3 py-2.5">
                  <span className="font-mono text-xs text-text-secondary">Panel API</span>
                  <Badge tone={health === "ok" ? "active" : health === "down" ? "danger" : "neutral"}>
                    {health === "ok" ? "Operasional" : health === "down" ? "Tidak terjangkau" : "Memeriksa"}
                  </Badge>
                </li>
                <li className="flex items-center justify-between gap-3 py-2.5">
                  <span className="font-mono text-xs text-text-secondary">PHP-FPM</span>
                  <span className="font-mono text-xs tabular-nums text-text-primary">
                    {overview.enabled_php_versions.map((v) => `PHP ${v}`).join(" · ")}
                  </span>
                </li>
                <li className="flex items-center justify-between gap-3 py-2.5">
                  <span className="font-mono text-xs text-text-secondary">phpMyAdmin</span>
                  {overview.pma_url ? (
                    <a
                      href={overview.pma_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-brand-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                    >
                      Buka <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </a>
                  ) : (
                    <Badge tone="neutral">Tidak dikonfigurasi</Badge>
                  )}
                </li>
              </ul>
            </Card>

            <Card className="p-6">
              <h3 className="text-[15px] font-semibold text-text-primary">Aksi cepat</h3>
              <p className="mt-1 text-sm text-text-secondary">
                Langsung ke alat hosting yang paling sering dipakai.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link to="/panel/domains">
                  <Button type="button" variant="secondary" size="sm">
                    <Globe className="h-3.5 w-3.5" strokeWidth={1.75} /> Domains
                  </Button>
                </Link>
                <Link to="/panel/databases">
                  <Button type="button" variant="secondary" size="sm">
                    <Database className="h-3.5 w-3.5" strokeWidth={1.75} /> Databases
                  </Button>
                </Link>
                <Link to="/panel/files">
                  <Button type="button" variant="secondary" size="sm">
                    <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.75} /> Files
                  </Button>
                </Link>
                <Link to="/panel/logs">
                  <Button type="button" variant="secondary" size="sm">
                    <FileText className="h-3.5 w-3.5" strokeWidth={1.75} /> Logs
                  </Button>
                </Link>
                {webTerminalUrl ? (
                  <a href={webTerminalUrl} target="_blank" rel="noopener noreferrer">
                    <Button type="button" variant="outline" size="sm">
                      <Terminal className="h-3.5 w-3.5" strokeWidth={1.75} /> Web Terminal
                      <ArrowUpRight className="h-3.5 w-3.5 text-text-muted" strokeWidth={1.75} />
                    </Button>
                  </a>
                ) : null}
              </div>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
