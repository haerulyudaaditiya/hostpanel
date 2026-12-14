import {
  ArrowRight,
  ArrowUpRight,
  FolderOpen,
  KeyRound,
  Megaphone,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChangePasswordModal } from "@/components/shared/change-password-modal";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { DitherArtwork } from "@/components/ui/dither-artwork";
import { QuotaMeter, quotaPercent, quotaTone } from "@/components/ui/quota-meter";
import { Skeleton, SkeletonCard } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError, api, formatIDR, type PanelDomain, type PanelOverview } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

function QuotaRow({
  label,
  used,
  max,
  valueLabel,
}: {
  label: string;
  used: number;
  max: number;
  valueLabel: string;
}) {
  const percent = quotaPercent(used, max);
  const tone = quotaTone(percent);
  const note =
    percent >= 100
      ? "Kuota penuh. Hapus resource yang tidak dipakai atau hubungi admin."
      : percent >= 90
        ? `Hampir penuh (${percent.toFixed(0)}%). Pertimbangkan membersihkan file lama.`
        : percent >= 70
          ? `${percent.toFixed(0)}% terpakai.`
          : `${Math.max(0, 100 - percent).toFixed(0)}% kapasitas tersedia.`;

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-text-primary">{label}</span>
        <span className={cn("font-mono text-xs tabular-nums", tone.text)}>{valueLabel}</span>
      </div>
      <QuotaMeter used={used} max={max} label={label} />
      <p className="text-xs text-text-muted">{note}</p>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true">
      <div className="grid gap-4 lg:grid-cols-12">
        <SkeletonCard className="lg:col-span-8 h-52" />
        <SkeletonCard className="lg:col-span-4 h-52" />
      </div>
      <div className="rounded-[14px] border border-border-hairline bg-surface p-5">
        <div className="grid grid-cols-2 gap-6 lg:grid-cols-4">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-12">
        <SkeletonCard className="lg:col-span-7 h-64" />
        <SkeletonCard className="lg:col-span-5 h-64" />
      </div>
    </div>
  );
}

export function PanelOverviewPage() {
  const { user } = useAuth();
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [domains, setDomains] = useState<PanelDomain[]>([]);
  const [apiOnline, setApiOnline] = useState<boolean>(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const [ov, domList, health] = await Promise.all([
        api.panelOverview(),
        api.panelListDomains(),
        api.health().catch(() => null),
      ]);
      setOverview(ov);
      setDomains(domList);
      setApiOnline(health !== null && health.status === "ok");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat ringkasan akun.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const diskRemainingMb = overview
    ? Math.max(0, overview.plan.disk_quota_mb - overview.disk_used_mb)
    : 0;
  const diskPct = overview
    ? quotaPercent(overview.disk_used_mb, overview.plan.disk_quota_mb)
    : 0;
  const activeDomainsCount = domains.filter((d) => d.has_index).length;
  const recentDomains = domains.slice(0, 5);
  const webTerminalUrl = overview?.web_terminal_url.trim() ?? "";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[26px] font-semibold leading-tight tracking-[-0.02em] text-text-primary">
            Selamat datang, {user?.username ?? "pengguna"}
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            Kelola subdomain, kuota disk, database, dan status layanan hosting Anda.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          loading={refreshing}
          onClick={() => void loadData(true)}
          disabled={loading}
        >
          {!refreshing ? <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} /> : null}
          <span>Refresh</span>
        </Button>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadData(false)}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      {loading && !overview ? (
        <OverviewSkeleton />
      ) : overview ? (
        <>
          {overview.announcement ? (
            <div className="flex items-start gap-3 rounded-[14px] border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-sm text-text-primary">
              <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-status-pending" strokeWidth={1.5} />
              <p className="whitespace-pre-wrap">{overview.announcement}</p>
            </div>
          ) : null}

          {/* Row 1: Hero Plan (8) + Akses & Layanan (4) */}
          <div className="grid gap-4 lg:grid-cols-12">
            <section className="relative overflow-hidden rounded-[14px] border border-border-hairline bg-surface p-6 lg:col-span-8">
              <DitherArtwork
                variant="server-rack"
                className="absolute inset-y-0 right-0 hidden w-[52%] sm:block"
              />
              <div className="relative z-10 max-w-md space-y-4">
                <div>
                  <p className="text-xs font-medium text-text-muted">Paket aktif</p>
                  <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h3 className="text-2xl font-semibold tracking-tight text-text-primary">
                      {overview.plan.name}
                    </h3>
                    <span className="font-mono text-sm font-medium text-text-secondary tabular-nums">
                      {formatIDR(overview.plan.price_idr)}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-xs text-text-secondary tabular-nums">
                    {diskRemainingMb.toFixed(1)} MB tersisa dari {overview.plan.disk_quota_mb} MB
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="neutral" dot={false} className="font-mono tabular-nums">
                    {overview.domains_count}/{overview.plan.max_domains} domains
                  </Badge>
                  <Badge tone="neutral" dot={false} className="font-mono tabular-nums">
                    {overview.databases_count}/{overview.plan.max_databases} databases
                  </Badge>
                  <Badge tone="neutral" dot={false} className="font-mono">
                    {overview.base_domain}
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <Link
                    to="/panel/domains?create=1"
                    className={buttonVariants({ variant: "primary" })}
                  >
                    <Plus className="h-4 w-4" strokeWidth={1.5} />
                    <span>Buat Subdomain</span>
                  </Link>
                  <Link
                    to="/panel/files"
                    className={buttonVariants({ variant: "secondary" })}
                  >
                    <FolderOpen className="h-4 w-4" strokeWidth={1.5} />
                    <span>Buka File Manager</span>
                  </Link>
                </div>
              </div>
            </section>

            <section className="rounded-[14px] border border-border-hairline bg-surface p-5 lg:col-span-4">
              <h3 className="text-[15px] font-semibold tracking-tight text-text-primary">
                Akses & Layanan
              </h3>
              <div className="mt-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-3 rounded-[10px] border border-border-hairline bg-surface-inset p-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Server className="h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.5} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-text-primary">Panel API</p>
                      <p className="truncate font-mono text-[11px] text-text-muted">
                        PHP {overview.enabled_php_versions.join(" · ")}
                      </p>
                    </div>
                  </div>
                  <Badge tone={apiOnline ? "active" : "danger"} className="shrink-0">
                    {apiOnline ? "Online" : "Gangguan"}
                  </Badge>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-[10px] border border-border-hairline bg-surface-inset p-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <KeyRound className="h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.5} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-text-primary">SFTP Access</p>
                      <p className="truncate text-[11px] text-text-muted">
                        {overview.sftp_enabled ? "Aktif" : "Nonaktif"}
                      </p>
                    </div>
                  </div>
                  <Link
                    to="/panel/settings"
                    className={buttonVariants({ variant: "secondary", size: "sm" })}
                  >
                    Kelola
                  </Link>
                </div>

                {webTerminalUrl ? (
                  <div className="flex items-center justify-between gap-3 rounded-[10px] border border-border-hairline bg-surface-inset p-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Terminal className="h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.5} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-text-primary">Web Terminal</p>
                        <p className="truncate text-[11px] text-text-muted">Akses shell</p>
                      </div>
                    </div>
                    <a
                      href={webTerminalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={buttonVariants({ variant: "secondary", size: "sm" })}
                    >
                      <span>Buka</span>
                      <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </a>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3 rounded-[10px] border border-border-hairline bg-surface-inset p-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <ShieldCheck className="h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.5} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-text-primary">
                          Keamanan Akun
                        </p>
                        <p className="truncate text-[11px] text-text-muted">Password panel</p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setPasswordModalOpen(true)}
                    >
                      Ubah Password
                    </Button>
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Row 2: Single Container 4-Cell Stat Strip */}
          <section
            aria-label="Ringkasan kuota"
            className="grid grid-cols-2 rounded-[14px] border border-border-hairline bg-surface lg:grid-cols-4 lg:divide-x lg:divide-border-hairline"
          >
            <div className="border-b border-r border-border-hairline p-5 lg:border-b-0 lg:border-r-0">
              <p className="text-xs font-medium text-text-muted">Disk Terpakai</p>
              <p className="mt-1.5 font-mono text-[22px] font-semibold tracking-tight text-text-primary tabular-nums">
                {overview.disk_used_mb.toFixed(1)} MB
              </p>
              <p className="mt-1 font-mono text-xs text-text-secondary tabular-nums">
                {diskPct.toFixed(0)}% dari {overview.plan.disk_quota_mb} MB
              </p>
            </div>

            <div className="border-b border-border-hairline p-5 lg:border-b-0">
              <p className="text-xs font-medium text-text-muted">Domains</p>
              <p className="mt-1.5 font-mono text-[22px] font-semibold tracking-tight text-text-primary tabular-nums">
                {overview.domains_count} / {overview.plan.max_domains}
              </p>
              <p className="mt-1 text-xs text-text-secondary tabular-nums">
                {activeDomainsCount} aktif
              </p>
            </div>

            <div className="border-r border-border-hairline p-5 lg:border-r-0">
              <p className="text-xs font-medium text-text-muted">Databases</p>
              <p className="mt-1.5 font-mono text-[22px] font-semibold tracking-tight text-text-primary tabular-nums">
                {overview.databases_count} / {overview.plan.max_databases}
              </p>
              <p className="mt-1 text-xs text-text-secondary">MariaDB aktif</p>
            </div>

            <div className="p-5">
              <p className="text-xs font-medium text-text-muted">Batas Upload</p>
              <p className="mt-1.5 font-mono text-[22px] font-semibold tracking-tight text-text-primary tabular-nums">
                {overview.plan.max_upload_mb} MB
              </p>
              <p className="mt-1 text-xs text-text-secondary">Maksimum per unggahan</p>
            </div>
          </section>

          {/* Row 3: Domains Summary (7) + Penggunaan Kuota (5) */}
          <div className="grid gap-4 lg:grid-cols-12">
            <section className="rounded-[14px] border border-border-hairline bg-surface p-5 lg:col-span-7">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-[15px] font-semibold tracking-tight text-text-primary">
                  Domains aktif
                </h3>
                <Link
                  to="/panel/domains"
                  className="inline-flex items-center gap-1 text-xs font-medium text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                >
                  <span>Kelola semua</span>
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                </Link>
              </div>

              {recentDomains.length === 0 ? (
                <div className="mt-4">
                  <EmptyState
                    title="Belum ada subdomain"
                    description="Buat subdomain pertama Anda untuk mulai menjalankan aplikasi PHP."
                    action={
                      <Link
                        to="/panel/domains?create=1"
                        className={buttonVariants({ variant: "secondary", size: "sm" })}
                      >
                        <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                        <span>Buat Subdomain</span>
                      </Link>
                    }
                    className="py-8"
                  />
                </div>
              ) : (
                <div className="mt-3">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="px-2">Hostname</TableHead>
                        <TableHead className="px-2">PHP</TableHead>
                        <TableHead className="px-2 text-right">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {recentDomains.map((dom) => (
                        <TableRow key={dom.id}>
                          <TableCell className="px-2 font-mono text-xs font-medium">
                            {dom.full_domain}
                          </TableCell>
                          <TableCell className="px-2">
                            <Badge tone="neutral" dot={false} className="font-mono tabular-nums">
                              PHP {dom.php_version}
                            </Badge>
                          </TableCell>
                          <TableCell className="px-2 text-right">
                            <Badge tone={dom.has_index ? "active" : "pending"}>
                              {dom.has_index ? "Aktif" : "Tanpa index"}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </section>

            <section className="rounded-[14px] border border-border-hairline bg-surface p-5 lg:col-span-5">
              <h3 className="text-[15px] font-semibold tracking-tight text-text-primary">
                Penggunaan Kuota
              </h3>
              <div className="mt-4 space-y-5">
                <QuotaRow
                  label="Disk"
                  used={overview.disk_used_mb}
                  max={overview.plan.disk_quota_mb}
                  valueLabel={`${overview.disk_used_mb.toFixed(1)} / ${overview.plan.disk_quota_mb} MB`}
                />
                <QuotaRow
                  label="Domains"
                  used={overview.domains_count}
                  max={overview.plan.max_domains}
                  valueLabel={`${overview.domains_count} / ${overview.plan.max_domains}`}
                />
                <QuotaRow
                  label="Databases"
                  used={overview.databases_count}
                  max={overview.plan.max_databases}
                  valueLabel={`${overview.databases_count} / ${overview.plan.max_databases}`}
                />
              </div>
            </section>
          </div>
        </>
      ) : null}

      <ChangePasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} />
    </div>
  );
}
