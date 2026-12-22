import { AlertTriangle } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ChangePasswordModal } from "@/components/shared/change-password-modal";
import { CopyButton } from "@/components/shared/copy-button";
import { Modal } from "@/components/shared/modal";
import { StatusIndicator } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, api, type Setup2FAResult } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export function AdminSecurityPage() {
  const { user, refresh } = useAuth();
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);

  const [setupOpen, setSetupOpen] = useState(false);
  const [setupLoading, setSetupLoading] = useState(false);
  const [setupData, setSetupData] = useState<Setup2FAResult | null>(null);
  const [enablePassword, setEnablePassword] = useState("");
  const [enableCode, setEnableCode] = useState("");
  const [enabling, setEnabling] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

  const [disableOpen, setDisableOpen] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [disabling, setDisabling] = useState(false);
  const [disableError, setDisableError] = useState<string | null>(null);

  const qrCanvasRef = useRef<HTMLCanvasElement>(null);
  const enablePassId = useId();
  const enableCodeId = useId();
  const disablePassId = useId();
  const disableCodeId = useId();

  useEffect(() => {
    const canvas = qrCanvasRef.current;
    if (!setupOpen || !setupData?.otpauth_url || !canvas || recoveryCodes) {
      return;
    }
    void QRCode.toCanvas(canvas, setupData.otpauth_url, {
      width: 196,
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#0E1412",
        light: "#FFFFFF",
      },
    }).catch(() => {
      setSetupError("QR code gagal ditampilkan. Gunakan kunci manual di bawah ini.");
    });
  }, [setupOpen, setupData, recoveryCodes]);

  async function openSetupModal() {
    setSetupOpen(true);
    setSetupLoading(true);
    setSetupData(null);
    setEnablePassword("");
    setEnableCode("");
    setSetupError(null);
    setRecoveryCodes(null);
    try {
      const res = await api.setup2FA();
      setSetupData(res);
    } catch (err) {
      setSetupError(err instanceof ApiError ? err.message : "Gagal menyiapkan 2FA.");
    } finally {
      setSetupLoading(false);
    }
  }

  async function handleEnable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enableCode.trim()) {
      setSetupError("Masukkan kode 6 digit dari aplikasi autentikator.");
      return;
    }
    setEnabling(true);
    setSetupError(null);
    try {
      const res = await api.enable2FA({
        current_password: enablePassword,
        code: enableCode.trim(),
      });
      setRecoveryCodes(res.recovery_codes);
      await refresh();
      toast.success("Autentikasi dua faktor (2FA) berhasil diaktifkan");
    } catch (err) {
      setSetupError(err instanceof ApiError ? err.message : "Gagal mengaktifkan 2FA.");
    } finally {
      setEnabling(false);
    }
  }

  async function handleDisable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disableCode.trim()) {
      setDisableError("Masukkan kode 6 digit atau kode pemulihan.");
      return;
    }
    setDisabling(true);
    setDisableError(null);
    try {
      await api.disable2FA({
        current_password: disablePassword,
        code: disableCode.trim(),
      });
      setDisableOpen(false);
      await refresh();
      toast.success("Autentikasi dua faktor (2FA) dinonaktifkan");
    } catch (err) {
      setDisableError(err instanceof ApiError ? err.message : "Gagal menonaktifkan 2FA.");
    } finally {
      setDisabling(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
          Keamanan Akun
        </h2>
        <p className="mt-1 text-[14px] text-text-secondary">
          Kelola password dan perlindungan autentikasi dua faktor untuk akun admin.
        </p>
      </div>

      {user?.role === "admin" ? (
        <section className="surface-card rounded-lg p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
                Autentikasi Dua Faktor (2FA)
              </h3>
              <p className="text-xs text-text-secondary">
                Tambahkan verifikasi kode 6 digit dari aplikasi autentikator saat masuk ke panel
                admin.
              </p>
              <div className="pt-1">
                <StatusIndicator
                  tone={user.totp_enabled ? "active" : "neutral"}
                  label={user.totp_enabled ? "Aktif" : "Nonaktif"}
                />
              </div>
            </div>
            {user.totp_enabled ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setDisablePassword("");
                  setDisableCode("");
                  setDisableError(null);
                  setDisableOpen(true);
                }}
              >
                Nonaktifkan 2FA
              </Button>
            ) : (
              <Button type="button" onClick={() => void openSetupModal()}>
                Aktifkan 2FA
              </Button>
            )}
          </div>
        </section>
      ) : null}

      <section className="surface-card rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
              Password Akun
            </h3>
            <p className="text-xs text-text-secondary">
              Akun: <span className="font-mono text-text-primary">{user?.email ?? "-"}</span>
            </p>
          </div>
          <Button type="button" variant="secondary" onClick={() => setPasswordModalOpen(true)}>
            Ubah Password
          </Button>
        </div>
      </section>

      <ChangePasswordModal
        open={passwordModalOpen}
        onClose={() => setPasswordModalOpen(false)}
      />

      <Modal
        open={setupOpen}
        onClose={() => {
          if (!enabling) {
            setSetupOpen(false);
          }
        }}
        title={recoveryCodes ? "Simpan Kode Pemulihan" : "Aktifkan Autentikasi Dua Faktor"}
        description={
          recoveryCodes
            ? "Simpan 8 kode pemulihan ini di tempat aman. Kode hanya ditampilkan satu kali."
            : "Pindai QR code dengan aplikasi autentikator Anda, lalu masukkan kode verifikasi."
        }
        dismissible={!enabling}
      >
        {recoveryCodes ? (
          <div className="space-y-4">
            <div
              role="note"
              className="flex items-start gap-2.5 rounded-md border border-status-pending/30 bg-status-pending/10 px-3.5 py-3 text-xs text-text-primary"
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-status-pending"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <p className="leading-relaxed">
                Setiap kode pemulihan hanya dapat digunakan satu kali jika Anda kehilangan akses ke
                aplikasi autentikator.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-md border border-border-hairline bg-surface-inset p-3.5 font-mono text-sm tabular-nums text-text-primary">
              {recoveryCodes.map((code) => (
                <span key={code} className="text-center">
                  {code}
                </span>
              ))}
            </div>

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-between">
              <CopyButton
                value={recoveryCodes.join("\n")}
                variant="secondary"
                label="Salin Semua"
                copiedMessage="Semua kode pemulihan disalin"
              />
              <Button type="button" onClick={() => setSetupOpen(false)}>
                Selesai
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleEnable(e)} className="space-y-4">
            {setupLoading ? (
              <p className="py-6 text-center text-xs text-text-muted">Menyiapkan QR code...</p>
            ) : setupData ? (
              <>
                <div className="flex justify-center rounded-md border border-border-hairline bg-surface-inset p-4">
                  <canvas ref={qrCanvasRef} className="rounded-sm" />
                </div>

                <div className="space-y-1.5">
                  <Label>Kunci Manual</Label>
                  <div className="flex items-center gap-2 rounded-md border border-border-hairline bg-surface-inset px-3 py-2">
                    <code className="flex-1 truncate font-mono text-xs text-text-primary">
                      {setupData.secret}
                    </code>
                    <CopyButton
                      value={setupData.secret}
                      variant="ghost"
                      size="icon"
                      showLabel={false}
                      label="Salin kunci manual"
                      copiedMessage="Kunci manual disalin"
                    />
                  </div>
                </div>

                {user?.has_password ? (
                  <div className="space-y-1.5">
                    <Label htmlFor={enablePassId}>Password Saat Ini</Label>
                    <Input
                      id={enablePassId}
                      type="password"
                      autoComplete="current-password"
                      value={enablePassword}
                      onChange={(e) => setEnablePassword(e.target.value)}
                      disabled={enabling}
                      required
                    />
                  </div>
                ) : null}

                <div className="space-y-1.5">
                  <Label htmlFor={enableCodeId}>Kode 6 Digit</Label>
                  <Input
                    id={enableCodeId}
                    type="text"
                    autoComplete="one-time-code"
                    placeholder="123456"
                    value={enableCode}
                    onChange={(e) => setEnableCode(e.target.value)}
                    disabled={enabling}
                    className="font-mono tracking-wider"
                    required
                  />
                </div>
              </>
            ) : null}

            {setupError ? (
              <p role="alert" className="text-xs font-medium text-destructive">
                {setupError}
              </p>
            ) : null}

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setSetupOpen(false)}
                disabled={enabling}
              >
                Batal
              </Button>
              <Button type="submit" loading={enabling} disabled={setupLoading || !setupData}>
                {enabling ? "Mengaktifkan..." : "Verifikasi & Aktifkan"}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        open={disableOpen}
        onClose={() => {
          if (!disabling) {
            setDisableOpen(false);
          }
        }}
        title="Nonaktifkan 2FA"
        description="Masukkan password saat ini dan kode verifikasi untuk menonaktifkan 2FA."
        dismissible={!disabling}
      >
        <form onSubmit={(e) => void handleDisable(e)} className="space-y-4">
          {user?.has_password ? (
            <div className="space-y-1.5">
              <Label htmlFor={disablePassId}>Password Saat Ini</Label>
              <Input
                id={disablePassId}
                type="password"
                autoComplete="current-password"
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
                disabled={disabling}
                required
              />
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor={disableCodeId}>Kode 6 Digit atau Kode Pemulihan</Label>
            <Input
              id={disableCodeId}
              type="text"
              autoComplete="one-time-code"
              placeholder="123456 atau XXXX-XXXX"
              value={disableCode}
              onChange={(e) => setDisableCode(e.target.value)}
              disabled={disabling}
              className="font-mono tracking-wider"
              required
            />
          </div>

          {disableError ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {disableError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDisableOpen(false)}
              disabled={disabling}
            >
              Batal
            </Button>
            <Button type="submit" variant="destructive" loading={disabling}>
              {disabling ? "Menonaktifkan..." : "Nonaktifkan 2FA"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
