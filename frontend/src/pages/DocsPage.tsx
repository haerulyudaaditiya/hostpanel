import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronRight,
  Info,
  LifeBuoy,
  Mail,
  MessageCircle,
  PanelLeft,
  Search,
  X,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { PublicShell } from "@/components/public/public-shell";
import { CopyButton } from "@/components/shared/copy-button";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  DOCS_GROUP_ORDER,
  buildDocsArticles,
  type DocBlock,
  type DocConfigItem,
} from "@/data/docs-content";
import { api, type PanelOverview } from "@/lib/api";
import { useAuth } from "@/lib/auth";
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
              {isTeal ? (
                <Badge
                  tone="active"
                  dot={false}
                  className="w-[84px] shrink-0 justify-center py-0.5 font-mono text-[10.5px] uppercase tracking-[0.06em]"
                >
                  {item.badge}
                </Badge>
              ) : (
                <span className="inline-flex w-[84px] shrink-0 items-center justify-center rounded-[6px] bg-black/[0.05] py-0.5 font-mono text-[10.5px] uppercase tracking-[0.06em] text-text-secondary dark:bg-white/[0.06]">
                  {item.badge}
                </span>
              )}
              <code className="min-w-0 truncate font-mono text-[13px] text-text-primary tabular-nums">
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
          <Badge
            tone="active"
            dot={false}
            className="shrink-0 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em]"
          >
            {lang}
          </Badge>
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
              <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-[#E3F5EE] font-mono text-[11px] font-semibold text-[#18634E] tabular-nums dark:bg-[#152E28] dark:text-[#74E3BE]">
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
  const [baseDomain, setBaseDomain] = useState("hostp.my.id");
  const [announcement, setAnnouncement] = useState("");
  const [announcementDismissed, setAnnouncementDismissed] = useState(false);
  const [supportWhatsAppUrl, setSupportWhatsAppUrl] = useState("");
  const [supportEmail, setSupportEmail] = useState("");
  const [overview, setOverview] = useState<PanelOverview | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .publicStatus()
      .then((status) => {
        if (!cancelled) {
          if (status.base_domain && status.base_domain !== "example.my.id") {
            setBaseDomain(status.base_domain);
          }
          setAnnouncement(status.announcement.trim());
          setSupportWhatsAppUrl(status.support_whatsapp_url.trim());
          setSupportEmail(status.support_email.trim());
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
            if (ov.base_domain && ov.base_domain !== "example.my.id") {
              setBaseDomain(ov.base_domain);
            }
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
        maxUploadMb: overview ? overview.plan.max_upload_mb : null,
        sftpEnabled: overview?.sftp_enabled ?? false,
        sftpHost: overview?.sftp_host ?? baseDomain,
        sftpPort: overview?.sftp_port ?? 2222,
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
            className="h-11 sm:h-9 w-full rounded-[10px] border border-border-hairline bg-surface pl-8 pr-11 sm:pr-9 text-[13px] text-text-primary placeholder:text-text-muted transition-[border-color,box-shadow] duration-150 hover:border-border-strong focus:outline-none focus-visible:outline-none focus-visible:border-brand-accent focus-visible:ring-1 focus-visible:ring-brand-accent"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Bersihkan pencarian"
              className="absolute right-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[6px] text-text-muted hover:bg-surface-hover hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer sm:right-2 sm:h-6 sm:w-6"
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
                          <span className="shrink-0 font-mono text-[11px] text-text-muted tabular-nums">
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
    <PublicShell
      topBanner={
        showAnnouncement ? (
          <div className="relative flex min-h-11 sm:min-h-0 sm:h-9 items-center justify-center gap-3 border-b border-border-hairline bg-surface px-12 text-xs">
            <Badge
              tone="active"
              dot={false}
              className="shrink-0 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.06em]"
            >
              INFORMASI
            </Badge>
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
              className="absolute right-1.5 inline-flex h-11 w-11 sm:right-2.5 sm:h-7 sm:w-7 items-center justify-center rounded-md text-text-muted hover:bg-surface-hover hover:text-text-primary focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent cursor-pointer"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>
        ) : undefined
      }
      headerLeftExtra={
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="Buka daftar dokumentasi"
          className="inline-flex min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 items-center justify-center rounded-[10px] border border-border-strong bg-transparent text-text-secondary hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent lg:hidden cursor-pointer"
        >
          <PanelLeft className="h-4 w-4" strokeWidth={1.5} />
        </button>
      }
    >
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
      <div className="mx-auto flex min-h-[calc(100vh-5rem)] w-full max-w-[1380px] flex-1 items-start px-5 sm:px-8 lg:px-10">
        {/* Left Sticky Sidebar */}
        <aside className="sticky top-20 hidden h-[calc(100vh-5rem)] w-[252px] shrink-0 overflow-y-auto border-r border-border-hairline py-7 pr-6 lg:block">
          {renderSidebarBody()}
        </aside>

        {/* Center Article Column */}
        <main className="mx-auto min-w-0 max-w-[668px] flex-1 px-0 py-8 pb-16 sm:pb-20 lg:px-10">
          <nav
            aria-label="Breadcrumb"
            className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[12.5px]"
          >
            <span className="shrink-0 text-text-muted">{formatBreadcrumbGroup(activeArticle.group)}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-text-muted" strokeWidth={1.5} />
            <span className="min-w-0 truncate text-text-primary">{activeArticle.title}</span>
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
              <h1 className="text-[32px] font-semibold leading-[1.15] tracking-[-0.03em] text-text-primary sm:text-[36px]">
                {activeArticle.showFullHero ? "Dokumentasi HostPanel" : activeArticle.title}
              </h1>
              <p className="mt-3.5 text-[15.5px] leading-[1.68] text-text-secondary">
                {activeArticle.description}
              </p>
              {activeArticle.updatedAt ? (
                <p className="mt-3 font-mono text-[12px] text-text-muted tabular-nums">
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

            {activeArticle.slug === "ringkasan" && (supportWhatsAppUrl || supportEmail) ? (
              <section
                aria-labelledby="docs-support-contact"
                className="mt-10 rounded-[14px] border border-border-hairline bg-surface p-5"
              >
                <h2
                  id="docs-support-contact"
                  className="text-[16px] font-semibold tracking-[-0.015em] text-text-primary"
                >
                  Kontak Bantuan
                </h2>
                <p className="mt-1 text-[13.5px] leading-relaxed text-text-secondary">
                  Ada kendala akun, subdomain, atau kuota? Hubungi pengelola server melalui kontak
                  berikut.
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  {supportWhatsAppUrl ? (
                    <a
                      href={supportWhatsAppUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        buttonVariants({ variant: "outline" }),
                        "rounded-[10px] px-3.5 text-[13px]",
                      )}
                    >
                      <MessageCircle className="h-4 w-4 text-brand-accent" strokeWidth={1.5} />
                      <span>WhatsApp Administrator</span>
                    </a>
                  ) : null}
                  {supportEmail ? (
                    <a
                      href={`mailto:${supportEmail}`}
                      className={cn(
                        buttonVariants({ variant: "outline" }),
                        "rounded-[10px] px-3.5 font-mono text-[12.5px]",
                      )}
                    >
                      <Mail className="h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.5} />
                      <span>{supportEmail}</span>
                    </a>
                  ) : null}
                </div>
              </section>
            ) : null}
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
        <aside className="sticky top-20 hidden h-[calc(100vh-5rem)] w-[228px] shrink-0 overflow-y-auto py-8 pl-2 xl:block">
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
              Kendala kuota, subdomain, atau akun? Periksa panduan bantuan atau hubungi administrator.
            </p>
            <div className="mt-3 flex flex-col gap-2">
              <Link
                to="/panel/support"
                className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-brand-accent hover:opacity-80"
              >
                <LifeBuoy className="h-3.5 w-3.5" strokeWidth={1.5} />
                <span>Buka Bantuan & FAQ</span>
              </Link>
              {supportWhatsAppUrl ? (
                <a
                  href={supportWhatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-text-secondary hover:text-text-primary"
                >
                  <MessageCircle className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>WhatsApp Administrator</span>
                </a>
              ) : null}
              {supportEmail ? (
                <a
                  href={`mailto:${supportEmail}`}
                  className="inline-flex items-center gap-1.5 truncate font-mono text-[11.5px] text-text-secondary hover:text-text-primary"
                >
                  <Mail className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                  <span className="truncate">{supportEmail}</span>
                </a>
              ) : null}
            </div>
          </div>
        </aside>
      </div>
    </PublicShell>
  );
}
