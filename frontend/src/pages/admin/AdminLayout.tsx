import {
  Activity,
  BookOpen,
  CreditCard,
  Database,
  Layers,
  LayoutDashboard,
  ScrollText,
  ShieldCheck,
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
  { to: "/admin", label: "Ringkasan", icon: LayoutDashboard, end: true },
  { to: "/admin/users", label: "Pengguna", icon: Users, group: "Manajemen" },
  { to: "/admin/billing", label: "Tagihan", icon: CreditCard, group: "Manajemen" },
  { to: "/admin/plans", label: "Paket", icon: Layers, group: "Manajemen" },
  { to: "/admin/resources", label: "Sumber Daya", icon: Database, group: "Sistem" },
  { to: "/admin/system", label: "Kesehatan Sistem", icon: Activity, group: "Sistem" },
  { to: "/admin/audit-logs", label: "Log Audit", icon: ScrollText, group: "Sistem" },
  { to: "/admin/security", label: "Keamanan", icon: ShieldCheck, group: "Sistem" },
  { to: "/docs", label: "Dokumentasi", icon: BookOpen, group: "Bantuan", external: true },
];

const PAGE_TITLES: Record<string, string> = {
  "/admin": "Ringkasan",
  "/admin/users": "Pengguna",
  "/admin/billing": "Tagihan",
  "/admin/plans": "Paket",
  "/admin/resources": "Sumber Daya",
  "/admin/system": "Kesehatan Sistem",
  "/admin/audit-logs": "Log Audit",
  "/admin/security": "Keamanan",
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
  const degraded = enabledServices.length > 0 && healthyCount < enabledServices.length;

  return (
    <div className="surface-card space-y-3 rounded-lg p-4">
      <div>
        <p className="text-[12px] font-medium text-text-muted">Status Infrastruktur</p>
        <p className="mt-1 truncate text-[18px] font-semibold leading-tight tracking-[-0.02em] text-text-primary tabular-nums">
          {pendingCount > 0
            ? `${pendingCount} akun menunggu`
            : `${healthyCount}/${enabledServices.length} layanan aktif`}
        </p>
      </div>

      <p className="font-mono text-[12px] text-text-secondary tabular-nums">
        {overview.counts.users_total} pengguna · {overview.counts.domains_total} domain
      </p>

      <Link
        to={
          pendingCount > 0
            ? "/admin/users?status=pending"
            : degraded
              ? "/admin/system"
              : "/admin/users"
        }
        className={cn(
          buttonVariants({ variant: "primary" }),
          "h-11 sm:h-9 w-full rounded-md px-3 text-[13px]",
        )}
      >
        {pendingCount > 0 ? (
          <UserCheck className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        ) : degraded ? (
          <Activity className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        ) : (
          <Users className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        )}
        <span>
          {pendingCount > 0
            ? "Tinjau Antrean"
            : degraded
              ? "Periksa Sistem"
              : "Kelola Pengguna"}
        </span>
      </Link>
    </div>
  );
}

export function AdminLayout() {
  const location = useLocation();
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const pageTitle = PAGE_TITLES[location.pathname] ?? "Ringkasan";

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
