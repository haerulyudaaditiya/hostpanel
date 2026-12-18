import { Mail } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { AuthAlert, AuthShell } from "@/components/auth/auth-shell";
import { TurnstileWidget } from "@/components/auth/turnstile-widget";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuthPublicConfig } from "@/hooks/use-auth-public-config";
import { ApiError, api } from "@/lib/api";

const RESEND_COOLDOWN_SEC = 60;

export function ForgotPasswordPage() {
  const { turnstileSiteKey } = useAuthPublicConfig();
  const requiresTurnstile = Boolean(turnstileSiteKey);

  const [email, setEmail] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorShakeKey, setErrorShakeKey] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  function triggerError(msg: string) {
    setErrorMessage(msg);
    setErrorShakeKey((k) => k + 1);
  }

  async function submitResetRequest(targetEmail: string, token: string | null) {
    setSubmitting(true);
    setErrorMessage(null);
    try {
      await api.forgotPassword({
        email: targetEmail,
        turnstile_token: token ?? undefined,
      });
      setSent(true);
      setCooldown(RESEND_COOLDOWN_SEC);
      toast.success("Permintaan atur ulang password telah diproses.");
    } catch (err) {
      setTurnstileResetSignal((prev) => prev + 1);
      if (err instanceof ApiError) {
        triggerError(err.message);
      } else {
        triggerError("Gagal mengirim permintaan reset password. Silakan coba lagi.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@") || !trimmedEmail.split("@")[1]?.includes(".")) {
      triggerError("Masukkan alamat email yang valid.");
      return;
    }
    if (requiresTurnstile && !turnstileToken) {
      triggerError("Selesaikan verifikasi keamanan terlebih dahulu.");
      return;
    }
    await submitResetRequest(trimmedEmail, turnstileToken);
  }

  async function handleResend() {
    if (cooldown > 0 || submitting) {
      return;
    }
    if (requiresTurnstile) {
      setSent(false);
      setTurnstileResetSignal((prev) => prev + 1);
      return;
    }
    await submitResetRequest(email.trim(), null);
  }

  return (
    <AuthShell
      title={sent ? "Periksa kotak masuk Anda" : "Lupa password?"}
      description={
        sent
          ? `Jika ${email.trim()} terdaftar, kami akan mengirim tautan pengaturan ulang password.`
          : "Masukkan email akun Anda untuk menerima tautan pengaturan ulang password."
      }
      artworkTitle={["Akses akun aman.", "Pulihkan kapan saja."]}
    >
      {sent ? (
        <div className="space-y-4">
          <div className="surface-card flex items-start gap-3.5 rounded-[14px] p-5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-surface-inset text-text-primary">
              <Mail className="h-4 w-4" strokeWidth={1.5} />
            </div>
            <p className="text-sm leading-relaxed text-text-secondary">
              Periksa folder utama atau spam pada kotak masuk email Anda. Tautan reset password
              hanya berlaku sementara demi keamanan akun.
            </p>
          </div>

          <Button
            type="button"
            variant="secondary"
            className="h-11 sm:h-10 w-full rounded-[10px]"
            loading={submitting}
            disabled={cooldown > 0}
            onClick={() => void handleResend()}
          >
            {cooldown > 0 ? (
              <span className="tabular-nums">Kirim ulang tautan ({cooldown} detik)</span>
            ) : (
              "Kirim ulang tautan"
            )}
          </Button>
        </div>
      ) : (
        <>
          <AuthAlert tone="error" message={errorMessage} shakeKey={errorShakeKey} />

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="forgot-email">Email</Label>
              <Input
                id="forgot-email"
                name="email"
                type="email"
                autoComplete="email"
                spellCheck={false}
                autoFocus
                placeholder="email@contoh.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={submitting}
                className="h-11 sm:h-10 bg-white dark:bg-surface-inset"
                required
              />
            </div>

            <TurnstileWidget
              onTokenChange={setTurnstileToken}
              resetSignal={turnstileResetSignal}
            />

            <Button type="submit" className="h-11 sm:h-10 w-full rounded-[10px]" loading={submitting}>
              {submitting ? "Mengirim..." : "Kirim tautan reset"}
            </Button>
          </form>
        </>
      )}

      <p className="mt-6 text-left text-[13px] text-text-secondary">
        <Link
          to="/login"
          className="rounded-[4px] font-medium text-text-primary underline underline-offset-4 transition-opacity duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
        >
          Kembali ke halaman masuk
        </Link>
      </p>
    </AuthShell>
  );
}
