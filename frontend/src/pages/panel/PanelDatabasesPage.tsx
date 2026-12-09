import { Database, ExternalLink, KeyRound, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { Modal } from "@/components/shared/modal";
import { OneTimePasswordModal, type OneTimeExtraField } from "@/components/shared/one-time-password-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, api, type PanelDatabase, type PanelOverview } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

const DB_SUFFIX_RE = /^[a-z0-9_]{1,16}$/;
const MAX_DB_IDENTIFIER_LENGTH = 32;

interface CredentialModalState {
  title: string;
  description: string;
  extraFields: OneTimeExtraField[];
  password: string;
}

export function PanelDatabasesPage() {
  const { user } = useAuth();
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [databases, setDatabases] = useState<PanelDatabase[]>([]);
  const [pmaUrl, setPmaUrl] = useState("");
  const [dbHost, setDbHost] = useState("localhost");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [dbSuffix, setDbSuffix] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [credentialModal, setCredentialModal] = useState<CredentialModalState | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<PanelDatabase | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const suffixInputId = useId();
  const username = user?.username ?? "";

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, dbRes] = await Promise.all([api.panelOverview(), api.panelListDatabases()]);
      setOverview(ov);
      setDatabases(dbRes.databases);
      setPmaUrl(dbRes.pma_url || ov.pma_url);
      setDbHost(dbRes.db_host || "localhost");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load databases.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const maxDatabases = overview?.plan.max_databases ?? 0;
  const atQuota = overview !== null && databases.length >= maxDatabases;

  const trimmedSuffix = dbSuffix.trim();
  const combinedName = `${username}_${trimmedSuffix}`;
  const combinedLength = combinedName.length;
  const exceedsLength = combinedLength > MAX_DB_IDENTIFIER_LENGTH;

  function openCreateModal() {
    setDbSuffix("");
    setCreateError(null);
    setCreateOpen(true);
  }

  function validateSuffix(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) {
      return "Database suffix is required.";
    }
    if (!DB_SUFFIX_RE.test(trimmed)) {
      return "Use 1–16 lowercase letters, numbers, or underscores.";
    }
    if (`${username}_${trimmed}`.length > MAX_DB_IDENTIFIER_LENGTH) {
      return `Combined name cannot exceed ${MAX_DB_IDENTIFIER_LENGTH} characters.`;
    }
    return null;
  }

  function buildCredentialFields(db: PanelDatabase, host: string): OneTimeExtraField[] {
    const hostDisplay = host === "localhost" ? "localhost / 127.0.0.1" : host;
    return [
      { label: "Database Name", value: db.db_name, copyable: true },
      { label: "Database User", value: db.db_user, copyable: true },
      { label: "Host", value: hostDisplay, copyable: true },
    ];
  }

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationErr = validateSuffix(dbSuffix);
    if (validationErr) {
      setCreateError(validationErr);
      return;
    }

    setCreating(true);
    setCreateError(null);
    try {
      const result = await api.panelCreateDatabase(trimmedSuffix);
      setCreateOpen(false);
      await loadData();
      setCredentialModal({
        title: "Database Created",
        description: "Save these MariaDB connection credentials now.",
        extraFields: buildCredentialFields(result.database, result.db_host),
        password: result.password,
      });
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Failed to create database.");
    } finally {
      setCreating(false);
    }
  }

  async function handleResetPassword(db: PanelDatabase) {
    setBusyId(db.id);
    setError(null);
    try {
      const result = await api.panelResetDatabasePassword(db.id);
      setCredentialModal({
        title: "Database Password Reset",
        description: "A new MariaDB password has been generated.",
        extraFields: buildCredentialFields(result.database, result.db_host),
        password: result.password,
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to reset database password.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.panelDeleteDatabase(deleteTarget.id);
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Failed to delete database.");
    } finally {
      setDeleting(false);
    }
  }

  const hostSummary = dbHost === "localhost" ? "localhost / 127.0.0.1" : dbHost;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg font-semibold tracking-tight text-text-primary">Databases</h1>
            {overview ? (
              <span className="rounded-sm border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-secondary tabular-nums">
                {databases.length} / {maxDatabases}
              </span>
            ) : null}
          </div>
          <p className="text-sm text-text-secondary">
            Provision MariaDB databases and users, or manage tables in phpMyAdmin.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadData()} disabled={loading}>
            <RefreshCw className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} strokeWidth={1.75} />
            <span>Refresh</span>
          </Button>
          {pmaUrl ? (
            <a
              href={pmaUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border-hairline bg-surface px-3 text-xs font-medium text-text-primary transition-colors hover:bg-surface-inset"
            >
              <span>Open phpMyAdmin</span>
              <ExternalLink className="h-3.5 w-3.5 text-text-muted" strokeWidth={1.75} />
            </a>
          ) : null}
          <Button type="button" size="sm" onClick={openCreateModal} disabled={loading || atQuota}>
            <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Create Database</span>
          </Button>
        </div>
      </div>

      {atQuota ? (
        <div className="rounded-md border border-status-pending/30 bg-status-pending/10 px-4 py-2.5 text-xs text-text-primary">
          Database quota reached ({databases.length}/{maxDatabases}). Drop an unused database or ask an administrator to upgrade your plan.
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-md border border-border-hairline bg-surface">
        {loading ? (
          <div className="p-6 text-center font-mono text-xs text-text-muted">Loading databases...</div>
        ) : databases.length === 0 ? (
          <div className="p-8 text-center">
            <Database className="mx-auto h-6 w-6 text-text-muted" strokeWidth={1.75} />
            <p className="mt-2 text-sm font-medium text-text-primary">No databases yet</p>
            <p className="mt-1 text-xs text-text-secondary">
              Create a MariaDB database to receive isolated credentials for your PHP applications.
            </p>
            <div className="mt-4">
              <Button type="button" size="sm" onClick={openCreateModal} disabled={atQuota}>
                <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Create Database</span>
              </Button>
            </div>
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border-hairline bg-surface-inset text-[11px] font-medium uppercase tracking-wider text-text-muted">
                <th className="px-4 py-2.5">Database</th>
                <th className="px-4 py-2.5">Username</th>
                <th className="px-4 py-2.5">Host</th>
                <th className="px-4 py-2.5">Created</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-hairline">
              {databases.map((db) => {
                const isBusy = busyId === db.id;
                return (
                  <tr key={db.id} className="hover:bg-surface-inset/50">
                    <td className="px-4 py-3 font-mono text-xs font-medium text-text-primary">{db.db_name}</td>
                    <td className="px-4 py-3 font-mono text-xs text-text-primary">{db.db_user}</td>
                    <td className="px-4 py-3 font-mono text-xs text-text-secondary">{hostSummary}</td>
                    <td className="px-4 py-3 font-mono text-xs text-text-secondary tabular-nums">
                      {formatTimestamp(db.created_at)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleResetPassword(db)}
                          disabled={isBusy}
                        >
                          <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Reset Password</span>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(db);
                          }}
                          disabled={isBusy}
                          aria-label={`Delete ${db.db_name}`}
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Database"
        description="Creates an isolated MariaDB database and dedicated user with full privileges on that database."
        dismissible={!creating}
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          <div>
            <Label htmlFor={suffixInputId}>Database Name</Label>
            <div className="mt-1.5 flex items-center">
              <span className="inline-flex h-9 shrink-0 items-center rounded-l-md border border-r-0 border-border-hairline bg-surface-inset px-2.5 font-mono text-xs text-text-secondary">
                {username}_
              </span>
              <Input
                id={suffixInputId}
                value={dbSuffix}
                onChange={(event) => setDbSuffix(event.target.value.toLowerCase())}
                placeholder="app_db"
                autoComplete="off"
                spellCheck={false}
                maxLength={16}
                disabled={creating}
                className="rounded-l-none font-mono"
                autoFocus
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
              <span className="font-mono text-text-muted truncate">
                Result: {combinedName}
              </span>
              <span
                className={cn(
                  "shrink-0 font-mono tabular-nums",
                  exceedsLength ? "text-destructive" : "text-text-muted",
                )}
              >
                {combinedLength} / {MAX_DB_IDENTIFIER_LENGTH}
              </span>
            </div>
          </div>

          {createError ? (
            <p role="alert" className="text-xs text-destructive">
              {createError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancel
            </Button>
            <Button type="submit" disabled={creating || exceedsLength}>
              {creating ? "Creating..." : "Create Database"}
            </Button>
          </div>
        </form>
      </Modal>

      {credentialModal ? (
        <OneTimePasswordModal
          open={true}
          title={credentialModal.title}
          description={credentialModal.description}
          extraFields={credentialModal.extraFields}
          passwordLabel="Database Password"
          password={credentialModal.password}
          note={`Connect from PHP using host "localhost" or "127.0.0.1".`}
          onAcknowledge={() => setCredentialModal(null)}
        />
      ) : null}

      <DestructiveConfirmModal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete Database"
        description={
          deleteTarget
            ? `Permanently drops MariaDB database "${deleteTarget.db_name}" and revokes user "${deleteTarget.db_user}". All tables and data will be lost.`
            : ""
        }
        targetLabel="database name"
        targetValue={deleteTarget?.db_name ?? ""}
        confirmLabel="Drop Database"
        submitting={deleting}
        error={deleteError}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
