import {
  ArrowRight,
  Cloud,
  Database,
  Globe,
  KeyRound,
  Megaphone,
  RefreshCw,
  Terminal,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { QuotaMeter, quotaTone } from "@/components/ui/quota-meter";
import { Skeleton, SkeletonCard } from "@/components/ui/skeleton";
import { ApiError, api, type AdminOverview } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";

const HERO_ARTWORK_MASK =
  "linear-gradient(to right, transparent 0%, rgba(0,0,0,0.08) 34%, rgba(0,0,0,0.68) 64%, black 92%)";

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, value));
}

function serviceState(status: string): {
  tone: BadgeTone;
  healthy: boolean;
  optionalOff: boolean;
  label: string;
} {
  const normalized = status.trim().toLowerCase();
  if (normalized === "running" || normalized === "active") {
    return { tone: "active", healthy: true, optionalOff: false, label: "Aktif" };
  }
  if (normalized === "disabled") {
    return { tone: "neutral", healthy: false, optionalOff: true, label: "Nonaktif" };
  }
  if (
    normalized === "stopped" ||
    normalized === "inactive" ||
    normalized === "failed" ||
    normalized === "error"
  ) {
    return { tone: "danger", healthy: false, optionalOff: false, label: "Berhenti" };
  }
  return {
    tone: "pending",
    healthy: false,
    optionalOff: false,
    label: status.trim() || "Tidak diketahui",
  };
}

interface TelemetryCardProps {
  label: string;
  primaryValue: string;
  percent: number;
  detail: string;
}

function TelemetryCard({ label, primaryValue, percent, detail }: TelemetryCardProps) {
  const clamped = clampPercent(percent);
  const tone = quotaTone(clamped);

  return (
    <div className="surface-card rounded-[14px] p-5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[12.5px] font-medium text-text-secondary">{label}</p>
        <span className={cn("font-mono text-xs font-medium tabular-nums", tone.text)}>
          {clamped.toFixed(1)}%
        </span>
      </div>
      <p className="mt-2 font-mono text-[24px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">
        {primaryValue}
      </p>
      <div className="mt-3">
        <QuotaMeter used={clamped} max={100} label={label} />
      </div>
      <p className="mt-2 font-mono text-xs text-text-muted tabular-nums">{detail}</p>
    </div>
  );
}

interface ServiceRowProps {
  name: string;
  role: string;
  status: string;
  icon: LucideIcon;
}

function ServiceRow({ name, role, status, icon: Icon }: ServiceRowProps) {
  const state = serviceState(status);

  return (
    <div className="flex items-center justify-between gap-3 rounded-[10px] border border-border-hairline bg-surface-inset p-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <Icon className="h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.5} />
        <div className="min-w-0">
          <p className="truncate font-mono text-[13px] font-medium text-text-primary">{name}</p>
          <p className="truncate text-[11.5px] text-text-muted">{role}</p>
        </div>
      </div>
      <Badge tone={state.tone} pulse={state.healthy} className="shrink-0 font-mono">
        {state.label}
      </Badge>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true">
      <div className="grid gap-4 lg:grid-cols-12">
        <SkeletonCard className="min-h-[248px] rounded-[14px] lg:col-span-8" />
        <SkeletonCard className="min-h-[248px] rounded-[14px] lg:col-span-4" />
      </div>
      <div className="surface-card grid grid-cols-2 overflow-hidden rounded-[14px] lg:grid-cols-4 lg:divide-x lg:divide-border-hairline">
        <div className="space-y-2 border-b border-r border-border-hairline px-5 py-4 lg:border-b-0 lg:border-r-0">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-3 w-28" />
        </div>
        <div className="space-y-2 border-b border-border-hairline px-5 py-4 lg:border-b-0">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-3 w-24" />
        </div>
        <div className="space-y-2 border-r border-border-hairline px-5 py-4 lg:border-r-0">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-3 w-28" />
        </div>
        <div className="space-y-2 px-5 py-4">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-7 w-16" />
          <Skeleton className="h-3 w-24" />
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <SkeletonCard className="h-32 rounded-[14px]" />
        <SkeletonCard className="h-32 rounded-[14px]" />
        <SkeletonCard className="h-32 rounded-[14px]" />
      </div>
    </div>
  );
}

export function AdminOverviewPage() {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setLoadError(null);
    try {
      const [ov, status] = await Promise.all([api.adminOverview(), api.publicStatus()]);
      setOverview(ov);
      setAnnouncement(status.announcement.trim());
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : "Gagal memuat ringkasan infrastruktur.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const monitoredServices = overview
    ? [
        serviceState(overview.services.container),
        serviceState(overview.services.apache),
        serviceState(overview.services.mariadb),
        serviceState(overview.services.ssh),
        serviceState(overview.services.web_terminal),
        serviceState(overview.services.cloudflared),
      ].filter((s) => !s.optionalOff)
    : [];
  const stackServices = overview
    ? [
        serviceState(overview.services.apache),
        serviceState(overview.services.mariadb),
        serviceState(overview.services.ssh),
        serviceState(overview.services.web_terminal),
        serviceState(overview.services.cloudflared),
      ].filter((s) => !s.optionalOff)
    : [];
  const healthyCount = monitoredServices.filter((s) => s.healthy).length;
  const healthyStackCount = stackServices.filter((s) => s.healthy).length;
  const allServicesHealthy = overview !== null && healthyCount === monitoredServices.length;
  const containerState = overview ? serviceState(overview.services.container) : null;
  const pendingCount = overview?.counts.users_pending ?? 0;

  const heroBadgeTone: BadgeTone = !allServicesHealthy
    ? "danger"
    : pendingCount > 0
      ? "pending"
      : "active";
  const heroBadgeLabel = !allServicesHealthy
    ? "Perhatian Diperlukan"
    : pendingCount > 0
      ? "Antrean Persetujuan"
      : "Semua Layanan Operasional";
  const heroTitle =
    pendingCount > 0
      ? `${pendingCount} Akun Menunggu Persetujuan`
      : !allServicesHealthy
        ? "Sebagian Layanan Perlu Diperiksa"
        : "Infrastruktur Operasional";
  const heroDescription =
    pendingCount > 0
      ? "Tinjau pendaftaran baru agar akun klien segera dapat menggunakan layanan hosting."
      : !allServicesHealthy
        ? "Periksa panel layanan container di samping untuk memastikan seluruh proses kembali aktif."
        : "Seluruh container, web server, dan database berjalan normal tanpa antrean persetujuan.";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            Ringkasan Infrastruktur
          </h2>
          <p className="mt-1 text-[14px] text-text-secondary">
            Pantau kesehatan layanan container, telemetri host, dan aktivitas platform.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void loadData(true)}
          disabled={refreshing}
        >
          <RefreshCw
            className={cn("h-3.5 w-3.5", refreshing && "animate-spin")}
            strokeWidth={1.5}
          />
          <span>{refreshing ? "Memuat..." : "Muat ulang"}</span>
        </Button>
      </div>

      {loadError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{loadError}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadData(true)}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      {loading && !overview ? (
        <OverviewSkeleton />
      ) : overview ? (
        <>
          <div className="grid items-stretch gap-4 lg:grid-cols-12">
            <section className="hero-centerpiece-card relative flex h-full min-h-[248px] flex-col justify-between overflow-hidden rounded-[14px] p-6 lg:col-span-8">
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
              <div className="relative z-10 flex h-full max-w-[78%] sm:max-w-[66%] flex-1 flex-col justify-between gap-6">
                <div>
                  <Badge tone={heroBadgeTone}>{heroBadgeLabel}</Badge>
                  <h3 className="mt-3 text-[28px] sm:text-[32px] font-semibold leading-[1.1] tracking-[-0.03em] text-text-primary">
                    {heroTitle}
                  </h3>
                  <p className="mt-2 max-w-md text-[14px] leading-relaxed text-text-secondary">
                    {heroDescription}
                  </p>
                  <p className="mt-3 font-mono text-[13px] text-text-secondary tabular-nums">
                    <span>{overview.counts.users_total} pengguna</span>
                    <span className="mx-2 text-text-muted">·</span>
                    <span>{overview.counts.domains_total} domain</span>
                    <span className="mx-2 text-text-muted">·</span>
                    <span>{overview.counts.databases_total} database</span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <Link
                    to={pendingCount > 0 ? "/admin/users?status=pending" : "/admin/users"}
                    className={cn(buttonVariants({ variant: "primary" }), "h-10 px-4")}
                  >
                    <span>{pendingCount > 0 ? "Tinjau Pending" : "Kelola Pengguna"}</span>
                    <ArrowRight className="h-[15px] w-[15px]" strokeWidth={1.5} />
                  </Link>
                  <Link
                    to="/admin/plans"
                    className={cn(buttonVariants({ variant: "secondary" }), "h-10 px-4")}
                  >
                    <span>Kelola Paket</span>
                  </Link>
                </div>
              </div>
            </section>

            <section className="surface-card flex h-full flex-col justify-between rounded-[14px] p-5 lg:col-span-4">
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary">
                    Layanan Infrastruktur
                  </h3>
                  <span className="font-mono text-xs text-text-muted tabular-nums">
                    {healthyStackCount}/{stackServices.length} aktif
                  </span>
                </div>
                {containerState ? (
                  <div className="mt-2 flex items-center justify-between gap-2 text-xs text-text-muted">
                    <span className="font-mono">Container hosting-server</span>
                    <Badge tone={containerState.tone} pulse={containerState.healthy} className="font-mono text-[11px]">
                      {containerState.label}
                    </Badge>
                  </div>
                ) : null}
              </div>
              <div className="mt-3.5 space-y-2">
                <ServiceRow
                  name="apache2"
                  role="Web Server"
                  status={overview.services.apache}
                  icon={Globe}
                />
                <ServiceRow
                  name="mariadb"
                  role="Database Engine"
                  status={overview.services.mariadb}
                  icon={Database}
                />
                <ServiceRow
                  name="ssh / sftp"
                  role="Akses SFTP"
                  status={overview.services.ssh}
                  icon={KeyRound}
                />
                <ServiceRow
                  name="ttyd"
                  role="Web Terminal"
                  status={overview.services.web_terminal}
                  icon={Terminal}
                />
                <ServiceRow
                  name="cloudflared"
                  role="Cloudflare Tunnel"
                  status={overview.services.cloudflared}
                  icon={Cloud}
                />
              </div>
            </section>
          </div>

          <section
            aria-label="Ringkasan platform"
            className="surface-card grid grid-cols-2 overflow-hidden rounded-[14px] lg:grid-cols-4 lg:divide-x lg:divide-border-hairline"
          >
            <div className="border-b border-r border-border-hairline px-5 py-4 lg:border-b-0 lg:border-r-0">
              <p className="text-[12.5px] font-medium text-text-muted">Total Pengguna</p>
              <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
                {overview.counts.users_total}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12.5px] tabular-nums">
                <span className="text-text-secondary">{overview.counts.users_active} aktif</span>
                {overview.counts.users_onboarding > 0 ? (
                  <Link
                    to="/admin/users?status=onboarding"
                    className="font-medium text-[#1D4ED8] hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm dark:text-[#93C5FD]"
                  >
                    {overview.counts.users_onboarding} onboarding
                  </Link>
                ) : null}
                {pendingCount > 0 ? (
                  <Link
                    to="/admin/users?status=pending"
                    className="font-medium text-status-pending hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
                  >
                    {pendingCount} pending
                  </Link>
                ) : null}
                {overview.counts.users_suspended > 0 ? (
                  <Link
                    to="/admin/users?status=suspended"
                    className="font-medium text-destructive hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
                  >
                    {overview.counts.users_suspended} ditangguhkan
                  </Link>
                ) : null}
              </div>
            </div>

            <Link
              to="/admin/resources"
              className="border-b border-border-hairline px-5 py-4 transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-accent lg:border-b-0"
            >
              <p className="text-[12.5px] font-medium text-text-muted">Domain Klien</p>
              <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
                {overview.counts.domains_total}
              </p>
              <p className="mt-1 text-[12.5px] text-text-secondary">Apache VirtualHost</p>
            </Link>

            <Link
              to="/admin/resources"
              className="border-r border-border-hairline px-5 py-4 transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-accent lg:border-r-0"
            >
              <p className="text-[12.5px] font-medium text-text-muted">Database MariaDB</p>
              <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
                {overview.counts.databases_total}
              </p>
              <p className="mt-1 text-[12.5px] text-text-secondary">Database klien aktif</p>
            </Link>

            <Link
              to="/admin/plans"
              className="px-5 py-4 transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-brand-accent"
            >
              <p className="text-[12.5px] font-medium text-text-muted">Paket Hosting</p>
              <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
                {overview.counts.plans_total}
              </p>
              <p className="mt-1 text-[12.5px] text-text-secondary">Kelola paket & kuota</p>
            </Link>
          </section>

          <section aria-label="Telemetri host" className="space-y-3">
            <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary">
              Telemetri Host
            </h3>
            <div className="grid gap-4 md:grid-cols-3">
              <TelemetryCard
                label="CPU"
                primaryValue={`${clampPercent(overview.host.cpu_percent).toFixed(1)}%`}
                percent={overview.host.cpu_percent}
                detail="Beban agregat host"
              />
              <TelemetryCard
                label="RAM"
                primaryValue={formatBytes(overview.host.ram_used_bytes)}
                percent={overview.host.ram_used_percent}
                detail={`dari ${formatBytes(overview.host.ram_total_bytes)}`}
              />
              <TelemetryCard
                label="Disk"
                primaryValue={formatBytes(overview.host.disk_used_bytes)}
                percent={overview.host.disk_used_percent}
                detail={`dari ${formatBytes(overview.host.disk_total_bytes)}`}
              />
            </div>
          </section>

          {announcement ? (
            <section
              aria-label="Pengumuman aktif"
              className="surface-card flex flex-wrap items-start justify-between gap-4 rounded-[14px] p-5"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <Megaphone
                  className="mt-0.5 h-4 w-4 shrink-0 text-status-pending"
                  strokeWidth={1.5}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary">
                      Pengumuman Aktif
                    </h3>
                    <Badge tone="pending">Aktif</Badge>
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-text-secondary">
                    {announcement}
                  </p>
                </div>
              </div>
              <Link
                to="/admin/resources#announcement"
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                Edit Pengumuman
              </Link>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
