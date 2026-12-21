import { Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { QrisCard } from "@/components/QrisCard";
import { CopyButton } from "@/components/shared/copy-button";
import { EmptyState } from "@/components/shared/empty-state";
import { Modal } from "@/components/shared/modal";
import { OneTimePasswordModal } from "@/components/shared/one-time-password-modal";
import { StatusIndicator } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedControl, type SegmentedOption } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { SkeletonTableRows } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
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
  formatIDRAmount,
  type AdminInvoice,
  type InvoiceStatus,
  type InvoiceType,
  type PaymentAccount,
  type QRISConfig,
} from "@/lib/api";
import { INVOICE_STATUS_META, INVOICE_TYPE_LABELS, formatDateID } from "@/lib/billing";
import { formatTimestamp } from "@/lib/format";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { cn } from "@/lib/utils";

type BillingTab = "invoices" | "accounts";
type StatusFilter = "all" | InvoiceStatus;
type TypeFilter = "all" | InvoiceType;

const TAB_OPTIONS: SegmentedOption<BillingTab>[] = [
  { value: "invoices", label: "Tagihan" },
  { value: "accounts", label: "Rekening & QRIS" },
];

const EMPTY_QRIS_CONFIG: QRISConfig = {
  enabled: false,
  merchant_name: "",
  static_payload: "",
  dynamic_amount: true,
  note: "",
};

interface OtpModalState {
  title: string;
  description: string;
  username: string;
  passwordLabel: string;
  password: string;
  note?: string;
}

export function AdminBillingPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQuery = searchParams.get("q") ?? "";
  const [tab, setTab] = useState<BillingTab>("invoices");

  const [invoices, setInvoices] = useState<AdminInvoice[]>([]);
  const [loadingInvoices, setLoadingInvoices] = useState(true);
  const [refreshingInvoices, setRefreshingInvoices] = useState(false);
  const [invoicesError, setInvoicesError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("unpaid");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [searchQuery, setSearchQuery] = useState(() => urlQuery);

  useEffect(() => {
    if (urlQuery) {
      setSearchQuery(urlQuery);
      setTab("invoices");
    }
  }, [urlQuery]);

  const [actionTarget, setActionTarget] = useState<{
    invoice: AdminInvoice;
    mode: "approve" | "cancel";
  } | null>(null);
  const [adminNote, setAdminNote] = useState("");
  const [submittingAction, setSubmittingAction] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [otpModal, setOtpModal] = useState<OtpModalState | null>(null);

  const [accounts, setAccounts] = useState<PaymentAccount[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [savingAccounts, setSavingAccounts] = useState(false);

  const [qrisForm, setQrisForm] = useState<QRISConfig>(EMPTY_QRIS_CONFIG);
  const [savedQris, setSavedQris] = useState<QRISConfig>(EMPTY_QRIS_CONFIG);
  const [loadingQris, setLoadingQris] = useState(true);
  const [qrisError, setQrisError] = useState<string | null>(null);
  const [savingQris, setSavingQris] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);
  const searchId = useId();
  const statusId = useId();
  const typeId = useId();
  const noteId = useId();
  const qrisEnabledId = useId();
  const qrisMerchantId = useId();
  const qrisPayloadId = useId();
  const qrisDynamicId = useId();
  const qrisNoteId = useId();

  const loadInvoices = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshingInvoices(true);
    } else {
      setLoadingInvoices(true);
    }
    setInvoicesError(null);
    try {
      const data = await api.adminListBillingInvoices();
      setInvoices(data);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Gagal memuat daftar tagihan.";
      setInvoicesError(message);
      if (silent) {
        toast.error(message);
      }
    } finally {
      setLoadingInvoices(false);
      setRefreshingInvoices(false);
    }
  }, []);

  const loadAccounts = useCallback(async () => {
    setLoadingAccounts(true);
    setAccountsError(null);
    setLoadingQris(true);
    setQrisError(null);

    const [accountsRes, qrisRes] = await Promise.allSettled([
      api.adminGetPaymentAccounts(),
      api.adminGetQRIS(),
    ]);

    if (accountsRes.status === "fulfilled") {
      setAccounts(accountsRes.value);
    } else {
      const err = accountsRes.reason;
      setAccountsError(err instanceof ApiError ? err.message : "Gagal memuat rekening pembayaran.");
    }
    setLoadingAccounts(false);

    if (qrisRes.status === "fulfilled") {
      setQrisForm(qrisRes.value);
      setSavedQris(qrisRes.value);
    } else {
      const err = qrisRes.reason;
      setQrisError(err instanceof ApiError ? err.message : "Gagal memuat konfigurasi QRIS.");
    }
    setLoadingQris(false);
  }, []);

  useEffect(() => {
    void loadInvoices(false);
    void loadAccounts();
  }, [loadInvoices, loadAccounts]);

  const counts = useMemo(() => {
    let unpaid = 0;
    let paid = 0;
    let cancelled = 0;
    for (const inv of invoices) {
      if (inv.status === "unpaid") unpaid += 1;
      else if (inv.status === "paid") paid += 1;
      else if (inv.status === "cancelled") cancelled += 1;
    }
    return { total: invoices.length, unpaid, paid, cancelled };
  }, [invoices]);

  const trimmedSearch = searchQuery.trim().toLowerCase();
  const filteredInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      if (statusFilter !== "all" && inv.status !== statusFilter) {
        return false;
      }
      if (typeFilter !== "all" && inv.type !== typeFilter) {
        return false;
      }
      if (!trimmedSearch) {
        return true;
      }
      return (
        inv.invoice_number.toLowerCase().includes(trimmedSearch) ||
        inv.user_name.toLowerCase().includes(trimmedSearch) ||
        inv.user_email.toLowerCase().includes(trimmedSearch) ||
        (inv.user_username ?? "").toLowerCase().includes(trimmedSearch) ||
        inv.plan_name.toLowerCase().includes(trimmedSearch)
      );
    });
  }, [invoices, statusFilter, typeFilter, trimmedSearch]);

  function openActionModal(invoice: AdminInvoice, mode: "approve" | "cancel") {
    setActionTarget({ invoice, mode });
    setAdminNote("");
    setActionError(null);
  }

  async function handleConfirmAction() {
    if (!actionTarget) return;
    setSubmittingAction(true);
    setActionError(null);
    try {
      if (actionTarget.mode === "approve") {
        const res = await api.adminApproveInvoice(actionTarget.invoice.id, adminNote);
        setActionTarget(null);
        toast.success(`Tagihan ${res.invoice.invoice_number} dikonfirmasi lunas`);
        await loadInvoices(true);
        if (res.sftp_password) {
          setOtpModal({
            title: "Akun Diaktifkan & Disiapkan",
            description: `Pembayaran ${res.invoice.invoice_number} diterima. Akun ${res.user.username ?? res.user.email} aktif hingga ${formatDateID(res.user.expires_at)}.`,
            username: res.user.username ?? res.user.email,
            passwordLabel: "Password Awal SFTP",
            password: res.sftp_password,
            note: "Akses SFTP sudah aktif. Kirim data masuk ini ke pengguna secara pribadi dan aman.",
          });
        }
      } else {
        const cancelled = await api.adminCancelInvoice(actionTarget.invoice.id, adminNote);
        setActionTarget(null);
        toast.success(`Tagihan ${cancelled.invoice_number} dibatalkan`);
        await loadInvoices(true);
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Gagal memproses tagihan.";
      setActionError(msg);
      toast.error(msg);
    } finally {
      setSubmittingAction(false);
    }
  }

  function handleAddAccountRow() {
    if (accounts.length >= 10) {
      toast.error("Maksimal 10 rekening pembayaran.");
      return;
    }
    setAccounts((prev) => [
      ...prev,
      {
        id: `acc-${Date.now()}`,
        bank_name: "",
        account_number: "",
        account_holder: "",
        note: "",
      },
    ]);
  }

  function handleAccountChange(index: number, field: keyof PaymentAccount, value: string) {
    setAccounts((prev) =>
      prev.map((acc, idx) => (idx === index ? { ...acc, [field]: value } : acc)),
    );
  }

  function handleRemoveAccount(index: number) {
    setAccounts((prev) => prev.filter((_, idx) => idx !== index));
  }

  async function handleSaveAccounts() {
    setSavingAccounts(true);
    setAccountsError(null);
    try {
      const saved = await api.adminUpdatePaymentAccounts(accounts);
      setAccounts(saved);
      toast.success("Daftar rekening pembayaran diperbarui");
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Gagal menyimpan rekening pembayaran.";
      setAccountsError(msg);
      toast.error(msg);
    } finally {
      setSavingAccounts(false);
    }
  }

  async function handleSaveQris() {
    setSavingQris(true);
    setQrisError(null);
    try {
      const saved = await api.adminUpdateQRIS(qrisForm);
      setQrisForm(saved);
      setSavedQris(saved);
      toast.success("Konfigurasi QRIS diperbarui");
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Gagal menyimpan konfigurasi QRIS.";
      setQrisError(msg);
      toast.error(msg);
    } finally {
      setSavingQris(false);
    }
  }

  const hasUnsavedQrisChanges =
    qrisForm.enabled !== savedQris.enabled ||
    qrisForm.merchant_name !== savedQris.merchant_name ||
    qrisForm.static_payload !== savedQris.static_payload ||
    qrisForm.dynamic_amount !== savedQris.dynamic_amount ||
    qrisForm.note !== savedQris.note;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            Tagihan & Pembayaran
          </h2>
          <p className="mt-1 text-[14px] text-text-secondary">
            Konfirmasi pembayaran manual klien, rekening tujuan transfer, dan QRIS.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            ariaLabel="Bagian tagihan"
            size="sm"
            value={tab}
            onChange={setTab}
            options={TAB_OPTIONS}
          />
          <Button
            type="button"
            variant="secondary"
            onClick={() => void (tab === "invoices" ? loadInvoices(true) : loadAccounts())}
            disabled={
              tab === "invoices"
                ? loadingInvoices || refreshingInvoices
                : loadingAccounts || loadingQris
            }
          >
            <RefreshCw
              className={cn(
                "h-4 w-4",
                ((tab === "invoices" && (loadingInvoices || refreshingInvoices)) ||
                  (tab === "accounts" && (loadingAccounts || loadingQris))) &&
                  "animate-spin motion-reduce:animate-none",
              )}
              strokeWidth={1.5}
            />
            <span>Muat ulang</span>
          </Button>
        </div>
      </div>

      <section
        aria-label="Ringkasan tagihan"
        className="surface-card grid grid-cols-2 overflow-hidden rounded-[14px] lg:grid-cols-4 lg:divide-x lg:divide-border-hairline"
      >
        <div className="border-b border-r border-border-hairline px-5 py-4 lg:border-b-0 lg:border-r-0">
          <p className="text-[12.5px] font-medium text-text-muted">Total Tagihan</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {loadingInvoices && invoices.length === 0 ? "-" : counts.total}
          </p>
        </div>
        <div className="border-b border-border-hairline px-5 py-4 lg:border-b-0">
          <p className="text-[12.5px] font-medium text-text-muted">Belum Dibayar</p>
          <p
            className={cn(
              "mt-1.5 font-mono text-[24px] font-semibold tracking-tight tabular-nums",
              counts.unpaid > 0 ? "text-status-pending" : "text-text-primary",
            )}
          >
            {loadingInvoices && invoices.length === 0 ? "-" : counts.unpaid}
          </p>
        </div>
        <div className="border-r border-border-hairline px-5 py-4 lg:border-r-0">
          <p className="text-[12.5px] font-medium text-text-muted">Lunas</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {loadingInvoices && invoices.length === 0 ? "-" : counts.paid}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">Dibatalkan</p>
          <p className="mt-1.5 font-mono text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {loadingInvoices && invoices.length === 0 ? "-" : counts.cancelled}
          </p>
        </div>
      </section>

      {tab === "invoices" ? (
        <div className="space-y-4">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-sm">
              <Label htmlFor={searchId} className="sr-only">
                Cari tagihan
              </Label>
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
                strokeWidth={1.5}
              />
              <Input
                ref={searchInputRef}
                id={searchId}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nomor tagihan, nama, email, atau paket..."
                autoComplete="off"
                className="pl-9 pr-9"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    if (searchParams.has("q")) {
                      const next = new URLSearchParams(searchParams);
                      next.delete("q");
                      setSearchParams(next, { replace: true });
                    }
                  }}
                  aria-label="Bersihkan pencarian"
                  className="absolute right-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-hover hover:text-text-primary cursor-pointer sm:right-2 sm:h-6 sm:w-6"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-border-hairline bg-surface-inset px-1.5 py-0.5 font-mono text-[10px] text-text-muted dark:bg-surface">
                  /
                </kbd>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-[160px]">
                <Label htmlFor={statusId} className="sr-only">
                  Filter status tagihan
                </Label>
                <Select
                  id={statusId}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                >
                  <option value="unpaid">Belum Dibayar</option>
                  <option value="paid">Lunas</option>
                  <option value="cancelled">Dibatalkan</option>
                  <option value="all">Semua Status</option>
                </Select>
              </div>
              <div className="min-w-[160px]">
                <Label htmlFor={typeId} className="sr-only">
                  Filter jenis tagihan
                </Label>
                <Select
                  id={typeId}
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
                >
                  <option value="all">Semua Jenis</option>
                  <option value="registration">Registrasi</option>
                  <option value="renewal">Perpanjangan</option>
                  <option value="upgrade">Upgrade</option>
                </Select>
              </div>
            </div>
          </div>

          {invoicesError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
            >
              <span>{invoicesError}</span>
              <Button type="button" variant="secondary" size="sm" onClick={() => void loadInvoices(true)}>
                Coba lagi
              </Button>
            </div>
          ) : null}

          {loadingInvoices && invoices.length === 0 ? (
            <div className="surface-card overflow-hidden rounded-[14px]" aria-busy="true">
              <SkeletonTableRows rows={5} cols={6} />
            </div>
          ) : filteredInvoices.length === 0 ? (
            <EmptyState
              icon="logs"
              title="Tidak ada tagihan yang cocok"
              description="Ubah filter status atau kata kunci pencarian untuk melihat tagihan lainnya."
              action={
                statusFilter !== "all" || typeFilter !== "all" || trimmedSearch ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setSearchQuery("");
                      setStatusFilter("all");
                      setTypeFilter("all");
                      if (searchParams.has("q")) {
                        const next = new URLSearchParams(searchParams);
                        next.delete("q");
                        setSearchParams(next, { replace: true });
                      }
                    }}
                  >
                    Reset Filter
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div
              className={cn(
                "surface-card overflow-hidden rounded-[14px] transition-opacity duration-150",
                refreshingInvoices && "opacity-70",
              )}
            >
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Tagihan</TableHead>
                    <TableHead>Pengguna</TableHead>
                    <TableHead>Paket & Nominal</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Dibuat</TableHead>
                    <TableHead className="text-right">Aksi</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredInvoices.map((inv) => {
                    const statusMeta = INVOICE_STATUS_META[inv.status];
                    const isUnpaid = inv.status === "unpaid";
                    const blockedByUnverified =
                      inv.type === "registration" && !inv.user_email_verified;
                    const blockedByAdminSuspend =
                      inv.user_status === "suspended" && inv.user_suspend_reason !== "billing";
                    const cannotApprove = blockedByUnverified || blockedByAdminSuspend;

                    return (
                      <TableRow key={inv.id}>
                        <TableCell className="align-top whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <span className="font-mono text-xs font-semibold text-text-primary">
                              {inv.invoice_number}
                            </span>
                            <CopyButton
                              value={inv.invoice_number}
                              variant="ghost"
                              size="icon"
                              showLabel={false}
                              label={`Salin ${inv.invoice_number}`}
                              copiedMessage="Nomor tagihan disalin"
                              className="h-6 w-6"
                            />
                          </div>
                          <p className="mt-0.5 text-xs text-text-muted">
                            {INVOICE_TYPE_LABELS[inv.type]} · {inv.months} bulan
                            {inv.bonus_days > 0 ? ` (+${inv.bonus_days} hari bonus)` : ""}
                          </p>
                        </TableCell>
                        <TableCell className="align-top">
                          <p className="font-medium text-text-primary">{inv.user_name}</p>
                          <p className="mt-0.5 font-mono text-xs text-text-secondary">
                            {inv.user_username ?? "-"} · {inv.user_email}
                          </p>
                          {blockedByUnverified ? (
                            <p className="mt-1 text-[11px] font-medium text-status-pending">
                              Email belum terverifikasi
                            </p>
                          ) : null}
                          {blockedByAdminSuspend ? (
                            <p className="mt-1 text-[11px] font-medium text-status-suspended">
                              Ditangguhkan oleh admin
                            </p>
                          ) : null}
                        </TableCell>
                        <TableCell className="align-top whitespace-nowrap">
                          <p className="text-xs font-medium text-text-primary">{inv.plan_name}</p>
                          <p className="mt-0.5 font-mono text-xs font-semibold text-text-primary tabular-nums">
                            {formatIDRAmount(inv.amount_idr)}
                          </p>
                        </TableCell>
                        <TableCell className="align-top whitespace-nowrap">
                          <StatusIndicator tone={statusMeta.tone} label={statusMeta.label} />
                          {inv.paid_at ? (
                            <p className="mt-1 font-mono text-[11px] text-text-muted tabular-nums">
                              {formatDateID(inv.paid_at)}
                            </p>
                          ) : null}
                        </TableCell>
                        <TableCell className="align-top font-mono text-xs text-text-muted tabular-nums whitespace-nowrap">
                          {formatTimestamp(inv.created_at)}
                        </TableCell>
                        <TableCell className="align-top text-right whitespace-nowrap">
                          {isUnpaid ? (
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={cannotApprove}
                                onClick={() => openActionModal(inv, "approve")}
                                className="border-brand-accent/40 text-brand-accent [@media(hover:hover)]:hover:border-brand-accent/60 [@media(hover:hover)]:hover:bg-brand-accent/10"
                              >
                                Konfirmasi Lunas
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => openActionModal(inv, "cancel")}
                                className="text-text-secondary [@media(hover:hover)]:hover:text-destructive"
                              >
                                Batalkan
                              </Button>
                            </div>
                          ) : (
                            <span className="font-mono text-xs text-text-muted">-</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          <section className="surface-card space-y-4 rounded-[14px] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-hairline pb-4">
              <div>
                <h3 className="text-base font-semibold text-text-primary">Rekening Tujuan Transfer</h3>
                <p className="mt-1 text-xs text-text-secondary">
                  Hanya ditampilkan kepada pengguna yang sudah masuk di halaman pembayaran dan tagihan.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleAddAccountRow}
                disabled={accounts.length >= 10}
              >
                <Plus className="h-4 w-4" strokeWidth={1.5} />
                <span>Tambah Rekening</span>
              </Button>
            </div>

            {accountsError ? (
              <div
                role="alert"
                className="rounded-md border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs text-text-primary"
              >
                {accountsError}
              </div>
            ) : null}

            {loadingAccounts ? (
              <SkeletonTableRows rows={2} cols={3} />
            ) : accounts.length === 0 ? (
              <EmptyState
                icon="databases"
                title="Belum ada rekening pembayaran"
                description="Tambahkan rekening bank atau e-wallet agar klien mengetahui tujuan transfer."
              />
            ) : (
              <div className="space-y-3">
                {accounts.map((acc, index) => (
                  <div
                    key={acc.id || index}
                    className="grid gap-3 rounded-lg border border-border-hairline bg-surface-inset p-4 md:grid-cols-12"
                  >
                    <div className="md:col-span-3">
                      <Label htmlFor={`bank-${index}`} className="text-xs text-text-secondary">
                        Bank / E-Wallet
                      </Label>
                      <Input
                        id={`bank-${index}`}
                        value={acc.bank_name}
                        onChange={(e) => handleAccountChange(index, "bank_name", e.target.value)}
                        placeholder="BCA / Mandiri / GoPay"
                        className="mt-1"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <Label htmlFor={`num-${index}`} className="text-xs text-text-secondary">
                        Nomor Rekening / Tujuan
                      </Label>
                      <Input
                        id={`num-${index}`}
                        value={acc.account_number}
                        onChange={(e) => handleAccountChange(index, "account_number", e.target.value)}
                        placeholder="1234567890"
                        className="mt-1 font-mono"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <Label htmlFor={`holder-${index}`} className="text-xs text-text-secondary">
                        Atas Nama
                      </Label>
                      <Input
                        id={`holder-${index}`}
                        value={acc.account_holder}
                        onChange={(e) => handleAccountChange(index, "account_holder", e.target.value)}
                        placeholder="Nama Pemilik Rekening"
                        className="mt-1"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <Label htmlFor={`note-${index}`} className="text-xs text-text-secondary">
                        Catatan (Opsional)
                      </Label>
                      <Input
                        id={`note-${index}`}
                        value={acc.note}
                        onChange={(e) => handleAccountChange(index, "note", e.target.value)}
                        placeholder="Keterangan"
                        className="mt-1"
                      />
                    </div>
                    <div className="flex items-end justify-end md:col-span-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Hapus rekening ${acc.bank_name || index + 1}`}
                        onClick={() => handleRemoveAccount(index)}
                        className="text-text-muted [@media(hover:hover)]:hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end border-t border-border-hairline pt-4">
              <Button
                type="button"
                loading={savingAccounts}
                disabled={loadingAccounts}
                onClick={() => void handleSaveAccounts()}
              >
                Simpan Rekening Pembayaran
              </Button>
            </div>
          </section>

          <section className="surface-card space-y-4 rounded-[14px] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-hairline pb-4">
              <div>
                <h3 className="text-base font-semibold text-text-primary">Pembayaran QRIS</h3>
                <p className="mt-1 text-xs text-text-secondary">
                  Atur kode QRIS agar tampil otomatis di halaman tagihan pengguna.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <StatusIndicator
                  tone={qrisForm.enabled ? "active" : "neutral"}
                  label={qrisForm.enabled ? "Aktif" : "Nonaktif"}
                />
                <Switch
                  id={qrisEnabledId}
                  checked={qrisForm.enabled}
                  disabled={loadingQris}
                  ariaLabel="Aktifkan pembayaran QRIS"
                  onCheckedChange={(checked) =>
                    setQrisForm((prev) => ({ ...prev, enabled: checked }))
                  }
                />
              </div>
            </div>

            {qrisError ? (
              <div
                role="alert"
                className="rounded-md border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs text-text-primary"
              >
                {qrisError}
              </div>
            ) : null}

            {loadingQris ? (
              <SkeletonTableRows rows={2} cols={2} />
            ) : (
              <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_280px] lg:items-start">
                <div className="space-y-4">
                  <div>
                    <Label htmlFor={qrisMerchantId} className="text-xs text-text-secondary">
                      Nama Merchant
                    </Label>
                    <Input
                      id={qrisMerchantId}
                      value={qrisForm.merchant_name}
                      onChange={(e) =>
                        setQrisForm((prev) => ({ ...prev, merchant_name: e.target.value }))
                      }
                      placeholder="Contoh: HostPanel Official"
                      maxLength={100}
                      className="mt-1.5"
                    />
                  </div>

                  <div>
                    <Label htmlFor={qrisPayloadId} className="text-xs text-text-secondary">
                      Kode Teks QRIS
                    </Label>
                    <textarea
                      id={qrisPayloadId}
                      value={qrisForm.static_payload}
                      onChange={(e) =>
                        setQrisForm((prev) => ({ ...prev, static_payload: e.target.value }))
                      }
                      placeholder="000201010211..."
                      maxLength={512}
                      rows={4}
                      spellCheck={false}
                      className="mt-1.5 w-full rounded-md border border-border-hairline bg-surface px-3 py-2 font-mono text-xs text-text-primary placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas dark:bg-surface-inset"
                    />
                    <p className="mt-1.5 text-[11px] leading-relaxed text-text-muted">
                      Pindai gambar QRIS resmi Anda dengan pemindai QR, lalu tempel teks hasil pindai berawalan{" "}
                      <span className="font-mono text-text-secondary">000201...</span> di sini.
                      Format QRIS akan diperiksa otomatis saat disimpan.
                    </p>
                  </div>

                  <div className="flex items-start justify-between gap-4 rounded-lg border border-border-hairline bg-surface-inset p-3.5">
                    <div className="space-y-1">
                      <Label htmlFor={qrisDynamicId} className="text-xs font-medium text-text-primary">
                        Isi Nominal Tagihan Otomatis
                      </Label>
                      <p className="text-[11px] leading-relaxed text-text-muted">
                        Nominal tagihan otomatis terisi saat QR dipindai sehingga pengguna tidak perlu mengetik manual. Matikan opsi ini jika penyedia QRIS Anda hanya mendukung nominal manual.
                      </p>
                    </div>
                    <Switch
                      id={qrisDynamicId}
                      checked={qrisForm.dynamic_amount}
                      ariaLabel="Aktifkan pengisian nominal tagihan otomatis"
                      onCheckedChange={(checked) =>
                        setQrisForm((prev) => ({ ...prev, dynamic_amount: checked }))
                      }
                    />
                  </div>

                  <div>
                    <Label htmlFor={qrisNoteId} className="text-xs text-text-secondary">
                      Catatan (Opsional)
                    </Label>
                    <Input
                      id={qrisNoteId}
                      value={qrisForm.note}
                      onChange={(e) => setQrisForm((prev) => ({ ...prev, note: e.target.value }))}
                      placeholder="Mis. Kirim tangkapan layar bukti bayar via WhatsApp"
                      maxLength={200}
                      className="mt-1.5"
                    />
                  </div>
                </div>

                <div className="space-y-2.5">
                  <p className="text-xs font-medium text-text-secondary">Pratinjau QR Tersimpan</p>
                  {savedQris.static_payload ? (
                    <QrisCard
                      payload={savedQris.static_payload}
                      merchantName={savedQris.merchant_name || "Merchant QRIS"}
                      dynamicAmount={savedQris.dynamic_amount}
                      note={savedQris.note}
                      compact
                      showDownload={false}
                    />
                  ) : (
                    <div className="rounded-lg border border-border-hairline bg-surface-inset px-4 py-8 text-center text-xs text-text-muted">
                      Belum ada kode QRIS yang tersimpan. Simpan kode QRIS terlebih dahulu untuk melihat pratinjau dan menguji pindai.
                    </div>
                  )}
                  {hasUnsavedQrisChanges ? (
                    <p className="text-[11px] text-text-muted">
                      Ada perubahan yang belum disimpan. Simpan pengaturan untuk memperbarui pratinjau.
                    </p>
                  ) : null}
                </div>
              </div>
            )}

            <div className="flex justify-end border-t border-border-hairline pt-4">
              <Button
                type="button"
                loading={savingQris}
                disabled={loadingQris}
                onClick={() => void handleSaveQris()}
              >
                Simpan Konfigurasi QRIS
              </Button>
            </div>
          </section>
        </div>
      )}

      <Modal
        open={actionTarget !== null}
        onClose={() => setActionTarget(null)}
        title={
          actionTarget?.mode === "approve"
            ? "Konfirmasi Pembayaran Lunas?"
            : "Batalkan Tagihan?"
        }
        description={
          actionTarget
            ? actionTarget.mode === "approve"
              ? actionTarget.invoice.type === "upgrade"
                ? `Tagihan ${actionTarget.invoice.invoice_number} (${formatIDRAmount(actionTarget.invoice.amount_idr)}) akan ditandai lunas dan paket akun ${actionTarget.invoice.user_email} akan ditingkatkan ke ${actionTarget.invoice.plan_name} selama ${actionTarget.invoice.months} bulan${actionTarget.invoice.bonus_days > 0 ? ` + ${actionTarget.invoice.bonus_days} hari bonus` : ""}.`
                : `Tagihan ${actionTarget.invoice.invoice_number} (${formatIDRAmount(actionTarget.invoice.amount_idr)}) akan ditandai lunas dan akun ${actionTarget.invoice.user_email} akan diaktifkan atau diperpanjang selama ${actionTarget.invoice.months} bulan.`
              : `Tagihan ${actionTarget.invoice.invoice_number} akan dibatalkan.`
            : ""
        }
        dismissible={!submittingAction}
      >
        <div className="space-y-4">
          {actionError ? (
            <div
              role="alert"
              className="rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-text-primary"
            >
              {actionError}
            </div>
          ) : null}
          <div>
            <Label htmlFor={noteId} className="text-xs text-text-secondary">
              Catatan Admin (Opsional)
            </Label>
            <Input
              id={noteId}
              value={adminNote}
              onChange={(e) => setAdminNote(e.target.value)}
              placeholder="Mis. Transfer BCA dikonfirmasi via WhatsApp"
              maxLength={500}
              className="mt-1.5"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setActionTarget(null)}
              disabled={submittingAction}
            >
              Kembali
            </Button>
            <Button
              type="button"
              variant={actionTarget?.mode === "approve" ? "primary" : "destructive"}
              loading={submittingAction}
              onClick={() => void handleConfirmAction()}
            >
              {actionTarget?.mode === "approve" ? "Konfirmasi Lunas" : "Batalkan Tagihan"}
            </Button>
          </div>
        </div>
      </Modal>

      <OneTimePasswordModal
        open={otpModal !== null}
        title={otpModal?.title ?? ""}
        description={otpModal?.description ?? ""}
        usernameLabel="Username"
        username={otpModal?.username}
        passwordLabel={otpModal?.passwordLabel}
        password={otpModal?.password ?? ""}
        note={otpModal?.note}
        onAcknowledge={() => setOtpModal(null)}
      />
    </div>
  );
}
