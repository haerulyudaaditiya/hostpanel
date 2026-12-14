import {
  ExternalLink,
  Loader2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { EmptyState } from "@/components/shared/empty-state";
import { Modal } from "@/components/shared/modal";
import { Badge } from "@/components/ui/badge";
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
import { QuotaMeter } from "@/components/ui/quota-meter";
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
import { cn } from "@/lib/utils";

const EYEBROW =
  "font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-text-muted";
const SUBDOMAIN_RE = /^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$/;
const RESERVED_SUBDOMAINS = new Set([
  "www", "pma", "phpmyadmin", "admin", "panel", "api", "mail", "ftp", "sftp",
]);

export function PanelDomainsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [domains, setDomains] = useState<PanelDomain[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyDomainId, setBusyDomainId] = useState<number | null>(null);
  const [query, setQuery] = useState("");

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
  const searchId = useId();
  const deleteFilesId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);

  const loadData = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [ov, doms] = await Promise.all([api.panelOverview(), api.panelListDomains()]);
      setOverview(ov);
      setDomains(doms);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat domains.");
    } finally {
      setLoading(false);
      setRefreshing(false);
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
    }
    setSearchParams({}, { replace: true });
  }, [loading, overview, domains.length, searchParams, setSearchParams]);

  const phpVersions = overview?.enabled_php_versions ?? ["8.2", "8.3", "8.4"];
  const maxDomains = overview?.plan.max_domains ?? 0;
  const atQuota = overview !== null && domains.length >= maxDomains;
  const baseDomain = overview?.base_domain ?? "example.my.id";
  const activeCount = domains.filter((d) => d.has_index).length;
  const phpInUse = useMemo(
    () => [...new Set(domains.map((d) => d.php_version))].sort(),
    [domains],
  );
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return domains;
    return domains.filter(
      (d) =>
        d.full_domain.toLowerCase().includes(q) ||
        d.php_version.includes(q) ||
        (d.has_index ? "aktif" : "tanpa index").includes(q),
    );
  }, [domains, query]);

  function openCreate() {
    setSubdomain("");
    setPhpVersion(overview?.default_php_version ?? phpVersions[0] ?? "8.3");
    setCreateError(null);
    setCreateOpen(true);
  }

  function validateSubdomain(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) return "Subdomain wajib diisi.";
    if (trimmed.includes(".")) return "Subdomain tidak boleh mengandung titik.";
    if (!SUBDOMAIN_RE.test(trimmed))
      return "Pakai 1-32 huruf kecil, angka, atau tanda hubung, tidak diawali atau diakhiri tanda hubung.";
    if (RESERVED_SUBDOMAINS.has(trimmed)) return `Subdomain "${trimmed}" dicadangkan sistem.`;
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
      setCreateOpen(false);
      toast.success(`${created.full_domain} dibuat dengan PHP ${created.php_version}`);
      await loadData(true);
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Gagal membuat subdomain.");
    } finally {
      setCreating(false);
    }
  }

  async function handleSwitchPHP(domain: PanelDomain, nextVersion: string) {
    if (domain.php_version === nextVersion) return;
    const previous = domains;
    setBusyDomainId(domain.id);
    setError(null);
    setDomains((prev) =>
      prev.map((item) => (item.id === domain.id ? { ...item, php_version: nextVersion } : item)),
    );
    try {
      const updated = await api.panelSwitchDomainPHP(domain.id, nextVersion);
      setDomains((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(`${updated.full_domain} sekarang PHP ${updated.php_version}`);
    } catch (err) {
      setDomains(previous);
      const message = err instanceof ApiError ? err.message : "Gagal mengganti versi PHP.";
      setError(message);
      toast.error(message);
    } finally {
      setBusyDomainId(null);
    }
  }

  function openDeleteFlow(domain: PanelDomain) {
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
          ? `${domain.full_domain} dan file-nya dihapus`
          : `VirtualHost ${domain.full_domain} dihapus, file tetap ada`,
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

  const stats: Array<[string, string, string]> = [
    ["Total domain", overview ? `${domains.length} / ${maxDomains}` : "-", atQuota ? "Kuota penuh" : `${Math.max(0, maxDomains - domains.length)} slot tersedia`],
    ["Aktif", String(activeCount), "index.html atau index.php ditemukan"],
    ["Tanpa index", String(domains.length - activeCount), "perlu file di public_html"],
    ["PHP dipakai", phpInUse.length ? phpInUse.join(" · ") : "-", overview ? `disk ${overview.disk_used_mb.toFixed(1)} / ${overview.plan.disk_quota_mb} MB` : "memuat"],
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className={EYEBROW}>Hosting · Domains</p>
          <h2 className="mt-1 text-[28px] font-semibold leading-8 tracking-tight text-text-primary">
            Domains
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            Subdomain, versi PHP per VirtualHost, dan status public_html.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadData(true)}
            disabled={loading || refreshing}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", (loading || refreshing) && "animate-spin")} strokeWidth={1.75} />
            <span>Refresh</span>
          </Button>
          <Button type="button" size="sm" onClick={openCreate} disabled={loading || atQuota}>
            <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Buat Subdomain</span>
          </Button>
        </div>
      </div>

      {atQuota ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-sm text-text-primary">
          <span>
            Kuota domain penuh ({domains.length}/{maxDomains}). Hapus subdomain yang tidak dipakai atau naikkan plan.
          </span>
          <Link to="/panel/plan" className="font-medium text-brand-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded">
            Lihat Plan
          </Link>
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadData(true)}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      <section
        aria-label="Ringkasan domain"
        className="surface-card grid divide-y divide-border-hairline rounded-2xl sm:grid-cols-2 sm:divide-y-0 xl:grid-cols-4 xl:divide-x"
      >
        {stats.map(([label, value, hint]) => (
          <div key={label} className="px-5 py-4">
            <p className={EYEBROW}>{label}</p>
            <p className="mt-1.5 truncate font-mono text-xl font-semibold tracking-tight tabular-nums text-text-primary">
              {value}
            </p>
            <p className="mt-1 text-xs text-text-muted">{hint}</p>
            {label === "Total domain" && overview ? (
              <QuotaMeter used={domains.length} max={maxDomains} label="Kuota domain" className="mt-2.5" />
            ) : null}
          </div>
        ))}
      </section>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" strokeWidth={1.75} />
        <Label htmlFor={searchId} className="sr-only">Cari domain</Label>
        <Input
          ref={searchInputRef}
          id={searchId}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari domain atau versi PHP..."
          autoComplete="off"
          className="pl-9"
        />
      </div>

      {loading ? (
        <div className="surface-card rounded-2xl" aria-busy="true">
          <SkeletonTableRows rows={3} cols={5} />
        </div>
      ) : domains.length === 0 ? (
        <EmptyState
          icon="domains"
          title="Belum ada subdomain"
          description="Buat subdomain pertama untuk menyiapkan VirtualHost Apache dan public_html."
          action={
            <Button type="button" size="sm" onClick={openCreate} disabled={atQuota}>
              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Buat Subdomain</span>
            </Button>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon="domains"
          title="Tidak ada hasil"
          description={`Tidak ada domain yang cocok dengan "${query}".`}
          action={
            <Button type="button" variant="secondary" size="sm" onClick={() => setQuery("")}>
              Hapus pencarian
            </Button>
          }
        />
      ) : (
        <div className="surface-card overflow-hidden rounded-2xl">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Domain</TableHead>
                <TableHead>PHP</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Dibuat</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Aksi</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((dom) => {
                const isBusy = busyDomainId === dom.id;
                return (
                  <TableRow key={dom.id}>
                    <TableCell>
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 truncate rounded-md border border-border-hairline bg-surface-inset px-2 py-1 font-mono text-xs font-medium text-text-primary">
                          {dom.full_domain}
                        </span>
                        <CopyButton
                          value={`https://${dom.full_domain}`}
                          variant="ghost"
                          size="icon"
                          showLabel={false}
                          label={`Salin URL ${dom.full_domain}`}
                          copiedMessage="URL domain disalin"
                          className="h-10 w-10 shrink-0"
                        />
                        {isBusy ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-text-muted" aria-label="Mengganti PHP" /> : null}
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-text-muted">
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
                    <TableCell>
                      <Badge tone={dom.has_index ? "active" : "pending"}>
                        {dom.has_index ? "Aktif" : "Tanpa index"}
                      </Badge>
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
                            <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onSelect={() =>
                              window.open(`https://${dom.full_domain}`, "_blank", "noopener,noreferrer")
                            }
                          >
                            <ExternalLink className="h-4 w-4 text-text-secondary" strokeWidth={1.75} />
                            <span>Buka domain</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => {
                              void navigator.clipboard
                                .writeText(`https://${dom.full_domain}`)
                                .then(() => toast.success("URL domain disalin"))
                                .catch(() => toast.error("Clipboard tidak tersedia. Salin manual."));
                            }}
                          >
                            <span className="font-mono text-xs text-text-secondary">https://</span>
                            <span>Salin URL</span>
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() => openDeleteFlow(dom)}
                            className="text-destructive data-[highlighted]:bg-destructive/10"
                          >
                            <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                            <span>Hapus domain</span>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <p className="border-t border-border-hairline px-4 py-2.5 font-mono text-[11px] tabular-nums text-text-muted">
            {filtered.length} dari {domains.length} domain
          </p>
        </div>
      )}

      <Drawer open={createOpen} onOpenChange={(open) => { if (!creating) setCreateOpen(open); }}>
        <DrawerContent>
          <DrawerHeader
            title="Buat Subdomain"
            description="Siapkan VirtualHost Apache dan public_html untuk subdomain baru."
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
                  <span className="inline-flex items-center rounded-r-[10px] border border-l-0 border-input bg-surface-inset px-3 font-mono text-xs text-text-secondary">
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
                <p className={EYEBROW}>Versi PHP</p>
                <SegmentedControl
                  ariaLabel="Versi PHP subdomain baru"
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
                  Bisa diganti kapan saja dari tabel domain.
                </p>
              </div>

              {overview ? (
                <div className="rounded-[10px] border border-border-hairline bg-surface-inset px-3 py-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className={EYEBROW}>Kuota domain</span>
                    <span className="font-mono text-xs tabular-nums text-text-secondary">
                      {domains.length} / {maxDomains}
                    </span>
                  </div>
                  <QuotaMeter used={domains.length} max={maxDomains} label="Kuota domain" className="mt-2" />
                </div>
              ) : null}

              {createError ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {createError}
                </p>
              ) : null}
            </DrawerBody>
            <DrawerFooter>
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)} disabled={creating}>
                Batal
              </Button>
              <Button type="submit" loading={creating}>
                {creating ? "Membuat..." : "Buat Subdomain"}
              </Button>
            </DrawerFooter>
          </form>
        </DrawerContent>
      </Drawer>

      <Modal
        open={deleteOptionsTarget !== null}
        onClose={() => setDeleteOptionsTarget(null)}
        title="Hapus Subdomain"
        description={
          deleteOptionsTarget
            ? `Hapus VirtualHost Apache untuk ${deleteOptionsTarget.full_domain}.`
            : undefined
        }
        dismissible={!deleting}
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
              <span className="block text-sm font-medium text-text-primary">Hapus juga file situs</span>
              <span className="mt-0.5 block text-xs text-text-secondary">
                Hapus permanen <span className="font-mono">{deleteOptionsTarget?.subdomain}/public_html</span> dari disk. Biarkan kosong untuk menyimpan file.
              </span>
            </span>
          </label>

          {deleteError ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {deleteError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={() => setDeleteOptionsTarget(null)} disabled={deleting}>
              Batal
            </Button>
            <Button type="submit" variant={deleteFiles ? "destructive" : "primary"} loading={deleting}>
              {deleting ? "Menghapus..." : deleteFiles ? "Lanjut" : "Hapus VirtualHost"}
            </Button>
          </div>
        </form>
      </Modal>

      <DestructiveConfirmModal
        open={confirmPurgeTarget !== null}
        onClose={() => setConfirmPurgeTarget(null)}
        title="Konfirmasi Hapus File"
        description={
          confirmPurgeTarget
            ? `Ini menghapus permanen ${confirmPurgeTarget.full_domain} dan semua file di ${confirmPurgeTarget.subdomain}/.`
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
