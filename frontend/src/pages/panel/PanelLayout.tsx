import {
  BookOpen,
  Database,
  FileText,
  FolderOpen,
  Globe,
  LayoutDashboard,
  LifeBuoy,
  Settings,
  Terminal,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { DashboardShell, type DashboardNavItem } from "@/components/shared/dashboard-shell";
import { buttonVariants } from "@/components/ui/button";
import { api, formatIDR, type PanelOverview } from "@/lib/api";
import { cn } from "@/lib/utils";

const PAGE_TITLES: Record<string, string> = {
  "/panel": "Overview",
  "/panel/domains": "Domains",
  "/panel/databases": "Databases",
  "/panel/files": "Files",
  "/panel/logs": "Logs",
  "/panel/support": "Support",
  "/panel/settings": "Settings",
};

function PlanFooterCard({ overview }: { overview: PanelOverview | null }) {
  if (!overview) {
    return null;
  }

  const remainingMb = Math.max(0, overview.plan.disk_quota_mb - overview.disk_used_mb);

  return (
    <div className="rounded-[12px] border border-border-hairline bg-surface p-3">
      <p className="text-[11px] font-medium text-text-muted">Paket aktif</p>
      <p className="mt-1 truncate font-mono text-xs font-medium text-text-primary tabular-nums">
        {overview.plan.name} ·{" "}
        {overview.plan.price_idr <= 0 ? "Gratis" : formatIDR(overview.plan.price_idr)}
      </p>
      <p className="mt-0.5 font-mono text-[11px] text-text-secondary tabular-nums">
        Sisa {remainingMb.toFixed(0)} MB dari {overview.plan.disk_quota_mb} MB
      </p>
      <Link
        to="/panel/domains"
        className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "mt-2.5 w-full")}
      >
        Kelola Domain
      </Link>
    </div>
  );
}

export function PanelLayout() {
  const location = useLocation();
  const [overview, setOverview] = useState<PanelOverview | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .panelOverview()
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

  const webTerminalUrl = overview?.web_terminal_url.trim() ?? "";

  const navItems = useMemo<DashboardNavItem[]>(() => {
    const items: DashboardNavItem[] = [
      { to: "/panel", label: "Overview", icon: LayoutDashboard, end: true },
      { to: "/panel/domains", label: "Domains", icon: Globe, group: "Hosting" },
      { to: "/panel/databases", label: "Databases", icon: Database, group: "Hosting" },
      { to: "/panel/files", label: "Files", icon: FolderOpen, group: "Hosting" },
    ];
    if (webTerminalUrl) {
      items.push({
        to: webTerminalUrl,
        label: "Terminal",
        icon: Terminal,
        group: "Hosting",
        external: true,
      });
    }
    items.push(
      { to: "/panel/logs", label: "Logs", icon: FileText, group: "Monitor" },
      { to: "/docs", label: "Dokumentasi", icon: BookOpen, group: "Akun", external: true },
      { to: "/panel/support", label: "Support", icon: LifeBuoy, group: "Akun" },
      { to: "/panel/settings", label: "Settings", icon: Settings, group: "Akun" },
    );
    return items;
  }, [webTerminalUrl]);

  const pageTitle = PAGE_TITLES[location.pathname] ?? "Overview";

  return (
    <DashboardShell
      sectionLabel="Panel"
      navItems={navItems}
      pageTitle={pageTitle}
      webTerminalUrl={webTerminalUrl}
      panelOverview={overview}
      sidebarFooter={<PlanFooterCard overview={overview} />}
    >
      <Outlet />
    </DashboardShell>
  );
}
