import {
  ExternalLink,
  KeyRound,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { EmptyState } from "@/components/shared/empty-state";
import {
  OneTimePasswordModal,
  type OneTimeExtraField,
} from "@/components/shared/one-time-password-modal";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
} from "@/components/ui/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { QuotaMeter, quotaPercent } from "@/components/ui/quota-meter";
import { SkeletonTableRows } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api, type PanelDatabase, type PanelOverview } from "@/lib/api";
import { formatApiError } from "@/lib/error-messages";
import { useAuth } from "@/lib/auth";
import { formatBytes, formatTimestamp } from "@/lib/format";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { cn } from "@/lib/utils";

const DB_SUFFIX_RE = /^[a-z0-9_]{1,16}$/;
const MAX_DB_IDENTIFIER_LENGTH = 32;

interface CredentialModalState {
  title: string;
  description: string;
  extraFields: OneTimeExtraField[];
  password: string;
  envSnippet: string;
}

function buildEnvSnippet(db: PanelDatabase, host: string, password: string): string {
  const envHost = !host || host === "localhost" ? "127.0.0.1" : host;
  return [
    "DB_CONNECTION=mysql",
    `DB_HOST=${envHost}`,
    "DB_PORT=3306",
    `DB_DATABASE=${db.db_name}`,
    `DB_USERNAME=${db.db_user}`,
    `DB_PASSWORD=${password}`,
  ].join("\n");
}

export function PanelDatabasesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, impersonatedBy } = useAuth();
  const isImpersonating = impersonatedBy !== null;
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [databases, setDatabases] = useState<PanelDatabase[]>([]);
  const [totalSizeBytes, setTotalSizeBytes] = useState<number | null>(null);
  const [pmaUrl, setPmaUrl] = useState("");
  const [dbHost, setDbHost] = useState("127.0.0.1");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [query, setQuery] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [dbSuffix, setDbSuffix] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [credentialModal, setCredentialModal] = useState<CredentialModalState | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<PanelDatabase | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const suffixInputId = useId();
  const searchId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const closedRowMenuByPointerRef = useRef(false);
  const pendingModalRef = useRef(false);
  useSlashFocus(searchInputRef);

  const username = user?.username ?? "";

  const loadData = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
    }
    setError(null);
    try {
      const [ov, dbRes] = await Promise.all([api.panelOverview(), api.panelListDatabases()]);
      setOverview(ov);
      setDatabases(dbRes.databases);
      setTotalSizeBytes(dbRes.total_size_bytes ?? null);
      setPmaUrl((dbRes.pma_url || ov.pma_url || "").trim());
      setDbHost(dbRes.db_host || "127.0.0.1");
    } catch (err) {
      setError(formatApiError(err, "Gagal memuat daftar database."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (loading || searchParams.get("create") !== "1") {
      return;
    }
    const maxAllowed = overview?.plan.max_databases ?? 0;
    if (overview !== null && databases.length < maxAllowed) {
      setDbSuffix("");
      setCreateError(null);
      setCreateOpen(true);
    } else if (overview !== null && databases.length >= maxAllowed) {
      toast.error("Kuota database penuh. Hapus database atau tingkatkan paket.");
    }
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    setSearchParams(next, { replace: true });
  }, [loading, overview, databases.length, searchParams, setSearchParams]);

  const maxDatabases = overview?.plan.max_databases ?? 0;
  const dbPct = overview ? quotaPercent(databases.length, maxDatabases) : 0;
  const atQuota = overview !== null && databases.length >= maxDatabases;
  const nearQuota = overview !== null && !atQuota && dbPct >= 85;
  const remainingSlots = Math.max(0, maxDatabases - databases.length);

  const trimmedSuffix = dbSuffix.trim();
  const combinedName = `${username}_${trimmedSuffix}`;
  const combinedLength = combinedName.length;
  const exceedsLength = combinedLength > MAX_DB_IDENTIFIER_LENGTH;

  const displayHost = dbHost === "localhost" ? "127.0.0.1" : dbHost;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return databases;
    return databases.filter(
      (db) =>
        db.db_name.toLowerCase().includes(q) || db.db_user.toLowerCase().includes(q),
    );
  }, [databases, query]);

  function clearCreateParam() {
    if (searchParams.get("create")) {
      const next = new URLSearchParams(searchParams);
      next.delete("create");
      setSearchParams(next, { replace: true });
    }
  }

  function openCreateDrawer() {
    setDbSuffix("");
    setCreateError(null);
    setCreateOpen(true);
  }

  function closeCreateDrawer() {
    setCreateOpen(false);
    clearCreateParam();
  }

  function validateSuffix(raw: string): string | null {
    const trimmed = raw.trim();
    if (!trimmed) {
      return "Nama database wajib diisi.";
    }
    if (!DB_SUFFIX_RE.test(trimmed)) {
      return "Gunakan 1 sampai 16 huruf kecil, angka, atau underscore.";
    }
    if (`${username}_${trimmed}`.length > MAX_DB_IDENTIFIER_LENGTH) {
      return `Nama gabungan tidak boleh melebihi ${MAX_DB_IDENTIFIER_LENGTH} karakter.`;
    }
    return null;
  }

  function buildCredentialFields(db: PanelDatabase, host: string): OneTimeExtraField[] {
    const hostDisplay = host === "localhost" ? "localhost / 127.0.0.1" : host;
    return [
      { label: "Nama Database", value: db.db_name, copyable: true },
      { label: "Username Database", value: db.db_user, copyable: true },
      { label: "Host", value: hostDisplay, copyable: true },
    ];
  }

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationErr = validateSuffix(dbSuffix);
    if (validationErr) {
      setCreateError(validationErr);
      return;
    }

    setCreating(true);
    setCreateError(null);
    try {
      const result = await api.panelCreateDatabase(trimmedSuffix);
      closeCreateDrawer();
      toast.success(`Database ${result.database.db_name} dibuat`);
      await loadData(true);
      setCredentialModal({
        title: "Database Dibuat",
        description: "Simpan kredensial koneksi MariaDB berikut sekarang.",
        extraFields: buildCredentialFields(result.database, result.db_host),
        password: result.password,
        envSnippet: buildEnvSnippet(result.database, result.db_host, result.password),
      });
    } catch (err) {
      setCreateError(formatApiError(err, "Gagal membuat database."));
    } finally {
      setCreating(false);
    }
  }

  async function handleResetPassword(db: PanelDatabase) {
    pendingModalRef.current = true;
    setBusyId(db.id);
    setError(null);
    try {
      const result = await api.panelResetDatabasePassword(db.id);
      toast.success(`Password ${db.db_name} direset`);
      setCredentialModal({
        title: "Password Database Direset",
        description: "Password MariaDB baru telah dibuat. Perbarui konfigurasi aplikasi Anda.",
        extraFields: buildCredentialFields(result.database, result.db_host),
        password: result.password,
        envSnippet: buildEnvSnippet(result.database, result.db_host, result.password),
      });
    } catch (err) {
      const message = formatApiError(err, "Gagal mereset password database.");
      setError(message);
      toast.error(message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      const removed = deleteTarget.db_name;
      await api.panelDeleteDatabase(deleteTarget.id);
      setDeleteTarget(null);
      toast.success(`Database ${removed} dihapus`);
      await loadData(true);
    } catch (err) {
      setDeleteError(formatApiError(err, "Gagal menghapus database."));
    } finally {
      setDeleting(false);
    }
  }

  const quotaHint = !overview
    ? "Memuat kuota..."
    : atQuota
      ? "Kuota penuh, hapus database atau ubah paket"
      : nearQuota
        ? `Hampir penuh, sisa ${remainingSlots} slot`
        : dbPct >= 70
          ? `Tersisa ${remainingSlots} slot dari paket ${overview.plan.name}`
          : `${remainingSlots} slot tersedia`;

  const hasActiveFilter = query.trim() !== "";

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-text-muted tabular-nums">
          {loading ? "Memuat slot database..." : `${databases.length} / ${maxDatabases} slot database`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {pmaUrl ? (
            <a
              href={pmaUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "secondary" })}
            >
              <span>Buka phpMyAdmin</span>
              <ExternalLink className="h-3.5 w-3.5 text-text-muted" strokeWidth={1.5} />
            </a>
          ) : null}
          <Button type="button" onClick={openCreateDrawer} disabled={loading || atQuota}>
            <Plus className="h-4 w-4" strokeWidth={1.5} />
            <span>Buat Database</span>
          </Button>
        </div>
      </div>

      {/* Quota Warning / Full Banner */}
      {atQuota ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-suspended/30 bg-status-suspended/10 px-4 py-3 text-sm text-text-primary"
        >
          <span className="tabular-nums">
            Kuota database penuh ({databases.length}/{maxDatabases}). Hapus database yang tidak
            terpakai atau tingkatkan paket hosting Anda.
          </span>
          <Link
            to="/panel/billing"
            className="font-medium text-brand-accent hover:underline focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
          >
            Tingkatkan Paket
          </Link>
        </div>
      ) : nearQuota ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-pending/30 bg-status-pending/10 px-4 py-3 text-sm text-text-primary"
        >
          <span className="tabular-nums">
            Kuota database hampir penuh ({databases.length}/{maxDatabases}). Tersisa{" "}
            {remainingSlots} slot database.
          </span>
          <Link
            to="/panel/billing"
            className="font-medium text-brand-accent hover:underline focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
          >
            Tingkatkan Paket
          </Link>
        </div>
      ) : null}

      {/* Error State */}
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadData(true)}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      {/* Summary Strip */}
      <section
        aria-label="Ringkasan database"
        className="surface-card grid grid-cols-1 divide-y divide-border-hairline rounded-lg sm:grid-cols-3 sm:divide-x sm:divide-y-0"
      >
        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">Kuota database</p>
          <p className="mt-1.5 text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            <span>{overview ? databases.length : "-"}</span>
            {overview ? (
              <span className="ml-1 text-sm font-normal text-text-muted">/ {maxDatabases}</span>
            ) : null}
          </p>
          {overview ? (
            <QuotaMeter
              used={databases.length}
              max={maxDatabases}
              label="Kuota database"
              className="mt-2.5"
            />
          ) : null}
          <p className="mt-1.5 text-[12.5px] text-text-secondary tabular-nums">{quotaHint}</p>
          {totalSizeBytes !== null ? (
            <p className="mt-1 font-mono text-[12px] text-text-muted tabular-nums">
              Total ukuran: {formatBytes(totalSizeBytes)}
            </p>
          ) : null}
        </div>

        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">Host koneksi</p>
          <div className="mt-1.5 flex items-center gap-1.5">
            <span className="text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
              {displayHost}
            </span>
            <CopyButton
              value={displayHost}
              variant="ghost"
              size="icon"
              showLabel={false}
              label="Salin host database"
              copiedMessage="Host database disalin"
              className="h-11 w-11 sm:h-7 sm:w-7 text-text-muted hover:text-text-primary"
            />
          </div>
          <p className="mt-1 text-[12.5px] text-text-secondary tabular-nums">Port 3306 · MariaDB lokal</p>
        </div>

        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">Awalan Nama Database</p>
          <p className="mt-1.5 truncate text-[24px] font-semibold tracking-tight text-text-primary">
            {username ? `${username}_` : "-"}
          </p>
          <p className="mt-1 text-[12.5px] text-text-secondary tabular-nums">
            Maksimal {MAX_DB_IDENTIFIER_LENGTH} karakter total
          </p>
        </div>
      </section>

      {/* 1-Row Toolbar */}
      <div className="relative w-full sm:max-w-sm">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
          strokeWidth={1.5}
        />
        <Label htmlFor={searchId} className="sr-only">
          Cari database
        </Label>
        <Input
          ref={searchInputRef}
          id={searchId}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari nama database atau username..."
          autoComplete="off"
          className="pl-9 pr-9"
        />
        {query ? (
          <button
            type="button"
            onClick={() => setQuery("")}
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

      {/* Hairline Table Frame */}
      <div className="surface-card overflow-hidden rounded-lg">
        {loading ? (
          <div aria-busy="true">
            <SkeletonTableRows rows={3} cols={6} />
          </div>
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Database</TableHead>
                  <TableHead>Username</TableHead>
                  <TableHead>Host</TableHead>
                  <TableHead data-numeric>Ukuran</TableHead>
                  <TableHead>Dibuat</TableHead>
                  <TableHead className="text-right">
                    <span className="sr-only">Aksi</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 ? (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={6} className="p-0">
                      <EmptyState
                        icon="databases"
                        className="rounded-none border-0 bg-transparent py-12"
                        title={
                          databases.length === 0
                            ? "Belum ada database"
                            : "Tidak ada database yang cocok"
                        }
                        description={
                          databases.length === 0
                            ? "Buat database MariaDB untuk proyek PHP Anda."
                            : "Ubah kata kunci pencarian."
                        }
                        action={
                          databases.length === 0 ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={openCreateDrawer}
                              disabled={atQuota}
                            >
                              <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                              <span>Buat Database</span>
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => setQuery("")}
                            >
                              Reset filter
                            </Button>
                          )
                        }
                      />
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((db) => {
                    const isBusy = busyId === db.id;
                    return (
                      <TableRow key={db.id}>
                        <TableCell>
                          <div className="inline-flex items-center gap-1.5 font-mono text-xs font-medium text-text-primary tabular-nums">
                            <span>{db.db_name}</span>
                            <CopyButton
                              value={db.db_name}
                              variant="ghost"
                              size="icon"
                              showLabel={false}
                              label={`Salin ${db.db_name}`}
                              copiedMessage="Nama database disalin"
                              className="h-11 w-11 sm:h-7 sm:w-7 text-text-muted hover:text-text-primary"
                            />
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="inline-flex items-center gap-1.5 font-mono text-xs text-text-primary">
                            <span>{db.db_user}</span>
                            <CopyButton
                              value={db.db_user}
                              variant="ghost"
                              size="icon"
                              showLabel={false}
                              label={`Salin ${db.db_user}`}
                              copiedMessage="Username database disalin"
                              className="h-11 w-11 sm:h-7 sm:w-7 text-text-muted hover:text-text-primary"
                            />
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs text-text-secondary tabular-nums">
                          {displayHost}
                        </TableCell>
                        <TableCell data-numeric className="whitespace-nowrap font-mono text-xs text-text-secondary tabular-nums">
                          {db.size_bytes !== null ? formatBytes(db.size_bytes) : "-"}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-text-secondary tabular-nums">{formatTimestamp(db.created_at)}
                        </TableCell>
                        <TableCell className="text-right">
                          <DropdownMenu modal={false}>
                            <DropdownMenuTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                disabled={isBusy}
                                loading={isBusy}
                                aria-label={`Aksi untuk ${db.db_name}`}
                              >
                                {isBusy ? null : (
                                  <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
                                )}
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              align="end"
                              onPointerDownOutside={() => {
                                closedRowMenuByPointerRef.current = true;
                              }}
                              onCloseAutoFocus={(event) => {
                                if (pendingModalRef.current) {
                                  event.preventDefault();
                                  pendingModalRef.current = false;
                                  closedRowMenuByPointerRef.current = false;
                                  return;
                                }
                                if (closedRowMenuByPointerRef.current) {
                                  event.preventDefault();
                                  closedRowMenuByPointerRef.current = false;
                                }
                              }}
                            >
                              <DropdownMenuItem
                                disabled={isImpersonating}
                                onPointerDown={() => {
                                  closedRowMenuByPointerRef.current = true;
                                }}
                                onSelect={() => void handleResetPassword(db)}
                              >
                                <KeyRound
                                  className="h-4 w-4 text-text-secondary"
                                  strokeWidth={1.5}
                                />
                                <span>Reset Password</span>
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onPointerDown={() => {
                                  closedRowMenuByPointerRef.current = true;
                                }}
                                onSelect={() => {
                                  pendingModalRef.current = true;
                                  setDeleteError(null);
                                  setDeleteTarget(db);
                                }}
                                className="text-destructive data-[highlighted]:bg-destructive/10"
                              >
                                <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                                <span>Hapus Database</span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-hairline px-4 py-2.5 font-mono text-[11px] tabular-nums text-text-muted">
              <span>
                {filtered.length} dari {databases.length} database
              </span>
              <div className="flex items-center gap-3">
                {totalSizeBytes !== null ? (
                  <span>Total ukuran: {formatBytes(totalSizeBytes)}</span>
                ) : null}
                {hasActiveFilter ? <span>Filter aktif</span> : null}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Create Database Drawer (460px) */}
      <Drawer
        open={createOpen}
        onOpenChange={(open) => {
          if (!creating) {
            if (!open) closeCreateDrawer();
            else setCreateOpen(true);
          }
        }}
      >
        <DrawerContent>
          <DrawerHeader
            title="Buat Database"
            description="Buat database MariaDB baru beserta akun akses khusus untuk aplikasi Anda."
          />
          <form onSubmit={(e) => void handleCreateSubmit(e)} className="flex min-h-0 flex-1 flex-col">
            <DrawerBody className="space-y-5">
              <div>
                <Label htmlFor={suffixInputId}>Nama Database</Label>
                <div className="mt-1.5 flex items-stretch">
                  <span className="inline-flex shrink-0 items-center rounded-l-md border border-r-0 border-input bg-surface-inset px-3 font-mono text-xs text-text-secondary">
                    {username}_
                  </span>
                  <Input
                    id={suffixInputId}
                    value={dbSuffix}
                    onChange={(event) => setDbSuffix(event.target.value.toLowerCase())}
                    placeholder="app_db"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={16}
                    disabled={creating}
                    className="rounded-l-none font-mono"
                    autoFocus
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-mono text-text-muted">
                    Hasil: {combinedName}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 font-mono tabular-nums",
                      exceedsLength ? "text-destructive" : "text-text-muted",
                    )}
                  >
                    {combinedLength} / {MAX_DB_IDENTIFIER_LENGTH}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-text-muted">
                  Gunakan huruf kecil, angka, atau underscore (1 sampai 16 karakter).
                </p>
              </div>

              {overview ? (
                <div className="rounded-md border border-border-hairline bg-surface-inset px-3.5 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-text-secondary">Kuota database</span>
                    <span className="font-mono text-xs tabular-nums text-text-primary">
                      {databases.length} / {maxDatabases}
                    </span>
                  </div>
                  <QuotaMeter
                    used={databases.length}
                    max={maxDatabases}
                    label="Kuota database"
                    className="mt-2"
                  />
                </div>
              ) : null}

              {createError ? (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {createError}
                </p>
              ) : null}
            </DrawerBody>
            <DrawerFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={closeCreateDrawer}
                disabled={creating}
              >
                Batal
              </Button>
              <Button type="submit" loading={creating} disabled={exceedsLength}>
                {creating ? "Membuat..." : "Buat Database"}
              </Button>
            </DrawerFooter>
          </form>
        </DrawerContent>
      </Drawer>

      {/* One-Time Password Modal */}
      {credentialModal ? (
        <OneTimePasswordModal
          open={true}
          title={credentialModal.title}
          description={credentialModal.description}
          extraFields={credentialModal.extraFields}
          passwordLabel="Password Database"
          password={credentialModal.password}
          copySnippet={{
            value: credentialModal.envSnippet,
            label: "Salin Format .env",
            copiedMessage: "Snippet .env disalin",
          }}
          note={`Hubungkan dari PHP menggunakan host "127.0.0.1" atau "localhost".`}
          onAcknowledge={() => setCredentialModal(null)}
        />
      ) : null}

      {/* Typed Delete Confirmation */}
      <DestructiveConfirmModal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Hapus Database"
        description={
          deleteTarget
            ? `Database "${deleteTarget.db_name}" dan akun akses "${deleteTarget.db_user}" akan dihapus permanen beserta seluruh datanya.`
            : ""
        }
        targetLabel="nama database"
        targetValue={deleteTarget?.db_name ?? ""}
        confirmLabel="Hapus Database"
        submitting={deleting}
        error={deleteError}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
