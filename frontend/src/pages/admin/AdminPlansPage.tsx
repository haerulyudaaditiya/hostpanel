import { Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusIndicator } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SkeletonCard } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ApiError, api, formatIDR, type Plan, type PlanInput } from "@/lib/api";
import { cn } from "@/lib/utils";

const DEFAULT_PLAN_FORM: PlanInput = {
  name: "",
  price_idr: 0,
  max_domains: 2,
  max_databases: 2,
  disk_quota_mb: 150,
  max_upload_mb: 30,
  is_active: true,
};

export function AdminPlansPage() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<Plan | null>(null);
  const [form, setForm] = useState<PlanInput>(DEFAULT_PLAN_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const nameId = useId();
  const priceId = useId();
  const domainsId = useId();
  const dbsId = useId();
  const diskId = useId();
  const uploadId = useId();
  const uploadHelpId = useId();
  const activeId = useId();

  const loadPlans = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await api.adminListPlans();
      setPlans(data);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Gagal memuat daftar paket hosting.";
      setError(message);
      if (silent) {
        toast.error(message);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadPlans(false);
  }, [loadPlans]);

  const activeCount = plans.filter((p) => p.is_active).length;
  const inactiveCount = plans.length - activeCount;
  const uploadOutOfBounds =
    !Number.isInteger(form.max_upload_mb) || form.max_upload_mb < 1 || form.max_upload_mb > 95;

  function openCreateDrawer() {
    setEditingPlan(null);
    setForm(DEFAULT_PLAN_FORM);
    setFormError(null);
    setDrawerOpen(true);
  }

  function openEditDrawer(plan: Plan) {
    setEditingPlan(plan);
    setForm({
      name: plan.name,
      price_idr: plan.price_idr,
      max_domains: plan.max_domains,
      max_databases: plan.max_databases,
      disk_quota_mb: plan.disk_quota_mb,
      max_upload_mb: plan.max_upload_mb,
      is_active: plan.is_active,
    });
    setFormError(null);
    setDrawerOpen(true);
  }

  function validateForm(input: PlanInput): string | null {
    const trimmedName = input.name.trim();
    if (!trimmedName || trimmedName.length > 64) {
      return "Nama paket harus antara 1 sampai 64 karakter.";
    }
    if (!Number.isInteger(input.price_idr) || input.price_idr < 0) {
      return "Harga (IDR) harus 0 atau lebih.";
    }
    if (!Number.isInteger(input.max_domains) || input.max_domains < 1) {
      return "Maksimal domain minimal 1.";
    }
    if (!Number.isInteger(input.max_databases) || input.max_databases < 1) {
      return "Maksimal database minimal 1.";
    }
    if (!Number.isInteger(input.disk_quota_mb) || input.disk_quota_mb < 10) {
      return "Kuota disk minimal 10 MB.";
    }
    if (
      !Number.isInteger(input.max_upload_mb) ||
      input.max_upload_mb < 1 ||
      input.max_upload_mb > 95
    ) {
      return "Batas upload harus bilangan bulat antara 1 dan 95 MB (di bawah batas unggahan 100 MB Cloudflare Tunnel).";
    }
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationErr = validateForm(form);
    if (validationErr) {
      setFormError(validationErr);
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const payload: PlanInput = {
        ...form,
        name: form.name.trim(),
      };
      if (editingPlan) {
        const updated = await api.adminUpdatePlan(editingPlan.id, payload);
        toast.success(`Paket "${updated.name}" diperbarui`);
      } else {
        const created = await api.adminCreatePlan(payload);
        toast.success(`Paket "${created.name}" berhasil dibuat`);
      }
      setDrawerOpen(false);
      await loadPlans(true);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Gagal menyimpan paket hosting.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            Paket Hosting
          </h2>
          <p className="mt-1 text-[14px] text-text-secondary">
            Atur kuota sumber daya, harga bulanan dalam IDR, dan ketersediaan paket saat pendaftaran.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => void loadPlans(true)}
            disabled={loading || refreshing}
          >
            <RefreshCw
              className={cn("h-4 w-4", (loading || refreshing) && "animate-spin motion-reduce:animate-none")}
              strokeWidth={1.5}
            />
            <span>{refreshing ? "Memuat..." : "Muat ulang"}</span>
          </Button>
          <Button type="button" onClick={openCreateDrawer}>
            <Plus className="h-4 w-4" strokeWidth={1.5} />
            <span>Tambah Paket</span>
          </Button>
        </div>
      </div>

      <section
        aria-label="Ringkasan paket"
        className="surface-card grid grid-cols-1 divide-y divide-border-hairline overflow-hidden rounded-[14px] sm:grid-cols-3 sm:divide-y-0 sm:divide-x"
      >
        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">Total Paket</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {loading && plans.length === 0 ? "-" : plans.length}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">Paket Aktif</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {loading && plans.length === 0 ? "-" : activeCount}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">Paket Nonaktif</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {loading && plans.length === 0 ? "-" : inactiveCount}
          </p>
        </div>
      </section>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadPlans(true)}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      {loading && plans.length === 0 ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          <SkeletonCard className="h-52 rounded-[14px]" />
          <SkeletonCard className="h-52 rounded-[14px]" />
          <SkeletonCard className="h-52 rounded-[14px]" />
        </div>
      ) : plans.length === 0 ? (
        <EmptyState
          icon="generic"
          title="Belum ada paket hosting"
          description="Buat minimal satu paket aktif agar pengguna baru dapat memilih kuota saat mendaftar."
          action={
            <Button type="button" size="sm" onClick={openCreateDrawer}>
              <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Tambah Paket</span>
            </Button>
          }
        />
      ) : (
        <div
          className={cn(
            "grid gap-4 md:grid-cols-2 lg:grid-cols-3 transition-opacity duration-150",
            refreshing && "opacity-70",
          )}
        >
          {plans.map((p) => (
            <article
              key={p.id}
              className="surface-card flex flex-col justify-between rounded-[14px] p-5"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary">
                      {p.name}
                    </h3>
                    <div className="mt-2">
                      <StatusIndicator
                        tone={p.is_active ? "active" : "neutral"}
                        label={p.is_active ? "Aktif" : "Nonaktif"}
                      />
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => openEditDrawer(p)}
                  >
                    Ubah
                  </Button>
                </div>

                <p className="mt-4 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
                  {formatIDR(p.price_idr)}
                </p>
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-3 rounded-[10px] border border-border-hairline bg-surface-inset p-3.5 text-xs">
                <div>
                  <dt className="text-text-muted">Kuota Disk</dt>
                  <dd className="mt-0.5 font-mono font-medium text-text-primary tabular-nums">
                    {p.disk_quota_mb} MB
                  </dd>
                </div>
                <div>
                  <dt className="text-text-muted">Batas Upload</dt>
                  <dd className="mt-0.5 font-mono font-medium text-text-primary tabular-nums">
                    {p.max_upload_mb} MB
                  </dd>
                </div>
                <div>
                  <dt className="text-text-muted">Maksimal Domain</dt>
                  <dd className="mt-0.5 font-mono font-medium text-text-primary tabular-nums">
                    {p.max_domains}
                  </dd>
                </div>
                <div>
                  <dt className="text-text-muted">Maksimal Database</dt>
                  <dd className="mt-0.5 font-mono font-medium text-text-primary tabular-nums">
                    {p.max_databases}
                  </dd>
                </div>
              </dl>
            </article>
          ))}
        </div>
      )}

      <Drawer
        open={drawerOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !saving) {
            setDrawerOpen(false);
          }
        }}
      >
        <DrawerContent
          onEscapeKeyDown={(event) => {
            if (saving) {
              event.preventDefault();
            }
          }}
          onPointerDownOutside={(event) => {
            if (saving) {
              event.preventDefault();
            }
          }}
        >
          <DrawerHeader
            title={editingPlan ? `Ubah Paket: ${editingPlan.name}` : "Tambah Paket"}
            description="Atur kuota per pengguna. Batas upload wajib berada pada rentang aman Cloudflare (1-95 MB)."
          />
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="flex min-h-0 flex-1 flex-col"
          >
            <DrawerBody className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Label htmlFor={nameId}>Nama Paket</Label>
                  <Input
                    id={nameId}
                    value={form.name}
                    onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="Contoh: Starter Mahasiswa"
                    maxLength={64}
                    required
                    disabled={saving}
                    className="mt-1.5"
                    autoFocus
                  />
                </div>

                <div>
                  <Label htmlFor={priceId}>Harga (IDR / bulan)</Label>
                  <Input
                    id={priceId}
                    type="number"
                    min={0}
                    step={1}
                    value={form.price_idr}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, price_idr: Number(e.target.value) }))
                    }
                    required
                    disabled={saving}
                    className="mt-1.5 font-mono tabular-nums"
                  />
                </div>

                <div>
                  <Label htmlFor={diskId}>Kuota Disk (MB)</Label>
                  <Input
                    id={diskId}
                    type="number"
                    min={10}
                    step={1}
                    value={form.disk_quota_mb}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, disk_quota_mb: Number(e.target.value) }))
                    }
                    required
                    disabled={saving}
                    className="mt-1.5 font-mono tabular-nums"
                  />
                </div>

                <div>
                  <Label htmlFor={domainsId}>Maksimal Domain</Label>
                  <Input
                    id={domainsId}
                    type="number"
                    min={1}
                    step={1}
                    value={form.max_domains}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, max_domains: Number(e.target.value) }))
                    }
                    required
                    disabled={saving}
                    className="mt-1.5 font-mono tabular-nums"
                  />
                </div>

                <div>
                  <Label htmlFor={dbsId}>Maksimal Database</Label>
                  <Input
                    id={dbsId}
                    type="number"
                    min={1}
                    step={1}
                    value={form.max_databases}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, max_databases: Number(e.target.value) }))
                    }
                    required
                    disabled={saving}
                    className="mt-1.5 font-mono tabular-nums"
                  />
                </div>

                <div className="sm:col-span-2">
                  <Label htmlFor={uploadId}>Batas Upload (1-95 MB)</Label>
                  <Input
                    id={uploadId}
                    type="number"
                    min={1}
                    max={95}
                    step={1}
                    value={form.max_upload_mb}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, max_upload_mb: Number(e.target.value) }))
                    }
                    aria-invalid={uploadOutOfBounds || undefined}
                    aria-describedby={uploadHelpId}
                    required
                    disabled={saving}
                    className="mt-1.5 font-mono tabular-nums"
                  />
                  <p
                    id={uploadHelpId}
                    className={cn(
                      "mt-1 text-xs",
                      uploadOutOfBounds ? "text-destructive" : "text-text-muted",
                    )}
                  >
                    {uploadOutOfBounds
                      ? "Masukkan bilangan bulat antara 1 dan 95 MB."
                      : "Dibatasi 1-95 MB agar tetap berada di bawah batas unggahan 100 MB Cloudflare Tunnel."}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-md border border-border-hairline bg-surface-inset px-3.5 py-3">
                <div className="min-w-0">
                  <label
                    htmlFor={activeId}
                    className="block cursor-pointer text-sm font-medium text-text-primary"
                  >
                    Aktif di Pendaftaran
                  </label>
                  <p className="text-xs text-text-muted">
                    Paket nonaktif disembunyikan dari halaman pendaftaran publik.
                  </p>
                </div>
                <Switch
                  id={activeId}
                  checked={form.is_active}
                  onCheckedChange={(checked) => setForm((prev) => ({ ...prev, is_active: checked }))}
                  disabled={saving}
                />
              </div>

              {formError ? (
                <p role="alert" className="text-xs text-destructive">
                  {formError}
                </p>
              ) : null}
            </DrawerBody>

            <DrawerFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDrawerOpen(false)}
                disabled={saving}
              >
                Batal
              </Button>
              <Button type="submit" loading={saving}>
                {editingPlan ? "Simpan Perubahan" : "Buat Paket"}
              </Button>
            </DrawerFooter>
          </form>
        </DrawerContent>
      </Drawer>
    </div>
  );
}
