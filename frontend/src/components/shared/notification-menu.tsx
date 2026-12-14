import { ArrowRight, Bell, Megaphone, AlertTriangle, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { quotaPercent } from "@/components/ui/quota-meter";
import { api, type UserRole } from "@/lib/api";
import { cn } from "@/lib/utils";

const STORAGE_KEY = "hostpanel-notif-seen";

interface NotificationItem {
  id: string;
  tone: "pending" | "danger" | "active";
  title: string;
  description: string;
  href?: string;
  linkLabel?: string;
  kind: "announcement" | "quota" | "admin";
}

function readSeen(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeSeen(value: string) {
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // storage unavailable
  }
}

export function NotificationMenu({ role }: { role?: UserRole }) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [seen, setSeen] = useState<string>(() => readSeen());
  const [open, setOpen] = useState(false);
  const closedByPointerRef = useRef(false);

  const loadNotifications = useCallback(async () => {
    try {
      const next: NotificationItem[] = [];

      if (role === "admin") {
        const [status, overview] = await Promise.all([api.publicStatus(), api.adminOverview()]);
        if (status.announcement.trim()) {
          next.push({
            id: `ann:${status.announcement.trim()}`,
            tone: "pending",
            title: "Pengumuman Admin Aktif",
            description: status.announcement.trim(),
            href: "/admin/resources#announcement",
            linkLabel: "Kelola Pengumuman",
            kind: "announcement",
          });
        }
        if (overview.counts.users_pending > 0) {
          next.push({
            id: `pending:${overview.counts.users_pending}`,
            tone: "pending",
            title: "Akun Menunggu Approval",
            description: `${overview.counts.users_pending} akun baru perlu ditinjau.`,
            href: "/admin/users?status=pending",
            linkLabel: "Tinjau Akun",
            kind: "admin",
          });
        }
      } else {
        const overview = await api.panelOverview();
        if (overview.announcement.trim()) {
          next.push({
            id: `ann:${overview.announcement.trim()}`,
            tone: "pending",
            title: "Pengumuman Admin",
            description: overview.announcement.trim(),
            kind: "announcement",
          });
        }

        const diskPct = quotaPercent(overview.disk_used_mb, overview.plan.disk_quota_mb);
        if (diskPct >= 90) {
          next.push({
            id: `disk:${Math.floor(diskPct)}`,
            tone: diskPct >= 100 ? "danger" : "pending",
            title: diskPct >= 100 ? "Kuota Disk Penuh" : "Kuota Disk Hampir Penuh",
            description: `Terpakai ${overview.disk_used_mb.toFixed(1)} / ${overview.plan.disk_quota_mb} MB (${diskPct.toFixed(0)}%).`,
            href: "/panel/files",
            linkLabel: "Buka Files",
            kind: "quota",
          });
        }

        const domainPct = quotaPercent(overview.domains_count, overview.plan.max_domains);
        if (domainPct >= 90) {
          next.push({
            id: `domains:${overview.domains_count}/${overview.plan.max_domains}`,
            tone: domainPct >= 100 ? "danger" : "pending",
            title: domainPct >= 100 ? "Kuota Domain Penuh" : "Kuota Domain Hampir Penuh",
            description: `Terpakai ${overview.domains_count} / ${overview.plan.max_domains} slot domain.`,
            href: "/panel/domains",
            linkLabel: "Kelola Domains",
            kind: "quota",
          });
        }

        const dbPct = quotaPercent(overview.databases_count, overview.plan.max_databases);
        if (dbPct >= 90) {
          next.push({
            id: `dbs:${overview.databases_count}/${overview.plan.max_databases}`,
            tone: dbPct >= 100 ? "danger" : "pending",
            title: dbPct >= 100 ? "Kuota Database Penuh" : "Kuota Database Hampir Penuh",
            description: `Terpakai ${overview.databases_count} / ${overview.plan.max_databases} slot database.`,
            href: "/panel/databases",
            linkLabel: "Kelola Databases",
            kind: "quota",
          });
        }
      }

      setItems(next);
    } catch {
      // Non-critical topbar menu; keep silent on transient network failures.
    }
  }, [role]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const fingerprint = useMemo(
    () =>
      items
        .map((item) => item.id)
        .sort()
        .join("|"),
    [items],
  );

  const hasUnread = items.length > 0 && fingerprint !== seen;

  function markAllRead() {
    if (!fingerprint) {
      return;
    }
    writeSeen(fingerprint);
    setSeen(fingerprint);
  }

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen && hasUnread) {
      markAllRead();
    }
  }

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={hasUnread ? `Notifikasi (${items.length} baru)` : "Notifikasi"}
          className="relative inline-flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-[10px] border border-transparent text-text-secondary transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-surface-hover hover:text-text-primary active:scale-[0.95] focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer"
        >
          <Bell className="h-4 w-4" strokeWidth={1.5} />
          {hasUnread ? (
            <span
              aria-hidden="true"
              className="absolute right-2.5 top-2.5 sm:right-2 sm:top-2 h-1.5 w-1.5 rounded-full bg-brand-accent"
            />
          ) : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-80 p-0"
        onCloseAutoFocus={(event) => {
          if (closedByPointerRef.current) {
            event.preventDefault();
            closedByPointerRef.current = false;
          }
        }}
      >
        <div className="flex items-center justify-between gap-2 border-b border-border-hairline px-3.5 py-2.5">
          <span className="text-xs font-semibold text-text-primary">Notifikasi</span>
          {items.length > 0 ? (
            <button
              type="button"
              onClick={markAllRead}
              className="text-[11px] font-medium text-text-muted transition-colors hover:text-text-primary focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm cursor-pointer"
            >
              Tandai dibaca
            </button>
          ) : null}
        </div>

        {items.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-text-muted">
            Semua layanan berjalan normal. Belum ada pengumuman baru.
          </div>
        ) : (
          <div className="max-h-80 divide-y divide-border-hairline overflow-y-auto">
            {items.map((item) => {
              const Icon =
                item.kind === "announcement"
                  ? Megaphone
                  : item.kind === "admin"
                    ? Users
                    : AlertTriangle;
              const toneClass =
                item.tone === "danger"
                  ? "text-status-suspended"
                  : item.tone === "pending"
                    ? "text-status-pending"
                    : "text-status-active";

              return (
                <div key={item.id} className="space-y-1.5 px-3.5 py-3">
                  <div className="flex items-start gap-2.5">
                    <Icon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", toneClass)} strokeWidth={1.5} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-text-primary">{item.title}</p>
                      <p className="mt-0.5 whitespace-pre-wrap text-xs text-text-secondary">
                        {item.description}
                      </p>
                      {item.href && item.linkLabel ? (
                        <Link
                          to={item.href}
                          onPointerDown={() => {
                            closedByPointerRef.current = true;
                          }}
                          onClick={() => setOpen(false)}
                          className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-brand-accent hover:underline focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent rounded-sm"
                        >
                          <span>{item.linkLabel}</span>
                          <ArrowRight className="h-3 w-3" strokeWidth={1.5} />
                        </Link>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
