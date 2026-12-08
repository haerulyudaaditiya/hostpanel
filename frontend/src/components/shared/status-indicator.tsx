import type { UserStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

const USER_STATUS_STYLES: Record<UserStatus, { dot: string; label: string }> = {
  active: { dot: "bg-status-active", label: "Active" },
  pending: { dot: "bg-status-pending", label: "Pending" },
  suspended: { dot: "bg-status-suspended", label: "Suspended" },
};

export function UserStatusBadge({ status }: { status: UserStatus }) {
  const style = USER_STATUS_STYLES[status];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-sm border border-border-hairline bg-surface-inset px-2 py-0.5 text-xs font-medium text-text-primary">
      <span className={cn("h-1.5 w-1.5 rounded-full", style.dot)} aria-hidden="true" />
      <span>{style.label}</span>
    </span>
  );
}

export function ServiceStatusIndicator({ label, status }: { label: string; status: string }) {
  const normalized = status.toLowerCase();
  const dotClass =
    normalized === "running" || normalized === "active"
      ? "bg-status-active"
      : normalized === "stopped" || normalized === "inactive"
        ? "bg-status-suspended"
        : "bg-status-pending";

  return (
    <div className="flex items-center justify-between gap-3 rounded-md border border-border-hairline bg-surface px-3.5 py-2.5">
      <span className="font-mono text-xs text-text-secondary">{label}</span>
      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-text-primary">
        <span className={cn("h-2 w-2 rounded-full", dotClass)} aria-hidden="true" />
        <span>{status}</span>
      </span>
    </div>
  );
}
