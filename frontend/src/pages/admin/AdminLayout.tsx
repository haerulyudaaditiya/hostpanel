import {
  BookOpen,
  Database,
  Layers,
  LayoutDashboard,
  ScrollText,
  UserCheck,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { DashboardShell, type DashboardNavItem } from "@/components/shared/dashboard-shell";
import { buttonVariants } from "@/components/ui/button";
import { api, type AdminOverview } from "@/lib/api";
import { cn } from "@/lib/utils";

const ADMIN_NAV_ITEMS: DashboardNavItem[] = [
  { to: "/admin", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/admin/users", label: "Users", icon: Users, group: "Manajemen" },
  { to: "/admin/plans", label: "Plans", icon: Layers, group: "Manajemen" },
  { to: "/admin/resources", label: "Resources", icon: Database, group: "Sistem" },
  { to: "/admin/audit-logs", label: "Audit Logs", icon: ScrollText, group: "Sistem" },
  { to: "/docs", label: "Dokumentasi", icon: BookOpen, group: "Bantuan", external: true },
];

const PAGE_TITLES: Record<string, string> = {
  "/admin": "Overview",
  "/admin/users": "Users",
  "/admin/plans": "Plans",
  "/admin/resources": "Resources",
  "/admin/audit-logs": "Audit Logs",
};

function isServiceHealthy(status: string): boolean {
  const normalized = status.trim().toLowerCase();
  return normalized === "running" || normalized === "active";
}

function AdminFooterCard({ overview }: { overview: AdminOverview | null }) {
  if (!overview) {
    return null;
  }

  const enabledServices = [
    overview.services.container,
    overview.services.apache,
    overview.services.mariadb,
    overview.services.ssh,
    overview.services.web_terminal,
    overview.services.cloudflared,
  ].filter((status) => status.trim().toLowerCase() !== "disabled");
  const healthyCount = enabledServices.filter(isServiceHealthy).length;
  const pendingCount = overview.counts.users_pending;

  return (
    <div className="surface-card space-y-3 rounded-[12px] p-4">
      <div>
        <p className="text-[12px] font-medium text-text-muted">Status Infrastruktur</p>
        <p className="mt-1 truncate text-[18px] font-semibold leading-tight tracking-[-0.02em] text-text-primary tabular-nums">
          {pendingCount > 0
            ? `${pendingCount} akun pending`
            : `${healthyCount}/${enabledServices.length} layanan aktif`}
        </p>
      </div>

      <p className="font-mono text-[12px] text-text-secondary tabular-nums">
        {overview.counts.users_total} pengguna · {overview.counts.domains_total} domain
      </p>

      <Link
        to={pendingCount > 0 ? "/admin/users?status=pending" : "/admin/users"}
        className={cn(
          buttonVariants({ variant: "primary" }),
          "min-h-9 h-9 w-full rounded-[8px] px-3 text-[13px]",
        )}
      >
        {pendingCount > 0 ? (
          <UserCheck className="h-4 w-4" strokeWidth={1.5} />
        ) : (
          <Users className="h-4 w-4" strokeWidth={1.5} />
        )}
        <span>{pendingCount > 0 ? "Tinjau Pending" : "Kelola Pengguna"}</span>
      </Link>
    </div>
  );
}

export function AdminLayout() {
  const location = useLocation();
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const pageTitle = PAGE_TITLES[location.pathname] ?? "Overview";

  useEffect(() => {
    let cancelled = false;
    api
      .adminOverview()
      .then((data) => {
        if (!cancelled) {
          setOverview(data);
        }
      })
      .catch(() => {
        // Non-critical layout metadata; individual pages surface fetch errors.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <DashboardShell
      sectionLabel="Admin"
      navItems={ADMIN_NAV_ITEMS}
      pageTitle={pageTitle}
      adminOverview={overview}
      sidebarFooter={<AdminFooterCard overview={overview} />}
    >
      <Outlet />
    </DashboardShell>
  );
}
