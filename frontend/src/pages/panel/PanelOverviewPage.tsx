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
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CopyButton } from "@/components/shared/copy-button";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { QuotaMeter, quotaPercent, quotaTone } from "@/components/ui/quota-meter";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SkeletonCard } from "@/components/ui/skeleton";
import {
  ApiError,
  api,
  formatIDR,
  type PanelDatabase,
  type PanelDomain,
  type PanelOverview,
} from "@/lib/api";
import { cn } from "@/lib/utils";

const EYEBROW =
  "font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-text-muted";
const TICKS_KEY = "hostpanel-health-ticks";

interface HealthTick {
  t: number;
  ok: boolean;
}

function readTicks(): HealthTick[] {
  try {
    const raw = sessionStorage.getItem(TICKS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as HealthTick[]).slice(-30) : [];
  } catch {
    return [];
  }
}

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
        <p className={EYEBROW}>{label}</p>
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

function parseDate(raw: string): Date | null {
  const iso = raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function PanelOverviewPage() {
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [domains, setDomains] = useState<PanelDomain[]>([]);
  const [databases, setDatabases] = useState<PanelDatabase[]>([]);
  const [ticks, setTicks] = useState<HealthTick[]>(() => readTicks());
  const [days, setDays] = useState<"7" | "14" | "30">("14");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkHealth = useCallback(async () => {
    let ok = false;
    try {
      await api.health();
      ok = true;
    } catch {
      ok = false;
    }
    setTicks((prev) => {
      const next = [...prev, { t: Date.now(), ok }].slice(-30);
      try {
        sessionStorage.setItem(TICKS_KEY, JSON.stringify(next));
      } catch {
        // session storage unavailable, ticks stay in memory
      }
      return next;
    });
    return ok;
  }, []);

  const load = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const [data, doms, dbs] = await Promise.allSettled([
          api.panelOverview(),
          api.panelListDomains(),
          api.panelListDatabases(),
        ]);
        if (data.status === "fulfilled") setOverview(data.value);
        else throw data.reason;
        if (doms.status === "fulfilled") setDomains(doms.value);
        if (dbs.status === "fulfilled") setDatabases(dbs.value.databases);
        void checkHealth();
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Gagal memuat overview panel.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [checkHealth],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    const id = window.setInterval(() => void checkHealth(), 30_000);
    return () => window.clearInterval(id);
  }, [checkHealth]);

  const activity = useMemo(() => {
    const n = Number(days);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const buckets = Array.from({ length: n }, (_, i) => {
      const d = new Date(today);
      d.setDate(d.getDate() - (n - 1 - i));
      return { date: d, count: 0 };
    });
    const start = buckets[0].date.getTime();
    for (const item of [...domains, ...databases]) {
      const d = parseDate(item.created_at);
      if (!d) continue;
      const idx = Math.floor((new Date(d).setHours(0, 0, 0, 0) - start) / 86_400_000);
      if (idx >= 0 && idx < n) buckets[idx].count += 1;
    }
    return buckets;
  }, [days, domains, databases]);

  const activityTotal = activity.reduce((sum, b) => sum + b.count, 0);
  const activityMax = Math.max(1, ...activity.map((b) => b.count));
  const lastTick = ticks[ticks.length - 1];
  const webTerminalUrl = overview?.web_terminal_url.trim() ?? "";
  const diskPercent = overview
    ? quotaPercent(overview.disk_used_mb, overview.plan.disk_quota_mb)
    : 0;
  const diskRemaining = overview
    ? Math.max(0, overview.plan.disk_quota_mb - overview.disk_used_mb)
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className={EYEBROW}>Panel · Overview</p>
          <h2 className="mt-1 text-[28px] font-semibold leading-8 tracking-tight text-text-primary">
            Overview
          </h2>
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
            <SkeletonCard className="h-56 lg:col-span-2" />
            <SkeletonCard className="h-56" />
          </div>
          <SkeletonCard className="h-32" />
          <SkeletonCard className="h-48" />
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
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className={EYEBROW}>Sisa disk · Plan {overview.plan.name}</p>
                  <Badge tone="active">Aktif</Badge>
                </div>
                <p className="mt-3 font-mono text-[40px] font-semibold leading-none tracking-tight tabular-nums text-text-primary">
                  {diskRemaining.toFixed(1)}
                  <span className="ml-2 text-base font-medium text-text-muted">MB tersisa</span>
                </p>
                <p className="mt-2 font-mono text-xs tabular-nums text-text-secondary">
                  {overview.disk_used_mb.toFixed(1)} / {overview.plan.disk_quota_mb} MB terpakai
                  {" · "}
                  {diskPercent.toFixed(0)}%{" · "}
                  {formatIDR(overview.plan.price_idr)}
                </p>
                <QuotaMeter
                  used={overview.disk_used_mb}
                  max={overview.plan.disk_quota_mb}
                  label="Kuota disk"
                  className="mt-4 h-2"
                />
                {diskPercent >= 90 ? (
                  <p className="mt-3 text-sm text-status-pending">
                    Kuota hampir penuh. Hapus file besar atau naikkan plan sebelum upload berikutnya gagal.
                  </p>
                ) : null}
                <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-border-hairline pt-4 text-sm sm:grid-cols-4">
                  {[
                    ["Domains", `${overview.domains_count} / ${overview.plan.max_domains}`],
                    ["Databases", `${overview.databases_count} / ${overview.plan.max_databases}`],
                    ["Maks. upload", `${overview.plan.max_upload_mb} MB`],
                    ["PHP default", overview.default_php_version],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className={EYEBROW}>{label}</dt>
                      <dd className="mt-1 font-mono text-sm tabular-nums text-text-primary">{value}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-5 flex flex-wrap gap-2">
                  <Link to="/panel/plan" className={buttonVariants({ size: "sm" })}>
                    Lihat Plan
                  </Link>
                  <Link to="/panel/usage" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                    Lihat Usage
                  </Link>
                </div>
              </div>
            </section>

            <Card className="rounded-2xl p-6">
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
                    <span className="truncate rounded-md border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-primary">
                      {overview.base_domain}
                    </span>
                    <CopyButton
                      value={overview.base_domain}
                      variant="ghost"
                      size="icon"
                      showLabel={false}
                      label="Salin domain dasar"
                      copiedMessage="Domain dasar disalin"
                      className="h-10 w-10"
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
              hint={`${diskRemaining.toFixed(1)} MB tersisa`}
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

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="rounded-2xl p-6 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className={EYEBROW}>Aktivitas resource</p>
                  <h3 className="mt-1 text-[15px] font-semibold text-text-primary">
                    Domain & database dibuat
                  </h3>
                </div>
                <SegmentedControl
                  ariaLabel="Rentang aktivitas"
                  size="sm"
                  mono
                  value={days}
                  onChange={setDays}
                  options={[
                    { value: "7", label: "7 hari" },
                    { value: "14", label: "14 hari" },
                    { value: "30", label: "30 hari" },
                  ]}
                />
              </div>
              <p className="mt-2 font-mono text-xs tabular-nums text-text-secondary">
                {activityTotal} resource dibuat dalam {days} hari terakhir
              </p>
              <div
                className="mt-5 flex h-28 items-end gap-1"
                role="img"
                aria-label={`${activityTotal} domain dan database dibuat dalam ${days} hari terakhir`}
              >
                {activity.map((bucket) => (
                  <div
                    key={bucket.date.toISOString()}
                    title={`${bucket.date.toLocaleDateString("id-ID", { day: "numeric", month: "short" })}: ${bucket.count}`}
                    className={cn(
                      "min-w-0 flex-1 rounded-t-sm",
                      bucket.count > 0 ? "bg-brand-accent" : "bg-surface-inset",
                    )}
                    style={{ height: `${Math.max(4, (bucket.count / activityMax) * 100)}%` }}
                  />
                ))}
              </div>
              <div className="mt-2 flex justify-between font-mono text-[11px] tabular-nums text-text-muted">
                <span>
                  {activity[0].date.toLocaleDateString("id-ID", { day: "numeric", month: "short" })}
                </span>
                <span>Hari ini</span>
              </div>
              {activityTotal === 0 ? (
                <p className="mt-3 text-xs text-text-muted">
                  Belum ada resource baru pada rentang ini. Data dihitung dari tanggal pembuatan domain dan database kamu.
                </p>
              ) : null}
            </Card>

            <Card className="rounded-2xl p-6">
              <p className={EYEBROW}>Status layanan</p>
              <ul className="mt-3 divide-y divide-border-hairline text-sm">
                <li className="py-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-mono text-xs text-text-secondary">Panel API</span>
                    <Badge tone={lastTick ? (lastTick.ok ? "active" : "danger") : "neutral"}>
                      {lastTick ? (lastTick.ok ? "Operasional" : "Tidak terjangkau") : "Memeriksa"}
                    </Badge>
                  </div>
                  <div
                    className="mt-2.5 flex gap-[3px]"
                    role="img"
                    aria-label={`Hasil ${ticks.length} pemeriksaan health terakhir di sesi ini`}
                  >
                    {ticks.length === 0 ? (
                      <span className="h-4 w-1 rounded-sm bg-surface-inset" />
                    ) : (
                      ticks.map((tick) => (
                        <span
                          key={tick.t}
                          title={`${new Date(tick.t).toLocaleTimeString("id-ID")} · ${tick.ok ? "ok" : "gagal"}`}
                          className={cn(
                            "h-4 w-1 rounded-sm",
                            tick.ok ? "bg-status-active" : "bg-status-suspended",
                          )}
                        />
                      ))
                    )}
                  </div>
                  <p className="mt-1.5 font-mono text-[11px] tabular-nums text-text-muted">
                    {ticks.length} pemeriksaan sesi ini · tiap 30 detik
                  </p>
                </li>
                <li className="flex items-center justify-between gap-3 py-3">
                  <span className="font-mono text-xs text-text-secondary">PHP-FPM</span>
                  <span className="font-mono text-xs tabular-nums text-text-primary">
                    {overview.enabled_php_versions.map((v) => `PHP ${v}`).join(" · ")}
                  </span>
                </li>
                <li className="flex items-center justify-between gap-3 py-3">
                  <span className="font-mono text-xs text-text-secondary">phpMyAdmin</span>
                  {overview.pma_url ? (
                    <a
                      href={overview.pma_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded text-xs font-medium text-brand-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Buka <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </a>
                  ) : (
                    <Badge tone="neutral">Tidak dikonfigurasi</Badge>
                  )}
                </li>
              </ul>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="rounded-2xl p-6 lg:col-span-2">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className={EYEBROW}>Penggunaan</p>
                  <h3 className="mt-1 text-[15px] font-semibold text-text-primary">Domain kamu</h3>
                </div>
                <Link
                  to="/panel/domains"
                  className="inline-flex items-center gap-1 rounded text-xs font-medium text-brand-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Semua domain <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                </Link>
              </div>
              {domains.length === 0 ? (
                <p className="mt-4 text-sm text-text-secondary">
                  Belum ada domain. Buat subdomain pertama untuk mulai hosting.
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-border-hairline">
                  {domains.slice(0, 5).map((domain) => (
                    <li key={domain.id} className="flex flex-wrap items-center gap-3 py-3">
                      <span className="min-w-0 flex-1 truncate rounded-md border border-border-hairline bg-surface-inset px-2 py-1 font-mono text-xs text-text-primary">
                        {domain.full_domain}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-text-secondary">
                        PHP {domain.php_version}
                      </span>
                      <Badge tone={domain.has_index ? "active" : "pending"}>
                        {domain.has_index ? "Aktif" : "Tanpa index"}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4 space-y-3 border-t border-border-hairline pt-4">
                {[
                  ["Disk", overview.disk_used_mb, overview.plan.disk_quota_mb, `${overview.disk_used_mb.toFixed(1)} / ${overview.plan.disk_quota_mb} MB`],
                  ["Domains", overview.domains_count, overview.plan.max_domains, `${overview.domains_count} / ${overview.plan.max_domains}`],
                  ["Databases", overview.databases_count, overview.plan.max_databases, `${overview.databases_count} / ${overview.plan.max_databases}`],
                ].map(([label, used, max, text]) => (
                  <div key={label as string} className="grid grid-cols-[88px_1fr_110px] items-center gap-3">
                    <span className={EYEBROW}>{label}</span>
                    <QuotaMeter used={used as number} max={max as number} label={`Kuota ${label}`} />
                    <span className="text-right font-mono text-xs tabular-nums text-text-secondary">
                      {text}
                    </span>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="rounded-2xl p-6">
              <p className={EYEBROW}>Aksi cepat</p>
              <h3 className="mt-1 text-[15px] font-semibold text-text-primary">Alat hosting</h3>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link to="/panel/domains" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  <Globe className="h-3.5 w-3.5" strokeWidth={1.75} /> Domains
                </Link>
                <Link to="/panel/databases" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  <Database className="h-3.5 w-3.5" strokeWidth={1.75} /> Databases
                </Link>
                <Link to="/panel/files" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.75} /> Files
                </Link>
                <Link to="/panel/logs" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  <FileText className="h-3.5 w-3.5" strokeWidth={1.75} /> Logs
                </Link>
                {webTerminalUrl ? (
                  <a href={webTerminalUrl} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>
                    <Terminal className="h-3.5 w-3.5" strokeWidth={1.75} /> Web Terminal
                    <ArrowUpRight className="h-3.5 w-3.5 text-text-muted" strokeWidth={1.75} />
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
