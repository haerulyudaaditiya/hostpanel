import { LogOut, Server } from "lucide-react";
import type { ReactNode } from "react";
import { Navigate, createBrowserRouter, useLocation, useNavigate } from "react-router-dom";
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
import { PanelDomainsPage } from "@/pages/panel/PanelDomainsPage";
import { PanelLayout } from "@/pages/panel/PanelLayout";
import { PanelOverviewPage } from "@/pages/panel/PanelOverviewPage";
import { PanelPlaceholderPage } from "@/pages/panel/PanelPlaceholderPage";

function AuthLoadingScreen() {
  return (
    <main className="min-h-screen bg-canvas text-text-secondary flex items-center justify-center p-6">
      <div className="flex items-center gap-2.5 text-xs font-mono">
        <Server className="h-4 w-4 text-text-primary" strokeWidth={1.75} />
        <span>Loading session...</span>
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
      <div className="w-full max-w-md rounded-md border border-border-hairline bg-surface p-6">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-text-secondary text-xs uppercase tracking-wider">
            <Server className="h-4 w-4 text-text-primary" strokeWidth={1.75} />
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
      {
        path: "databases",
        element: (
          <PanelPlaceholderPage
            title="Databases"
            description="MariaDB database and user provisioning will be enabled in Phase 6."
          />
        ),
      },
      {
        path: "files",
        element: (
          <PanelPlaceholderPage
            title="File Manager"
            description="Web file browser, upload, ZIP extraction, and text editor will be enabled in Phase 7."
          />
        ),
      },
      {
        path: "logs",
        element: (
          <PanelPlaceholderPage
            title="Error Log"
            description="Combined Apache and PHP-FPM error log viewer will be enabled in Phase 7."
          />
        ),
      },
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
