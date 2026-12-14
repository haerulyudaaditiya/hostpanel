import { ChevronDown, KeyRound, LogOut, Menu, PanelLeft, Search, X, type LucideIcon } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { ChangePasswordModal } from "@/components/shared/change-password-modal";
import { CommandPalette } from "@/components/shared/command-palette";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

export interface DashboardNavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  group?: string;
}

interface DashboardShellProps {
  sectionLabel: string;
  navItems: DashboardNavItem[];
  pageTitle: string;
  children: ReactNode;
  sidebarFooter?: ReactNode;
}

interface NavGroup {
  label: string | null;
  items: DashboardNavItem[];
}

function groupNavItems(items: DashboardNavItem[]): NavGroup[] {
  const groups: NavGroup[] = [];
  for (const item of items) {
    const label = item.group ?? null;
    const existing = groups.find((g) => g.label === label);
    if (existing) {
      existing.items.push(item);
    } else {
      groups.push({ label, items: [item] });
    }
  }
  return groups;
}

function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }
  return /mac|iphone|ipad|ipod/i.test(navigator.platform);
}

function formatWIBClock(date: Date): string {
  const formatted = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${formatted.replace(".", ":")} WIB`;
}

export function DashboardShell({
  sectionLabel,
  navItems,
  pageTitle,
  children,
  sidebarFooter,
}: DashboardShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [wibTime, setWibTime] = useState(() => formatWIBClock(new Date()));
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("hostpanel-sidebar") === "collapsed";
    } catch {
      return false;
    }
  });

  function toggleCollapsed() {
    setCollapsed((prev) => {
      try {
        localStorage.setItem("hostpanel-sidebar", prev ? "expanded" : "collapsed");
      } catch {
        // storage unavailable, collapse still applies for this session
      }
      return !prev;
    });
  }
  const [commandOpen, setCommandOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const pendingPasswordModalRef = useRef(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const reduceMotion = useReducedMotion();

  const navGroups = useMemo(() => groupNavItems(navItems), [navItems]);
  const shortcutLabel = useMemo(() => (isMacPlatform() ? "⌘K" : "Ctrl K"), []);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setWibTime(formatWIBClock(new Date()));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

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

  function renderNavList(mode: "desktop" | "mobile") {
    const rail = mode === "desktop" && collapsed;
    return (
      <nav
        aria-label={`Navigasi ${sectionLabel}`}
        className="flex-1 overflow-y-auto px-3 py-4 space-y-5"
      >
        {navGroups.map((group, groupIdx) => (
          <div key={group.label ?? `group-${groupIdx}`} className="space-y-1">
            {group.label && !rail ? (
              <p className="px-3 pb-1 text-[11px] font-medium text-text-muted">
                {group.label}
              </p>
            ) : null}
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  title={rail ? item.label : undefined}
                  aria-label={rail ? item.label : undefined}
                  className={({ isActive }) =>
                    cn(
                      "relative flex items-center gap-2.5 rounded-[10px] px-3 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      mode === "mobile" ? "min-h-11" : "min-h-9",
                      rail && "justify-center px-0",
                      isActive ? "text-text-primary" : "text-text-secondary hover:bg-surface-hover hover:text-text-primary",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && mode === "desktop" ? (
                        <m.span
                          layoutId="sidebar-active-pill"
                          transition={
                            reduceMotion
                              ? { duration: 0 }
                              : { type: "spring", stiffness: 460, damping: 36 }
                          }
                          aria-hidden="true"
                          className="absolute inset-0 rounded-[10px] bg-surface-active"
                        />
                      ) : isActive ? (
                        <span
                          aria-hidden="true"
                          className="absolute inset-0 rounded-[10px] bg-surface-active"
                        />
                      ) : null}
                      <Icon
                        className={cn(
                          "relative z-10 h-4 w-4 shrink-0 transition-colors duration-150",
                          isActive ? "text-text-primary" : "text-text-muted",
                        )}
                        strokeWidth={1.5}
                      />
                      {rail ? <span className="sr-only">{item.label}</span> : <span className="relative z-10 truncate">{item.label}</span>}
                    </>
                  )}
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-text-primary flex overflow-x-clip">
      {/* Desktop fixed sidebar: 244px, collapsible to a 56px icon rail */}
      <aside
        className={cn(
          "hidden lg:flex lg:shrink-0 lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 border-r border-border-hairline bg-sidebar transition-[width] duration-200 ease-[var(--ease-out)]",
          collapsed ? "lg:w-14" : "lg:w-[244px]",
        )}
      >
        <div className={cn("flex h-14 items-center border-b border-border-hairline px-4", collapsed ? "justify-center px-2" : "justify-between")}>
          <Link
            to={navItems[0]?.to ?? "/"}
            className="inline-flex items-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <HostpanelLogo size="sm" showWordmark={!collapsed} />
          </Link>
          {collapsed ? null : (
            <div className="flex items-center gap-1.5">
              <span className="rounded-full border border-border-hairline bg-surface-inset px-2 py-0.5 font-mono text-[11px] font-medium text-text-secondary">
                {sectionLabel}
              </span>
              <button
                type="button"
                onClick={toggleCollapsed}
                aria-label="Ciutkan sidebar"
                className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-text-muted transition-colors hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
              >
                <PanelLeft className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
          )}
        </div>
        {renderNavList("desktop")}
        {collapsed ? (
          <div className="flex justify-center border-t border-border-hairline p-2">
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label="Lebarkan sidebar"
              className="inline-flex h-10 w-10 items-center justify-center rounded-[8px] text-text-muted transition-colors hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
            >
              <PanelLeft className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        ) : (
          <>
            {sidebarFooter ? <div className="px-3 pb-3">{sidebarFooter}</div> : null}
            <div className="border-t border-border-hairline p-3">
          <div className="surface-card rounded-xl px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate font-mono text-xs font-medium text-text-primary">
                {user?.username ?? "account"}
              </p>
              {user ? (
                <span className="shrink-0 rounded-full bg-brand-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-medium text-brand-accent">
                  {user.role}
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 truncate text-xs text-text-muted">{user?.email ?? ""}</p>
            </div>
            </div>
          </>
        )}
      </aside>

      {/* Mobile slide-over drawer */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-50 flex w-64 max-w-[82vw] flex-col border-r border-border-hairline bg-sidebar shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-border-hairline px-4">
              <HostpanelLogo size="sm" />
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Tutup menu navigasi"
                className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            {renderNavList("mobile")}
          </aside>
        </div>
      ) : null}

      {/* Main area */}
      <div className={cn("flex min-w-0 flex-1 flex-col transition-[padding] duration-200 ease-[var(--ease-out)]", collapsed ? "lg:pl-14" : "lg:pl-[244px]")}>
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-border-hairline bg-canvas/95 px-4 backdrop-blur-sm sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Buka menu navigasi"
              className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] border border-border-hairline bg-surface text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden cursor-pointer"
            >
              <Menu className="h-4 w-4" strokeWidth={1.5} />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-text-muted sm:inline">{sectionLabel}</span>
              <span className="hidden text-text-muted sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="truncate font-semibold tracking-tight text-text-primary">
                {pageTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Search or jump to"
              className="inline-flex h-11 w-11 justify-center sm:h-9 sm:w-auto sm:justify-start items-center gap-2 rounded-[10px] border border-border-hairline bg-surface-inset px-3 text-xs text-text-muted transition-[color,background-color,border-color] duration-150 hover:border-border-strong hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-w-52 cursor-pointer"
            >
              <Search className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
              <span className="hidden sm:inline">Search or jump to...</span>
              <kbd className="ml-auto hidden rounded border border-border-hairline bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-text-muted sm:inline-block">
                {shortcutLabel}
              </kbd>
            </button>

            <span
              className="hidden md:inline-flex h-9 items-center rounded-[10px] border border-border-hairline bg-surface px-2.5 font-mono text-[11px] font-medium text-text-secondary tabular-nums"
              title="Waktu Indonesia Barat (UTC+7)"
            >
              {wibTime}
            </span>

            <ThemeToggle />

            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Menu akun"
                  className="inline-flex h-11 sm:h-9 items-center gap-2 rounded-[10px] border border-border-hairline bg-surface px-2.5 text-xs font-medium text-text-primary transition-[background-color,border-color] duration-150 hover:border-border-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                >
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-accent-soft font-mono text-[11px] font-semibold text-brand-accent uppercase">
                    {(user?.username ?? "u").slice(0, 1)}
                  </span>
                  <span className="hidden max-w-28 truncate font-mono md:inline">
                    {user?.username ?? "account"}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 text-text-muted" strokeWidth={1.5} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="w-56"
                onCloseAutoFocus={(event) => {
                  if (pendingPasswordModalRef.current) {
                    event.preventDefault();
                    pendingPasswordModalRef.current = false;
                  }
                }}
              >
                <DropdownMenuLabel className="font-normal">
                  <div className="flex flex-col space-y-0.5">
                    <span className="truncate font-mono text-xs font-semibold text-text-primary">
                      {user?.username ?? "account"}
                    </span>
                    <span className="truncate text-xs text-text-muted">{user?.email ?? ""}</span>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => {
                    pendingPasswordModalRef.current = true;
                    setPasswordModalOpen(true);
                  }}
                >
                  <KeyRound className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                  <span>Ganti Password</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => void handleSignOut()}
                  className="text-destructive data-[highlighted]:bg-destructive/10"
                >
                  <LogOut className="h-4 w-4" strokeWidth={1.5} />
                  <span>Keluar</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className="flex-1">
          <m.div
            key={location.pathname}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
            className="w-full px-4 py-6 sm:px-6 lg:px-8 lg:py-8"
          >
            {children}
          </m.div>
        </main>
      </div>

      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        navItems={navItems}
        sectionLabel={sectionLabel}
        onOpenPasswordModal={() => setPasswordModalOpen(true)}
        onSignOut={() => void handleSignOut()}
      />

      <ChangePasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} />
    </div>
  );
}
