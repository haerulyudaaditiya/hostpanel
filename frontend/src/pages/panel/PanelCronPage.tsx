import { Plus, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { EmptyState } from "@/components/shared/empty-state";
import { Modal } from "@/components/shared/modal";
import { StatusIndicator, type StatusTone } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QuotaMeter } from "@/components/ui/quota-meter";
import { Select } from "@/components/ui/select";
import { SkeletonTableRows } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  api,
  type CronCommandType,
  type CronJob,
  type CronRunStatus,
  type DomainStack,
  type PanelDomain,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatApiError } from "@/lib/error-messages";
import { formatTimestamp } from "@/lib/format";

interface SchedulePreset {
  id: string;
  label: string;
  expr: string;
  laravelOnly?: boolean;
}

const SCHEDULE_PRESETS: readonly SchedulePreset[] = [
  { id: "every_1m", label: "Setiap menit (Laravel)", expr: "* * * * *", laravelOnly: true },
  { id: "every_5m", label: "Setiap 5 menit", expr: "*/5 * * * *" },
  { id: "every_15m", label: "Setiap 15 menit", expr: "*/15 * * * *" },
  { id: "hourly", label: "Setiap jam", expr: "0 * * * *" },
  { id: "daily", label: "Harian 00:00 WIB", expr: "0 0 * * *" },
  { id: "weekly", label: "Mingguan Senin 00:00 WIB", expr: "0 0 * * 1" },
];

const COMMAND_TYPE_LABELS: Record<CronCommandType, string> = {
  laravel_schedule: "Laravel Scheduler (artisan schedule:run)",
  ci4_spark: "CodeIgniter 4 (php spark)",
  php_script: "Skrip PHP (.php)",
};

const COMMAND_TYPE_SHORT: Record<CronCommandType, string> = {
  laravel_schedule: "Laravel Scheduler",
  ci4_spark: "CodeIgniter 4 Spark",
  php_script: "Skrip PHP",
};

function describeSchedule(expr: string): string {
  const normalized = expr.trim().replace(/\s+/g, " ");
  const found = SCHEDULE_PRESETS.find((p) => p.expr === normalized);
  return found ? found.label : "Jadwal kustom (WIB)";
}

function presetForSchedule(expr: string, commandType: CronCommandType): string {
  const normalized = expr.trim().replace(/\s+/g, " ");
  const found = SCHEDULE_PRESETS.find(
    (p) => p.expr === normalized && (!p.laravelOnly || commandType === "laravel_schedule"),
  );
  return found ? found.id : "custom";
}

function commandDisplay(job: CronJob): string {
  if (job.command_type === "laravel_schedule") {
    return "artisan schedule:run";
  }
  if (job.command_type === "ci4_spark") {
    return `spark ${job.command_target}`;
  }
  return job.command_target;
}

function runStatusMeta(status: CronRunStatus): { label: string; tone: StatusTone } {
  switch (status) {
    case "ok":
      return { label: "Berhasil", tone: "active" };
    case "error":
      return { label: "Gagal", tone: "danger" };
    case "timeout":
      return { label: "Timeout", tone: "warning" };
    default:
      return { label: "Belum pernah", tone: "muted" };
  }
}

function defaultsForStack(stack?: DomainStack): {
  commandType: CronCommandType;
  preset: string;
  schedule: string;
} {
  if (stack === "laravel") {
    return { commandType: "laravel_schedule", preset: "every_1m", schedule: "* * * * *" };
  }
  if (stack === "ci4") {
    return { commandType: "ci4_spark", preset: "every_5m", schedule: "*/5 * * * *" };
  }
  return { commandType: "php_script", preset: "every_5m", schedule: "*/5 * * * *" };
}

export function PanelCronPage() {
  const { impersonatedBy } = useAuth();
  const impersonating = impersonatedBy !== null;
  const [searchParams] = useSearchParams();
  const queryDomainId = searchParams.get("domain");

  const [jobs, setJobs] = useState<CronJob[]>([]);
  const [maxJobs, setMaxJobs] = useState(5);
  const [domains, setDomains] = useState<PanelDomain[]>([]);
  const [baseDomain, setBaseDomain] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [runningId, setRunningId] = useState<number | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);

  const [outputJob, setOutputJob] = useState<CronJob | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CronJob | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingJob, setEditingJob] = useState<CronJob | null>(null);
  const [formDomainId, setFormDomainId] = useState("");
  const [formName, setFormName] = useState("");
  const [formCommandType, setFormCommandType] = useState<CronCommandType>("laravel_schedule");
  const [formTarget, setFormTarget] = useState("");
  const [formPreset, setFormPreset] = useState("every_1m");
  const [formSchedule, setFormSchedule] = useState("* * * * *");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const domainFieldId = useId();
  const nameFieldId = useId();
  const typeFieldId = useId();
  const targetFieldId = useId();
  const presetFieldId = useId();
  const scheduleFieldId = useId();

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [cronRes, domainList, overview] = await Promise.all([
        api.panelListCronJobs(),
        api.panelListDomains(),
        api.panelOverview(),
      ]);
      setJobs(cronRes.jobs);
      setMaxJobs(cronRes.max_jobs);
      setDomains(domainList);
      setBaseDomain(overview.base_domain);
    } catch (err) {
      setLoadError(formatApiError(err, "Gagal memuat daftar cron job."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const availablePresets = useMemo(
    () =>
      SCHEDULE_PRESETS.filter(
        (preset) => !preset.laravelOnly || formCommandType === "laravel_schedule",
      ),
    [formCommandType],
  );

  function openCreateModal() {
    setEditingJob(null);
    const matchedDomain = queryDomainId
      ? domains.find((dom) => String(dom.id) === queryDomainId)
      : undefined;
    const initialDomain = matchedDomain ?? domains[0];
    const defaults = defaultsForStack(initialDomain?.detected_stack);
    setFormDomainId(initialDomain ? String(initialDomain.id) : "");
    setFormName("");
    setFormCommandType(defaults.commandType);
    setFormTarget("");
    setFormPreset(defaults.preset);
    setFormSchedule(defaults.schedule);
    setFormError(null);
    setFormOpen(true);
  }

  function handleFormDomainChange(nextDomainId: string) {
    setFormDomainId(nextDomainId);
    if (editingJob) {
      return;
    }
    const matched = domains.find((dom) => String(dom.id) === nextDomainId);
    const defaults = defaultsForStack(matched?.detected_stack);
    setFormCommandType(defaults.commandType);
    setFormTarget("");
    setFormPreset(defaults.preset);
    setFormSchedule(defaults.schedule);
  }

  function openEditModal(job: CronJob) {
    setEditingJob(job);
    setFormDomainId(String(job.domain_id));
    setFormName(job.name);
    setFormCommandType(job.command_type);
    setFormTarget(job.command_target);
    setFormPreset(presetForSchedule(job.schedule, job.command_type));
    setFormSchedule(job.schedule);
    setFormError(null);
    setFormOpen(true);
  }

  function handleCommandTypeChange(nextType: CronCommandType) {
    setFormCommandType(nextType);
    if (nextType === "laravel_schedule") {
      setFormTarget("");
    } else if (formSchedule.trim() === "* * * * *" || formPreset === "every_1m") {
      setFormPreset("every_5m");
      setFormSchedule("*/5 * * * *");
    }
  }

  function handlePresetChange(nextPreset: string) {
    setFormPreset(nextPreset);
    const match = SCHEDULE_PRESETS.find((p) => p.id === nextPreset);
    if (match) {
      setFormSchedule(match.expr);
    }
  }

  async function handleSubmitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || impersonating) {
      return;
    }
    const domainId = Number(formDomainId);
    if (!Number.isInteger(domainId) || domainId <= 0) {
      setFormError("Pilih domain terlebih dahulu.");
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        domain_id: domainId,
        name: formName.trim(),
        schedule: formSchedule.trim(),
        command_type: formCommandType,
        command_target: formCommandType === "laravel_schedule" ? "" : formTarget.trim(),
      };
      if (editingJob) {
        const updated = await api.panelUpdateCronJob(editingJob.id, payload);
        setJobs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        toast.success("Cron job diperbarui");
      } else {
        const created = await api.panelCreateCronJob(payload);
        setJobs((prev) => [...prev, created]);
        toast.success("Cron job ditambahkan");
      }
      setFormOpen(false);
    } catch (err) {
      setFormError(formatApiError(err, "Gagal menyimpan cron job."));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleEnabled(job: CronJob) {
    if (impersonating || togglingId === job.id) {
      return;
    }
    setTogglingId(job.id);
    try {
      const updated = await api.panelUpdateCronJob(job.id, { enabled: !job.enabled });
      setJobs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(updated.enabled ? "Cron job diaktifkan" : "Cron job dinonaktifkan");
    } catch (err) {
      toast.error(formatApiError(err, "Gagal mengubah status cron job."));
    } finally {
      setTogglingId(null);
    }
  }

  async function handleRunNow(job: CronJob) {
    if (impersonating || runningId !== null) {
      return;
    }
    setRunningId(job.id);
    try {
      const updated = await api.panelRunCronJob(job.id);
      setJobs((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      if (updated.last_status === "ok") {
        toast.success(`Cron job "${job.name}" berhasil dijalankan`);
      } else if (updated.last_status === "timeout") {
        toast.error(`Cron job "${job.name}" melewati batas waktu 60 detik`);
      } else {
        toast.error(`Cron job "${job.name}" gagal dijalankan`);
      }
    } catch (err) {
      toast.error(formatApiError(err, "Gagal menjalankan cron job."));
    } finally {
      setRunningId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.panelDeleteCronJob(deleteTarget.id);
      setJobs((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      toast.success("Cron job dihapus");
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(formatApiError(err, "Gagal menghapus cron job."));
    } finally {
      setDeleting(false);
    }
  }

  const quotaFull = jobs.length >= maxJobs;
  const addButtonTitle = impersonating
    ? "Dinonaktifkan selama Mode Bantuan Admin"
    : domains.length === 0
      ? "Buat subdomain terlebih dahulu"
      : quotaFull
        ? "Kuota maksimal tercapai"
        : undefined;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-text-muted tabular-nums">
          {loading
            ? "Memuat slot cron job..."
            : `${jobs.length} / ${maxJobs} tugas terjadwal · Zona waktu WIB (Asia/Jakarta)`}
        </p>
        <Button
          type="button"
          onClick={openCreateModal}
          disabled={loading || quotaFull || domains.length === 0 || impersonating}
          title={addButtonTitle}
          className="min-h-11 sm:min-h-9"
        >
          <Plus className="h-4 w-4" strokeWidth={1.5} />
          <span>Tambah Cron Job</span>
        </Button>
      </div>

      <section
        aria-label="Ringkasan slot cron job"
        className="surface-card rounded-lg px-5 py-4"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-[12.5px] font-medium text-text-muted">Slot Cron Job</p>
          <p className="font-mono text-sm font-medium tabular-nums text-text-primary">
            {loading ? "-" : `${jobs.length} / ${maxJobs} slot terpakai`}
          </p>
        </div>
        {!loading ? (
          <QuotaMeter
            used={jobs.length}
            max={maxJobs}
            label="Slot cron job terpakai"
            className="mt-2.5"
          />
        ) : null}
        <p className="mt-2 text-xs text-text-secondary">
          {quotaFull
            ? "Kuota maksimal tercapai. Hapus tugas lama untuk menambahkan cron job baru."
            : `Maksimal ${maxJobs} tugas terjadwal per akun. Seluruh jadwal dievaluasi dalam zona waktu WIB (Asia/Jakarta).`}
        </p>
      </section>

      {impersonating ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-sm text-text-primary"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-status-pending" strokeWidth={1.5} />
          <p>
            Pengelolaan dan eksekusi cron job dinonaktifkan selama Mode Bantuan Admin.
          </p>
        </div>
      ) : null}

      {loadError ? (
        <div
          role="alert"
          className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-lg p-4 text-sm text-destructive"
        >
          <span>{loadError}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadData()}>
            Muat Ulang
          </Button>
        </div>
      ) : null}

      <div className="surface-card overflow-hidden rounded-lg">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nama & Domain</TableHead>
                <TableHead>Jadwal (WIB)</TableHead>
                <TableHead>Perintah</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Eksekusi Terakhir</TableHead>
                <TableHead className="text-right">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <SkeletonTableRows rows={3} cols={6} />
              ) : jobs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-10">
                    <EmptyState
                      icon="generic"
                      title="Belum ada cron job"
                      description={
                        domains.length === 0
                          ? "Buat subdomain terlebih dahulu sebelum menjadwalkan tugas otomatis."
                          : "Tambahkan tugas Laravel Scheduler, CodeIgniter 4 Spark, atau skrip PHP."
                      }
                      action={
                        domains.length > 0 && !impersonating ? (
                          <Button type="button" onClick={openCreateModal}>
                            Tambah Cron Job
                          </Button>
                        ) : undefined
                      }
                    />
                  </TableCell>
                </TableRow>
              ) : (
                jobs.map((job) => {
                  const runMeta = runStatusMeta(job.last_status);
                  const fullDomain = job.subdomain
                    ? baseDomain
                      ? `${job.subdomain}.${baseDomain}`
                      : job.subdomain
                    : "-";

                  return (
                    <TableRow key={job.id}>
                      <TableCell>
                        <div className="min-w-[160px]">
                          <p className="font-medium text-text-primary">{job.name}</p>
                          <p className="mt-0.5 font-mono text-xs text-text-muted">{fullDomain}</p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="min-w-[140px]">
                          <p className="font-mono text-xs text-text-primary tabular-nums">
                            {job.schedule}
                          </p>
                          <p className="mt-0.5 text-xs text-text-muted">
                            {describeSchedule(job.schedule)}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="min-w-[160px]">
                          <p className="text-xs text-text-secondary">
                            {COMMAND_TYPE_SHORT[job.command_type]}
                          </p>
                          <p className="mt-0.5 font-mono text-xs text-text-primary">
                            {commandDisplay(job)}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <StatusIndicator
                          tone={job.enabled ? "active" : "muted"}
                          label={job.enabled ? "Aktif" : "Nonaktif"}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="min-w-[165px] space-y-0.5">
                          <StatusIndicator tone={runMeta.tone} label={runMeta.label} />
                          {job.last_run_at ? (
                            <p className="font-mono text-[11px] text-text-muted tabular-nums">
                              {formatTimestamp(job.last_run_at)}
                              {job.last_duration_ms !== null ? ` · ${job.last_duration_ms} ms` : ""}
                            </p>
                          ) : null}
                          {job.last_run_at ? (
                            <button
                              type="button"
                              onClick={() => setOutputJob(job)}
                              className="inline-flex min-h-8 items-center text-xs font-medium text-brand-accent [@media(hover:hover)]:hover:underline cursor-pointer"
                            >
                              Lihat Output
                            </button>
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            loading={runningId === job.id}
                            disabled={impersonating || runningId !== null}
                            onClick={() => void handleRunNow(job)}
                            className="min-h-11 sm:min-h-8 whitespace-nowrap"
                          >
                            Jalankan
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={impersonating || togglingId === job.id}
                            onClick={() => void handleToggleEnabled(job)}
                            className="min-h-11 sm:min-h-8"
                          >
                            {job.enabled ? "Nonaktifkan" : "Aktifkan"}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={impersonating}
                            onClick={() => openEditModal(job)}
                            className="min-h-11 sm:min-h-8"
                          >
                            Ubah
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={impersonating}
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteTarget(job);
                            }}
                            className="min-h-11 sm:min-h-8 text-destructive [@media(hover:hover)]:hover:text-destructive"
                          >
                            Hapus
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <Modal
        open={formOpen}
        onClose={() => {
          if (!saving) setFormOpen(false);
        }}
        title={editingJob ? "Ubah Cron Job" : "Tambah Cron Job"}
        description="Pilih domain, perintah PHP yang diizinkan, dan jadwal dalam zona waktu WIB."
        maxWidthClass="max-w-lg"
        dismissible={!saving}
      >
        <form onSubmit={(e) => void handleSubmitForm(e)} className="space-y-4">
          <div>
            <Label htmlFor={domainFieldId}>Domain</Label>
            <Select
              id={domainFieldId}
              wrapperClassName="mt-1.5 w-full"
              value={formDomainId}
              onChange={(e) => handleFormDomainChange(e.target.value)}
              disabled={saving}
              required
            >
              {domains.map((dom) => (
                <option key={dom.id} value={String(dom.id)}>
                  {baseDomain ? `${dom.subdomain}.${baseDomain}` : dom.subdomain} (PHP{" "}
                  {dom.php_version})
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor={nameFieldId}>Nama Tugas</Label>
            <Input
              id={nameFieldId}
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="Contoh: Scheduler Laravel"
              maxLength={80}
              disabled={saving}
              className="mt-1.5"
              required
            />
          </div>

          <div>
            <Label htmlFor={typeFieldId}>Jenis Perintah</Label>
            <Select
              id={typeFieldId}
              wrapperClassName="mt-1.5 w-full"
              value={formCommandType}
              onChange={(e) => handleCommandTypeChange(e.target.value as CronCommandType)}
              disabled={saving}
            >
              {(Object.keys(COMMAND_TYPE_LABELS) as CronCommandType[]).map((key) => (
                <option key={key} value={key}>
                  {COMMAND_TYPE_LABELS[key]}
                </option>
              ))}
            </Select>
          </div>

          {formCommandType !== "laravel_schedule" ? (
            <div>
              <Label htmlFor={targetFieldId}>
                {formCommandType === "ci4_spark" ? "Perintah Spark" : "Path Skrip PHP"}
              </Label>
              <Input
                id={targetFieldId}
                value={formTarget}
                onChange={(e) => setFormTarget(e.target.value)}
                placeholder={
                  formCommandType === "ci4_spark" ? "cache:clear" : "cron/cleanup.php"
                }
                disabled={saving}
                className="mt-1.5 font-mono"
                required
              />
              <p className="mt-1 text-xs text-text-muted">
                {formCommandType === "ci4_spark"
                  ? "Menjalankan php spark <perintah> di dalam folder public_html."
                  : "Path relatif di dalam public_html dan wajib berakhiran .php."}
              </p>
            </div>
          ) : null}

          <div>
            <Label htmlFor={presetFieldId}>Preset Jadwal</Label>
            <Select
              id={presetFieldId}
              wrapperClassName="mt-1.5 w-full"
              value={formPreset}
              onChange={(e) => handlePresetChange(e.target.value)}
              disabled={saving}
            >
              {availablePresets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
              <option value="custom">Kustom</option>
            </Select>
          </div>

          <div>
            <Label htmlFor={scheduleFieldId}>Ekspresi Cron (5 kolom, WIB)</Label>
            <Input
              id={scheduleFieldId}
              value={formSchedule}
              onChange={(e) => {
                setFormSchedule(e.target.value);
                setFormPreset(presetForSchedule(e.target.value, formCommandType));
              }}
              placeholder="*/5 * * * *"
              disabled={saving}
              className="mt-1.5 font-mono"
              required
            />
            <p className="mt-1 text-xs text-text-muted">
              Format: menit jam tanggal bulan hari (WIB / UTC+7).{" "}
              {formCommandType === "laravel_schedule"
                ? "Laravel Scheduler boleh berjalan setiap 1 menit."
                : "Minimal interval untuk perintah ini adalah 5 menit."}
            </p>
          </div>

          {formError ? (
            <p role="alert" className="text-xs font-medium text-destructive">
              {formError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setFormOpen(false)}
              disabled={saving}
            >
              Batal
            </Button>
            <Button type="submit" loading={saving}>
              {editingJob ? "Simpan Perubahan" : "Tambah Cron Job"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={outputJob !== null}
        onClose={() => setOutputJob(null)}
        title={outputJob ? `Output: ${outputJob.name}` : "Output Cron Job"}
        description={
          outputJob?.last_run_at
            ? `Dijalankan ${formatTimestamp(outputJob.last_run_at)} · Durasi ${outputJob.last_duration_ms ?? 0} ms · Exit code ${outputJob.last_exit_code ?? "-"}`
            : undefined
        }
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 text-xs text-text-secondary">
            <span>Status eksekusi terakhir</span>
            <StatusIndicator
              tone={runStatusMeta(outputJob?.last_status ?? "").tone}
              label={runStatusMeta(outputJob?.last_status ?? "").label}
            />
          </div>
          <pre className="max-h-80 overflow-auto rounded-md border border-border-hairline bg-surface-inset p-3 font-mono text-xs leading-relaxed text-text-primary whitespace-pre-wrap break-words">
            {outputJob?.last_output || "(Tidak ada output)"}
          </pre>
          <div className="flex flex-wrap justify-end gap-2">
            <CopyButton
              value={outputJob?.last_output || "(Tidak ada output)"}
              variant="secondary"
              size="sm"
              label="Salin Output"
              copiedMessage="Output disalin"
            />
            <Button type="button" variant="secondary" onClick={() => setOutputJob(null)}>
              Tutup
            </Button>
          </div>
        </div>
      </Modal>

      <DestructiveConfirmModal
        open={deleteTarget !== null}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        title="Hapus Cron Job"
        description="Tugas terjadwal ini akan berhenti dijalankan secara permanen."
        targetLabel="nama cron job"
        targetValue={deleteTarget?.name ?? ""}
        submitting={deleting}
        error={deleteError}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
