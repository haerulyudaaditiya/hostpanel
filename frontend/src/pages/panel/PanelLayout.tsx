import {
  BarChart3,
  CreditCard,
  Database,
  FileText,
  FolderOpen,
  Globe,
  LayoutDashboard,
  LifeBuoy,
  Settings,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { DashboardShell, type DashboardNavItem } from "@/components/shared/dashboard-shell";
import { QuotaMeter, quotaPercent } from "@/components/ui/quota-meter";
import { api, type PanelOverview } from "@/lib/api";

const PANEL_NAV_ITEMS: DashboardNavItem[] = [
  { to: "/panel", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/panel/domains", label: "Domains", icon: Globe, group: "HOSTING" },
  { to: "/panel/databases", label: "Databases", icon: Database, group: "HOSTING" },
  { to: "/panel/files", label: "Files", icon: FolderOpen, group: "HOSTING" },
  { to: "/panel/logs", label: "Logs", icon: FileText, group: "MONITOR" },
  { to: "/panel/usage", label: "Usage", icon: BarChart3, group: "MONITOR" },
  { to: "/panel/plan", label: "Plan & Billing", icon: CreditCard, group: "AKUN" },
  { to: "/panel/settings", label: "Settings", icon: Settings, group: "AKUN" },
  { to: "/panel/support", label: "Support", icon: LifeBuoy, group: "AKUN" },
];

const PAGE_TITLES: Record<string, string> = {
  "/panel": "Overview",
  "/panel/domains": "Domains",
  "/panel/databases": "Databases",
  "/panel/files": "Files",
  "/panel/logs": "Logs",
  "/panel/usage": "Usage",
  "/panel/plan": "Plan & Billing",
  "/panel/settings": "Settings",
  "/panel/support": "Support",
};

function PlanFooterCard() {
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  useEffect(() => {
    let cancelled = false;
    api.panelOverview().then((data) => { if (!cancelled) setOverview(data); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  if (!overview) return null;
  const percent = quotaPercent(overview.disk_used_mb, overview.plan.disk_quota_mb);
  return (
    <div className="surface-card rounded-xl p-3.5">
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-text-muted">Plan · <span className="text-text-primary">{overview.plan.name}</span></p>
        <span className="font-mono text-[11px] tabular-nums text-text-muted">{percent.toFixed(0)}% disk</span>
      </div>
      <QuotaMeter used={overview.disk_used_mb} max={overview.plan.disk_quota_mb} label="Disk quota" className="mt-2.5" />
      <p className="mt-2 font-mono text-[11px] tabular-nums text-text-muted">
        {overview.disk_used_mb.toFixed(1)} / {overview.plan.disk_quota_mb} MB
      </p>
      <Link to="/panel/plan" className="mt-3 flex min-h-9 items-center justify-center rounded-[10px] border border-border-hairline bg-surface px-3 text-xs font-medium text-text-primary hover:bg-surface-hover transition-opacity hover:opacity-92 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        Lihat Plan
      </Link>
    </div>
  );
}

export function PanelLayout() {
  const location = useLocation();
  const pageTitle = PAGE_TITLES[location.pathname] ?? "Overview";
  return (
    <DashboardShell sectionLabel="Panel" navItems={PANEL_NAV_ITEMS} pageTitle={pageTitle} sidebarFooter={<PlanFooterCard />}>
      <Outlet />
    </DashboardShell>
  );
}
