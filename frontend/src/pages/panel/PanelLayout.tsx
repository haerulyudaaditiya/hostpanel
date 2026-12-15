import {
  BookOpen,
  Database,
  FileText,
  FolderOpen,
  Globe,
  LayoutDashboard,
  LifeBuoy,
  Plus,
  Settings,
  Terminal,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { DashboardShell, type DashboardNavItem } from "@/components/shared/dashboard-shell";
import { buttonVariants } from "@/components/ui/button";
import { QuotaMeter } from "@/components/ui/quota-meter";
import { api, type PanelOverview } from "@/lib/api";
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

  return (
    <div className="surface-card space-y-3 rounded-[12px] p-4">
      <div>
        <p className="text-[12px] font-medium text-text-muted">Paket Aktif</p>
        <p className="mt-1 truncate text-[18px] font-semibold leading-tight tracking-[-0.02em] text-text-primary">
          {overview.plan.name}
        </p>
      </div>

      <div className="space-y-1.5">
        <p className="font-mono text-[12px] text-text-secondary tabular-nums">
          {overview.disk_used_mb.toFixed(0)}/{overview.plan.disk_quota_mb} MB ·{" "}
          {overview.domains_count}/{overview.plan.max_domains} domain
        </p>
        <QuotaMeter
          used={overview.disk_used_mb}
          max={overview.plan.disk_quota_mb}
          label="Kuota disk paket aktif"
        />
      </div>

      <Link
        to="/panel/domains?create=1"
        className={cn(
          buttonVariants({ variant: "primary" }),
          "min-h-9 h-9 w-full rounded-[8px] px-3 text-[13px]",
        )}
      >
        <Plus className="h-4 w-4" strokeWidth={1.5} />
        <span>Buat Subdomain</span>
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
