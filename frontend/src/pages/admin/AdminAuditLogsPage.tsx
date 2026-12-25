import { ChevronLeft, ChevronRight, RefreshCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { EmptyState } from "@/components/shared/empty-state";
import { Modal } from "@/components/shared/modal";
import { StatusIndicator, type StatusTone } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  type AuditLogCategory,
  type AuditLogPage,
  type AuditLogRange,
} from "@/lib/api";
import { formatApiError } from "@/lib/error-messages";
import { formatTimestamp } from "@/lib/format";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { cn } from "@/lib/utils";

type AuditLogItem = AuditLogPage["items"][number];

const PAGE_SIZE = 25;

const CATEGORY_OPTIONS: { value: AuditLogCategory; label: string }[] = [
  { value: "all", label: "Semua Kategori" },
  { value: "auth", label: "Autentikasi & Keamanan" },
  { value: "domain", label: "Domain" },
  { value: "database", label: "Database" },
  { value: "backup", label: "Cadangan" },
  { value: "admin", label: "Admin" },
  { value: "impersonation", label: "Mode Bantuan Admin" },
];

const RANGE_OPTIONS: { value: AuditLogRange; label: string }[] = [
  { value: "24h", label: "24 Jam" },
  { value: "7d", label: "7 Hari" },
  { value: "30d", label: "30 Hari" },
  { value: "all", label: "Semua" },
];

const AUDIT_ACTION_META: Record<string, { label: string; tone: StatusTone }> = {
  "auth.register": { label: "Daftar Akun", tone: "info" },
  "auth.onboarding_completed": { label: "Penyiapan Selesai", tone: "active" },
  "auth.email_verified": { label: "Email Terverifikasi", tone: "active" },
  "auth.login": { label: "Masuk Panel", tone: "active" },
  "auth.login_failed": { label: "Gagal Masuk", tone: "danger" },
  "auth.password_change": { label: "Ubah Password", tone: "pending" },
  "auth.password_reset": { label: "Reset Password", tone: "pending" },
  "auth.google_linked": { label: "Google Terhubung", tone: "info" },
  "auth.google_connected": { label: "Google Terhubung", tone: "info" },
  "auth.google_disconnected": { label: "Google Diputuskan", tone: "pending" },
  "auth.github_connected": { label: "GitHub Terhubung", tone: "info" },
  "auth.github_disconnected": { label: "GitHub Diputuskan", tone: "pending" },
  "auth.github_app_installed": { label: "GitHub App Terpasang", tone: "info" },
  "auth.github_app_disconnected": { label: "GitHub App Diputuskan", tone: "pending" },
  "auth.logout_all": { label: "Keluar Semua Sesi", tone: "pending" },
  "auth.2fa_enable": { label: "Aktifkan 2FA", tone: "active" },
  "auth.2fa_disable": { label: "Nonaktifkan 2FA", tone: "pending" },
  "sftp.reset_password": { label: "Reset Password SFTP", tone: "pending" },
  "admin.impersonate_start": { label: "Mulai Bantuan Admin", tone: "pending" },
  "admin.impersonate_stop": { label: "Selesai Bantuan Admin", tone: "info" },
  "service.reload": { label: "Reload Layanan", tone: "info" },
  "service.restart": { label: "Restart Layanan", tone: "pending" },
  "user.approve": { label: "Aktivasi Akun", tone: "active" },
  "user.suspend": { label: "Tangguhkan Akun", tone: "danger" },
  "user.unsuspend": { label: "Aktifkan Akun", tone: "active" },
  "user.update_plan": { label: "Ubah Paket Pengguna", tone: "info" },
  "user.reset_password": { label: "Reset Password oleh Admin", tone: "pending" },
  "admin.user_reset_2fa": { label: "Reset 2FA oleh Admin", tone: "pending" },
  "user.delete": { label: "Hapus Akun", tone: "danger" },
  "plan.create": { label: "Buat Paket", tone: "active" },
  "plan.update": { label: "Ubah Paket", tone: "info" },
  "domain.create": { label: "Buat Domain", tone: "active" },
  "domain.switch_php": { label: "Ganti Versi PHP", tone: "info" },
  "domain.update_settings": { label: "Ubah Pengaturan Domain", tone: "info" },
  "domain.git_deploy": { label: "Git Deploy", tone: "info" },
  "domain.env_updated": { label: "Ubah Environment (.env)", tone: "info" },
  "domain.framework_action": { label: "Aksi Cepat Framework", tone: "info" },
  "domain.delete": { label: "Hapus Domain", tone: "danger" },
  "cron.create": { label: "Buat Cron Job", tone: "active" },
  "cron.update": { label: "Ubah Cron Job", tone: "info" },
  "cron.delete": { label: "Hapus Cron Job", tone: "danger" },
  "cron.run": { label: "Jalankan Cron Job", tone: "info" },
  "php.update_options": { label: "Ubah Pengaturan PHP", tone: "info" },
  "database.create": { label: "Buat Database", tone: "active" },
  "database.reset_password": { label: "Reset Password Database", tone: "pending" },
  "database.delete": { label: "Hapus Database", tone: "danger" },
  "backup.create": { label: "Buat Cadangan", tone: "active" },
  "backup.restore": { label: "Pulihkan Cadangan", tone: "pending" },
  "backup.delete": { label: "Hapus Cadangan", tone: "danger" },
  "announcement.update": { label: "Perbarui Pengumuman", tone: "info" },
  "billing.payment_accounts_update": { label: "Perbarui Rekening Pembayaran", tone: "info" },
  "billing.qris_update": { label: "Perbarui Konfigurasi QRIS", tone: "info" },
  "billing.invoice_create": { label: "Buat Tagihan", tone: "info" },
  "billing.invoice_approve": { label: "Konfirmasi Pembayaran", tone: "active" },
  "billing.invoice_cancel": { label: "Batalkan Tagihan", tone: "warning" },
  "billing.auto_suspend": { label: "Penangguhan Otomatis (Tagihan)", tone: "danger" },
  "notification.disk_quota_warning": { label: "Peringatan Kuota Disk", tone: "warning" },
};

function auditActionMeta(action: string): { label: string; tone: StatusTone } {
  const mapped = AUDIT_ACTION_META[action];
  if (mapped) {
    return mapped;
  }
  const normalized = action.toLowerCase();
  if (
    normalized.includes("delete") ||
    (normalized.includes("suspend") && !normalized.includes("unsuspend"))
  ) {
    return { label: action, tone: "danger" };
  }
  if (
    normalized.includes("approve") ||
    normalized.includes("unsuspend") ||
    normalized.includes("create")
  ) {
    return { label: action, tone: "active" };
  }
  if (
    normalized.includes("reset") ||
    normalized.includes("update") ||
    normalized.includes("switch") ||
    normalized.includes("announcement")
  ) {
    return { label: action, tone: "pending" };
  }
  return { label: action, tone: "neutral" };
}

export function AdminAuditLogsPage() {
  const [page, setPage] = useState<AuditLogPage>({
    items: [],
    total: 0,
    page: 1,
    limit: PAGE_SIZE,
    offset: 0,
  });
  const [offset, setOffset] = useState(0);
  const [queryInput, setQueryInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [category, setCategory] = useState<AuditLogCategory>("all");
  const [range, setRange] = useState<AuditLogRange>("all");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailEntry, setDetailEntry] = useState<AuditLogItem | null>(null);

  const hasLoadedRef = useRef(false);
  const searchId = useId();
  const categoryId = useId();
  const rangeId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = queryInput.trim();
      setDebouncedQuery((prev) => {
        if (prev !== next) {
          setOffset(0);
        }
        return next;
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  const loadLogs = useCallback(
    async (
      nextOffset: number,
      nextQuery: string,
      nextCategory: AuditLogCategory,
      nextRange: AuditLogRange,
      silent = false,
    ) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const data = await api.adminListAuditLogs({
          limit: PAGE_SIZE,
          offset: nextOffset,
          q: nextQuery,
          category: nextCategory,
          range: nextRange,
        });
        setPage(data);
        hasLoadedRef.current = true;
        setHasLoaded(true);
      } catch (err) {
        const message = formatApiError(err, "Gagal memuat Log Audit.");
        setError(message);
        if (silent) {
          toast.error(message);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadLogs(offset, debouncedQuery, category, range, hasLoadedRef.current);
  }, [loadLogs, offset, debouncedQuery, category, range]);

  const hasActiveFilter = debouncedQuery !== "" || category !== "all" || range !== "all";

  function handleResetFilters() {
    setQueryInput("");
    setDebouncedQuery("");
    setCategory("all");
    setRange("all");
    setOffset(0);
  }

  const startRow = page.total === 0 ? 0 : page.offset + 1;
  const endRow = Math.min(page.offset + page.items.length, page.total);
  const totalPages = Math.max(1, Math.ceil(page.total / PAGE_SIZE));
  const currentPage = page.total === 0 ? 1 : Math.floor(page.offset / PAGE_SIZE) + 1;
  const hasPrev = offset > 0;
  const hasNext = offset + PAGE_SIZE < page.total;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-text-muted tabular-nums">
          {hasLoaded ? `${page.total} entri · retensi 90 hari` : "Retensi 90 hari"}
        </p>

        <Button
          type="button"
          variant="secondary"
          onClick={() => void loadLogs(offset, debouncedQuery, category, range, true)}
          disabled={loading || refreshing}
        >
          <RefreshCw
            className={cn("h-4 w-4", (loading || refreshing) && "animate-spin motion-reduce:animate-none")}
            strokeWidth={1.5}
          />
          <span>{refreshing ? "Memuat..." : "Muat ulang"}</span>
        </Button>
      </div>

      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative w-full sm:max-w-xs">
          <Label htmlFor={searchId} className="sr-only">
            Cari pengguna, IP, atau aksi
          </Label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
            strokeWidth={1.5}
          />
          <Input
            ref={searchInputRef}
            id={searchId}
            type="text"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="Cari username, email, IP, aksi..."
            autoComplete="off"
            className="pl-9 pr-9"
          />
          {queryInput ? (
            <button
              type="button"
              onClick={() => {
                setQueryInput("");
                setDebouncedQuery("");
                setOffset(0);
              }}
              aria-label="Bersihkan pencarian"
              className="absolute right-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer sm:right-2 sm:h-6 sm:w-6"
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
          <Label htmlFor={categoryId} className="sr-only">
            Filter kategori audit
          </Label>
          <Select
            id={categoryId}
            value={category}
            onChange={(e) => {
              setCategory(e.target.value as AuditLogCategory);
              setOffset(0);
            }}
          >
            {CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>

          <Label htmlFor={rangeId} className="sr-only">
            Rentang waktu audit
          </Label>
          <Select
            id={rangeId}
            value={range}
            onChange={(e) => {
              setRange(e.target.value as AuditLogRange);
              setOffset(0);
            }}
          >
            {RANGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>

          {hasActiveFilter ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleResetFilters}
              className="h-11 sm:h-9"
            >
              Reset Filter
            </Button>
          ) : null}
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{error}</span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() =>
              void loadLogs(offset, debouncedQuery, category, range, hasLoadedRef.current)
            }
          >
            Coba lagi
          </Button>
        </div>
      ) : null}

      {loading && !hasLoaded ? (
        <div className="surface-card overflow-hidden rounded-lg" aria-busy="true">
          <SkeletonTableRows rows={6} cols={6} />
        </div>
      ) : page.items.length === 0 ? (
        <EmptyState
          icon="logs"
          title={hasActiveFilter ? "Tidak ada entri yang cocok" : "Belum ada catatan audit"}
          description={
            hasActiveFilter
              ? "Ubah filter untuk melihat catatan lain."
              : "Aktivitas admin dan perubahan akun tercatat di sini."
          }
          action={
            hasActiveFilter ? (
              <Button type="button" variant="secondary" size="sm" onClick={handleResetFilters}>
                Reset Filter
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div
          role="region"
          aria-label="Tabel Log Audit"
          className={cn(
            "surface-card overflow-hidden rounded-lg transition-opacity duration-150",
            refreshing && "opacity-65",
          )}
        >
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Waktu</TableHead>
                <TableHead>Aktor</TableHead>
                <TableHead>Aksi</TableHead>
                <TableHead>Target</TableHead>
                <TableHead>Detail</TableHead>
                <TableHead>Alamat IP</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.items.map((entry) => {
                const targetValue = entry.target_username
                  ? `${entry.target_type}:${entry.target_username}`
                  : `${entry.target_type}:${entry.target_id}`;
                return (
                  <TableRow key={entry.id}>
                    <TableCell className="text-xs text-text-muted tabular-nums whitespace-nowrap">{formatTimestamp(entry.created_at)}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-text-primary whitespace-nowrap">
                      {entry.actor_username ?? "Sistem"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <StatusIndicator
                        tone={auditActionMeta(entry.action).tone}
                        label={auditActionMeta(entry.action).label}
                        mono={!AUDIT_ACTION_META[entry.action]}
                        title={entry.action}
                      />
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <span className="font-mono text-xs text-text-secondary">{targetValue}</span>
                        <CopyButton
                          value={targetValue}
                          variant="ghost"
                          size="icon"
                          showLabel={false}
                          label={`Salin target ${targetValue}`}
                          copiedMessage="Target disalin"
                          className="h-11 w-11 sm:h-6 sm:w-6"
                        />
                      </div>
                    </TableCell>
                    <TableCell>
                      {entry.details ? (
                        <button
                          type="button"
                          onClick={() => setDetailEntry(entry)}
                          title={entry.details}
                          aria-label={`Lihat detail lengkap untuk ${auditActionMeta(entry.action).label}`}
                          className="block max-w-xs cursor-pointer truncate rounded-sm text-left font-mono text-xs text-text-secondary underline-offset-2 [@media(hover:hover)]:hover:text-text-primary [@media(hover:hover)]:hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
                        >
                          {entry.details}
                        </button>
                      ) : (
                        <span className="font-mono text-xs text-text-muted">-</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {entry.ip_address ? (
                        <div className="flex items-center gap-1">
                          <span className="font-mono text-xs text-text-muted tabular-nums">
                            {entry.ip_address}
                          </span>
                          <CopyButton
                            value={entry.ip_address}
                            variant="ghost"
                            size="icon"
                            showLabel={false}
                            label={`Salin IP ${entry.ip_address}`}
                            copiedMessage="Alamat IP disalin"
                            className="h-11 w-11 sm:h-6 sm:w-6"
                          />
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

      {page.total > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="font-mono text-xs text-text-muted tabular-nums">
            Menampilkan {startRow}-{endRow} dari {page.total} entri · Halaman {currentPage} dari{" "}
            {totalPages}
          </p>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!hasPrev || loading || refreshing}
              onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
            >
              <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Sebelumnya</span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!hasNext || loading || refreshing}
              onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
            >
              <span>Berikutnya</span>
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.5} />
            </Button>
          </div>
        </div>
      ) : null}

      <Modal
        open={detailEntry !== null}
        onClose={() => setDetailEntry(null)}
        title={detailEntry ? auditActionMeta(detailEntry.action).label : "Detail Entri Audit"}
        description={detailEntry ? `Aksi: ${detailEntry.action}` : undefined}
        maxWidthClass="max-w-lg"
      >
        {detailEntry ? (
          <div className="space-y-4">
            <dl className="grid gap-2.5 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-text-muted">Waktu</dt>
                <dd className="mt-0.5 text-text-primary tabular-nums">{formatTimestamp(detailEntry.created_at)}
                </dd>
              </div>
              <div>
                <dt className="text-text-muted">Aktor</dt>
                <dd className="mt-0.5 font-mono text-text-primary">
                  {detailEntry.actor_username ?? "Sistem"}
                </dd>
              </div>
              <div>
                <dt className="text-text-muted">Target</dt>
                <dd className="mt-0.5 font-mono text-text-primary break-all">
                  {detailEntry.target_username
                    ? `${detailEntry.target_type}:${detailEntry.target_username}`
                    : `${detailEntry.target_type}:${detailEntry.target_id}`}
                </dd>
              </div>
              <div>
                <dt className="text-text-muted">Alamat IP</dt>
                <dd className="mt-0.5 font-mono text-text-primary tabular-nums">
                  {detailEntry.ip_address || "-"}
                </dd>
              </div>
            </dl>

            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-text-secondary">Detail Lengkap</p>
                <CopyButton
                  value={detailEntry.details}
                  variant="ghost"
                  size="sm"
                  label="Salin Detail"
                  copiedMessage="Detail disalin"
                />
              </div>
              <pre className="mt-1.5 max-h-60 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border-hairline bg-surface-inset p-3 font-mono text-xs text-text-primary">
                {detailEntry.details}
              </pre>
            </div>

            <div className="flex justify-end">
              <Button type="button" variant="secondary" onClick={() => setDetailEntry(null)}>
                Tutup
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
