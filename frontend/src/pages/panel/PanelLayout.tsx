import { Database, FileText, FolderOpen, Globe, LayoutDashboard } from "lucide-react";
import { Outlet, useLocation } from "react-router-dom";
import { DashboardShell, type DashboardNavItem } from "@/components/shared/dashboard-shell";

const PANEL_NAV_ITEMS: DashboardNavItem[] = [
  { to: "/panel", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/panel/domains", label: "Domains", icon: Globe },
  { to: "/panel/databases", label: "Databases", icon: Database },
  { to: "/panel/files", label: "File Manager", icon: FolderOpen },
  { to: "/panel/logs", label: "Error Log", icon: FileText },
];

const PAGE_TITLES: Record<string, string> = {
  "/panel": "Overview",
  "/panel/domains": "Domains",
  "/panel/databases": "Databases",
  "/panel/files": "File Manager",
  "/panel/logs": "Error Log",
};

export function PanelLayout() {
  const location = useLocation();
  const pageTitle = PAGE_TITLES[location.pathname] ?? "Overview";

  return (
    <DashboardShell sectionLabel="Panel" navItems={PANEL_NAV_ITEMS} pageTitle={pageTitle}>
      <Outlet />
    </DashboardShell>
  );
}
