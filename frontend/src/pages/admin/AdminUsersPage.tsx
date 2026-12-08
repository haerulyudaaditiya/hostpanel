import { Check, KeyRound, Layers, Pause, Play, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { DestructiveConfirmModal } from "@/components/shared/destructive-confirm-modal";
import { Modal } from "@/components/shared/modal";
import { OneTimePasswordModal } from "@/components/shared/one-time-password-modal";
import { UserStatusBadge } from "@/components/shared/status-indicator";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ApiError, api, formatIDR, type Plan, type User, type UserStatus } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

type StatusFilter = "all" | UserStatus;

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
  const [searchParams, setSearchParams] = useSearchParams();
  const [filter, setFilter] = useState<StatusFilter>(() => parseStatusFilter(searchParams.get("status")));
  const [users, setUsers] = useState<User[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<number | null>(null);

  const [otpModal, setOtpModal] = useState<OtpModalState | null>(null);
  const [planModalUser, setPlanModalUser] = useState<User | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<number>(0);
  const [planError, setPlanError] = useState<string | null>(null);
  const [savingPlan, setSavingPlan] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<User | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const { user: currentUser } = useAuth();
  const planSelectId = useId();

  const loadUsers = useCallback(async (activeFilter: StatusFilter) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.adminListUsers(activeFilter === "all" ? undefined : activeFilter);
      setUsers(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load users.");
    } finally {
      setLoading(false);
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
    void loadUsers(filter);
  }, [filter, loadUsers]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  function handleSelectFilter(next: StatusFilter) {
    setFilter(next);
    if (next === "all") {
      setSearchParams({}, { replace: true });
    } else {
      setSearchParams({ status: next }, { replace: true });
    }
  }

  async function handleApprove(target: User) {
    setBusyUserId(target.id);
    setError(null);
    try {
      const res = await api.adminApproveUser(target.id);
      await loadUsers(filter);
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
      setError(err instanceof ApiError ? err.message : "Failed to approve user.");
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleSuspendToggle(target: User) {
    setBusyUserId(target.id);
    setError(null);
    try {
      if (target.status === "suspended") {
        await api.adminUnsuspendUser(target.id);
      } else {
        await api.adminSuspendUser(target.id);
      }
      await loadUsers(filter);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update user status.");
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleResetPassword(target: User) {
    setBusyUserId(target.id);
    setError(null);
    try {
      const res = await api.adminResetUserPassword(target.id);
      setOtpModal({
        title: "Panel Password Reset",
        description: `A temporary login password was generated for ${res.username}. All previous sessions have been revoked.`,
        username: res.username,
        passwordLabel: "Temporary Panel Password",
        password: res.temporary_password,
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to reset password.");
    } finally {
      setBusyUserId(null);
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
      await api.adminUpdateUserPlan(planModalUser.id, selectedPlanId);
      setPlanModalUser(null);
      await loadUsers(filter);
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
      await api.adminDeleteUser(deleteTarget.id);
      setDeleteTarget(null);
      await loadUsers(filter);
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
          <h1 className="text-lg font-semibold tracking-tight text-text-primary">Users</h1>
          <p className="text-sm text-text-secondary">
            Approve registrations, manage plans, suspend accounts, or reset panel credentials.
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={() => void loadUsers(filter)} disabled={loading}>
          <RefreshCw className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} strokeWidth={1.75} />
          <span>Refresh</span>
        </Button>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border-hairline pb-3" role="tablist" aria-label="Filter users by status">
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
                "rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                active
                  ? "bg-primary text-primary-foreground"
                  : "bg-surface text-text-secondary border border-border-hairline hover:text-text-primary",
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {error ? (
        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {/* Users Table */}
      <div
        tabIndex={0}
        role="region"
        aria-label="Users table"
        className="overflow-x-auto rounded-md border border-border-hairline bg-surface"
      >
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-border-hairline bg-surface-inset text-xs font-medium text-text-secondary">
              <th className="px-4 py-3">User</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Plan</th>
              <th className="px-4 py-3">Created</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-hairline">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center font-mono text-xs text-text-muted">
                  Loading users...
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-text-muted">
                  {filter === "all"
                    ? "No user accounts found."
                    : `No ${filter} user accounts at the moment.`}
                </td>
              </tr>
            ) : (
              users.map((u) => {
                const isSelf = currentUser?.id === u.id;
                const isAdmin = u.role === "admin";
                const isBusy = busyUserId === u.id;

                return (
                  <tr key={u.id} className="hover:bg-surface-raised/50">
                    <td className="px-4 py-3 align-top">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-text-primary">{u.name}</span>
                        {isAdmin ? (
                          <span className="rounded-sm border border-border-hairline bg-surface-inset px-1.5 py-0.5 font-mono text-[11px] text-text-secondary">
                            admin
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 font-mono text-xs text-text-secondary">{u.username}</p>
                      <p className="text-xs text-text-muted">{u.email}</p>
                    </td>
                    <td className="px-4 py-3 align-top">
                      <UserStatusBadge status={u.status} />
                    </td>
                    <td className="px-4 py-3 align-top">
                      {u.plan ? (
                        <div>
                          <span className="inline-flex items-center rounded-sm border border-border-hairline bg-surface-inset px-2 py-0.5 text-xs font-medium text-text-primary">
                            {u.plan.name}
                          </span>
                          <p className="mt-1 font-mono text-xs text-text-muted tabular-nums">
                            {u.plan.max_domains} dom · {u.plan.max_databases} db · {u.plan.disk_quota_mb} MB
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
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {!isAdmin && u.status === "pending" ? (
                          <Button
                            type="button"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => void handleApprove(u)}
                          >
                            <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Approve</span>
                          </Button>
                        ) : null}

                        {!isAdmin && u.status === "active" ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => void handleSuspendToggle(u)}
                          >
                            <Pause className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Suspend</span>
                          </Button>
                        ) : null}

                        {!isAdmin && u.status === "suspended" ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => void handleSuspendToggle(u)}
                          >
                            <Play className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Unsuspend</span>
                          </Button>
                        ) : null}

                        {!isAdmin ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => openPlanModal(u)}
                          >
                            <Layers className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Plan</span>
                          </Button>
                        ) : null}

                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void handleResetPassword(u)}
                        >
                          <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Reset Password</span>
                        </Button>

                        {!isAdmin && !isSelf ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={isBusy}
                            aria-label={`Delete ${u.username}`}
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteTarget(u);
                            }}
                            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Delete</span>
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Change Plan Modal */}
      <Modal
        open={planModalUser !== null}
        onClose={() => setPlanModalUser(null)}
        title="Change User Plan"
        description={planModalUser ? `Assign an active hosting plan to ${planModalUser.username}.` : undefined}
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
                  {p.name} — {formatIDR(p.price_idr)} ({p.max_domains} dom, {p.max_databases} db, {p.disk_quota_mb} MB)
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
            <Button type="button" variant="secondary" onClick={() => setPlanModalUser(null)} disabled={savingPlan}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingPlan || plans.length === 0}>
              {savingPlan ? "Saving..." : "Update Plan"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* One-Time Password Modal */}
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

      {/* Destructive User Delete Modal */}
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
