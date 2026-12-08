import { KeyRound, LogOut, Menu, Moon, Server, Sun, X, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { ChangePasswordModal } from "@/components/shared/change-password-modal";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

export interface DashboardNavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

interface DashboardShellProps {
  sectionLabel: string;
  navItems: DashboardNavItem[];
  pageTitle: string;
  children: ReactNode;
}

export function DashboardShell({
  sectionLabel,
  navItems,
  pageTitle,
  children,
}: DashboardShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!drawerOpen) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setDrawerOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [drawerOpen]);

  async function handleSignOut() {
    await logout();
    navigate("/login", { replace: true });
  }

  function renderNavList() {
    return (
      <nav aria-label={`${sectionLabel} navigation`} className="flex-1 space-y-1 px-3 py-4">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isActive
                    ? "bg-surface text-text-primary border border-border-hairline"
                    : "text-text-secondary hover:bg-accent hover:text-text-primary border border-transparent",
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-text-primary flex">
      {/* Desktop fixed 240px sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 border-r border-border-hairline bg-canvas">
        <div className="flex h-14 items-center justify-between border-b border-border-hairline px-4">
          <Link
            to={navItems[0]?.to ?? "/"}
            className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          >
            <Server className="h-4 w-4 text-text-primary" strokeWidth={1.75} />
            <span>HostPanel</span>
          </Link>
          <span className="rounded-sm border border-border-hairline bg-surface-inset px-1.5 py-0.5 font-mono text-[11px] uppercase tracking-wider text-text-secondary">
            {sectionLabel}
          </span>
        </div>
        {renderNavList()}
        <div className="border-t border-border-hairline p-3">
          <div className="rounded-md border border-border-hairline bg-surface px-3 py-2">
            <p className="truncate font-mono text-xs font-medium text-text-primary">
              {user?.username ?? "unknown"}
            </p>
            <p className="truncate text-xs text-text-muted">{user?.email ?? ""}</p>
          </div>
        </div>
      </aside>

      {/* Mobile slide-over drawer */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-50 flex w-60 max-w-[80vw] flex-col border-r border-border-hairline bg-canvas">
            <div className="flex h-14 items-center justify-between border-b border-border-hairline px-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                <Server className="h-4 w-4" strokeWidth={1.75} />
                <span>HostPanel</span>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation menu"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-text-secondary hover:bg-accent hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
            {renderNavList()}
          </aside>
        </div>
      ) : null}

      {/* Main area */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-border-hairline bg-canvas px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border-hairline bg-surface text-text-secondary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden cursor-pointer"
            >
              <Menu className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-text-muted sm:inline">{sectionLabel}</span>
              <span className="hidden text-text-muted sm:inline" aria-hidden="true">
                /
              </span>
              <span className="truncate font-semibold text-text-primary">{pageTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {user ? (
              <span className="hidden items-center gap-1.5 rounded-md border border-border-hairline bg-surface px-2.5 py-1 font-mono text-xs text-text-secondary md:inline-flex">
                <span>{user.username}</span>
                <span className="text-text-muted">({user.role})</span>
              </span>
            ) : null}

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" strokeWidth={1.75} />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.75} />
              )}
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setPasswordModalOpen(true)}
              title="Change Password"
            >
              <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span className="hidden sm:inline">Password</span>
            </Button>

            <Button type="button" variant="ghost" size="sm" onClick={() => void handleSignOut()}>
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </header>

        <main className="flex-1">
          <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">{children}</div>
        </main>
      </div>

      <ChangePasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} />
    </div>
  );
}
