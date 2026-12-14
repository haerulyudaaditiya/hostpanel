import { LogOut, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { AuthShell } from "@/components/auth/auth-shell";
import { StatusBadge } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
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
        toast.success("Account status updated");
        navigate(getDefaultRouteForUser(updated), { replace: true });
        return;
      }
      const message = "Your account is still awaiting administrator approval.";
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
      title="Pending approval"
      description="An administrator must approve your account before your hosting environment is provisioned."
      topAction={
        <Button type="button" variant="ghost" size="sm" onClick={() => void handleLogout()}>
          <LogOut className="h-4 w-4" strokeWidth={1.75} />
          <span>Sign out</span>
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-border-hairline bg-surface-inset p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-text-secondary">Account status</span>
            <StatusBadge tone="pending" label="Pending" />
          </div>

          <dl className="space-y-2.5 border-t border-border-hairline pt-3 text-xs">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-text-muted">Name</dt>
              <dd className="text-text-primary font-medium">{user.name}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-text-muted">Username</dt>
              <dd className="font-mono text-text-primary">{user.username}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-text-muted">Email</dt>
              <dd className="text-text-secondary truncate">{user.email}</dd>
            </div>
            {user.plan ? (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-text-muted">Selected plan</dt>
                <dd className="font-mono text-text-primary tabular-nums">
                  {user.plan.name} ({formatIDR(user.plan.price_idr)})
                </dd>
              </div>
            ) : null}
          </dl>

          {user.plan ? (
            <div className="grid grid-cols-3 gap-2 border-t border-border-hairline pt-3 font-mono text-[11px] tabular-nums">
              <div>
                <div className="text-text-muted">Domains</div>
                <div className="mt-0.5 text-sm font-medium text-text-primary">{user.plan.max_domains}</div>
              </div>
              <div>
                <div className="text-text-muted">Databases</div>
                <div className="mt-0.5 text-sm font-medium text-text-primary">{user.plan.max_databases}</div>
              </div>
              <div>
                <div className="text-text-muted">Disk</div>
                <div className="mt-0.5 text-sm font-medium text-text-primary">{user.plan.disk_quota_mb} MB</div>
              </div>
            </div>
          ) : null}
        </div>

        {statusNote ? (
          <p role="status" className="text-xs text-text-secondary">
            {statusNote}
          </p>
        ) : null}

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            className="flex-1"
            onClick={() => void handleCheckStatus()}
            disabled={checking}
          >
            <RefreshCw className={cn("h-4 w-4", checking && "animate-spin")} strokeWidth={1.75} />
            <span>{checking ? "Checking..." : "Check status"}</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="sm:w-auto"
            onClick={() => void handleLogout()}
          >
            <LogOut className="h-4 w-4" strokeWidth={1.75} />
            <span>Sign out</span>
          </Button>
        </div>
      </div>
    </AuthShell>
  );
}
