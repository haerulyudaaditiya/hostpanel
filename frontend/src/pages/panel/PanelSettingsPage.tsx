import { ChevronLeft, ChevronRight, KeyRound, Mail, MessageCircle, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { GitHubIcon } from "@/components/auth/github-auth-button";
import { ChangePasswordModal } from "@/components/shared/change-password-modal";
import { CopyButton } from "@/components/shared/copy-button";
import { EmptyState } from "@/components/shared/empty-state";
import { Modal } from "@/components/shared/modal";
import { OneTimePasswordModal } from "@/components/shared/one-time-password-modal";
import { StatusIndicator } from "@/components/shared/status-indicator";
import { TwoFactorSection } from "@/components/shared/two-factor-section";
import { Button, buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  api,
  formatIDR,
  type AuditLogCategory,
  type PanelActivityPage,
  type PanelOverview,
  type SFTPResetResult,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatApiError, formatOAuthError } from "@/lib/error-messages";
import { formatRelativeTime, formatTimestamp } from "@/lib/format";
import { useTheme, type Theme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const ACTIVITY_PAGE_SIZE = 10;

const ACTIVITY_CATEGORY_OPTIONS: { value: AuditLogCategory; label: string }[] = [
  { value: "all", label: "Semua Aktivitas" },
  { value: "auth", label: "Keamanan & Masuk" },
  { value: "domain", label: "Domain" },
  { value: "database", label: "Database" },
  { value: "admin", label: "Tindakan Admin" },
  { value: "impersonation", label: "Mode Bantuan Admin" },
];

const THEME_OPTIONS: { value: Theme; label: string }[] = [
  { value: "light", label: "Terang" },
  { value: "dark", label: "Gelap" },
  { value: "system", label: "Sistem" },
];

export function PanelSettingsPage() {
  const { user, impersonatedBy, setUser, refresh, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [googleOAuthEnabled, setGoogleOAuthEnabled] = useState(false);
  const [githubOAuthEnabled, setGithubOAuthEnabled] = useState(false);
  const [githubAppEnabled, setGithubAppEnabled] = useState(false);
  const [supportWhatsAppUrl, setSupportWhatsAppUrl] = useState("");
  const [supportEmail, setSupportEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [disconnectTarget, setDisconnectTarget] = useState<"google" | "github" | "github_app" | null>(null);
  const [disconnectingProvider, setDisconnectingProvider] = useState(false);
  const [sftpConfirmOpen, setSftpConfirmOpen] = useState(false);
  const [resettingSftp, setResettingSftp] = useState(false);
  const [sftpResult, setSftpResult] = useState<SFTPResetResult | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutAllOpen, setLogoutAllOpen] = useState(false);
  const [loggingOutAll, setLoggingOutAll] = useState(false);

  const activityCategoryId = useId();
  const [activityCategory, setActivityCategory] = useState<AuditLogCategory>("all");
  const [activityPageNum, setActivityPageNum] = useState(1);
  const [activityData, setActivityData] = useState<PanelActivityPage>({
    items: [],
    total: 0,
    page: 1,
    limit: ACTIVITY_PAGE_SIZE,
    offset: 0,
  });
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState<string | null>(null);

  const loadActivity = useCallback(async (nextPage: number, nextCategory: AuditLogCategory) => {
    setActivityLoading(true);
    setActivityError(null);
    try {
      const res = await api.panelListActivity({
        page: nextPage,
        limit: ACTIVITY_PAGE_SIZE,
        category: nextCategory,
      });
      setActivityData(res);
    } catch (err) {
      setActivityError(formatApiError(err, "Gagal memuat aktivitas akun."));
    } finally {
      setActivityLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadActivity(activityPageNum, activityCategory);
  }, [loadActivity, activityPageNum, activityCategory]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, status] = await Promise.all([
        api.panelOverview(),
        api.publicStatus().catch(() => null),
      ]);
      setOverview(data);
      if (status) {
        setGoogleOAuthEnabled(Boolean(status.google_oauth_enabled));
        setGithubOAuthEnabled(Boolean(status.github_oauth_enabled));
        setGithubAppEnabled(Boolean(status.github_app_enabled));
        setSupportWhatsAppUrl(status.support_whatsapp_url.trim());
        setSupportEmail(status.support_email.trim());
      }
    } catch (err) {
      setError(formatApiError(err, "Gagal memuat pengaturan akun."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    const googleStatus = searchParams.get("google");
    const googleError = searchParams.get("google_error");
    const githubStatus = searchParams.get("github");
    const githubError = searchParams.get("github_error");
    const githubAppStatus = searchParams.get("github_app");
    const githubAppError = searchParams.get("github_app_error");
    if (!googleStatus && !googleError && !githubStatus && !githubError && !githubAppStatus && !githubAppError) {
      return;
    }
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("google");
    nextParams.delete("google_error");
    nextParams.delete("github");
    nextParams.delete("github_error");
    nextParams.delete("github_app");
    nextParams.delete("github_app_error");
    setSearchParams(nextParams, { replace: true });

    if (googleStatus === "connected") {
      void refresh();
      toast.success("Akun Google berhasil dihubungkan");
    } else if (googleError) {
      toast.error(formatOAuthError(googleError) ?? "Gagal menghubungkan akun Google.");
    }

    if (githubStatus === "connected") {
      void refresh();
      toast.success("Akun GitHub berhasil dihubungkan");
    } else if (githubError) {
      toast.error(formatOAuthError(githubError) ?? "Gagal menghubungkan akun GitHub.");
    }

    if (githubAppStatus === "installed") {
      void refresh();
      toast.success("GitHub App berhasil dipasang");
    } else if (githubAppError) {
      toast.error(formatOAuthError(githubAppError) ?? "Gagal memasang GitHub App.");
    }
  }, [searchParams, setSearchParams, refresh]);

  async function handleConfirmDisconnect() {
    if (!disconnectTarget) {
      return;
    }
    setDisconnectingProvider(true);
    try {
      const updated =
        disconnectTarget === "google"
          ? await api.disconnectGoogle()
          : disconnectTarget === "github_app"
            ? await api.panelDisconnectGitHubApp()
            : await api.panelDisconnectGitHub();
      setUser(updated);
      toast.success(
        disconnectTarget === "google"
          ? "Koneksi akun Google diputuskan"
          : disconnectTarget === "github_app"
            ? "Koneksi GitHub App diputuskan"
            : "Koneksi akun GitHub diputuskan",
      );
      setDisconnectTarget(null);
    } catch (err) {
      toast.error(
        formatApiError(
          err,
          disconnectTarget === "google"
            ? "Gagal memutuskan koneksi Google."
            : disconnectTarget === "github_app"
              ? "Gagal memutuskan GitHub App."
              : "Gagal memutuskan koneksi GitHub.",
        ),
      );
    } finally {
      setDisconnectingProvider(false);
    }
  }

  async function handleResetSftp() {
    setResettingSftp(true);
    try {
      const res = await api.panelResetSFTPPassword();
      setSftpConfirmOpen(false);
      setSftpResult(res);
      toast.success("Password SFTP dibuat");
    } catch (err) {
      toast.error(formatApiError(err, "Gagal membuat password SFTP."));
    } finally {
      setResettingSftp(false);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await logout();
      navigate("/login", { replace: true });
    } finally {
      setSigningOut(false);
    }
  }

  async function handleLogoutAll() {
    setLoggingOutAll(true);
    try {
      await api.logoutAll();
      setLogoutAllOpen(false);
      setUser(null);
      toast.success("Semua sesi aktif dicabut");
      navigate("/login", { replace: true });
    } catch (err) {
      toast.error(formatApiError(err, "Gagal keluar dari semua perangkat."));
    } finally {
      setLoggingOutAll(false);
    }
  }

  return (
    <div className="w-full space-y-5 pb-16">
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{error}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadOverview()}
            className="h-11 sm:h-9"
          >
            Coba lagi
          </Button>
        </div>
      ) : null}

      {/* Section: Profil & Paket */}
      <section aria-labelledby="settings-profile" className="surface-card rounded-lg p-5">
        <h3
          id="settings-profile"
          className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary"
        >
          Profil & Paket
        </h3>
        <div className="mt-3 divide-y divide-border-hairline">
          <div className="flex flex-col gap-2 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-text-primary">Username</p>
              <p className="text-[13px] text-text-muted">
                Digunakan untuk SFTP, Web Terminal, dan awalan nama database.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm text-text-primary">{user?.username ?? "-"}</span>
              {user?.username ? (
                <CopyButton
                  value={user.username}
                  variant="ghost"
                  size="icon"
                  showLabel={false}
                  label="Salin Username"
                  copiedMessage="Username disalin"
                  className="h-11 w-11 sm:h-8 sm:w-8"
                />
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-text-primary">Email</p>
              <p className="text-[13px] text-text-muted">
                Digunakan untuk masuk ke panel dan notifikasi akun.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:justify-end">
              <span className="break-all text-sm text-text-primary">{user?.email ?? "-"}</span>
              {user ? (
                <StatusIndicator
                  tone={user.email_verified ? "active" : "pending"}
                  label={user.email_verified ? "Terverifikasi" : "Belum terverifikasi"}
                />
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-text-primary">Metode Masuk</p>
              <p className="text-[13px] text-text-muted">
                Cara masuk yang aktif untuk akun Anda.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-text-secondary sm:justify-end">
              {user?.google_linked ? (
                <span className="text-text-primary">Google Terhubung</span>
              ) : null}
              {user?.google_linked && (user?.github_connected || user?.has_password) ? (
                <span aria-hidden="true" className="text-text-muted">
                  ·
                </span>
              ) : null}
              {user?.github_connected ? (
                <span className="text-text-primary">GitHub Terhubung</span>
              ) : null}
              {user?.github_connected && user?.has_password ? (
                <span aria-hidden="true" className="text-text-muted">
                  ·
                </span>
              ) : null}
              {user?.has_password ? (
                <span className="text-text-secondary">Password Lokal</span>
              ) : null}
              {!user?.google_linked && !user?.github_connected && !user?.has_password ? (
                <span className="text-text-muted">-</span>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-text-primary">Paket Aktif</p>
              <p className="text-[13px] text-text-muted">
                Kelola perpanjangan atau upgrade paket melalui menu Tagihan.
              </p>
            </div>
            {loading && !overview ? (
              <Skeleton className="h-5 w-48" />
            ) : overview ? (
              <div className="sm:text-right">
                <p className="font-mono text-sm font-medium text-text-primary tabular-nums">
                  {overview.plan.name} ·{" "}
                  {formatIDR(overview.plan.price_idr)}
                </p>
                <p className="mt-0.5 font-mono text-xs text-text-muted tabular-nums">
                  {overview.plan.disk_quota_mb} MB disk · {overview.plan.max_domains} domain ·{" "}
                  {overview.plan.max_databases} DB · {overview.plan.max_upload_mb} MB upload
                </p>
              </div>
            ) : (
              <span className="font-mono text-xs text-text-muted">-</span>
            )}
          </div>
        </div>
      </section>

      {/* Section: Keamanan & Akses */}
      <section aria-labelledby="settings-security" className="surface-card rounded-lg p-5">
        <h3
          id="settings-security"
          className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary"
        >
          Keamanan & Akses
        </h3>
        <div className="mt-3 divide-y divide-border-hairline">
          <div className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-text-primary">Password Panel</p>
              <p className="text-[13px] text-text-muted">
                {impersonatedBy
                  ? "Dinonaktifkan selama mode bantuan admin."
                  : user?.has_password
                    ? "Mengubah password akan mencabut sesi aktif di perangkat lain."
                    : "Atur password lokal agar Anda juga dapat masuk dengan email dan password."}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={impersonatedBy !== null}
              onClick={() => setPasswordModalOpen(true)}
              className="h-11 sm:h-9"
            >
              <KeyRound className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>{user?.has_password ? "Ubah Password" : "Atur Password"}</span>
            </Button>
          </div>

          <TwoFactorSection
            variant="row"
            disabled={impersonatedBy !== null}
            disabledReason="Perubahan 2FA dinonaktifkan selama Mode Bantuan Admin."
            description="Lindungi akun panel Anda dengan kode 6 digit dari aplikasi autentikator saat login."
          />

          <div className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-sm font-medium text-text-primary">Akses SFTP</p>
              <p className="text-[13px] text-text-muted">
                {impersonatedBy
                  ? "Pembuatan dan reset password SFTP dinonaktifkan selama Mode Bantuan Admin."
                  : overview?.sftp_enabled
                    ? "Demi keamanan, password SFTP tidak disimpan dan tidak dapat dilihat admin. Buat password baru kapan saja, termasuk saat pertama kali menghubungkan SFTP."
                    : "Unggah dan kelola file melalui klien SFTP seperti FileZilla."}
              </p>
              {overview?.sftp_enabled ? (
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-xs text-text-secondary tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    host: <span className="text-text-primary">{overview.sftp_host ?? "-"}</span>
                    {overview.sftp_host ? (
                      <CopyButton
                        value={overview.sftp_host}
                        variant="ghost"
                        size="icon"
                        showLabel={false}
                        label="Salin host SFTP"
                        copiedMessage="Host SFTP disalin"
                        className="h-11 w-11 sm:h-7 sm:w-7"
                      />
                    ) : null}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    port: <span className="text-text-primary">{overview.sftp_port ?? 2222}</span>
                    <CopyButton
                      value={String(overview.sftp_port ?? 2222)}
                      variant="ghost"
                      size="icon"
                      showLabel={false}
                      label="Salin port SFTP"
                      copiedMessage="Port SFTP disalin"
                      className="h-11 w-11 sm:h-7 sm:w-7"
                    />
                  </span>
                  <span className="inline-flex items-center gap-1">
                    Username:{" "}
                    <span className="text-text-primary">
                      {overview.sftp_username ?? user?.username ?? "-"}
                    </span>
                    {(overview.sftp_username ?? user?.username) ? (
                      <CopyButton
                        value={overview.sftp_username ?? user?.username ?? ""}
                        variant="ghost"
                        size="icon"
                        showLabel={false}
                        label="Salin username SFTP"
                        copiedMessage="Username SFTP disalin"
                        className="h-11 w-11 sm:h-7 sm:w-7"
                      />
                    ) : null}
                  </span>
                </div>
              ) : null}
            </div>

            {loading && !overview ? (
              <Skeleton className="h-8 w-36" />
            ) : overview?.sftp_enabled ? (
              <Button
                type="button"
                variant="primary"
                size="sm"
                loading={resettingSftp}
                disabled={impersonatedBy !== null || resettingSftp}
                onClick={() => setSftpConfirmOpen(true)}
                className="h-11 shrink-0 sm:h-9"
              >
                Buat / Reset Password SFTP
              </Button>
            ) : (
              <span className="text-xs text-text-muted">Nonaktif di server ini</span>
            )}
          </div>
        </div>
      </section>

      {/* Section: Akun Terhubung */}
      {googleOAuthEnabled ||
      githubOAuthEnabled ||
      githubAppEnabled ||
      user?.google_linked ||
      user?.github_connected ||
      user?.github_app_installed ? (
        <section aria-labelledby="settings-connected-accounts" className="surface-card rounded-lg p-5">
          <h3
            id="settings-connected-accounts"
            className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary"
          >
            Akun Terhubung
          </h3>

          <div className="mt-3 divide-y divide-border-hairline">
            {googleOAuthEnabled || user?.google_linked ? (
              <div className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <svg
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                      className="h-4 w-4 shrink-0 text-text-primary"
                      fill="currentColor"
                    >
                      <path d="M21.8 12.23c0-.68-.06-1.36-.18-2.02H12v3.83h5.5a4.71 4.71 0 0 1-2.04 3.09v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.46ZM12 22c2.76 0 5.08-.91 6.77-2.47l-3.3-2.56c-.92.62-2.1.98-3.47.98-2.67 0-4.93-1.8-5.74-4.22H2.85v2.64A10.22 10.22 0 0 0 12 22ZM6.26 13.73A6.14 6.14 0 0 1 5.94 12c0-.6.11-1.18.32-1.73V7.63H2.85a10.22 10.22 0 0 0 0 8.74l3.41-2.64ZM12 6.05c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.07 2.98 14.76 2 12 2a10.22 10.22 0 0 0-9.15 5.63l3.41 2.64C7.07 7.85 9.33 6.05 12 6.05Z" />
                    </svg>
                    <p className="text-sm font-medium text-text-primary">Google</p>
                    <StatusIndicator
                      tone={user?.google_linked ? "active" : "neutral"}
                      label={user?.google_linked ? "Terhubung" : "Belum terhubung"}
                    />
                  </div>
                  <p className="mt-0.5 text-[13px] text-text-muted">
                    {impersonatedBy
                      ? "Dinonaktifkan selama mode bantuan admin."
                      : user?.google_linked
                        ? "Digunakan untuk masuk ke panel dengan akun Google Anda."
                        : "Hubungkan Google untuk masuk lebih cepat ke panel."}
                  </p>
                </div>

                {user?.google_linked ? (
                  <Button
                    type="button"
                    variant="destructive-outline"
                    size="sm"
                    disabled={impersonatedBy !== null || disconnectingProvider}
                    onClick={() => setDisconnectTarget("google")}
                    className="h-11 shrink-0 sm:h-9"
                  >
                    Putuskan Koneksi
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={impersonatedBy !== null || !googleOAuthEnabled}
                    onClick={() => window.location.assign("/api/panel/google/connect")}
                    className="h-11 shrink-0 sm:h-9"
                  >
                    Hubungkan Google
                  </Button>
                )}
              </div>
            ) : null}

            {githubOAuthEnabled || user?.github_connected ? (
              <div className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <GitHubIcon className="h-4 w-4 shrink-0 text-text-primary" />
                    <p className="text-sm font-medium text-text-primary">GitHub</p>
                    {user?.github_connected && user.github_username ? (
                      <span className="font-mono text-xs text-text-secondary">
                        @{user.github_username}
                      </span>
                    ) : null}
                    <StatusIndicator
                      tone={user?.github_connected ? "active" : "neutral"}
                      label={user?.github_connected ? "Terhubung" : "Belum terhubung"}
                    />
                  </div>
                  <p className="mt-0.5 text-[13px] text-text-muted">
                    {impersonatedBy
                      ? "Dinonaktifkan selama mode bantuan admin."
                      : user?.github_connected
                        ? "Digunakan untuk masuk ke panel dan integrasi repositori GitHub."
                        : "Hubungkan GitHub untuk masuk lebih cepat dan menyiapkan integrasi repositori."}
                  </p>
                </div>

                {user?.github_connected ? (
                  <Button
                    type="button"
                    variant="destructive-outline"
                    size="sm"
                    disabled={impersonatedBy !== null || disconnectingProvider}
                    onClick={() => setDisconnectTarget("github")}
                    className="h-11 shrink-0 sm:h-9"
                  >
                    Putuskan Koneksi
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={impersonatedBy !== null || !githubOAuthEnabled}
                    onClick={() => window.location.assign("/api/panel/github/connect")}
                    className="h-11 shrink-0 sm:h-9"
                  >
                    Hubungkan GitHub
                  </Button>
                )}
              </div>
            ) : null}

            {githubAppEnabled || user?.github_app_installed ? (
              <div className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <GitHubIcon className="h-4 w-4 shrink-0 text-text-primary" />
                    <p className="text-sm font-medium text-text-primary">
                      Akses Repository (GitHub App)
                    </p>
                    {user?.github_app_installed && user.github_installation_account ? (
                      <span className="font-mono text-xs text-text-secondary">
                        @{user.github_installation_account}
                      </span>
                    ) : null}
                    <StatusIndicator
                      tone={user?.github_app_installed ? "active" : "neutral"}
                      label={user?.github_app_installed ? "Terpasang" : "Belum dipasang"}
                    />
                  </div>
                  <p className="mt-0.5 text-[13px] text-text-muted">
                    {impersonatedBy
                      ? "Dinonaktifkan selama mode bantuan admin."
                      : user?.github_app_installed
                        ? "HostPanel hanya mengakses repository yang Anda izinkan untuk Git Deploy."
                        : "Pilih repository tertentu yang diizinkan untuk HostPanel tanpa membuka seluruh akun GitHub."}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={impersonatedBy !== null || !githubAppEnabled}
                    onClick={() => window.location.assign("/api/panel/github/app/install")}
                    className="h-11 shrink-0 sm:h-9"
                  >
                    {user?.github_app_installed ? "Kelola Repository" : "Pilih Repository"}
                  </Button>
                  {user?.github_app_installed ? (
                    <Button
                      type="button"
                      variant="destructive-outline"
                      size="sm"
                      disabled={impersonatedBy !== null || disconnectingProvider}
                      onClick={() => setDisconnectTarget("github_app")}
                      className="h-11 shrink-0 sm:h-9"
                    >
                      Putuskan
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Section: Preferensi */}
      <section aria-labelledby="settings-preferences" className="surface-card rounded-lg p-5">
        <h3
          id="settings-preferences"
          className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary"
        >
          Preferensi
        </h3>
        <div className="mt-3 flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-text-primary">Tema Tampilan</p>
            <p className="text-[13px] text-text-muted">
              Pilih tampilan terang, gelap, atau ikuti pengaturan perangkat.
            </p>
          </div>
          <SegmentedControl
            ariaLabel="Tema tampilan"
            options={THEME_OPTIONS}
            value={theme}
            onChange={(next) => setTheme(next)}
            size="sm"
          />
        </div>
      </section>

      {/* Section: Kontak Bantuan (optional from .env) */}
      {supportWhatsAppUrl || supportEmail ? (
        <section aria-labelledby="settings-support-contact" className="surface-card rounded-lg p-5">
          <h3
            id="settings-support-contact"
            className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary"
          >
            Kontak Bantuan
          </h3>
          <div className="mt-3 divide-y divide-border-hairline">
            {supportWhatsAppUrl ? (
              <div className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-text-primary">WhatsApp Admin</p>
                  <p className="text-[13px] text-text-muted">
                    Hubungi admin jika ada kendala akun, kuota, atau subdomain.
                  </p>
                </div>
                <a
                  href={supportWhatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-9")}
                >
                  <MessageCircle className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Hubungi melalui WhatsApp</span>
                </a>
              </div>
            ) : null}

            {supportEmail ? (
              <div className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-text-primary">Email Admin</p>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span className="truncate font-mono text-[13px] text-text-secondary">
                      {supportEmail}
                    </span>
                    <CopyButton
                      value={supportEmail}
                      variant="ghost"
                      size="icon"
                      showLabel={false}
                      label="Salin email bantuan"
                      copiedMessage="Email bantuan disalin"
                      className="h-11 w-11 sm:h-7 sm:w-7"
                    />
                  </div>
                </div>
                <a
                  href={`mailto:${supportEmail}`}
                  className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-9")}
                >
                  <Mail className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Kirim Email</span>
                </a>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Section: Aktivitas Akun */}
      <section aria-labelledby="settings-activity" className="surface-card rounded-lg p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3
              id="settings-activity"
              className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary"
            >
              Aktivitas Akun
            </h3>
            <p className="mt-0.5 text-[13px] text-text-muted">
              Riwayat login, perubahan domain atau database, dan tindakan admin pada akun Anda.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor={activityCategoryId} className="sr-only">
              Filter kategori aktivitas akun
            </Label>
            <Select
              id={activityCategoryId}
              value={activityCategory}
              onChange={(e) => {
                setActivityCategory(e.target.value as AuditLogCategory);
                setActivityPageNum(1);
              }}
            >
              {ACTIVITY_CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={activityLoading}
              onClick={() => void loadActivity(activityPageNum, activityCategory)}
              className="h-11 sm:h-9"
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", activityLoading && "animate-spin motion-reduce:animate-none")}
                strokeWidth={1.5}
              />
              <span>Muat ulang</span>
            </Button>
          </div>
        </div>

        {activityError ? (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-sm text-text-primary"
          >
            <span>{activityError}</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void loadActivity(activityPageNum, activityCategory)}
              className="h-11 sm:h-9"
            >
              Coba lagi
            </Button>
          </div>
        ) : activityLoading && activityData.items.length === 0 ? (
          <div className="mt-4 space-y-2.5" aria-busy="true">
            <Skeleton className="h-12 w-full rounded-md" />
            <Skeleton className="h-12 w-full rounded-md" />
            <Skeleton className="h-12 w-full rounded-md" />
          </div>
        ) : activityData.items.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              icon="logs"
              title={activityCategory !== "all" ? "Tidak ada aktivitas yang cocok" : "Belum ada aktivitas"}
              description={
                activityCategory !== "all"
                  ? "Tidak ada aktivitas pada kategori ini."
                  : "Riwayat login, password, domain, dan database tampil di sini."
              }
              action={
                activityCategory !== "all" ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setActivityCategory("all");
                      setActivityPageNum(1);
                    }}
                  >
                    Reset filter
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <>
            <div
              className={cn(
                "mt-4 divide-y divide-border-hairline transition-opacity duration-150",
                activityLoading && "opacity-65",
              )}
            >
              {activityData.items.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-1.5 py-3 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-text-primary">
                        {item.description}
                      </span>
                      {item.by_admin ? (
                        <StatusIndicator
                          tone={item.category === "impersonation" ? "pending" : "info"}
                          label={item.actor_label}
                        />
                      ) : null}
                    </div>
                    <p
                      className="mt-0.5 font-mono text-xs text-text-muted tabular-nums"
                      title={formatTimestamp(item.created_at)}
                    >
                      {formatRelativeTime(item.created_at)} · {formatTimestamp(item.created_at)}
                    </p>
                  </div>

                  <span className="shrink-0 font-mono text-xs text-text-secondary tabular-nums">
                    {item.ip_address || "-"}
                  </span>
                </div>
              ))}
            </div>

            {activityData.total > ACTIVITY_PAGE_SIZE ? (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border-hairline pt-3">
                <p className="font-mono text-xs text-text-muted tabular-nums">
                  Halaman {activityData.page} dari{" "}
                  {Math.max(1, Math.ceil(activityData.total / ACTIVITY_PAGE_SIZE))} ·{" "}
                  {activityData.total} aktivitas
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={activityPageNum <= 1 || activityLoading}
                    onClick={() => setActivityPageNum((prev) => Math.max(1, prev - 1))}
                    className="h-11 sm:h-9"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Sebelumnya</span>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={
                      activityPageNum * ACTIVITY_PAGE_SIZE >= activityData.total || activityLoading
                    }
                    onClick={() => setActivityPageNum((prev) => prev + 1)}
                    className="h-11 sm:h-9"
                  >
                    <span>Berikutnya</span>
                    <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>

      {/* Section: Sesi */}
      <section aria-labelledby="settings-session" className="surface-card rounded-lg p-5">
        <h3
          id="settings-session"
          className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary"
        >
          Sesi
        </h3>
        <div className="mt-3 divide-y divide-border-hairline">
          <div className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-text-primary">Keluar dari Panel</p>
              <p className="text-[13px] text-text-muted">
                Akhiri sesi login Anda pada perangkat ini.
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={signingOut}
              onClick={() => void handleSignOut()}
              className="h-11 sm:h-9"
            >
              <span>Keluar dari Panel</span>
            </Button>
          </div>

          <div className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-text-primary">Keluar dari semua perangkat</p>
              <p className="text-[13px] text-text-muted">
                {impersonatedBy
                  ? "Dinonaktifkan selama mode bantuan admin."
                  : "Cabut seluruh sesi login aktif termasuk browser dan perangkat lain."}
              </p>
            </div>
            <Button
              type="button"
              variant="destructive-outline"
              size="sm"
              disabled={impersonatedBy !== null}
              onClick={() => setLogoutAllOpen(true)}
              className="h-11 sm:h-9"
            >
              <span>Keluar Semua Perangkat</span>
            </Button>
          </div>
        </div>
      </section>

      <ChangePasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} />

      <Modal
        open={disconnectTarget !== null}
        onClose={() => {
          if (!disconnectingProvider) {
            setDisconnectTarget(null);
          }
        }}
        title={
          disconnectTarget === "google"
            ? "Putuskan Koneksi Google?"
            : disconnectTarget === "github_app"
              ? "Putuskan GitHub App?"
              : "Putuskan Koneksi GitHub?"
        }
        description={
          disconnectTarget === "google"
            ? "Akses masuk menggunakan Google akan dihapus dari akun Anda."
            : disconnectTarget === "github_app"
              ? "Tautan instalasi GitHub App akan dihapus dari akun HostPanel. File situs yang sudah terdeploy tetap tersimpan."
              : "Akses masuk menggunakan GitHub dan token koneksi yang tersimpan akan dihapus dari akun Anda."
        }
        dismissible={!disconnectingProvider}
      >
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            disabled={disconnectingProvider}
            onClick={() => setDisconnectTarget(null)}
          >
            Batal
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={disconnectingProvider}
            onClick={() => void handleConfirmDisconnect()}
          >
            {disconnectingProvider ? "Memproses..." : "Putuskan Koneksi"}
          </Button>
        </div>
      </Modal>

      <Modal
        open={logoutAllOpen}
        onClose={() => {
          if (!loggingOutAll) {
            setLogoutAllOpen(false);
          }
        }}
        title="Keluar dari Semua Perangkat?"
        description="Seluruh sesi login aktif Anda akan segera dicabut. Anda perlu masuk kembali untuk mengakses panel."
        dismissible={!loggingOutAll}
      >
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            disabled={loggingOutAll}
            onClick={() => setLogoutAllOpen(false)}
          >
            Batal
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={loggingOutAll}
            onClick={() => void handleLogoutAll()}
          >
            {loggingOutAll ? "Memproses..." : "Keluar Semua"}
          </Button>
        </div>
      </Modal>

      <Modal
        open={sftpConfirmOpen}
        onClose={() => {
          if (!resettingSftp) {
            setSftpConfirmOpen(false);
          }
        }}
        title="Buat / Reset Password SFTP"
        description="Password SFTP baru akan langsung menggantikan password SFTP sebelumnya."
        dismissible={!resettingSftp}
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="secondary"
            disabled={resettingSftp}
            onClick={() => setSftpConfirmOpen(false)}
          >
            Batal
          </Button>
          <Button
            type="button"
            variant="primary"
            loading={resettingSftp}
            onClick={() => void handleResetSftp()}
          >
            {resettingSftp ? "Memproses..." : "Buat Password SFTP"}
          </Button>
        </div>
      </Modal>

      <OneTimePasswordModal
        open={sftpResult !== null}
        title="Password SFTP Baru"
        description="Simpan password ini sekarang sebelum menutup dialog. Password tidak disimpan dan tidak akan ditampilkan lagi."
        usernameLabel="Username"
        username={sftpResult?.username}
        extraFields={
          sftpResult
            ? [
                { label: "Host", value: sftpResult.host, copyable: true },
                { label: "Port", value: String(sftpResult.port), copyable: true },
              ]
            : undefined
        }
        passwordLabel="Password SFTP"
        password={sftpResult?.password ?? ""}
        onAcknowledge={() => setSftpResult(null)}
      />
    </div>
  );
}
