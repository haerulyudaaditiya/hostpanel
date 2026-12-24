import { AlertCircle, Eye, EyeOff } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AuthAlert, AuthShell } from "@/components/auth/auth-shell";
import { PasswordStrength } from "@/components/auth/password-strength";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, api } from "@/lib/api";
import { formatApiError } from "@/lib/error-messages";
import { cn } from "@/lib/utils";

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [token] = useState(() => searchParams.get("token")?.trim() ?? "");

  useEffect(() => {
    if (!searchParams.has("token")) {
      return;
    }
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("token");
    const qs = nextParams.toString();
    window.history.replaceState(null, "", qs ? `${location.pathname}?${qs}` : location.pathname);
  }, [searchParams, location.pathname]);

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [tokenInvalid, setTokenInvalid] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorShakeKey, setErrorShakeKey] = useState(0);

  function triggerError(msg: string) {
    setErrorMessage(msg);
    setErrorShakeKey((k) => k + 1);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < 8) {
      triggerError("Password baru minimal 8 karakter.");
      return;
    }
    if (new TextEncoder().encode(password).length > 72) {
      triggerError("Password baru terlalu panjang.");
      return;
    }
    if (password !== confirmPassword) {
      triggerError("Konfirmasi password tidak cocok.");
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      await api.resetPassword({ token, new_password: password });
      navigate("/login?reset=1", { replace: true });
    } catch (err) {
      if (err instanceof ApiError && (err.code === "INVALID_TOKEN" || err.code === "TOKEN_EXPIRED")) {
        setTokenInvalid(true);
      }
      triggerError(formatApiError(err, "Gagal menyimpan password baru. Coba lagi."));
    } finally {
      setSubmitting(false);
    }
  }

  if (!token || tokenInvalid) {
    return (
      <AuthShell
        title="Tautan tidak valid atau kedaluwarsa"
        description="Tautan reset password tidak ditemukan atau sudah tidak berlaku."
        artworkTitle={["Keamanan akun.", "Perlu tautan baru."]}
      >
        <div className="space-y-4">
          <div className="surface-card flex items-start gap-3 rounded-lg p-5 text-sm leading-relaxed text-text-secondary">
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-status-pending"
              strokeWidth={1.5}
            />
            <p>
              Demi keamanan, ajukan tautan reset password baru lewat halaman lupa password.
            </p>
          </div>
          <Link
            to="/forgot-password"
            className={cn(buttonVariants({ variant: "primary" }), "h-11 sm:h-10 w-full rounded-md")}
          >
            Minta tautan baru
          </Link>
          <p className="text-left text-[13px] text-text-secondary">
            <Link
              to="/login"
              className="rounded-[4px] font-medium text-text-primary underline underline-offset-4 transition-opacity duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
            >
              Kembali ke halaman masuk
            </Link>
          </p>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Reset password"
      description="Buat password baru yang kuat untuk mengamankan akses akun Anda."
      artworkTitle={["Password baru.", "Akses akun aman kembali."]}
    >
      <AuthAlert tone="error" message={errorMessage} shakeKey={errorShakeKey} />

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="reset-password">Password Baru</Label>
          <div className="relative">
            <Input
              id="reset-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              autoFocus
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
          <Label htmlFor="reset-confirm-password">Konfirmasi Password Baru</Label>
          <Input
            id="reset-confirm-password"
            name="confirm_password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            placeholder="Ulangi password baru"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            disabled={submitting}
            className="h-11 sm:h-10 bg-surface dark:bg-surface-inset"
            required
          />
        </div>

        <Button type="submit" className="h-11 sm:h-10 w-full rounded-md" loading={submitting}>
          {submitting ? "Menyimpan..." : "Simpan password baru"}
        </Button>
      </form>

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
