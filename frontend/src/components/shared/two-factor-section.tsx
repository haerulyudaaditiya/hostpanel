import { AlertTriangle } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { Modal } from "@/components/shared/modal";
import { StatusIndicator } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, type Setup2FAResult } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatApiError } from "@/lib/error-messages";

interface TwoFactorSectionProps {
  variant?: "card" | "row";
  disabled?: boolean;
  disabledReason?: string;
  description?: string;
}

export function TwoFactorSection({
  variant = "card",
  disabled = false,
  disabledReason,
  description = "Tambahkan verifikasi kode 6 digit dari aplikasi autentikator saat login.",
}: TwoFactorSectionProps) {
  const { user, refresh } = useAuth();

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
    if (disabled) {
      return;
    }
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
      setSetupError(formatApiError(err, "Gagal menyiapkan 2FA."));
    } finally {
      setSetupLoading(false);
    }
  }

  function openDisableModal() {
    if (disabled) {
      return;
    }
    setDisablePassword("");
    setDisableCode("");
    setDisableError(null);
    setDisableOpen(true);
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
        current_password: user?.has_password ? enablePassword : "",
        code: enableCode.trim(),
      });
      setRecoveryCodes(res.recovery_codes);
      await refresh();
      toast.success("2FA diaktifkan");
    } catch (err) {
      setSetupError(formatApiError(err, "Gagal mengaktifkan 2FA."));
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
        current_password: user?.has_password ? disablePassword : "",
        code: disableCode.trim(),
      });
      setDisableOpen(false);
      await refresh();
      toast.success("2FA dinonaktifkan");
    } catch (err) {
      setDisableError(formatApiError(err, "Gagal menonaktifkan 2FA."));
    } finally {
      setDisabling(false);
    }
  }

  const totpEnabled = Boolean(user?.totp_enabled);
  const helperText = disabled && disabledReason ? disabledReason : description;

  const actionButton = totpEnabled ? (
    <Button
      type="button"
      variant="secondary"
      size={variant === "row" ? "sm" : "default"}
      disabled={disabled}
      onClick={openDisableModal}
      className={variant === "row" ? "h-11 shrink-0 sm:h-9" : undefined}
    >
      Nonaktifkan 2FA
    </Button>
  ) : (
    <Button
      type="button"
      variant={variant === "row" ? "secondary" : "primary"}
      size={variant === "row" ? "sm" : "default"}
      disabled={disabled}
      onClick={() => void openSetupModal()}
      className={variant === "row" ? "h-11 shrink-0 sm:h-9" : undefined}
    >
      Aktifkan 2FA
    </Button>
  );

  return (
    <>
      {variant === "card" ? (
        <section className="surface-card rounded-lg p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
                Autentikasi Dua Faktor (2FA)
              </h3>
              <p className="text-xs text-text-secondary">{helperText}</p>
              <div className="pt-1">
                <StatusIndicator
                  tone={totpEnabled ? "active" : "neutral"}
                  label={totpEnabled ? "Aktif" : "Nonaktif"}
                />
              </div>
            </div>
            {actionButton}
          </div>
        </section>
      ) : (
        <div className="flex flex-col gap-3 py-3.5 first:pt-1 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <p className="text-sm font-medium text-text-primary">Autentikasi Dua Faktor (2FA)</p>
              <StatusIndicator
                tone={totpEnabled ? "active" : "neutral"}
                label={totpEnabled ? "Aktif" : "Nonaktif"}
              />
            </div>
            <p className="text-[13px] text-text-muted">{helperText}</p>
          </div>
          {actionButton}
        </div>
      )}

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
        description={
          user?.has_password
            ? "Masukkan password saat ini dan kode verifikasi untuk menonaktifkan 2FA."
            : "Masukkan kode verifikasi 6 digit atau kode pemulihan untuk menonaktifkan 2FA."
        }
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
    </>
  );
}
