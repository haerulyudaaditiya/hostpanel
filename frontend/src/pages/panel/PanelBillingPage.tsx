import { AlertCircle, ExternalLink, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { QrisCard } from "@/components/QrisCard";
import { CopyButton } from "@/components/shared/copy-button";
import { EmptyState } from "@/components/shared/empty-state";
import { Modal } from "@/components/shared/modal";
import { StatusIndicator } from "@/components/shared/status-indicator";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton, SkeletonTableRows } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ApiError,
  api,
  formatIDR,
  formatIDRAmount,
  type BillingCycleMonths,
  type Invoice,
  type PanelBillingResponse,
  type UpgradePreviewResponse,
} from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  BILLING_CYCLES,
  INVOICE_STATUS_META,
  INVOICE_TYPE_LABELS,
  buildWhatsAppConfirmUrl,
  formatDateID,
  getRemainingDays,
} from "@/lib/billing";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

export function PanelBillingPage() {
  const { user, impersonatedBy, refresh } = useAuth();
  const [data, setData] = useState<PanelBillingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [months, setMonths] = useState<BillingCycleMonths>(1);
  const [creating, setCreating] = useState(false);
  const [selectedUpgradePlanId, setSelectedUpgradePlanId] = useState<number | null>(null);
  const [upgradeMonths, setUpgradeMonths] = useState<BillingCycleMonths>(1);
  const [upgradePreview, setUpgradePreview] = useState<UpgradePreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [creatingUpgrade, setCreatingUpgrade] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<Invoice | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const loadBilling = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await api.panelBilling();
      setData(res);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Gagal memuat data tagihan.";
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
    void loadBilling(false);
  }, [loadBilling]);

  const subscription = data?.subscription;
  const invoices = data?.invoices ?? [];
  const upgradePlans = data?.upgrade_plans ?? [];
  const activeUnpaid = invoices.find((inv) => inv.status === "unpaid") ?? null;
  const qris = data?.qris?.enabled && data.qris.payload ? data.qris : null;
  const hasPaymentAccounts = (data?.payment_accounts.length ?? 0) > 0;
  const remainingDays = getRemainingDays(subscription?.expires_at ?? user?.expires_at);
  const isActiveAccount = (subscription?.status ?? user?.status) === "active";
  const isBillingSuspended =
    (subscription?.status ?? user?.status) === "suspended" &&
    (subscription?.suspend_reason ?? user?.suspend_reason) === "billing";

  useEffect(() => {
    if (upgradePlans.length === 0) {
      setSelectedUpgradePlanId(null);
      return;
    }
    setSelectedUpgradePlanId((prev) =>
      prev && upgradePlans.some((p) => p.id === prev) ? prev : upgradePlans[0].id,
    );
  }, [upgradePlans]);

  useEffect(() => {
    if (!isActiveAccount || activeUnpaid || !selectedUpgradePlanId) {
      setUpgradePreview(null);
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);
    api
      .getPanelUpgradePreview(selectedUpgradePlanId, upgradeMonths)
      .then((res) => {
        if (!cancelled) {
          setUpgradePreview(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setUpgradePreview(null);
          setPreviewError(err instanceof ApiError ? err.message : "Gagal menghitung simulasi upgrade.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPreviewLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isActiveAccount, activeUnpaid, selectedUpgradePlanId, upgradeMonths]);

  const whatsappUrl = activeUnpaid
    ? buildWhatsAppConfirmUrl(data?.support_whatsapp_url, {
        invoiceNumber: activeUnpaid.invoice_number,
        email: subscription?.email ?? user?.email ?? "",
        username: subscription?.username ?? user?.username,
        planName: activeUnpaid.plan_name,
        months: activeUnpaid.months,
        amountIDR: activeUnpaid.amount_idr,
      })
    : null;

  async function handleRefresh() {
    await Promise.all([loadBilling(true), refresh()]);
  }

  async function handleCreateInvoice() {
    setCreating(true);
    try {
      const created = await api.panelCreateInvoice(months);
      toast.success(`Tagihan ${created.invoice_number} berhasil dibuat`);
      await loadBilling(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Gagal membuat tagihan perpanjangan.");
    } finally {
      setCreating(false);
    }
  }

  async function handleCreateUpgradeInvoice() {
    if (!selectedUpgradePlanId) return;
    setCreatingUpgrade(true);
    try {
      const created = await api.createPanelUpgradeInvoice({
        plan_id: selectedUpgradePlanId,
        months: upgradeMonths,
      });
      toast.success(`Tagihan upgrade ${created.invoice_number} berhasil dibuat`);
      await loadBilling(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Gagal membuat tagihan upgrade.");
    } finally {
      setCreatingUpgrade(false);
    }
  }

  async function handleConfirmCancel() {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      await api.panelCancelInvoice(cancelTarget.id);
      toast.success(`Tagihan ${cancelTarget.invoice_number} dibatalkan`);
      setCancelTarget(null);
      await loadBilling(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Gagal membatalkan tagihan.");
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            Tagihan & Langganan
          </h2>
          <p className="mt-1 text-[14px] text-text-secondary">
            Pantau masa aktif paket, buat tagihan perpanjangan, dan konfirmasi pembayaran melalui WhatsApp.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          onClick={() => void handleRefresh()}
          disabled={loading || refreshing}
        >
          <RefreshCw
            className={cn("h-4 w-4", (loading || refreshing) && "animate-spin motion-reduce:animate-none")}
            strokeWidth={1.5}
          />
          <span>{refreshing ? "Memuat..." : "Muat ulang"}</span>
        </Button>
      </div>

      {isBillingSuspended ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-[14px] border border-status-suspended/35 bg-status-suspended/10 px-4 py-3.5 text-sm text-text-primary"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-status-suspended" strokeWidth={1.5} />
          <div className="space-y-1">
            <p className="font-semibold">Layanan ditangguhkan sementara karena masa aktif berakhir</p>
            <p className="text-xs leading-relaxed text-text-secondary">
              Akses domain, database, File Manager, dan Web Terminal dinonaktifkan sementara hingga
              pembayaran perpanjangan dikonfirmasi oleh administrator.
            </p>
          </div>
        </div>
      ) : null}

      <section
        aria-label="Ringkasan langganan"
        className="surface-card grid grid-cols-2 overflow-hidden rounded-[14px] lg:grid-cols-4 lg:divide-x lg:divide-border-hairline"
      >
        <div className="border-b border-r border-border-hairline px-5 py-4 lg:border-b-0 lg:border-r-0">
          <p className="text-[12.5px] font-medium text-text-muted">Paket Saat Ini</p>
          <p className="mt-1.5 truncate text-[18px] font-semibold tracking-tight text-text-primary">
            {loading && !data ? "-" : (subscription?.plan?.name ?? "-")}
          </p>
          {subscription?.plan ? (
            <p className="mt-1 font-mono text-xs text-text-muted tabular-nums">
              {formatIDR(subscription.plan.price_idr)}
            </p>
          ) : null}
        </div>
        <div className="border-b border-border-hairline px-5 py-4 lg:border-b-0">
          <p className="text-[12.5px] font-medium text-text-muted">Status Layanan</p>
          <div className="mt-2">
            {loading && !data ? (
              <span className="font-mono text-[18px] font-semibold text-text-primary">-</span>
            ) : isBillingSuspended ? (
              <StatusIndicator tone="danger" label="Ditangguhkan (Tagihan)" />
            ) : (subscription?.status ?? user?.status) === "active" ? (
              <StatusIndicator tone="active" label="Aktif" />
            ) : (
              <StatusIndicator tone="pending" label="Menunggu Aktivasi" />
            )}
          </div>
        </div>
        <div className="border-r border-border-hairline px-5 py-4 lg:border-r-0">
          <p className="text-[12.5px] font-medium text-text-muted">Masa Aktif Hingga</p>
          <p className="mt-1.5 font-mono text-[18px] font-semibold tracking-tight text-text-primary tabular-nums">
            {loading && !data ? "-" : formatDateID(subscription?.expires_at ?? user?.expires_at)}
          </p>
          {remainingDays !== null ? (
            <p className="mt-1 font-mono text-xs text-text-muted tabular-nums">
              {remainingDays > 0 ? `${remainingDays} hari tersisa` : "Masa aktif berakhir"}
            </p>
          ) : null}
        </div>
        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">Tagihan Belum Dibayar</p>
          <p
            className={cn(
              "mt-1.5 font-mono text-[22px] font-semibold tracking-tight tabular-nums",
              activeUnpaid ? "text-status-pending" : "text-text-primary",
            )}
          >
            {loading && !data ? "-" : activeUnpaid ? formatIDRAmount(activeUnpaid.amount_idr) : "Rp0"}
          </p>
        </div>
      </section>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadBilling(true)}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      {loading && !data ? (
        <div className="surface-card space-y-4 rounded-[14px] p-5" aria-busy="true">
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-24 w-full rounded-md" />
        </div>
      ) : activeUnpaid ? (
        <section className="surface-card space-y-4 rounded-[14px] p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-hairline pb-4">
            <div>
              <h3 className="text-base font-semibold text-text-primary">Tagihan Aktif Menunggu Pembayaran</h3>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                <span className="font-mono font-semibold text-text-primary">
                  {activeUnpaid.invoice_number}
                </span>
                <CopyButton
                  value={activeUnpaid.invoice_number}
                  variant="ghost"
                  size="icon"
                  showLabel={false}
                  label="Salin nomor tagihan"
                  copiedMessage="Nomor tagihan disalin"
                  className="h-6 w-6"
                />
                <span>·</span>
                <span>{INVOICE_TYPE_LABELS[activeUnpaid.type]}</span>
                <span>·</span>
                <span>
                  {activeUnpaid.plan_name} ({activeUnpaid.months} bulan
                  {activeUnpaid.bonus_days > 0 ? ` + ${activeUnpaid.bonus_days} hari bonus` : ""})
                </span>
              </div>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-xs text-text-muted">Total Transfer</p>
              <div className="mt-0.5 flex items-center gap-1.5 sm:justify-end">
                <span className="font-mono text-xl font-semibold text-brand-accent tabular-nums">
                  {formatIDRAmount(activeUnpaid.amount_idr)}
                </span>
                <CopyButton
                  value={String(activeUnpaid.amount_idr)}
                  variant="ghost"
                  size="icon"
                  showLabel={false}
                  label="Salin nominal transfer"
                  copiedMessage="Nominal disalin"
                  className="h-7 w-7"
                />
              </div>
            </div>
          </div>

          <div
            className={cn(
              "grid gap-4",
              qris && hasPaymentAccounts ? "lg:grid-cols-[280px_minmax(0,1fr)] lg:items-start" : "",
            )}
          >
            {qris ? (
              <QrisCard
                payload={qris.payload}
                merchantName={qris.merchant_name}
                dynamicAmount={qris.dynamic_amount}
                amountIDR={activeUnpaid.amount_idr}
                invoiceNumber={activeUnpaid.invoice_number}
                note={qris.note}
                className={!hasPaymentAccounts ? "max-w-sm" : undefined}
              />
            ) : null}

            {hasPaymentAccounts || !qris ? (
              <div className="space-y-2.5">
                <p className="text-xs font-medium text-text-secondary">Rekening Tujuan Transfer</p>
                {data && data.payment_accounts.length > 0 ? (
                  <div className={cn("grid gap-3", qris ? "sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2" : "md:grid-cols-2")}>
                    {data.payment_accounts.map((acc) => (
                      <div
                        key={acc.id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-border-hairline bg-surface-inset px-4 py-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-text-primary">{acc.bank_name}</p>
                          <p className="mt-1 font-mono text-sm text-text-primary select-all">
                            {acc.account_number}
                          </p>
                          <p className="mt-0.5 text-text-muted">
                            a.n. {acc.account_holder}
                            {acc.note ? ` · ${acc.note}` : ""}
                          </p>
                        </div>
                        <CopyButton
                          value={acc.account_number}
                          size="sm"
                          label="Salin"
                          copiedMessage={`Nomor ${acc.bank_name} disalin`}
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-lg border border-border-hairline bg-surface-inset px-4 py-3 text-xs text-text-muted">
                    Rekening pembayaran belum diatur oleh administrator. Silakan hubungi pengelola untuk detail transfer.
                  </p>
                )}
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-hairline pt-4">
            <div className="flex flex-wrap items-center gap-2">
              {whatsappUrl ? (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(buttonVariants({ variant: "primary" }), "h-11 sm:h-9 rounded-md text-xs")}
                >
                  <span>Konfirmasi via WhatsApp</span>
                  <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.5} />
                </a>
              ) : (
                <span className="text-xs text-text-muted">
                  Kirim bukti transfer ke administrator untuk aktivasi.
                </span>
              )}
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={Boolean(impersonatedBy)}
              onClick={() => setCancelTarget(activeUnpaid)}
            >
              Batalkan Tagihan
            </Button>
          </div>
          {impersonatedBy ? (
            <p className="text-xs text-text-muted">
              Aksi pembuatan atau pembatalan tagihan dinonaktifkan saat Mode Bantuan Admin aktif.
            </p>
          ) : null}
        </section>
      ) : subscription?.plan ? (
        <section className="surface-card space-y-4 rounded-[14px] p-5">
          <div>
            <h3 className="text-base font-semibold text-text-primary">Perpanjang Masa Aktif</h3>
            <p className="mt-1 text-xs text-text-secondary">
              Pilih durasi perpanjangan untuk paket {subscription.plan.name}. Sisa masa aktif Anda tidak akan hilang.
            </p>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-3">
            {BILLING_CYCLES.map((cycle) => {
              const selected = months === cycle;
              const total = (subscription.plan?.price_idr ?? 0) * cycle;
              return (
                <button
                  key={cycle}
                  type="button"
                  onClick={() => setMonths(cycle)}
                  className={cn(
                    "rounded-lg border px-4 py-3 text-left transition-colors cursor-pointer",
                    selected
                      ? "border-brand-accent bg-brand-accent/8 dark:bg-brand-accent/10"
                      : "border-border-hairline bg-surface [@media(hover:hover)]:hover:border-border-strong",
                  )}
                >
                  <p className="text-sm font-semibold text-text-primary">{cycle} Bulan</p>
                  <p className="mt-0.5 font-mono text-xs text-text-muted tabular-nums">
                    {cycle * 30} hari · {formatIDRAmount(total)}
                  </p>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-hairline pt-4">
            <div className="text-xs">
              <span className="text-text-muted">Total tagihan: </span>
              <span className="font-mono text-sm font-semibold text-text-primary tabular-nums">
                {formatIDRAmount(subscription.plan.price_idr * months)}
              </span>
            </div>
            <Button
              type="button"
              loading={creating}
              disabled={Boolean(impersonatedBy)}
              onClick={() => void handleCreateInvoice()}
            >
              Buat Tagihan Perpanjangan
            </Button>
          </div>
          {impersonatedBy ? (
            <p className="text-xs text-text-muted">
              Aksi pembuatan tagihan dinonaktifkan saat Mode Bantuan Admin aktif.
            </p>
          ) : null}
        </section>
      ) : null}

      {isActiveAccount && !activeUnpaid && upgradePlans.length > 0 ? (
        <section className="surface-card space-y-4 rounded-[14px] p-5">
          <div>
            <h3 className="text-base font-semibold text-text-primary">Upgrade Paket</h3>
            <p className="mt-1 text-xs text-text-secondary">
              Pilih paket lebih tinggi dan durasi siklus baru. Sisa masa aktif Anda dikonversi menjadi hari bonus secara proporsional.
            </p>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {upgradePlans.map((plan) => {
              const selected = selectedUpgradePlanId === plan.id;
              return (
                <button
                  key={plan.id}
                  type="button"
                  onClick={() => setSelectedUpgradePlanId(plan.id)}
                  className={cn(
                    "rounded-lg border px-4 py-3 text-left transition-colors cursor-pointer",
                    selected
                      ? "border-brand-accent bg-brand-accent/8 dark:bg-brand-accent/10"
                      : "border-border-hairline bg-surface [@media(hover:hover)]:hover:border-border-strong",
                  )}
                >
                  <p className="text-sm font-semibold text-text-primary">{plan.name}</p>
                  <p className="mt-0.5 font-mono text-xs text-brand-accent tabular-nums">
                    {formatIDR(plan.price_idr)}
                  </p>
                  <p className="mt-1 text-[11px] text-text-muted tabular-nums">
                    {plan.max_domains} domain · {plan.max_databases} DB · {plan.disk_quota_mb} MB
                  </p>
                </button>
              );
            })}
          </div>

          <div className="grid gap-2.5 sm:grid-cols-3">
            {BILLING_CYCLES.map((cycle) => {
              const selected = upgradeMonths === cycle;
              return (
                <button
                  key={cycle}
                  type="button"
                  onClick={() => setUpgradeMonths(cycle)}
                  className={cn(
                    "rounded-lg border px-4 py-2.5 text-left transition-colors cursor-pointer",
                    selected
                      ? "border-brand-accent bg-brand-accent/8 dark:bg-brand-accent/10"
                      : "border-border-hairline bg-surface [@media(hover:hover)]:hover:border-border-strong",
                  )}
                >
                  <p className="text-xs font-semibold text-text-primary">{cycle} Bulan</p>
                  <p className="mt-0.5 font-mono text-[11px] text-text-muted tabular-nums">
                    {cycle * 30} hari dasar
                  </p>
                </button>
              );
            })}
          </div>

          {previewError ? (
            <p role="alert" className="text-xs text-destructive">
              {previewError}
            </p>
          ) : previewLoading ? (
            <Skeleton className="h-14 w-full rounded-md" />
          ) : upgradePreview ? (
            <div className="grid gap-3 rounded-lg border border-border-hairline bg-surface-inset px-4 py-3 text-xs sm:grid-cols-3">
              <div>
                <p className="text-text-muted">Total Tagihan Upgrade</p>
                <p className="mt-0.5 font-mono text-sm font-semibold text-text-primary tabular-nums">
                  {formatIDRAmount(upgradePreview.amount_idr)}
                </p>
              </div>
              <div>
                <p className="text-text-muted">Konversi Sisa Hari</p>
                <p className="mt-0.5 font-mono text-sm font-semibold text-brand-accent tabular-nums">
                  +{upgradePreview.bonus_days} hari bonus
                </p>
                <p className="text-[11px] text-text-muted tabular-nums">
                  Dari {upgradePreview.remaining_days} hari tersisa
                </p>
              </div>
              <div>
                <p className="text-text-muted">Estimasi Aktif Hingga</p>
                <p className="mt-0.5 font-mono text-sm font-semibold text-text-primary tabular-nums">
                  {formatDateID(upgradePreview.estimated_expires_at)}
                </p>
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-hairline pt-4">
            <span className="text-xs text-text-muted">
              Paket baru aktif setelah pembayaran dikonfirmasi oleh administrator.
            </span>
            <Button
              type="button"
              loading={creatingUpgrade}
              disabled={Boolean(impersonatedBy) || previewLoading || !upgradePreview}
              onClick={() => void handleCreateUpgradeInvoice()}
            >
              Buat Tagihan Upgrade
            </Button>
          </div>
        </section>
      ) : null}

      <section className="space-y-3">
        <h3 className="text-base font-semibold text-text-primary">Riwayat Tagihan</h3>

        {loading && !data ? (
          <div className="surface-card overflow-hidden rounded-[14px]" aria-busy="true">
            <SkeletonTableRows rows={4} cols={5} />
          </div>
        ) : invoices.length === 0 ? (
          <EmptyState
            icon="logs"
            title="Belum ada riwayat tagihan"
            description="Tagihan registrasi atau perpanjangan Anda akan tampil di sini."
          />
        ) : (
          <div className="surface-card overflow-hidden rounded-[14px]">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>No. Tagihan</TableHead>
                  <TableHead>Jenis & Paket</TableHead>
                  <TableHead>Nominal</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Dibuat</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoices.map((inv) => {
                  const statusMeta = INVOICE_STATUS_META[inv.status];
                  return (
                    <TableRow key={inv.id}>
                      <TableCell className="font-mono text-xs font-medium text-text-primary whitespace-nowrap">
                        {inv.invoice_number}
                      </TableCell>
                      <TableCell>
                        <p className="text-xs font-medium text-text-primary">
                          {INVOICE_TYPE_LABELS[inv.type]} · {inv.plan_name}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-text-muted tabular-nums">
                          {inv.months} bulan ({inv.months * 30} hari
                          {inv.bonus_days > 0 ? ` + ${inv.bonus_days} hari bonus` : ""})
                        </p>
                        {inv.admin_note ? (
                          <p className="mt-0.5 text-[11px] text-text-secondary">
                            Catatan: {inv.admin_note}
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="font-mono text-xs font-semibold text-text-primary tabular-nums whitespace-nowrap">
                        {formatIDRAmount(inv.amount_idr)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <StatusIndicator tone={statusMeta.tone} label={statusMeta.label} />
                      </TableCell>
                      <TableCell className="font-mono text-xs text-text-muted tabular-nums whitespace-nowrap">
                        {formatTimestamp(inv.created_at)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <Modal
        open={cancelTarget !== null}
        onClose={() => setCancelTarget(null)}
        title="Batalkan Tagihan?"
        description={
          cancelTarget
            ? `Tagihan ${cancelTarget.invoice_number} akan dibatalkan. Anda dapat membuat tagihan baru kapan saja.`
            : ""
        }
        dismissible={!cancelling}
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setCancelTarget(null)}
            disabled={cancelling}
          >
            Kembali
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={cancelling}
            onClick={() => void handleConfirmCancel()}
          >
            Batalkan Tagihan
          </Button>
        </div>
      </Modal>
    </div>
  );
}
