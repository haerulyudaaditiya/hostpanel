import { Badge } from "@/components/ui/badge";
import type { UserStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

export type StatusTone = "active" | "pending" | "danger" | "info" | "neutral";

const TONE_DOT: Record<StatusTone, string> = {
  active: "bg-status-active",
  pending: "bg-status-pending",
  danger: "bg-status-suspended",
  info: "bg-[#2563EB] dark:bg-[#60A5FA]",
  neutral: "bg-text-muted",
};

interface StatusBadgeProps {
  tone: StatusTone;
  label: string;
  className?: string;
}

export function StatusBadge({ tone, label, className }: StatusBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[6px] border border-border-hairline bg-surface-inset px-2.5 py-1 text-[12px] font-medium leading-none text-text-primary",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("h-1.5 w-1.5 shrink-0 rounded-full", TONE_DOT[tone])}
      />
      <span>{label}</span>
    </span>
  );
}

const USER_STATUS_MAP: Record<UserStatus, { tone: StatusTone; label: string }> = {
  onboarding: { tone: "info", label: "Penyiapan" },
  active: { tone: "active", label: "Aktif" },
  pending: { tone: "pending", label: "Menunggu" },
  suspended: { tone: "danger", label: "Ditangguhkan" },
};

const SERVICE_STATUS_LABELS: Record<string, string> = {
  running: "Aktif",
  active: "Aktif",
  stopped: "Berhenti",
  inactive: "Tidak Aktif",
  disabled: "Nonaktif",
  unknown: "Tidak Diketahui",
};

export function UserStatusBadge({ status }: { status: UserStatus }) {
  const mapped = USER_STATUS_MAP[status];
  return <Badge tone={mapped.tone}>{mapped.label}</Badge>;
}

export function ServiceStatusIndicator({ label, status }: { label: string; status: string }) {
  const normalized = status.toLowerCase();
  const isHealthy = normalized === "running" || normalized === "active";
  const tone: StatusTone = isHealthy
    ? "active"
    : normalized === "disabled"
      ? "neutral"
      : normalized === "stopped" || normalized === "inactive"
        ? "danger"
        : "pending";

  return (
    <div className="surface-card flex items-center justify-between gap-3 rounded-[14px] px-4 py-3">
      <span className="font-mono text-xs text-text-secondary">{label}</span>
      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-text-primary">
        <span
          className={cn("h-2 w-2 rounded-full", TONE_DOT[tone])}
          aria-hidden="true"
        />
        <span>{SERVICE_STATUS_LABELS[normalized] ?? status}</span>
      </span>
    </div>
  );
}
