import {
  AlertTriangle,
  ArrowRight,
  FolderOpen,
  Megaphone,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  WelcomeLaunchpadModal,
  countLaunchpadCompletedSteps,
} from "@/components/panel/WelcomeLaunchpadModal";
import { ChangePasswordModal } from "@/components/shared/change-password-modal";
import { CopyButton } from "@/components/shared/copy-button";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusIndicator } from "@/components/shared/status-indicator";
import { Button, buttonVariants } from "@/components/ui/button";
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
import { api, formatIDR, type PanelDomain, type PanelOverview } from "@/lib/api";
import { formatApiError } from "@/lib/error-messages";
import { useAuth } from "@/lib/auth";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";

const HERO_ARTWORK_MASK =
  "linear-gradient(to right, transparent 0%, rgba(0,0,0,0.08) 34%, rgba(0,0,0,0.68) 64%, black 92%)";

function QuotaRow({
  label,
  used,
  max,
  valueLabel,
  note,
  manageTo,
  showManageLink,
}: {
  label: string;
  used: number;
  max: number;
  valueLabel: string;
  note: string;
  manageTo: string;
  showManageLink: boolean;
}) {
  const percent = quotaPercent(used, max);
  const tone = quotaTone(percent);

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-text-primary">{label}</span>
        <span className={cn("font-mono text-xs tabular-nums", tone.text)}>{valueLabel}</span>
      </div>
      <QuotaMeter used={used} max={max} label={label} />
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-text-muted tabular-nums">{note}</span>
        {showManageLink ? (
          <Link
            to={manageTo}
            className="inline-flex shrink-0 items-center gap-1 font-medium text-text-secondary transition-colors hover:text-text-primary focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
          >
            <span>Kelola</span>
            <ArrowRight className="h-3 w-3" strokeWidth={1.5} />
          </Link>
        ) : null}
      </div>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true">
      <div className="grid gap-4 lg:grid-cols-12">
        <SkeletonCard className="lg:col-span-8 min-h-[248px]" />
        <SkeletonCard className="lg:col-span-4 min-h-[248px]" />
      </div>
      <div className="surface-card grid grid-cols-2 overflow-hidden rounded-lg lg:grid-cols-4 lg:divide-x lg:divide-border-hairline">
        <div className="border-b border-r border-border-hairline px-5 py-4 lg:border-b-0 lg:border-r-0 space-y-2">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-7 w-24" />
          <Skeleton className="h-3 w-28" />
        </div>
        <div className="border-b border-border-hairline px-5 py-4 lg:border-b-0 space-y-2">
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-3 w-20" />
        </div>
        <div className="border-r border-border-hairline px-5 py-4 lg:border-r-0 space-y-2">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-3 w-24" />
        </div>
        <div className="px-5 py-4 space-y-2">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-3 w-28" />
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-12">
        <SkeletonCard className="lg:col-span-7 min-h-[256px]" />
        <SkeletonCard className="lg:col-span-5 min-h-[256px]" />
      </div>
    </div>
  );
}

export function PanelOverviewPage() {
  const { user, impersonatedBy } = useAuth();
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [domains, setDomains] = useState<PanelDomain[]>([]);
  const [apiOnline, setApiOnline] = useState<boolean>(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const welcomeCheckedUserRef = useRef<number | null>(null);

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
      setError(formatApiError(err, "Gagal memuat ringkasan akun."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (loading || !overview || !user) {
      return;
    }
    if (welcomeCheckedUserRef.current === user.id) {
      return;
    }
    welcomeCheckedUserRef.current = user.id;
    let seen = false;
    try {
      seen = window.localStorage.getItem(`hp_welcome_seen_${user.id}`) === "1";
    } catch {
      seen = false;
    }
    if (domains.length === 0 && !seen) {
      setWelcomeOpen(true);
    }
  }, [loading, overview, user, domains.length]);

  function handleCloseWelcome() {
    setWelcomeOpen(false);
    if (user) {
      try {
        window.localStorage.setItem(`hp_welcome_seen_${user.id}`, "1");
      } catch {
        // Ignore storage errors.
      }
    }
  }

  const completedSteps = overview
    ? countLaunchpadCompletedSteps(domains, overview.disk_used_bytes, overview.databases_count)
    : 4;

  const diskRemainingMb = overview
    ? Math.max(0, overview.plan.disk_quota_mb - overview.disk_used_mb)
    : 0;
  const diskPct = overview
    ? quotaPercent(overview.disk_used_mb, overview.plan.disk_quota_mb)
    : 0;
  const domainPct = overview
    ? quotaPercent(overview.domains_count, overview.plan.max_domains)
    : 0;
  const dbPct = overview
    ? quotaPercent(overview.databases_count, overview.plan.max_databases)
    : 0;
  const domainRemaining = overview
    ? Math.max(0, overview.plan.max_domains - overview.domains_count)
    : 0;
  const dbRemaining = overview
    ? Math.max(0, overview.plan.max_databases - overview.databases_count)
    : 0;
  const activeDomainsCount = domains.filter((d) => d.has_index && !d.maintenance_mode).length;
  const maintDomains = domains.filter((d) => d.maintenance_mode);
  const recentDomains = domains.slice(0, 5);
  const webTerminalUrl = overview?.web_terminal_url.trim() ?? "";
  const systemId = overview?.sftp_username || user?.username || "";

  const diskNote =
    diskPct >= 100
      ? "Kuota disk penuh"
      : diskPct >= 85
        ? `Sudah tinggi, sisa ${diskRemainingMb.toFixed(1)} MB`
        : `Sisa ${diskRemainingMb.toFixed(1)} MB tersedia`;
  const domainNote =
    domainPct >= 100 ? "Kuota domain penuh" : `Sisa ${domainRemaining} slot domain`;
  const dbNote =
    dbPct >= 100 ? "Kuota database penuh" : `Sisa ${dbRemaining} slot database`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-text-muted tabular-nums">
          {overview ? `${overview.plan.name}${overview.sftp_username ? ` · ${overview.sftp_username}` : ""}` : "\u00A0"}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {overview && completedSteps < 4 ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-11 tabular-nums sm:h-8"
              onClick={() => setWelcomeOpen(true)}
            >
              Panduan ({completedSteps}/4)
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-text-secondary"
            onClick={() => void loadData(true)}
            disabled={loading || refreshing}
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", (loading || refreshing) && "animate-spin motion-reduce:animate-none")}
              strokeWidth={1.5}
            />
            <span>{refreshing ? "Memuat..." : "Muat ulang"}</span>
          </Button>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadData(true)}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      {loading && !overview ? (
        <OverviewSkeleton />
      ) : overview ? (
        <>
          {overview.announcement ? (
            <div
              role="status"
              className="flex items-start gap-3 rounded-lg border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-sm text-text-primary"
            >
              <Megaphone className="mt-0.5 h-4 w-4 shrink-0 text-status-pending" strokeWidth={1.5} />
              <p className="whitespace-pre-wrap">{overview.announcement}</p>
            </div>
          ) : null}

          {maintDomains.length > 0 ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-sm text-text-primary"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <AlertTriangle
                  className="h-4 w-4 shrink-0 text-status-pending"
                  strokeWidth={1.5}
                />
                <span className="tabular-nums">
                  {maintDomains.length} subdomain sedang dalam mode pemeliharaan.
                </span>
              </div>
              <Link
                to={
                  maintDomains.length === 1
                    ? `/panel/domains/${maintDomains[0].id}`
                    : "/panel/domains"
                }
                className="font-medium text-brand-accent hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
              >
                Kelola
              </Link>
            </div>
          ) : null}

          {diskPct >= 85 ? (
            <div
              role={diskPct >= 100 ? "alert" : "status"}
              className={cn(
                "flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm text-text-primary",
                diskPct >= 100
                  ? "border-status-suspended/30 bg-status-suspended/10"
                  : "border-status-pending/30 bg-status-pending/10",
              )}
            >
              <span className="tabular-nums">
                {diskPct >= 100
                  ? `Kuota disk penuh (${overview.disk_used_mb.toFixed(1)}/${overview.plan.disk_quota_mb} MB). Hapus file yang tidak terpakai atau tingkatkan paket.`
                  : `Penggunaan disk sudah tinggi (${diskPct.toFixed(0)}%, tersisa ${diskRemainingMb.toFixed(1)} MB).`}
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  to="/panel/files"
                  className="font-medium text-text-primary hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
                >
                  Kelola File
                </Link>
                <Link
                  to="/panel/billing"
                  className="font-medium text-brand-accent hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
                >
                  Tingkatkan Paket
                </Link>
              </div>
            </div>
          ) : null}

          {domainPct >= 85 ? (
            <div
              role={domainPct >= 100 ? "alert" : "status"}
              className={cn(
                "flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm text-text-primary",
                domainPct >= 100
                  ? "border-status-suspended/30 bg-status-suspended/10"
                  : "border-status-pending/30 bg-status-pending/10",
              )}
            >
              <span className="tabular-nums">
                {domainPct >= 100
                  ? `Kuota domain penuh (${overview.domains_count}/${overview.plan.max_domains}). Hapus subdomain yang tidak terpakai atau tingkatkan paket.`
                  : `Penggunaan domain sudah tinggi (${overview.domains_count}/${overview.plan.max_domains}, tersisa ${domainRemaining} slot).`}
              </span>
              <Link
                to="/panel/billing"
                className="font-medium text-brand-accent hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
              >
                Tingkatkan Paket
              </Link>
            </div>
          ) : null}

          {dbPct >= 85 ? (
            <div
              role={dbPct >= 100 ? "alert" : "status"}
              className={cn(
                "flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm text-text-primary",
                dbPct >= 100
                  ? "border-status-suspended/30 bg-status-suspended/10"
                  : "border-status-pending/30 bg-status-pending/10",
              )}
            >
              <span className="tabular-nums">
                {dbPct >= 100
                  ? `Kuota database penuh (${overview.databases_count}/${overview.plan.max_databases}). Hapus database yang tidak terpakai atau tingkatkan paket.`
                  : `Penggunaan database sudah tinggi (${overview.databases_count}/${overview.plan.max_databases}, tersisa ${dbRemaining} slot).`}
              </span>
              <Link
                to="/panel/billing"
                className="font-medium text-brand-accent hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
              >
                Tingkatkan Paket
              </Link>
            </div>
          ) : null}

          {/* Row 1: Hero Plan (8) + Akses & Layanan (4) */}
          <div className="grid items-stretch gap-4 lg:grid-cols-12">
            <section className="hero-centerpiece-card relative flex h-full min-h-[248px] flex-col justify-between overflow-hidden rounded-lg p-6 lg:col-span-8">
              <img
                src="/assets/hero-overview-light.webp"
                alt=""
                aria-hidden="true"
                decoding="sync"
                className="pointer-events-none select-none absolute inset-0 h-full w-full object-cover object-right opacity-80 dark:hidden"
                style={{ maskImage: HERO_ARTWORK_MASK, WebkitMaskImage: HERO_ARTWORK_MASK }}
              />
              <img
                src="/assets/hero-overview-dark.webp"
                alt=""
                aria-hidden="true"
                decoding="sync"
                className="pointer-events-none select-none absolute inset-0 hidden h-full w-full object-cover object-right opacity-75 dark:block"
                style={{ maskImage: HERO_ARTWORK_MASK, WebkitMaskImage: HERO_ARTWORK_MASK }}
              />
              <div className="relative z-10 flex h-full max-w-lg flex-1 flex-col justify-between gap-6">
                <div>
                  <p
                    className={cn(
                      "text-xs font-medium tabular-nums",
                      diskPct >= 100
                        ? "text-status-suspended"
                        : diskPct >= 85
                          ? "text-status-pending"
                          : "text-status-active",
                    )}
                  >
                    Paket aktif ·{" "}
                    {diskPct >= 100
                      ? "Kuota penuh"
                      : diskPct >= 85
                        ? "Penggunaan tinggi"
                        : "Aktif"}
                  </p>
                  <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h3 className="text-[28px] sm:text-[32px] font-semibold leading-[1.1] tracking-[-0.03em] text-text-primary">
                      {overview.plan.name}
                    </h3>
                    <span className="font-mono text-[14px] text-text-muted tabular-nums">
                      {formatIDR(overview.plan.price_idr)}
                    </span>
                  </div>
                  <p className="mt-2.5 font-mono text-[13px] text-text-secondary tabular-nums">
                    <span>{overview.base_domain}</span>
                    <span className="mx-2 text-text-muted">·</span>
                    <span>
                      {overview.domains_count}/{overview.plan.max_domains} domain
                    </span>
                    <span className="mx-2 text-text-muted">·</span>
                    <span>
                      {overview.databases_count}/{overview.plan.max_databases} database
                    </span>
                  </p>
                  <p className="mt-2.5 font-mono text-[12.5px] text-text-muted tabular-nums">
                    {diskRemainingMb.toFixed(1)} MB tersisa dari {overview.plan.disk_quota_mb} MB
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Link
                    to="/panel/domains?create=1"
                    className={cn(buttonVariants({ variant: "primary" }), "h-10 px-4")}
                  >
                    <Plus className="h-[15px] w-[15px]" strokeWidth={1.5} />
                    <span>Buat Subdomain</span>
                  </Link>
                  <Link
                    to="/panel/files"
                    className={cn(buttonVariants({ variant: "secondary" }), "h-10 px-4")}
                  >
                    <FolderOpen className="h-[15px] w-[15px]" strokeWidth={1.5} />
                    <span>Buka File Manager</span>
                  </Link>
                </div>
              </div>
            </section>

            <section className="surface-card flex h-full flex-col justify-between rounded-lg p-5 lg:col-span-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary">
                  Akses & Layanan
                </h3>
                <span className="font-mono text-xs text-text-muted tabular-nums">
                  PHP {overview.default_php_version}
                </span>
              </div>
              <div className="mt-3.5 divide-y divide-border-hairline">
                <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-text-primary">Username</p>
                    <p className="truncate text-[11px] text-text-muted">
                      SFTP · Terminal · Awalan DB
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono text-xs text-text-primary">
                      {systemId || "-"}
                    </span>
                    {systemId ? (
                      <CopyButton
                        value={systemId}
                        variant="ghost"
                        size="icon"
                        showLabel={false}
                        label="Salin Username"
                        copiedMessage="Username disalin"
                        className="h-11 w-11 sm:h-8 sm:w-8"
                      />
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-text-primary">
                      Layanan Server
                    </p>
                    <p className="truncate font-mono text-[11px] text-text-muted tabular-nums">
                      PHP {overview.enabled_php_versions.join(" · ")}
                    </p>
                  </div>
                  <StatusIndicator
                    tone={apiOnline ? "active" : "danger"}
                    label={apiOnline ? "Operasional" : "Gangguan"}
                    mono
                    className="shrink-0"
                  />
                </div>

                <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-text-primary">Akses SFTP</p>
                    <p className="truncate text-[11px] text-text-muted">
                      {overview.sftp_enabled ? "Aktif" : "Nonaktif"}
                    </p>
                  </div>
                  <Link
                    to="/panel/settings"
                    className="inline-flex min-h-11 sm:min-h-9 shrink-0 items-center gap-1 rounded-sm text-xs font-medium text-text-secondary transition-colors [@media(hover:hover)]:hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent"
                  >
                    <span>Kelola</span>
                    <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </Link>
                </div>

                {webTerminalUrl ? (
                  <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-text-primary">Web Terminal</p>
                      <p className="truncate text-[11px] text-text-muted">Terminal di browser</p>
                    </div>
                    <Link
                      to="/panel/terminal"
                      className="inline-flex min-h-11 sm:min-h-9 shrink-0 items-center gap-1 rounded-sm text-xs font-medium text-text-secondary transition-colors [@media(hover:hover)]:hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent"
                    >
                      <span>Buka</span>
                      <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </Link>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-text-primary">
                        Keamanan Akun
                      </p>
                      <p className="truncate text-[11px] text-text-muted">Password panel</p>
                    </div>
                    <button
                      type="button"
                      disabled={impersonatedBy !== null}
                      onClick={() => setPasswordModalOpen(true)}
                      className="inline-flex min-h-11 sm:min-h-9 shrink-0 cursor-pointer items-center gap-1 rounded-sm text-xs font-medium text-text-secondary transition-colors [@media(hover:hover)]:hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span>{impersonatedBy !== null ? "Dinonaktifkan" : "Ubah"}</span>
                      <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Row 2: Single Container 4-Cell Stat Strip */}
          <section
            aria-label="Ringkasan kuota"
            className="surface-card grid grid-cols-2 overflow-hidden rounded-lg lg:grid-cols-4 lg:divide-x lg:divide-border-hairline"
          >
            <Link
              to="/panel/files"
              className="border-b border-r border-border-hairline px-5 py-4 transition-colors duration-150 [@media(hover:hover)]:hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-accent lg:border-b-0 lg:border-r-0"
            >
              <p className="text-[12.5px] font-medium text-text-muted">Disk Terpakai</p>
              <p className="mt-1.5 text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
                <span>{overview.disk_used_mb.toFixed(1)}</span>
                <span className="ml-1 text-sm font-normal text-text-muted">MB</span>
              </p>
              <p className="mt-1 font-mono text-[12.5px] text-text-secondary tabular-nums">
                {diskPct.toFixed(0)}% dari {overview.plan.disk_quota_mb} MB
              </p>
            </Link>

            <Link
              to="/panel/domains"
              className="border-b border-border-hairline px-5 py-4 transition-colors duration-150 [@media(hover:hover)]:hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-accent lg:border-b-0"
            >
              <p className="text-[12.5px] font-medium text-text-muted">Domain</p>
              <p className="mt-1.5 text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
                <span>{overview.domains_count}</span>
                <span className="ml-1 text-sm font-normal text-text-muted">
                  / {overview.plan.max_domains}
                </span>
              </p>
              <p className="mt-1 text-[12.5px] text-text-secondary tabular-nums">
                {activeDomainsCount} aktif
              </p>
            </Link>

            <Link
              to="/panel/databases"
              className="border-r border-border-hairline px-5 py-4 transition-colors duration-150 [@media(hover:hover)]:hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-accent lg:border-r-0"
            >
              <p className="text-[12.5px] font-medium text-text-muted">Database</p>
              <p className="mt-1.5 text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
                <span>{overview.databases_count}</span>
                <span className="ml-1 text-sm font-normal text-text-muted">
                  / {overview.plan.max_databases}
                </span>
              </p>
              <p className="mt-1 text-[12.5px] text-text-secondary tabular-nums">
                {!apiOnline
                  ? "Layanan server sedang bermasalah"
                  : overview.databases_count === 0
                    ? "Belum ada database MariaDB"
                    : `Total ukuran: ${overview.database_used_bytes !== null ? formatBytes(overview.database_used_bytes) : "-"}`}
              </p>
            </Link>

            <div className="px-5 py-4">
              <p className="text-[12.5px] font-medium text-text-muted">Batas Unggah</p>
              <p className="mt-1.5 text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
                <span>{overview.plan.max_upload_mb}</span>
                <span className="ml-1 text-sm font-normal text-text-muted">MB</span>
              </p>
              <p className="mt-1 text-[12.5px] text-text-secondary">Maksimal per unggahan</p>
            </div>
          </section>

          {/* Row 3: Domains Summary (7) + Penggunaan Kuota (5) */}
          <div className="grid gap-4 lg:grid-cols-12">
            <section className="surface-card rounded-lg p-5 lg:col-span-7">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary">
                  Daftar Domain
                </h3>
                <Link
                  to="/panel/domains"
                  className="inline-flex min-h-11 sm:min-h-9 items-center gap-1 rounded-sm text-xs font-medium text-text-secondary transition-colors [@media(hover:hover)]:hover:text-text-primary focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent"
                >
                  <span>Kelola semua</span>
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                </Link>
              </div>

              {recentDomains.length === 0 ? (
                <div className="mt-4">
                  <EmptyState
                    icon="domains"
                    title="Belum ada subdomain"
                    description="Buat subdomain untuk mulai menjalankan aplikasi PHP."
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
                        <TableHead className="px-2">Domain</TableHead>
                        <TableHead className="w-24 px-2 text-right">PHP</TableHead>
                        <TableHead className="w-28 px-2 text-right">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {recentDomains.map((dom) => (
                        <TableRow key={dom.id}>
                          <TableCell className="px-2 font-mono text-xs font-medium text-text-primary">
                            <Link
                              to={`/panel/domains/${dom.id}`}
                              className="hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
                            >
                              {dom.full_domain}
                            </Link>
                          </TableCell>
                          <TableCell className="px-2 text-right font-mono text-xs text-text-secondary tabular-nums whitespace-nowrap">
                            PHP {dom.php_version}
                          </TableCell>
                          <TableCell className="px-2 text-right whitespace-nowrap">
                            <StatusIndicator
                              tone={dom.maintenance_mode ? "pending" : "active"}
                              label={dom.maintenance_mode ? "Pemeliharaan" : "Aktif"}
                              className="justify-end"
                            />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </section>

            <section className="surface-card rounded-lg p-5 lg:col-span-5">
              <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary">
                Penggunaan Kuota
              </h3>
              <div className="mt-4 space-y-5">
                <QuotaRow
                  label="Disk"
                  used={overview.disk_used_mb}
                  max={overview.plan.disk_quota_mb}
                  valueLabel={`${overview.disk_used_mb.toFixed(1)} / ${overview.plan.disk_quota_mb} MB`}
                  note={diskNote}
                  manageTo="/panel/files"
                  showManageLink={diskPct >= 85}
                />
                <QuotaRow
                  label="Domain"
                  used={overview.domains_count}
                  max={overview.plan.max_domains}
                  valueLabel={`${overview.domains_count} / ${overview.plan.max_domains}`}
                  note={domainNote}
                  manageTo="/panel/domains"
                  showManageLink={domainPct >= 85}
                />
                <QuotaRow
                  label="Database"
                  used={overview.databases_count}
                  max={overview.plan.max_databases}
                  valueLabel={`${overview.databases_count} / ${overview.plan.max_databases}`}
                  note={dbNote}
                  manageTo="/panel/databases"
                  showManageLink={dbPct >= 85}
                />
              </div>
            </section>
          </div>
        </>
      ) : null}

      <WelcomeLaunchpadModal
        open={welcomeOpen}
        onClose={handleCloseWelcome}
        userName={user?.name}
        domains={domains}
        diskUsedBytes={overview?.disk_used_bytes ?? 0}
        databasesCount={overview?.databases_count ?? 0}
      />

      <ChangePasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} />
    </div>
  );
}
