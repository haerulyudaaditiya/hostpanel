import {
  ArrowDown,
  Database,
  FolderOpen,
  Globe,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { Reveal } from "@/components/landing/Reveal";
import { cn } from "@/lib/utils";

type ServiceKey = "website" | "database" | "files";

interface ServiceNode {
  key: ServiceKey;
  title: string;
  subtitle: string;
  routeLabel: string;
  statusLabel: string;
  mobileFlow: string;
  requestPreview: (domain: string) => string;
  requestAction: string;
  hubRoute: string;
  icon: LucideIcon;
  pathD: string;
}

const SERVICE_NODES: readonly ServiceNode[] = [
  {
    key: "website",
    title: "Layanan Website",
    subtitle: "Domain dan aplikasi aktif",
    routeLabel: "website",
    statusLabel: "Aktif",
    mobileFlow: "Pengunjung -> HTTPS -> HostPanel -> Layanan Website terisolasi",
    requestPreview: (domain) => `https://tokobatik.${domain}`,
    requestAction: "GET / · HTTPS terenkripsi",
    hubRoute: "Rute aktif · HTTPS -> Web Server",
    icon: Globe,
    pathD: "M 610 208 C 675 208, 675 62, 740 62",
  },
  {
    key: "database",
    title: "Ruang Database",
    subtitle: "Akses data terpisah per akun",
    routeLabel: "database",
    statusLabel: "Terisolasi",
    mobileFlow: "Pengunjung -> HTTPS -> HostPanel -> Koneksi data privat per akun",
    requestPreview: () => "127.0.0.1:3306 · tokobatik_db",
    requestAction: "Koneksi lokal · Akses privat",
    hubRoute: "Rute aktif · Panel -> Ruang Database",
    icon: Database,
    pathD: "M 610 208 L 740 208",
  },
  {
    key: "files",
    title: "Penyimpanan File",
    subtitle: "Direktori privat per pengguna",
    routeLabel: "file",
    statusLabel: "Terpisah",
    mobileFlow: "Pengunjung -> HTTPS -> HostPanel -> Direktori proyek terpisah aman",
    requestPreview: () => "/tokobatik/public_html",
    requestAction: "Kelola file · Browser / SFTP",
    hubRoute: "Rute aktif · Akses -> Direktori Privat",
    icon: FolderOpen,
    pathD: "M 610 208 C 675 208, 675 354, 740 354",
  },
];

interface ArchitectureDiagramSectionProps {
  baseDomain: string;
}

export function ArchitectureDiagramSection({ baseDomain }: ArchitectureDiagramSectionProps) {
  const displayDomain = !baseDomain || baseDomain === "example.my.id" ? "hostp.my.id" : baseDomain;
  const [activeService, setActiveService] = useState<ServiceKey>("website");
  const activeNode =
    SERVICE_NODES.find((node) => node.key === activeService) ?? SERVICE_NODES[0];

  function handleHover(key: ServiceKey) {
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(hover: hover)").matches
    ) {
      setActiveService(key);
    }
  }

  return (
    <section
      id="arsitektur"
      className="scroll-mt-24 border-t border-border-hairline"
    >
      <div className="mx-auto w-full max-w-[1380px] px-5 py-20 sm:px-8 lg:px-10 lg:py-28">
        <Reveal className="mx-auto max-w-2xl text-center">
          <p className="font-mono text-xs font-medium uppercase tracking-[0.14em] text-brand-accent">
            ARSITEKTUR
          </p>
          <h2 className="mt-3 text-3xl font-semibold leading-[1.08] tracking-[-0.03em] [text-wrap:balance] sm:text-4xl lg:text-[2.75rem]">
            <span className="text-text-primary">Setiap akun berjalan</span>{" "}
            <span className="text-text-muted">di ruang terpisah.</span>
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-[15px] leading-relaxed text-text-secondary [text-wrap:pretty] sm:text-base">
            Trafik pengunjung masuk lewat koneksi HTTPS terenkripsi, lalu diarahkan ke layanan
            website, database, dan penyimpanan yang terisolasi per akun.
          </p>
        </Reveal>

        <Reveal
          delay={0.1}
          className="landing-dot-grid mt-12 overflow-hidden rounded-[20px] border border-border-hairline bg-surface-inset/60"
        >
          <div className="p-6 sm:p-10 lg:p-12">
            <div className="relative hidden md:block">
              <svg
                viewBox="0 0 1000 416"
                preserveAspectRatio="none"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full"
              >
                <path
                  d="M 230 208 L 370 208"
                  fill="none"
                  stroke="var(--brand-accent)"
                  strokeOpacity="0.35"
                  strokeWidth="1.5"
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d="M 230 208 L 370 208"
                  fill="none"
                  stroke="var(--brand-accent)"
                  strokeOpacity="0.9"
                  strokeWidth="1.75"
                  vectorEffect="non-scaling-stroke"
                  className="arch-flow-line"
                />

                {SERVICE_NODES.map((node) => {
                  const isActive = node.key === activeService;
                  return (
                    <g key={node.key}>
                      <path
                        d={node.pathD}
                        fill="none"
                        stroke={isActive ? "var(--brand-accent)" : "var(--border-strong)"}
                        strokeOpacity={isActive ? 0.35 : 1}
                        strokeWidth={isActive ? "1.75" : "1.5"}
                        vectorEffect="non-scaling-stroke"
                        className={cn(
                          "transition-[stroke,opacity] duration-200 ease-[var(--ease-out)]",
                          !isActive && "opacity-35",
                        )}
                      />
                      {isActive ? (
                        <path
                          d={node.pathD}
                          fill="none"
                          stroke="var(--brand-accent)"
                          strokeOpacity="0.92"
                          strokeWidth="1.85"
                          vectorEffect="non-scaling-stroke"
                          className="arch-flow-line"
                        />
                      ) : null}
                    </g>
                  );
                })}
              </svg>

              <div className="relative z-10 grid h-[416px] grid-cols-[23%_14%_24%_13%_26%] items-center gap-0">
                <div>
                  <div className="surface-card overflow-hidden rounded-[14px]">
                    <div className="flex items-center justify-between border-b border-border-hairline bg-surface-inset/80 px-3.5 py-2.5">
                      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-text-secondary">
                        <Globe className="h-3.5 w-3.5 shrink-0 text-text-muted" strokeWidth={1.5} aria-hidden="true" />
                        <span>Pengunjung</span>
                      </span>
                      <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-text-muted">
                        BROWSER
                      </span>
                    </div>
                    <div key={activeNode.key} className="panel-tab-enter space-y-1.5 p-4">
                      <p className="truncate font-mono text-[11.5px] font-medium text-text-primary tabular-nums">
                        {activeNode.requestPreview(displayDomain)}
                      </p>
                      <p className="flex items-center gap-1.5 font-mono text-[10.5px] text-text-muted">
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-accent"
                        />
                        <span className="truncate">{activeNode.requestAction}</span>
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-center px-1.5">
                  <span className="rounded-[4px] bg-[#F4F6F5] px-2 py-0.5 font-mono text-[11px] font-medium text-brand-accent dark:bg-[#111514]">
                    HTTPS
                  </span>
                </div>

                <div>
                  <div className="landing-focal-card rounded-[16px] p-5">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-border-hairline bg-surface-inset">
                        <HostpanelLogo showWordmark={false} iconClassName="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[15px] font-semibold text-text-primary">
                          HostPanel
                        </p>
                        <p className="truncate font-mono text-[12px] text-text-secondary">
                          {displayDomain}
                        </p>
                      </div>
                    </div>
                    <p
                      key={activeNode.key}
                      className="panel-tab-enter mt-4 truncate font-mono text-[11px] text-brand-accent"
                    >
                      {activeNode.hubRoute}
                    </p>
                  </div>
                </div>

                <div className="relative h-full">
                  {SERVICE_NODES.map((node, idx) => {
                    const isActive = node.key === activeService;
                    const topPos = idx === 0 ? "top-[31%]" : idx === 1 ? "top-1/2" : "top-[69%]";
                    return (
                      <span
                        key={node.key}
                        className={cn(
                          "absolute left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-[4px] bg-[#F4F6F5] px-2 py-0.5 font-mono text-[11px] transition-[color,opacity] duration-200 ease-[var(--ease-out)] dark:bg-[#111514]",
                          topPos,
                          isActive
                            ? "font-medium text-brand-accent opacity-100"
                            : "text-text-secondary opacity-55",
                        )}
                      >
                        {node.routeLabel}
                      </span>
                    );
                  })}
                </div>

                <div className="grid h-full grid-rows-3 gap-5">
                  {SERVICE_NODES.map((node) => {
                    const Icon = node.icon;
                    const isActive = node.key === activeService;
                    return (
                      <button
                        key={node.key}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => setActiveService(node.key)}
                        onFocus={() => setActiveService(node.key)}
                        onMouseEnter={() => handleHover(node.key)}
                        className={cn(
                          "surface-card flex flex-col justify-center rounded-[14px] px-4 py-3.5 text-left transition-[border-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
                          isActive
                            ? "border-brand-accent/65 shadow-[0_8px_24px_-14px_rgba(29,111,90,0.28)] dark:shadow-[0_10px_28px_-14px_rgba(116,227,190,0.22)]"
                            : "[@media(hover:hover)]:hover:-translate-y-0.5 [@media(hover:hover)]:hover:border-border-strong",
                        )}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-text-primary">
                            <Icon
                              className={cn(
                                "h-3.5 w-3.5 shrink-0 transition-colors duration-150",
                                isActive ? "text-brand-accent" : "text-text-secondary",
                              )}
                              strokeWidth={1.5}
                              aria-hidden="true"
                            />
                            <span>{node.title}</span>
                          </span>
                          <span
                            className={cn(
                              "inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px]",
                              isActive ? "font-medium text-brand-accent" : "text-text-muted",
                            )}
                          >
                            {isActive ? (
                              <span
                                aria-hidden="true"
                                className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-accent"
                              />
                            ) : null}
                            <span>{node.statusLabel}</span>
                          </span>
                        </div>
                        <p className="mt-1.5 truncate text-[12px] text-text-muted">
                          {node.subtitle}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="space-y-3 md:hidden">
              <div className="surface-card overflow-hidden rounded-[14px]">
                <div className="flex items-center justify-between border-b border-border-hairline bg-surface-inset/80 px-3.5 py-2">
                  <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-text-secondary">
                    <Globe className="h-3.5 w-3.5 shrink-0 text-text-muted" strokeWidth={1.5} aria-hidden="true" />
                    <span>Pengunjung</span>
                  </span>
                  <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-text-muted">
                    BROWSER
                  </span>
                </div>
                <div key={activeNode.key} className="panel-tab-enter space-y-1 p-3.5">
                  <p className="truncate font-mono text-[11.5px] font-medium text-text-primary tabular-nums">
                    {activeNode.requestPreview(displayDomain)}
                  </p>
                  <p className="flex items-center gap-1.5 font-mono text-[10.5px] text-text-muted">
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-accent"
                    />
                    <span className="truncate">{activeNode.requestAction}</span>
                  </p>
                </div>
              </div>

              <div className="flex flex-col items-center gap-1 py-1">
                <span className="font-mono text-[11px] font-medium text-brand-accent">
                  HTTPS
                </span>
                <ArrowDown className="h-3.5 w-3.5 text-brand-accent" strokeWidth={1.5} aria-hidden="true" />
              </div>

              <div className="landing-focal-card rounded-[16px] p-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-border-hairline bg-surface-inset">
                    <HostpanelLogo showWordmark={false} iconClassName="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold text-text-primary">HostPanel</p>
                    <p className="truncate font-mono text-[11.5px] text-text-secondary">
                      {displayDomain}
                    </p>
                  </div>
                </div>
                <p
                  key={activeNode.key}
                  className="panel-tab-enter mt-3 truncate font-mono text-[11px] text-brand-accent"
                >
                  {activeNode.hubRoute}
                </p>
              </div>

              <div className="ml-4 space-y-3 border-l border-border-strong pl-4 pt-1">
                {SERVICE_NODES.map((node) => {
                  const Icon = node.icon;
                  const isActive = node.key === activeService;
                  return (
                    <button
                      key={node.key}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setActiveService(node.key)}
                      className={cn(
                        "surface-card block w-full rounded-[14px] p-3.5 text-left transition-[border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
                        isActive && "border-brand-accent/65",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-text-primary">
                          <Icon
                            className={cn(
                              "h-3.5 w-3.5 shrink-0",
                              isActive ? "text-brand-accent" : "text-text-secondary",
                            )}
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                          <span>{node.title}</span>
                        </span>
                        <span
                          className={cn(
                            "inline-flex shrink-0 items-center gap-1.5 font-mono text-[11px]",
                            isActive ? "font-medium text-brand-accent" : "text-text-muted",
                          )}
                        >
                          {isActive ? (
                            <span
                              aria-hidden="true"
                              className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-accent"
                            />
                          ) : null}
                          <span>{node.statusLabel}</span>
                        </span>
                      </div>
                      <p className="mt-1 text-[11.5px] text-text-muted">
                        {node.routeLabel} · {node.subtitle}
                      </p>
                      {isActive ? (
                        <p className="panel-tab-enter mt-2 border-t border-border-hairline pt-2 font-mono text-[11px] text-brand-accent">
                          {node.mobileFlow}
                        </p>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-hairline bg-surface/80 px-6 py-4 sm:px-10 lg:px-12">
            <p className="inline-flex items-center gap-2 font-mono text-[12px] text-text-secondary">
              <ShieldCheck
                className="h-4 w-4 shrink-0 text-brand-accent"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span>Isolasi lingkungan per akun</span>
            </p>
            <p className="font-mono text-[12px] text-text-muted">
              HTTPS otomatis · Pantau log error dari panel
            </p>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
