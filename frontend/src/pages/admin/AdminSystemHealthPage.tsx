import {
  AlertTriangle,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Modal } from "@/components/shared/modal";
import { StatusIndicator, type StatusTone } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { QuotaMeter, quotaTone } from "@/components/ui/quota-meter";
import { SkeletonCard } from "@/components/ui/skeleton";
import {
  ApiError,
  api,
  type SystemHealthResponse,
  type SystemServiceInfo,
} from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";

const POLL_INTERVAL_MS = 5000;

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0 mnt";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}h ${h}j ${m}m`;
  if (h > 0) return `${h}j ${m}m`;
  return `${Math.max(1, m)} mnt`;
}

function formatWIBTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const formatted = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(dt);
  return `${formatted.replace(/\./g, ":")} WIB`;
}

function serviceStatusTone(state: string): StatusTone {
  const s = state.trim().toLowerCase();
  if (s === "active" || s === "running") return "active";
  if (s === "activating" || s === "reloading") return "pending";
  return "danger";
}

function formatServiceStatusText(state: string): string {
  const s = state.trim().toLowerCase();
  if (s === "active" || s === "running") return "Aktif";
  if (s === "inactive" || s === "stopped") return "Tidak aktif";
  if (s === "activating" || s === "reloading") return "Memuat";
  return state;
}

export function AdminSystemHealthPage() {
  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [liveEnabled, setLiveEnabled] = useState(true);
  const [livePaused, setLivePaused] = useState(false);
  const [tabHidden, setTabHidden] = useState(() =>
    typeof document !== "undefined" ? document.hidden : false,
  );
  const [liveNotice, setLiveNotice] = useState<string | null>(null);

  const [controllingKey, setControllingKey] = useState<string | null>(null);
  const [controlError, setControlError] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<Record<string, number>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [restartTarget, setRestartTarget] = useState<SystemServiceInfo | null>(null);

  const inFlightRef = useRef(false);
  const hasLoadedRef = useRef(false);

  const loadHealth = useCallback(async (options: { silent?: boolean; fromLive?: boolean } = {}) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;

    if (options.silent || hasLoadedRef.current) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    if (!options.fromLive) {
      setError(null);
    }

    try {
      const res = await api.adminSystemHealth();
      setHealth(res);
      setError(null);
      hasLoadedRef.current = true;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 429 || err.status === 401)) {
        setLiveEnabled(false);
        setLivePaused(false);
        setLiveNotice(
          err.status === 429
            ? "Pembaruan otomatis dijeda karena terlalu banyak permintaan ke server."
            : "Sesi Anda telah berakhir. Pembaruan otomatis dihentikan, silakan masuk kembali.",
        );
      }
      setError(err instanceof ApiError ? err.message : "Gagal memuat data kesehatan sistem.");
    } finally {
      inFlightRef.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth({ silent: false });
  }, [loadHealth]);

  useEffect(() => {
    function handleVisibility() {
      const hidden = document.hidden;
      setTabHidden(hidden);
      if (!hidden && liveEnabled && !livePaused) {
        void loadHealth({ silent: true, fromLive: true });
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [liveEnabled, livePaused, loadHealth]);

  useEffect(() => {
    if (!liveEnabled || livePaused || tabHidden) return;
    const id = window.setInterval(() => {
      void loadHealth({ silent: true, fromLive: true });
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [liveEnabled, livePaused, tabHidden, loadHealth]);

  useEffect(() => {
    const hasActiveCooldown = Object.values(cooldownUntil).some((ts) => ts > nowMs);
    if (!hasActiveCooldown) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [cooldownUntil, nowMs]);

  async function executeServiceAction(serviceName: string, action: "reload" | "restart") {
    setControllingKey(`${serviceName}:${action}`);
    setControlError(null);
    try {
      const res = await api.adminControlService({ service: serviceName, action });
      setCooldownUntil((prev) => ({
        ...prev,
        [serviceName]: Date.now() + res.cooldown_seconds * 1000,
      }));
      setNowMs(Date.now());
      toast.success(res.message);
      await loadHealth({ silent: true });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Gagal menjalankan kontrol layanan.";
      setControlError(msg);
      toast.error(msg);
    } finally {
      setControllingKey(null);
      setRestartTarget(null);
    }
  }

  const alerts = useMemo(() => {
    if (!health) return [];
    const list: { severity: "critical" | "warning"; message: string }[] = [];
    if (health.container.state !== "running") {
      list.push({
        severity: "critical",
        message: `Kontainer ${health.container.name} berstatus "${health.container.state}".`,
      });
    }
    for (const svc of health.container.services) {
      if (svc.active_state !== "active" && !(svc.name === "ssh" && svc.active_state === "inactive")) {
        list.push({
          severity: "critical",
          message: `Layanan ${svc.label} tidak aktif (${svc.active_state}/${svc.sub_state}).`,
        });
      }
    }
    if (health.host.ram.percent >= 90) {
      list.push({
        severity: "critical",
        message: `Penggunaan RAM host kritis (${health.host.ram.percent.toFixed(1)}%).`,
      });
    } else if (health.host.ram.percent >= 75) {
      list.push({
        severity: "warning",
        message: `Penggunaan RAM host tinggi (${health.host.ram.percent.toFixed(1)}%).`,
      });
    }
    for (const d of health.host.disks) {
      if (d.percent >= 90) {
        list.push({
          severity: "critical",
          message: `Kapasitas ${d.label} kritis (${d.percent.toFixed(1)}%).`,
        });
      } else if (d.percent >= 75) {
        list.push({
          severity: "warning",
          message: `Kapasitas ${d.label} tinggi (${d.percent.toFixed(1)}%).`,
        });
      }
    }
    if (health.container.disk.available) {
      if (health.container.disk.percent >= 90) {
        list.push({
          severity: "critical",
          message: `Disk kontainer LXD kritis (${health.container.disk.percent.toFixed(1)}%).`,
        });
      } else if (health.container.disk.percent >= 75) {
        list.push({
          severity: "warning",
          message: `Disk kontainer LXD tinggi (${health.container.disk.percent.toFixed(1)}%).`,
        });
      }
    }
    return list;
  }, [health]);

  const liveActive = liveEnabled && !livePaused && !tabHidden;
  const runtimeSpanTwoCols = (health?.host.disks.length ?? 1) === 1;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            Status Sistem
          </h2>
          <p className="mt-1 text-[14px] text-text-secondary">
            Pantau sumber daya server, status HostPanel, disk kontainer LXD, dan kontrol layanan inti.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              if (!liveEnabled) {
                setLiveNotice(null);
                setLivePaused(false);
                setLiveEnabled(true);
                void loadHealth({ silent: true, fromLive: true });
              } else {
                setLiveEnabled(false);
                setLivePaused(false);
              }
            }}
            aria-pressed={liveEnabled}
          >
            <span
              aria-hidden="true"
              className={cn(
                "h-2 w-2 shrink-0 rounded-full",
                !liveEnabled
                  ? "bg-text-muted"
                  : liveActive
                    ? "bg-status-active animate-pulse motion-reduce:animate-none"
                    : "bg-status-pending",
              )}
            />
            <span>{liveEnabled ? "Live · 5d" : "Live"}</span>
          </Button>

          {liveEnabled ? (
            <Button
              type="button"
              variant="secondary"
              aria-pressed={livePaused}
              onClick={() => setLivePaused((prev) => !prev)}
            >
              {livePaused ? (
                <>
                  <Play className="h-4 w-4" strokeWidth={1.5} />
                  <span>Lanjutkan</span>
                </>
              ) : (
                <>
                  <Pause className="h-4 w-4" strokeWidth={1.5} />
                  <span>Jeda</span>
                </>
              )}
            </Button>
          ) : null}

          <Button
            type="button"
            variant="secondary"
            onClick={() => void loadHealth({ silent: hasLoadedRef.current })}
            disabled={loading || refreshing}
          >
            <RefreshCw
              className={cn(
                "h-4 w-4",
                (loading || refreshing) && "animate-spin motion-reduce:animate-none",
              )}
              strokeWidth={1.5}
            />
            <span>Muat ulang</span>
          </Button>
        </div>
      </div>

      {/* Live Notice */}
      {liveNotice ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-status-pending/40 bg-status-pending/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{liveNotice}</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => setLiveNotice(null)}>
            Tutup
          </Button>
        </div>
      ) : null}

      {/* Load Error */}
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadHealth({ silent: false })}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      {/* Threshold / Degraded Alert Banner */}
      {alerts.length > 0 ? (
        <div
          role="alert"
          className={cn(
            "rounded-[14px] border px-4 py-3 text-sm",
            alerts.some((a) => a.severity === "critical")
              ? "border-destructive/35 bg-destructive/10 text-text-primary"
              : "border-status-pending/40 bg-status-pending/10 text-text-primary",
          )}
        >
          <div className="flex items-start gap-2.5">
            {alerts.some((a) => a.severity === "critical") ? (
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" strokeWidth={1.5} />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-pending" strokeWidth={1.5} />
            )}
            <ul className="space-y-1">
              {alerts.map((a) => (
                <li key={a.message}>{a.message}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      {loading && !health ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          <SkeletonCard className="h-36 rounded-[14px]" />
          <SkeletonCard className="h-36 rounded-[14px]" />
          <SkeletonCard className="h-36 rounded-[14px]" />
          <SkeletonCard className="h-36 rounded-[14px]" />
          <SkeletonCard className="h-36 rounded-[14px] lg:col-span-2" />
        </div>
      ) : health ? (
        <>
          {/* Resource Cards */}
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {/* CPU Card */}
            <div className="surface-card rounded-[14px] p-5">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[12.5px] font-medium text-text-secondary">CPU Host</p>
                <span
                  className={cn(
                    "font-mono text-xs font-medium tabular-nums",
                    quotaTone(clampPercent(health.host.cpu_percent)).text,
                  )}
                >
                  {clampPercent(health.host.cpu_percent).toFixed(1)}%
                </span>
              </div>
              <p className="mt-2 font-mono text-[24px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">
                {clampPercent(health.host.cpu_percent).toFixed(1)}%
              </p>
              <div className="mt-3">
                <QuotaMeter used={clampPercent(health.host.cpu_percent)} max={100} label="CPU Host" />
              </div>
              <p className="mt-2 font-mono text-xs text-text-muted tabular-nums">
                Load {health.host.load_avg.one.toFixed(2)} / {health.host.load_avg.five.toFixed(2)} /{" "}
                {health.host.load_avg.fifteen.toFixed(2)} · {health.host.cpu_cores} core
              </p>
            </div>

            {/* RAM Card */}
            <div className="surface-card rounded-[14px] p-5">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[12.5px] font-medium text-text-secondary">RAM Host</p>
                <span
                  className={cn(
                    "font-mono text-xs font-medium tabular-nums",
                    quotaTone(clampPercent(health.host.ram.percent)).text,
                  )}
                >
                  {clampPercent(health.host.ram.percent).toFixed(1)}%
                </span>
              </div>
              <p className="mt-2 font-mono text-[24px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">
                {formatBytes(health.host.ram.used_bytes)}
              </p>
              <div className="mt-3">
                <QuotaMeter used={clampPercent(health.host.ram.percent)} max={100} label="RAM Host" />
              </div>
              <p className="mt-2 font-mono text-xs text-text-muted tabular-nums">
                Total {formatBytes(health.host.ram.total_bytes)} · Tersedia{" "}
                {formatBytes(health.host.ram.available_bytes)}
              </p>
            </div>

            {/* Host Disks */}
            {health.host.disks.map((d) => {
              const pct = clampPercent(d.percent);
              return (
                <div key={d.mount} className="surface-card rounded-[14px] p-5">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-[12.5px] font-medium text-text-secondary">{d.label}</p>
                    <span className={cn("font-mono text-xs font-medium tabular-nums", quotaTone(pct).text)}>
                      {pct.toFixed(1)}%
                    </span>
                  </div>
                  <p className="mt-2 font-mono text-[24px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">
                    {formatBytes(d.used_bytes)}
                  </p>
                  <div className="mt-3">
                    <QuotaMeter used={pct} max={100} label={d.label} />
                  </div>
                  <p className="mt-2 font-mono text-xs text-text-muted tabular-nums">
                    Total {formatBytes(d.total_bytes)} · Sisa {formatBytes(d.avail_bytes)}
                  </p>
                </div>
              );
            })}

            {/* Container LXD Disk */}
            <div className="surface-card rounded-[14px] p-5">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[12.5px] font-medium text-text-secondary">
                  Disk Kontainer LXD
                </p>
                {health.container.disk.available ? (
                  <span
                    className={cn(
                      "font-mono text-xs font-medium tabular-nums",
                      quotaTone(clampPercent(health.container.disk.percent)).text,
                    )}
                  >
                    {clampPercent(health.container.disk.percent).toFixed(1)}%
                  </span>
                ) : (
                  <span className="font-mono text-xs text-text-muted">N/A</span>
                )}
              </div>
              {health.container.disk.available ? (
                <>
                  <p className="mt-2 font-mono text-[24px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">
                    {formatBytes(health.container.disk.used_bytes)}
                  </p>
                  <div className="mt-3">
                    <QuotaMeter
                      used={clampPercent(health.container.disk.percent)}
                      max={100}
                      label="Disk Kontainer LXD"
                    />
                  </div>
                  <p className="mt-2 font-mono text-xs text-text-muted tabular-nums">
                    Total {formatBytes(health.container.disk.total_bytes)} · Sisa{" "}
                    {formatBytes(health.container.disk.avail_bytes)}
                  </p>
                </>
              ) : (
                <p className="mt-4 text-sm text-text-secondary">
                  Data disk kontainer tidak tersedia saat {health.container.name} berstatus{" "}
                  {health.container.state}.
                </p>
              )}
            </div>

            {/* HostPanel Runtime Card */}
            <div
              className={cn(
                "surface-card flex flex-col justify-between rounded-[14px] p-5",
                runtimeSpanTwoCols && "md:col-span-2 lg:col-span-2",
              )}
            >
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-[12.5px] font-medium text-text-secondary">Runtime HostPanel</p>
                <span className="font-mono text-[11px] text-text-muted tabular-nums">
                  {formatWIBTime(health.collected_at)}
                </span>
              </div>
              <dl
                className={cn(
                  "mt-3.5 grid gap-y-2.5 text-xs",
                  runtimeSpanTwoCols && "sm:grid-cols-2 sm:gap-x-8",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-secondary">Uptime Host</dt>
                  <dd className="font-mono text-text-primary tabular-nums">
                    {formatDuration(health.host.uptime_seconds)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-secondary">Uptime Layanan Panel</dt>
                  <dd className="font-mono text-text-primary tabular-nums">
                    {formatDuration(health.runtime.process_uptime_seconds)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-secondary">SQLite</dt>
                  <dd className="font-mono text-text-primary tabular-nums">
                    {health.runtime.sqlite_status === "ok" ? "ok" : "error"} ·{" "}
                    {formatBytes(health.runtime.sqlite_size_bytes)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-secondary">Kontainer ({health.container.name})</dt>
                  <dd>
                    <StatusIndicator
                      tone={serviceStatusTone(health.container.state)}
                      label={health.container.state}
                      mono
                    />
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {/* Core Services Panel */}
          <section className="surface-card overflow-hidden rounded-[14px]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-hairline px-5 py-3.5">
              <div>
                <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary">
                  Layanan Inti Kontainer
                </h3>
                <p className="text-xs text-text-secondary">
                  Apache2 dan PHP-FPM dapat di-reload atau di-restart dengan aman. MariaDB dan SSH hanya dipantau.
                </p>
              </div>
              {liveEnabled ? (
                <span className="font-mono text-xs text-text-muted">
                  {livePaused
                    ? "Live dijeda"
                    : tabHidden
                      ? "Dijeda saat tab tidak aktif"
                      : "Pembaruan tiap 5 detik"}
                </span>
              ) : null}
            </div>

            {controlError ? (
              <div
                role="alert"
                className="border-b border-destructive/30 bg-destructive/10 px-5 py-3 font-mono text-xs text-destructive"
              >
                {controlError}
              </div>
            ) : null}

            {health.container.services.length === 0 ? (
              <div className="px-5 py-10 text-center text-sm text-text-secondary">
                Daftar layanan tidak tersedia saat kontainer {health.container.name} berstatus{" "}
                <span className="font-mono">{health.container.state}</span>.
                {health.container.error ? ` (${health.container.error})` : ""}
              </div>
            ) : (
              <div className="divide-y divide-border-hairline">
                {health.container.services.map((svc) => {
                  const cooldownSec = Math.max(
                    0,
                    Math.ceil(((cooldownUntil[svc.name] ?? 0) - nowMs) / 1000),
                  );
                  const isBusy =
                    controllingKey === `${svc.name}:reload` ||
                    controllingKey === `${svc.name}:restart`;
                  const disabled = isBusy || cooldownSec > 0;

                  return (
                    <div
                      key={svc.name}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-text-primary">{svc.label}</p>
                        <p className="font-mono text-xs text-text-muted tabular-nums">
                          {svc.name} · {svc.sub_state}
                          {svc.uptime_seconds > 0
                            ? ` · uptime ${formatDuration(svc.uptime_seconds)}`
                            : ""}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-4">
                        <StatusIndicator
                          tone={serviceStatusTone(svc.active_state)}
                          label={formatServiceStatusText(svc.active_state)}
                          mono
                          className="min-w-[96px]"
                        />

                        <div className="flex min-w-[144px] items-center justify-end gap-2">
                          {svc.controllable ? (
                            <>
                              {cooldownSec > 0 ? (
                                <span className="font-mono text-xs text-text-muted tabular-nums">
                                  {cooldownSec}d
                                </span>
                              ) : null}
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={disabled}
                                onClick={() => void executeServiceAction(svc.name, "reload")}
                              >
                                {controllingKey === `${svc.name}:reload` ? "Memuat..." : "Reload"}
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={disabled}
                                className="[@media(hover:hover)]:hover:border-destructive/40 [@media(hover:hover)]:hover:text-destructive"
                                onClick={() => setRestartTarget(svc)}
                              >
                                Restart
                              </Button>
                            </>
                          ) : (
                            <span className="text-xs text-text-muted">Pantau saja</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : null}

      {/* Restart Confirmation Modal */}
      <Modal
        open={restartTarget !== null}
        onClose={() => {
          if (controllingKey === null) {
            setRestartTarget(null);
          }
        }}
        title={restartTarget ? `Restart ${restartTarget.label}?` : "Restart Layanan"}
        dismissible={controllingKey === null}
      >
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-text-secondary">
            Layanan <span className="font-mono text-text-primary">{restartTarget?.name}</span> akan
            dimuat ulang sepenuhnya di kontainer{" "}
            <span className="font-mono text-text-primary">{health?.container.name}</span>.
            {restartTarget?.name === "apache2"
              ? " Konfigurasi Apache akan diperiksa terlebih dahulu sebelum layanan di-restart."
              : " Koneksi aktif pada layanan ini dapat terputus sesaat."}
          </p>
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setRestartTarget(null)}
              disabled={controllingKey !== null}
            >
              Batal
            </Button>
            <Button
              type="button"
              variant="destructive"
              loading={controllingKey !== null}
              disabled={controllingKey !== null || !restartTarget}
              onClick={() =>
                restartTarget && void executeServiceAction(restartTarget.name, "restart")
              }
            >
              {controllingKey ? "Memproses..." : "Ya, Restart"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
