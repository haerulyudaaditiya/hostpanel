import { ExternalLink, Megaphone, RefreshCw, Search, X } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge, UserStatusBadge } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SkeletonTableRows } from "@/components/ui/skeleton";
import { ApiError, api, type AdminResources, type User } from "@/lib/api";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

type ResourceTab = "quotas" | "domains" | "databases";

interface UserQuotaRow {
  user: User;
  domainsCount: number;
  maxDomains: number;
  domainPercent: number;
  databasesCount: number;
  maxDatabases: number;
  dbPercent: number;
  diskQuotaMb: number | null;
  peakPercent: number;
}

function clampPercent(used: number, max: number): number {
  if (max <= 0) {
    return 0;
  }
  return Math.min(100, Math.max(0, (used / max) * 100));
}

function quotaBarColor(percent: number): string {
  if (percent >= 90) {
    return "bg-status-suspended";
  }
  if (percent >= 75) {
    return "bg-status-pending";
  }
  return "bg-status-active";
}

function QuotaMeter({ used, max, percent }: { used: number; max: number; percent: number }) {
  return (
    <div className="min-w-32 space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 font-mono text-xs tabular-nums">
        <span className="text-text-primary">
          {used} / {max > 0 ? max : "-"}
        </span>
        {max > 0 ? <span className="text-text-muted">{percent.toFixed(0)}%</span> : null}
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-inset">
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-300 ease-[var(--ease-out)]",
            quotaBarColor(percent),
          )}
          style={{ width: `${max > 0 ? percent : 0}%` }}
        />
      </div>
    </div>
  );
}

export function AdminResourcesPage() {
  const reduceMotion = useReducedMotion();
  const [activeTab, setActiveTab] = useState<ResourceTab>("quotas");
  const [resources, setResources] = useState<AdminResources>({ domains: [], databases: [] });
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const [announcement, setAnnouncement] = useState("");
  const [savedAnnouncement, setSavedAnnouncement] = useState("");
  const [savingBanner, setSavingBanner] = useState(false);
  const [clearingBanner, setClearingBanner] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const searchId = useId();
  const announcementId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);

  const loadData = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const [resData, userList, status] = await Promise.all([
        api.adminResources(),
        api.adminListUsers(),
        api.publicStatus(),
      ]);
      setResources(resData);
      setUsers(userList);
      setAnnouncement(status.announcement);
      setSavedAnnouncement(status.announcement);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Failed to load global resources.";
      setError(message);
      if (silent) {
        toast.error(message);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const userQuotaRows = useMemo<UserQuotaRow[]>(() => {
    const domainCounts = new Map<number, number>();
    for (const d of resources.domains) {
      domainCounts.set(d.user_id, (domainCounts.get(d.user_id) ?? 0) + 1);
    }

    const dbCounts = new Map<number, number>();
    for (const db of resources.databases) {
      dbCounts.set(db.user_id, (dbCounts.get(db.user_id) ?? 0) + 1);
    }

    return users
      .filter((u) => u.role !== "admin")
      .map((u) => {
        const domainsCount = domainCounts.get(u.id) ?? 0;
        const databasesCount = dbCounts.get(u.id) ?? 0;
        const maxDomains = u.plan?.max_domains ?? 0;
        const maxDatabases = u.plan?.max_databases ?? 0;
        const domainPercent = clampPercent(domainsCount, maxDomains);
        const dbPercent = clampPercent(databasesCount, maxDatabases);
        const peakPercent = Math.max(domainPercent, dbPercent);

        return {
          user: u,
          domainsCount,
          maxDomains,
          domainPercent,
          databasesCount,
          maxDatabases,
          dbPercent,
          diskQuotaMb: u.plan?.disk_quota_mb ?? null,
          peakPercent,
        };
      })
      .sort((a, b) => {
        if (b.peakPercent !== a.peakPercent) {
          return b.peakPercent - a.peakPercent;
        }
        const totalDiff = b.domainsCount + b.databasesCount - (a.domainsCount + a.databasesCount);
        if (totalDiff !== 0) {
          return totalDiff;
        }
        return a.user.username.localeCompare(b.user.username);
      });
  }, [users, resources.domains, resources.databases]);

  const trimmedQuery = query.trim().toLowerCase();

  const filteredQuotas = useMemo(() => {
    if (!trimmedQuery) {
      return userQuotaRows;
    }
    return userQuotaRows.filter(
      (row) =>
        row.user.username.toLowerCase().includes(trimmedQuery) ||
        row.user.name.toLowerCase().includes(trimmedQuery) ||
        row.user.email.toLowerCase().includes(trimmedQuery) ||
        (row.user.plan?.name ?? "").toLowerCase().includes(trimmedQuery),
    );
  }, [userQuotaRows, trimmedQuery]);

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

  const tabs: { value: ResourceTab; label: string; count: number }[] = [
    { value: "quotas", label: "User Quotas", count: filteredQuotas.length },
    { value: "domains", label: "Domains", count: filteredDomains.length },
    { value: "databases", label: "Databases", count: filteredDatabases.length },
  ];

  async function saveAnnouncement(nextMessage: string, isClear: boolean) {
    setBannerError(null);
    if (nextMessage.trim().length > 500) {
      setBannerError("Announcement must be 500 characters or fewer.");
      return;
    }

    if (isClear) {
      setClearingBanner(true);
    } else {
      setSavingBanner(true);
    }
    try {
      const res = await api.adminUpdateAnnouncement(nextMessage);
      setAnnouncement(res.message);
      setSavedAnnouncement(res.message);
      toast.success(res.message ? "Announcement banner updated" : "Announcement banner cleared");
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Failed to update announcement.";
      setBannerError(message);
      toast.error(message);
    } finally {
      setSavingBanner(false);
      setClearingBanner(false);
    }
  }

  function handleBannerSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveAnnouncement(announcement, false);
  }

  const bannerUnchanged = announcement === savedAnnouncement;
  const bannerBusy = savingBanner || clearingBanner;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-text-primary">
            Resources & Announcement
          </h2>
          <p className="text-sm text-text-secondary">
            Per-user quota consumption, global domain and database inventory, and system notices.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void loadData(true)}
          disabled={loading || refreshing}
        >
          <RefreshCw
            className={cn("h-3.5 w-3.5", (loading || refreshing) && "animate-spin")}
            strokeWidth={1.75}
          />
          <span>Refresh</span>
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

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Resource view"
          className="inline-flex flex-wrap items-center rounded-lg border border-border-hairline bg-surface-inset p-1"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.value)}
                className={cn(
                  "relative inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                  active ? "text-text-primary" : "text-text-secondary hover:text-text-primary",
                )}
              >
                {active ? (
                  <m.span
                    layoutId="admin-resources-tab"
                    transition={
                      reduceMotion
                        ? { duration: 0 }
                        : { type: "spring", stiffness: 460, damping: 36 }
                    }
                    aria-hidden="true"
                    className="surface-card absolute inset-0 rounded-md"
                  />
                ) : null}
                <span className="relative z-10">{tab.label}</span>
                <span className="relative z-10 rounded bg-canvas/80 px-1.5 py-0.5 font-mono text-[10px] text-text-muted tabular-nums">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-72">
          <label htmlFor={searchId} className="sr-only">
            Filter resources
          </label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
            strokeWidth={1.75}
          />
          <Input
            ref={searchInputRef}
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by user, domain, or DB..."
            className="h-9 pl-9 pr-8 text-xs"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear filter"
              className="absolute right-2 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text-primary cursor-pointer"
            >
              <X className="h-3 w-3" strokeWidth={1.75} />
            </button>
          ) : null}
        </div>
      </div>

      {loading && users.length === 0 && resources.domains.length === 0 && resources.databases.length === 0 ? (
        <div className="surface-card overflow-hidden rounded-lg">
          <SkeletonTableRows rows={5} cols={4} />
        </div>
      ) : activeTab === "quotas" ? (
        filteredQuotas.length === 0 ? (
          <EmptyState
            icon="users"
            title={trimmedQuery ? "No matching user quotas" : "No client accounts yet"}
            description={
              trimmedQuery
                ? "Try a different username, email, or plan name."
                : "Client resource usage bars will appear here once accounts register."
            }
            action={
              trimmedQuery ? (
                <Button type="button" variant="secondary" size="sm" onClick={() => setQuery("")}>
                  Clear search
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-label="User quotas table"
            className={cn(
              "surface-card overflow-x-auto rounded-lg transition-opacity duration-150",
              refreshing && "opacity-70",
            )}
          >
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border-hairline bg-surface-inset text-xs font-medium text-text-secondary">
                  <th className="px-4 py-3">User</th>
                  <th className="px-4 py-3">Plan</th>
                  <th className="px-4 py-3">Domains Usage</th>
                  <th className="px-4 py-3">Databases Usage</th>
                  <th className="px-4 py-3 text-right">Disk Cap</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-hairline">
                {filteredQuotas.map((row) => (
                  <tr
                    key={row.user.id}
                    className="transition-colors duration-100 hover:bg-surface-hover/50"
                  >
                    <td className="px-4 py-3 align-middle">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-medium text-text-primary">
                          {row.user.username}
                        </span>
                        <UserStatusBadge status={row.user.status} />
                      </div>
                      <p className="mt-0.5 text-xs text-text-muted">{row.user.email}</p>
                    </td>
                    <td className="px-4 py-3 align-middle">
                      {row.user.plan ? (
                        <span className="inline-flex items-center rounded-md border border-border-hairline bg-surface-inset px-2 py-0.5 text-xs font-medium text-text-primary">
                          {row.user.plan.name}
                        </span>
                      ) : (
                        <span className="font-mono text-xs text-text-muted">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <QuotaMeter
                        used={row.domainsCount}
                        max={row.maxDomains}
                        percent={row.domainPercent}
                      />
                    </td>
                    <td className="px-4 py-3 align-middle">
                      <QuotaMeter
                        used={row.databasesCount}
                        max={row.maxDatabases}
                        percent={row.dbPercent}
                      />
                    </td>
                    <td className="px-4 py-3 align-middle text-right font-mono text-xs text-text-primary tabular-nums whitespace-nowrap">
                      {row.diskQuotaMb !== null ? `${row.diskQuotaMb} MB` : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : activeTab === "domains" ? (
        filteredDomains.length === 0 ? (
          <EmptyState
            icon="domains"
            title={trimmedQuery ? "No matching domains" : "No client domains yet"}
            description={
              trimmedQuery
                ? "No domains match the current filter."
                : "Provisioned Apache VirtualHosts across all users will appear here."
            }
            action={
              trimmedQuery ? (
                <Button type="button" variant="secondary" size="sm" onClick={() => setQuery("")}>
                  Clear search
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div
            tabIndex={0}
            role="region"
            aria-label="Global domains table"
            className={cn(
              "surface-card overflow-x-auto rounded-lg transition-opacity duration-150",
              refreshing && "opacity-70",
            )}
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
                {filteredDomains.map((d) => (
                  <tr
                    key={d.id}
                    className="transition-colors duration-100 hover:bg-surface-hover/50"
                  >
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-medium text-text-primary">
                          {d.full_domain}
                        </span>
                        <CopyButton
                          value={d.full_domain}
                          variant="ghost"
                          size="icon"
                          showLabel={false}
                          label={`Copy ${d.full_domain}`}
                          copiedMessage="Domain copied"
                          className="h-6 w-6"
                        />
                        <a
                          href={`https://${d.full_domain}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${d.full_domain}`}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                        </a>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-text-secondary">{d.username}</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-md border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-primary tabular-nums">
                        PHP {d.php_version}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-text-muted tabular-nums whitespace-nowrap">
                      {formatTimestamp(d.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : filteredDatabases.length === 0 ? (
        <EmptyState
          icon="databases"
          title={trimmedQuery ? "No matching databases" : "No client databases yet"}
          description={
            trimmedQuery
              ? "No databases match the current filter."
              : "Provisioned MariaDB databases across all users will appear here."
          }
          action={
            trimmedQuery ? (
              <Button type="button" variant="secondary" size="sm" onClick={() => setQuery("")}>
                Clear search
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label="Global databases table"
          className={cn(
            "surface-card overflow-x-auto rounded-lg transition-opacity duration-150",
            refreshing && "opacity-70",
          )}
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
              {filteredDatabases.map((db) => (
                <tr
                  key={db.id}
                  className="transition-colors duration-100 hover:bg-surface-hover/50"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs font-medium text-text-primary">
                        {db.db_name}
                      </span>
                      <CopyButton
                        value={db.db_name}
                        variant="ghost"
                        size="icon"
                        showLabel={false}
                        label={`Copy ${db.db_name}`}
                        copiedMessage="Database name copied"
                        className="h-6 w-6"
                      />
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-text-secondary">{db.db_user}</td>
                  <td className="px-4 py-3 font-mono text-xs text-text-secondary">
                    {db.username ?? "-"}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-text-muted tabular-nums whitespace-nowrap">
                    {formatTimestamp(db.created_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <section id="announcement" className="surface-card rounded-lg p-5 scroll-mt-20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Megaphone className="h-4 w-4 text-text-secondary" strokeWidth={1.75} />
            <h3 className="text-sm font-semibold text-text-primary">Global Announcement</h3>
            <StatusBadge
              tone={savedAnnouncement ? "pending" : "neutral"}
              label={savedAnnouncement ? "Active" : "Inactive"}
            />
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
              disabled={bannerBusy}
              className="mt-1.5 w-full rounded-md border border-input bg-surface-inset px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            />
          </div>

          {announcement.trim() !== "" ? (
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-text-muted">
                Live Preview
              </p>
              <div className="flex items-start gap-3 rounded-lg border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-sm text-text-primary">
                <Megaphone
                  className="mt-0.5 h-4 w-4 shrink-0 text-status-pending"
                  strokeWidth={1.75}
                />
                <p className="whitespace-pre-wrap">{announcement}</p>
              </div>
            </div>
          ) : null}

          {bannerError ? (
            <p role="alert" className="text-xs text-destructive">
              {bannerError}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {savedAnnouncement !== "" ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={clearingBanner}
                disabled={bannerBusy}
                onClick={() => void saveAnnouncement("", true)}
              >
                Clear Banner
              </Button>
            ) : null}
            <Button
              type="submit"
              size="sm"
              loading={savingBanner}
              disabled={bannerBusy || bannerUnchanged}
            >
              Save Announcement
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
