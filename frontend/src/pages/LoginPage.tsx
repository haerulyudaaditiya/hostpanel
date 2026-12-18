import { Eye, EyeOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AuthAlert, AuthShell } from "@/components/auth/auth-shell";
import { AuthDivider, GoogleAuthButton } from "@/components/auth/google-auth-button";
import { TurnstileWidget } from "@/components/auth/turnstile-widget";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuthPublicConfig } from "@/hooks/use-auth-public-config";
import { ApiError, api } from "@/lib/api";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

interface LoginLocationState {
  from?: string;
}

function resolvePostLoginRoute(defaultRoute: string, from?: string): string {
  if (!from) {
    return defaultRoute;
  }
  if (defaultRoute === "/admin" && from.startsWith("/admin")) {
    return from;
  }
  if (defaultRoute === "/panel" && from.startsWith("/panel") && from !== "/panel/pending") {
    return from;
  }
  return defaultRoute;
}

function resolveOAuthErrorMessage(code: string | null): string | null {
  if (!code) {
    return null;
  }
  switch (code) {
    case "disabled":
    case "oauth_disabled":
      return "Masuk dengan Google belum diaktifkan di server ini.";
    case "admin_oauth_forbidden":
      return "Akun administrator tidak dapat masuk dengan Google. Gunakan username dan password.";
    case "account_suspended":
      return "Akun Anda sedang ditangguhkan oleh administrator. Hubungi pengelola untuk mengaktifkan kembali.";
    case "email_not_verified":
      return "Email pada akun Google Anda belum terverifikasi.";
    case "oauth_conflict":
      return "Email ini sudah terhubung dengan akun Google lain.";
    case "cancelled":
    case "access_denied":
      return "Proses masuk dengan Google dibatalkan.";
    case "session":
      return "Sesi Google tidak dapat diverifikasi. Silakan coba masuk kembali.";
    case "oauth_failed":
    default:
      return "Gagal masuk dengan Google. Silakan coba lagi atau gunakan username dan password.";
  }
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { setUser, suspendedMessage, clearSuspendedMessage } = useAuth();
  const { turnstileSiteKey } = useAuthPublicConfig();
  const requiresTurnstile = Boolean(turnstileSiteKey);

  const registeredSuccess = searchParams.get("registered") === "1";
  const resetSuccess = searchParams.get("reset") === "1";
  const verifiedSuccess = searchParams.get("verified") === "1";
  const sessionExpired = searchParams.get("expired") === "1";
  const oauthError = resolveOAuthErrorMessage(searchParams.get("oauth_error"));
  const locationState = (location.state as LoginLocationState | null) ?? null;

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorShakeKey, setErrorShakeKey] = useState(0);

  const visibleError = errorMessage ?? suspendedMessage ?? oauthError;
  const visibleSuccess = visibleError
    ? null
    : resetSuccess
      ? "Password berhasil diperbarui. Silakan masuk dengan password baru Anda."
      : verifiedSuccess
        ? "Email berhasil diverifikasi. Silakan masuk ke konsol."
        : registeredSuccess
          ? "Akun berhasil dibuat. Silakan masuk untuk memeriksa status persetujuan."
          : null;
  const alertMessage =
    visibleError ??
    visibleSuccess ??
    (sessionExpired ? "Sesi Anda telah berakhir. Silakan masuk kembali." : null);
  const alertTone: "error" | "success" =
    visibleError || sessionExpired ? "error" : "success";

  function triggerError(msg: string) {
    setErrorMessage(msg);
    setErrorShakeKey((k) => k + 1);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearSuspendedMessage();

    const trimmedIdentifier = identifier.trim();
    if (!trimmedIdentifier || !password) {
      triggerError("Masukkan username atau email serta password Anda.");
      return;
    }
    if (requiresTurnstile && !turnstileToken) {
      triggerError("Selesaikan verifikasi keamanan terlebih dahulu.");
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const user = await api.login({
        identifier: trimmedIdentifier,
        password,
        turnstile_token: turnstileToken ?? undefined,
      });
      setUser(user);
      const target = resolvePostLoginRoute(getDefaultRouteForUser(user), locationState?.from);
      navigate(target, { replace: true });
    } catch (err) {
      setTurnstileResetSignal((prev) => prev + 1);
      if (err instanceof ApiError) {
        triggerError(err.message);
      } else {
        triggerError("Tidak dapat masuk ke akun. Silakan coba lagi.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Masuk ke konsol"
      description="Kelola domain, database, dan file hosting Anda."
    >
      <AuthAlert tone={alertTone} message={alertMessage} shakeKey={errorShakeKey} />

      <GoogleAuthButton disabled={submitting} />

      <AuthDivider />

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="login-identifier">Username atau Email</Label>
          <Input
            id="login-identifier"
            name="identifier"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            aria-invalid={Boolean(visibleError)}
            autoFocus
            placeholder="username atau anda@contoh.com"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            disabled={submitting}
            className="h-11 sm:h-10 bg-white dark:bg-surface-inset"
            required
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="login-password">Password</Label>
            <Link
              to="/forgot-password"
              className="rounded-[4px] text-xs font-medium text-text-secondary transition-colors duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
            >
              Lupa password?
            </Link>
          </div>
          <div className="relative">
            <Input
              id="login-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              enterKeyHint="done"
              aria-invalid={Boolean(visibleError)}
              placeholder="Masukkan password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
              className="h-11 sm:h-10 bg-white pr-12 sm:pr-11 dark:bg-surface-inset"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Sembunyikan password" : "Tampilkan password"}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 flex h-11 w-11 sm:h-10 sm:w-10 items-center justify-center rounded-[10px] text-text-muted transition-[color,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:text-text-primary active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer"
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
        </div>

        <TurnstileWidget
          onTokenChange={setTurnstileToken}
          resetSignal={turnstileResetSignal}
        />

        <Button type="submit" className="h-11 sm:h-10 w-full rounded-[10px]" loading={submitting}>
          {submitting ? "Memproses..." : "Masuk"}
        </Button>
      </form>

      <div className="mt-6 space-y-3 text-left">
        <p className="text-[13px] text-text-secondary">
          Belum memiliki akun?{" "}
          <Link
            to="/register"
            className="rounded-[4px] font-medium text-text-primary underline underline-offset-4 transition-opacity duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
          >
            Buat akun baru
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
