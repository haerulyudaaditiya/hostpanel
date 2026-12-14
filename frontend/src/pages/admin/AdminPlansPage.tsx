import { Pencil, Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/shared/empty-state";
import { Modal } from "@/components/shared/modal";
import { StatusBadge } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SkeletonCard } from "@/components/ui/skeleton";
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

  const [modalOpen, setModalOpen] = useState(false);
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
      const message = err instanceof ApiError ? err.message : "Failed to load plans.";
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
  const uploadOutOfBounds =
    !Number.isInteger(form.max_upload_mb) || form.max_upload_mb < 1 || form.max_upload_mb > 95;

  function openCreateModal() {
    setEditingPlan(null);
    setForm(DEFAULT_PLAN_FORM);
    setFormError(null);
    setModalOpen(true);
  }

  function openEditModal(plan: Plan) {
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
    setModalOpen(true);
  }

  function validateForm(input: PlanInput): string | null {
    const trimmedName = input.name.trim();
    if (!trimmedName || trimmedName.length > 64) {
      return "Plan name must be between 1 and 64 characters.";
    }
    if (!Number.isInteger(input.price_idr) || input.price_idr < 0) {
      return "Price (IDR) must be 0 or greater.";
    }
    if (!Number.isInteger(input.max_domains) || input.max_domains < 1) {
      return "Max domains must be at least 1.";
    }
    if (!Number.isInteger(input.max_databases) || input.max_databases < 1) {
      return "Max databases must be at least 1.";
    }
    if (!Number.isInteger(input.disk_quota_mb) || input.disk_quota_mb < 10) {
      return "Disk quota must be at least 10 MB.";
    }
    if (
      !Number.isInteger(input.max_upload_mb) ||
      input.max_upload_mb < 1 ||
      input.max_upload_mb > 95
    ) {
      return "Max upload size must be between 1 and 95 MB (Cloudflare Free 100 MB request ceiling).";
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
        toast.success(`Updated plan "${updated.name}"`);
      } else {
        const created = await api.adminCreatePlan(payload);
        toast.success(`Created plan "${created.name}"`);
      }
      setModalOpen(false);
      await loadPlans(true);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Failed to save plan.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">Hosting Plans</h2>
            {!loading ? (
              <span className="rounded-md border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-secondary tabular-nums">
                {activeCount} active / {plans.length} total
              </span>
            ) : null}
          </div>
          <p className="text-sm text-text-secondary">
            Configure resource quotas, monthly IDR pricing, and public signup availability.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadPlans(true)}
            disabled={loading || refreshing}
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", (loading || refreshing) && "animate-spin")}
              strokeWidth={1.75}
            />
            <span>Refresh</span>
          </Button>
          <Button type="button" size="sm" onClick={openCreateModal}>
            <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Create Plan</span>
          </Button>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      ) : null}

      {loading && plans.length === 0 ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          <SkeletonCard className="h-52" />
          <SkeletonCard className="h-52" />
          <SkeletonCard className="h-52" />
        </div>
      ) : plans.length === 0 ? (
        <EmptyState
          icon="generic"
          title="No hosting plans configured"
          description="Create at least one active plan so new users can select a quota tier during registration."
          action={
            <Button type="button" size="sm" onClick={openCreateModal}>
              <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Create Plan</span>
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
            <article key={p.id} className="surface-card flex flex-col justify-between rounded-lg p-5">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-base font-semibold text-text-primary">{p.name}</h3>
                    <div className="mt-1.5">
                      <StatusBadge
                        tone={p.is_active ? "active" : "neutral"}
                        label={p.is_active ? "Active" : "Inactive"}
                        pulse={p.is_active}
                      />
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => openEditModal(p)}
                  >
                    <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Edit</span>
                  </Button>
                </div>

                <p className="mt-4 font-mono text-2xl font-semibold tracking-tight text-text-primary tabular-nums">
                  {formatIDR(p.price_idr)}
                </p>
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-3 rounded-md border border-border-hairline bg-surface-inset p-3.5 text-xs">
                <div>
                  <dt className="text-text-muted">Disk Quota</dt>
                  <dd className="mt-0.5 font-mono font-medium text-text-primary tabular-nums">
                    {p.disk_quota_mb} MB
                  </dd>
                </div>
                <div>
                  <dt className="text-text-muted">Max Upload</dt>
                  <dd className="mt-0.5 font-mono font-medium text-text-primary tabular-nums">
                    {p.max_upload_mb} MB
                  </dd>
                </div>
                <div>
                  <dt className="text-text-muted">Max Domains</dt>
                  <dd className="mt-0.5 font-mono font-medium text-text-primary tabular-nums">
                    {p.max_domains}
                  </dd>
                </div>
                <div>
                  <dt className="text-text-muted">Max Databases</dt>
                  <dd className="mt-0.5 font-mono font-medium text-text-primary tabular-nums">
                    {p.max_databases}
                  </dd>
                </div>
              </dl>
            </article>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingPlan ? `Edit Plan: ${editingPlan.name}` : "Create Plan"}
        description="Configure per-user quotas. Upload size must stay within the 1-95 MB Cloudflare-safe ceiling."
        dismissible={!saving}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor={nameId}>Plan Name</Label>
              <Input
                id={nameId}
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                maxLength={64}
                required
                disabled={saving}
                className="mt-1.5"
                autoFocus
              />
            </div>

            <div>
              <Label htmlFor={priceId}>Price (IDR / month)</Label>
              <Input
                id={priceId}
                type="number"
                min={0}
                step={1}
                value={form.price_idr}
                onChange={(e) => setForm((prev) => ({ ...prev, price_idr: Number(e.target.value) }))}
                required
                disabled={saving}
                className="mt-1.5 font-mono tabular-nums"
              />
            </div>

            <div>
              <Label htmlFor={diskId}>Disk Quota (MB)</Label>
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
              <Label htmlFor={domainsId}>Max Domains</Label>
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
              <Label htmlFor={dbsId}>Max Databases</Label>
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
              <Label htmlFor={uploadId}>Max Upload Size (1-95 MB)</Label>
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
                required
                disabled={saving}
                className="mt-1.5 font-mono tabular-nums"
              />
              <p
                className={cn(
                  "mt-1 text-xs",
                  uploadOutOfBounds ? "text-destructive" : "text-text-muted",
                )}
              >
                {uploadOutOfBounds
                  ? "Enter a whole number between 1 and 95 MB."
                  : "Cloudflare-safe ceiling: capped at 1-95 MB to stay under Cloudflare Free's 100 MB request body limit."}
              </p>
            </div>
          </div>

          <label
            htmlFor={activeId}
            className="flex items-center justify-between gap-3 rounded-md border border-border-hairline bg-surface-inset px-3.5 py-2.5 cursor-pointer"
          >
            <div>
              <p className="text-sm font-medium text-text-primary">Active for registration</p>
              <p className="text-xs text-text-muted">Inactive plans are hidden from public signup.</p>
            </div>
            <input
              id={activeId}
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => setForm((prev) => ({ ...prev, is_active: e.target.checked }))}
              disabled={saving}
              className="h-4 w-4 accent-brand-accent cursor-pointer"
            />
          </label>

          {formError ? (
            <p role="alert" className="text-xs text-destructive">
              {formError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setModalOpen(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {editingPlan ? "Save Changes" : "Create Plan"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
