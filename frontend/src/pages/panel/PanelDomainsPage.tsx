import {
  ExternalLink,
  FolderOpen,
  Loader2,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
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
import { GitDeployModal } from "@/components/panel/GitDeployModal";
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
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api, type PHPOptions, type PanelDomain, type PanelOverview } from "@/lib/api";
import { formatApiError } from "@/lib/error-messages";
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

const DOCROOT_SUBPATH_RE = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,63}$/;

const MEMORY_LIMIT_OPTIONS: { value: string; label: string }[] = [
  { value: "64", label: "64 MB" },
  { value: "128", label: "128 MB" },
  { value: "256", label: "256 MB" },
];

const MAX_EXEC_OPTIONS: { value: string; label: string }[] = [
  { value: "30", label: "30 detik" },
  { value: "60", label: "60 detik" },
  { value: "120", label: "120 detik" },
];

function validateDocrootSubpath(raw: string): string | null {
  if (raw === "") return null;
  if (raw.length > 64) return "Subfolder maksimal 64 karakter.";
  if (raw.includes("\\") || raw.includes("\0")) return "Subfolder mengandung karakter terlarang.";
  if (raw.startsWith("/") || raw.endsWith("/") || raw.includes("//") || raw.includes("..")) {
    return "Jangan awali/akhiri dengan /, hindari // atau ..";
  }
  if (!DOCROOT_SUBPATH_RE.test(raw)) {
    return "Gunakan huruf, angka, titik, garis bawah, tanda hubung, atau /.";
  }
  for (const seg of raw.split("/")) {
    if (!seg || seg === "." || seg === ".." || seg.startsWith(".")) {
      return "Segmen folder tidak boleh kosong atau diawali titik.";
    }
  }
  return null;
}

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

  const [settingsTarget, setSettingsTarget] = useState<PanelDomain | null>(null);
  const [gitDeployTarget, setGitDeployTarget] = useState<PanelDomain | null>(null);
  const [settingsDocroot, setSettingsDocroot] = useState("");
  const [settingsMaintenance, setSettingsMaintenance] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const [phpOptions, setPhpOptions] = useState<PHPOptions | null>(null);
  const [phpDisplayErrors, setPhpDisplayErrors] = useState(false);
  const [phpMemoryLimitMB, setPhpMemoryLimitMB] = useState("128");
  const [phpMaxExecTime, setPhpMaxExecTime] = useState("30");
  const [phpLoading, setPhpLoading] = useState(true);
  const [phpSaving, setPhpSaving] = useState(false);
  const [phpError, setPhpError] = useState<string | null>(null);

  const [extModalOpen, setExtModalOpen] = useState(false);
  const [extVersion, setExtVersion] = useState("8.3");
  const [extCache, setExtCache] = useState<Record<string, string[]>>({});
  const [extLoading, setExtLoading] = useState(false);
  const [extError, setExtError] = useState<string | null>(null);

  const subdomainId = useId();
  const phpVersionLabelId = useId();
  const searchId = useId();
  const deleteFilesId = useId();
  const settingsDocrootId = useId();
  const settingsMaintId = useId();
  const phpDisplayErrorsId = useId();
  const phpMemoryLabelId = useId();
  const phpMaxExecLabelId = useId();
  const phpExtVersionLabelId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const closedRowMenuByPointerRef = useRef(false);
  const pendingDeleteRef = useRef(false);
  const pendingSettingsRef = useRef(false);
  useSlashFocus(searchInputRef);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
    }
    setError(null);
    try {
      const [ov, doms, opts] = await Promise.all([
        api.panelOverview(),
        api.panelListDomains(),
        api.panelGetPHPOptions(),
      ]);
      setOverview(ov);
      setDomains(doms);
      setPhpOptions(opts);
      setPhpDisplayErrors(opts.display_errors);
      setPhpMemoryLimitMB(String(opts.memory_limit_mb));
      setPhpMaxExecTime(String(opts.max_execution_time));
      setExtVersion((prev) =>
        opts.enabled_php_versions.includes(prev) ? prev : opts.default_php_version,
      );
      setPhpError(null);
    } catch (err) {
      setError(formatApiError(err, "Gagal memuat daftar domain."));
    } finally {
      setLoading(false);
      setPhpLoading(false);
    }
  }, []);

  const loadExtensions = useCallback(
    async (version: string, force = false) => {
      if (!force && extCache[version]) {
        setExtError(null);
        return;
      }
      setExtLoading(true);
      setExtError(null);
      try {
        const res = await api.panelGetPHPExtensions(version);
        setExtCache((prev) => ({ ...prev, [res.version]: res.extensions }));
      } catch (err) {
        setExtError(formatApiError(err, "Gagal memuat daftar ekstensi PHP."));
      } finally {
        setExtLoading(false);
      }
    },
    [extCache],
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (!extModalOpen || !phpOptions) return;
    if (!phpOptions.enabled_php_versions.includes(extVersion)) return;
    void loadExtensions(extVersion);
  }, [extModalOpen, phpOptions, extVersion, loadExtensions]);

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
      const maintText = dom.maintenance_mode ? "pemeliharaan" : "";
      return (
        dom.full_domain.toLowerCase().includes(q) ||
        dom.subdomain.toLowerCase().includes(q) ||
        dom.docroot_subpath.toLowerCase().includes(q) ||
        dom.php_version.includes(q) ||
        statusText.includes(q) ||
        maintText.includes(q)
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
      setCreateError(formatApiError(err, "Gagal membuat subdomain."));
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
      toast.success(`${updated.full_domain} diubah ke PHP ${updated.php_version}`);
    } catch (err) {
      setDomains((prev) =>
        prev.map((item) =>
          item.id === domain.id ? { ...item, php_version: previousVersion } : item,
        ),
      );
      const message = formatApiError(err, "Gagal mengganti versi PHP.");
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

  function openSettingsModal(domain: PanelDomain) {
    pendingSettingsRef.current = true;
    setSettingsDocroot(domain.docroot_subpath ?? "");
    setSettingsMaintenance(domain.maintenance_mode);
    setSettingsError(null);
    setSettingsTarget(domain);
  }

  async function handleSaveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settingsTarget) return;
    const validationErr = validateDocrootSubpath(settingsDocroot);
    if (validationErr) {
      setSettingsError(validationErr);
      return;
    }
    setSavingSettings(true);
    setSettingsError(null);
    try {
      const updated = await api.panelUpdateDomainSettings(settingsTarget.id, {
        docroot_subpath: settingsDocroot,
        maintenance_mode: settingsMaintenance,
      });
      setDomains((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setSettingsTarget(null);
      toast.success(`Pengaturan ${updated.full_domain} disimpan`);
    } catch (err) {
      setSettingsError(formatApiError(err, "Gagal menyimpan pengaturan domain."));
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleSavePHPOptions(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!phpOptions) return;
    setPhpSaving(true);
    setPhpError(null);
    try {
      const updated = await api.panelUpdatePHPOptions({
        display_errors: phpDisplayErrors,
        memory_limit_mb: Number(phpMemoryLimitMB),
        max_execution_time: Number(phpMaxExecTime),
      });
      setPhpOptions(updated);
      setPhpDisplayErrors(updated.display_errors);
      setPhpMemoryLimitMB(String(updated.memory_limit_mb));
      setPhpMaxExecTime(String(updated.max_execution_time));
      toast.success("Pengaturan PHP disimpan");
    } catch (err) {
      const message = formatApiError(err, "Gagal menyimpan pengaturan PHP.");
      setPhpError(message);
      toast.error(message);
    } finally {
      setPhpSaving(false);
    }
  }

  const phpDirty =
    phpOptions !== null &&
    (phpDisplayErrors !== phpOptions.display_errors ||
      Number(phpMemoryLimitMB) !== phpOptions.memory_limit_mb ||
      Number(phpMaxExecTime) !== phpOptions.max_execution_time);

  const currentExtensions = extCache[extVersion] ?? [];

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
          : `Domain ${domain.full_domain} dihapus, file tetap tersimpan`,
      );
      await loadData(true);
    } catch (err) {
      setDeleteError(formatApiError(err, "Gagal menghapus domain."));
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-text-muted tabular-nums">
          {loading ? "Memuat slot domain..." : `${domains.length} / ${maxDomains} slot domain`}
        </p>
        <Button type="button" onClick={openCreate} disabled={loading || atQuota}>
          <Plus className="h-4 w-4" strokeWidth={1.5} />
          <span>Buat Subdomain</span>
        </Button>
      </div>

      {/* Quota Warning / Full Banner */}
      {atQuota ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-suspended/30 bg-status-suspended/10 px-4 py-3 text-sm text-text-primary"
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
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-sm text-text-primary"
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
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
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
        className="surface-card grid grid-cols-2 rounded-lg lg:grid-cols-4 lg:divide-x lg:divide-border-hairline"
      >
        <div className="border-b border-r border-border-hairline px-5 py-4 lg:border-b-0 lg:border-r-0">
          <p className="text-[12.5px] font-medium text-text-muted">Total Domain</p>
          <p className="mt-1.5 text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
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
          <p className="mt-1.5 text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {overview ? activeCount : "-"}
          </p>
          <p className="mt-1 text-[12.5px] text-text-secondary">index.html atau index.php siap</p>
        </div>

        <div className="border-r border-border-hairline px-5 py-4 lg:border-r-0">
          <p className="text-[12.5px] font-medium text-text-muted">Tanpa index</p>
          <p className="mt-1.5 text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {overview ? noIndexCount : "-"}
          </p>
          <p className="mt-1 text-[12.5px] text-text-secondary">Perlu file di public_html</p>
        </div>

        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">PHP digunakan</p>
          <p className="mt-1.5 truncate text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {phpInUse.length ? phpInUse.join(" · ") : "-"}
          </p>
          <p className="mt-1 text-[12.5px] text-text-secondary tabular-nums">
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
      <div className="surface-card overflow-hidden rounded-lg">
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
                            ? "Buat subdomain untuk menyiapkan alamat situs dan folder public_html."
                            : "Ubah pencarian atau filter status."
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
                            {dom.docroot_subpath ? `/${dom.docroot_subpath}` : ""}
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
                          {dom.maintenance_mode ? (
                            <StatusIndicator tone="pending" label="Pemeliharaan" />
                          ) : (
                            <StatusIndicator
                              tone={dom.has_index ? "active" : "pending"}
                              label={dom.has_index ? "Aktif" : "Tanpa index"}
                            />
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs tabular-nums text-text-secondary">
                          {formatTimestamp(dom.created_at)}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => setGitDeployTarget(dom)}
                              className="h-11 sm:h-8"
                            >
                              Git Deploy
                            </Button>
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
                                if (pendingDeleteRef.current || pendingSettingsRef.current) {
                                  event.preventDefault();
                                  pendingDeleteRef.current = false;
                                  pendingSettingsRef.current = false;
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
                                onSelect={() => openSettingsModal(dom)}
                              >
                                <Settings2
                                  className="h-4 w-4 text-text-secondary"
                                  strokeWidth={1.5}
                                />
                                <span>Pengaturan</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onPointerDown={() => {
                                  closedRowMenuByPointerRef.current = true;
                                }}
                                onSelect={() =>
                                  navigate(
                                    `/panel/files?path=${encodeURIComponent(
                                      `/${dom.subdomain}/public_html${dom.docroot_subpath ? `/${dom.docroot_subpath}` : ""}`,
                                    )}`,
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
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
            <div className="flex items-center justify-between border-t border-border-hairline px-4 py-2.5 text-[11px] tabular-nums text-text-muted">
              <span>
                {filtered.length} dari {domains.length} domain
              </span>
              {hasActiveFilter ? <span>Filter aktif</span> : null}
            </div>
          </>
        )}
      </div>

      {/* PHP Options */}
      <section aria-label="Pengaturan PHP" className="surface-card rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
              Pengaturan PHP
            </h3>
            <p className="mt-1 text-xs text-text-secondary">
              Berlaku untuk seluruh domain di akun ini.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setExtModalOpen(true)}
          >
            Lihat ekstensi aktif
          </Button>
        </div>

        {phpLoading && !phpOptions ? (
          <p className="mt-4 text-xs text-text-muted">Memuat pengaturan PHP...</p>
        ) : phpOptions ? (
          <form onSubmit={(e) => void handleSavePHPOptions(e)} className="mt-4 space-y-4">
            <div className="flex items-start justify-between gap-4 rounded-md border border-border-hairline bg-surface-inset px-3.5 py-3">
              <div>
                <Label htmlFor={phpDisplayErrorsId} className="cursor-pointer">
                  Tampilkan Error PHP (display_errors)
                </Label>
                <p className="mt-0.5 text-xs text-text-secondary">
                  {phpDisplayErrors
                    ? "Matikan pada situs produksi agar detail error tidak tampil ke pengunjung."
                    : "Error dicatat ke log tanpa ditampilkan ke pengunjung."}
                </p>
              </div>
              <Switch
                id={phpDisplayErrorsId}
                checked={phpDisplayErrors}
                onCheckedChange={setPhpDisplayErrors}
                disabled={phpSaving}
              />
            </div>

            <div>
              <span
                id={phpMemoryLabelId}
                className="block text-xs font-medium text-text-secondary"
              >
                Batas Memori (memory_limit)
              </span>
              <SegmentedControl
                ariaLabelledBy={phpMemoryLabelId}
                size="sm"
                className="mt-2"
                value={phpMemoryLimitMB}
                onChange={setPhpMemoryLimitMB}
                options={MEMORY_LIMIT_OPTIONS.map((opt) => ({
                  ...opt,
                  disabled: phpSaving,
                }))}
              />
            </div>

            <div>
              <span
                id={phpMaxExecLabelId}
                className="block text-xs font-medium text-text-secondary"
              >
                Batas Waktu Eksekusi (max_execution_time)
              </span>
              <SegmentedControl
                ariaLabelledBy={phpMaxExecLabelId}
                size="sm"
                className="mt-2"
                value={phpMaxExecTime}
                onChange={setPhpMaxExecTime}
                options={MAX_EXEC_OPTIONS.map((opt) => ({
                  ...opt,
                  disabled: phpSaving,
                }))}
              />
            </div>

            <div className="rounded-md border border-border-hairline bg-surface-inset px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums text-text-primary">
                <span>upload_max_filesize: {phpOptions.upload_max_mb} MB</span>
                <span>post_max_size: {phpOptions.post_max_mb} MB</span>
              </div>
              <p className="mt-1 text-text-muted">
                Mengikuti batas unggah paket hosting Anda.
              </p>
            </div>

            {phpError ? (
              <p role="alert" className="text-xs font-medium text-destructive">
                {phpError}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button type="submit" size="sm" loading={phpSaving} disabled={!phpDirty || phpSaving}>
                {phpSaving ? "Menyimpan..." : "Simpan Pengaturan PHP"}
              </Button>
            </div>
          </form>
        ) : null}
      </section>

      {/* PHP Extensions Modal */}
      <Modal
        open={extModalOpen}
        onClose={() => setExtModalOpen(false)}
        title="Ekstensi PHP Aktif"
        description="Dikelola global di level server untuk memeriksa kompatibilitas aplikasi"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs tabular-nums text-text-muted">
              {extLoading && currentExtensions.length === 0
                ? "Memuat ekstensi..."
                : `${currentExtensions.length} ekstensi aktif`}
            </p>
            <div aria-labelledby={phpExtVersionLabelId}>
              <span id={phpExtVersionLabelId} className="sr-only">
                Pilih versi PHP untuk melihat ekstensi
              </span>
              <SegmentedControl
                ariaLabelledBy={phpExtVersionLabelId}
                size="sm"
                mono
                value={extVersion}
                onChange={setExtVersion}
                options={(phpOptions?.enabled_php_versions ?? phpVersions).map((ver) => ({
                  value: ver,
                  label: ver,
                }))}
              />
            </div>
          </div>

          {extError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/35 bg-destructive/10 px-3.5 py-3 text-xs text-text-primary"
            >
              <span>{extError}</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void loadExtensions(extVersion, true)}
              >
                Coba lagi
              </Button>
            </div>
          ) : extLoading && currentExtensions.length === 0 ? (
            <div className="rounded-md border border-border-hairline bg-surface-inset p-4 text-xs text-text-muted">
              Memuat daftar ekstensi PHP {extVersion}...
            </div>
          ) : (
            <div className="grid max-h-[55vh] grid-cols-2 gap-x-4 gap-y-1.5 overflow-y-auto rounded-md border border-border-hairline bg-surface-inset p-3.5 font-mono text-xs text-text-primary sm:grid-cols-3">
              {currentExtensions.map((ext) => (
                <span key={ext} className="truncate">
                  {ext}
                </span>
              ))}
            </div>
          )}

          <div className="flex justify-end pt-1">
            <Button type="button" variant="secondary" onClick={() => setExtModalOpen(false)}>
              Tutup
            </Button>
          </div>
        </div>
      </Modal>

      {/* Domain Settings Modal */}
      <Modal
        open={settingsTarget !== null}
        onClose={() => {
          if (!savingSettings) {
            setSettingsTarget(null);
            setSettingsError(null);
          }
        }}
        title="Pengaturan Domain"
        description={
          settingsTarget
            ? `Atur Document Root dan mode pemeliharaan untuk ${settingsTarget.full_domain}.`
            : undefined
        }
        dismissible={!savingSettings}
      >
        <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-4">
          <div>
            <Label htmlFor={settingsDocrootId}>Document Root Subfolder</Label>
            <Input
              id={settingsDocrootId}
              value={settingsDocroot}
              onChange={(e) => setSettingsDocroot(e.target.value)}
              placeholder="Kosong untuk public_html, atau isi: public"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={savingSettings}
              className="mt-1.5 font-mono"
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={savingSettings}
                onClick={() => {
                  setSettingsDocroot("");
                  setSettingsError(null);
                }}
              >
                public_html (standar)
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={savingSettings}
                onClick={() => {
                  setSettingsDocroot("public");
                  setSettingsError(null);
                }}
              >
                public_html/public (Laravel / CI4)
              </Button>
            </div>
            {settingsTarget ? (
              <p className="mt-2 truncate rounded-md border border-border-hairline bg-surface-inset px-3 py-2 font-mono text-xs text-text-secondary">
                /{settingsTarget.subdomain}/public_html
                {settingsDocroot ? `/${settingsDocroot}` : ""}
              </p>
            ) : null}
          </div>

          <div className="flex items-start justify-between gap-4 rounded-md border border-border-hairline bg-surface-inset px-3.5 py-3">
            <div>
              <Label htmlFor={settingsMaintId} className="cursor-pointer">
                Mode Pemeliharaan (HTTP 503)
              </Label>
              <p className="mt-0.5 text-xs text-text-secondary">
                Tampilkan halaman pemeliharaan sementara tanpa mengubah file situs Anda.
              </p>
            </div>
            <Switch
              id={settingsMaintId}
              checked={settingsMaintenance}
              onCheckedChange={setSettingsMaintenance}
              disabled={savingSettings}
            />
          </div>

          {settingsError ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {settingsError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setSettingsTarget(null)}
              disabled={savingSettings}
            >
              Batal
            </Button>
            <Button type="submit" loading={savingSettings}>
              {savingSettings ? "Menyimpan..." : "Simpan Pengaturan"}
            </Button>
          </div>
        </form>
      </Modal>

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
            description="Siapkan subdomain baru beserta folder public_html dan versi PHP-nya."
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
                  <span className="inline-flex shrink-0 items-center rounded-r-md border border-l-0 border-input bg-surface-inset px-3 font-mono text-xs text-text-secondary">
                    .{baseDomain}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-text-muted">
                  Huruf kecil, angka, dan tanda hubung. Tanpa titik.
                </p>
                {subdomain.trim() ? (
                  <p className="mt-2 truncate rounded-md border border-border-hairline bg-surface-inset px-3 py-2 font-mono text-xs text-text-secondary">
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
                <div className="rounded-md border border-border-hairline bg-surface-inset px-3.5 py-3">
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
            ? `Hapus konfigurasi domain ${deleteOptionsTarget.full_domain}.`
            : undefined
        }
        dismissible={!deleting}
        preventCloseAutoFocus={confirmPurgeTarget !== null}
      >
        <form onSubmit={handleDeleteOptionSubmit} className="space-y-4">
          <label
            htmlFor={deleteFilesId}
            className="flex cursor-pointer items-start gap-3 rounded-md border border-border-hairline bg-surface-inset p-3.5"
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
              {deleting ? "Menghapus..." : deleteFiles ? "Lanjut Konfirmasi" : "Hapus Domain"}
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
            ? `${confirmPurgeTarget.full_domain} dan seluruh file di ${confirmPurgeTarget.subdomain}/ akan dihapus permanen.`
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

      <GitDeployModal
        domain={gitDeployTarget}
        onClose={() => setGitDeployTarget(null)}
        onDeployed={() => void loadData(true)}
      />
    </div>
  );
}
