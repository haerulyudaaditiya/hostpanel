import { KeyRound, LogOut, Mail, MessageCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { ChangePasswordModal } from "@/components/shared/change-password-modal";
import { CopyButton } from "@/components/shared/copy-button";
import { Modal } from "@/components/shared/modal";
import { OneTimePasswordModal } from "@/components/shared/one-time-password-modal";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api, formatIDR, type PanelOverview, type SFTPResetResult } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useTheme, type Theme } from "@/lib/theme";

const THEME_OPTIONS: { value: Theme; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

export function PanelSettingsPage() {
  const { user, impersonatedBy, setUser, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();

  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [supportWhatsAppUrl, setSupportWhatsAppUrl] = useState("");
  const [supportEmail, setSupportEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [resettingSftp, setResettingSftp] = useState(false);
  const [sftpResult, setSftpResult] = useState<SFTPResetResult | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutAllOpen, setLogoutAllOpen] = useState(false);
  const [loggingOutAll, setLoggingOutAll] = useState(false);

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
        setSupportWhatsAppUrl(status.support_whatsapp_url.trim());
        setSupportEmail(status.support_email.trim());
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat pengaturan akun.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function handleResetSftp() {
    setResettingSftp(true);
    try {
      const res = await api.panelResetSFTPPassword();
      setSftpResult(res);
      toast.success("Password SFTP berhasil direset");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Gagal mereset password SFTP.");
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
      toast.success("Seluruh sesi aktif telah dicabut.");
      navigate("/login", { replace: true });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Gagal keluar dari semua perangkat.");
    } finally {
      setLoggingOutAll(false);
    }
  }

  return (
    <div className="w-full pb-16">
      <div className="border-b border-border-hairline pb-5">
        <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
          Settings
        </h2>
        <p className="mt-1 text-[14px] text-text-secondary">
          Profil akun, keamanan login, akses SFTP, dan preferensi tampilan panel.
        </p>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-border-hairline py-4 text-sm text-destructive"
        >
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadOverview()}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      {/* Section: Profil & Paket */}
      <section aria-labelledby="settings-profile" className="border-b border-border-hairline py-6">
        <h3
          id="settings-profile"
          className="text-xs font-medium uppercase tracking-[0.08em] text-text-muted"
        >
          Profil & Paket
        </h3>
        <div className="mt-3 divide-y divide-border-hairline/70">
          <div className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-text-primary">Username</p>
              <p className="text-[13px] text-text-muted">Digunakan untuk login dan direktori hosting.</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm text-text-primary">{user?.username ?? "-"}</span>
              {user?.username ? (
                <CopyButton
                  value={user.username}
                  variant="ghost"
                  size="icon"
                  showLabel={false}
                  label="Salin username"
                  copiedMessage="Username disalin"
                  className="h-10 w-10 sm:h-8 sm:w-8"
                />
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-text-primary">Email</p>
              <p className="text-[13px] text-text-muted">Alamat email terdaftar untuk akun ini.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <span className="text-sm text-text-primary">{user?.email ?? "-"}</span>
              {user ? (
                <Badge tone={user.email_verified ? "active" : "pending"}>
                  {user.email_verified ? "Terverifikasi" : "Belum terverifikasi"}
                </Badge>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-text-primary">Metode Masuk</p>
              <p className="text-[13px] text-text-muted">
                Penyedia identitas yang aktif pada akun Anda.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              {user?.google_linked ? (
                <Badge tone="info" dot={false}>
                  Google Terhubung
                </Badge>
              ) : null}
              {user?.has_password ? (
                <Badge tone="neutral" dot={false}>
                  Password Lokal
                </Badge>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-text-primary">Paket Aktif</p>
              <p className="text-[13px] text-text-muted">
                Perubahan paket atau perpanjangan dilakukan melalui admin.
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
      <section aria-labelledby="settings-security" className="border-b border-border-hairline py-6">
        <h3
          id="settings-security"
          className="text-xs font-medium uppercase tracking-[0.08em] text-text-muted"
        >
          Keamanan & Akses
        </h3>
        <div className="mt-3 divide-y divide-border-hairline/70">
          <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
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
            >
              <KeyRound className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>{user?.has_password ? "Ubah Password" : "Atur Password"}</span>
            </Button>
          </div>

          <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-sm font-medium text-text-primary">Akses SFTP</p>
              <p className="text-[13px] text-text-muted">
                Unggah dan kelola file melalui klien SFTP seperti FileZilla.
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
                        className="h-9 w-9 sm:h-6 sm:w-6"
                      />
                    ) : null}
                  </span>
                  <span>
                    port: <span className="text-text-primary">{overview.sftp_port ?? 22}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    user:{" "}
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
                        className="h-9 w-9 sm:h-6 sm:w-6"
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
                variant="secondary"
                size="sm"
                loading={resettingSftp}
                onClick={() => void handleResetSftp()}
              >
                Reset Password SFTP
              </Button>
            ) : (
              <span className="text-xs text-text-muted">Nonaktif di server ini</span>
            )}
          </div>
        </div>
      </section>

      {/* Section: Preferensi */}
      <section aria-labelledby="settings-preferences" className="border-b border-border-hairline py-6">
        <h3
          id="settings-preferences"
          className="text-xs font-medium uppercase tracking-[0.08em] text-text-muted"
        >
          Preferensi
        </h3>
        <div className="mt-3 flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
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
        <section aria-labelledby="settings-support-contact" className="border-b border-border-hairline py-6">
          <h3
            id="settings-support-contact"
            className="text-xs font-medium uppercase tracking-[0.08em] text-text-muted"
          >
            Kontak Bantuan
          </h3>
          <div className="mt-3 divide-y divide-border-hairline/70">
            {supportWhatsAppUrl ? (
              <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-text-primary">WhatsApp Admin</p>
                  <p className="text-[13px] text-text-muted">
                    Hubungi pengelola server untuk kendala akun, kuota, atau subdomain.
                  </p>
                </div>
                <a
                  href={supportWhatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonVariants({ variant: "secondary", size: "sm" })}
                >
                  <MessageCircle className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Hubungi via WhatsApp</span>
                </a>
              </div>
            ) : null}

            {supportEmail ? (
              <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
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
                      className="h-9 w-9 sm:h-6 sm:w-6"
                    />
                  </div>
                </div>
                <a
                  href={`mailto:${supportEmail}`}
                  className={buttonVariants({ variant: "secondary", size: "sm" })}
                >
                  <Mail className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Kirim Email</span>
                </a>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Section: Sesi */}
      <section aria-labelledby="settings-session" className="py-6">
        <h3
          id="settings-session"
          className="text-xs font-medium uppercase tracking-[0.08em] text-text-muted"
        >
          Sesi
        </h3>
        <div className="mt-3 divide-y divide-border-hairline/70">
          <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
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
            >
              {!signingOut ? <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} /> : null}
              <span>Keluar dari Panel</span>
            </Button>
          </div>

          <div className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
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
              variant="secondary"
              size="sm"
              disabled={impersonatedBy !== null}
              onClick={() => setLogoutAllOpen(true)}
              className="text-destructive hover:border-destructive/40 hover:bg-destructive/10"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Keluar Semua Perangkat</span>
            </Button>
          </div>
        </div>
      </section>

      <ChangePasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} />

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

      <OneTimePasswordModal
        open={sftpResult !== null}
        title="Password SFTP Direset"
        description="Simpan kredensial SFTP baru ini sebelum menutup dialog."
        usernameLabel="SFTP Username"
        username={sftpResult?.username}
        extraFields={
          sftpResult
            ? [
                { label: "Host", value: sftpResult.host, copyable: true },
                { label: "Port", value: String(sftpResult.port), copyable: true },
              ]
            : undefined
        }
        passwordLabel="Password SFTP Baru"
        password={sftpResult?.password ?? ""}
        onAcknowledge={() => setSftpResult(null)}
      />
    </div>
  );
}
