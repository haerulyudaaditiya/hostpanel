import { AlertCircle, CheckCircle2, Mail, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { AuthAlert, AuthShell } from "@/components/auth/auth-shell";
import { Button, buttonVariants } from "@/components/ui/button";
import { ApiError, api, type User } from "@/lib/api";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

interface VerifyLocationState {
  email?: string;
  fromOnboarding?: boolean;
}

const RESEND_COOLDOWN_SEC = 60;
const verifyRequests = new Map<string, Promise<User>>();

function verifyEmailOnce(token: string): Promise<User> {
  const existing = verifyRequests.get(token);
  if (existing) {
    return existing;
  }
  const promise = api.verifyEmail(token);
  verifyRequests.set(token, promise);
  return promise;
}

export function VerifyEmailPage() {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { user, refresh } = useAuth();
  const token = searchParams.get("token")?.trim() ?? "";
  const statusParam = searchParams.get("status");
  const state = (location.state as VerifyLocationState | null) ?? null;

  const [cooldown, setCooldown] = useState(0);
  const [resending, setResending] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [verifiedUser, setVerifiedUser] = useState<User | null>(null);
  const [tokenState, setTokenState] = useState<"verifying" | "verified" | "expired">(() => {
    if (statusParam === "expired") {
      return "expired";
    }
    return token ? "verifying" : "verified";
  });

  useEffect(() => {
    if (!token || statusParam === "expired") {
      return;
    }
    let active = true;
    setTokenState("verifying");
    setTokenError(null);

    void verifyEmailOnce(token)
      .then(async (verified) => {
        if (!active) {
          return;
        }
        setVerifiedUser(verified);
        setTokenState("verified");
        if (user) {
          await refresh();
        }
      })
      .catch((err) => {
        if (!active) {
          return;
        }
        setTokenState("expired");
        if (err instanceof ApiError) {
          setTokenError(
            err.code === "TOKEN_EXPIRED"
              ? "Tautan verifikasi sudah kedaluwarsa. Minta tautan baru untuk melanjutkan."
              : "Tautan verifikasi tidak valid atau sudah digunakan sebelumnya.",
          );
        } else {
          setTokenError("Gagal memverifikasi email. Silakan coba lagi.");
        }
      });

    return () => {
      active = false;
    };
    // Run once per token to avoid re-submitting single-use verification tokens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, statusParam]);

  useEffect(() => {
    if (cooldown <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  async function handleResend() {
    if (cooldown > 0 || resending) {
      return;
    }
    if (!user) {
      toast.info("Silakan masuk terlebih dahulu untuk mengirim ulang email verifikasi.");
      return;
    }
    setResending(true);
    setResendError(null);
    try {
      const res = await api.resendVerifyEmail();
      if (res.already_verified) {
        await refresh();
        toast.success("Email Anda sudah terverifikasi.");
        return;
      }
      setCooldown(RESEND_COOLDOWN_SEC);
      toast.success("Tautan verifikasi baru telah dikirim.");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "RATE_LIMITED") {
          setCooldown(RESEND_COOLDOWN_SEC);
          setResendError("Mohon tunggu 60 detik sebelum meminta email verifikasi lagi.");
        } else {
          setResendError(err.message);
        }
      } else {
        setResendError("Gagal mengirim ulang email verifikasi.");
      }
    } finally {
      setResending(false);
    }
  }

  const effectiveUser = user ?? verifiedUser;
  const displayEmail = user?.email ?? state?.email;
  const postVerifyRoute = user ? getDefaultRouteForUser(user) : "/login?verified=1";
  const postVerifyLabel = !user
    ? "Masuk ke konsol"
    : user.status === "pending"
      ? "Lihat status persetujuan"
      : user.status === "onboarding"
        ? "Lanjutkan penyiapan akun"
        : user.role === "admin"
          ? "Buka panel admin"
          : "Buka panel hosting";

  if (token || statusParam === "expired") {
    return (
      <AuthShell
        title={
          tokenState === "verifying"
            ? "Memverifikasi email..."
            : tokenState === "expired"
              ? "Tautan verifikasi kedaluwarsa"
              : "Email berhasil diverifikasi"
        }
        description={
          tokenState === "verifying"
            ? "Mohon tunggu sebentar selagi kami memeriksa tautan verifikasi Anda."
            : tokenState === "expired"
              ? "Tautan ini sudah tidak berlaku atau telah digunakan sebelumnya."
              : "Alamat email Anda telah dikonfirmasi."
        }
        artworkTitle={["Keamanan akun.", "Terverifikasi otomatis."]}
      >
        <div className="space-y-4">
          <div className="surface-card flex items-start gap-3 rounded-[14px] p-5 text-sm text-text-secondary">
            {tokenState === "verifying" ? (
              <RefreshCw
                className="mt-0.5 h-5 w-5 shrink-0 animate-spin motion-reduce:animate-none text-text-muted"
                strokeWidth={1.5}
              />
            ) : tokenState === "expired" ? (
              <AlertCircle
                className="mt-0.5 h-5 w-5 shrink-0 text-status-pending"
                strokeWidth={1.5}
              />
            ) : (
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0 text-status-active"
                strokeWidth={1.5}
              />
            )}
            <p className="leading-relaxed">
              {tokenState === "verifying"
                ? "Sistem sedang mencocokkan token verifikasi dengan akun Anda."
                : tokenState === "expired"
                  ? (tokenError ?? "Minta tautan verifikasi baru untuk melanjutkan aktivasi akun.")
                  : effectiveUser?.status === "pending"
                    ? "Email sudah terkonfirmasi. Administrator kini dapat meninjau dan menyetujui akun Anda."
                    : "Status akun Anda kini dapat diperiksa langsung di konsol."}
            </p>
          </div>

          <AuthAlert tone="error" message={resendError} />

          {tokenState === "verified" ? (
            <Link
              to={postVerifyRoute}
              className={cn(buttonVariants({ variant: "primary" }), "h-11 sm:h-10 w-full rounded-[10px]")}
            >
              {postVerifyLabel}
            </Link>
          ) : tokenState === "expired" && user ? (
            <Button
              type="button"
              className="h-11 sm:h-10 w-full rounded-[10px]"
              loading={resending}
              disabled={cooldown > 0}
              onClick={() => void handleResend()}
            >
              {cooldown > 0 ? (
                <span className="tabular-nums">Kirim ulang ({cooldown} detik)</span>
              ) : (
                "Minta tautan baru"
              )}
            </Button>
          ) : tokenState === "expired" ? (
            <Link
              to="/login"
              className={cn(buttonVariants({ variant: "primary" }), "h-11 sm:h-10 w-full rounded-[10px]")}
            >
              Masuk untuk kirim ulang
            </Link>
          ) : null}

          <p className="text-left text-[13px] text-text-secondary">
            <Link
              to={user ? getDefaultRouteForUser(user) : "/login"}
              className="rounded-[4px] font-medium text-text-primary underline underline-offset-4 transition-opacity duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
            >
              {user ? "Kembali ke akun" : "Kembali ke halaman masuk"}
            </Link>
          </p>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Periksa kotak masuk Anda"
      description={
        displayEmail
          ? `Kami telah mengirim instruksi verifikasi ke ${displayEmail}.`
          : "Kami telah mengirim instruksi verifikasi ke alamat email yang Anda daftarkan."
      }
      artworkTitle={["Satu langkah lagi.", "Konfirmasi email Anda."]}
    >
      <div className="space-y-4">
        <div className="surface-card flex items-start gap-3.5 rounded-[14px] p-5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-surface-inset text-text-primary">
            <Mail className="h-4 w-4" strokeWidth={1.5} />
          </div>
          <div className="space-y-1 text-sm leading-relaxed text-text-secondary">
            <p className="font-medium text-text-primary">Buka tautan di email Anda</p>
            <p>
              Jika email belum muncul dalam beberapa menit, periksa folder spam atau promosi.
              Administrator hanya dapat menyetujui akun setelah email Anda terverifikasi.
            </p>
          </div>
        </div>

        <AuthAlert tone="error" message={resendError} />

        <Link
          to={
            user?.status === "pending"
              ? "/panel/pending"
              : user?.status === "onboarding"
                ? "/onboarding"
                : user
                  ? getDefaultRouteForUser(user)
                  : "/login"
          }
          className={cn(buttonVariants({ variant: "primary" }), "h-11 sm:h-10 w-full rounded-[10px]")}
        >
          {user?.status === "pending"
            ? "Lanjut ke status persetujuan"
            : user?.status === "onboarding"
              ? "Lanjutkan penyiapan akun"
              : user
                ? "Buka panel"
                : "Kembali ke halaman masuk"}
        </Link>

        {user && !user.email_verified ? (
          <Button
            type="button"
            variant="secondary"
            className="h-11 sm:h-10 w-full rounded-[10px]"
            loading={resending}
            disabled={cooldown > 0}
            onClick={() => void handleResend()}
          >
            {cooldown > 0 ? (
              <span className="tabular-nums">Kirim ulang email verifikasi ({cooldown} detik)</span>
            ) : (
              "Kirim ulang email verifikasi"
            )}
          </Button>
        ) : null}
      </div>
    </AuthShell>
  );
}
