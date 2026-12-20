import { AlertCircle, LogOut, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { AuthShell } from "@/components/auth/auth-shell";
import { UserStatusBadge } from "@/components/shared/status-indicator";
import { Button, buttonVariants } from "@/components/ui/button";
import { formatIDR } from "@/lib/api";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

export function PendingPage() {
  const navigate = useNavigate();
  const { user, refresh, logout } = useAuth();
  const [checking, setChecking] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  if (!user) {
    return null;
  }

  async function handleCheckStatus() {
    setChecking(true);
    setStatusNote(null);
    try {
      const updated = await refresh();
      if (!updated) {
        navigate("/login", { replace: true });
        return;
      }
      if (updated.status !== "pending") {
        toast.success("Status akun diperbarui");
        navigate(getDefaultRouteForUser(updated), { replace: true });
        return;
      }
      const message = "Akun Anda masih menunggu persetujuan administrator.";
      setStatusNote(message);
      toast.info(message);
    } finally {
      setChecking(false);
    }
  }

  async function handleLogout() {
    await logout();
    navigate("/login", { replace: true });
  }

  return (
    <AuthShell
      title="Menunggu persetujuan"
      description="Administrator harus menyetujui akun Anda terlebih dahulu sebelum lingkungan hosting disiapkan."
      artworkTitle={["Pendaftaran diterima.", "Sedang ditinjau administrator."]}
    >
      <div className="space-y-4">
        <div className="surface-card space-y-3 rounded-[14px] p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-text-secondary">Status Akun</span>
            <UserStatusBadge status={user.status} />
          </div>

          <dl className="space-y-2.5 border-t border-border-hairline pt-3 text-xs">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-text-muted">Nama</dt>
              <dd className="font-medium text-text-primary">{user.name}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-text-muted">ID Sistem</dt>
              <dd className="font-mono text-text-primary">{user.username}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-text-muted">Email</dt>
              <dd className="truncate text-text-secondary">{user.email}</dd>
            </div>
            {user.plan ? (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-text-muted">Paket Dipilih</dt>
                <dd className="font-mono text-text-primary tabular-nums">
                  {user.plan.name} ({formatIDR(user.plan.price_idr)})
                </dd>
              </div>
            ) : null}
          </dl>

          {user.plan ? (
            <div className="grid grid-cols-3 gap-2 border-t border-border-hairline pt-3 font-mono text-[11px] tabular-nums">
              <div>
                <div className="text-text-muted">Domain</div>
                <div className="mt-0.5 text-sm font-medium text-text-primary">
                  {user.plan.max_domains}
                </div>
              </div>
              <div>
                <div className="text-text-muted">Database</div>
                <div className="mt-0.5 text-sm font-medium text-text-primary">
                  {user.plan.max_databases}
                </div>
              </div>
              <div>
                <div className="text-text-muted">Disk</div>
                <div className="mt-0.5 text-sm font-medium text-text-primary">
                  {user.plan.disk_quota_mb} MB
                </div>
              </div>
            </div>
          ) : null}
        </div>

        {!user.email_verified ? (
          <div
            role="status"
            className="space-y-3 rounded-[10px] border border-status-pending/35 bg-status-pending/10 p-4 text-xs leading-relaxed text-text-primary"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-status-pending"
                strokeWidth={1.5}
              />
              <p>
                Email Anda belum terverifikasi. Administrator baru dapat menyetujui akun setelah
                alamat email dikonfirmasi.
              </p>
            </div>
            <Link
              to="/verify-email"
              className={cn(
                buttonVariants({ variant: "secondary", size: "sm" }),
                "h-11 sm:h-9 w-full rounded-[10px] sm:w-auto",
              )}
            >
              Verifikasi / Kirim Ulang Email
            </Link>
          </div>
        ) : null}

        {statusNote ? (
          <p role="status" className="text-xs text-text-secondary">
            {statusNote}
          </p>
        ) : null}

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            className="h-11 sm:h-10 flex-1 rounded-[10px]"
            onClick={() => void handleCheckStatus()}
            disabled={checking}
          >
            <RefreshCw
              className={cn("h-4 w-4", checking && "animate-spin motion-reduce:animate-none")}
              strokeWidth={1.5}
            />
            <span>{checking ? "Memeriksa..." : "Periksa Status"}</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="h-11 sm:h-10 rounded-[10px] sm:w-auto"
            onClick={() => void handleLogout()}
          >
            <LogOut className="h-4 w-4" strokeWidth={1.5} />
            <span>Keluar</span>
          </Button>
        </div>
      </div>
    </AuthShell>
  );
}
