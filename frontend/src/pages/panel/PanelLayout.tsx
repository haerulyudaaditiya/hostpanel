import { Database, FileText, FolderOpen, Globe, LayoutDashboard } from "lucide-react";
import { Outlet, useLocation } from "react-router-dom";
import { DashboardShell, type DashboardNavItem } from "@/components/shared/dashboard-shell";

const PANEL_NAV_ITEMS: DashboardNavItem[] = [
  { to: "/panel", label: "Overview", icon: LayoutDashboard, end: true, group: "Workspace" },
  { to: "/panel/domains", label: "Domains", icon: Globe, group: "Hosting" },
  { to: "/panel/databases", label: "Databases", icon: Database, group: "Hosting" },
  { to: "/panel/files", label: "File Manager", icon: FolderOpen, group: "Hosting" },
  { to: "/panel/logs", label: "Error Log", icon: FileText, group: "Diagnostics" },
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
