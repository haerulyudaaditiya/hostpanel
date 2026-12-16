import { LogOut } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { Navigate, Outlet, createBrowserRouter, useLocation, useNavigate } from "react-router-dom";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { AuthCallbackPage } from "@/pages/AuthCallbackPage";
import { DocsPage } from "@/pages/DocsPage";
import { ForgotPasswordPage } from "@/pages/ForgotPasswordPage";
import { LoginPage } from "@/pages/LoginPage";
import { NotFoundPage } from "@/pages/NotFoundPage";
import { OnboardingPage } from "@/pages/OnboardingPage";
import { PendingPage } from "@/pages/PendingPage";
import { RegisterPage } from "@/pages/RegisterPage";
import { ResetPasswordPage } from "@/pages/ResetPasswordPage";
import { VerifyEmailPage } from "@/pages/VerifyEmailPage";
import { AdminAuditLogsPage } from "@/pages/admin/AdminAuditLogsPage";
import { AdminLayout } from "@/pages/admin/AdminLayout";
import { AdminOverviewPage } from "@/pages/admin/AdminOverviewPage";
import { AdminPlansPage } from "@/pages/admin/AdminPlansPage";
import { AdminResourcesPage } from "@/pages/admin/AdminResourcesPage";
import { AdminUsersPage } from "@/pages/admin/AdminUsersPage";
import { PanelDatabasesPage } from "@/pages/panel/PanelDatabasesPage";
import { PanelDomainsPage } from "@/pages/panel/PanelDomainsPage";
import { PanelFilesPage } from "@/pages/panel/PanelFilesPage";
import { PanelLayout } from "@/pages/panel/PanelLayout";
import { PanelLogsPage } from "@/pages/panel/PanelLogsPage";
import { PanelOverviewPage } from "@/pages/panel/PanelOverviewPage";
import { PanelSettingsPage } from "@/pages/panel/PanelSettingsPage";
import { PanelSupportPage } from "@/pages/panel/PanelSupportPage";
import { PanelTerminalPage } from "@/pages/panel/PanelTerminalPage";

function AuthLoadingScreen({ variant = "shell" }: { variant?: "shell" | "auth" }) {
  if (variant === "auth") {
    return (
      <main className="min-h-screen bg-canvas text-text-secondary flex items-center justify-center p-6">
        <div className="fixed inset-x-0 top-0 h-0.5 bg-brand-accent/70 animate-pulse" />
        <div className="flex flex-col items-center gap-3">
          <HostpanelLogo size="md" showWordmark={false} />
          <span className="font-mono text-xs text-text-muted">Memuat sesi...</span>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-canvas flex overflow-x-clip" aria-busy="true">
      <div className="fixed inset-x-0 top-0 z-50 h-0.5 bg-brand-accent/70 animate-pulse" />
      <aside className="hidden lg:flex lg:w-[244px] lg:shrink-0 lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 border-r border-border-hairline bg-sidebar">
        <div className="flex h-14 items-center gap-2.5 border-b border-border-hairline px-4">
          <HostpanelLogo size="sm" showWordmark={false} />
          <div className="space-y-1.5">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-2.5 w-16" />
          </div>
        </div>
        <div className="flex-1 space-y-5 px-3 py-4">
          <div className="space-y-2">
            <Skeleton className="h-8 w-full rounded-[10px]" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-2.5 w-14 mx-2" />
            <Skeleton className="h-8 w-full rounded-[10px]" />
            <Skeleton className="h-8 w-full rounded-[10px]" />
            <Skeleton className="h-8 w-full rounded-[10px]" />
          </div>
        </div>
        <div className="border-t border-border-hairline px-3 py-3">
          <div className="flex items-center gap-2.5">
            <Skeleton className="h-7 w-7 rounded-full" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-2.5 w-28" />
            </div>
          </div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col lg:pl-[244px]">
        <header className="flex h-14 items-center justify-between border-b border-border-hairline bg-canvas px-4 sm:px-6 lg:px-8">
          <Skeleton className="h-4 w-24" />
          <div className="flex items-center gap-2">
            <Skeleton className="hidden sm:block h-9 w-52 rounded-[10px]" />
            <Skeleton className="hidden md:block h-9 w-20 rounded-[10px]" />
            <Skeleton className="h-9 w-9 rounded-[10px]" />
            <Skeleton className="h-9 w-9 rounded-[10px]" />
          </div>
        </header>
        <main className="w-full space-y-5 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="space-y-2">
            <Skeleton className="h-7 w-64" />
            <Skeleton className="h-4 w-96 max-w-full" />
          </div>
          <div className="grid gap-4 lg:grid-cols-12">
            <Skeleton className="h-[214px] rounded-[14px] lg:col-span-8" />
            <Skeleton className="h-[214px] rounded-[14px] lg:col-span-4" />
          </div>
          <Skeleton className="h-24 w-full rounded-[14px]" />
          <div className="grid gap-4 lg:grid-cols-12">
            <Skeleton className="h-64 rounded-[14px] lg:col-span-7" />
            <Skeleton className="h-64 rounded-[14px] lg:col-span-5" />
          </div>
        </main>
      </div>
    </div>
  );
}

function GuestOnlyRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <AuthLoadingScreen variant="auth" />;
  }
  if (user) {
    return <Navigate to={getDefaultRouteForUser(user)} replace />;
  }
  return <>{children}</>;
}

function OnboardingRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <AuthLoadingScreen variant="auth" />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (user.status !== "onboarding") {
    return <Navigate to={getDefaultRouteForUser(user)} replace />;
  }
  return <>{children}</>;
}

function PendingRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <AuthLoadingScreen variant="auth" />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (user.status !== "pending") {
    return <Navigate to={getDefaultRouteForUser(user)} replace />;
  }
  return <>{children}</>;
}

function ActivePanelRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return <AuthLoadingScreen />;
  }
  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }
  if (user.role === "admin") {
    return <Navigate to="/admin" replace />;
  }
  if (user.status === "onboarding") {
    return <Navigate to="/onboarding" replace />;
  }
  if (user.status === "pending") {
    return <Navigate to="/panel/pending" replace />;
  }
  if (user.status === "suspended") {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function AdminRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return <AuthLoadingScreen />;
  }
  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }
  if (user.role !== "admin") {
    return <Navigate to={getDefaultRouteForUser(user)} replace />;
  }
  return <>{children}</>;
}

interface RoutePlaceholderProps {
  title: string;
  section: string;
}

function RoutePlaceholder({ title, section }: RoutePlaceholderProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  async function handleSignOut() {
    await logout();
    navigate("/login", { replace: true });
  }

  return (
    <main className="min-h-screen bg-canvas text-text-primary flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-border-hairline bg-surface p-6">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-text-secondary text-xs uppercase tracking-wider">
            <HostpanelLogo size="sm" showWordmark={false} />
            <span>{section}</span>
          </div>
          {user ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => void handleSignOut()}>
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Sign out</span>
            </Button>
          ) : null}
        </div>
        <h1 className="mt-3 text-lg font-semibold text-text-primary">{title}</h1>
        <p className="mt-1 font-mono text-xs text-text-muted">{location.pathname}</p>
        {user ? (
          <p className="mt-3 font-mono text-xs text-text-secondary">
            Signed in as {user.username} ({user.role})
          </p>
        ) : null}
      </div>
    </main>
  );
}

function resolveDocumentTitle(pathname: string): string {
  const normalized = pathname === "/" ? "/" : pathname.replace(/\/+$/, "");

  const exactTitles: Record<string, string> = {
    "/": "HostPanel · Panel Hosting Web Modern",
    "/login": "Masuk · HostPanel",
    "/register": "Daftar · HostPanel",
    "/onboarding": "Siapkan Ruang Hosting · HostPanel",
    "/verify-email": "Verifikasi Email · HostPanel",
    "/forgot-password": "Lupa Password · HostPanel",
    "/reset-password": "Atur Ulang Password · HostPanel",
    "/auth/callback": "Memproses Autentikasi · HostPanel",
    "/panel/pending": "Menunggu Persetujuan · HostPanel",
    "/docs": "Dokumentasi · HostPanel",
    "/docs/terms": "Ketentuan Layanan · HostPanel",
    "/docs/privacy": "Kebijakan Privasi · HostPanel",
    "/terms": "Ketentuan Layanan · HostPanel",
    "/privacy": "Kebijakan Privasi · HostPanel",
    "/panel": "Panel Klien · HostPanel",
    "/panel/domains": "Domain · HostPanel",
    "/panel/databases": "Database · HostPanel",
    "/panel/files": "File Manager · HostPanel",
    "/panel/terminal": "Web Terminal · HostPanel",
    "/panel/logs": "Log Error · HostPanel",
    "/panel/settings": "Pengaturan · HostPanel",
    "/panel/support": "Bantuan · HostPanel",
    "/admin": "Panel Admin · HostPanel",
    "/admin/users": "Pengguna · Panel Admin · HostPanel",
    "/admin/plans": "Paket · Panel Admin · HostPanel",
    "/admin/resources": "Sumber Daya · Panel Admin · HostPanel",
    "/admin/audit-logs": "Audit Logs · Panel Admin · HostPanel",
  };

  if (exactTitles[normalized]) {
    return exactTitles[normalized];
  }
  if (normalized.startsWith("/docs/")) {
    return "Dokumentasi · HostPanel";
  }
  if (normalized.startsWith("/panel/")) {
    return "Panel Klien · HostPanel";
  }
  if (normalized.startsWith("/admin/")) {
    return "Panel Admin · HostPanel";
  }
  return "Halaman Tidak Ditemukan · HostPanel";
}

function RouteTitleSync() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = resolveDocumentTitle(pathname);
  }, [pathname]);
  return null;
}

function RootRouteLayout() {
  return (
    <>
      <RouteTitleSync />
      <Outlet />
    </>
  );
}

export const router = createBrowserRouter([
  {
    element: <RootRouteLayout />,
    children: [
      { path: "/", element: <RoutePlaceholder section="Public" title="Landing" /> },
      { path: "/docs", element: <DocsPage /> },
      { path: "/docs/:slug", element: <DocsPage /> },
      { path: "/terms", element: <Navigate to="/docs/terms" replace /> },
      { path: "/privacy", element: <Navigate to="/docs/privacy" replace /> },
      {
        path: "/login",
        element: (
          <GuestOnlyRoute>
            <LoginPage />
          </GuestOnlyRoute>
        ),
      },
      {
        path: "/register",
        element: (
          <GuestOnlyRoute>
            <RegisterPage />
          </GuestOnlyRoute>
        ),
      },
      {
        path: "/onboarding",
        element: (
          <OnboardingRoute>
            <OnboardingPage />
          </OnboardingRoute>
        ),
      },
      {
        path: "/forgot-password",
        element: (
          <GuestOnlyRoute>
            <ForgotPasswordPage />
          </GuestOnlyRoute>
        ),
      },
      {
        path: "/reset-password",
        element: (
          <GuestOnlyRoute>
            <ResetPasswordPage />
          </GuestOnlyRoute>
        ),
      },
      { path: "/verify-email", element: <VerifyEmailPage /> },
      { path: "/auth/callback", element: <AuthCallbackPage /> },
      {
        path: "/panel/pending",
        element: (
          <PendingRoute>
            <PendingPage />
          </PendingRoute>
        ),
      },
      {
        path: "/panel",
        element: (
          <ActivePanelRoute>
            <PanelLayout />
          </ActivePanelRoute>
        ),
        children: [
          { index: true, element: <PanelOverviewPage /> },
          { path: "domains", element: <PanelDomainsPage /> },
          { path: "databases", element: <PanelDatabasesPage /> },
          { path: "files", element: <PanelFilesPage /> },
          { path: "terminal", element: <PanelTerminalPage /> },
          { path: "logs", element: <PanelLogsPage /> },
          { path: "usage", element: <Navigate to="/panel" replace /> },
          { path: "plan", element: <Navigate to="/panel/settings" replace /> },
          { path: "docs", element: <Navigate to="/docs" replace /> },
          { path: "settings", element: <PanelSettingsPage /> },
          { path: "support", element: <PanelSupportPage /> },
        ],
      },
      {
        path: "/admin",
        element: (
          <AdminRoute>
            <AdminLayout />
          </AdminRoute>
        ),
        children: [
          { index: true, element: <AdminOverviewPage /> },
          { path: "users", element: <AdminUsersPage /> },
          { path: "plans", element: <AdminPlansPage /> },
          { path: "resources", element: <AdminResourcesPage /> },
          { path: "audit-logs", element: <AdminAuditLogsPage /> },
        ],
      },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);
