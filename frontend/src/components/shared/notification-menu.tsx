import { AlertTriangle, ArrowRight, Bell, Megaphone, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { quotaPercent } from "@/components/ui/quota-meter";
import { api, type AdminOverview, type PanelOverview, type UserRole } from "@/lib/api";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "hostpanel-notif-seen-ids";

interface NotificationItem {
  id: string;
  tone: "info" | "pending" | "danger";
  title: string;
  description: string;
  meta: string;
  href?: string;
  linkLabel?: string;
  kind: "announcement" | "quota" | "admin";
}

function readSeenIds(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === "string"));
  } catch {
    return new Set();
  }
}

function writeSeenIds(ids: Set<string>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids].slice(-50)));
  } catch {
    // storage unavailable
  }
}

function buildClientItems(overview: PanelOverview): NotificationItem[] {
  const next: NotificationItem[] = [];

  if (overview.announcement.trim()) {
    next.push({
      id: `ann:${overview.announcement.trim()}`,
      tone: "info",
      title: "Pengumuman Admin",
      description: overview.announcement.trim(),
      meta: "Pengumuman server",
      kind: "announcement",
    });
  }

  const diskPct = quotaPercent(overview.disk_used_mb, overview.plan.disk_quota_mb);
  if (diskPct >= 90) {
    next.push({
      id: `disk:${Math.floor(diskPct)}`,
      tone: diskPct >= 100 ? "danger" : "pending",
      title: diskPct >= 100 ? "Kuota Disk Penuh" : "Kuota Disk Hampir Penuh",
      description: `Terpakai ${overview.disk_used_mb.toFixed(1)} MB dari ${overview.plan.disk_quota_mb} MB kapasitas paket Anda.`,
      meta: `Kuota ${diskPct.toFixed(0)}%`,
      href: "/panel/files",
      linkLabel: "Buka File Manager",
      kind: "quota",
    });
  }

  const domainPct = quotaPercent(overview.domains_count, overview.plan.max_domains);
  if (domainPct >= 90) {
    next.push({
      id: `domains:${overview.domains_count}/${overview.plan.max_domains}`,
      tone: domainPct >= 100 ? "danger" : "pending",
      title: domainPct >= 100 ? "Kuota Domain Penuh" : "Kuota Domain Hampir Penuh",
      description: `Terpakai ${overview.domains_count} dari ${overview.plan.max_domains} slot subdomain pada paket ${overview.plan.name}.`,
      meta: `Kuota ${domainPct.toFixed(0)}%`,
      href: "/panel/domains",
      linkLabel: "Kelola Domain",
      kind: "quota",
    });
  }

  const dbPct = quotaPercent(overview.databases_count, overview.plan.max_databases);
  if (dbPct >= 90) {
    next.push({
      id: `dbs:${overview.databases_count}/${overview.plan.max_databases}`,
      tone: dbPct >= 100 ? "danger" : "pending",
      title: dbPct >= 100 ? "Kuota Database Penuh" : "Kuota Database Hampir Penuh",
      description: `Terpakai ${overview.databases_count} dari ${overview.plan.max_databases} slot database MariaDB pada paket ${overview.plan.name}.`,
      meta: `Kuota ${dbPct.toFixed(0)}%`,
      href: "/panel/databases",
      linkLabel: "Kelola Database",
      kind: "quota",
    });
  }

  return next;
}

function buildAdminItems(overview: AdminOverview | null, announcement: string): NotificationItem[] {
  const next: NotificationItem[] = [];
  const trimmedAnnouncement = announcement.trim();

  if (trimmedAnnouncement) {
    next.push({
      id: `ann:${trimmedAnnouncement}`,
      tone: "info",
      title: "Pengumuman Admin Aktif",
      description: trimmedAnnouncement,
      meta: "Aktif sekarang",
      href: "/admin/resources#announcement",
      linkLabel: "Kelola Pengumuman",
      kind: "announcement",
    });
  }

  if (overview && overview.counts.users_pending > 0) {
    next.push({
      id: `pending:${overview.counts.users_pending}`,
      tone: "pending",
      title: "Akun Menunggu Persetujuan",
      description: `${overview.counts.users_pending} pendaftaran akun baru perlu ditinjau oleh administrator.`,
      meta: `${overview.counts.users_pending} menunggu`,
      href: "/admin/users?status=pending",
      linkLabel: "Tinjau Akun",
      kind: "admin",
    });
  }

  return next;
}

interface NotificationMenuProps {
  role?: UserRole;
  panelOverview?: PanelOverview | null;
  adminOverview?: AdminOverview | null;
}

export function NotificationMenu({ role, panelOverview, adminOverview }: NotificationMenuProps) {
  const navigate = useNavigate();
  const [fetchedItems, setFetchedItems] = useState<NotificationItem[]>([]);
  const [adminAnnouncement, setAdminAnnouncement] = useState("");
  const [seenIds, setSeenIds] = useState<Set<string>>(() => readSeenIds());
  const [open, setOpen] = useState(false);
  const closedByPointerRef = useRef(false);

  const shouldFetchClient = role !== "admin" && panelOverview === undefined;
  const hasSharedAdminOverview = role === "admin" && adminOverview !== undefined;

  const loadNotifications = useCallback(async () => {
    try {
      if (role === "admin") {
        if (hasSharedAdminOverview) {
          const status = await api.publicStatus();
          setAdminAnnouncement(status.announcement);
          return;
        }
        const [status, overview] = await Promise.all([api.publicStatus(), api.adminOverview()]);
        setFetchedItems(buildAdminItems(overview, status.announcement));
        return;
      }

      if (shouldFetchClient) {
        const overview = await api.panelOverview();
        setFetchedItems(buildClientItems(overview));
      }
    } catch {
      // Non-critical topbar menu; ignore transient errors silently.
    }
  }, [role, shouldFetchClient, hasSharedAdminOverview]);

  useEffect(() => {
    if (role === "admin" || shouldFetchClient) {
      void loadNotifications();
    }
  }, [role, shouldFetchClient, loadNotifications]);

  const items = useMemo<NotificationItem[]>(() => {
    if (role === "admin" && adminOverview !== undefined) {
      return buildAdminItems(adminOverview, adminAnnouncement);
    }
    if (role !== "admin" && panelOverview !== undefined) {
      return panelOverview ? buildClientItems(panelOverview) : [];
    }
    return fetchedItems;
  }, [role, adminOverview, adminAnnouncement, panelOverview, fetchedItems]);

  const unreadCount = useMemo(
    () => items.reduce((count, item) => (seenIds.has(item.id) ? count : count + 1), 0),
    [items, seenIds],
  );

  function markAllRead() {
    if (items.length === 0) return;
    setSeenIds((prev) => {
      const next = new Set(prev);
      for (const item of items) {
        next.add(item.id);
      }
      writeSeenIds(next);
      return next;
    });
  }

  function markOneRead(id: string) {
    if (seenIds.has(id)) return;
    setSeenIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      writeSeenIds(next);
      return next;
    });
  }

  return (
    <DropdownMenu
      modal={false}
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) {
          closedByPointerRef.current = false;
        }
        setOpen(nextOpen);
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={unreadCount > 0 ? `Notifikasi (${unreadCount} baru)` : "Notifikasi"}
          className={cn(
            "relative inline-flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-[10px] border transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
            open
              ? "border-brand-accent/60 bg-surface-hover text-text-primary"
              : "border-transparent text-text-secondary [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary",
          )}
        >
          <Bell className="h-4 w-4" strokeWidth={1.5} />
          {unreadCount > 0 ? (
            <span
              aria-hidden="true"
              className="absolute right-2.5 top-2.5 sm:right-2 sm:top-2 h-1.5 w-1.5 rounded-full bg-brand-accent"
            />
          ) : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-[380px] max-w-[calc(100vw-1.5rem)] rounded-[14px] border border-border-hairline bg-white p-0 shadow-[0_14px_36px_-6px_rgba(16,24,20,0.12),0_2px_6px_-2px_rgba(16,24,20,0.05)] dark:bg-surface dark:shadow-[0_16px_40px_rgba(0,0,0,0.45)]"
        onPointerDownOutside={() => {
          closedByPointerRef.current = true;
        }}
        onCloseAutoFocus={(event) => {
          if (closedByPointerRef.current) {
            event.preventDefault();
            closedByPointerRef.current = false;
          }
        }}
      >
        <div className="flex items-center justify-between gap-2 border-b border-border-hairline px-4 py-3">
          <span className="text-[14px] font-semibold text-text-primary">Notifikasi</span>
          {items.length > 0 ? (
            <button
              type="button"
              disabled={unreadCount === 0}
              onClick={markAllRead}
              className="rounded-sm text-xs font-medium text-brand-accent transition-opacity duration-150 hover:opacity-80 disabled:pointer-events-none disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer"
            >
              Tandai semua dibaca
            </button>
          ) : null}
        </div>

        {items.length === 0 ? (
          <div className="px-4 py-8 text-center text-[13px] text-text-muted">
            Semua layanan berjalan normal. Belum ada pengumuman baru.
          </div>
        ) : (
          <div className="max-h-[380px] divide-y divide-border-hairline overflow-y-auto">
            {items.map((item) => {
              const unread = !seenIds.has(item.id);
              const Icon =
                item.kind === "announcement"
                  ? Megaphone
                  : item.kind === "admin"
                    ? Users
                    : AlertTriangle;

              const iconBoxClass =
                item.tone === "danger"
                  ? "bg-status-suspended/14 text-status-suspended"
                  : item.tone === "pending"
                    ? "bg-status-pending/14 text-status-pending"
                    : "bg-brand-accent/12 text-brand-accent";

              return (
                <DropdownMenuItem
                  key={item.id}
                  onPointerDown={() => {
                    if (item.href) {
                      closedByPointerRef.current = true;
                    }
                  }}
                  onSelect={(event) => {
                    markOneRead(item.id);
                    if (item.href) {
                      setOpen(false);
                      navigate(item.href);
                      return;
                    }
                    event.preventDefault();
                  }}
                  className={cn(
                    "flex items-start gap-3 rounded-none px-4 py-3.5 transition-colors duration-200 focus:bg-surface-hover data-[highlighted]:bg-surface-hover",
                    unread ? "bg-[#EEF7F3] dark:bg-[#172420]" : "bg-transparent",
                  )}
                >
                  <div
                    className={cn(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]",
                      iconBoxClass,
                    )}
                  >
                    <Icon className="h-4 w-4" strokeWidth={1.5} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold leading-snug text-text-primary">
                      {item.title}
                    </p>
                    <p className="mt-0.5 line-clamp-3 text-[13px] leading-relaxed text-text-secondary tabular-nums">
                      {item.description}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[11.5px] text-text-muted tabular-nums">
                      <span>{item.meta}</span>
                      {item.href && item.linkLabel ? (
                        <span className="inline-flex items-center gap-1 font-sans text-xs font-medium text-brand-accent">
                          <span>{item.linkLabel}</span>
                          <ArrowRight className="h-3 w-3" strokeWidth={1.5} />
                        </span>
                      ) : null}
                    </div>
                  </div>
                </DropdownMenuItem>
              );
            })}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
