import {
  ArrowUpRight,
  KeyRound,
  LogOut,
  Menu,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  X,
  type LucideIcon,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { ChangePasswordModal } from "@/components/shared/change-password-modal";
import { CommandPalette } from "@/components/shared/command-palette";
import { NotificationMenu } from "@/components/shared/notification-menu";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent } from "@/components/ui/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/lib/auth";
import type { AdminOverview, PanelOverview } from "@/lib/api";
import { cn } from "@/lib/utils";

export interface DashboardNavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  group?: string;
  external?: boolean;
}

interface DashboardShellProps {
  sectionLabel: string;
  navItems: DashboardNavItem[];
  pageTitle: string;
  children: ReactNode;
  sidebarFooter?: ReactNode;
  topBanner?: ReactNode;
  webTerminalUrl?: string;
  panelOverview?: PanelOverview | null;
  adminOverview?: AdminOverview | null;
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
  topBanner,
  webTerminalUrl,
  panelOverview,
  adminOverview,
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
  const closedUserMenuByPointerRef = useRef(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, impersonatedBy, logout } = useAuth();
  const reduceMotion = useReducedMotion();

  const navGroups = useMemo(() => groupNavItems(navItems), [navItems]);
  const shortcutLabel = useMemo(() => (isMacPlatform() ? "⌘K" : "Ctrl K"), []);
  const panelSubtitle = sectionLabel === "Admin" ? "Panel Admin" : "Panel Klien";

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setWibTime(formatWIBClock(new Date()));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  async function handleSignOut() {
    await logout();
    navigate("/login", { replace: true });
  }

  function renderBrand(showText: boolean) {
    return (
      <Link
        to={navItems[0]?.to ?? "/"}
        className="inline-flex min-w-0 items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
      >
        <HostpanelLogo size="md" showWordmark={false} />
        {showText ? (
          <div className="min-w-0">
            <p className="truncate text-[15.5px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
              HostPanel
            </p>
            <p className="mt-0.5 truncate text-[12px] leading-tight text-text-muted">
              {panelSubtitle}
            </p>
          </div>
        ) : null}
      </Link>
    );
  }

  function renderNavList(mode: "desktop" | "mobile") {
    const rail = mode === "desktop" && collapsed;
    return (
      <nav
        aria-label={`Navigasi ${sectionLabel}`}
        className={cn(
          "flex-1 overflow-y-auto px-3 space-y-5",
          mode === "desktop" ? (rail ? "pt-2 pb-4" : "pt-3 pb-4") : "py-4",
        )}
      >
        {navGroups.map((group, groupIdx) => (
          <div key={group.label ?? `group-${groupIdx}`} className="space-y-1">
            {group.label && !rail ? (
              <p className="px-3 pb-1 text-[11px] font-medium text-text-muted">{group.label}</p>
            ) : null}
            {group.items.map((item) => {
              const Icon = item.icon;
              if (item.external) {
                return (
                  <a
                    key={item.to}
                    href={item.to}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={rail ? item.label : undefined}
                    aria-label={rail ? item.label : undefined}
                    className={cn(
                      "group relative flex items-center gap-2.5 rounded-[10px] px-3 text-[13.5px] font-medium text-text-secondary transition-colors duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
                      mode === "mobile" ? "min-h-11" : "min-h-9",
                      rail && "justify-center px-0",
                    )}
                  >
                    <Icon
                      className="relative z-10 h-[17px] w-[17px] shrink-0 text-text-muted transition-colors duration-150 [@media(hover:hover)]:group-hover:text-text-primary"
                      strokeWidth={1.5}
                    />
                    {rail ? (
                      <span className="sr-only">{item.label}</span>
                    ) : (
                      <>
                        <span className="relative z-10 truncate">{item.label}</span>
                        <ArrowUpRight
                          className="relative z-10 ml-auto h-3.5 w-3.5 shrink-0 text-text-muted transition-colors duration-150 [@media(hover:hover)]:group-hover:text-text-primary"
                          strokeWidth={1.5}
                        />
                      </>
                    )}
                  </a>
                );
              }
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  title={rail ? item.label : undefined}
                  aria-label={rail ? item.label : undefined}
                  className={({ isActive }) =>
                    cn(
                      "group relative flex items-center gap-2.5 rounded-[10px] px-3 text-[13.5px] font-medium transition-colors duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
                      mode === "mobile" ? "min-h-11" : "min-h-9",
                      rail && "justify-center px-0",
                      isActive
                        ? "text-text-primary"
                        : "text-text-secondary [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary",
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
                          className="absolute inset-0 rounded-[10px] bg-white shadow-[0_1px_2px_rgba(16,24,20,0.06)] dark:bg-surface-active dark:shadow-none"
                        />
                      ) : isActive ? (
                        <span
                          aria-hidden="true"
                          className="absolute inset-0 rounded-[10px] bg-white shadow-[0_1px_2px_rgba(16,24,20,0.06)] dark:bg-surface-active dark:shadow-none"
                        />
                      ) : null}
                      <Icon
                        className={cn(
                          "relative z-10 h-[17px] w-[17px] shrink-0 transition-colors duration-150",
                          isActive
                            ? "text-text-primary"
                            : "text-text-muted [@media(hover:hover)]:group-hover:text-text-primary",
                        )}
                        strokeWidth={1.5}
                      />
                      {rail ? (
                        <span className="sr-only">{item.label}</span>
                      ) : (
                        <span className="relative z-10 truncate">{item.label}</span>
                      )}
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

  function renderUserFooter(rail = false) {
    return (
      <div className={cn("border-t border-border-hairline", rail ? "flex justify-center p-2.5" : "px-2.5 py-2.5")}>
        <div className={cn("flex items-center", rail ? "justify-center" : "w-full gap-2.5 px-2 py-2")}>
          {rail ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Menu akun"
                  title={user?.username ?? "Akun"}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-active font-mono text-[13px] font-semibold text-text-primary uppercase transition-[background-color,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:bg-surface-hover active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer"
                >
                  {(user?.username ?? "u").slice(0, 1)}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                side="right"
                align="end"
                className="w-48"
                onPointerDownOutside={() => {
                  closedUserMenuByPointerRef.current = true;
                }}
                onCloseAutoFocus={(event) => {
                  if (pendingPasswordModalRef.current) {
                    event.preventDefault();
                    pendingPasswordModalRef.current = false;
                    closedUserMenuByPointerRef.current = false;
                    return;
                  }
                  if (closedUserMenuByPointerRef.current) {
                    event.preventDefault();
                    closedUserMenuByPointerRef.current = false;
                  }
                }}
              >
                {user?.role !== "admin" ? (
                  <DropdownMenuItem
                    onPointerDown={() => {
                      closedUserMenuByPointerRef.current = true;
                    }}
                    onSelect={() => {
                      setDrawerOpen(false);
                      navigate("/panel/settings");
                    }}
                  >
                    <Settings className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                    <span>Pengaturan</span>
                  </DropdownMenuItem>
                ) : null}
                {!impersonatedBy ? (
                  <DropdownMenuItem
                    onPointerDown={() => {
                      closedUserMenuByPointerRef.current = true;
                    }}
                    onSelect={() => {
                      setDrawerOpen(false);
                      pendingPasswordModalRef.current = true;
                      setPasswordModalOpen(true);
                    }}
                  >
                    <KeyRound className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                    <span>Ubah Password</span>
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onPointerDown={() => {
                    closedUserMenuByPointerRef.current = true;
                  }}
                  onSelect={() => {
                    setDrawerOpen(false);
                    void handleSignOut();
                  }}
                  className="text-destructive data-[highlighted]:bg-destructive/10"
                >
                  <LogOut className="h-4 w-4" strokeWidth={1.5} />
                  <span>Keluar</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <>
              <span
                aria-hidden="true"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-active font-mono text-[13px] font-semibold text-text-primary uppercase"
              >
                {(user?.username ?? "u").slice(0, 1)}
              </span>
              <div className="min-w-0 flex-1 leading-tight">
                <p className="truncate text-[13.5px] font-medium text-text-primary">
                  {user?.username ?? "Akun"}
                </p>
                <p className="mt-0.5 truncate text-[12px] text-text-muted">{user?.email ?? ""}</p>
              </div>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="Menu akun"
                    className="inline-flex h-11 w-11 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-[8px] text-text-muted transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer"
                  >
                    <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  side="top"
                  align="end"
                  className="w-48"
                  onPointerDownOutside={() => {
                    closedUserMenuByPointerRef.current = true;
                  }}
                  onCloseAutoFocus={(event) => {
                    if (pendingPasswordModalRef.current) {
                      event.preventDefault();
                      pendingPasswordModalRef.current = false;
                      closedUserMenuByPointerRef.current = false;
                      return;
                    }
                    if (closedUserMenuByPointerRef.current) {
                      event.preventDefault();
                      closedUserMenuByPointerRef.current = false;
                    }
                  }}
                >
                  {user?.role !== "admin" ? (
                    <DropdownMenuItem
                      onPointerDown={() => {
                        closedUserMenuByPointerRef.current = true;
                      }}
                      onSelect={() => {
                        setDrawerOpen(false);
                        navigate("/panel/settings");
                      }}
                    >
                      <Settings className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                      <span>Pengaturan</span>
                    </DropdownMenuItem>
                  ) : null}
                  {!impersonatedBy ? (
                    <DropdownMenuItem
                      onPointerDown={() => {
                        closedUserMenuByPointerRef.current = true;
                      }}
                      onSelect={() => {
                        setDrawerOpen(false);
                        pendingPasswordModalRef.current = true;
                        setPasswordModalOpen(true);
                      }}
                    >
                      <KeyRound className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                      <span>Ubah Password</span>
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onPointerDown={() => {
                      closedUserMenuByPointerRef.current = true;
                    }}
                    onSelect={() => {
                      setDrawerOpen(false);
                      void handleSignOut();
                    }}
                    className="text-destructive data-[highlighted]:bg-destructive/10"
                  >
                    <LogOut className="h-4 w-4" strokeWidth={1.5} />
                    <span>Keluar</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-text-primary flex overflow-x-clip">
      {/* Desktop fixed sidebar: 244px, collapsible to a 56px icon rail */}
      <aside
        className={cn(
          "hidden lg:flex lg:shrink-0 lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 border-r border-[var(--border-sidebar)] bg-sidebar transition-[width,background-color,border-color] duration-200 ease-[var(--ease-out)]",
          collapsed ? "lg:w-14" : "lg:w-[244px]",
        )}
      >
        <div
          className={cn(
            "flex h-14 items-center border-b border-border-hairline",
            collapsed ? "justify-center px-2" : "justify-between gap-2 px-4",
          )}
        >
          {renderBrand(!collapsed)}
          {!collapsed ? (
            <button
              type="button"
              onClick={toggleCollapsed}
              title="Ciutkan sidebar"
              aria-label="Ciutkan sidebar"
              aria-expanded={true}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-text-muted transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer"
            >
              <PanelLeftClose className="h-4 w-4" strokeWidth={1.5} />
            </button>
          ) : null}
        </div>
        {collapsed ? (
          <div className="flex justify-center px-2 pt-2.5 pb-1">
            <button
              type="button"
              onClick={toggleCollapsed}
              title="Lebarkan sidebar"
              aria-label="Lebarkan sidebar"
              aria-expanded={false}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-border-hairline bg-surface/70 text-text-secondary transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:border-border-strong [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer"
            >
              <PanelLeftOpen className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        ) : null}
        {renderNavList("desktop")}
        {collapsed ? (
          renderUserFooter(true)
        ) : (
          <>
            {sidebarFooter ? <div className="px-3 pb-3">{sidebarFooter}</div> : null}
            {renderUserFooter(false)}
          </>
        )}
      </aside>

      <Drawer open={drawerOpen} onOpenChange={setDrawerOpen}>
        <DrawerContent
          side="left"
          aria-describedby={undefined}
          className="w-64 max-w-[82vw] bg-sidebar lg:hidden"
        >
          <DialogTitle className="sr-only">Menu navigasi {sectionLabel}</DialogTitle>
          <div className="flex h-14 items-center justify-between border-b border-border-hairline px-4">
            {renderBrand(true)}
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Tutup menu navigasi"
              className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] text-text-secondary transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
          {renderNavList("mobile")}
          {sidebarFooter ? <div className="px-3 pb-3">{sidebarFooter}</div> : null}
          {renderUserFooter()}
        </DrawerContent>
      </Drawer>

      {/* Main area */}
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col transition-[padding] duration-200 ease-[var(--ease-out)]",
          collapsed ? "lg:pl-14" : "lg:pl-[244px]",
        )}
      >
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-border-hairline bg-canvas/95 px-4 backdrop-blur-sm sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Buka menu navigasi"
              className="inline-flex h-11 w-11 items-center justify-center rounded-[10px] border border-border-strong bg-transparent text-text-secondary transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas lg:hidden cursor-pointer"
            >
              <Menu className="h-4 w-4" strokeWidth={1.5} />
            </button>
            <h1 className="truncate text-sm font-semibold tracking-tight text-text-primary">
              {pageTitle}
            </h1>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Cari halaman atau aksi"
              className="inline-flex h-11 w-11 justify-center sm:h-9 sm:w-auto sm:justify-start items-center gap-2 rounded-[10px] border border-border-hairline bg-white px-3 text-xs text-text-muted shadow-[0_1px_2px_rgba(16,24,20,0.03)] transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:border-border-strong [@media(hover:hover)]:hover:text-text-primary active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:min-w-52 dark:bg-surface-inset dark:shadow-none cursor-pointer"
            >
              <Search className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
              <span className="hidden sm:inline">Cari halaman atau aksi...</span>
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

            <NotificationMenu
              role={user?.role}
              panelOverview={panelOverview}
              adminOverview={adminOverview}
            />

            <ThemeToggle />
          </div>
        </header>

        {topBanner ? topBanner : null}

        <main className="flex-1">
          <m.div
            key={location.pathname}
            initial={reduceMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={
              reduceMotion ? { duration: 0 } : { duration: 0.15, ease: [0.23, 1, 0.32, 1] }
            }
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
        webTerminalUrl={webTerminalUrl}
        disablePasswordChange={impersonatedBy !== null}
        onOpenPasswordModal={() => setPasswordModalOpen(true)}
        onSignOut={() => void handleSignOut()}
      />

      <ChangePasswordModal open={passwordModalOpen} onClose={() => setPasswordModalOpen(false)} />
    </div>
  );
}
