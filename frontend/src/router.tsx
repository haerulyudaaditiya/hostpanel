import { Suspense, lazy, useEffect, type ReactNode } from "react";
import { Navigate, Outlet, createBrowserRouter, useLocation } from "react-router-dom";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { RouteErrorBoundary } from "@/components/shared/route-error-boundary";
import { Skeleton } from "@/components/ui/skeleton";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { LandingPage } from "@/pages/LandingPage";

const AuthCallbackPage = lazy(() =>
  import("@/pages/AuthCallbackPage").then((m) => ({ default: m.AuthCallbackPage })),
);
const DocsPage = lazy(() => import("@/pages/DocsPage").then((m) => ({ default: m.DocsPage })));
const ForgotPasswordPage = lazy(() =>
  import("@/pages/ForgotPasswordPage").then((m) => ({ default: m.ForgotPasswordPage })),
);
const LoginPage = lazy(() => import("@/pages/LoginPage").then((m) => ({ default: m.LoginPage })));
const NotFoundPage = lazy(() =>
  import("@/pages/NotFoundPage").then((m) => ({ default: m.NotFoundPage })),
);
const OnboardingPage = lazy(() =>
  import("@/pages/OnboardingPage").then((m) => ({ default: m.OnboardingPage })),
);
const PendingPage = lazy(() =>
  import("@/pages/PendingPage").then((m) => ({ default: m.PendingPage })),
);
const RegisterPage = lazy(() =>
  import("@/pages/RegisterPage").then((m) => ({ default: m.RegisterPage })),
);
const ResetPasswordPage = lazy(() =>
  import("@/pages/ResetPasswordPage").then((m) => ({ default: m.ResetPasswordPage })),
);
const VerifyEmailPage = lazy(() =>
  import("@/pages/VerifyEmailPage").then((m) => ({ default: m.VerifyEmailPage })),
);
const AdminAuditLogsPage = lazy(() =>
  import("@/pages/admin/AdminAuditLogsPage").then((m) => ({ default: m.AdminAuditLogsPage })),
);
const AdminSecurityPage = lazy(() =>
  import("@/pages/admin/AdminSecurityPage").then((m) => ({ default: m.AdminSecurityPage })),
);
const AdminBillingPage = lazy(() =>
  import("@/pages/admin/AdminBillingPage").then((m) => ({ default: m.AdminBillingPage })),
);
const AdminLayout = lazy(() =>
  import("@/pages/admin/AdminLayout").then((m) => ({ default: m.AdminLayout })),
);
const AdminOverviewPage = lazy(() =>
  import("@/pages/admin/AdminOverviewPage").then((m) => ({ default: m.AdminOverviewPage })),
);
const AdminPlansPage = lazy(() =>
  import("@/pages/admin/AdminPlansPage").then((m) => ({ default: m.AdminPlansPage })),
);
const AdminResourcesPage = lazy(() =>
  import("@/pages/admin/AdminResourcesPage").then((m) => ({ default: m.AdminResourcesPage })),
);
const AdminSystemHealthPage = lazy(() =>
  import("@/pages/admin/AdminSystemHealthPage").then((m) => ({ default: m.AdminSystemHealthPage })),
);
const AdminUsersPage = lazy(() =>
  import("@/pages/admin/AdminUsersPage").then((m) => ({ default: m.AdminUsersPage })),
);
const PanelDatabasesPage = lazy(() =>
  import("@/pages/panel/PanelDatabasesPage").then((m) => ({ default: m.PanelDatabasesPage })),
);
const PanelBackupsPage = lazy(() =>
  import("@/pages/panel/PanelBackupsPage").then((m) => ({ default: m.PanelBackupsPage })),
);
const PanelCronPage = lazy(() =>
  import("@/pages/panel/PanelCronPage").then((m) => ({ default: m.PanelCronPage })),
);
const PanelDomainsPage = lazy(() =>
  import("@/pages/panel/PanelDomainsPage").then((m) => ({ default: m.PanelDomainsPage })),
);
const PanelDomainDetailPage = lazy(() =>
  import("@/pages/panel/PanelDomainDetailPage").then((m) => ({
    default: m.PanelDomainDetailPage,
  })),
);
const PanelFilesPage = lazy(() =>
  import("@/pages/panel/PanelFilesPage").then((m) => ({ default: m.PanelFilesPage })),
);
const PanelLayout = lazy(() =>
  import("@/pages/panel/PanelLayout").then((m) => ({ default: m.PanelLayout })),
);
const PanelLogsPage = lazy(() =>
  import("@/pages/panel/PanelLogsPage").then((m) => ({ default: m.PanelLogsPage })),
);
const PanelOverviewPage = lazy(() =>
  import("@/pages/panel/PanelOverviewPage").then((m) => ({ default: m.PanelOverviewPage })),
);
const PanelSettingsPage = lazy(() =>
  import("@/pages/panel/PanelSettingsPage").then((m) => ({ default: m.PanelSettingsPage })),
);
const PanelSupportPage = lazy(() =>
  import("@/pages/panel/PanelSupportPage").then((m) => ({ default: m.PanelSupportPage })),
);
const PanelBillingPage = lazy(() =>
  import("@/pages/panel/PanelBillingPage").then((m) => ({ default: m.PanelBillingPage })),
);
const PanelTerminalPage = lazy(() =>
  import("@/pages/panel/PanelTerminalPage").then((m) => ({ default: m.PanelTerminalPage })),
);

function withSuspense(node: ReactNode, variant: "shell" | "auth" = "auth") {
  return <Suspense fallback={<AuthLoadingScreen variant={variant} />}>{node}</Suspense>;
}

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
            <Skeleton className="h-8 w-full rounded-md" />
          </div>
          <div className="space-y-2">
            <Skeleton className="h-2.5 w-14 mx-2" />
            <Skeleton className="h-8 w-full rounded-md" />
            <Skeleton className="h-8 w-full rounded-md" />
            <Skeleton className="h-8 w-full rounded-md" />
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
            <Skeleton className="hidden sm:block h-9 w-52 rounded-md" />
            <Skeleton className="hidden md:block h-9 w-20 rounded-md" />
            <Skeleton className="h-9 w-9 rounded-md" />
            <Skeleton className="h-9 w-9 rounded-md" />
          </div>
        </header>
        <main className="w-full space-y-5 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="space-y-2">
            <Skeleton className="h-7 w-64" />
            <Skeleton className="h-4 w-96 max-w-full" />
          </div>
          <div className="grid gap-4 lg:grid-cols-12">
            <Skeleton className="h-[214px] rounded-lg lg:col-span-8" />
            <Skeleton className="h-[214px] rounded-lg lg:col-span-4" />
          </div>
          <Skeleton className="h-24 w-full rounded-lg" />
          <div className="grid gap-4 lg:grid-cols-12">
            <Skeleton className="h-64 rounded-lg lg:col-span-7" />
            <Skeleton className="h-64 rounded-lg lg:col-span-5" />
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

function PanelShellRoute({ children }: { children: ReactNode }) {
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
  if (user.status === "suspended" && user.suspend_reason !== "billing") {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function ActiveOnlyGuard({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (user && user.status === "suspended" && user.suspend_reason === "billing") {
    return <Navigate to="/panel/billing" replace />;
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

function resolveDocumentTitle(pathname: string): string {
  const normalized = pathname === "/" ? "/" : pathname.replace(/\/+$/, "");

  const exactTitles: Record<string, string> = {
    "/": "HostPanel · Panel Hosting Web Modern",
    "/login": "Masuk · HostPanel",
    "/register": "Daftar · HostPanel",
    "/onboarding": "Siapkan Ruang Hosting · HostPanel",
    "/verify-email": "Verifikasi Email · HostPanel",
    "/forgot-password": "Lupa Password · HostPanel",
    "/reset-password": "Reset Password · HostPanel",
    "/auth/callback": "Memproses Masuk · HostPanel",
    "/panel/pending": "Menunggu Persetujuan · HostPanel",
    "/docs": "Dokumentasi · HostPanel",
    "/docs/terms": "Ketentuan Layanan · HostPanel",
    "/docs/privacy": "Kebijakan Privasi · HostPanel",
    "/terms": "Ketentuan Layanan · HostPanel",
    "/privacy": "Kebijakan Privasi · HostPanel",
    "/panel": "Panel Klien · HostPanel",
    "/panel/billing": "Tagihan · HostPanel",
    "/panel/domains": "Domain · HostPanel",
    "/panel/databases": "Database · HostPanel",
    "/panel/backups": "Cadangan · HostPanel",
    "/panel/cron": "Cron Jobs · HostPanel",
    "/panel/files": "File Manager · HostPanel",
    "/panel/terminal": "Web Terminal · HostPanel",
    "/panel/logs": "Log · HostPanel",
    "/panel/settings": "Pengaturan · HostPanel",
    "/panel/support": "Bantuan · HostPanel",
    "/admin": "Panel Admin · HostPanel",
    "/admin/users": "Pengguna · Panel Admin · HostPanel",
    "/admin/billing": "Tagihan · Panel Admin · HostPanel",
    "/admin/plans": "Paket · Panel Admin · HostPanel",
    "/admin/resources": "Sumber Daya · Panel Admin · HostPanel",
    "/admin/system": "Status Sistem · Panel Admin · HostPanel",
    "/admin/audit-logs": "Log Audit · Panel Admin · HostPanel",
    "/admin/security": "Keamanan · Panel Admin · HostPanel",
  };

  if (exactTitles[normalized]) {
    return exactTitles[normalized];
  }
  if (normalized.startsWith("/docs/")) {
    return "Dokumentasi · HostPanel";
  }
  if (normalized.startsWith("/panel/domains/")) {
    return "Detail Domain · HostPanel";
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
    errorElement: <RouteErrorBoundary />,
    children: [
      { path: "/", element: <LandingPage /> },
      { path: "/docs", element: withSuspense(<DocsPage />) },
      { path: "/docs/:slug", element: withSuspense(<DocsPage />) },
      { path: "/terms", element: <Navigate to="/docs/terms" replace /> },
      { path: "/privacy", element: <Navigate to="/docs/privacy" replace /> },
      {
        path: "/login",
        element: (
          <GuestOnlyRoute>
            {withSuspense(<LoginPage />)}
          </GuestOnlyRoute>
        ),
      },
      {
        path: "/register",
        element: (
          <GuestOnlyRoute>
            {withSuspense(<RegisterPage />)}
          </GuestOnlyRoute>
        ),
      },
      {
        path: "/onboarding",
        element: (
          <OnboardingRoute>
            {withSuspense(<OnboardingPage />)}
          </OnboardingRoute>
        ),
      },
      {
        path: "/forgot-password",
        element: (
          <GuestOnlyRoute>
            {withSuspense(<ForgotPasswordPage />)}
          </GuestOnlyRoute>
        ),
      },
      {
        path: "/reset-password",
        element: (
          <GuestOnlyRoute>
            {withSuspense(<ResetPasswordPage />)}
          </GuestOnlyRoute>
        ),
      },
      { path: "/verify-email", element: withSuspense(<VerifyEmailPage />) },
      { path: "/auth/callback", element: withSuspense(<AuthCallbackPage />) },
      {
        path: "/panel/pending",
        element: (
          <PendingRoute>
            {withSuspense(<PendingPage />)}
          </PendingRoute>
        ),
      },
      {
        path: "/panel",
        element: (
          <PanelShellRoute>
            {withSuspense(<PanelLayout />, "shell")}
          </PanelShellRoute>
        ),
        children: [
          { index: true, element: <ActiveOnlyGuard>{withSuspense(<PanelOverviewPage />, "shell")}</ActiveOnlyGuard> },
          { path: "billing", element: withSuspense(<PanelBillingPage />, "shell") },
          { path: "domains", element: <ActiveOnlyGuard>{withSuspense(<PanelDomainsPage />, "shell")}</ActiveOnlyGuard> },
          { path: "domains/:id", element: <ActiveOnlyGuard>{withSuspense(<PanelDomainDetailPage />, "shell")}</ActiveOnlyGuard> },
          { path: "databases", element: <ActiveOnlyGuard>{withSuspense(<PanelDatabasesPage />, "shell")}</ActiveOnlyGuard> },
          { path: "backups", element: <ActiveOnlyGuard>{withSuspense(<PanelBackupsPage />, "shell")}</ActiveOnlyGuard> },
          { path: "cron", element: <ActiveOnlyGuard>{withSuspense(<PanelCronPage />, "shell")}</ActiveOnlyGuard> },
          { path: "files", element: <ActiveOnlyGuard>{withSuspense(<PanelFilesPage />, "shell")}</ActiveOnlyGuard> },
          { path: "terminal", element: <ActiveOnlyGuard>{withSuspense(<PanelTerminalPage />, "shell")}</ActiveOnlyGuard> },
          { path: "logs", element: <ActiveOnlyGuard>{withSuspense(<PanelLogsPage />, "shell")}</ActiveOnlyGuard> },
          { path: "usage", element: <Navigate to="/panel" replace /> },
          { path: "plan", element: <Navigate to="/panel/billing" replace /> },
          { path: "docs", element: <Navigate to="/docs" replace /> },
          { path: "settings", element: <ActiveOnlyGuard>{withSuspense(<PanelSettingsPage />, "shell")}</ActiveOnlyGuard> },
          { path: "support", element: <ActiveOnlyGuard>{withSuspense(<PanelSupportPage />, "shell")}</ActiveOnlyGuard> },
        ],
      },
      {
        path: "/admin",
        element: (
          <AdminRoute>
            {withSuspense(<AdminLayout />, "shell")}
          </AdminRoute>
        ),
        children: [
          { index: true, element: withSuspense(<AdminOverviewPage />, "shell") },
          { path: "users", element: withSuspense(<AdminUsersPage />, "shell") },
          { path: "billing", element: withSuspense(<AdminBillingPage />, "shell") },
          { path: "plans", element: withSuspense(<AdminPlansPage />, "shell") },
          { path: "resources", element: withSuspense(<AdminResourcesPage />, "shell") },
          { path: "system", element: withSuspense(<AdminSystemHealthPage />, "shell") },
          { path: "audit-logs", element: withSuspense(<AdminAuditLogsPage />, "shell") },
          { path: "security", element: withSuspense(<AdminSecurityPage />, "shell") },
        ],
      },
      { path: "*", element: withSuspense(<NotFoundPage />) },
    ],
  },
]);
