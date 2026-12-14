import { ExternalLink, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { EmptyState } from "@/components/shared/empty-state";
import { Modal } from "@/components/shared/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SkeletonTableRows } from "@/components/ui/skeleton";
import { ApiError, api, type PanelDomain, type PanelOverview } from "@/lib/api";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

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

export function PanelDomainsPage() {
  const reduceMotion = useReducedMotion();
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [domains, setDomains] = useState<PanelDomain[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyDomainId, setBusyDomainId] = useState<number | null>(null);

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
  const phpSelectId = useId();
  const deleteFilesId = useId();

  const loadData = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const [ov, doms] = await Promise.all([api.panelOverview(), api.panelListDomains()]);
      setOverview(ov);
      setDomains(doms);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load domains.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const phpVersions = overview?.enabled_php_versions ?? ["8.2", "8.3", "8.4"];
  const maxDomains = overview?.plan.max_domains ?? 0;
  const atQuota = overview !== null && domains.length >= maxDomains;

  function openCreateModal() {
    setSubdomain("");
    setPhpVersion(overview?.default_php_version ?? phpVersions[0] ?? "8.3");
    setCreateError(null);
    setCreateOpen(true);
  }

  function validateSubdomainInput(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) {
      return "Subdomain is required.";
    }
    if (trimmed.includes(".")) {
      return "Subdomain must not contain dots (single-level wildcard only).";
    }
    if (!SUBDOMAIN_RE.test(trimmed)) {
      return "Use 1 to 32 lowercase letters, numbers, or hyphens (cannot start or end with a hyphen).";
    }
    if (RESERVED_SUBDOMAINS.has(trimmed)) {
      return `Subdomain "${trimmed}" is reserved.`;
    }
    return null;
  }

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationErr = validateSubdomainInput(subdomain);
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
      toast.success(`Created ${created.full_domain} (PHP ${created.php_version})`);
      await loadData(true);
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Failed to create subdomain.");
    } finally {
      setCreating(false);
    }
  }

  async function handleSwitchPHP(domain: PanelDomain, nextVersion: string) {
    if (domain.php_version === nextVersion) {
      return;
    }
    setBusyDomainId(domain.id);
    setError(null);
    try {
      const updated = await api.panelSwitchDomainPHP(domain.id, nextVersion);
      setDomains((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(`Switched ${updated.full_domain} to PHP ${updated.php_version}`);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Failed to switch PHP version.";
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
          ? `Deleted ${domain.full_domain} and its files`
          : `Removed VirtualHost for ${domain.full_domain}`,
      );
      await loadData(true);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Failed to delete domain.");
    } finally {
      setDeleting(false);
    }
  }

  function handleDeleteOptionSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!deleteOptionsTarget) {
      return;
    }
    if (deleteFiles) {
      const target = deleteOptionsTarget;
      setDeleteOptionsTarget(null);
      setDeleteError(null);
      setConfirmPurgeTarget(target);
      return;
    }
    void executeDelete(deleteOptionsTarget, false);
  }

  const baseDomain = overview?.base_domain ?? "example.my.id";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">Domains</h2>
            {overview ? (
              <span className="rounded-md border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-secondary tabular-nums">
                {domains.length} / {maxDomains}
              </span>
            ) : null}
          </div>
          <p className="text-sm text-text-secondary">
            Manage subdomains and switch per-vhost PHP-FPM versions.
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
            <RefreshCw
              className={cn("h-3.5 w-3.5", (loading || refreshing) && "animate-spin")}
              strokeWidth={1.75}
            />
            <span>Refresh</span>
          </Button>
          <Button type="button" size="sm" onClick={openCreateModal} disabled={loading || atQuota}>
            <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Create Subdomain</span>
          </Button>
        </div>
      </div>

      {atQuota ? (
        <div className="rounded-lg border border-status-pending/30 bg-status-pending/10 px-4 py-2.5 text-xs text-text-primary">
          Domain quota reached ({domains.length}/{maxDomains}). Delete an unused subdomain or ask an administrator to upgrade your plan.
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="surface-card rounded-lg">
          <SkeletonTableRows rows={3} cols={4} />
        </div>
      ) : domains.length === 0 ? (
        <EmptyState
          icon="domains"
          title="No subdomains yet"
          description="Create your first subdomain to provision an Apache VirtualHost and starter index.html."
          action={
            <Button type="button" size="sm" onClick={openCreateModal} disabled={atQuota}>
              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Create Subdomain</span>
            </Button>
          }
        />
      ) : (
        <div className="surface-card divide-y divide-border-hairline rounded-lg overflow-hidden">
          {domains.map((dom) => {
            const isBusy = busyDomainId === dom.id;
            return (
              <div
                key={dom.id}
                className="flex flex-col gap-3 p-4 transition-colors hover:bg-surface-hover/50 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "h-2 w-2 shrink-0 rounded-full",
                        dom.has_index
                          ? "bg-status-active animate-status-breathe"
                          : "bg-status-pending",
                      )}
                      title={dom.has_index ? "index file present" : "no index.html or index.php found"}
                      aria-hidden="true"
                    />
                    <span className="truncate font-mono text-sm font-medium text-text-primary">
                      {dom.full_domain}
                    </span>
                    <CopyButton
                      value={`https://${dom.full_domain}`}
                      variant="ghost"
                      size="icon"
                      showLabel={false}
                      label={`Copy URL for ${dom.full_domain}`}
                      copiedMessage="Domain URL copied"
                      className="h-7 w-7"
                    />
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-4 font-mono text-xs text-text-muted tabular-nums">
                    <span>{dom.has_index ? "public_html ready" : "missing index file"}</span>
                    <span>Created {formatTimestamp(dom.created_at)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pl-4 sm:pl-0">
                  <div
                    role="group"
                    aria-label={`PHP version for ${dom.full_domain}`}
                    className={cn(
                      "relative inline-flex items-center rounded-md border border-border-hairline bg-surface-inset p-0.5 transition-opacity",
                      isBusy && "opacity-70",
                    )}
                  >
                    {phpVersions.map((ver) => {
                      const active = dom.php_version === ver;
                      return (
                        <button
                          key={ver}
                          type="button"
                          disabled={isBusy}
                          aria-pressed={active}
                          onClick={() => void handleSwitchPHP(dom, ver)}
                          className={cn(
                            "relative min-w-11 rounded-sm px-2.5 py-1 font-mono text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none cursor-pointer tabular-nums",
                            active
                              ? "text-primary-foreground"
                              : "text-text-secondary hover:text-text-primary",
                          )}
                        >
                          {active ? (
                            <m.span
                              layoutId={`php-pill-${dom.id}`}
                              transition={
                                reduceMotion
                                  ? { duration: 0 }
                                  : { type: "spring", stiffness: 520, damping: 38 }
                              }
                              aria-hidden="true"
                              className="absolute inset-0 rounded-sm bg-primary"
                            />
                          ) : null}
                          <span className="relative z-10 inline-flex items-center justify-center gap-1">
                            {isBusy && active ? (
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            ) : null}
                            {ver}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <a
                    href={`https://${dom.full_domain}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open ${dom.full_domain}`}
                  >
                    <Button type="button" variant="secondary" size="sm">
                      <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Open</span>
                    </Button>
                  </a>

                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isBusy}
                    aria-label={`Delete ${dom.full_domain}`}
                    onClick={() => openDeleteFlow(dom)}
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Delete</span>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Subdomain Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Subdomain"
        description="Provision an Apache VirtualHost with a starter public_html/index.html."
        dismissible={!creating}
      >
        <form onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-4">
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
              <span className="inline-flex items-center rounded-r-md border border-l-0 border-input bg-surface px-3 font-mono text-xs text-text-secondary">
                .{baseDomain}
              </span>
            </div>
            <p className="mt-1 text-xs text-text-muted">
              Lowercase letters, numbers, and hyphens only (no dots).
            </p>
          </div>

          <div>
            <Label htmlFor={phpSelectId}>PHP Version</Label>
            <select
              id={phpSelectId}
              value={phpVersion}
              onChange={(e) => setPhpVersion(e.target.value)}
              disabled={creating}
              className="mt-1.5 flex min-h-10 w-full rounded-md border border-input bg-surface-inset px-3 py-2 font-mono text-sm text-text-primary transition-[border-color,box-shadow] duration-150 focus-visible:border-brand-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25"
            >
              {phpVersions.map((ver) => (
                <option key={ver} value={ver}>
                  PHP {ver}
                </option>
              ))}
            </select>
          </div>

          {createError ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {createError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancel
            </Button>
            <Button type="submit" loading={creating}>
              {creating ? "Creating..." : "Create Subdomain"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Options Modal */}
      <Modal
        open={deleteOptionsTarget !== null}
        onClose={() => setDeleteOptionsTarget(null)}
        title="Delete Subdomain"
        description={
          deleteOptionsTarget
            ? `Remove the Apache VirtualHost for ${deleteOptionsTarget.full_domain}.`
            : undefined
        }
        dismissible={!deleting}
      >
        <form onSubmit={handleDeleteOptionSubmit} className="space-y-4">
          <label
            htmlFor={deleteFilesId}
            className="flex items-start gap-3 rounded-md border border-border-hairline bg-surface-inset p-3.5 cursor-pointer"
          >
            <input
              id={deleteFilesId}
              type="checkbox"
              checked={deleteFiles}
              onChange={(e) => setDeleteFiles(e.target.checked)}
              disabled={deleting}
              className="mt-0.5 h-4 w-4 accent-destructive cursor-pointer"
            />
            <div>
              <p className="text-sm font-medium text-text-primary">Also delete site files</p>
              <p className="mt-0.5 text-xs text-text-secondary">
                Permanently remove <span className="font-mono">{deleteOptionsTarget?.subdomain}/public_html</span> from disk. Leave unchecked to keep your files.
              </p>
            </div>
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
              Cancel
            </Button>
            <Button type="submit" variant={deleteFiles ? "destructive" : "primary"} loading={deleting}>
              {deleting ? "Deleting..." : deleteFiles ? "Continue" : "Delete VirtualHost"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Typed Confirmation Modal when delete_files=true */}
      <DestructiveConfirmModal
        open={confirmPurgeTarget !== null}
        onClose={() => setConfirmPurgeTarget(null)}
        title="Confirm File Deletion"
        description={
          confirmPurgeTarget
            ? `This will permanently delete ${confirmPurgeTarget.full_domain} and all files inside ${confirmPurgeTarget.subdomain}/.`
            : ""
        }
        targetLabel="subdomain"
        targetValue={confirmPurgeTarget?.subdomain ?? ""}
        confirmLabel="Delete Domain & Files"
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
