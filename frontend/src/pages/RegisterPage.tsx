import { Eye, EyeOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AuthAlert, AuthShell } from "@/components/auth/auth-shell";
import { GitHubAuthButton } from "@/components/auth/github-auth-button";
import { AuthDivider, GoogleAuthButton } from "@/components/auth/google-auth-button";
import { PasswordStrength } from "@/components/auth/password-strength";
import { TurnstileWidget } from "@/components/auth/turnstile-widget";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuthPublicConfig } from "@/hooks/use-auth-public-config";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatApiError } from "@/lib/error-messages";
import { cn } from "@/lib/utils";

export function RegisterPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { setUser, refresh } = useAuth();
  const { turnstileSiteKey } = useAuthPublicConfig();
  const requiresTurnstile = Boolean(turnstileSiteKey);

  const planParam = searchParams.get("plan");
  const requestedPlanId = planParam ? Number(planParam) : null;

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorShakeKey, setErrorShakeKey] = useState(0);

  function triggerError(msg: string) {
    setErrorMessage(msg);
    setErrorShakeKey((k) => k + 1);
  }

  function validateForm(): string | null {
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > 100) {
      return "Nama lengkap harus terdiri dari 1 hingga 100 karakter.";
    }
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@") || !trimmedEmail.split("@")[1]?.includes(".")) {
      return "Masukkan alamat email yang valid.";
    }
    if (password.length < 8) {
      return "Password minimal 8 karakter.";
    }
    if (new TextEncoder().encode(password).length > 72) {
      return "Password terlalu panjang.";
    }
    if (password !== confirmPassword) {
      return "Konfirmasi password tidak cocok.";
    }
    if (requiresTurnstile && !turnstileToken) {
      return "Selesaikan verifikasi keamanan terlebih dahulu.";
    }
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateForm();
    if (validationError) {
      triggerError(validationError);
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const created = await api.register({
        name: name.trim(),
        email: email.trim(),
        password,
        turnstile_token: turnstileToken ?? undefined,
      });
      setUser(created);
      await refresh();
      const nextPath =
        planParam && Number.isFinite(requestedPlanId) && requestedPlanId && requestedPlanId > 0
          ? `/onboarding?plan=${encodeURIComponent(planParam)}`
          : "/onboarding";
      navigate(nextPath, { replace: true });
    } catch (err) {
      setTurnstileResetSignal((prev) => prev + 1);
      triggerError(formatApiError(err, "Gagal membuat akun. Coba lagi."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Buat akun baru"
      description="Buat akun terlebih dahulu, lalu pilih paket hosting Anda."
      artworkTitle={["Ruang hosting siap pakai.", "Terisolasi per akun."]}
    >
      <AuthAlert tone="error" message={errorMessage} shakeKey={errorShakeKey} />

      <div className="space-y-2.5">
        <GoogleAuthButton planId={requestedPlanId} disabled={submitting} />
        <GitHubAuthButton planId={requestedPlanId} disabled={submitting} />
      </div>

      <AuthDivider />

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="reg-name">Nama Lengkap</Label>
          <Input
            id="reg-name"
            name="name"
            type="text"
            autoComplete="name"
            autoFocus
            placeholder="Nama Anda"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={submitting}
            className="h-11 sm:h-10 bg-surface dark:bg-surface-inset"
            required
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="reg-email">Email</Label>
          <Input
            id="reg-email"
            name="email"
            type="email"
            autoComplete="email"
            spellCheck={false}
            enterKeyHint="next"
            placeholder="email@contoh.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={submitting}
            className="h-11 sm:h-10 bg-surface dark:bg-surface-inset"
            required
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="reg-password">Password</Label>
          <div className="relative">
            <Input
              id="reg-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              placeholder="Minimal 8 karakter"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
              className="h-11 sm:h-10 bg-surface pr-12 sm:pr-11 dark:bg-surface-inset"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Sembunyikan password" : "Tampilkan password"}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 flex h-11 w-11 sm:h-10 sm:w-10 items-center justify-center rounded-md text-text-muted transition-[color,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:text-text-primary active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer"
            >
              <Eye
                strokeWidth={1.5}
                className={cn(
                  "h-4 w-4 transition-[transform,opacity] duration-150 ease-[var(--ease-out)]",
                  showPassword ? "scale-75 opacity-0" : "scale-100 opacity-100",
                )}
              />
              <EyeOff
                strokeWidth={1.5}
                className={cn(
                  "absolute h-4 w-4 transition-[transform,opacity] duration-150 ease-[var(--ease-out)]",
                  showPassword ? "scale-100 opacity-100" : "scale-75 opacity-0",
                )}
              />
            </button>
          </div>
          <PasswordStrength password={password} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="reg-confirm-password">Konfirmasi Password</Label>
          <Input
            id="reg-confirm-password"
            name="confirm_password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            placeholder="Ulangi password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            disabled={submitting}
            className="h-11 sm:h-10 bg-surface dark:bg-surface-inset"
            required
          />
        </div>

        <TurnstileWidget
          onTokenChange={setTurnstileToken}
          resetSignal={turnstileResetSignal}
        />

        <Button type="submit" className="h-11 sm:h-10 w-full rounded-md" loading={submitting}>
          {submitting ? "Membuat akun..." : "Lanjutkan"}
        </Button>
      </form>

      <div className="mt-6 space-y-3 text-left">
        <p className="text-[13px] text-text-secondary">
          Sudah memiliki akun?{" "}
          <Link
            to="/login"
            className="rounded-[4px] font-medium text-text-primary underline underline-offset-4 transition-opacity duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
          >
            Masuk
          </Link>
        </p>

        <p className="text-[12px] leading-relaxed text-text-muted">
          Dengan melanjutkan, Anda menyetujui{" "}
          <Link
            to="/docs/terms"
            className="rounded-[3px] underline underline-offset-2 transition-colors duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
          >
            Ketentuan Layanan
          </Link>{" "}
          dan{" "}
          <Link
            to="/docs/privacy"
            className="rounded-[3px] underline underline-offset-2 transition-colors duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
          >
            Kebijakan Privasi
          </Link>{" "}
          HostPanel.
        </p>
      </div>
    </AuthShell>
  );
}
