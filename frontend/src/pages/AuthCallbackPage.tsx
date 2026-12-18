import { Loader2 } from "lucide-react";
import { useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AuthAlert, AuthShell } from "@/components/auth/auth-shell";
import { buttonVariants } from "@/components/ui/button";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

function resolveCallbackError(raw: string | null): string | null {
  if (!raw) {
    return null;
  }
  switch (raw) {
    case "admin_oauth_forbidden":
      return "Akun administrator tidak dapat masuk dengan Google. Gunakan kredensial username dan password standar.";
    case "account_suspended":
      return "Akun Anda sedang ditangguhkan oleh administrator. Hubungi pengelola untuk mengaktifkan kembali.";
    case "disabled":
    case "oauth_disabled":
      return "Masuk dengan Google belum diaktifkan di server ini.";
    case "email_not_verified":
      return "Email pada akun Google Anda belum terverifikasi.";
    case "oauth_conflict":
      return "Email ini sudah terhubung dengan akun Google lain.";
    case "cancelled":
    case "access_denied":
      return "Proses masuk dengan Google dibatalkan.";
    case "oauth_failed":
    default:
      return "Autentikasi Google gagal. Silakan coba masuk kembali.";
  }
}

export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { refresh } = useAuth();
  const errorMessage = resolveCallbackError(searchParams.get("error"));
  const planParam = searchParams.get("plan");

  useEffect(() => {
    if (errorMessage) {
      return;
    }
    let active = true;
    void (async () => {
      const user = await refresh();
      if (!active) {
        return;
      }
      if (user) {
        if (user.status === "onboarding" && planParam) {
          navigate(`/onboarding?plan=${encodeURIComponent(planParam)}`, { replace: true });
        } else {
          navigate(getDefaultRouteForUser(user), { replace: true });
        }
      } else {
        navigate("/login?oauth_error=session", { replace: true });
      }
    })();
    return () => {
      active = false;
    };
  }, [errorMessage, planParam, refresh, navigate]);

  return (
    <AuthShell
      title={errorMessage ? "Gagal masuk dengan Google" : "Memverifikasi sesi..."}
      description={
        errorMessage
          ? "Kami tidak dapat menyelesaikan autentikasi dari penyedia identitas."
          : "Mohon tunggu sebentar selagi kami mengarahkan Anda ke konsol."
      }
    >
      {errorMessage ? (
        <div className="space-y-4">
          <AuthAlert tone="error" message={errorMessage} />
          <Link
            to="/login"
            className={cn(buttonVariants({ variant: "primary" }), "h-11 sm:h-10 w-full rounded-[10px]")}
          >
            Kembali ke halaman masuk
          </Link>
        </div>
      ) : (
        <div className="surface-card flex items-center gap-3 rounded-[14px] p-5 text-sm text-text-secondary">
          <Loader2
            className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none text-text-muted"
            strokeWidth={1.5}
          />
          <span>Menghubungkan sesi akun Anda...</span>
        </div>
      )}
    </AuthShell>
  );
}
