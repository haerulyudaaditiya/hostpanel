import { ArrowRight, Megaphone, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { StatusBadge, type StatusTone } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { SkeletonCard } from "@/components/ui/skeleton";
import { ApiError, api, type AdminOverview } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, value));
}

function usageTone(percent: number): { bar: string; text: string } {
  if (percent >= 90) {
    return { bar: "bg-status-suspended", text: "text-status-suspended" };
  }
  if (percent >= 75) {
    return { bar: "bg-status-pending", text: "text-status-pending" };
  }
  return { bar: "bg-status-active", text: "text-status-active" };
}

function serviceTone(status: string): { tone: StatusTone; healthy: boolean } {
  const normalized = status.trim().toLowerCase();
  if (normalized === "running" || normalized === "active") {
    return { tone: "active", healthy: true };
  }
  if (
    normalized === "stopped" ||
    normalized === "inactive" ||
    normalized === "failed" ||
    normalized === "error"
  ) {
    return { tone: "danger", healthy: false };
  }
  return { tone: "pending", healthy: false };
}

interface TelemetryCardProps {
  label: string;
  primaryValue: string;
  percent: number;
  detail: string;
}

function TelemetryCard({ label, primaryValue, percent, detail }: TelemetryCardProps) {
  const clamped = clampPercent(percent);
  const tone = usageTone(clamped);

  return (
    <div className="surface-card rounded-lg p-5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-medium text-text-secondary">{label}</p>
        <span className={cn("font-mono text-xs font-medium tabular-nums", tone.text)}>
          {clamped.toFixed(1)}%
        </span>
      </div>
      <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-text-primary tabular-nums">
        {primaryValue}
      </p>
      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-inset">
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-300 ease-[var(--ease-out)]",
            tone.bar,
          )}
          style={{ width: `${clamped}%` }}
        />
      </div>
      <p className="mt-2 font-mono text-xs text-text-muted tabular-nums">{detail}</p>
    </div>
  );
}

interface ServiceCardProps {
  name: string;
  role: string;
  status: string;
}

function ServiceCard({ name, role, status }: ServiceCardProps) {
  const state = serviceTone(status);
  return (
    <div className="surface-card flex items-center justify-between gap-3 rounded-lg px-4 py-3.5">
      <div className="min-w-0">
        <p className="truncate font-mono text-xs font-medium text-text-primary">{name}</p>
        <p className="mt-0.5 text-xs text-text-muted">{role}</p>
      </div>
      <StatusBadge tone={state.tone} label={status} pulse={state.healthy} className="font-mono shrink-0" />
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
      setLoadError(err instanceof ApiError ? err.message : "Failed to load admin overview.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-text-primary">
            Host & Service Overview
          </h2>
          <p className="text-sm text-text-secondary">
            Live host telemetry, container service health, and platform counts.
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
            strokeWidth={1.75}
          />
          <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
        </Button>
      </div>

      {loadError ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {loadError}
        </div>
      ) : null}

      {loading && !overview ? (
        <div className="space-y-6" aria-busy="true">
          <div className="grid gap-3 sm:grid-cols-3">
            <SkeletonCard className="h-20" />
            <SkeletonCard className="h-20" />
            <SkeletonCard className="h-20" />
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SkeletonCard className="h-28" />
            <SkeletonCard className="h-28" />
            <SkeletonCard className="h-28" />
            <SkeletonCard className="h-28" />
          </div>
        </div>
      ) : overview ? (
        <>
          {overview.counts.users_pending > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-pending/30 bg-status-pending/10 px-4 py-3">
              <div className="flex items-center gap-2.5 text-sm text-text-primary">
                <span className="h-2 w-2 rounded-full bg-status-pending shrink-0" aria-hidden="true" />
                <span>
                  <span className="font-mono font-semibold tabular-nums">
                    {overview.counts.users_pending}
                  </span>{" "}
                  pending account{overview.counts.users_pending === 1 ? "" : "s"} awaiting approval.
                </span>
              </div>
              <Link to="/admin/users?status=pending">
                <Button type="button" size="sm">
                  <span>Review Pending Users</span>
                  <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                </Button>
              </Link>
            </div>
          ) : null}

          <section aria-label="Service health" className="space-y-2.5">
            <h3 className="text-xs font-medium uppercase tracking-wider text-text-muted">
              Container Services
            </h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <ServiceCard
                name="hosting-server"
                role="LXD Container"
                status={overview.services.container}
              />
              <ServiceCard
                name="apache2"
                role="Web Server"
                status={overview.services.apache}
              />
              <ServiceCard
                name="mariadb"
                role="Database Engine"
                status={overview.services.mariadb}
              />
            </div>
          </section>

          <section aria-label="Host telemetry" className="space-y-2.5">
            <h3 className="text-xs font-medium uppercase tracking-wider text-text-muted">
              Host Telemetry
            </h3>
            <div className="grid gap-4 md:grid-cols-3">
              <TelemetryCard
                label="CPU Utilization"
                primaryValue={`${clampPercent(overview.host.cpu_percent).toFixed(1)}%`}
                percent={overview.host.cpu_percent}
                detail="Aggregate host load"
              />
              <TelemetryCard
                label="Memory (RAM)"
                primaryValue={formatBytes(overview.host.ram_used_bytes)}
                percent={overview.host.ram_used_percent}
                detail={`of ${formatBytes(overview.host.ram_total_bytes)}`}
              />
              <TelemetryCard
                label="Disk Storage"
                primaryValue={formatBytes(overview.host.disk_used_bytes)}
                percent={overview.host.disk_used_percent}
                detail={`of ${formatBytes(overview.host.disk_total_bytes)}`}
              />
            </div>
          </section>

          <section aria-label="Platform summary" className="space-y-2.5">
            <h3 className="text-xs font-medium uppercase tracking-wider text-text-muted">
              Platform Summary
            </h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="surface-card rounded-lg p-5">
                <p className="text-xs font-medium text-text-secondary">Total Users</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-text-primary tabular-nums">
                  {overview.counts.users_total}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs tabular-nums">
                  <Link
                    to="/admin/users?status=pending"
                    className="text-status-pending hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                  >
                    {overview.counts.users_pending} pending
                  </Link>
                  <span className="text-status-active">{overview.counts.users_active} active</span>
                  <span className="text-status-suspended">
                    {overview.counts.users_suspended} suspended
                  </span>
                </div>
              </div>

              <Link
                to="/admin/resources"
                className="surface-card rounded-lg p-5 transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <p className="text-xs font-medium text-text-secondary">Client Domains</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-text-primary tabular-nums">
                  {overview.counts.domains_total}
                </p>
                <p className="mt-2.5 text-xs text-text-muted">Apache VirtualHosts</p>
              </Link>

              <Link
                to="/admin/resources"
                className="surface-card rounded-lg p-5 transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <p className="text-xs font-medium text-text-secondary">MariaDB Databases</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-text-primary tabular-nums">
                  {overview.counts.databases_total}
                </p>
                <p className="mt-2.5 text-xs text-text-muted">Provisioned client DBs</p>
              </Link>

              <Link
                to="/admin/plans"
                className="surface-card rounded-lg p-5 transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <p className="text-xs font-medium text-text-secondary">Hosting Plans</p>
                <p className="mt-2 font-mono text-2xl font-semibold text-text-primary tabular-nums">
                  {overview.counts.plans_total}
                </p>
                <p className="mt-2.5 text-xs text-text-muted">Manage tiers & quotas</p>
              </Link>
            </div>
          </section>

          {announcement ? (
            <section
              aria-label="Active announcement"
              className="surface-card flex flex-wrap items-start justify-between gap-4 rounded-lg px-5 py-4"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <Megaphone
                  className="mt-0.5 h-4 w-4 shrink-0 text-status-pending"
                  strokeWidth={1.75}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-xs font-medium uppercase tracking-wider text-text-muted">
                      Active Announcement
                    </h3>
                    <StatusBadge tone="pending" label="Live" />
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-text-primary">
                    {announcement}
                  </p>
                </div>
              </div>
              <Link to="/admin/resources#announcement">
                <Button type="button" variant="secondary" size="sm">
                  Edit Announcement
                </Button>
              </Link>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
