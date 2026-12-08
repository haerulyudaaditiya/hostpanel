import { Megaphone, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ServiceStatusIndicator } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ApiError, api, type AdminOverview } from "@/lib/api";
import { formatBytes } from "@/lib/format";

export function AdminOverviewPage() {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [savedAnnouncement, setSavedAnnouncement] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savingBanner, setSavingBanner] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSavedMsg, setBannerSavedMsg] = useState<string | null>(null);

  const announcementId = useId();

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
      setAnnouncement(status.announcement);
      setSavedAnnouncement(status.announcement);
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

  async function saveAnnouncement(nextMessage: string) {
    setBannerError(null);
    setBannerSavedMsg(null);
    if (nextMessage.trim().length > 500) {
      setBannerError("Announcement must be 500 characters or fewer.");
      return;
    }

    setSavingBanner(true);
    try {
      const res = await api.adminUpdateAnnouncement(nextMessage);
      setAnnouncement(res.message);
      setSavedAnnouncement(res.message);
      setBannerSavedMsg(res.message ? "Announcement banner updated." : "Announcement banner cleared.");
    } catch (err) {
      setBannerError(err instanceof ApiError ? err.message : "Failed to update announcement.");
    } finally {
      setSavingBanner(false);
    }
  }

  function handleBannerSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveAnnouncement(announcement);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-text-primary">Host & Service Overview</h1>
          <p className="text-sm text-text-secondary">
            Live host telemetry, container service health, and platform counts.
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={() => void loadData(true)} disabled={refreshing}>
          <RefreshCw className={refreshing ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} strokeWidth={1.75} />
          <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
        </Button>
      </div>

      {loadError ? (
        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {loadError}
        </div>
      ) : null}

      {loading && !overview ? (
        <div className="rounded-md border border-border-hairline bg-surface p-6 font-mono text-xs text-text-muted">
          Loading host metrics and service status...
        </div>
      ) : overview ? (
        <>
          {/* Service Health */}
          <section aria-label="Service health" className="space-y-2.5">
            <h2 className="text-xs font-medium uppercase tracking-wider text-text-muted">Container Services</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <ServiceStatusIndicator label="hosting-server" status={overview.services.container} />
              <ServiceStatusIndicator label="apache2" status={overview.services.apache} />
              <ServiceStatusIndicator label="mariadb" status={overview.services.mariadb} />
            </div>
          </section>

          {/* Host Telemetry */}
          <section aria-label="Host telemetry" className="space-y-2.5">
            <h2 className="text-xs font-medium uppercase tracking-wider text-text-muted">Host Telemetry</h2>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="rounded-md border border-border-hairline bg-surface p-4">
                <p className="text-xs font-medium text-text-secondary">CPU Utilization</p>
                <p className="mt-2 text-2xl font-semibold tracking-tight text-text-primary tabular-nums">
                  {overview.host.cpu_percent.toFixed(1)}%
                </p>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-inset">
                  <div
                    className="h-full bg-text-primary transition-[width] duration-200"
                    style={{ width: `${Math.min(100, Math.max(0, overview.host.cpu_percent))}%` }}
                  />
                </div>
              </div>

              <div className="rounded-md border border-border-hairline bg-surface p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-xs font-medium text-text-secondary">Memory (RAM)</p>
                  <span className="font-mono text-xs text-text-muted tabular-nums">
                    {overview.host.ram_used_percent.toFixed(1)}%
                  </span>
                </div>
                <p className="mt-2 text-2xl font-semibold tracking-tight text-text-primary tabular-nums">
                  {formatBytes(overview.host.ram_used_bytes)}
                </p>
                <p className="mt-0.5 font-mono text-xs text-text-muted tabular-nums">
                  of {formatBytes(overview.host.ram_total_bytes)}
                </p>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-inset">
                  <div
                    className="h-full bg-text-primary transition-[width] duration-200"
                    style={{ width: `${Math.min(100, Math.max(0, overview.host.ram_used_percent))}%` }}
                  />
                </div>
              </div>

              <div className="rounded-md border border-border-hairline bg-surface p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-xs font-medium text-text-secondary">Disk Storage</p>
                  <span className="font-mono text-xs text-text-muted tabular-nums">
                    {overview.host.disk_used_percent.toFixed(1)}%
                  </span>
                </div>
                <p className="mt-2 text-2xl font-semibold tracking-tight text-text-primary tabular-nums">
                  {formatBytes(overview.host.disk_used_bytes)}
                </p>
                <p className="mt-0.5 font-mono text-xs text-text-muted tabular-nums">
                  of {formatBytes(overview.host.disk_total_bytes)}
                </p>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-inset">
                  <div
                    className="h-full bg-text-primary transition-[width] duration-200"
                    style={{ width: `${Math.min(100, Math.max(0, overview.host.disk_used_percent))}%` }}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Platform Counts */}
          <section aria-label="Platform summary" className="space-y-2.5">
            <h2 className="text-xs font-medium uppercase tracking-wider text-text-muted">Platform Summary</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-md border border-border-hairline bg-surface p-4">
                <p className="text-xs text-text-secondary">Total Users</p>
                <p className="mt-1.5 text-xl font-semibold text-text-primary tabular-nums">
                  {overview.counts.users_total}
                </p>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs tabular-nums">
                  <Link to="/admin/users?status=pending" className="text-status-pending hover:underline">
                    {overview.counts.users_pending} pending
                  </Link>
                  <span className="text-status-active">{overview.counts.users_active} active</span>
                  <span className="text-status-suspended">{overview.counts.users_suspended} suspended</span>
                </div>
              </div>

              <Link
                to="/admin/resources"
                className="rounded-md border border-border-hairline bg-surface p-4 transition-colors hover:bg-surface-raised"
              >
                <p className="text-xs text-text-secondary">Client Domains</p>
                <p className="mt-1.5 text-xl font-semibold text-text-primary tabular-nums">
                  {overview.counts.domains_total}
                </p>
                <p className="mt-2 text-xs text-text-muted">Apache VirtualHosts</p>
              </Link>

              <Link
                to="/admin/resources"
                className="rounded-md border border-border-hairline bg-surface p-4 transition-colors hover:bg-surface-raised"
              >
                <p className="text-xs text-text-secondary">MariaDB Databases</p>
                <p className="mt-1.5 text-xl font-semibold text-text-primary tabular-nums">
                  {overview.counts.databases_total}
                </p>
                <p className="mt-2 text-xs text-text-muted">Provisioned client DBs</p>
              </Link>

              <Link
                to="/admin/plans"
                className="rounded-md border border-border-hairline bg-surface p-4 transition-colors hover:bg-surface-raised"
              >
                <p className="text-xs text-text-secondary">Hosting Plans</p>
                <p className="mt-1.5 text-xl font-semibold text-text-primary tabular-nums">
                  {overview.counts.plans_total}
                </p>
                <p className="mt-2 text-xs text-text-muted">Manage tiers & quotas</p>
              </Link>
            </div>
          </section>
        </>
      ) : null}

      {/* Announcement Banner Editor */}
      <section className="rounded-md border border-border-hairline bg-surface p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-text-secondary" strokeWidth={1.75} />
            <h2 className="text-sm font-semibold text-text-primary">System Announcement Banner</h2>
          </div>
          <span className="font-mono text-xs text-text-muted tabular-nums">
            {announcement.length}/500
          </span>
        </div>
        <p className="mt-1 text-xs text-text-secondary">
          Displayed on the public landing page and client panel when non-empty.
        </p>

        <form onSubmit={handleBannerSubmit} className="mt-4 space-y-3">
          <div>
            <Label htmlFor={announcementId}>Banner Message</Label>
            <textarea
              id={announcementId}
              rows={3}
              maxLength={500}
              value={announcement}
              onChange={(e) => setAnnouncement(e.target.value)}
              placeholder="Scheduled maintenance window or service notice (leave empty to hide)..."
              disabled={savingBanner}
              className="mt-1.5 w-full rounded-md border border-input bg-surface-inset px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            />
          </div>

          {bannerError ? (
            <p role="alert" className="text-xs text-destructive">
              {bannerError}
            </p>
          ) : null}

          {bannerSavedMsg ? <p className="text-xs text-status-active">{bannerSavedMsg}</p> : null}

          <div className="flex flex-wrap items-center justify-end gap-2">
            {savedAnnouncement !== "" ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void saveAnnouncement("")}
                disabled={savingBanner}
              >
                Clear Banner
              </Button>
            ) : null}
            <Button type="submit" size="sm" disabled={savingBanner}>
              {savingBanner ? "Saving..." : "Save Announcement"}
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
