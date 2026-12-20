import type { UserStatus } from "@/lib/api";
import { cn } from "@/lib/utils";

export type StatusTone =
  | "active"
  | "success"
  | "pending"
  | "warning"
  | "danger"
  | "error"
  | "info"
  | "neutral"
  | "muted";

const TONE_DOT: Record<StatusTone, string> = {
  active: "bg-status-active",
  success: "bg-status-active",
  pending: "bg-status-pending",
  warning: "bg-status-pending",
  danger: "bg-status-suspended",
  error: "bg-status-suspended",
  info: "bg-status-info",
  neutral: "bg-text-muted",
  muted: "bg-text-muted",
};

export interface StatusIndicatorProps {
  tone: StatusTone;
  label: string;
  mono?: boolean;
  pulse?: boolean;
  title?: string;
  className?: string;
}

export function StatusIndicator({
  tone,
  label,
  mono = false,
  pulse = false,
  title,
  className,
}: StatusIndicatorProps) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1.5 text-xs font-medium text-text-primary",
        mono && "font-mono",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-2 w-2 shrink-0 rounded-full",
          TONE_DOT[tone],
          pulse && "animate-pulse motion-reduce:animate-none",
        )}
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
  return <StatusIndicator tone={mapped.tone} label={mapped.label} />;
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
    <div className="surface-card flex items-center justify-between gap-3 rounded-lg px-4 py-3">
      <span className="font-mono text-xs text-text-secondary">{label}</span>
      <StatusIndicator tone={tone} label={SERVICE_STATUS_LABELS[normalized] ?? status} mono />
    </div>
  );
}
