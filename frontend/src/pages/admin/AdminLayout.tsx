import { Activity, Database, Layers, ScrollText, Users } from "lucide-react";
import { Outlet, useLocation } from "react-router-dom";
import { DashboardShell, type DashboardNavItem } from "@/components/shared/dashboard-shell";

const ADMIN_NAV_ITEMS: DashboardNavItem[] = [
  { to: "/admin", label: "Overview", icon: Activity, end: true, group: "System" },
  { to: "/admin/resources", label: "Resources", icon: Database, group: "System" },
  { to: "/admin/users", label: "Users", icon: Users, group: "Management" },
  { to: "/admin/plans", label: "Plans", icon: Layers, group: "Management" },
  { to: "/admin/audit-logs", label: "Audit Logs", icon: ScrollText, group: "Security" },
];

const PAGE_TITLES: Record<string, string> = {
  "/admin": "Overview",
  "/admin/users": "Users",
  "/admin/plans": "Plans",
  "/admin/resources": "Resources",
  "/admin/audit-logs": "Audit Logs",
};

export function AdminLayout() {
  const location = useLocation();
  const pageTitle = PAGE_TITLES[location.pathname] ?? "Overview";

  return (
    <DashboardShell sectionLabel="Admin" navItems={ADMIN_NAV_ITEMS} pageTitle={pageTitle}>
      <Outlet />
    </DashboardShell>
  );
}
