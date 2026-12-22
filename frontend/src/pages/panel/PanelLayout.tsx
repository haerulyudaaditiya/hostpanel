import {
  Archive,
  BookOpen,
  CreditCard,
  Database,
  FileText,
  FolderOpen,
  Globe,
  LayoutDashboard,
  LifeBuoy,
  Plus,
  Settings,
  ShieldAlert,
  Terminal,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { DashboardShell, type DashboardNavItem } from "@/components/shared/dashboard-shell";
import { Button, buttonVariants } from "@/components/ui/button";
import { QuotaMeter } from "@/components/ui/quota-meter";
import { ApiError, api, type PanelOverview } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { getRemainingDays } from "@/lib/billing";
import { cn } from "@/lib/utils";

const PAGE_TITLES: Record<string, string> = {
  "/panel": "Ringkasan",
  "/panel/billing": "Tagihan",
  "/panel/domains": "Domain",
  "/panel/databases": "Database",
  "/panel/backups": "Cadangan",
  "/panel/files": "File Manager",
  "/panel/terminal": "Web Terminal",
  "/panel/logs": "Log",
  "/panel/support": "Bantuan",
  "/panel/settings": "Pengaturan",
};

function PlanFooterCard({ overview }: { overview: PanelOverview | null }) {
  if (!overview) {
    return null;
  }

  return (
    <div className="surface-card space-y-3 rounded-lg p-4">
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
          "h-11 sm:h-9 w-full rounded-md px-3 text-[13px]",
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
  const navigate = useNavigate();
  const { user, impersonatedBy, refresh } = useAuth();
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [stoppingImpersonation, setStoppingImpersonation] = useState(false);

  const isBillingSuspended = user?.status === "suspended" && user.suspend_reason === "billing";
  const remainingDays = user?.status === "active" ? getRemainingDays(user.expires_at) : null;
  const showExpiryReminder = remainingDays !== null && remainingDays <= 7;

  useEffect(() => {
    if (user?.status !== "active") {
      setOverview(null);
      return;
    }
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
  }, [user?.status]);

  const webTerminalUrl = overview?.web_terminal_url.trim() ?? "";

  const navItems = useMemo<DashboardNavItem[]>(() => {
    if (isBillingSuspended) {
      return [
        { to: "/panel/billing", label: "Tagihan", icon: CreditCard, group: "Akun" },
        { to: "/docs", label: "Dokumentasi", icon: BookOpen, group: "Akun", external: true },
      ];
    }
    return [
      { to: "/panel", label: "Ringkasan", icon: LayoutDashboard, end: true },
      { to: "/panel/domains", label: "Domain", icon: Globe, group: "Hosting" },
      { to: "/panel/databases", label: "Database", icon: Database, group: "Hosting" },
      { to: "/panel/files", label: "File Manager", icon: FolderOpen, group: "Hosting" },
      { to: "/panel/backups", label: "Cadangan", icon: Archive, group: "Hosting" },
      { to: "/panel/terminal", label: "Web Terminal", icon: Terminal, group: "Hosting" },
      { to: "/panel/logs", label: "Log", icon: FileText, group: "Pemantauan" },
      { to: "/panel/billing", label: "Tagihan", icon: CreditCard, group: "Akun" },
      { to: "/docs", label: "Dokumentasi", icon: BookOpen, group: "Akun", external: true },
      { to: "/panel/support", label: "Bantuan", icon: LifeBuoy, group: "Akun" },
      { to: "/panel/settings", label: "Pengaturan", icon: Settings, group: "Akun" },
    ];
  }, [isBillingSuspended]);

  async function handleStopImpersonation() {
    setStoppingImpersonation(true);
    try {
      await api.stopImpersonation();
      await refresh();
      toast.success("Kembali ke sesi Admin");
      navigate("/admin/users", { replace: true });
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Gagal kembali ke sesi Admin.");
    } finally {
      setStoppingImpersonation(false);
    }
  }

  const impersonationBanner = impersonatedBy ? (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2.5 border-b border-status-pending/30 bg-status-pending/10 px-4 py-2.5 text-sm text-text-primary sm:px-6 lg:px-8"
    >
      <div className="flex min-w-0 items-center gap-2">
        <ShieldAlert className="h-4 w-4 shrink-0 text-status-pending" strokeWidth={1.5} />
        <p className="text-[13px] leading-snug">
          Mode Bantuan Admin: sedang melihat panel milik{" "}
          <span className="font-mono font-medium text-text-primary">
            {user?.username ?? user?.name ?? "klien"}
          </span>
        </p>
      </div>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        loading={stoppingImpersonation}
        onClick={() => void handleStopImpersonation()}
      >
        Selesai Bantuan Admin
      </Button>
    </div>
  ) : null;

  const billingSuspendedBanner = isBillingSuspended ? (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2.5 border-b border-status-suspended/30 bg-status-suspended/10 px-4 py-2.5 text-sm text-text-primary sm:px-6 lg:px-8"
    >
      <p className="text-[13px] leading-snug">
        Layanan hosting Anda ditangguhkan sementara karena masa aktif berakhir. Selesaikan
        pembayaran perpanjangan dan konfirmasi ke admin untuk mengaktifkan kembali.
      </p>
    </div>
  ) : null;

  const expiryReminderBanner = showExpiryReminder ? (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2.5 border-b border-status-pending/30 bg-status-pending/10 px-4 py-2.5 text-sm text-text-primary sm:px-6 lg:px-8"
    >
      <p className="text-[13px] leading-snug">
        {remainingDays > 0
          ? `Masa aktif paket Anda tinggal ${remainingDays} hari lagi. Perpanjang sekarang agar layanan tetap berjalan.`
          : "Masa aktif paket Anda berakhir hari ini. Segera perpanjang untuk menghindari penangguhan otomatis."}
      </p>
      <Link
        to="/panel/billing"
        className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "shrink-0")}
      >
        Perpanjang Sekarang
      </Link>
    </div>
  ) : null;

  const topBanner =
    impersonationBanner || expiryReminderBanner || billingSuspendedBanner ? (
      <>
        {impersonationBanner}
        {expiryReminderBanner}
        {billingSuspendedBanner}
      </>
    ) : null;
  const pageTitle = PAGE_TITLES[location.pathname] ?? "Ringkasan";

  return (
    <DashboardShell
      sectionLabel="Panel"
      navItems={navItems}
      pageTitle={pageTitle}
      topBanner={topBanner}
      webTerminalUrl={webTerminalUrl}
      panelOverview={overview}
      sidebarFooter={isBillingSuspended ? undefined : <PlanFooterCard overview={overview} />}
    >
      <Outlet />
    </DashboardShell>
  );
}
