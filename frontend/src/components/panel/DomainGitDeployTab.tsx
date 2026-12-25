import { AlertTriangle, ChevronDown, ChevronRight, Search } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { Modal } from "@/components/shared/modal";
import { StatusIndicator } from "@/components/shared/status-indicator";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  ApiError,
  api,
  type DomainGitConfig,
  type GitDeployLog,
  type GitHubRepo,
  type GitPostDeployPreset,
  type PanelDomain,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatApiError, formatOAuthError } from "@/lib/error-messages";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

interface DomainGitDeployTabProps {
  domain: PanelDomain;
  onDeployed?: () => void;
}

function isGitHubAuthError(err: unknown): boolean {
  if (!(err instanceof ApiError)) {
    return false;
  }
  if (err.code === "GITHUB_TOKEN_REVOKED" || err.status === 401) {
    return true;
  }
  return /kedaluwarsa|dicabut|authentication failed|bad credentials/i.test(err.message);
}

export function DomainGitDeployTab({ domain, onDeployed }: DomainGitDeployTabProps) {
  const { user, impersonatedBy, refresh } = useAuth();
  const isImpersonating = impersonatedBy !== null;
  const [searchParams, setSearchParams] = useSearchParams();
  const installHref = `/api/panel/github/app/install?return_to=${encodeURIComponent(
    `/panel/domains/${domain.id}?tab=git`,
  )}`;
  const repoSearchId = useId();
  const repoSelectId = useId();
  const branchSelectId = useId();
  const postDeploySelectId = useId();
  const autoDeployId = useId();

  const [loading, setLoading] = useState(false);
  const [githubAppEnabled, setGithubAppEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [githubAuthError, setGithubAuthError] = useState(false);
  const [config, setConfig] = useState<DomainGitConfig | null>(null);
  const [logs, setLogs] = useState<GitDeployLog[]>([]);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [oneTimeSecret, setOneTimeSecret] = useState("");

  const [repos, setRepos] = useState<GitHubRepo[]>([]);
  const [repoSearch, setRepoSearch] = useState("");
  const [selectedRepo, setSelectedRepo] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  const [selectedBranch, setSelectedBranch] = useState("main");
  const [postDeployPreset, setPostDeployPreset] = useState<GitPostDeployPreset>("none");
  const [autoDeploy, setAutoDeploy] = useState(false);
  const [loadingBranches, setLoadingBranches] = useState(false);

  const [saving, setSaving] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [confirmFirstDeployOpen, setConfirmFirstDeployOpen] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [expandedLogId, setExpandedLogId] = useState<number | null>(null);

  const loadGitData = useCallback(
    async (domainId: number) => {
      setLoading(true);
      setError(null);
      setGithubAuthError(false);
      setOneTimeSecret("");
      try {
        const status = await api.publicStatus().catch(() => null);
        const appMode = Boolean(status?.github_app_enabled);
        setGithubAppEnabled(appMode);
        const canFetchRepos = appMode ? Boolean(user?.github_app_installed) : Boolean(user?.github_connected);

        const [gitResult, reposResult] = await Promise.allSettled([
          api.panelGetDomainGit(domainId),
          canFetchRepos ? api.panelListGitHubRepos() : Promise.resolve([]),
        ]);

        if (gitResult.status === "fulfilled") {
          const gitRes = gitResult.value;
          setConfig(gitRes.config);
          setLogs(gitRes.logs);
          setWebhookUrl(gitRes.webhook_url);
          if (gitRes.config) {
            setSelectedRepo(gitRes.config.repo_full_name);
            setSelectedBranch(gitRes.config.branch);
            setPostDeployPreset(gitRes.config.post_deploy_preset ?? "none");
            setAutoDeploy(gitRes.config.auto_deploy);
          } else {
            setSelectedRepo("");
            setSelectedBranch("main");
            setPostDeployPreset("none");
            setAutoDeploy(false);
          }
        } else {
          setError(formatApiError(gitResult.reason, "Gagal memuat konfigurasi Git Deploy."));
        }

        if (reposResult.status === "fulfilled") {
          setRepos(reposResult.value);
        } else if (isGitHubAuthError(reposResult.reason)) {
          setRepos([]);
          setGithubAuthError(true);
        } else {
          setRepos([]);
          setError((prev) =>
            prev ?? formatApiError(reposResult.reason, "Gagal memuat daftar repositori GitHub."),
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [user?.github_connected, user?.github_app_installed],
  );

  useEffect(() => {
    void loadGitData(domain.id);
  }, [domain.id, loadGitData]);

  useEffect(() => {
    const appStatus = searchParams.get("github_app");
    const appError = searchParams.get("github_app_error");
    if (!appStatus && !appError) {
      return;
    }
    const next = new URLSearchParams(searchParams);
    next.delete("github_app");
    next.delete("github_app_error");
    setSearchParams(next, { replace: true });

    if (appStatus === "installed") {
      toast.success("Akses repository GitHub diperbarui");
      void refresh();
      void loadGitData(domain.id);
    } else if (appError) {
      toast.error(formatOAuthError(appError) ?? "Gagal memperbarui akses GitHub App.");
    }
  }, [searchParams, setSearchParams, refresh, loadGitData, domain.id]);

  const canAccessGitHub = githubAppEnabled
    ? Boolean(user?.github_app_installed)
    : Boolean(user?.github_connected);

  useEffect(() => {
    if (!canAccessGitHub || !selectedRepo) {
      setBranches([]);
      return;
    }
    const [owner, repo] = selectedRepo.split("/");
    if (!owner || !repo) {
      return;
    }
    let active = true;
    setLoadingBranches(true);
    void api
      .panelListGitHubBranches(owner, repo)
      .then((list) => {
        if (!active) {
          return;
        }
        setBranches(list);
        if (list.length > 0 && !list.includes(selectedBranch)) {
          const match = repos.find((r) => r.full_name === selectedRepo);
          setSelectedBranch(
            match && list.includes(match.default_branch) ? match.default_branch : list[0],
          );
        }
      })
      .catch((err) => {
        if (!active) {
          return;
        }
        setBranches([]);
        if (isGitHubAuthError(err)) {
          setGithubAuthError(true);
        }
      })
      .finally(() => {
        if (active) {
          setLoadingBranches(false);
        }
      });
    return () => {
      active = false;
    };
  }, [canAccessGitHub, selectedRepo, selectedBranch, repos]);

  const filteredRepos = useMemo(() => {
    const q = repoSearch.trim().toLowerCase();
    if (!q) {
      return repos;
    }
    return repos.filter((r) => r.full_name.toLowerCase().includes(q));
  }, [repos, repoSearch]);

  const repoOptions = useMemo(() => {
    if (!selectedRepo || filteredRepos.some((r) => r.full_name === selectedRepo)) {
      return filteredRepos;
    }
    return [
      {
        full_name: selectedRepo,
        private: false,
        default_branch: selectedBranch || "main",
        updated_at: "",
        html_url: "",
      },
      ...filteredRepos,
    ];
  }, [filteredRepos, selectedRepo, selectedBranch]);

  const configDirty =
    config === null
      ? selectedRepo !== "" && selectedBranch !== ""
      : selectedRepo !== config.repo_full_name ||
        selectedBranch !== config.branch ||
        postDeployPreset !== config.post_deploy_preset ||
        autoDeploy !== config.auto_deploy;

  async function handleSave(regenerateSecret = false) {
    if (!selectedRepo || !selectedBranch) {
      setError("Pilih repositori dan branch terlebih dahulu.");
      return;
    }
    if (regenerateSecret) {
      setRegenerating(true);
    } else {
      setSaving(true);
    }
    setError(null);
    try {
      const res = await api.panelUpsertDomainGit(domain.id, {
        repo_full_name: selectedRepo,
        branch: selectedBranch,
        auto_deploy: autoDeploy,
        post_deploy_preset: postDeployPreset,
        regenerate_secret: regenerateSecret,
      });
      setConfig(res.config);
      setWebhookUrl(res.webhook_url);
      if (res.webhook_secret) {
        setOneTimeSecret(res.webhook_secret);
      }
      toast.success(
        regenerateSecret ? "Webhook secret baru dibuat" : "Konfigurasi Git Deploy disimpan",
      );
    } catch (err) {
      if (isGitHubAuthError(err)) {
        setGithubAuthError(true);
      }
      setError(formatApiError(err, "Gagal menyimpan konfigurasi Git Deploy."));
    } finally {
      setSaving(false);
      setRegenerating(false);
    }
  }

  async function executeDeploy() {
    setDeploying(true);
    setError(null);
    try {
      await api.panelDeployDomainGit(domain.id);
      toast.success("Deploy berhasil dijalankan");
      const latest = await api.panelGetDomainGit(domain.id);
      setConfig(latest.config);
      setLogs(latest.logs);
      onDeployed?.();
    } catch (err) {
      if (isGitHubAuthError(err)) {
        setGithubAuthError(true);
      }
      const msg = formatApiError(err, "Deploy gagal dijalankan. Periksa riwayat log deploy.");
      setError(msg);
      toast.error(msg);
      const latest = await api.panelGetDomainGit(domain.id).catch(() => null);
      if (latest) {
        setConfig(latest.config);
        setLogs(latest.logs);
      }
    } finally {
      setDeploying(false);
    }
  }

  function handleDeployClick() {
    if (!config) {
      return;
    }
    if (!config.last_deployed_at) {
      setConfirmFirstDeployOpen(true);
      return;
    }
    void executeDeploy();
  }

  async function handleDisconnect() {
    setDisconnecting(true);
    setError(null);
    try {
      await api.panelDeleteDomainGit(domain.id);
      setConfig(null);
      setOneTimeSecret("");
      setSelectedRepo("");
      setSelectedBranch("main");
      setPostDeployPreset("none");
      setAutoDeploy(false);
      setDisconnectOpen(false);
      toast.success("Koneksi repositori diputuskan. File situs tetap tersimpan.");
    } catch (err) {
      setError(formatApiError(err, "Gagal memutuskan repositori."));
    } finally {
      setDisconnecting(false);
    }
  }

  const busy = saving || deploying || regenerating || disconnecting;

  if (githubAppEnabled === null && loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-56 w-full rounded-lg" />
        <Skeleton className="h-36 w-full rounded-lg" />
      </div>
    );
  }

  if (githubAppEnabled && !user?.github_app_installed) {
    return (
      <section className="surface-card rounded-lg p-5">
        <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
          Pasang GitHub App untuk Git Deploy
        </h3>
        <p className="mt-1.5 text-sm text-text-secondary">
          Pilih repository tertentu yang diizinkan untuk HostPanel. Login GitHub tidak pernah
          mengakses kode privat Anda secara otomatis.
        </p>
        <div className="mt-4">
          {isImpersonating ? (
            <Button type="button" variant="primary" size="sm" disabled className="h-11 sm:h-9">
              Pilih Repository di GitHub
            </Button>
          ) : (
            <a
              href={installHref}
              className={cn(buttonVariants({ variant: "primary", size: "sm" }), "h-11 sm:h-9")}
            >
              Pilih Repository di GitHub
            </a>
          )}
        </div>
      </section>
    );
  }

  if (!githubAppEnabled && !user?.github_connected) {
    return (
      <section className="surface-card rounded-lg p-5">
        <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
          Hubungkan Akun GitHub
        </h3>
        <p className="mt-1.5 text-sm text-text-secondary">
          Akun GitHub belum terhubung. Hubungkan akun GitHub di menu Pengaturan untuk memilih
          repositori dan mengaktifkan deploy otomatis ke folder{" "}
          <span className="font-mono text-xs text-text-primary">
            /{domain.subdomain}/public_html
          </span>
          .
        </p>
        <div className="mt-4">
          <Link
            to="/panel/settings"
            className={cn(buttonVariants({ variant: "primary", size: "sm" }), "h-11 sm:h-9")}
          >
            Buka Pengaturan
          </Link>
        </div>
      </section>
    );
  }

  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-56 w-full rounded-lg" />
        <Skeleton className="h-36 w-full rounded-lg" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {githubAuthError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" strokeWidth={1.5} />
            <span>Koneksi GitHub kedaluwarsa atau dicabut.</span>
          </div>
          {isImpersonating ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled
              className="h-11 sm:h-9"
            >
              Hubungkan Ulang GitHub
            </Button>
          ) : (
            <a
              href={githubAppEnabled ? installHref : "/api/panel/github/connect"}
              className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-9")}
            >
              {githubAppEnabled ? "Hubungkan Ulang GitHub App" : "Hubungkan Ulang GitHub"}
            </a>
          )}
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          {error}
        </div>
      ) : null}

      {isImpersonating ? (
        <div
          role="status"
          className="rounded-lg border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-xs text-text-primary"
        >
          Perubahan konfigurasi dan deploy dinonaktifkan selama mode bantuan admin.
        </div>
      ) : null}

      <section className="surface-card space-y-4 rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
              Konfigurasi Repositori
            </h3>
            <p className="mt-1 text-xs text-text-secondary">
              {githubAppEnabled && user?.github_installation_account ? (
                <>
                  Terhubung ke GitHub App ·{" "}
                  <span className="font-mono text-text-primary">
                    @{user.github_installation_account}
                  </span>
                </>
              ) : (
                <>
                  Deploy repositori GitHub langsung ke{" "}
                  <span className="font-mono text-text-primary">/{domain.subdomain}/public_html</span>.
                </>
              )}
            </p>
          </div>
          {githubAppEnabled && !isImpersonating ? (
            <a
              href={installHref}
              className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-8")}
            >
              Kelola Akses Repository
            </a>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={repoSearchId}>Cari Repositori</Label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
              strokeWidth={1.5}
            />
            <Input
              id={repoSearchId}
              type="text"
              value={repoSearch}
              onChange={(e) => setRepoSearch(e.target.value)}
              placeholder="Filter owner/repo..."
              className="h-11 pl-9 sm:h-9"
              disabled={busy || isImpersonating}
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={repoSelectId}>Repositori</Label>
            <Select
              id={repoSelectId}
              value={selectedRepo}
              onChange={(e) => setSelectedRepo(e.target.value)}
              disabled={busy || isImpersonating}
              className="h-11 w-full sm:h-9"
            >
              <option value="">Pilih repositori...</option>
              {repoOptions.map((repo) => (
                <option key={repo.full_name} value={repo.full_name}>
                  {repo.full_name}
                  {repo.updated_at ? (repo.private ? " (Privat)" : " (Publik)") : ""}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={branchSelectId}>Branch</Label>
            <Select
              id={branchSelectId}
              value={selectedBranch}
              onChange={(e) => setSelectedBranch(e.target.value)}
              disabled={busy || isImpersonating || !selectedRepo || loadingBranches}
              className="h-11 w-full sm:h-9"
            >
              {branches.length === 0 ? (
                <option value={selectedBranch}>
                  {loadingBranches ? "Memuat..." : selectedBranch}
                </option>
              ) : (
                branches.map((branch) => (
                  <option key={branch} value={branch}>
                    {branch}
                  </option>
                ))
              )}
            </Select>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={postDeploySelectId}>Langkah Pasca-Deploy</Label>
          <Select
            id={postDeploySelectId}
            value={postDeployPreset}
            onChange={(e) => setPostDeployPreset(e.target.value as GitPostDeployPreset)}
            disabled={busy || isImpersonating}
            className="h-11 w-full sm:h-9"
          >
            <option value="none">Tidak ada (PHP Native / Statis)</option>
            <option value="composer_install">Composer Install (Laravel / CodeIgniter 4)</option>
          </Select>
          {postDeployPreset === "composer_install" ? (
            <p className="text-xs text-text-secondary">
              Menjalankan{" "}
              <span className="font-mono text-[11px] text-text-primary">
                composer install --no-dev --optimize-autoloader --no-scripts
              </span>{" "}
              dengan PHP {domain.php_version} (batas 512 MB, timeout 3 menit) jika{" "}
              <span className="font-mono text-[11px] text-text-primary">composer.json</span> tersedia.
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border-hairline bg-surface-inset px-3.5 py-3">
          <div>
            <Label htmlFor={autoDeployId} className="cursor-pointer text-sm font-medium text-text-primary">
              {githubAppEnabled ? "Auto-Deploy Otomatis saat Push" : "Auto-Deploy Webhook"}
            </Label>
            <p className="mt-0.5 text-xs text-text-secondary">
              Jalankan deploy otomatis setiap ada push ke branch terpilih.
            </p>
          </div>
          <Switch
            id={autoDeployId}
            checked={autoDeploy}
            onCheckedChange={setAutoDeploy}
            disabled={busy || isImpersonating}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="sm"
              loading={saving}
              disabled={busy || isImpersonating || !configDirty || !selectedRepo || !selectedBranch}
              onClick={() => void handleSave(false)}
              className="h-11 sm:h-9"
            >
              Simpan Konfigurasi
            </Button>
            {config ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={deploying}
                disabled={busy || isImpersonating}
                onClick={handleDeployClick}
                className="h-11 sm:h-9"
              >
                Deploy Sekarang
              </Button>
            ) : null}
          </div>
          {config ? (
            <Button
              type="button"
              variant="destructive-outline"
              size="sm"
              disabled={busy || isImpersonating}
              onClick={() => setDisconnectOpen(true)}
              className="h-11 sm:h-9"
            >
              Putuskan Repo
            </Button>
          ) : null}
        </div>
      </section>

      {!githubAppEnabled && config && (autoDeploy || config.auto_deploy) ? (
        <section className="surface-card space-y-3 rounded-lg p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
                Pengaturan Webhook
              </h3>
              <p className="mt-1 text-xs text-text-secondary">
                Tambahkan URL dan secret berikut pada menu Webhooks di repositori GitHub Anda.
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={regenerating}
              disabled={busy || isImpersonating}
              onClick={() => void handleSave(true)}
              className="h-11 sm:h-9"
            >
              Buat Ulang Secret
            </Button>
          </div>

          <div className="space-y-1">
            <p className="text-xs font-medium text-text-secondary">Webhook URL</p>
            <div className="flex items-center gap-2 rounded-md border border-border-hairline bg-surface-inset px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-text-primary">
                {webhookUrl}
              </span>
              <CopyButton
                value={webhookUrl}
                variant="ghost"
                size="icon"
                showLabel={false}
                label="Salin Webhook URL"
                copiedMessage="Webhook URL disalin"
                className="h-11 w-11 shrink-0 sm:h-7 sm:w-7"
              />
            </div>
          </div>

          {oneTimeSecret ? (
            <div className="space-y-1 rounded-md border border-status-pending/35 bg-status-pending/10 p-3">
              <p className="text-xs font-medium text-text-primary">
                Webhook Secret (tampil sekali, segera simpan di GitHub)
              </p>
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-text-primary">
                  {oneTimeSecret}
                </span>
                <CopyButton
                  value={oneTimeSecret}
                  variant="ghost"
                  size="icon"
                  showLabel={false}
                  label="Salin Webhook Secret"
                  copiedMessage="Webhook Secret disalin"
                  className="h-11 w-11 shrink-0 sm:h-7 sm:w-7"
                />
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="surface-card space-y-3 rounded-lg p-5">
        <div>
          <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
            Riwayat Deploy
          </h3>
          <p className="mt-1 text-xs text-text-secondary">
            Menampilkan 10 proses deploy terakhir untuk domain ini.
          </p>
        </div>

        {logs.length === 0 ? (
          <p className="text-xs text-text-muted">Belum ada riwayat deploy untuk domain ini.</p>
        ) : (
          <div className="divide-y divide-border-hairline rounded-md border border-border-hairline">
            {logs.map((entry) => {
              const expanded = expandedLogId === entry.id;
              return (
                <div key={entry.id} className="px-3.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => setExpandedLogId(expanded ? null : entry.id)}
                    aria-expanded={expanded}
                    className="flex w-full items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                      {expanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-text-muted" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-text-muted" />
                      )}
                      <StatusIndicator
                        tone={entry.status === "success" ? "active" : "danger"}
                        label={entry.status === "success" ? "Berhasil" : "Gagal"}
                      />
                      <span className="font-mono text-xs text-text-primary">
                        {entry.commit_sha ? entry.commit_sha.slice(0, 7) : "-"}
                      </span>
                      <span className="text-xs text-text-secondary">
                        {entry.trigger === "webhook" ? "Webhook" : "Manual"}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-text-muted tabular-nums">
                      {entry.duration_ms} ms · {formatTimestamp(entry.created_at)}
                    </span>
                  </button>
                  {expanded ? (
                    <div className="mt-2 space-y-1 pl-6">
                      {entry.commit_message ? (
                        <p className="text-xs text-text-secondary">{entry.commit_message}</p>
                      ) : null}
                      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-inset p-2.5 font-mono text-[11px] text-text-primary">
                        {entry.output || "Tidak ada log output."}
                      </pre>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <Modal
        open={confirmFirstDeployOpen}
        onClose={() => {
          if (!deploying) {
            setConfirmFirstDeployOpen(false);
          }
        }}
        title="Konfirmasi Deploy Pertama"
        description={
          config
            ? `File yang ada di /${domain.subdomain}/public_html (kecuali file .env) akan diganti dengan isi repositori ${config.repo_full_name} (${config.branch}).`
            : undefined
        }
        dismissible={!deploying}
      >
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            disabled={deploying}
            onClick={() => setConfirmFirstDeployOpen(false)}
          >
            Batal
          </Button>
          <Button
            type="button"
            variant="primary"
            loading={deploying}
            onClick={() => {
              setConfirmFirstDeployOpen(false);
              void executeDeploy();
            }}
          >
            Ya, Deploy Sekarang
          </Button>
        </div>
      </Modal>

      <Modal
        open={disconnectOpen}
        onClose={() => {
          if (!disconnecting) {
            setDisconnectOpen(false);
          }
        }}
        title="Putuskan Repositori?"
        description="Konfigurasi Git Deploy dan webhook akan dihapus. File situs yang sudah ada di public_html tetap tersimpan."
        dismissible={!disconnecting}
      >
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            disabled={disconnecting}
            onClick={() => setDisconnectOpen(false)}
          >
            Batal
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={disconnecting}
            onClick={() => void handleDisconnect()}
          >
            {disconnecting ? "Memproses..." : "Putuskan Repo"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
