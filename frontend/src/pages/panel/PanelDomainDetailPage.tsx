import { ChevronRight, Clock, ExternalLink, FileText, FolderOpen, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { DomainEnvTab } from "@/components/panel/DomainEnvTab";
import { DomainGitDeployTab } from "@/components/panel/DomainGitDeployTab";
import { CopyButton } from "@/components/shared/copy-button";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { Modal } from "@/components/shared/modal";
import { StatusIndicator } from "@/components/shared/status-indicator";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  api,
  type DomainStack,
  type FrameworkAction,
  type FrameworkActionResult,
  type PHPOptions,
  type PanelDomain,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatApiError } from "@/lib/error-messages";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

type DomainTab = "settings" | "git" | "env";

const FRAMEWORK_ACTION_LABELS: Record<FrameworkAction, string> = {
  laravel_storage_link: "Laravel Storage Link",
  laravel_optimize_clear: "Laravel Bersihkan Cache",
  laravel_migrate: "Laravel Jalankan Migrasi",
  ci4_cache_clear: "CodeIgniter 4 Bersihkan Cache",
  ci4_migrate: "CodeIgniter 4 Jalankan Migrasi",
};

function formatDuration(ms: number): string {
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)} dtk`;
  }
  return `${ms} ms`;
}

function stackLabel(stack: DomainStack | undefined): string {
  if (stack === "laravel") return "Laravel";
  if (stack === "ci4") return "CodeIgniter 4";
  return "PHP Native";
}

const DOCROOT_SUBPATH_RE = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,63}$/;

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

export function PanelDomainDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { impersonatedBy } = useAuth();
  const impersonating = impersonatedBy !== null;
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab");
  const activeTab: DomainTab = rawTab === "git" ? "git" : rawTab === "env" ? "env" : "settings";

  const [domain, setDomain] = useState<PanelDomain | null>(null);
  const [phpOptions, setPhpOptions] = useState<PHPOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [phpVersionDraft, setPhpVersionDraft] = useState("8.3");
  const [docrootDraft, setDocrootDraft] = useState("");
  const [maintenanceDraft, setMaintenanceDraft] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const [deleteOptionsOpen, setDeleteOptionsOpen] = useState(false);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [confirmPurgeOpen, setConfirmPurgeOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [runningAction, setRunningAction] = useState<FrameworkAction | null>(null);
  const [pendingMigrateAction, setPendingMigrateAction] = useState<FrameworkAction | null>(null);
  const [frameworkResult, setFrameworkResult] = useState<FrameworkActionResult | null>(null);
  const [frameworkError, setFrameworkError] = useState<string | null>(null);
  const [detectingStack, setDetectingStack] = useState(false);

  const phpLabelId = useId();
  const docrootInputId = useId();
  const maintenanceId = useId();
  const deleteFilesId = useId();
  const settingsTabId = useId();
  const gitTabId = useId();
  const envTabId = useId();
  const settingsPanelId = useId();
  const gitPanelId = useId();
  const envPanelId = useId();

  const numericId = id && /^\d+$/.test(id) ? Number(id) : null;

  const syncDrafts = useCallback((next: PanelDomain) => {
    setPhpVersionDraft(next.php_version);
    setDocrootDraft(next.docroot_subpath ?? "");
    setMaintenanceDraft(next.maintenance_mode);
  }, []);

  const loadData = useCallback(
    async (silent = false) => {
      if (numericId === null) {
        setDomain(null);
        setNotFound(true);
        setError(null);
        setLoading(false);
        return;
      }
      if (!silent) {
        setLoading(true);
      }
      setError(null);
      setNotFound(false);
      try {
        const [domains, opts] = await Promise.all([
          api.panelListDomains(),
          api.panelGetPHPOptions(),
        ]);
        const matched = domains.find((item) => item.id === numericId) ?? null;
        setPhpOptions(opts);
        if (!matched) {
          setDomain(null);
          setNotFound(true);
        } else {
          setDomain(matched);
          syncDrafts(matched);
        }
      } catch (err) {
        setError(formatApiError(err, "Gagal memuat detail domain."));
      } finally {
        setLoading(false);
      }
    },
    [numericId, syncDrafts],
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  function setTab(next: DomainTab) {
    const params = new URLSearchParams(searchParams);
    params.set("tab", next);
    setSearchParams(params, { replace: true });
  }

  const settingsDirty =
    domain !== null &&
    (phpVersionDraft !== domain.php_version ||
      docrootDraft !== (domain.docroot_subpath ?? "") ||
      maintenanceDraft !== domain.maintenance_mode);

  async function handleSaveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!domain || !settingsDirty) {
      return;
    }
    const validationErr = validateDocrootSubpath(docrootDraft);
    if (validationErr) {
      setSettingsError(validationErr);
      return;
    }

    const phpChanged = phpVersionDraft !== domain.php_version;
    const otherChanged =
      docrootDraft !== (domain.docroot_subpath ?? "") ||
      maintenanceDraft !== domain.maintenance_mode;

    setSavingSettings(true);
    setSettingsError(null);
    let current = domain;
    try {
      if (phpChanged) {
        current = await api.panelSwitchDomainPHP(current.id, phpVersionDraft);
        setDomain(current);
      }
      if (otherChanged) {
        current = await api.panelUpdateDomainSettings(current.id, {
          docroot_subpath: docrootDraft,
          maintenance_mode: maintenanceDraft,
        });
        setDomain(current);
      }
      syncDrafts(current);
      toast.success(`Pengaturan ${current.full_domain} disimpan`);
    } catch (err) {
      setSettingsError(formatApiError(err, "Gagal menyimpan pengaturan domain."));
    } finally {
      setSavingSettings(false);
    }
  }

  async function executeDelete(purgeFiles: boolean) {
    if (!domain) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.panelDeleteDomain(domain.id, purgeFiles);
      setDeleteOptionsOpen(false);
      setConfirmPurgeOpen(false);
      toast.success(
        purgeFiles
          ? `${domain.full_domain} dan file terkait dihapus`
          : `Domain ${domain.full_domain} dihapus, file tetap tersimpan`,
      );
      navigate("/panel/domains", { replace: true });
    } catch (err) {
      setDeleteError(formatApiError(err, "Gagal menghapus domain."));
    } finally {
      setDeleting(false);
    }
  }

  function handleDeleteOptionSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!domain) {
      return;
    }
    if (deleteFiles) {
      setDeleteOptionsOpen(false);
      setDeleteError(null);
      setConfirmPurgeOpen(true);
      return;
    }
    void executeDelete(false);
  }

  async function executeFrameworkAction(action: FrameworkAction) {
    if (!domain || runningAction !== null || impersonating) {
      return;
    }
    setPendingMigrateAction(null);
    setRunningAction(action);
    setFrameworkError(null);
    try {
      const res = await api.panelRunFrameworkAction(domain.id, action);
      setFrameworkResult(res);
      const label = FRAMEWORK_ACTION_LABELS[action];
      if (res.timed_out) {
        toast.error(`${label} melewati batas waktu 60 detik`);
      } else if (res.exit_code === 0) {
        toast.success(`${label} selesai`);
      } else {
        toast.error(`${label} gagal (exit code ${res.exit_code})`);
      }
    } catch (err) {
      setFrameworkError(formatApiError(err, "Gagal menjalankan aksi framework."));
    } finally {
      setRunningAction(null);
    }
  }

  async function handleRedetectStack() {
    if (detectingStack) {
      return;
    }
    setDetectingStack(true);
    try {
      await loadData(true);
    } finally {
      setDetectingStack(false);
    }
  }

  function triggerFrameworkAction(action: FrameworkAction) {
    if (runningAction !== null || impersonating) {
      return;
    }
    if (action === "laravel_migrate" || action === "ci4_migrate") {
      setPendingMigrateAction(action);
      return;
    }
    void executeFrameworkAction(action);
  }

  if (loading) {
    return (
      <div className="space-y-5" aria-busy="true">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-24 w-full rounded-lg" />
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-72 w-full rounded-lg" />
      </div>
    );
  }

  if (error && !domain) {
    return (
      <div className="space-y-4">
        <Link
          to="/panel/domains"
          className="inline-flex items-center gap-1 text-xs font-medium text-text-secondary hover:text-text-primary"
        >
          Kembali ke Domain
        </Link>
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadData(false)}>
            Coba lagi
          </Button>
        </div>
      </div>
    );
  }

  if (notFound || !domain) {
    return (
      <section className="surface-card space-y-3 rounded-lg p-6">
        <h2 className="text-base font-semibold text-text-primary">Domain tidak ditemukan</h2>
        <p className="text-sm text-text-secondary">
          Subdomain yang Anda cari tidak tersedia atau sudah dihapus dari akun ini.
        </p>
        <div className="pt-1">
          <Link
            to="/panel/domains"
            className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-9")}
          >
            Kembali ke Daftar Domain
          </Link>
        </div>
      </section>
    );
  }

  const phpVersions = phpOptions?.enabled_php_versions ?? ["8.2", "8.3", "8.4"];
  const docrootPreview = `/${domain.subdomain}/public_html${docrootDraft ? `/${docrootDraft}` : ""}`;
  const filesUrl = `/panel/files?path=${encodeURIComponent(`/${domain.subdomain}/public_html`)}`;
  const logsUrl = `/panel/logs?domain=${encodeURIComponent(domain.subdomain)}`;
  const cronUrl = `/panel/cron?domain=${encodeURIComponent(String(domain.id))}`;

  return (
    <div className="space-y-5">
      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs text-text-muted">
        <Link
          to="/panel/domains"
          className="shrink-0 font-medium text-text-secondary transition-colors [@media(hover:hover)]:hover:text-text-primary"
        >
          Domain
        </Link>
        <ChevronRight className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        <span className="truncate font-mono text-text-primary">{domain.full_domain}</span>
      </nav>

      {/* Workspace Top Bar */}
      <section className="surface-card flex flex-col gap-4 rounded-lg p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="truncate font-mono text-lg font-semibold tracking-tight text-text-primary sm:text-xl">
              {domain.full_domain}
            </h2>
            <CopyButton
              value={`https://${domain.full_domain}`}
              variant="ghost"
              size="icon"
              showLabel={false}
              label={`Salin URL ${domain.full_domain}`}
              copiedMessage="URL domain disalin"
              className="h-11 w-11 shrink-0 text-text-muted hover:text-text-primary sm:h-7 sm:w-7"
            />
            <StatusIndicator
              tone={domain.maintenance_mode ? "pending" : "active"}
              label={domain.maintenance_mode ? "Pemeliharaan" : "Aktif"}
            />
          </div>
          <p className="font-mono text-xs text-text-muted tabular-nums">
            /{domain.subdomain}/public_html
            {domain.docroot_subpath ? `/${domain.docroot_subpath}` : ""} · PHP {domain.php_version}{" "}
            · Dibuat {formatTimestamp(domain.created_at)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={filesUrl}
            className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-9")}
          >
            <FolderOpen className="h-4 w-4" strokeWidth={1.5} />
            <span>Buka File Manager</span>
          </Link>
          <Link
            to={logsUrl}
            className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-9")}
          >
            <FileText className="h-4 w-4" strokeWidth={1.5} />
            <span>Lihat Log Situs</span>
          </Link>
          <Link
            to={cronUrl}
            className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-9")}
          >
            <Clock className="h-4 w-4" strokeWidth={1.5} />
            <span>Cron Jobs</span>
          </Link>
          <a
            href={`https://${domain.full_domain}`}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-9")}
          >
            <span>Buka Situs</span>
            <ExternalLink className="h-3.5 w-3.5 text-text-muted" strokeWidth={1.5} />
          </a>
        </div>
      </section>

      {/* URL-Synced Flat Underline Tabs */}
      <div
        role="tablist"
        aria-label="Menu workspace domain"
        className="flex items-center gap-6 overflow-x-auto border-b border-border-hairline"
      >
        <button
          id={settingsTabId}
          type="button"
          role="tab"
          aria-selected={activeTab === "settings"}
          aria-controls={settingsPanelId}
          onClick={() => setTab("settings")}
          className={cn(
            "-mb-px inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-1 text-sm font-medium transition-colors sm:min-h-10 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent",
            activeTab === "settings"
              ? "border-brand-accent text-text-primary"
              : "border-transparent text-text-secondary [@media(hover:hover)]:hover:text-text-primary",
          )}
        >
          Pengaturan
        </button>
        <button
          id={gitTabId}
          type="button"
          role="tab"
          aria-selected={activeTab === "git"}
          aria-controls={gitPanelId}
          onClick={() => setTab("git")}
          className={cn(
            "-mb-px inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-1 text-sm font-medium transition-colors sm:min-h-10 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent",
            activeTab === "git"
              ? "border-brand-accent text-text-primary"
              : "border-transparent text-text-secondary [@media(hover:hover)]:hover:text-text-primary",
          )}
        >
          Git Deploy
        </button>
        <button
          id={envTabId}
          type="button"
          role="tab"
          aria-selected={activeTab === "env"}
          aria-controls={envPanelId}
          onClick={() => setTab("env")}
          className={cn(
            "-mb-px inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-1 text-sm font-medium transition-colors sm:min-h-10 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent",
            activeTab === "env"
              ? "border-brand-accent text-text-primary"
              : "border-transparent text-text-secondary [@media(hover:hover)]:hover:text-text-primary",
          )}
        >
          Environment (.env)
        </button>
      </div>

      {/* Tab Content */}
      {activeTab === "settings" ? (
        <div
          id={settingsPanelId}
          role="tabpanel"
          aria-labelledby={settingsTabId}
          className="space-y-5"
        >
          <section className="surface-card rounded-lg p-5">
            <div>
              <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
                Pengaturan Domain
              </h3>
              <p className="mt-1 text-xs text-text-secondary">
                Atur versi PHP, Document Root, dan status pemeliharaan untuk domain ini.
              </p>
            </div>

            <form onSubmit={(e) => void handleSaveSettings(e)} className="mt-5 space-y-5">
              <div>
                <span
                  id={phpLabelId}
                  className="block text-xs font-medium text-text-secondary"
                >
                  Versi PHP
                </span>
                <SegmentedControl
                  ariaLabelledBy={phpLabelId}
                  mono
                  className="mt-2"
                  value={phpVersionDraft}
                  onChange={(ver) => {
                    setPhpVersionDraft(ver);
                    setSettingsError(null);
                  }}
                  options={phpVersions.map((ver) => ({
                    value: ver,
                    label: `PHP ${ver}`,
                    disabled: savingSettings,
                  }))}
                />
              </div>

              <div>
                <Label htmlFor={docrootInputId}>Document Root Subfolder</Label>
                <Input
                  id={docrootInputId}
                  value={docrootDraft}
                  onChange={(e) => {
                    setDocrootDraft(e.target.value);
                    setSettingsError(null);
                  }}
                  placeholder="Kosong untuk public_html, atau isi: public"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={savingSettings}
                  className="mt-1.5 h-11 font-mono sm:h-9"
                />
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    aria-pressed={docrootDraft === ""}
                    disabled={savingSettings}
                    onClick={() => {
                      setDocrootDraft("");
                      setSettingsError(null);
                    }}
                    className={cn(
                      "h-11 sm:h-8",
                      docrootDraft === "" &&
                        "border-brand-accent bg-brand-accent/10 text-text-primary",
                    )}
                  >
                    public_html (standar)
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    aria-pressed={docrootDraft === "public"}
                    disabled={savingSettings}
                    onClick={() => {
                      setDocrootDraft("public");
                      setSettingsError(null);
                    }}
                    className={cn(
                      "h-11 sm:h-8",
                      docrootDraft === "public" &&
                        "border-brand-accent bg-brand-accent/10 text-text-primary",
                    )}
                  >
                    public_html/public (Laravel / CI4)
                  </Button>
                </div>
                <p className="mt-2 truncate rounded-md border border-border-hairline bg-surface-inset px-3 py-2 font-mono text-xs text-text-secondary">
                  {docrootPreview}
                </p>
              </div>

              <div className="flex items-start justify-between gap-4 rounded-md border border-border-hairline bg-surface-inset px-3.5 py-3">
                <div>
                  <Label htmlFor={maintenanceId} className="cursor-pointer">
                    Mode Pemeliharaan
                  </Label>
                  <p className="mt-0.5 text-xs text-text-secondary">
                    Tampilkan halaman pemeliharaan sementara tanpa mengubah file situs Anda.
                  </p>
                </div>
                <Switch
                  id={maintenanceId}
                  checked={maintenanceDraft}
                  onCheckedChange={(checked) => {
                    setMaintenanceDraft(checked);
                    setSettingsError(null);
                  }}
                  disabled={savingSettings}
                />
              </div>

              {settingsError ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {settingsError}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-3">
                {settingsDirty ? (
                  <span className="text-xs text-text-muted">Perubahan belum disimpan</span>
                ) : null}
                <Button
                  type="submit"
                  size="sm"
                  loading={savingSettings}
                  disabled={!settingsDirty || savingSettings}
                  className="h-11 sm:h-9"
                >
                  {savingSettings ? "Menyimpan..." : "Simpan Pengaturan"}
                </Button>
              </div>
            </form>
          </section>

          <section className="surface-card space-y-5 rounded-lg p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
                  Aksi Cepat Framework
                </h3>
                <p className="mt-1 text-xs text-text-secondary">
                  Jalankan perintah pemeliharaan di dalam{" "}
                  <span className="font-mono text-text-primary">public_html</span> menggunakan{" "}
                  <span className="font-mono text-text-primary">PHP {domain.php_version}</span> ·{" "}
                  Terdeteksi:{" "}
                  <span className="font-medium text-text-primary">
                    {stackLabel(domain.detected_stack)}
                  </span>
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={detectingStack}
                disabled={detectingStack || runningAction !== null}
                onClick={() => void handleRedetectStack()}
                className="min-h-11 sm:min-h-8"
              >
                Deteksi Ulang
              </Button>
            </div>

            {impersonating ? (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-md border border-status-pending/30 bg-status-pending/10 px-3.5 py-2.5 text-xs text-text-primary"
              >
                <ShieldAlert
                  className="mt-0.5 h-4 w-4 shrink-0 text-status-pending"
                  strokeWidth={1.5}
                />
                <p>Aksi cepat framework dinonaktifkan selama Mode Bantuan Admin.</p>
              </div>
            ) : null}

            {domain.detected_stack === "laravel" ? (
              <div className="space-y-2.5 rounded-md border border-border-hairline bg-surface-inset p-4">
                <p className="text-xs font-medium text-text-primary">
                  Laravel (<span className="font-mono">artisan</span>)
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={runningAction === "laravel_storage_link"}
                    disabled={impersonating || runningAction !== null}
                    onClick={() => triggerFrameworkAction("laravel_storage_link")}
                    className="min-h-11 sm:min-h-9"
                  >
                    Storage Link
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={runningAction === "laravel_optimize_clear"}
                    disabled={impersonating || runningAction !== null}
                    onClick={() => triggerFrameworkAction("laravel_optimize_clear")}
                    className="min-h-11 sm:min-h-9"
                  >
                    Bersihkan Cache
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={runningAction === "laravel_migrate"}
                    disabled={impersonating || runningAction !== null}
                    onClick={() => triggerFrameworkAction("laravel_migrate")}
                    className="min-h-11 sm:min-h-9"
                  >
                    Jalankan Migrasi
                  </Button>
                </div>
              </div>
            ) : domain.detected_stack === "ci4" ? (
              <div className="space-y-2.5 rounded-md border border-border-hairline bg-surface-inset p-4">
                <p className="text-xs font-medium text-text-primary">
                  CodeIgniter 4 (<span className="font-mono">spark</span>)
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={runningAction === "ci4_cache_clear"}
                    disabled={impersonating || runningAction !== null}
                    onClick={() => triggerFrameworkAction("ci4_cache_clear")}
                    className="min-h-11 sm:min-h-9"
                  >
                    Bersihkan Cache
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    loading={runningAction === "ci4_migrate"}
                    disabled={impersonating || runningAction !== null}
                    onClick={() => triggerFrameworkAction("ci4_migrate")}
                    className="min-h-11 sm:min-h-9"
                  >
                    Jalankan Migrasi
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border-hairline bg-surface-inset px-4 py-3 text-xs text-text-muted">
                <span>
                  Tidak terdeteksi Laravel (<span className="font-mono">artisan</span>) atau
                  CodeIgniter 4 (<span className="font-mono">spark</span>) di{" "}
                  <span className="font-mono">public_html</span>.
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  loading={detectingStack}
                  disabled={detectingStack}
                  onClick={() => void handleRedetectStack()}
                  className="min-h-9 sm:min-h-7"
                >
                  Deteksi Ulang
                </Button>
              </div>
            )}

            {frameworkError ? (
              <p role="alert" className="text-xs font-medium text-destructive">
                {frameworkError}
              </p>
            ) : null}

            {frameworkResult ? (
              <div className="space-y-2.5 rounded-md border border-border-hairline bg-surface-inset p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2.5 text-xs">
                    <span className="font-medium text-text-primary">
                      {FRAMEWORK_ACTION_LABELS[frameworkResult.action]}
                    </span>
                    <StatusIndicator
                      tone={
                        frameworkResult.timed_out
                          ? "warning"
                          : frameworkResult.exit_code === 0
                            ? "active"
                            : "danger"
                      }
                      label={
                        frameworkResult.timed_out
                          ? "Timeout"
                          : frameworkResult.exit_code === 0
                            ? "Berhasil"
                            : "Gagal"
                      }
                    />
                    <span className="font-mono text-[11px] text-text-muted tabular-nums">
                      exit {frameworkResult.exit_code} ·{" "}
                      {formatDuration(frameworkResult.duration_ms)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <CopyButton
                      value={frameworkResult.output || "(Tidak ada output)"}
                      variant="ghost"
                      size="sm"
                      label="Salin"
                      copiedMessage="Output disalin"
                      className="min-h-9 sm:min-h-7"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setFrameworkResult(null)}
                      className="min-h-9 sm:min-h-7"
                    >
                      Tutup
                    </Button>
                  </div>
                </div>
                <pre className="max-h-64 overflow-auto rounded-sm border border-border-hairline bg-canvas p-3 font-mono text-xs leading-relaxed text-text-primary whitespace-pre-wrap break-words">
                  {frameworkResult.output || "(Tidak ada output)"}
                </pre>
              </div>
            ) : null}
          </section>

          <section className="surface-card rounded-lg border-destructive/25 p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
                  Zona Berbahaya
                </h3>
                <p className="mt-1 text-xs text-text-secondary">
                  Hapus konfigurasi subdomain {domain.full_domain}. Anda dapat memilih untuk tetap
                  menyimpan atau menghapus file situs.
                </p>
              </div>
              <Button
                type="button"
                variant="destructive-outline"
                size="sm"
                onClick={() => {
                  setDeleteFiles(false);
                  setDeleteError(null);
                  setDeleteOptionsOpen(true);
                }}
                className="h-11 shrink-0 sm:h-9"
              >
                Hapus Domain
              </Button>
            </div>
          </section>
        </div>
      ) : activeTab === "git" ? (
        <div id={gitPanelId} role="tabpanel" aria-labelledby={gitTabId}>
          <DomainGitDeployTab domain={domain} onDeployed={() => void loadData(true)} />
        </div>
      ) : (
        <div id={envPanelId} role="tabpanel" aria-labelledby={envTabId}>
          <DomainEnvTab domain={domain} />
        </div>
      )}

      {/* Migration Confirmation Modal */}
      <Modal
        open={pendingMigrateAction !== null}
        onClose={() => {
          if (runningAction === null) {
            setPendingMigrateAction(null);
          }
        }}
        title="Konfirmasi Jalankan Migrasi"
        description={
          pendingMigrateAction === "laravel_migrate"
            ? `Perintah php artisan migrate --force akan dijalankan pada ${domain.full_domain}.`
            : `Perintah php spark migrate akan dijalankan pada ${domain.full_domain}.`
        }
        dismissible={runningAction === null}
      >
        <div className="space-y-4">
          <p className="text-sm text-text-secondary">
            Migrasi database dapat mengubah struktur tabel aplikasi Anda. Pastikan cadangan
            database sudah tersedia sebelum melanjutkan.
          </p>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPendingMigrateAction(null)}
              disabled={runningAction !== null}
            >
              Batal
            </Button>
            <Button
              type="button"
              loading={runningAction !== null}
              onClick={() => {
                if (pendingMigrateAction) {
                  void executeFrameworkAction(pendingMigrateAction);
                }
              }}
            >
              Jalankan Migrasi
            </Button>
          </div>
        </div>
      </Modal>

      {/* Delete Options Modal */}
      <Modal
        open={deleteOptionsOpen}
        onClose={() => {
          if (!deleting) {
            setDeleteOptionsOpen(false);
          }
        }}
        title="Hapus Domain"
        description={`Hapus konfigurasi domain ${domain.full_domain}.`}
        dismissible={!deleting}
        preventCloseAutoFocus={confirmPurgeOpen}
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
                <span className="font-mono">{domain.subdomain}/public_html</span> dari disk.
                Biarkan tidak dicentang untuk menyimpan file.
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
              onClick={() => setDeleteOptionsOpen(false)}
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
        open={confirmPurgeOpen}
        onClose={() => setConfirmPurgeOpen(false)}
        title="Konfirmasi Hapus Domain & File"
        description={`${domain.full_domain} dan seluruh file di ${domain.subdomain}/ akan dihapus permanen.`}
        targetLabel="subdomain"
        targetValue={domain.subdomain}
        confirmLabel="Hapus Domain & File"
        submitting={deleting}
        error={deleteError}
        onConfirm={() => executeDelete(true)}
      />
    </div>
  );
}
