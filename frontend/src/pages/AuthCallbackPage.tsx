import { Loader2 } from "lucide-react";
import { useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AuthAlert, AuthShell } from "@/components/auth/auth-shell";
import { buttonVariants } from "@/components/ui/button";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { formatOAuthError } from "@/lib/error-messages";
import { cn } from "@/lib/utils";

export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { refresh } = useAuth();
  const errorMessage = formatOAuthError(searchParams.get("error"));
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
      title={errorMessage ? "Gagal masuk" : "Memverifikasi sesi..."}
      description={
        errorMessage
          ? "Gagal menyelesaikan proses autentikasi."
          : "Mohon tunggu sebentar, Anda sedang diarahkan ke panel."
      }
    >
      {errorMessage ? (
        <div className="space-y-4">
          <AuthAlert tone="error" message={errorMessage} />
          <Link
            to="/login"
            className={cn(buttonVariants({ variant: "primary" }), "h-11 sm:h-10 w-full rounded-md")}
          >
            Kembali ke halaman masuk
          </Link>
        </div>
      ) : (
        <div className="surface-card flex items-center gap-3 rounded-lg p-5 text-sm text-text-secondary">
          <Loader2
            className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none text-text-muted"
            strokeWidth={1.5}
          />
          <span>Menyiapkan sesi akun Anda...</span>
        </div>
      )}
    </AuthShell>
  );
}
