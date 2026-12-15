import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronRight,
  Info,
  LifeBuoy,
  Menu,
  Search,
  X,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { CopyButton } from "@/components/shared/copy-button";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { buttonVariants } from "@/components/ui/button";
import {
  DOCS_GROUP_ORDER,
  buildDocsArticles,
  type DocBlock,
  type DocConfigItem,
} from "@/data/docs-content";
import { api, type PanelOverview } from "@/lib/api";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { cn } from "@/lib/utils";

function renderInlineText(text: string): ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      return (
        <code
          key={idx}
          className="rounded-[5px] border border-border-hairline bg-surface-inset px-1.5 py-0.5 font-mono text-[12.5px] text-text-primary"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-text-primary">
          {token.slice(2, -2)}
        </strong>
      );
    }
    return token;
  });
}

function StackedConfigBox({ items }: { items: readonly DocConfigItem[] }) {
  return (
    <div className="divide-y divide-border-hairline overflow-hidden rounded-[12px] border border-border-hairline bg-surface">
      {items.map((item, idx) => {
        const isTeal = item.badgeTone === "teal";
        return (
          <div
            key={`${item.badge}-${idx}`}
            className="flex items-center justify-between gap-3 px-4 py-3"
          >
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span
                className={cn(
                  "inline-flex w-[84px] shrink-0 items-center justify-center rounded-[6px] py-0.5 font-mono text-[10.5px] uppercase tracking-[0.06em]",
                  isTeal
                    ? "bg-[#E3F5EE] text-[#18634E] dark:bg-[#152E28] dark:text-[#74E3BE]"
                    : "bg-black/[0.05] text-text-secondary dark:bg-white/[0.06]",
                )}
              >
                {item.badge}
              </span>
              <code className="min-w-0 truncate font-mono text-[13px] text-text-primary">
                {item.prefix ? (
                  <span className="mr-1.5 text-text-muted">{item.prefix}</span>
                ) : null}
                {item.value}
              </code>
            </div>
            {item.copyValue ? (
              <CopyButton
                value={item.copyValue}
                variant="ghost"
                size="sm"
                label="Salin"
                showLabel={false}
                copiedMessage={`${item.badge} disalin`}
                className="h-10 w-10 sm:h-7 sm:w-7 p-0 text-text-muted hover:text-text-primary"
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function SpecTable({
  headers,
  rows,
}: {
  headers: readonly string[];
  rows: readonly (readonly string[])[];
}) {
  return (
    <div className="overflow-x-auto rounded-[12px] border border-border-hairline bg-surface">
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-border-hairline font-mono text-[10.5px] uppercase tracking-[0.08em] text-text-muted">
            {headers.map((head) => (
              <th key={head} className="px-4 py-2.5 font-medium whitespace-nowrap">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border-hairline text-[13.5px]">
          {rows.map((cells, rIdx) => (
            <tr key={rIdx}>
              {cells.map((cell, cIdx) => (
                <td
                  key={cIdx}
                  className={cn(
                    "px-4 py-3 align-top",
                    cIdx === 0 && "font-medium text-text-primary whitespace-nowrap",
                    cIdx === 1 && "font-mono text-[12.5px] text-text-primary tabular-nums",
                    cIdx >= 2 && "text-text-secondary",
                  )}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CodeBlock({
  filename,
  lang,
  code,
}: {
  filename: string;
  lang: string;
  code: string;
}) {
  return (
    <div className="overflow-hidden rounded-[12px] border border-border-hairline bg-surface-inset">
      <div className="flex items-center justify-between gap-2 border-b border-border-hairline px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 rounded-[6px] bg-[#E3F5EE] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-[#18634E] dark:bg-[#152E28] dark:text-[#74E3BE]">
            {lang}
          </span>
          <span className="truncate font-mono text-[12px] text-text-muted">{filename}</span>
        </div>
        <CopyButton
          value={code}
          variant="ghost"
          size="sm"
          label="Salin"
          copiedMessage="Snippet disalin"
          className="min-h-9 sm:min-h-7 px-2.5 text-[11px]"
        />
      </div>
      <pre className="overflow-x-auto p-4 font-mono text-[13px] leading-relaxed text-text-primary">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function FlowDiagram({ nodes }: { nodes: readonly { label: string; detail: string }[] }) {
  return (
    <div className="overflow-x-auto rounded-[12px] border border-border-hairline bg-surface p-4">
      <div className="flex min-w-max items-center gap-2">
        {nodes.map((node, idx) => (
          <div key={node.label} className="flex items-center gap-2">
            <div className="rounded-[10px] border border-border-hairline bg-surface-inset px-3.5 py-2.5">
              <p className="font-mono text-[12.5px] font-medium text-text-primary">{node.label}</p>
              <p className="mt-0.5 text-[11px] text-text-muted">{node.detail}</p>
            </div>
            {idx < nodes.length - 1 ? (
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-text-muted" strokeWidth={1.5} />
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function renderDocBlock(block: DocBlock, index: number): ReactNode {
  switch (block.type) {
    case "p":
      return (
        <p key={index} className="text-[14.5px] leading-[1.7] text-text-secondary">
          {renderInlineText(block.text)}
        </p>
      );
    case "config-stack":
      return <StackedConfigBox key={index} items={block.items} />;
    case "table":
      return <SpecTable key={index} headers={block.headers} rows={block.rows} />;
    case "code":
      return (
        <CodeBlock
          key={index}
          filename={block.filename}
          lang={block.lang}
          code={block.code}
        />
      );
    case "flow":
      return <FlowDiagram key={index} nodes={block.nodes} />;
    case "list":
      return (
        <ul
          key={index}
          className="list-disc space-y-2 pl-5 text-[14.5px] leading-[1.65] text-text-secondary"
        >
          {block.items.map((item, i) => (
            <li key={i}>{renderInlineText(item)}</li>
          ))}
        </ul>
      );
    case "steps":
      return (
        <ol key={index} className="space-y-3">
          {block.items.map((step, i) => (
            <li
              key={i}
              className="flex gap-3.5 rounded-[12px] border border-border-hairline bg-surface p-4"
            >
              <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-[#E3F5EE] font-mono text-[11px] font-semibold text-[#18634E] dark:bg-[#152E28] dark:text-[#74E3BE]">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-[14px] font-semibold text-text-primary">{step.title}</p>
                <p className="text-[13.5px] leading-relaxed text-text-secondary">
                  {renderInlineText(step.detail)}
                </p>
              </div>
            </li>
          ))}
        </ol>
      );
    case "callout": {
      const isWarning = block.tone === "warning";
      const Icon = isWarning ? AlertTriangle : Info;
      return (
        <div
          key={index}
          className={cn(
            "flex gap-3 rounded-[12px] border p-4",
            isWarning
              ? "border-warning/30 bg-warning/8"
              : "border-brand-accent/25 bg-[#E3F5EE]/70 dark:bg-[#152E28]/60",
          )}
        >
          <Icon
            className={cn(
              "mt-0.5 h-4 w-4 shrink-0",
              isWarning ? "text-warning" : "text-brand-accent",
            )}
            strokeWidth={1.5}
          />
          <div className="min-w-0 space-y-1">
            <p className="text-[13.5px] font-semibold text-text-primary">{block.title}</p>
            <p className="text-[13.5px] leading-relaxed text-text-secondary">
              {renderInlineText(block.body)}
            </p>
          </div>
        </div>
      );
    }
  }
}

const FOOTER_CLOUD_MASK =
  "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.20) 22%, rgba(0,0,0,0.72) 52%, black 82%)";

function formatBreadcrumbGroup(group: string): string {
  const lower = group.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function getArticlePath(slug: string): string {
  return slug === "ringkasan" ? "/docs" : `/docs/${slug}`;
}

export function DocsPage() {
  const { slug } = useParams<{ slug?: string }>();
  const { user } = useAuth();
  const reduceMotion = useReducedMotion();
  const searchInputRef = useRef<HTMLInputElement>(null);
  useSlashFocus(searchInputRef);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeAnchor, setActiveAnchor] = useState("");
  const [baseDomain, setBaseDomain] = useState("example.my.id");
  const [announcement, setAnnouncement] = useState("");
  const [announcementDismissed, setAnnouncementDismissed] = useState(false);
  const [overview, setOverview] = useState<PanelOverview | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .publicStatus()
      .then((status) => {
        if (!cancelled) {
          if (status.base_domain) setBaseDomain(status.base_domain);
          setAnnouncement(status.announcement.trim());
        }
      })
      .catch(() => {
        // Keep safe defaults when public status request fails.
      });

    if (user && user.role !== "admin" && user.status === "active") {
      api
        .panelOverview()
        .then((ov) => {
          if (!cancelled) {
            setOverview(ov);
            if (ov.base_domain) setBaseDomain(ov.base_domain);
          }
        })
        .catch(() => {
          // Optional account metadata on public docs portal.
        });
    }

    return () => {
      cancelled = true;
    };
  }, [user]);

  const articles = useMemo(
    () =>
      buildDocsArticles({
        baseDomain,
        username: user?.username ?? "username",
        phpVersions: overview?.enabled_php_versions ?? ["8.2", "8.3", "8.4"],
        maxUploadMb: overview?.plan.max_upload_mb ?? 95,
        sftpEnabled: overview?.sftp_enabled ?? false,
        sftpHost: overview?.sftp_host ?? baseDomain,
        sftpPort: overview?.sftp_port ?? 22,
        sftpUsername: overview?.sftp_username ?? user?.username ?? "username",
        webTerminalUrl: overview?.web_terminal_url.trim() ?? "",
        pmaUrl: overview?.pma_url.trim() ?? "",
      }),
    [baseDomain, overview, user?.username],
  );

  const activeIndex = useMemo(() => {
    if (!slug) return 0;
    const found = articles.findIndex((a) => a.slug === slug);
    return found >= 0 ? found : 0;
  }, [articles, slug]);

  const activeArticle = articles[activeIndex];
  const prevArticle = activeIndex > 0 ? articles[activeIndex - 1] : null;
  const nextArticle = activeIndex < articles.length - 1 ? articles[activeIndex + 1] : null;

  useEffect(() => {
    document.title = `${activeArticle.title} | Dokumentasi HostPanel`;
    return () => {
      document.title = "HostPanel";
    };
  }, [activeArticle.title]);

  useEffect(() => {
    setActiveAnchor(activeArticle.sections[0]?.id ?? "");
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  }, [activeArticle.slug, activeArticle.sections, reduceMotion]);

  useEffect(() => {
    if (!drawerOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setDrawerOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  useEffect(() => {
    const sectionIds = activeArticle.sections.map((section) => section.id);
    if (sectionIds.length === 0) return;

    let rafId = 0;

    function updateActiveHeading() {
      rafId = 0;
      if (window.scrollY < 80) {
        setActiveAnchor(sectionIds[0]);
        return;
      }
      let current = sectionIds[0];
      for (const id of sectionIds) {
        const el = document.getElementById(id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= 130) {
          current = id;
        }
      }
      setActiveAnchor(current);
    }

    function scheduleUpdate() {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateActiveHeading);
    }

    updateActiveHeading();
    window.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate);
    return () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
    };
  }, [activeArticle]);

  const trimmedQuery = query.trim().toLowerCase();

  const groupedArticles = useMemo(() => {
    return DOCS_GROUP_ORDER.map((group) => ({
      group,
      items: articles.filter((article) => {
        if (article.group !== group) return false;
        if (!trimmedQuery) return true;
        return (
          article.title.toLowerCase().includes(trimmedQuery) ||
          article.description.toLowerCase().includes(trimmedQuery) ||
          article.keywords.toLowerCase().includes(trimmedQuery)
        );
      }),
    })).filter((entry) => entry.items.length > 0);
  }, [articles, trimmedQuery]);

  const ctaTarget = user ? getDefaultRouteForUser(user) : "/login";
  const ctaLabel = user ? "Dashboard" : "Masuk";
  const showAnnouncement = announcement !== "" && !announcementDismissed;

  function renderSidebarBody(onNavigate?: () => void) {
    return (
      <div>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
            strokeWidth={1.5}
          />
          <input
            ref={onNavigate ? undefined : searchInputRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Cari dokumentasi..."
            aria-label="Cari dokumentasi"
            className="h-9 w-full rounded-[10px] border border-border-hairline bg-surface pl-8 pr-9 text-[13px] text-text-primary placeholder:text-text-muted transition-[border-color,box-shadow] duration-150 hover:border-border-strong focus:outline-none focus-visible:outline-none focus-visible:border-brand-accent focus-visible:ring-1 focus-visible:ring-brand-accent"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Bersihkan pencarian"
              className="absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-border-hairline bg-surface-inset px-1.5 py-0.5 font-mono text-[10px] text-text-muted">
              /
            </kbd>
          )}
        </div>

        <nav aria-label="Daftar dokumentasi" className="pb-6">
          {groupedArticles.length === 0 ? (
            <p className="mt-6 px-2.5 text-[13px] text-text-muted">
              Tidak ada panduan yang cocok.
            </p>
          ) : (
            groupedArticles.map(({ group, items }) => (
              <div key={group}>
                <p className="mt-6 mb-2 px-2.5 font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-muted">
                  {group}
                </p>
                <div className="space-y-0.5">
                  {items.map((article) => {
                    const active = article.slug === activeArticle.slug;
                    return (
                      <Link
                        key={article.slug}
                        to={getArticlePath(article.slug)}
                        onClick={onNavigate}
                        className={cn(
                          "flex min-h-11 items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-[13.5px] transition-colors focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent lg:min-h-0",
                          active
                            ? "bg-[#E3F5EE] font-medium text-[#18634E] dark:bg-[#162C26] dark:text-[#74E3BE]"
                            : "text-text-secondary hover:bg-surface-hover hover:text-text-primary",
                        )}
                      >
                        <span className="truncate">{article.title}</span>
                        {article.duration ? (
                          <span className="shrink-0 font-mono text-[11px] text-text-muted">
                            {article.duration}
                          </span>
                        ) : null}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </nav>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-text-primary">
      {/* Conditional Announcement Strip */}
      {showAnnouncement ? (
        <div className="relative flex h-9 items-center justify-center gap-3 border-b border-border-hairline bg-surface px-10 text-xs">
          <span className="shrink-0 rounded-[6px] bg-[#E3F5EE] px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.06em] text-[#18634E] dark:bg-[#152E28] dark:text-[#74E3BE]">
            INFO
          </span>
          <span className="truncate text-text-secondary">{announcement}</span>
          <Link
            to="/panel"
            className="hidden shrink-0 items-center gap-1 font-medium text-brand-accent hover:opacity-80 sm:inline-flex"
          >
            <span>Buka Panel</span>
            <ArrowRight className="h-3 w-3" strokeWidth={1.5} />
          </Link>
          <button
            type="button"
            onClick={() => setAnnouncementDismissed(true)}
            aria-label="Tutup pengumuman"
            className="absolute right-2.5 inline-flex h-9 w-9 sm:h-6 sm:w-6 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text-primary focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </div>
      ) : null}

      {/* Sticky Public Header */}
      <header className="sticky top-0 z-40 border-b border-border-hairline bg-canvas/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1260px] items-center justify-between gap-4 px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Buka menu dokumentasi"
              className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-[10px] border border-border-hairline bg-surface text-text-secondary hover:bg-surface-hover lg:hidden cursor-pointer"
            >
              <Menu className="h-4 w-4" strokeWidth={1.5} />
            </button>
            <Link
              to={user ? getDefaultRouteForUser(user) : "/"}
              className="inline-flex items-center rounded-md focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent"
            >
              <HostpanelLogo
                size="md"
                iconClassName="h-[26px] w-[26px]"
                wordmarkClassName="text-[16px]"
              />
            </Link>
          </div>

          <nav
            aria-label="Navigasi utama"
            className="hidden items-center gap-7 text-[13.5px] font-medium md:flex"
          >
            <Link
              to="/panel"
              className="text-text-secondary transition-colors hover:text-text-primary"
            >
              Panel
            </Link>
            <Link
              to="/panel/domains"
              className="text-text-secondary transition-colors hover:text-text-primary"
            >
              Domains
            </Link>
            <Link to="/docs" className="text-text-primary">
              Docs
            </Link>
            <Link
              to="/panel/support"
              className="text-text-secondary transition-colors hover:text-text-primary"
            >
              Support
            </Link>
          </nav>

          <div className="flex items-center gap-2">
            <ThemeToggle className="h-9 w-9 rounded-[10px] border border-border-hairline bg-surface" />
            <Link
              to={ctaTarget}
              className={cn(
                buttonVariants({ variant: "primary", size: "sm" }),
                "h-9 rounded-[10px] px-4 text-[13.5px] font-medium",
              )}
            >
              {ctaLabel}
            </Link>
          </div>
        </div>
      </header>

      {/* Mobile Docs Navigation Drawer */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
          />
          <aside className="relative z-10 flex w-72 max-w-[84vw] flex-col border-r border-border-hairline bg-sidebar p-4">
            <div className="mb-4 flex items-center justify-between">
              <HostpanelLogo size="sm" />
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Tutup menu dokumentasi"
                className="inline-flex h-11 w-11 items-center justify-center rounded-[8px] text-text-secondary hover:bg-surface-hover cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              {renderSidebarBody(() => setDrawerOpen(false))}
            </div>
          </aside>
        </div>
      ) : null}

      {/* 3-Column Editorial Layout */}
      <div className="mx-auto flex min-h-[calc(100vh-4rem)] w-full max-w-[1260px] flex-1 items-start px-6 lg:px-8">
        {/* Left Sticky Sidebar */}
        <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-[252px] shrink-0 overflow-y-auto border-r border-border-hairline py-7 pr-6 lg:block">
          {renderSidebarBody()}
        </aside>

        {/* Center Article Column */}
        <main className="mx-auto min-w-0 max-w-[668px] flex-1 px-0 py-8 pb-16 sm:pb-20 lg:px-10">
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-2 font-mono text-[12.5px]"
          >
            <span className="text-text-muted">{formatBreadcrumbGroup(activeArticle.group)}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-text-muted" strokeWidth={1.5} />
            <span className="text-text-primary">{activeArticle.title}</span>
          </nav>

          {/* Editorial Dither Hero Banner */}
          <div className="relative mt-3.5 mb-8 h-[196px] w-full overflow-hidden rounded-[14px] border border-border-hairline bg-[#F2F7F5] sm:h-[214px] dark:bg-[#0E1513]">
            <img
              src="/assets/docs-banner-light.webp"
              alt=""
              aria-hidden="true"
              decoding="sync"
              className="pointer-events-none select-none absolute inset-0 h-full w-full object-cover dark:hidden"
            />
            <img
              src="/assets/docs-banner-dark.webp"
              alt=""
              aria-hidden="true"
              decoding="sync"
              className="pointer-events-none select-none absolute inset-0 hidden h-full w-full object-cover dark:block"
            />
            <div className="absolute bottom-3.5 left-3.5">
              <span className="inline-flex items-center gap-1.5 rounded-[6px] border border-black/10 bg-white/95 px-2.5 py-1 font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-[#111F1B] shadow-sm dark:border-white/12 dark:bg-[#0E1110]/88 dark:text-[#E8F2EE] dark:shadow-none dark:backdrop-blur-sm">
                <BookOpen className="h-3 w-3" strokeWidth={1.5} />
                {activeArticle.showFullHero
                  ? "DOKUMENTASI HOSTPANEL"
                  : `${activeArticle.group} · HOSTPANEL`}
              </span>
            </div>
          </div>

          <m.div
            key={activeArticle.slug}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <header>
              <h1 className="text-[32px] font-medium leading-[1.15] tracking-[-0.03em] text-text-primary sm:text-[36px]">
                {activeArticle.showFullHero ? "Dokumentasi HostPanel" : activeArticle.title}
              </h1>
              <p className="mt-3.5 text-[15.5px] leading-[1.68] text-text-secondary">
                {activeArticle.description}
              </p>
              {activeArticle.updatedAt ? (
                <p className="mt-3 font-mono text-[12px] text-text-muted">
                  Terakhir diperbarui {activeArticle.updatedAt}
                </p>
              ) : null}
            </header>

            <div className="mt-2">
              {activeArticle.sections.map((section) => (
                <section
                  key={section.id}
                  id={section.id}
                  className="scroll-mt-24 border-b border-border-hairline pb-9 last:border-b-0 last:pb-0"
                >
                  <h2 className="mt-11 mb-3.5 text-[21px] font-medium tracking-[-0.02em] text-text-primary sm:text-[22px]">
                    {section.heading}
                  </h2>
                  <div className="space-y-4">
                    {section.blocks.map((block, idx) => renderDocBlock(block, idx))}
                  </div>
                </section>
              ))}
            </div>
          </m.div>

          {/* Prev / Next Navigation Cards */}
          <div className="mt-14 grid gap-3 border-t border-border-hairline pt-8 sm:grid-cols-2">
            {prevArticle ? (
              <Link
                to={getArticlePath(prevArticle.slug)}
                className="group flex flex-col items-start rounded-[12px] border border-border-hairline bg-surface p-4 text-left transition-colors hover:border-border-strong hover:bg-surface-hover focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent"
              >
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-text-muted">
                  <ArrowLeft
                    className="h-3 w-3 transition-transform duration-150 group-hover:-translate-x-0.5"
                    strokeWidth={1.5}
                  />
                  Sebelumnya
                </span>
                <span className="mt-1 text-[14px] font-medium text-text-primary">
                  {prevArticle.title}
                </span>
              </Link>
            ) : (
              <div />
            )}
            {nextArticle ? (
              <Link
                to={getArticlePath(nextArticle.slug)}
                className="group flex flex-col items-end rounded-[12px] border border-border-hairline bg-surface p-4 text-right transition-colors hover:border-border-strong hover:bg-surface-hover focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent"
              >
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-text-muted">
                  Berikutnya
                  <ArrowRight
                    className="h-3 w-3 transition-transform duration-150 group-hover:translate-x-0.5"
                    strokeWidth={1.5}
                  />
                </span>
                <span className="mt-1 text-[14px] font-medium text-text-primary">
                  {nextArticle.title}
                </span>
              </Link>
            ) : null}
          </div>
        </main>

        {/* Right Sticky TOC Rail */}
        <aside className="sticky top-16 hidden h-[calc(100vh-4rem)] w-[228px] shrink-0 overflow-y-auto py-8 pl-2 xl:block">
          <p className="mb-3 font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-muted">
            DI HALAMAN INI
          </p>
          <ul className="relative space-y-0.5 border-l border-border-hairline">
            {activeArticle.sections.map((section) => {
              const active = activeAnchor === section.id;
              return (
                <li key={section.id} className="relative">
                  {active ? (
                    <m.span
                      layoutId="docs-toc-active-bar"
                      transition={
                        reduceMotion
                          ? { duration: 0 }
                          : { type: "spring", stiffness: 460, damping: 36 }
                      }
                      aria-hidden="true"
                      className="absolute -left-[1.5px] top-1 bottom-1 w-[2px] rounded-full bg-brand-accent"
                    />
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveAnchor(section.id);
                      document
                        .getElementById(section.id)
                        ?.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
                    }}
                    className={cn(
                      "block w-full py-1.5 pl-3.5 text-left text-[13px] leading-snug transition-colors focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer",
                      active
                        ? "font-medium text-text-primary"
                        : "text-text-muted hover:text-text-primary",
                    )}
                  >
                    {section.heading}
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="mt-7 w-full rounded-[12px] border border-border-hairline bg-surface p-4">
            <p className="text-[13.5px] font-semibold text-text-primary">Butuh bantuan?</p>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-text-secondary">
              Kendala kuota, subdomain, atau akun? Cek panduan bantuan atau hubungi admin.
            </p>
            <Link
              to="/panel/support"
              className="mt-3 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-brand-accent hover:opacity-80"
            >
              <LifeBuoy className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Buka Support & FAQ</span>
            </Link>
          </div>
        </aside>
      </div>

      {/* Full-Width 3-Zone Editorial Footer */}
      <footer className="relative flex min-h-[78vh] w-full flex-col justify-between overflow-hidden border-t border-border-hairline bg-[#F2F4F2] sm:min-h-[84vh] dark:bg-[#0E1110]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[76%] w-full select-none"
          style={{ maskImage: FOOTER_CLOUD_MASK, WebkitMaskImage: FOOTER_CLOUD_MASK }}
        >
          <img
            src="/assets/footer-dither-light.webp"
            alt=""
            aria-hidden="true"
            decoding="sync"
            className="pointer-events-none select-none h-full w-full object-cover object-bottom dark:hidden"
          />
          <img
            src="/assets/footer-dither-dark.webp"
            alt=""
            aria-hidden="true"
            decoding="sync"
            className="pointer-events-none select-none hidden h-full w-full object-cover object-bottom dark:block"
          />
        </div>

        {/* Zone 1: Top Links Grid */}
        <div className="relative z-20 mx-auto grid w-full max-w-[1260px] grid-cols-1 gap-10 px-6 pt-16 pb-12 sm:pt-20 md:grid-cols-12 lg:px-8">
          <div className="space-y-3 md:col-span-4">
            <HostpanelLogo size="md" />
            <p className="max-w-xs text-[13px] leading-relaxed text-text-secondary">
              Panel kontrol shared hosting untuk aplikasi PHP multi-versi, database MariaDB, dan
              manajemen berkas dalam container terisolasi.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-4 md:col-span-8">
            <div>
              <p className="mb-3 font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-muted">
                PLATFORM
              </p>
              <ul className="space-y-2 text-[13px] text-text-secondary">
                <li>
                  <Link to="/panel" className="hover:text-text-primary">
                    Dashboard Panel
                  </Link>
                </li>
                <li>
                  <Link to="/panel/domains" className="hover:text-text-primary">
                    Domains
                  </Link>
                </li>
                <li>
                  <Link to="/panel/databases" className="hover:text-text-primary">
                    Databases
                  </Link>
                </li>
                <li>
                  <Link to="/panel/files" className="hover:text-text-primary">
                    File Manager
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <p className="mb-3 font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-muted">
                DOKUMENTASI
              </p>
              <ul className="space-y-2 text-[13px] text-text-secondary">
                <li>
                  <Link to="/docs" className="hover:text-text-primary">
                    Ringkasan
                  </Link>
                </li>
                <li>
                  <Link to="/docs/mulai-cepat" className="hover:text-text-primary">
                    Mulai Cepat
                  </Link>
                </li>
                <li>
                  <Link to="/docs/mariadb-dan-koneksi" className="hover:text-text-primary">
                    Koneksi MariaDB
                  </Link>
                </li>
                <li>
                  <Link to="/docs/pemecahan-masalah" className="hover:text-text-primary">
                    Pemecahan Masalah
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <p className="mb-3 font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-muted">
                AKSES
              </p>
              <ul className="space-y-2 text-[13px] text-text-secondary">
                <li>
                  <Link to="/login" className="hover:text-text-primary">
                    Masuk Panel
                  </Link>
                </li>
                <li>
                  <Link to="/register" className="hover:text-text-primary">
                    Daftar Akun
                  </Link>
                </li>
                <li>
                  <Link to="/panel/settings" className="hover:text-text-primary">
                    Pengaturan
                  </Link>
                </li>
                <li>
                  <Link to="/panel/logs" className="hover:text-text-primary">
                    Error Logs
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <p className="mb-3 font-mono text-[10.5px] uppercase tracking-[0.12em] text-text-muted">
                DUKUNGAN
              </p>
              <ul className="space-y-2 text-[13px] text-text-secondary">
                <li>
                  <Link to="/panel/support" className="hover:text-text-primary">
                    Support & FAQ
                  </Link>
                </li>
                <li>
                  <Link to="/docs/error-logs" className="hover:text-text-primary">
                    Membaca Error Logs
                  </Link>
                </li>
                <li>
                  <Link to="/docs/akun-dan-paket" className="hover:text-text-primary">
                    Batas Kuota
                  </Link>
                </li>
              </ul>
            </div>
          </div>
        </div>

        {/* Zone 2: Giant Wordmark */}
        <div className="relative z-20 flex w-full flex-1 items-end justify-center px-2 pt-12 pb-5 sm:px-4 sm:pb-7">
          <p
            aria-hidden="true"
            className="pointer-events-none w-full select-none whitespace-nowrap text-center text-[clamp(4.5rem,20.2vw,20.5rem)] font-bold leading-[1.02] tracking-[-0.055em] text-[#142923]/[0.14] dark:text-[#E6F1ED]/[0.18]"
          >
            hostpanel
          </p>
        </div>

        {/* Zone 3: Bottom Copyright Strip */}
        <div className="relative z-20 w-full bg-gradient-to-t from-[#F2F4F2]/88 via-[#F2F4F2]/65 to-transparent dark:from-[#0E1110]/88 dark:via-[#0E1110]/65 dark:to-transparent">
          <div className="mx-auto flex w-full max-w-[1260px] flex-col items-center justify-between gap-3 px-6 py-5 text-[13px] text-text-secondary sm:flex-row sm:py-6 lg:px-8">
            <span>© 2026 HostPanel</span>
            <div className="flex flex-wrap items-center justify-center gap-5">
              <Link to="/docs" className="hover:text-text-primary">
                Dokumentasi
              </Link>
              <Link to="/docs/terms" className="hover:text-text-primary">
                Ketentuan Layanan
              </Link>
              <Link to="/docs/privacy" className="hover:text-text-primary">
                Kebijakan Privasi
              </Link>
              <Link to="/panel/support" className="hover:text-text-primary">
                Support & FAQ
              </Link>
              <Link to="/login" className="hover:text-text-primary">
                Masuk Panel
              </Link>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
