import { LogOut } from "lucide-react";
import type { ReactNode } from "react";
import { Navigate, createBrowserRouter, useLocation, useNavigate } from "react-router-dom";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { Button } from "@/components/ui/button";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { LoginPage } from "@/pages/LoginPage";
import { PendingPage } from "@/pages/PendingPage";
import { RegisterPage } from "@/pages/RegisterPage";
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
import { PanelDocsPage } from "@/pages/panel/PanelDocsPage";
import { PanelSettingsPage } from "@/pages/panel/PanelSettingsPage";
import { PanelSupportPage } from "@/pages/panel/PanelSupportPage";

function AuthLoadingScreen() {
  return (
    <main className="min-h-screen bg-canvas text-text-secondary flex items-center justify-center p-6">
      <div className="flex flex-col items-center gap-3">
        <HostpanelLogo size="md" showWordmark={false} />
        <span className="font-mono text-xs text-text-muted">Loading session...</span>
      </div>
    </main>
  );
}

function GuestOnlyRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <AuthLoadingScreen />;
  }
  if (user) {
    return <Navigate to={getDefaultRouteForUser(user)} replace />;
  }
  return <>{children}</>;
}

function PendingRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <AuthLoadingScreen />;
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

export const router = createBrowserRouter([
  { path: "/", element: <RoutePlaceholder section="Public" title="Landing" /> },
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
      { path: "logs", element: <PanelLogsPage /> },
      { path: "usage", element: <Navigate to="/panel" replace /> },
      { path: "plan", element: <Navigate to="/panel/settings" replace /> },
      { path: "docs", element: <PanelDocsPage /> },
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
  { path: "*", element: <Navigate to="/" replace /> },
]);
