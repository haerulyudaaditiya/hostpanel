import { AlertCircle, ExternalLink, LogOut, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { AuthShell } from "@/components/auth/auth-shell";
import { QrisCard } from "@/components/QrisCard";
import { CopyButton } from "@/components/shared/copy-button";
import { Modal } from "@/components/shared/modal";
import { UserStatusBadge } from "@/components/shared/status-indicator";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ApiError,
  api,
  formatIDR,
  formatIDRAmount,
  type BillingCycleMonths,
  type PanelBillingResponse,
} from "@/lib/api";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { BILLING_CYCLES, buildWhatsAppConfirmUrl } from "@/lib/billing";
import { cn } from "@/lib/utils";

export function PendingPage() {
  const navigate = useNavigate();
  const { user, refresh, logout } = useAuth();
  const [checking, setChecking] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [billing, setBilling] = useState<PanelBillingResponse | null>(null);
  const [billingLoading, setBillingLoading] = useState(true);
  const [billingError, setBillingError] = useState<string | null>(null);
  const [selectedMonths, setSelectedMonths] = useState<BillingCycleMonths>(1);
  const [creatingInvoice, setCreatingInvoice] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancellingInvoice, setCancellingInvoice] = useState(false);

  const loadBilling = useCallback(async () => {
    setBillingLoading(true);
    setBillingError(null);
    try {
      const data = await api.panelBilling();
      setBilling(data);
    } catch (err) {
      setBillingError(err instanceof ApiError ? err.message : "Gagal memuat rincian tagihan.");
    } finally {
      setBillingLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  if (!user) {
    return null;
  }

  const activeUnpaid = billing?.invoices.find((inv) => inv.status === "unpaid") ?? null;
  const qris = billing?.qris?.enabled && billing.qris.payload ? billing.qris : null;
  const hasPaymentAccounts = (billing?.payment_accounts.length ?? 0) > 0;
  const whatsappUrl = activeUnpaid
    ? buildWhatsAppConfirmUrl(billing?.support_whatsapp_url, {
        invoiceNumber: activeUnpaid.invoice_number,
        email: user.email,
        username: user.username,
        planName: activeUnpaid.plan_name,
        months: activeUnpaid.months,
        amountIDR: activeUnpaid.amount_idr,
      })
    : null;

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
        toast.success("Status akun diperbarui");
        navigate(getDefaultRouteForUser(updated), { replace: true });
        return;
      }
      await loadBilling();
      const message = "Akun Anda masih menunggu konfirmasi pembayaran dan persetujuan administrator.";
      setStatusNote(message);
      toast.info(message);
    } finally {
      setChecking(false);
    }
  }

  async function handleCreateInvoice() {
    setCreatingInvoice(true);
    try {
      await api.panelCreateInvoice(selectedMonths);
      toast.success("Tagihan registrasi berhasil dibuat");
      await loadBilling();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Gagal membuat tagihan.");
    } finally {
      setCreatingInvoice(false);
    }
  }

  async function handleConfirmCancelInvoice() {
    if (!activeUnpaid) return;
    setCancellingInvoice(true);
    try {
      await api.panelCancelInvoice(activeUnpaid.id);
      setCancelModalOpen(false);
      toast.success("Tagihan dibatalkan. Silakan pilih durasi baru.");
      await loadBilling();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Gagal membatalkan tagihan.");
    } finally {
      setCancellingInvoice(false);
    }
  }

  async function handleLogout() {
    await logout();
    navigate("/login", { replace: true });
  }

  return (
    <AuthShell
      title="Menunggu pembayaran & aktivasi"
      description="Selesaikan pembayaran sesuai tagihan di bawah, lalu konfirmasi melalui WhatsApp agar administrator dapat mengaktifkan akun Anda."
      contentMaxWidth="max-w-[520px]"
      artworkTitle={["Tagihan registrasi siap.", "Konfirmasi untuk aktivasi."]}
    >
      <div className="space-y-4">
        <div className="surface-card space-y-3 rounded-[14px] p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-text-secondary">Status Akun</span>
            <UserStatusBadge status={user.status} />
          </div>

          <dl className="space-y-2.5 border-t border-border-hairline pt-3 text-xs">
            <div className="flex items-center justify-between gap-4">
              <dt className="text-text-muted">Nama</dt>
              <dd className="font-medium text-text-primary">{user.name}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-text-muted">ID Sistem</dt>
              <dd className="font-mono text-text-primary">{user.username ?? "-"}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-text-muted">Email</dt>
              <dd className="truncate text-text-secondary">{user.email}</dd>
            </div>
            {user.plan ? (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-text-muted">Paket Dipilih</dt>
                <dd className="font-mono text-text-primary tabular-nums">
                  {user.plan.name} ({formatIDR(user.plan.price_idr)})
                </dd>
              </div>
            ) : null}
          </dl>
        </div>

        {!user.email_verified ? (
          <div
            role="status"
            className="space-y-3 rounded-[10px] border border-status-pending/35 bg-status-pending/10 p-4 text-xs leading-relaxed text-text-primary"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-status-pending"
                strokeWidth={1.5}
              />
              <p>
                Email Anda belum terverifikasi. Administrator baru dapat menyetujui akun setelah
                alamat email dikonfirmasi.
              </p>
            </div>
            <Link
              to="/verify-email"
              className={cn(
                buttonVariants({ variant: "secondary", size: "sm" }),
                "h-11 sm:h-9 w-full rounded-[10px] sm:w-auto",
              )}
            >
              Verifikasi / Kirim Ulang Email
            </Link>
          </div>
        ) : null}

        {billingLoading ? (
          <div className="surface-card space-y-3 rounded-[14px] p-5" aria-busy="true">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-16 w-full rounded-md" />
            <Skeleton className="h-10 w-full rounded-md" />
          </div>
        ) : billingError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-destructive/35 bg-destructive/10 px-4 py-3 text-xs text-text-primary"
          >
            <span>{billingError}</span>
            <Button type="button" variant="secondary" size="sm" onClick={() => void loadBilling()}>
              Coba lagi
            </Button>
          </div>
        ) : activeUnpaid ? (
          <div className="surface-card space-y-4 rounded-[14px] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-text-muted">Tagihan Registrasi</p>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <span className="font-mono text-sm font-semibold text-text-primary">
                    {activeUnpaid.invoice_number}
                  </span>
                  <CopyButton
                    value={activeUnpaid.invoice_number}
                    variant="ghost"
                    size="icon"
                    showLabel={false}
                    label="Salin nomor tagihan"
                    copiedMessage="Nomor tagihan disalin"
                    className="h-7 w-7"
                  />
                </div>
              </div>
              <div className="text-right">
                <p className="text-xs text-text-muted">
                  {activeUnpaid.plan_name} · {activeUnpaid.months} bulan
                </p>
                <div className="mt-0.5 flex items-center justify-end gap-1.5">
                  <span className="font-mono text-base font-semibold text-brand-accent tabular-nums">
                    {formatIDRAmount(activeUnpaid.amount_idr)}
                  </span>
                  <CopyButton
                    value={String(activeUnpaid.amount_idr)}
                    variant="ghost"
                    size="icon"
                    showLabel={false}
                    label="Salin nominal tagihan"
                    copiedMessage="Nominal disalin"
                    className="h-7 w-7"
                  />
                </div>
              </div>
            </div>

            {qris ? (
              <div className="border-t border-border-hairline pt-3">
                <QrisCard
                  payload={qris.payload}
                  merchantName={qris.merchant_name}
                  dynamicAmount={qris.dynamic_amount}
                  amountIDR={activeUnpaid.amount_idr}
                  invoiceNumber={activeUnpaid.invoice_number}
                  note={qris.note}
                  compact
                />
              </div>
            ) : null}

            {(hasPaymentAccounts || !qris) ? (
              <div className="space-y-2 border-t border-border-hairline pt-3">
                <p className="text-xs font-medium text-text-secondary">Rekening Tujuan Transfer</p>
                {billing && billing.payment_accounts.length > 0 ? (
                  <div className="space-y-2">
                    {billing.payment_accounts.map((acc) => (
                      <div
                        key={acc.id}
                        className="flex items-center justify-between gap-3 rounded-md border border-border-hairline bg-surface-inset px-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-text-primary">{acc.bank_name}</p>
                          <p className="mt-0.5 font-mono text-text-primary select-all">
                            {acc.account_number}
                          </p>
                          <p className="text-[11px] text-text-muted">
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
                  <p className="rounded-md border border-border-hairline bg-surface-inset px-3 py-2.5 text-xs text-text-muted">
                    Daftar rekening belum dikonfigurasi. Hubungi administrator untuk detail transfer.
                  </p>
                )}
              </div>
            ) : null}

            <div className="flex flex-col gap-2 border-t border-border-hairline pt-3 sm:flex-row">
              {whatsappUrl ? (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(
                    buttonVariants({ variant: "primary" }),
                    "h-11 sm:h-9 flex-1 rounded-md text-xs",
                  )}
                >
                  <span>Konfirmasi via WhatsApp</span>
                  <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.5} />
                </a>
              ) : (
                <p className="flex-1 text-xs text-text-muted">
                  Kirim bukti transfer ke administrator untuk verifikasi pembayaran.
                </p>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-11 sm:h-9 rounded-md"
                onClick={() => setCancelModalOpen(true)}
              >
                Ubah Durasi
              </Button>
            </div>
          </div>
        ) : (
          <div className="surface-card space-y-3 rounded-[14px] p-5">
            <p className="text-xs font-medium text-text-secondary">
              Pilih Durasi untuk Membuat Tagihan Registrasi
            </p>
            <div className="grid grid-cols-3 gap-2">
              {BILLING_CYCLES.map((cycle) => {
                const selected = selectedMonths === cycle;
                return (
                  <button
                    key={cycle}
                    type="button"
                    onClick={() => setSelectedMonths(cycle)}
                    className={cn(
                      "rounded-md border px-3 py-2 text-center text-xs transition-colors cursor-pointer",
                      selected
                        ? "border-brand-accent bg-brand-accent/10 font-semibold text-text-primary"
                        : "border-border-hairline bg-surface text-text-secondary [@media(hover:hover)]:hover:border-border-strong",
                    )}
                  >
                    {cycle} Bulan
                  </button>
                );
              })}
            </div>
            {user.plan ? (
              <div className="flex items-center justify-between text-xs">
                <span className="text-text-muted">Total ({selectedMonths} bulan)</span>
                <span className="font-mono font-semibold text-text-primary tabular-nums">
                  {formatIDRAmount(user.plan.price_idr * selectedMonths)}
                </span>
              </div>
            ) : null}
            <Button
              type="button"
              className="h-11 sm:h-9 w-full rounded-md"
              loading={creatingInvoice}
              onClick={() => void handleCreateInvoice()}
            >
              Buat Tagihan Registrasi
            </Button>
          </div>
        )}

        {statusNote ? (
          <p role="status" className="text-xs text-text-secondary">
            {statusNote}
          </p>
        ) : null}

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            className="h-11 sm:h-10 flex-1 rounded-[10px]"
            onClick={() => void handleCheckStatus()}
            disabled={checking}
          >
            <RefreshCw
              className={cn("h-4 w-4", checking && "animate-spin motion-reduce:animate-none")}
              strokeWidth={1.5}
            />
            <span>{checking ? "Memeriksa..." : "Periksa Status"}</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="h-11 sm:h-10 rounded-[10px] sm:w-auto"
            onClick={() => void handleLogout()}
          >
            <LogOut className="h-4 w-4" strokeWidth={1.5} />
            <span>Keluar</span>
          </Button>
        </div>
      </div>

      <Modal
        open={cancelModalOpen}
        onClose={() => setCancelModalOpen(false)}
        title="Batalkan Tagihan & Ubah Durasi?"
        description="Tagihan yang belum dibayar saat ini akan dibatalkan agar Anda dapat memilih durasi langganan baru."
        dismissible={!cancellingInvoice}
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setCancelModalOpen(false)}
            disabled={cancellingInvoice}
          >
            Kembali
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={cancellingInvoice}
            onClick={() => void handleConfirmCancelInvoice()}
          >
            Batalkan Tagihan
          </Button>
        </div>
      </Modal>
    </AuthShell>
  );
}
