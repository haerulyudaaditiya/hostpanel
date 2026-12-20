import {
  ExternalLink,
  FolderOpen,
  Loader2,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { EmptyState } from "@/components/shared/empty-state";
import { Modal } from "@/components/shared/modal";
import { StatusIndicator } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
} from "@/components/ui/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QuotaMeter, quotaPercent } from "@/components/ui/quota-meter";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SkeletonTableRows } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError, api, type PanelDomain, type PanelOverview } from "@/lib/api";
import { formatTimestamp } from "@/lib/format";
import { useSlashFocus } from "@/lib/use-slash-focus";

type StatusFilter = "all" | "active" | "no_index";

const SUBDOMAIN_RE = /^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$/;
const RESERVED_SUBDOMAINS = new Set([
  "www",
  "pma",
  "phpmyadmin",
  "admin",
  "panel",
  "api",
  "mail",
  "ftp",
  "sftp",
]);

const STATUS_FILTER_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "Semua" },
  { value: "active", label: "Aktif" },
  { value: "no_index", label: "Tanpa index" },
];

export function PanelDomainsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [domains, setDomains] = useState<PanelDomain[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyDomainIds, setBusyDomainIds] = useState<Set<number>>(() => new Set());
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const [createOpen, setCreateOpen] = useState(false);
  const [subdomain, setSubdomain] = useState("");
  const [phpVersion, setPhpVersion] = useState("8.3");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [deleteOptionsTarget, setDeleteOptionsTarget] = useState<PanelDomain | null>(null);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [confirmPurgeTarget, setConfirmPurgeTarget] = useState<PanelDomain | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const subdomainId = useId();
  const phpVersionLabelId = useId();
  const searchId = useId();
  const deleteFilesId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const closedRowMenuByPointerRef = useRef(false);
  const pendingDeleteRef = useRef(false);
  useSlashFocus(searchInputRef);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
    }
    setError(null);
    try {
      const [ov, doms] = await Promise.all([api.panelOverview(), api.panelListDomains()]);
      setOverview(ov);
      setDomains(doms);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat daftar domain.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (loading || searchParams.get("create") !== "1") {
      return;
    }
    const maxAllowed = overview?.plan.max_domains ?? 0;
    if (overview !== null && domains.length < maxAllowed) {
      setSubdomain("");
      setPhpVersion(overview.default_php_version ?? overview.enabled_php_versions[0] ?? "8.3");
      setCreateError(null);
      setCreateOpen(true);
    } else if (overview !== null && domains.length >= maxAllowed) {
      toast.error("Kuota domain penuh. Hapus subdomain atau tingkatkan paket.");
    }
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    setSearchParams(next, { replace: true });
  }, [loading, overview, domains.length, searchParams, setSearchParams]);

  const phpVersions = overview?.enabled_php_versions ?? ["8.2", "8.3", "8.4"];
  const maxDomains = overview?.plan.max_domains ?? 0;
  const domainPct = overview ? quotaPercent(domains.length, maxDomains) : 0;
  const atQuota = overview !== null && domains.length >= maxDomains;
  const nearQuota = overview !== null && !atQuota && domainPct >= 90;
  const baseDomain = overview?.base_domain ?? "hostp.my.id";
  const activeCount = domains.filter((d) => d.has_index).length;
  const noIndexCount = domains.length - activeCount;
  const phpInUse = useMemo(
    () => [...new Set(domains.map((d) => d.php_version))].sort(),
    [domains],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return domains.filter((dom) => {
      if (statusFilter === "active" && !dom.has_index) return false;
      if (statusFilter === "no_index" && dom.has_index) return false;
      if (!q) return true;
      const statusText = dom.has_index ? "aktif" : "tanpa index";
      return (
        dom.full_domain.toLowerCase().includes(q) ||
        dom.subdomain.toLowerCase().includes(q) ||
        dom.php_version.includes(q) ||
        statusText.includes(q)
      );
    });
  }, [domains, query, statusFilter]);

  function clearCreateParam() {
    if (searchParams.get("create")) {
      const next = new URLSearchParams(searchParams);
      next.delete("create");
      setSearchParams(next, { replace: true });
    }
  }

  function openCreate() {
    setSubdomain("");
    setPhpVersion(overview?.default_php_version ?? phpVersions[0] ?? "8.3");
    setCreateError(null);
    setCreateOpen(true);
  }

  function closeCreate() {
    setCreateOpen(false);
    clearCreateParam();
  }

  function validateSubdomain(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return "Subdomain wajib diisi.";
    if (trimmed.includes(".")) return "Subdomain tidak boleh mengandung titik.";
    if (!SUBDOMAIN_RE.test(trimmed)) {
      return "Gunakan 1-32 huruf kecil, angka, atau tanda hubung, tidak diawali atau diakhiri tanda hubung.";
    }
    if (RESERVED_SUBDOMAINS.has(trimmed)) {
      return `Subdomain "${trimmed}" dicadangkan sistem.`;
    }
    return null;
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationErr = validateSubdomain(subdomain);
    if (validationErr) {
      setCreateError(validationErr);
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const created = await api.panelCreateDomain({
        subdomain: subdomain.trim(),
        php_version: phpVersion,
      });
      closeCreate();
      toast.success(`${created.full_domain} dibuat dengan PHP ${created.php_version}`);
      await loadData(true);
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Gagal membuat subdomain.");
    } finally {
      setCreating(false);
    }
  }

  async function handleSwitchPHP(domain: PanelDomain, nextVersion: string) {
    if (domain.php_version === nextVersion || busyDomainIds.has(domain.id)) return;
    const previousVersion = domain.php_version;
    setBusyDomainIds((prev) => {
      const next = new Set(prev);
      next.add(domain.id);
      return next;
    });
    setError(null);
    setDomains((prev) =>
      prev.map((item) => (item.id === domain.id ? { ...item, php_version: nextVersion } : item)),
    );
    try {
      const updated = await api.panelSwitchDomainPHP(domain.id, nextVersion);
      setDomains((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(`${updated.full_domain} sekarang PHP ${updated.php_version}`);
    } catch (err) {
      setDomains((prev) =>
        prev.map((item) =>
          item.id === domain.id ? { ...item, php_version: previousVersion } : item,
        ),
      );
      const message = err instanceof ApiError ? err.message : "Gagal mengganti versi PHP.";
      setError(message);
      toast.error(message);
    } finally {
      setBusyDomainIds((prev) => {
        const next = new Set(prev);
        next.delete(domain.id);
        return next;
      });
    }
  }

  function openDeleteFlow(domain: PanelDomain) {
    pendingDeleteRef.current = true;
    setDeleteError(null);
    setDeleteFiles(false);
    setDeleteOptionsTarget(domain);
  }

  async function executeDelete(domain: PanelDomain, purgeFiles: boolean) {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.panelDeleteDomain(domain.id, purgeFiles);
      setDeleteOptionsTarget(null);
      setConfirmPurgeTarget(null);
      toast.success(
        purgeFiles
          ? `${domain.full_domain} dan file terkait dihapus`
          : `VirtualHost ${domain.full_domain} dihapus, file tetap tersimpan`,
      );
      await loadData(true);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Gagal menghapus domain.");
    } finally {
      setDeleting(false);
    }
  }

  function handleDeleteOptionSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!deleteOptionsTarget) return;
    if (deleteFiles) {
      const target = deleteOptionsTarget;
      setDeleteOptionsTarget(null);
      setDeleteError(null);
      setConfirmPurgeTarget(target);
      return;
    }
    void executeDelete(deleteOptionsTarget, false);
  }

  const remainingSlots = Math.max(0, maxDomains - domains.length);
  const quotaHint = !overview
    ? "Memuat kuota..."
    : atQuota
      ? "Kuota penuh, hapus subdomain atau ubah paket"
      : nearQuota
        ? `Hampir penuh, sisa ${remainingSlots} slot`
        : domainPct >= 70
          ? `Tersisa ${remainingSlots} slot dari paket ${overview.plan.name}`
          : `${remainingSlots} slot tersedia`;

  const hasActiveFilter = query.trim() !== "" || statusFilter !== "all";

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            Domain
          </h2>
          <p className="mt-1 text-[14px] text-text-secondary">
            Kelola subdomain, versi PHP per VirtualHost, dan status document root Anda.
          </p>
        </div>
        <Button type="button" onClick={openCreate} disabled={loading || atQuota}>
          <Plus className="h-4 w-4" strokeWidth={1.5} />
          <span>Buat Subdomain</span>
        </Button>
      </div>

      {/* Quota Warning / Full Banner */}
      {atQuota ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-status-suspended/30 bg-status-suspended/10 px-4 py-3 text-sm text-text-primary"
        >
          <span className="tabular-nums">
            Kuota domain penuh ({domains.length}/{maxDomains}). Hapus subdomain yang tidak terpakai
            atau tingkatkan paket hosting Anda.
          </span>
          <Link
            to="/panel/settings"
            className="font-medium text-brand-accent hover:underline focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
          >
            Lihat Paket
          </Link>
        </div>
      ) : nearQuota ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-sm text-text-primary"
        >
          <span className="tabular-nums">
            Kuota domain hampir penuh ({domains.length}/{maxDomains}). Tersisa {remainingSlots} slot
            subdomain.
          </span>
          <Link
            to="/panel/settings"
            className="font-medium text-brand-accent hover:underline focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
          >
            Lihat Paket
          </Link>
        </div>
      ) : null}

      {/* Error State */}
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

      {/* 4-Cell Stat Strip */}
      <section
        aria-label="Ringkasan domain"
        className="surface-card grid grid-cols-2 rounded-[14px] lg:grid-cols-4 lg:divide-x lg:divide-border-hairline"
      >
        <div className="border-b border-r border-border-hairline px-5 py-4 lg:border-b-0 lg:border-r-0">
          <p className="text-[12.5px] font-medium text-text-muted">Total Domain</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            <span>{overview ? domains.length : "-"}</span>
            {overview ? (
              <span className="ml-1 text-sm font-normal text-text-muted">/ {maxDomains}</span>
            ) : null}
          </p>
          {overview ? (
            <QuotaMeter
              used={domains.length}
              max={maxDomains}
              label="Kuota domain"
              className="mt-2.5"
            />
          ) : null}
          <p className="mt-1.5 text-[12.5px] text-text-secondary tabular-nums">{quotaHint}</p>
        </div>

        <div className="border-b border-border-hairline px-5 py-4 lg:border-b-0">
          <p className="text-[12.5px] font-medium text-text-muted">Aktif</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {overview ? activeCount : "-"}
          </p>
          <p className="mt-1 text-[12.5px] text-text-secondary">index.html atau index.php siap</p>
        </div>

        <div className="border-r border-border-hairline px-5 py-4 lg:border-r-0">
          <p className="text-[12.5px] font-medium text-text-muted">Tanpa index</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {overview ? noIndexCount : "-"}
          </p>
          <p className="mt-1 text-[12.5px] text-text-secondary">Perlu file di public_html</p>
        </div>

        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">PHP digunakan</p>
          <p className="mt-1.5 truncate font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {phpInUse.length ? phpInUse.join(" · ") : "-"}
          </p>
          <p className="mt-1 font-mono text-[12.5px] text-text-secondary tabular-nums">
            {overview
              ? `Disk ${overview.disk_used_mb.toFixed(1)} / ${overview.plan.disk_quota_mb} MB`
              : "Memuat kuota..."}
          </p>
        </div>
      </section>

      {/* 1-Row Toolbar */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
            strokeWidth={1.5}
          />
          <Label htmlFor={searchId} className="sr-only">
            Cari domain
          </Label>
          <Input
            ref={searchInputRef}
            id={searchId}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari domain, PHP, atau status..."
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

        <SegmentedControl
          ariaLabel="Filter status domain"
          size="sm"
          value={statusFilter}
          onChange={setStatusFilter}
          options={STATUS_FILTER_OPTIONS}
        />
      </div>

      {/* Hairline Table Frame */}
      <div className="surface-card overflow-hidden rounded-[14px]">
        {loading ? (
          <div aria-busy="true">
            <SkeletonTableRows rows={3} cols={5} />
          </div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Domain</TableHead>
                  <TableHead>Versi PHP</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Dibuat</TableHead>
                  <TableHead className="text-right">
                    <span className="sr-only">Aksi</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 ? (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={5} className="p-0">
                      <EmptyState
                        icon="domains"
                        className="rounded-none border-0 bg-transparent py-12"
                        title={
                          domains.length === 0
                            ? "Belum ada subdomain"
                            : "Tidak ada domain yang cocok"
                        }
                        description={
                          domains.length === 0
                            ? "Buat subdomain pertama untuk menyiapkan VirtualHost Apache dan folder public_html."
                            : "Coba ubah kata kunci pencarian atau filter status yang aktif."
                        }
                        action={
                          domains.length === 0 ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={openCreate}
                              disabled={atQuota}
                            >
                              <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                              <span>Buat Subdomain</span>
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setQuery("");
                                setStatusFilter("all");
                              }}
                            >
                              Reset filter
                            </Button>
                          )
                        }
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((dom) => {
                    const isBusy = busyDomainIds.has(dom.id);
                    return (
                      <TableRow key={dom.id}>
                        <TableCell>
                          <div className="flex min-w-0 items-center gap-1.5">
                            <a
                              href={`https://${dom.full_domain}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-w-0 items-center gap-1.5 font-mono text-xs font-medium text-text-primary hover:underline focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
                            >
                              <span className="truncate">{dom.full_domain}</span>
                              <ExternalLink
                                className="h-3 w-3 shrink-0 text-text-muted"
                                strokeWidth={1.5}
                              />
                            </a>
                            <CopyButton
                              value={`https://${dom.full_domain}`}
                              variant="ghost"
                              size="icon"
                              showLabel={false}
                              label={`Salin URL ${dom.full_domain}`}
                              copiedMessage="URL domain disalin"
                              className="h-11 w-11 sm:h-7 sm:w-7 shrink-0 text-text-muted hover:text-text-primary"
                            />
                            {isBusy ? (
                              <span role="status" aria-label="Mengganti PHP" className="inline-flex shrink-0">
                                <Loader2
                                  className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none text-text-muted"
                                  strokeWidth={1.5}
                                  aria-hidden="true"
                                />
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 font-mono text-[11px] text-text-muted">
                            {dom.subdomain}/public_html
                          </p>
                        </TableCell>
                        <TableCell>
                          <SegmentedControl
                            ariaLabel={`Versi PHP untuk ${dom.full_domain}`}
                            size="sm"
                            mono
                            value={dom.php_version}
                            onChange={(ver) => void handleSwitchPHP(dom, ver)}
                            options={phpVersions.map((ver) => ({
                              value: ver,
                              label: ver,
                              disabled: isBusy,
                            }))}
                          />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <StatusIndicator
                            tone={dom.has_index ? "active" : "pending"}
                            label={dom.has_index ? "Aktif" : "Tanpa index"}
                          />
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs tabular-nums text-text-secondary">
                          {formatTimestamp(dom.created_at)}
                        </TableCell>
                        <TableCell className="text-right">
                          <DropdownMenu modal={false}>
                            <DropdownMenuTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                disabled={isBusy}
                                aria-label={`Aksi untuk ${dom.full_domain}`}
                              >
                                <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              align="end"
                              onPointerDownOutside={() => {
                                closedRowMenuByPointerRef.current = true;
                              }}
                              onCloseAutoFocus={(event) => {
                                if (pendingDeleteRef.current) {
                                  event.preventDefault();
                                  pendingDeleteRef.current = false;
                                  closedRowMenuByPointerRef.current = false;
                                  return;
                                }
                                if (closedRowMenuByPointerRef.current) {
                                  event.preventDefault();
                                  closedRowMenuByPointerRef.current = false;
                                }
                              }}
                            >
                              <DropdownMenuItem
                                onPointerDown={() => {
                                  closedRowMenuByPointerRef.current = true;
                                }}
                                onSelect={() =>
                                  window.open(
                                    `https://${dom.full_domain}`,
                                    "_blank",
                                    "noopener,noreferrer",
                                  )
                                }
                              >
                                <ExternalLink
                                  className="h-4 w-4 text-text-secondary"
                                  strokeWidth={1.5}
                                />
                                <span>Buka Website</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onPointerDown={() => {
                                  closedRowMenuByPointerRef.current = true;
                                }}
                                onSelect={() =>
                                  navigate(
                                    `/panel/files?path=${encodeURIComponent(`/${dom.subdomain}/public_html`)}`,
                                  )
                                }
                              >
                                <FolderOpen
                                  className="h-4 w-4 text-text-secondary"
                                  strokeWidth={1.5}
                                />
                                <span>Buka di File Manager</span>
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onPointerDown={() => {
                                  closedRowMenuByPointerRef.current = true;
                                }}
                                onSelect={() => openDeleteFlow(dom)}
                                className="text-destructive data-[highlighted]:bg-destructive/10"
                              >
                                <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                                <span>Hapus Domain</span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
            <div className="flex items-center justify-between border-t border-border-hairline px-4 py-2.5 font-mono text-[11px] tabular-nums text-text-muted">
              <span>
                {filtered.length} dari {domains.length} domain
              </span>
              {hasActiveFilter ? <span>Filter aktif</span> : null}
            </div>
          </>
        )}
      </div>

      {/* Create Subdomain Drawer (460px) */}
      <Drawer
        open={createOpen}
        onOpenChange={(open) => {
          if (!creating) {
            if (!open) closeCreate();
            else setCreateOpen(true);
          }
        }}
      >
        <DrawerContent>
          <DrawerHeader
            title="Buat Subdomain"
            description="Siapkan VirtualHost Apache dan folder public_html untuk subdomain baru."
          />
          <form onSubmit={(e) => void handleCreate(e)} className="flex min-h-0 flex-1 flex-col">
            <DrawerBody className="space-y-5">
              <div>
                <Label htmlFor={subdomainId}>Subdomain</Label>
                <div className="mt-1.5 flex items-stretch">
                  <Input
                    id={subdomainId}
                    value={subdomain}
                    onChange={(e) => setSubdomain(e.target.value.toLowerCase())}
                    placeholder="myapp"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    required
                    disabled={creating}
                    className="rounded-r-none font-mono"
                    autoFocus
                  />
                  <span className="inline-flex shrink-0 items-center rounded-r-[10px] border border-l-0 border-input bg-surface-inset px-3 font-mono text-xs text-text-secondary">
                    .{baseDomain}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-text-muted">
                  Huruf kecil, angka, dan tanda hubung. Tanpa titik.
                </p>
                {subdomain.trim() ? (
                  <p className="mt-2 truncate rounded-[10px] border border-border-hairline bg-surface-inset px-3 py-2 font-mono text-xs text-text-secondary">
                    https://{subdomain.trim()}.{baseDomain}
                  </p>
                ) : null}
              </div>

              <div>
                <span
                  id={phpVersionLabelId}
                  className="block text-xs font-medium text-text-secondary"
                >
                  Versi PHP
                </span>
                <SegmentedControl
                  ariaLabelledBy={phpVersionLabelId}
                  mono
                  className="mt-2"
                  value={phpVersion}
                  onChange={setPhpVersion}
                  options={phpVersions.map((ver) => ({
                    value: ver,
                    label: `PHP ${ver}`,
                    disabled: creating,
                  }))}
                />
                <p className="mt-1.5 text-xs text-text-muted">
                  Versi PHP dapat diganti kapan saja langsung dari tabel domain.
                </p>
              </div>

              {overview ? (
                <div className="rounded-[10px] border border-border-hairline bg-surface-inset px-3.5 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-text-secondary">Kuota domain</span>
                    <span className="font-mono text-xs tabular-nums text-text-primary">
                      {domains.length} / {maxDomains}
                    </span>
                  </div>
                  <QuotaMeter
                    used={domains.length}
                    max={maxDomains}
                    label="Kuota domain"
                    className="mt-2"
                  />
                </div>
              ) : null}

              {createError ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {createError}
                </p>
              ) : null}
            </DrawerBody>
            <DrawerFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={closeCreate}
                disabled={creating}
              >
                Batal
              </Button>
              <Button type="submit" loading={creating}>
                {creating ? "Membuat..." : "Buat Subdomain"}
              </Button>
            </DrawerFooter>
          </form>
        </DrawerContent>
      </Drawer>

      {/* Delete Options Modal */}
      <Modal
        open={deleteOptionsTarget !== null}
        onClose={() => setDeleteOptionsTarget(null)}
        title="Hapus Domain"
        description={
          deleteOptionsTarget
            ? `Hapus VirtualHost Apache untuk ${deleteOptionsTarget.full_domain}.`
            : undefined
        }
        dismissible={!deleting}
        preventCloseAutoFocus={confirmPurgeTarget !== null}
      >
        <form onSubmit={handleDeleteOptionSubmit} className="space-y-4">
          <label
            htmlFor={deleteFilesId}
            className="flex cursor-pointer items-start gap-3 rounded-[10px] border border-border-hairline bg-surface-inset p-3.5"
          >
            <input
              id={deleteFilesId}
              type="checkbox"
              checked={deleteFiles}
              onChange={(e) => setDeleteFiles(e.target.checked)}
              disabled={deleting}
              className="mt-0.5 h-4 w-4 cursor-pointer accent-destructive"
            />
            <span>
              <span className="block text-sm font-medium text-text-primary">
                Hapus juga file situs
              </span>
              <span className="mt-0.5 block text-xs text-text-secondary">
                Hapus permanen{" "}
                <span className="font-mono">{deleteOptionsTarget?.subdomain}/public_html</span> dari
                disk. Biarkan tidak dicentang untuk menyimpan file.
              </span>
            </span>
          </label>

          {deleteError ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {deleteError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDeleteOptionsTarget(null)}
              disabled={deleting}
            >
              Batal
            </Button>
            <Button type="submit" variant="destructive" loading={deleting}>
              {deleting ? "Menghapus..." : deleteFiles ? "Lanjut Konfirmasi" : "Hapus VirtualHost"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Typed Confirmation Modal for delete_files=true */}
      <DestructiveConfirmModal
        open={confirmPurgeTarget !== null}
        onClose={() => setConfirmPurgeTarget(null)}
        title="Konfirmasi Hapus Domain & File"
        description={
          confirmPurgeTarget
            ? `Tindakan ini menghapus permanen ${confirmPurgeTarget.full_domain} beserta seluruh file di ${confirmPurgeTarget.subdomain}/.`
            : ""
        }
        targetLabel="subdomain"
        targetValue={confirmPurgeTarget?.subdomain ?? ""}
        confirmLabel="Hapus Domain & File"
        submitting={deleting}
        error={deleteError}
        onConfirm={() => {
          if (confirmPurgeTarget) {
            return executeDelete(confirmPurgeTarget, true);
          }
          return undefined;
        }}
      />
    </div>
  );
}
