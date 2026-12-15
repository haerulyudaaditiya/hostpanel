import {
  Check,
  KeyRound,
  Layers,
  MoreHorizontal,
  Pause,
  Play,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CopyButton } from "@/components/shared/copy-button";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { EmptyState } from "@/components/shared/empty-state";
import { Modal } from "@/components/shared/modal";
import { OneTimePasswordModal } from "@/components/shared/one-time-password-modal";
import { UserStatusBadge } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SkeletonTableRows } from "@/components/ui/skeleton";
import { ApiError, api, formatIDR, type Plan, type User, type UserStatus } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatTimestamp } from "@/lib/format";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { cn } from "@/lib/utils";

type StatusFilter = "all" | UserStatus;

interface BusyState {
  userId: number;
  action: "approve" | "suspend" | "reset";
}

interface OtpModalState {
  title: string;
  description: string;
  username: string;
  passwordLabel: string;
  password: string;
  note?: string;
}

const FILTER_TABS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "active", label: "Active" },
  { value: "suspended", label: "Suspended" },
];

function parseStatusFilter(raw: string | null): StatusFilter {
  if (raw === "pending" || raw === "active" || raw === "suspended") {
    return raw;
  }
  return "all";
}

export function AdminUsersPage() {
  const reduceMotion = useReducedMotion();
  const [searchParams, setSearchParams] = useSearchParams();
  const [filter, setFilter] = useState<StatusFilter>(() =>
    parseStatusFilter(searchParams.get("status")),
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [users, setUsers] = useState<User[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyState, setBusyState] = useState<BusyState | null>(null);

  const [otpModal, setOtpModal] = useState<OtpModalState | null>(null);
  const [planModalUser, setPlanModalUser] = useState<User | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<number>(0);
  const [planError, setPlanError] = useState<string | null>(null);
  const [savingPlan, setSavingPlan] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<User | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const pendingModalRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);
  const { user: currentUser } = useAuth();
  const planSelectId = useId();
  const searchInputId = useId();

  const loadUsers = useCallback(async (activeFilter: StatusFilter, silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const data = await api.adminListUsers(activeFilter === "all" ? undefined : activeFilter);
      setUsers(data);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Failed to load users.";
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
    try {
      const allPlans = await api.adminListPlans();
      setPlans(allPlans.filter((p) => p.is_active));
    } catch {
      // Loaded lazily when opening change-plan modal.
    }
  }, []);

  useEffect(() => {
    void loadUsers(filter, false);
  }, [filter, loadUsers]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  const trimmedSearch = searchQuery.trim().toLowerCase();

  const filteredUsers = useMemo(() => {
    if (!trimmedSearch) {
      return users;
    }
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(trimmedSearch) ||
        u.username.toLowerCase().includes(trimmedSearch) ||
        u.email.toLowerCase().includes(trimmedSearch) ||
        (u.plan?.name ?? "").toLowerCase().includes(trimmedSearch),
    );
  }, [users, trimmedSearch]);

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
      toast.success(`Approved account ${res.user.username}`);
      await loadUsers(filter, true);
      if (res.sftp_password) {
        setOtpModal({
          title: "User Approved & Provisioned",
          description: `Account ${res.user.username} is now active.`,
          username: res.user.username,
          passwordLabel: "Initial SFTP Password",
          password: res.sftp_password,
          note: res.sftp_enabled
            ? "SFTP access is enabled on this server. Share this credential securely with the user."
            : "SFTP is currently disabled (SFTP_ENABLED=false), but the OS account password was initialized.",
        });
      }
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Failed to approve user.";
      setError(message);
      toast.error(message);
    } finally {
      setBusyState(null);
    }
  }

  async function handleSuspendToggle(target: User) {
    const nextSuspended = target.status !== "suspended";
    setBusyState({ userId: target.id, action: "suspend" });
    setError(null);
    try {
      if (nextSuspended) {
        await api.adminSuspendUser(target.id);
        toast.success(`Suspended account ${target.username}`);
      } else {
        await api.adminUnsuspendUser(target.id);
        toast.success(`Reactivated account ${target.username}`);
      }
      await loadUsers(filter, true);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Failed to update user status.";
      setError(message);
      toast.error(message);
    } finally {
      setBusyState(null);
    }
  }

  async function handleResetPassword(target: User) {
    setBusyState({ userId: target.id, action: "reset" });
    setError(null);
    try {
      const res = await api.adminResetUserPassword(target.id);
      toast.success(`Panel password reset for ${res.username}`);
      setOtpModal({
        title: "Panel Password Reset",
        description: `A temporary login password was generated for ${res.username}. All previous sessions have been revoked.`,
        username: res.username,
        passwordLabel: "Temporary Panel Password",
        password: res.temporary_password,
      });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Failed to reset password.";
      setError(message);
      toast.error(message);
    } finally {
      setBusyState(null);
    }
  }

  function openPlanModal(target: User) {
    setPlanError(null);
    setPlanModalUser(target);
    const fallbackPlanId = target.plan_id ?? plans[0]?.id ?? 0;
    setSelectedPlanId(fallbackPlanId);
  }

  async function handlePlanSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!planModalUser || selectedPlanId <= 0) {
      setPlanError("Please select an active plan.");
      return;
    }
    setSavingPlan(true);
    setPlanError(null);
    try {
      const updated = await api.adminUpdateUserPlan(planModalUser.id, selectedPlanId);
      setPlanModalUser(null);
      toast.success(`Updated hosting plan for ${updated.username}`);
      await loadUsers(filter, true);
    } catch (err) {
      setPlanError(err instanceof ApiError ? err.message : "Failed to update user plan.");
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
      const deletedUsername = deleteTarget.username;
      await api.adminDeleteUser(deleteTarget.id);
      setDeleteTarget(null);
      toast.success(`Deleted user account ${deletedUsername}`);
      await loadUsers(filter, true);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : "Failed to delete user.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-semibold tracking-tight text-text-primary">Users</h2>
            {!loading ? (
              <span className="rounded-md border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-xs text-text-secondary tabular-nums">
                {filteredUsers.length}
              </span>
            ) : null}
          </div>
          <p className="text-sm text-text-secondary">
            Approve registrations, manage plans, suspend accounts, or reset panel credentials.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void loadUsers(filter, true)}
          disabled={loading || refreshing}
        >
          <RefreshCw
            className={cn("h-3.5 w-3.5", (loading || refreshing) && "animate-spin")}
            strokeWidth={1.75}
          />
          <span>Refresh</span>
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter users by status"
          className="inline-flex flex-wrap items-center rounded-lg border border-border-hairline bg-surface-inset p-1"
        >
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectFilter(tab.value)}
                className={cn(
                  "relative rounded-md px-3 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                  active ? "text-text-primary" : "text-text-secondary hover:text-text-primary",
                )}
              >
                {active ? (
                  <m.span
                    layoutId="admin-users-status-pill"
                    transition={
                      reduceMotion
                        ? { duration: 0 }
                        : { type: "spring", stiffness: 460, damping: 36 }
                    }
                    aria-hidden="true"
                    className="surface-card absolute inset-0 rounded-md"
                  />
                ) : null}
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-72">
          <label htmlFor={searchInputId} className="sr-only">
            Search users
          </label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
            strokeWidth={1.75}
          />
          <Input
            ref={searchInputRef}
            id={searchInputId}
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, username, email..."
            className="h-9 pl-9 pr-8 text-xs"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-text-muted hover:bg-surface-hover hover:text-text-primary cursor-pointer"
            >
              <X className="h-3 w-3" strokeWidth={1.75} />
            </button>
          ) : null}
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

      {loading && users.length === 0 ? (
        <div className="surface-card overflow-hidden rounded-lg">
          <SkeletonTableRows rows={5} cols={5} />
        </div>
      ) : filteredUsers.length === 0 ? (
        <EmptyState
          icon="users"
          title={trimmedSearch ? "No matching users" : "No user accounts found"}
          description={
            trimmedSearch
              ? "Try a different name, username, email, or plan keyword."
              : filter === "all"
                ? "Registered client accounts will appear here."
                : `There are no ${filter} user accounts at the moment.`
          }
          action={
            trimmedSearch ? (
              <Button type="button" variant="secondary" size="sm" onClick={() => setSearchQuery("")}>
                Clear search
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label="Users table"
          className={cn(
            "surface-card overflow-x-auto rounded-lg transition-opacity duration-150",
            refreshing && "opacity-70",
          )}
        >
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-border-hairline bg-surface-inset text-xs font-medium text-text-secondary">
                <th className="px-4 py-3">User</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Plan & Quotas</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-hairline">
              {filteredUsers.map((u) => {
                const isSelf = currentUser?.id === u.id;
                const isAdmin = u.role === "admin";
                const isBusy = busyState?.userId === u.id;
                const isApproving = isBusy && busyState.action === "approve";

                return (
                  <tr key={u.id} className="transition-colors duration-100 hover:bg-surface-hover/50">
                    <td className="px-4 py-3 align-top">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-text-primary">{u.name}</span>
                        {isAdmin ? (
                          <span className="rounded bg-brand-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-medium text-brand-accent">
                            admin
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1">
                        <span className="font-mono text-xs text-text-secondary">{u.username}</span>
                        <CopyButton
                          value={u.username}
                          variant="ghost"
                          size="icon"
                          showLabel={false}
                          label={`Copy ${u.username}`}
                          copiedMessage="Username copied"
                          className="h-6 w-6"
                        />
                      </div>
                      <p className="text-xs text-text-muted">{u.email}</p>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <UserStatusBadge status={u.status} />
                    </td>
                    <td className="px-4 py-3 align-top">
                      {u.plan ? (
                        <div>
                          <span className="inline-flex items-center rounded-md border border-border-hairline bg-surface-inset px-2 py-0.5 text-xs font-medium text-text-primary">
                            {u.plan.name}
                          </span>
                          <p className="mt-1 font-mono text-xs text-text-muted tabular-nums">
                            {u.plan.max_domains} dom · {u.plan.max_databases} db ·{" "}
                            {u.plan.disk_quota_mb} MB
                          </p>
                        </div>
                      ) : (
                        <span className="font-mono text-xs text-text-muted">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top font-mono text-xs text-text-muted tabular-nums whitespace-nowrap">
                      {formatTimestamp(u.created_at)}
                    </td>
                    <td className="px-4 py-3 align-top">
                      <div className="flex items-center justify-end gap-1.5">
                        {!isAdmin && u.status === "pending" ? (
                          <Button
                            type="button"
                            size="sm"
                            loading={isApproving}
                            disabled={isBusy}
                            onClick={() => void handleApprove(u)}
                          >
                            {!isApproving ? <Check className="h-3.5 w-3.5" strokeWidth={1.75} /> : null}
                            <span>Approve</span>
                          </Button>
                        ) : null}

                        <DropdownMenu modal={false}>
                          <DropdownMenuTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              disabled={isBusy}
                              aria-label={`Actions for ${u.username}`}
                              className="h-11 w-11 sm:h-8 sm:w-8"
                            >
                              <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            align="end"
                            className="w-48"
                            onCloseAutoFocus={(event) => {
                              if (pendingModalRef.current) {
                                event.preventDefault();
                                pendingModalRef.current = false;
                              }
                            }}
                          >
                            {!isAdmin && u.status === "pending" ? (
                              <DropdownMenuItem
                                onSelect={() => {
                                  pendingModalRef.current = true;
                                  void handleApprove(u);
                                }}
                              >
                                <Check className="h-4 w-4 text-status-active" strokeWidth={1.75} />
                                <span>Approve User</span>
                              </DropdownMenuItem>
                            ) : null}

                            {!isAdmin && u.status === "active" ? (
                              <DropdownMenuItem onSelect={() => void handleSuspendToggle(u)}>
                                <Pause className="h-4 w-4 text-status-pending" strokeWidth={1.75} />
                                <span>Suspend User</span>
                              </DropdownMenuItem>
                            ) : null}

                            {!isAdmin && u.status === "suspended" ? (
                              <DropdownMenuItem onSelect={() => void handleSuspendToggle(u)}>
                                <Play className="h-4 w-4 text-status-active" strokeWidth={1.75} />
                                <span>Unsuspend User</span>
                              </DropdownMenuItem>
                            ) : null}

                            {!isAdmin ? (
                              <DropdownMenuItem
                                onSelect={() => {
                                  pendingModalRef.current = true;
                                  openPlanModal(u);
                                }}
                              >
                                <Layers className="h-4 w-4 text-text-secondary" strokeWidth={1.75} />
                                <span>Update Plan</span>
                              </DropdownMenuItem>
                            ) : null}

                            <DropdownMenuItem
                              onSelect={() => {
                                pendingModalRef.current = true;
                                void handleResetPassword(u);
                              }}
                            >
                              <KeyRound className="h-4 w-4 text-text-secondary" strokeWidth={1.75} />
                              <span>Reset Panel Password</span>
                            </DropdownMenuItem>

                            {!isAdmin && !isSelf ? (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  onSelect={() => {
                                    pendingModalRef.current = true;
                                    setDeleteError(null);
                                    setDeleteTarget(u);
                                  }}
                                  className="text-destructive data-[highlighted]:bg-destructive/10"
                                >
                                  <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                                  <span>Delete User</span>
                                </DropdownMenuItem>
                              </>
                            ) : null}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={planModalUser !== null}
        onClose={() => setPlanModalUser(null)}
        title="Change User Plan"
        description={
          planModalUser ? `Assign an active hosting plan to ${planModalUser.username}.` : undefined
        }
        dismissible={!savingPlan}
      >
        <form onSubmit={(e) => void handlePlanSubmit(e)} className="space-y-4">
          <div>
            <Label htmlFor={planSelectId}>Hosting Plan</Label>
            <select
              id={planSelectId}
              value={selectedPlanId}
              onChange={(e) => setSelectedPlanId(Number(e.target.value))}
              disabled={savingPlan}
              className="mt-1.5 flex min-h-10 w-full rounded-md border border-input bg-surface-inset px-3 py-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {formatIDR(p.price_idr)} ({p.max_domains} dom, {p.max_databases} db,{" "}
                  {p.disk_quota_mb} MB)
                </option>
              ))}
            </select>
          </div>

          {planError ? (
            <p role="alert" className="text-xs text-destructive">
              {planError}
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setPlanModalUser(null)}
              disabled={savingPlan}
            >
              Cancel
            </Button>
            <Button type="submit" loading={savingPlan} disabled={plans.length === 0}>
              Update Plan
            </Button>
          </div>
        </form>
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
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Delete User Account"
        description="This permanently drops all client MariaDB databases, Apache VirtualHosts, Linux SFTP account, files, and SQLite records."
        targetLabel="username"
        targetValue={deleteTarget?.username ?? ""}
        confirmLabel="Delete User"
        submitting={deleting}
        error={deleteError}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
