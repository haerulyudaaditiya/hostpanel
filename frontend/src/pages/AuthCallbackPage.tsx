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
  if (raw === "cancelled") {
    return "Proses masuk dengan Google dibatalkan.";
  }
  if (raw === "access_denied") {
    return "Akses akun Google ditolak. Silakan coba lagi.";
  }
  return "Autentikasi Google gagal. Silakan coba masuk kembali.";
}

export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { refresh } = useAuth();
  const errorMessage = resolveCallbackError(searchParams.get("error"));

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
        navigate(getDefaultRouteForUser(user), { replace: true });
      } else {
        navigate("/login?oauth_error=session", { replace: true });
      }
    })();
    return () => {
      active = false;
    };
  }, [errorMessage, refresh, navigate]);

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
            className={cn(buttonVariants({ variant: "primary" }), "h-10 w-full rounded-[10px]")}
          >
            Kembali ke halaman masuk
          </Link>
        </div>
      ) : (
        <div className="surface-card flex items-center gap-3 rounded-[14px] p-5 text-sm text-text-secondary">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-text-muted" strokeWidth={1.5} />
          <span>Menghubungkan sesi akun Anda...</span>
        </div>
      )}
    </AuthShell>
  );
}
