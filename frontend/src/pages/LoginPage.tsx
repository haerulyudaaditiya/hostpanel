import { Eye, EyeOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AuthAlert, AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { setUser, suspendedMessage, clearSuspendedMessage } = useAuth();

  const registeredSuccess = searchParams.get("registered") === "1";
  const locationState = (location.state as LoginLocationState | null) ?? null;

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorShakeKey, setErrorShakeKey] = useState(0);

  const visibleError = errorMessage ?? suspendedMessage;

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

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const user = await api.login({
        identifier: trimmedIdentifier,
        password,
      });
      setUser(user);
      const target = resolvePostLoginRoute(getDefaultRouteForUser(user), locationState?.from);
      navigate(target, { replace: true });
    } catch (err) {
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
      description="Kelola domain, database, dan berkas hosting Anda."
      topAction={
        <Link
          to="/register"
          className="rounded-[6px] px-1.5 py-1 text-[13px] font-medium text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent/40 focus-visible:ring-offset-2"
        >
          Daftar
        </Link>
      }
    >
      <AuthAlert
        tone={visibleError ? "error" : "success"}
        message={
          visibleError ??
          (registeredSuccess
            ? "Akun berhasil dibuat. Silakan masuk untuk memeriksa status persetujuan."
            : null)
        }
        shakeKey={errorShakeKey}
      />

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
          <Label htmlFor="login-password">Password</Label>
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
              className="absolute inset-y-0 right-0 flex min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 items-center justify-center rounded-[8px] text-text-muted transition-colors duration-150 hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent/40 cursor-pointer"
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

        <Button type="submit" className="h-10 w-full rounded-[10px]" loading={submitting}>
          {submitting ? "Memproses..." : "Masuk"}
        </Button>
      </form>

      <p className="mt-6 text-left text-[13px] text-text-secondary">
        Belum punya akun?{" "}
        <Link
          to="/register"
          className="rounded-[4px] font-medium text-text-primary underline underline-offset-4 transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent/40 focus-visible:ring-offset-2"
        >
          Buat akun baru
        </Link>
      </p>
    </AuthShell>
  );
}
