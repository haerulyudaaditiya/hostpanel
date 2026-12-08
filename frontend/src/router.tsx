import { Server } from "lucide-react";
import { Navigate, createBrowserRouter, useLocation } from "react-router-dom";

interface RoutePlaceholderProps {
  title: string;
  section: string;
}

function RoutePlaceholder({ title, section }: RoutePlaceholderProps) {
  const location = useLocation();

  return (
    <main className="min-h-screen bg-canvas text-text-primary flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-md border border-border-hairline bg-surface p-6">
        <div className="flex items-center gap-2.5 text-text-secondary text-xs uppercase tracking-wider">
          <Server className="h-4 w-4 text-text-primary" strokeWidth={1.75} />
          <span>{section}</span>
        </div>
        <h1 className="mt-3 text-lg font-semibold text-text-primary">{title}</h1>
        <p className="mt-1 font-mono text-xs text-text-muted">{location.pathname}</p>
      </div>
    </main>
  );
}

export const router = createBrowserRouter([
  { path: "/", element: <RoutePlaceholder section="Public" title="Landing" /> },
  { path: "/login", element: <RoutePlaceholder section="Auth" title="Login" /> },
  { path: "/register", element: <RoutePlaceholder section="Auth" title="Register" /> },
  { path: "/panel/pending", element: <RoutePlaceholder section="Panel" title="Pending Approval" /> },
  { path: "/panel", element: <RoutePlaceholder section="Panel" title="Overview" /> },
  { path: "/panel/domains", element: <RoutePlaceholder section="Panel" title="Domains" /> },
  { path: "/panel/databases", element: <RoutePlaceholder section="Panel" title="Databases" /> },
  { path: "/panel/files", element: <RoutePlaceholder section="Panel" title="File Manager" /> },
  { path: "/panel/logs", element: <RoutePlaceholder section="Panel" title="Error Log" /> },
  { path: "/admin", element: <RoutePlaceholder section="Admin" title="Overview" /> },
  { path: "/admin/users", element: <RoutePlaceholder section="Admin" title="Users" /> },
  { path: "/admin/plans", element: <RoutePlaceholder section="Admin" title="Plans" /> },
  { path: "/admin/resources", element: <RoutePlaceholder section="Admin" title="Resources" /> },
  { path: "/admin/audit-logs", element: <RoutePlaceholder section="Admin" title="Audit Logs" /> },
  { path: "*", element: <Navigate to="/" replace /> },
]);
