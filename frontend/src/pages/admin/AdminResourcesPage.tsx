import { ExternalLink, Megaphone, RefreshCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusIndicator, UserStatusBadge } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QuotaMeter, quotaPercent, quotaTone } from "@/components/ui/quota-meter";
import { SegmentedControl, type SegmentedOption } from "@/components/ui/segmented-control";
import { SkeletonTableRows } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError, api, type AdminResources, type User } from "@/lib/api";
import { formatBytes, formatTimestamp } from "@/lib/format";
import { useSlashFocus } from "@/lib/use-slash-focus";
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

const TAB_OPTIONS: SegmentedOption<ResourceTab>[] = [
  { value: "quotas", label: "Kuota Pengguna" },
  { value: "domains", label: "Domain" },
  { value: "databases", label: "Database" },
];

function QuotaUsageCell({ used, max, label }: { used: number; max: number; label: string }) {
  const percent = quotaPercent(used, max);
  const tone = quotaTone(percent);

  return (
    <div className="min-w-32 space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 font-mono text-xs tabular-nums">
        <span className="text-text-primary">
          {used} / {max > 0 ? max : "-"}
        </span>
        {max > 0 ? <span className={tone.text}>{percent.toFixed(0)}%</span> : null}
      </div>
      <QuotaMeter used={used} max={max} label={label} />
    </div>
  );
}

export function AdminResourcesPage() {
  const [activeTab, setActiveTab] = useState<ResourceTab>("quotas");
  const [resources, setResources] = useState<AdminResources>({
    domains: [],
    databases: [],
    total_database_bytes: null,
  });
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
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
      setHasLoaded(true);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Gagal memuat data sumber daya.";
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
        const domainPercent = quotaPercent(domainsCount, maxDomains);
        const dbPercent = quotaPercent(databasesCount, maxDatabases);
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
        return (a.user.username ?? a.user.email).localeCompare(b.user.username ?? b.user.email);
      });
  }, [users, resources.domains, resources.databases]);

  const trimmedQuery = query.trim().toLowerCase();

  const filteredQuotas = useMemo(() => {
    if (!trimmedQuery) {
      return userQuotaRows;
    }
    return userQuotaRows.filter(
      (row) =>
        (row.user.username ?? "").toLowerCase().includes(trimmedQuery) ||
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

  async function saveAnnouncement(nextMessage: string, isClear: boolean) {
    setBannerError(null);
    if (nextMessage.trim().length > 500) {
      setBannerError("Pengumuman maksimal 500 karakter.");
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
      toast.success(res.message ? "Pengumuman global diperbarui" : "Pengumuman global dihapus");
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Gagal memperbarui pengumuman.";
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            Sumber Daya & Pengumuman
          </h2>
          <p className="mt-1 text-[14px] text-text-secondary">
            Pantau penggunaan kuota pengguna, daftar domain dan database, serta pengumuman server.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          onClick={() => void loadData(true)}
          disabled={loading || refreshing}
        >
          <RefreshCw
            className={cn("h-4 w-4", (loading || refreshing) && "animate-spin motion-reduce:animate-none")}
            strokeWidth={1.5}
          />
          <span>{refreshing ? "Memuat..." : "Muat ulang"}</span>
        </Button>
      </div>

      <section
        aria-label="Ringkasan sumber daya"
        className="surface-card grid grid-cols-1 divide-y divide-border-hairline overflow-hidden rounded-[14px] sm:grid-cols-3 sm:divide-y-0 sm:divide-x"
      >
        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">Kuota Pengguna</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {loading && !hasLoaded ? "-" : userQuotaRows.length}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">Domain Klien</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {loading && !hasLoaded ? "-" : resources.domains.length}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">Database MariaDB</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {loading && !hasLoaded ? "-" : resources.databases.length}
          </p>
          <p className="mt-1 font-mono text-[12px] text-text-muted tabular-nums">
            Total ukuran:{" "}
            {loading && !hasLoaded
              ? "-"
              : resources.total_database_bytes !== null
                ? formatBytes(resources.total_database_bytes)
                : "-"}
          </p>
        </div>
      </section>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadData(true)}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Label htmlFor={searchId} className="sr-only">
            Cari sumber daya
          </Label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
            strokeWidth={1.5}
          />
          <Input
            ref={searchInputRef}
            id={searchId}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari pengguna, domain, atau database..."
            autoComplete="off"
            className="pl-9 pr-9"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Bersihkan pencarian"
              className="absolute right-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer sm:right-2 sm:h-6 sm:w-6"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-border-hairline bg-surface-inset px-1.5 py-0.5 font-mono text-[10px] text-text-muted dark:bg-surface">
              /
            </kbd>
          )}
        </div>

        <div className="min-w-0 max-w-full overflow-x-auto pb-0.5">
          <SegmentedControl
            ariaLabel="Tampilan sumber daya"
            size="sm"
            value={activeTab}
            onChange={setActiveTab}
            options={TAB_OPTIONS}
            className="w-max"
          />
        </div>
      </div>

      {loading && users.length === 0 && resources.domains.length === 0 && resources.databases.length === 0 ? (
        <div className="surface-card overflow-hidden rounded-[14px]" aria-busy="true">
          <SkeletonTableRows rows={5} cols={5} />
        </div>
      ) : activeTab === "quotas" ? (
        filteredQuotas.length === 0 ? (
          <EmptyState
            icon="users"
            title={trimmedQuery ? "Tidak ada kuota yang cocok" : "Belum ada akun klien"}
            description={
              trimmedQuery
                ? "Coba kata kunci username, email, atau nama paket lain."
                : "Penggunaan kuota klien akan muncul di sini setelah ada akun yang terdaftar."
            }
            action={
              trimmedQuery ? (
                <Button type="button" variant="secondary" size="sm" onClick={() => setQuery("")}>
                  Bersihkan pencarian
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div
            role="region"
            aria-label="Tabel kuota pengguna"
            className={cn(
              "surface-card overflow-hidden rounded-[14px] transition-opacity duration-150",
              refreshing && "opacity-70",
            )}
          >
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Pengguna</TableHead>
                  <TableHead>Paket</TableHead>
                  <TableHead>Kuota Domain</TableHead>
                  <TableHead>Kuota Database</TableHead>
                  <TableHead data-numeric="">Batas Disk</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredQuotas.map((row) => (
                  <TableRow key={row.user.id}>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-medium text-text-primary">
                          {row.user.username ?? "Belum diatur"}
                        </span>
                        <UserStatusBadge status={row.user.status} />
                      </div>
                      <p className="mt-0.5 text-xs text-text-muted">{row.user.email}</p>
                    </TableCell>
                    <TableCell>
                      {row.user.plan ? (
                        <span className="font-mono text-xs font-medium text-text-primary">
                          {row.user.plan.name}
                        </span>
                      ) : (
                        <span className="font-mono text-xs text-text-muted">-</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <QuotaUsageCell
                        used={row.domainsCount}
                        max={row.maxDomains}
                        label={`Kuota domain ${row.user.username ?? row.user.email}`}
                      />
                    </TableCell>
                    <TableCell>
                      <QuotaUsageCell
                        used={row.databasesCount}
                        max={row.maxDatabases}
                        label={`Kuota database ${row.user.username ?? row.user.email}`}
                      />
                    </TableCell>
                    <TableCell data-numeric="" className="text-xs whitespace-nowrap">
                      {row.diskQuotaMb !== null ? `${row.diskQuotaMb} MB` : "-"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )
      ) : activeTab === "domains" ? (
        filteredDomains.length === 0 ? (
          <EmptyState
            icon="domains"
            title={trimmedQuery ? "Tidak ada domain yang cocok" : "Belum ada domain klien"}
            description={
              trimmedQuery
                ? "Tidak ada domain yang sesuai dengan kata kunci pencarian."
                : "Semua domain yang dibuat pengguna akan tampil di sini."
            }
            action={
              trimmedQuery ? (
                <Button type="button" variant="secondary" size="sm" onClick={() => setQuery("")}>
                  Bersihkan pencarian
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div
            role="region"
            aria-label="Tabel domain global"
            className={cn(
              "surface-card overflow-hidden rounded-[14px] transition-opacity duration-150",
              refreshing && "opacity-70",
            )}
          >
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Domain</TableHead>
                  <TableHead>Pemilik</TableHead>
                  <TableHead>Versi PHP</TableHead>
                  <TableHead>Dibuat</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredDomains.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-xs font-medium text-text-primary">
                          {d.full_domain}
                        </span>
                        <CopyButton
                          value={d.full_domain}
                          variant="ghost"
                          size="icon"
                          showLabel={false}
                          label={`Salin ${d.full_domain}`}
                          copiedMessage="Domain disalin"
                          className="h-11 w-11 sm:h-7 sm:w-7"
                        />
                        <a
                          href={`https://${d.full_domain}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Buka ${d.full_domain}`}
                          className="inline-flex h-11 w-11 sm:h-7 sm:w-7 items-center justify-center rounded-sm text-text-muted transition-colors hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent"
                        >
                          <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </a>
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-text-secondary">
                      {d.username}
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs text-text-secondary tabular-nums">
                      PHP {d.php_version}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-text-muted tabular-nums whitespace-nowrap">
                      {formatTimestamp(d.created_at)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )
      ) : filteredDatabases.length === 0 ? (
        <EmptyState
          icon="databases"
          title={trimmedQuery ? "Tidak ada database yang cocok" : "Belum ada database klien"}
          description={
            trimmedQuery
              ? "Tidak ada database yang sesuai dengan kata kunci pencarian."
              : "Seluruh database MariaDB milik klien akan tampil di sini."
          }
          action={
            trimmedQuery ? (
              <Button type="button" variant="secondary" size="sm" onClick={() => setQuery("")}>
                Bersihkan pencarian
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div
          role="region"
          aria-label="Tabel database global"
          className={cn(
            "surface-card overflow-hidden rounded-[14px] transition-opacity duration-150",
            refreshing && "opacity-70",
          )}
        >
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Nama Database</TableHead>
                <TableHead>Username Database</TableHead>
                <TableHead>Pemilik</TableHead>
                <TableHead data-numeric="">Ukuran</TableHead>
                <TableHead>Dibuat</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredDatabases.map((db) => (
                <TableRow key={db.id}>
                  <TableCell>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs font-medium text-text-primary">
                        {db.db_name}
                      </span>
                      <CopyButton
                        value={db.db_name}
                        variant="ghost"
                        size="icon"
                        showLabel={false}
                        label={`Salin ${db.db_name}`}
                        copiedMessage="Nama database disalin"
                        className="h-11 w-11 sm:h-7 sm:w-7"
                      />
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-text-secondary">
                    {db.db_user}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-text-secondary">
                    {db.username ?? "-"}
                  </TableCell>
                  <TableCell data-numeric="" className="whitespace-nowrap font-mono text-xs text-text-secondary tabular-nums">
                    {db.size_bytes !== null ? formatBytes(db.size_bytes) : "-"}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-text-muted tabular-nums whitespace-nowrap">
                    {formatTimestamp(db.created_at)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline px-4 py-2.5 font-mono text-[11px] tabular-nums text-text-muted">
            <span>
              {filteredDatabases.length} dari {resources.databases.length} database
            </span>
            <span>
              Total ukuran:{" "}
              {resources.total_database_bytes !== null
                ? formatBytes(resources.total_database_bytes)
                : "-"}
            </span>
          </div>
        </div>
      )}

      <section id="announcement" className="surface-card rounded-[14px] p-5 scroll-mt-20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary">
              Pengumuman Global
            </h3>
            <StatusIndicator
              tone={savedAnnouncement ? "active" : "neutral"}
              label={savedAnnouncement ? "Aktif" : "Nonaktif"}
            />
          </div>
          <span className="font-mono text-xs text-text-muted tabular-nums">
            {announcement.length}/500 karakter
          </span>
        </div>
        <p className="mt-1 text-xs text-text-secondary">
          Ditampilkan di halaman publik dan panel pengguna selama pesan diisi.
        </p>

        <form onSubmit={handleBannerSubmit} className="mt-4 space-y-3">
          <div>
            <Label htmlFor={announcementId}>Pesan Pengumuman</Label>
            <textarea
              id={announcementId}
              rows={3}
              maxLength={500}
              value={announcement}
              onChange={(e) => setAnnouncement(e.target.value)}
              placeholder="Jadwal pemeliharaan atau pemberitahuan layanan (kosongkan untuk menyembunyikan)..."
              disabled={bannerBusy}
              className="mt-1.5 w-full rounded-[10px] border border-input bg-surface-inset px-3 py-2 text-sm text-text-primary placeholder:text-text-muted transition-[border-color,background-color,box-shadow] duration-150 ease-[var(--ease-out)] hover:border-border-strong focus-visible:border-brand-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-50"
            />
          </div>

          {announcement.trim() !== "" ? (
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-text-muted">
                Pratinjau Langsung
              </p>
              <div className="flex items-start gap-3 rounded-[14px] border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-sm text-text-primary">
                <Megaphone
                  className="mt-0.5 h-4 w-4 shrink-0 text-status-pending"
                  strokeWidth={1.5}
                />
                <p className="whitespace-pre-wrap leading-relaxed">{announcement}</p>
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
                Hapus Pengumuman
              </Button>
            ) : null}
            <Button
              type="submit"
              size="sm"
              loading={savingBanner}
              disabled={bannerBusy || bannerUnchanged}
            >
              Simpan Pengumuman
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
