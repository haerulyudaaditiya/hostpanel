import {
  KeyRound,
  Layers,
  LogIn,
  MoreHorizontal,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldOff,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { EmptyState } from "@/components/shared/empty-state";
import { Modal } from "@/components/shared/modal";
import { OneTimePasswordModal } from "@/components/shared/one-time-password-modal";
import { UserStatusBadge } from "@/components/shared/status-indicator";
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
import { SegmentedControl, type SegmentedOption } from "@/components/ui/segmented-control";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ApiError, api, formatIDR, type Plan, type User, type UserStatus } from "@/lib/api";
import { formatApiError } from "@/lib/error-messages";
import { useAuth } from "@/lib/auth";
import { formatDateID } from "@/lib/billing";
import { formatTimestamp } from "@/lib/format";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { cn } from "@/lib/utils";

type StatusFilter = "all" | UserStatus;

interface BusyState {
  userId: number;
  action: "approve" | "suspend" | "reset" | "impersonate";
}

interface OtpModalState {
  title: string;
  description: string;
  username: string;
  passwordLabel: string;
  password: string;
  note?: string;
}

const FILTER_OPTIONS: SegmentedOption<StatusFilter>[] = [
  { value: "all", label: "Semua" },
  { value: "onboarding", label: "Penyiapan" },
  { value: "pending", label: "Menunggu" },
  { value: "active", label: "Aktif" },
  { value: "suspended", label: "Ditangguhkan" },
];

function parseStatusFilter(raw: string | null): StatusFilter {
  if (raw === "onboarding" || raw === "pending" || raw === "active" || raw === "suspended") {
    return raw;
  }
  return "all";
}

function userDisplayHandle(u: User): string {
  return u.username ?? u.email;
}

export function AdminUsersPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filter, setFilter] = useState<StatusFilter>(() =>
    parseStatusFilter(searchParams.get("status")),
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [users, setUsers] = useState<User[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [plansLoading, setPlansLoading] = useState(false);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyState, setBusyState] = useState<BusyState | null>(null);

  const [otpModal, setOtpModal] = useState<OtpModalState | null>(null);
  const [planModalUser, setPlanModalUser] = useState<User | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<number>(0);
  const [planError, setPlanError] = useState<string | null>(null);
  const [savingPlan, setSavingPlan] = useState(false);

  const [resetTarget, setResetTarget] = useState<User | null>(null);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const [reset2FATarget, setReset2FATarget] = useState<User | null>(null);
  const [resetting2FA, setResetting2FA] = useState(false);
  const [reset2FAError, setReset2FAError] = useState<string | null>(null);

  const [suspendTarget, setSuspendTarget] = useState<User | null>(null);
  const [suspending, setSuspending] = useState(false);
  const [suspendError, setSuspendError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<User | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const pendingModalRef = useRef(false);
  const closedByPointerRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);
  const navigate = useNavigate();
  const { user: currentUser, refresh: refreshAuth } = useAuth();
  const planSelectId = useId();
  const searchInputId = useId();

  useEffect(() => {
    setFilter(parseStatusFilter(searchParams.get("status")));
  }, [searchParams]);

  const loadUsers = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await api.adminListUsers();
      setUsers(data);
    } catch (err) {
      const message = formatApiError(err, "Gagal memuat daftar pengguna.");
      setError(message);
      if (silent) {
        toast.error(message);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const loadPlans = useCallback(async () => {
    setPlansLoading(true);
    setPlansError(null);
    try {
      const allPlans = await api.adminListPlans();
      const activePlans = allPlans.filter((p) => p.is_active);
      setPlans(activePlans);
      setSelectedPlanId((prev) => (prev > 0 ? prev : activePlans[0]?.id ?? 0));
    } catch (err) {
      setPlansError(formatApiError(err, "Gagal memuat daftar paket aktif."));
    } finally {
      setPlansLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers(false);
  }, [loadUsers]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  const counts = useMemo(() => {
    let onboarding = 0;
    let active = 0;
    let pending = 0;
    let suspended = 0;
    for (const u of users) {
      if (u.status === "onboarding") onboarding += 1;
      else if (u.status === "active") active += 1;
      else if (u.status === "pending") pending += 1;
      else if (u.status === "suspended") suspended += 1;
    }
    return { total: users.length, onboarding, active, pending, suspended };
  }, [users]);

  const trimmedSearch = searchQuery.trim().toLowerCase();

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (filter !== "all" && u.status !== filter) {
        return false;
      }
      if (!trimmedSearch) {
        return true;
      }
      return (
        u.name.toLowerCase().includes(trimmedSearch) ||
        (u.username ?? "").toLowerCase().includes(trimmedSearch) ||
        u.email.toLowerCase().includes(trimmedSearch) ||
        (u.plan?.name ?? "").toLowerCase().includes(trimmedSearch)
      );
    });
  }, [users, filter, trimmedSearch]);

  function handleSelectFilter(next: StatusFilter) {
    setFilter(next);
    if (next === "all") {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ status: next }, { replace: true });
    }
  }

  async function handleApprove(target: User) {
    setBusyState({ userId: target.id, action: "approve" });
    setError(null);
    try {
      const res = await api.adminApproveUser(target.id);
      const handle = userDisplayHandle(res.user);
      toast.success(`Akun ${handle} diaktifkan`);
      await loadUsers(true);
    } catch (err) {
      const message =
        err instanceof ApiError && err.code === "EMAIL_NOT_VERIFIED"
          ? "Pengguna belum memverifikasi alamat emailnya."
          : formatApiError(err, "Gagal mengaktifkan akun.");
      setError(message);
      toast.error(message);
    } finally {
      setBusyState(null);
    }
  }

  async function handleConfirmSuspend() {
    if (!suspendTarget) {
      return;
    }
    const target = suspendTarget;
    const nextSuspended = target.status !== "suspended";
    setSuspending(true);
    setSuspendError(null);
    setBusyState({ userId: target.id, action: "suspend" });
    try {
      if (nextSuspended) {
        await api.adminSuspendUser(target.id);
        toast.success(`Akun ${userDisplayHandle(target)} ditangguhkan`);
      } else {
        await api.adminUnsuspendUser(target.id);
        toast.success(`Akun ${userDisplayHandle(target)} diaktifkan kembali`);
      }
      setSuspendTarget(null);
      await loadUsers(true);
    } catch (err) {
      const message = formatApiError(err, "Gagal memperbarui status pengguna.");
      setSuspendError(message);
      toast.error(message);
    } finally {
      setSuspending(false);
      setBusyState(null);
    }
  }

  async function handleImpersonate(target: User) {
    setBusyState({ userId: target.id, action: "impersonate" });
    setError(null);
    try {
      await api.adminImpersonateUser(target.id);
      await refreshAuth();
      toast.success(`Mode Bantuan Admin aktif untuk ${userDisplayHandle(target)}`);
      navigate("/panel", { replace: true });
    } catch (err) {
      const message = formatApiError(err, "Gagal memulai Bantuan Admin.");
      setError(message);
      toast.error(message);
    } finally {
      setBusyState(null);
    }
  }

  async function handleConfirmResetPassword() {
    if (!resetTarget) {
      return;
    }
    const target = resetTarget;
    setResettingPassword(true);
    setResetError(null);
    setBusyState({ userId: target.id, action: "reset" });
    try {
      const res = await api.adminResetUserPassword(target.id);
      setResetTarget(null);
      toast.success(`Password panel ${res.username} direset`);
      setOtpModal({
        title: "Reset Password Panel",
        description: `Password sementara telah dibuat untuk ${res.username}. Semua sesi masuk sebelumnya telah diakhiri.`,
        username: res.username,
        passwordLabel: "Password Panel Sementara",
        password: res.temporary_password,
      });
    } catch (err) {
      const message = formatApiError(err, "Gagal mereset password.");
      setResetError(message);
      toast.error(message);
    } finally {
      setResettingPassword(false);
      setBusyState(null);
    }
  }

  async function handleConfirmReset2FA() {
    if (!reset2FATarget) {
      return;
    }
    setResetting2FA(true);
    setReset2FAError(null);
    try {
      await api.adminResetUser2FA(reset2FATarget.id);
      const handle = userDisplayHandle(reset2FATarget);
      setReset2FATarget(null);
      toast.success(`2FA untuk ${handle} direset`);
      await loadUsers(true);
    } catch (err) {
      const message = formatApiError(err, "Gagal mereset 2FA pengguna.");
      setReset2FAError(message);
      toast.error(message);
    } finally {
      setResetting2FA(false);
    }
  }

  function openPlanDrawer(target: User) {
    setPlanError(null);
    setPlanModalUser(target);
    const fallbackPlanId = target.plan_id ?? plans[0]?.id ?? 0;
    setSelectedPlanId(fallbackPlanId);
    if (plans.length === 0 && !plansLoading) {
      void loadPlans();
    }
  }

  async function handlePlanSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!planModalUser || selectedPlanId <= 0) {
      setPlanError("Pilih paket aktif terlebih dahulu.");
      return;
    }
    setSavingPlan(true);
    setPlanError(null);
    try {
      const updated = await api.adminUpdateUserPlan(planModalUser.id, selectedPlanId);
      setPlanModalUser(null);
      toast.success(`Paket hosting ${userDisplayHandle(updated)} diperbarui`);
      await loadUsers(true);
    } catch (err) {
      setPlanError(formatApiError(err, "Gagal mengubah paket pengguna."));
    } finally {
      setSavingPlan(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      const deletedHandle = userDisplayHandle(deleteTarget);
      await api.adminDeleteUser(deleteTarget.id);
      setDeleteTarget(null);
      toast.success(`Akun ${deletedHandle} dihapus permanen`);
      await loadUsers(true);
    } catch (err) {
      setDeleteError(formatApiError(err, "Gagal menghapus pengguna."));
    } finally {
      setDeleting(false);
    }
  }

  const suspendWillPause = suspendTarget !== null && suspendTarget.status !== "suspended";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-text-muted tabular-nums">
          {loading && users.length === 0
            ? "Memuat pengguna..."
            : `${counts.total} akun · ${counts.pending} menunggu`}
        </p>
        <Button
          type="button"
          variant="secondary"
          onClick={() => void loadUsers(true)}
          disabled={loading || refreshing}
        >
          <RefreshCw
            className={cn("h-4 w-4", (loading || refreshing) && "animate-spin motion-reduce:animate-none")}
            strokeWidth={1.5}
          />
          <span>{refreshing ? "Memuat..." : "Muat ulang"}</span>
        </Button>
      </div>

      <section
        aria-label="Ringkasan pengguna"
        className="surface-card grid grid-cols-2 overflow-hidden rounded-lg lg:grid-cols-4 lg:divide-x lg:divide-border-hairline"
      >
        <div className="border-b border-r border-border-hairline px-5 py-4 lg:border-b-0 lg:border-r-0">
          <p className="text-[12.5px] font-medium text-text-muted">Total Pengguna</p>
          <p className="mt-1.5 text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {loading && users.length === 0 ? "-" : counts.total}
          </p>
          {counts.onboarding > 0 ? (
            <p className="mt-1 text-xs text-text-muted tabular-nums">
              {counts.onboarding} dalam penyiapan
            </p>
          ) : null}
        </div>
        <div className="border-b border-border-hairline px-5 py-4 lg:border-b-0">
          <p className="text-[12.5px] font-medium text-text-muted">Aktif</p>
          <p className="mt-1.5 text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {loading && users.length === 0 ? "-" : counts.active}
          </p>
        </div>
        <div className="border-r border-border-hairline px-5 py-4 lg:border-r-0">
          <p className="text-[12.5px] font-medium text-text-muted">Menunggu Persetujuan</p>
          <p
            className={cn(
              "mt-1.5 text-[24px] font-semibold tracking-tight tabular-nums",
              counts.pending > 0 ? "text-status-pending" : "text-text-primary",
            )}
          >
            {loading && users.length === 0 ? "-" : counts.pending}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-[12.5px] font-medium text-text-muted">Ditangguhkan</p>
          <p className="mt-1.5 text-[24px] font-semibold tracking-tight text-text-primary tabular-nums">
            {loading && users.length === 0 ? "-" : counts.suspended}
          </p>
        </div>
      </section>

      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Label htmlFor={searchInputId} className="sr-only">
            Cari pengguna
          </Label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
            strokeWidth={1.5}
          />
          <Input
            ref={searchInputRef}
            id={searchInputId}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama, username, email, atau paket..."
            autoComplete="off"
            className="pl-9 pr-9"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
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

        <div className="min-w-0 max-w-full overflow-x-auto pb-0.5">
          <SegmentedControl
            ariaLabel="Filter status pengguna"
            size="sm"
            value={filter}
            onChange={handleSelectFilter}
            options={FILTER_OPTIONS}
            className="w-max"
          />
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm text-text-primary"
        >
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadUsers(true)}>
            Coba lagi
          </Button>
        </div>
      ) : null}

      {loading && users.length === 0 ? (
        <div className="surface-card overflow-hidden rounded-lg" aria-busy="true">
          <SkeletonTableRows rows={5} cols={5} />
        </div>
      ) : filteredUsers.length === 0 ? (
        <EmptyState
          icon="users"
          title={trimmedSearch || filter !== "all" ? "Tidak ada pengguna yang cocok" : "Belum ada akun pengguna"}
          description={
            trimmedSearch
              ? "Coba kata kunci lain."
              : filter === "all"
                ? "Akun klien yang mendaftar tampil di sini."
                : "Tidak ada akun dengan status ini."
          }
          action={
            trimmedSearch || filter !== "all" ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearchQuery("");
                  handleSelectFilter("all");
                }}
              >
                Reset Filter
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div
          role="region"
          aria-label="Tabel pengguna"
          className={cn(
            "surface-card overflow-hidden rounded-lg transition-opacity duration-150",
            refreshing && "opacity-70",
          )}
        >
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Pengguna</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Paket & Kuota</TableHead>
                <TableHead>Terdaftar</TableHead>
                <TableHead className="text-right">Aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredUsers.map((u) => {
                const isSelf = currentUser?.id === u.id;
                const isAdmin = u.role === "admin";
                const isBusy = busyState?.userId === u.id;
                const isApproving = isBusy && busyState.action === "approve";
                const isMenuBusy = isBusy && !isApproving;

                return (
                  <TableRow key={u.id}>
                    <TableCell className="align-top">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-medium text-text-primary">{u.name}</span>
                        {isAdmin ? (
                          <span className="font-mono text-[11px] font-medium text-brand-accent">
                            · admin
                          </span>
                        ) : null}
                        {u.google_linked ? (
                          <span className="font-mono text-[11px] text-text-muted">· Google</span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1">
                        {u.username ? (
                          <>
                            <span className="font-mono text-xs text-text-secondary">
                              {u.username}
                            </span>
                            <CopyButton
                              value={u.username}
                              variant="ghost"
                              size="icon"
                              showLabel={false}
                              label={`Salin ${u.username}`}
                              copiedMessage="Username disalin"
                              className="h-11 w-11 sm:h-6 sm:w-6"
                            />
                          </>
                        ) : (
                          <span className="text-xs italic text-text-muted">Belum diatur</span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <p className="text-xs text-text-muted">{u.email}</p>
                        {!u.email_verified ? (
                          <span className="text-[11px] font-medium text-status-pending">
                            Email belum terverifikasi
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="align-top">
                      <UserStatusBadge status={u.status} />
                      {u.status === "suspended" && u.suspend_reason ? (
                        <p className="mt-1 text-[11px] text-text-muted">
                          Alasan: {u.suspend_reason === "billing" ? "Tagihan" : "Admin"}
                        </p>
                      ) : null}
                      {u.expires_at ? (
                        <p className="mt-1 font-mono text-[11px] text-text-muted tabular-nums">
                          Aktif s.d. {formatDateID(u.expires_at)}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className="align-top">
                      {u.plan ? (
                        <div>
                          <p className="font-mono text-xs font-medium text-text-primary">
                            {u.plan.name}
                          </p>
                          <p className="mt-1 font-mono text-xs text-text-muted tabular-nums">
                            {u.plan.max_domains} domain · {u.plan.max_databases} database ·{" "}
                            {u.plan.disk_quota_mb} MB
                          </p>
                        </div>
                      ) : (
                        <span className="font-mono text-xs text-text-muted">-</span>
                      )}
                    </TableCell>
                    <TableCell className="align-top text-xs text-text-muted tabular-nums whitespace-nowrap">{formatTimestamp(u.created_at)}
                    </TableCell>
                    <TableCell className="align-top">
                      <div className="flex items-center justify-end gap-1.5">
                        {!isAdmin && u.status === "pending" ? (
                          u.unpaid_registration_invoice_number ? (
                            <Link
                              to={`/admin/billing?q=${encodeURIComponent(u.unpaid_registration_invoice_number)}`}
                              className={cn(
                                buttonVariants({ variant: "secondary", size: "sm" }),
                                "border-brand-accent/40 text-brand-accent [@media(hover:hover)]:hover:border-brand-accent/60 [@media(hover:hover)]:hover:bg-brand-accent/10",
                              )}
                            >
                              Proses di Tagihan
                            </Link>
                          ) : u.email_verified ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              loading={isApproving}
                              disabled={isBusy}
                              onClick={() => void handleApprove(u)}
                              className="border-brand-accent/40 text-brand-accent [@media(hover:hover)]:hover:border-brand-accent/60 [@media(hover:hover)]:hover:bg-brand-accent/10"
                            >
                              <span>Setujui</span>
                            </Button>
                          ) : (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span
                                  tabIndex={0}
                                  className="inline-flex rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
                                >
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    disabled
                                    className="pointer-events-none"
                                  >
                                    <span>Setujui</span>
                                  </Button>
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>Pengguna belum memverifikasi email</TooltipContent>
                            </Tooltip>
                          )
                        ) : null}

                        <DropdownMenu modal={false}>
                          <DropdownMenuTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              loading={isMenuBusy}
                              disabled={isBusy}
                              aria-label={`Aksi untuk ${userDisplayHandle(u)}`}
                              onPointerDown={() => {
                                closedByPointerRef.current = true;
                              }}
                              className="h-11 w-11 sm:h-8 sm:w-8 focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent"
                            >
                              {isMenuBusy ? null : (
                                <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
                              )}
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            align="end"
                            className="w-52"
                            onPointerDownOutside={() => {
                              closedByPointerRef.current = true;
                            }}
                            onCloseAutoFocus={(event) => {
                              if (pendingModalRef.current) {
                                event.preventDefault();
                                pendingModalRef.current = false;
                                closedByPointerRef.current = false;
                                return;
                              }
                              if (closedByPointerRef.current) {
                                event.preventDefault();
                                closedByPointerRef.current = false;
                              }
                            }}
                          >
                            {!isAdmin && u.status === "active" ? (
                              <>
                                <DropdownMenuItem
                                  onPointerDown={() => {
                                    closedByPointerRef.current = true;
                                  }}
                                  onSelect={() => {
                                    void handleImpersonate(u);
                                  }}
                                >
                                  <LogIn className="h-4 w-4 text-brand-accent" strokeWidth={1.5} />
                                  <span>Mulai Bantuan Admin</span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onPointerDown={() => {
                                    closedByPointerRef.current = true;
                                  }}
                                  onSelect={() => {
                                    pendingModalRef.current = true;
                                    setSuspendError(null);
                                    setSuspendTarget(u);
                                  }}
                                >
                                  <Pause className="h-4 w-4 text-status-pending" strokeWidth={1.5} />
                                  <span>Tangguhkan Akun</span>
                                </DropdownMenuItem>
                              </>
                            ) : null}

                            {!isAdmin && u.status === "suspended" ? (
                              <DropdownMenuItem
                                onPointerDown={() => {
                                  closedByPointerRef.current = true;
                                }}
                                onSelect={() => {
                                  pendingModalRef.current = true;
                                  setSuspendError(null);
                                  setSuspendTarget(u);
                                }}
                              >
                                <Play className="h-4 w-4 text-status-active" strokeWidth={1.5} />
                                <span>Aktifkan Kembali</span>
                              </DropdownMenuItem>
                            ) : null}

                            {!isAdmin ? (
                              <DropdownMenuItem
                                onPointerDown={() => {
                                  closedByPointerRef.current = true;
                                }}
                                onSelect={() => {
                                  pendingModalRef.current = true;
                                  openPlanDrawer(u);
                                }}
                              >
                                <Layers className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                                <span>Ubah Paket</span>
                              </DropdownMenuItem>
                            ) : null}

                            {u.status !== "onboarding" && u.username ? (
                              <DropdownMenuItem
                                onPointerDown={() => {
                                  closedByPointerRef.current = true;
                                }}
                                onSelect={() => {
                                  pendingModalRef.current = true;
                                  setResetError(null);
                                  setResetTarget(u);
                                }}
                              >
                                <KeyRound className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                                <span>Reset Password Panel</span>
                              </DropdownMenuItem>
                            ) : null}

                            {!isAdmin && u.totp_enabled ? (
                              <DropdownMenuItem
                                onPointerDown={() => {
                                  closedByPointerRef.current = true;
                                }}
                                onSelect={() => {
                                  pendingModalRef.current = true;
                                  setReset2FAError(null);
                                  setReset2FATarget(u);
                                }}
                              >
                                <ShieldOff className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                                <span>Reset 2FA</span>
                              </DropdownMenuItem>
                            ) : null}

                            {!isAdmin && !isSelf ? (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  onPointerDown={() => {
                                    closedByPointerRef.current = true;
                                  }}
                                  onSelect={() => {
                                    pendingModalRef.current = true;
                                    setDeleteError(null);
                                    setDeleteTarget(u);
                                  }}
                                  className="text-destructive data-[highlighted]:bg-destructive/10"
                                >
                                  <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                                  <span>Hapus Akun</span>
                                </DropdownMenuItem>
                              </>
                            ) : null}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <Drawer
        open={planModalUser !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !savingPlan) {
            setPlanModalUser(null);
          }
        }}
      >
        <DrawerContent
          onEscapeKeyDown={(event) => {
            if (savingPlan) {
              event.preventDefault();
            }
          }}
          onPointerDownOutside={(event) => {
            if (savingPlan) {
              event.preventDefault();
            }
          }}
        >
          <DrawerHeader
            title="Ubah Paket"
            description={
              planModalUser
                ? `Tetapkan paket hosting aktif untuk akun ${userDisplayHandle(planModalUser)}.`
                : undefined
            }
          />
          <form onSubmit={(e) => void handlePlanSubmit(e)} className="flex min-h-0 flex-1 flex-col">
            <DrawerBody className="space-y-4">
              <div>
                <Label htmlFor={planSelectId}>Paket Hosting</Label>
                <Select
                  id={planSelectId}
                  wrapperClassName="mt-1.5 w-full"
                  value={selectedPlanId}
                  onChange={(e) => setSelectedPlanId(Number(e.target.value))}
                  disabled={savingPlan || plansLoading || plans.length === 0}
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {formatIDR(p.price_idr)} ({p.max_domains} domain,{" "}
                      {p.max_databases} database, {p.disk_quota_mb} MB)
                    </option>
                  ))}
                </Select>
              </div>

              {plansError ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-text-primary"
                >
                  <span>{plansError}</span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void loadPlans()}
                    disabled={plansLoading}
                  >
                    Coba lagi
                  </Button>
                </div>
              ) : null}

              {planError ? (
                <p role="alert" className="text-xs text-destructive">
                  {planError}
                </p>
              ) : null}
            </DrawerBody>

            <DrawerFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPlanModalUser(null)}
                disabled={savingPlan}
              >
                Batal
              </Button>
              <Button type="submit" loading={savingPlan} disabled={plans.length === 0}>
                Simpan Paket
              </Button>
            </DrawerFooter>
          </form>
        </DrawerContent>
      </Drawer>

      <Modal
        open={suspendTarget !== null}
        onClose={() => {
          if (!suspending) {
            setSuspendTarget(null);
          }
        }}
        title={suspendWillPause ? "Tangguhkan Akun" : "Aktifkan Kembali Akun"}
        description={
          suspendTarget
            ? suspendWillPause
              ? `Akses panel, situs web, dan SFTP untuk akun ${userDisplayHandle(suspendTarget)} akan dihentikan sementara.`
              : `Akses panel, situs web, dan SFTP untuk akun ${userDisplayHandle(suspendTarget)} akan dipulihkan.`
            : undefined
        }
        dismissible={!suspending}
      >
        <div className="space-y-4">
          {suspendError ? (
            <p role="alert" className="text-xs text-destructive">
              {suspendError}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setSuspendTarget(null)}
              disabled={suspending}
            >
              Batal
            </Button>
            <Button
              type="button"
              variant={suspendWillPause ? "destructive" : "primary"}
              loading={suspending}
              onClick={() => void handleConfirmSuspend()}
            >
              {suspendWillPause ? "Tangguhkan" : "Aktifkan Kembali"}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={resetTarget !== null}
        onClose={() => {
          if (!resettingPassword) {
            setResetTarget(null);
          }
        }}
        title="Reset Password Panel"
        description={
          resetTarget
            ? `Password sementara akan dibuat untuk ${userDisplayHandle(resetTarget)} dan semua sesi aktif sebelumnya akan diakhiri.`
            : undefined
        }
        dismissible={!resettingPassword}
      >
        <div className="space-y-4">
          {resetError ? (
            <p role="alert" className="text-xs text-destructive">
              {resetError}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setResetTarget(null)}
              disabled={resettingPassword}
            >
              Batal
            </Button>
            <Button
              type="button"
              variant="destructive"
              loading={resettingPassword}
              onClick={() => void handleConfirmResetPassword()}
            >
              {resettingPassword ? "Memproses..." : "Ya, Reset Password"}
            </Button>
          </div>
        </div>
      </Modal>

      <OneTimePasswordModal
        open={otpModal !== null}
        title={otpModal?.title ?? ""}
        description={otpModal?.description ?? ""}
        username={otpModal?.username}
        passwordLabel={otpModal?.passwordLabel}
        password={otpModal?.password ?? ""}
        note={otpModal?.note}
        onAcknowledge={() => setOtpModal(null)}
      />

      <DestructiveConfirmModal
        open={reset2FATarget !== null}
        onClose={() => setReset2FATarget(null)}
        title="Reset 2FA Pengguna"
        description={
          reset2FATarget
            ? `2FA untuk ${userDisplayHandle(reset2FATarget)} akan dinonaktifkan dan semua sesi aktif sebelumnya akan dicabut.`
            : ""
        }
        targetLabel={reset2FATarget?.username ? "username" : "email"}
        targetValue={reset2FATarget?.username || reset2FATarget?.email || ""}
        confirmLabel="Reset 2FA"
        submitting={resetting2FA}
        error={reset2FAError}
        onConfirm={handleConfirmReset2FA}
      />

      <DestructiveConfirmModal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Hapus Akun Pengguna"
        description={
          deleteTarget && (deleteTarget.status === "onboarding" || deleteTarget.status === "pending")
            ? "Akun ini belum aktif di server hosting. Tindakan ini akan menghapus data akun secara permanen."
            : "Tindakan ini akan menghapus permanen semua domain, database MariaDB, file, akses SFTP, dan data akun milik pengguna ini."
        }
        targetLabel={deleteTarget?.username ? "username" : "email"}
        targetValue={deleteTarget?.username || deleteTarget?.email || ""}
        confirmLabel="Hapus Akun"
        submitting={deleting}
        error={deleteError}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
