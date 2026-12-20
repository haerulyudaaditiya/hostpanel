import {
  Activity,
  AlertTriangle,
  Cpu,
  Database,
  HardDrive,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCw,
  Server,
  ShieldAlert,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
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

function serviceBadgeTone(activeState: string): string {
  const s = activeState.trim().toLowerCase();
  if (s === "active" || s === "running") {
    return "border-brand-accent/35 bg-brand-accent/10 text-brand-accent";
  }
  if (s === "activating" || s === "reloading") {
    return "border-status-pending/40 bg-status-pending/10 text-status-pending";
  }
  return "border-destructive/35 bg-destructive/10 text-destructive";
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
            ? "Mode Live dijeda otomatis karena batas permintaan API (429) tercapai."
            : "Sesi autentikasi berakhir (401). Mode Live dihentikan; silakan masuk kembali.",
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

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            Kesehatan Sistem
          </h2>
          <p className="mt-1 text-[14px] text-text-secondary">
            Pantau resource host, runtime HostPanel, disk kontainer LXD, dan kontrol layanan inti.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={liveEnabled ? "primary" : "secondary"}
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
            <Radio
              className={cn(
                "h-4 w-4",
                liveActive && "animate-pulse motion-reduce:animate-none",
              )}
              strokeWidth={1.5}
            />
            <span>{liveEnabled ? "Live Aktif (5d)" : "Mode Live"}</span>
          </Button>

          {liveEnabled ? (
            <Button
              type="button"
              variant="secondary"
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
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy="true">
          <SkeletonCard className="h-36 rounded-[14px]" />
          <SkeletonCard className="h-36 rounded-[14px]" />
          <SkeletonCard className="h-36 rounded-[14px]" />
          <SkeletonCard className="h-36 rounded-[14px]" />
          <SkeletonCard className="h-36 rounded-[14px]" />
        </div>
      ) : health ? (
        <>
          {/* Resource Cards */}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {/* CPU Card */}
            <div className="surface-card rounded-[14px] p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[13px] font-medium text-text-secondary">
                  <Cpu className="h-4 w-4 text-text-muted" strokeWidth={1.5} />
                  <span>CPU Host</span>
                </span>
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
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[13px] font-medium text-text-secondary">
                  <Activity className="h-4 w-4 text-text-muted" strokeWidth={1.5} />
                  <span>RAM Host</span>
                </span>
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
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-[13px] font-medium text-text-secondary">
                      <HardDrive className="h-4 w-4 text-text-muted" strokeWidth={1.5} />
                      <span>{d.label}</span>
                    </span>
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
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[13px] font-medium text-text-secondary">
                  <Server className="h-4 w-4 text-text-muted" strokeWidth={1.5} />
                  <span>Disk Kontainer LXD (/ ZFS)</span>
                </span>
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
                  Telemetri disk kontainer tidak tersedia saat {health.container.name} berstatus{" "}
                  {health.container.state}.
                </p>
              )}
            </div>

            {/* HostPanel Runtime Card */}
            <div className="surface-card rounded-[14px] p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[13px] font-medium text-text-secondary">
                  <Database className="h-4 w-4 text-text-muted" strokeWidth={1.5} />
                  <span>Runtime HostPanel</span>
                </span>
                <span className="font-mono text-[11px] text-text-muted tabular-nums">
                  {formatWIBTime(health.collected_at)}
                </span>
              </div>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-secondary">Uptime Host</dt>
                  <dd className="font-mono text-text-primary tabular-nums">
                    {formatDuration(health.host.uptime_seconds)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-text-secondary">Uptime Proses Go</dt>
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
                    <span
                      className={cn(
                        "rounded-full border px-2 py-0.5 font-mono text-[11px]",
                        serviceBadgeTone(health.container.state),
                      )}
                    >
                      {health.container.state}
                    </span>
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
                  Apache2 dan PHP-FPM dapat di-reload/restart aman; MariaDB dan SSH hanya dipantau.
                </p>
              </div>
              {liveEnabled ? (
                <span className="font-mono text-xs text-text-muted">
                  {livePaused
                    ? "Live dijeda"
                    : tabHidden
                      ? "Dijeda saat tab tersembunyi"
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
                      <div className="flex flex-wrap items-center gap-3">
                        <span
                          className={cn(
                            "rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium",
                            serviceBadgeTone(svc.active_state),
                          )}
                        >
                          {svc.active_state}
                        </span>
                        <div>
                          <p className="text-sm font-medium text-text-primary">{svc.label}</p>
                          <p className="font-mono text-xs text-text-muted tabular-nums">
                            {svc.name} · {svc.sub_state}
                            {svc.uptime_seconds > 0
                              ? ` · uptime ${formatDuration(svc.uptime_seconds)}`
                              : ""}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {svc.controllable ? (
                          <>
                            {cooldownSec > 0 ? (
                              <span className="font-mono text-xs text-text-muted tabular-nums">
                                Jeda {cooldownSec}d
                              </span>
                            ) : null}
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={disabled}
                              onClick={() => void executeServiceAction(svc.name, "reload")}
                            >
                              <RefreshCw
                                className={cn(
                                  "h-3.5 w-3.5",
                                  controllingKey === `${svc.name}:reload` &&
                                    "animate-spin motion-reduce:animate-none",
                                )}
                                strokeWidth={1.5}
                              />
                              <span>Reload</span>
                            </Button>
                            <Button
                              type="button"
                              variant="destructive-outline"
                              size="sm"
                              disabled={disabled}
                              onClick={() => setRestartTarget(svc)}
                            >
                              <RotateCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                              <span>Restart</span>
                            </Button>
                          </>
                        ) : (
                          <span className="rounded-full border border-border-hairline bg-surface-inset px-2.5 py-1 text-xs text-text-muted">
                            Pantau saja
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : null}

      {/* Restart Confirmation Dialog */}
      <Dialog open={restartTarget !== null} onOpenChange={(open) => !open && setRestartTarget(null)}>
        <DialogContent>
          <div className="space-y-1.5">
            <DialogTitle>Restart {restartTarget?.label}?</DialogTitle>
            <DialogDescription>
              Layanan <span className="font-mono">{restartTarget?.name}</span> akan dimuat ulang
              sepenuhnya di kontainer <span className="font-mono">{health?.container.name}</span>.
              {restartTarget?.name === "apache2"
                ? " Konfigurasi Apache akan diuji dengan apache2ctl configtest terlebih dahulu."
                : " Koneksi aktif pada layanan ini dapat terputus sesaat."}
            </DialogDescription>
          </div>
          <div className="mt-4 flex justify-end gap-2">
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
              disabled={controllingKey !== null || !restartTarget}
              onClick={() =>
                restartTarget && void executeServiceAction(restartTarget.name, "restart")
              }
            >
              {controllingKey ? "Memproses..." : "Ya, Restart"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
