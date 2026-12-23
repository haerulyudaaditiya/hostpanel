import {
  ArrowDown,
  Database,
  FolderOpen,
  Globe,
  Lock,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useState } from "react";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { Reveal } from "@/components/landing/Reveal";
import { cn } from "@/lib/utils";

type NodeKey = "visitor" | "gateway" | "website" | "database" | "files";
type ServiceKey = "website" | "database" | "files";

interface ArchNodeInfo {
  key: NodeKey;
  title: string;
  roleLabel: string;
  description: string;
  routeSummary: string;
  icon: LucideIcon;
}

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
    subtitle: "Proses aplikasi terpisah per akun",
    routeLabel: "web",
    statusLabel: "Aktif",
    mobileFlow: "Pengunjung -> HTTPS -> HostPanel -> Layanan Website",
    requestPreview: (domain) => `https://tokobatik.${domain}`,
    requestAction: "GET / · HTTPS terenkripsi",
    hubRoute: "Rute · HTTPS -> Web",
    icon: Globe,
    pathD: "M 610 208 C 675 208, 675 62, 740 62",
  },
  {
    key: "database",
    title: "Ruang Database",
    subtitle: "Hak akses terbatas per database",
    routeLabel: "data",
    statusLabel: "Terisolasi",
    mobileFlow: "Pengunjung -> HTTPS -> HostPanel -> Ruang Database",
    requestPreview: () => "127.0.0.1:3306 · tokobatik_db",
    requestAction: "Koneksi lokal · Akses privat",
    hubRoute: "Rute · Panel -> Data",
    icon: Database,
    pathD: "M 610 208 L 740 208",
  },
  {
    key: "files",
    title: "Penyimpanan File",
    subtitle: "Direktori terpisah antar pengguna",
    routeLabel: "file",
    statusLabel: "Terpisah",
    mobileFlow: "Pengunjung -> HTTPS -> HostPanel -> Penyimpanan File",
    requestPreview: () => "/tokobatik/public_html",
    requestAction: "Direktori terkunci per akun",
    hubRoute: "Rute · Akses -> File",
    icon: FolderOpen,
    pathD: "M 610 208 C 675 208, 675 354, 740 354",
  },
];

const NODE_INFO: Record<NodeKey, ArchNodeInfo> = {
  visitor: {
    key: "visitor",
    title: "Pengunjung",
    roleLabel: "Terenkripsi",
    description:
      "Seluruh lalu lintas pengunjung dienkripsi sebelum mencapai origin sehingga port server tidak pernah terbuka langsung.",
    routeSummary: "Pengunjung -> HTTPS -> HostPanel",
    icon: Lock,
  },
  gateway: {
    key: "gateway",
    title: "HostPanel Gateway",
    roleLabel: "Kontrol Akses",
    description:
      "Memverifikasi sesi, kepemilikan akun, dan aturan keamanan sebelum meneruskan permintaan ke ruang pengguna.",
    routeSummary: "HostPanel -> Validasi Sesi -> Ruang Akun",
    icon: ShieldCheck,
  },
  website: {
    key: "website",
    title: "Layanan Website",
    roleLabel: "Terisolasi",
    description:
      "Permintaan domain diproses terpisah per akun sehingga gangguan pada satu situs tidak memengaruhi akun lain.",
    routeSummary: "Pengunjung -> HTTPS -> Web Terisolasi",
    icon: Globe,
  },
  database: {
    key: "database",
    title: "Ruang Database",
    roleLabel: "Terisolasi",
    description:
      "Setiap database hanya dapat diakses menggunakan kredensial khusus miliknya dan tertutup dari jaringan publik.",
    routeSummary: "Aplikasi -> Koneksi Lokal -> Data Privat",
    icon: Database,
  },
  files: {
    key: "files",
    title: "Penyimpanan File",
    roleLabel: "Terpisah",
    description:
      "Operasi file dikunci pada direktori pemilik akun untuk mencegah pembacaan lintas folder maupun jalur tidak sah.",
    routeSummary: "Akses Terotorisasi -> Direktori Akun",
    icon: FolderOpen,
  },
};

interface ArchitectureDiagramSectionProps {
  baseDomain: string;
}

export function ArchitectureDiagramSection({ baseDomain }: ArchitectureDiagramSectionProps) {
  const displayDomain = !baseDomain || baseDomain === "example.my.id" ? "hostp.my.id" : baseDomain;
  const [selectedNodeKey, setSelectedNodeKey] = useState<NodeKey>("website");
  const reduceMotion = useReducedMotion();

  const activeServiceKey: ServiceKey | null =
    selectedNodeKey === "website" || selectedNodeKey === "database" || selectedNodeKey === "files"
      ? selectedNodeKey
      : null;

  const activePreviewService =
    SERVICE_NODES.find((node) => node.key === (activeServiceKey ?? "website")) ?? SERVICE_NODES[0];
  const selectedInfo = NODE_INFO[selectedNodeKey];
  const SelectedIcon = selectedInfo.icon;

  function isLaneHighlighted(key: ServiceKey): boolean {
    if (selectedNodeKey === "visitor" || selectedNodeKey === "gateway") {
      return true;
    }
    return key === selectedNodeKey;
  }

  function handleHover(key: NodeKey) {
    if (typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches) {
      setSelectedNodeKey(key);
    }
  }

  return (
    <section id="arsitektur" className="scroll-mt-24 border-t border-border-hairline">
      <div className="mx-auto w-full max-w-[1380px] px-5 py-20 sm:px-8 lg:px-10 lg:py-28">
        <Reveal className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-semibold leading-[1.08] tracking-[-0.03em] [text-wrap:balance] sm:text-4xl lg:text-[2.75rem]">
            <span className="text-text-primary">Setiap akun berjalan</span>{" "}
            <span className="text-text-muted">di ruang terisolasi.</span>
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-[15px] leading-relaxed text-text-secondary [text-wrap:pretty] sm:text-base">
            Permintaan pengunjung melewati lapisan enkripsi sebelum diarahkan ke layanan web, data,
            dan penyimpanan yang dipisahkan antar pengguna.
          </p>
        </Reveal>

        <Reveal
          delay={0.08}
          className="mt-12 overflow-hidden rounded-xl border border-border-hairline bg-surface-inset/60"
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
                  const isActive = isLaneHighlighted(node.key);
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
                  <button
                    type="button"
                    aria-pressed={selectedNodeKey === "visitor"}
                    onClick={() => setSelectedNodeKey("visitor")}
                    onFocus={() => setSelectedNodeKey("visitor")}
                    onMouseEnter={() => handleHover("visitor")}
                    className={cn(
                      "surface-card w-full overflow-hidden rounded-lg text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
                      selectedNodeKey === "visitor"
                        ? "border-brand-accent bg-surface"
                        : "[@media(hover:hover)]:hover:border-border-strong",
                    )}
                  >
                    <div className="flex items-center justify-between border-b border-border-hairline bg-surface-inset/80 px-3.5 py-2.5">
                      <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-text-secondary">
                        <Globe
                          className="h-3.5 w-3.5 shrink-0 text-text-muted"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        <span>Pengunjung</span>
                      </span>
                      <span className="font-mono text-[11px] text-text-muted">HTTPS</span>
                    </div>
                    <div key={activePreviewService.key} className="panel-tab-enter space-y-1.5 p-4">
                      <p className="truncate font-mono text-[11.5px] font-medium text-text-primary tabular-nums">
                        {activePreviewService.requestPreview(displayDomain)}
                      </p>
                      <p className="inline-flex items-center gap-1.5 font-mono text-[11px] text-text-muted">
                        <Lock className="h-3 w-3 shrink-0 text-brand-accent" strokeWidth={1.5} aria-hidden="true" />
                        <span className="truncate">{activePreviewService.requestAction}</span>
                      </p>
                    </div>
                  </button>
                </div>

                <div className="flex items-center justify-center px-1.5">
                  <span className="rounded-sm border border-border-hairline bg-canvas px-2 py-0.5 font-mono text-[11px] font-medium text-brand-accent">
                    HTTPS
                  </span>
                </div>

                <div>
                  <button
                    type="button"
                    aria-pressed={selectedNodeKey === "gateway"}
                    onClick={() => setSelectedNodeKey("gateway")}
                    onFocus={() => setSelectedNodeKey("gateway")}
                    onMouseEnter={() => handleHover("gateway")}
                    className={cn(
                      "landing-focal-card w-full rounded-lg p-5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
                      selectedNodeKey === "gateway"
                        ? "border-brand-accent"
                        : "[@media(hover:hover)]:hover:border-brand-accent/60",
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-border-hairline bg-surface-inset">
                        <HostpanelLogo showWordmark={false} iconClassName="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[15px] font-semibold text-text-primary">HostPanel</p>
                        <p className="truncate font-mono text-[12px] text-text-secondary">
                          {displayDomain}
                        </p>
                      </div>
                    </div>
                    <p
                      key={activePreviewService.key}
                      className="panel-tab-enter mt-4 truncate font-mono text-[11px] font-medium text-brand-accent"
                    >
                      {activePreviewService.hubRoute}
                    </p>
                  </button>
                </div>

                <div className="relative h-full">
                  {SERVICE_NODES.map((node, idx) => {
                    const isActive = isLaneHighlighted(node.key);
                    const topPos = idx === 0 ? "top-[31%]" : idx === 1 ? "top-1/2" : "top-[69%]";
                    return (
                      <span
                        key={node.key}
                        className={cn(
                          "absolute left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-sm border border-border-hairline bg-canvas px-2 py-0.5 font-mono text-[11px] transition-[color,opacity] duration-200 ease-[var(--ease-out)]",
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
                    const isActive = isLaneHighlighted(node.key);
                    return (
                      <button
                        key={node.key}
                        type="button"
                        aria-pressed={selectedNodeKey === node.key}
                        onClick={() => setSelectedNodeKey(node.key)}
                        onFocus={() => setSelectedNodeKey(node.key)}
                        onMouseEnter={() => handleHover(node.key)}
                        className={cn(
                          "surface-card flex flex-col justify-center rounded-lg px-4 py-3.5 text-left transition-[border-color,background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
                          selectedNodeKey === node.key
                            ? "border-brand-accent bg-surface"
                            : isActive
                              ? "border-border-strong bg-surface"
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
                              "shrink-0 font-mono text-[11px]",
                              isActive ? "font-medium text-status-active" : "text-text-muted",
                            )}
                          >
                            {node.statusLabel}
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
              <button
                type="button"
                aria-pressed={selectedNodeKey === "visitor"}
                onClick={() => setSelectedNodeKey("visitor")}
                className={cn(
                  "surface-card w-full overflow-hidden rounded-lg text-left transition-colors",
                  selectedNodeKey === "visitor" && "border-brand-accent",
                )}
              >
                <div className="flex items-center justify-between border-b border-border-hairline bg-surface-inset/80 px-3.5 py-2">
                  <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-text-secondary">
                    <Globe
                      className="h-3.5 w-3.5 shrink-0 text-text-muted"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                    <span>Pengunjung</span>
                  </span>
                  <span className="font-mono text-[11px] text-text-muted">HTTPS</span>
                </div>
                <div key={activePreviewService.key} className="panel-tab-enter space-y-1 p-3.5">
                  <p className="truncate font-mono text-[11.5px] font-medium text-text-primary tabular-nums">
                    {activePreviewService.requestPreview(displayDomain)}
                  </p>
                  <p className="inline-flex items-center gap-1.5 font-mono text-[11px] text-text-muted">
                    <Lock className="h-3 w-3 shrink-0 text-brand-accent" strokeWidth={1.5} aria-hidden="true" />
                    <span className="truncate">{activePreviewService.requestAction}</span>
                  </p>
                </div>
              </button>

              <div className="flex flex-col items-center gap-1 py-1">
                <span className="font-mono text-[11px] font-medium text-brand-accent">HTTPS</span>
                <ArrowDown
                  className="h-3.5 w-3.5 text-brand-accent"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </div>

              <button
                type="button"
                aria-pressed={selectedNodeKey === "gateway"}
                onClick={() => setSelectedNodeKey("gateway")}
                className={cn(
                  "landing-focal-card w-full rounded-lg p-4 text-left transition-colors",
                  selectedNodeKey === "gateway" && "border-brand-accent",
                )}
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border-hairline bg-surface-inset">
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
                  key={activePreviewService.key}
                  className="panel-tab-enter mt-3 truncate font-mono text-[11px] font-medium text-brand-accent"
                >
                  {activePreviewService.hubRoute}
                </p>
              </button>

              <div className="ml-4 space-y-3 border-l border-border-strong pl-4 pt-1">
                {SERVICE_NODES.map((node) => {
                  const Icon = node.icon;
                  const isActive = isLaneHighlighted(node.key);
                  return (
                    <button
                      key={node.key}
                      type="button"
                      aria-pressed={selectedNodeKey === node.key}
                      onClick={() => setSelectedNodeKey(node.key)}
                      className={cn(
                        "surface-card block w-full rounded-lg p-3.5 text-left transition-[border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
                        isActive && "border-brand-accent",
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
                            "shrink-0 font-mono text-[11px]",
                            isActive ? "font-medium text-status-active" : "text-text-muted",
                          )}
                        >
                          {node.statusLabel}
                        </span>
                      </div>
                      <p className="mt-1 text-[11.5px] text-text-muted">
                        {node.routeLabel} · {node.subtitle}
                      </p>
                      {isActive && selectedNodeKey === node.key ? (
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

          <m.div
            key={selectedInfo.key}
            initial={reduceMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="flex flex-col justify-between gap-3 border-t border-border-hairline bg-surface/90 px-6 py-4 sm:px-10 lg:flex-row lg:items-center lg:px-12"
          >
            <div className="min-w-0 space-y-1">
              <p className="inline-flex flex-wrap items-center gap-2 text-[13.5px] font-medium text-text-primary">
                <SelectedIcon
                  className="h-4 w-4 shrink-0 text-brand-accent"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span>{selectedInfo.title}</span>
                <span className="text-text-muted" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-[11.5px] font-medium text-status-active">
                  {selectedInfo.roleLabel}
                </span>
              </p>
              <p className="max-w-2xl text-[13px] leading-relaxed text-text-secondary">
                {selectedInfo.description}
              </p>
            </div>
            <p className="shrink-0 font-mono text-[11.5px] text-text-muted">
              {selectedInfo.routeSummary}
            </p>
          </m.div>
        </Reveal>
      </div>
    </section>
  );
}
