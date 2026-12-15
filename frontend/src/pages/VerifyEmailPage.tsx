import { AlertCircle, CheckCircle2, Mail, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface VerifyLocationState {
  email?: string;
  fromRegister?: boolean;
}

const RESEND_COOLDOWN_SEC = 60;

export function VerifyEmailPage() {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const statusParam = searchParams.get("status");
  const state = (location.state as VerifyLocationState | null) ?? null;

  const [cooldown, setCooldown] = useState(0);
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
    setTokenState("verifying");
    const timer = window.setTimeout(() => {
      setTokenState("verified");
    }, 450);
    return () => window.clearTimeout(timer);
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

  function handleResend() {
    if (cooldown > 0) {
      return;
    }
    setCooldown(RESEND_COOLDOWN_SEC);
    toast.info("Pengiriman ulang email verifikasi akan aktif setelah integrasi mailer backend.");
  }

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
              : "Alamat email Anda telah dikonfirmasi. Anda dapat masuk ke konsol sekarang."
        }
        artworkTitle={["Keamanan akun.", "Terverifikasi otomatis."]}
      >
        <div className="space-y-4">
          <div className="surface-card flex items-start gap-3 rounded-[14px] p-5 text-sm text-text-secondary">
            {tokenState === "verifying" ? (
              <RefreshCw
                className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-text-muted"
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
                  ? "Minta tautan verifikasi baru untuk melanjutkan aktivasi akun."
                  : "Status akun Anda kini dapat diperiksa langsung setelah masuk ke konsol."}
            </p>
          </div>

          {tokenState === "verified" ? (
            <Link
              to="/login?verified=1"
              className={cn(buttonVariants({ variant: "primary" }), "h-10 w-full rounded-[10px]")}
            >
              Masuk ke konsol
            </Link>
          ) : tokenState === "expired" ? (
            <Button
              type="button"
              className="h-10 w-full rounded-[10px]"
              disabled={cooldown > 0}
              onClick={handleResend}
            >
              {cooldown > 0 ? (
                <span className="tabular-nums">Kirim ulang ({cooldown} dtk)</span>
              ) : (
                "Minta tautan baru"
              )}
            </Button>
          ) : null}

          <p className="text-left text-[13px] text-text-secondary">
            <Link
              to="/login"
              className="rounded-[4px] font-medium text-text-primary underline underline-offset-4 transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent/40 focus-visible:ring-offset-2"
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
      title="Periksa kotak masuk Anda"
      description={
        state?.email
          ? `Kami telah mengirim instruksi verifikasi ke ${state.email}.`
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
              Anda juga dapat langsung masuk untuk melihat status persetujuan admin.
            </p>
          </div>
        </div>

        <Link
          to={state?.fromRegister ? "/login?registered=1" : "/login"}
          className={cn(buttonVariants({ variant: "primary" }), "h-10 w-full rounded-[10px]")}
        >
          {state?.fromRegister ? "Lanjut ke halaman masuk" : "Kembali ke halaman masuk"}
        </Link>

        <Button
          type="button"
          variant="secondary"
          className="h-10 w-full rounded-[10px]"
          disabled={cooldown > 0}
          onClick={handleResend}
        >
          {cooldown > 0 ? (
            <span className="tabular-nums">Kirim ulang email verifikasi ({cooldown} dtk)</span>
          ) : (
            "Kirim ulang email verifikasi"
          )}
        </Button>
      </div>
    </AuthShell>
  );
}
