import {
  ArrowDown,
  Box,
  HardDrive,
  Lock,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useState } from "react";
import { Reveal } from "@/components/landing/Reveal";
import { cn } from "@/lib/utils";

type StageKey = "edge" | "control" | "container" | "storage";

interface ArchStage {
  key: StageKey;
  index: number;
  code: string;
  title: string;
  subtitle: string;
  statusLabel: string;
  description: string;
  routeSummary: (domain: string) => string;
  guarantees: readonly [{ label: string; value: string }, { label: string; value: string }];
  icon: LucideIcon;
}

const ARCH_STAGES: readonly ArchStage[] = [
  {
    key: "edge",
    index: 0,
    code: "01",
    title: "Cloudflare Edge HTTPS",
    subtitle: "Enkripsi tepi & proteksi akses",
    statusLabel: "Terenkripsi",
    description:
      "Seluruh permintaan pengunjung dienkripsi terlebih dahulu di jaringan tepi sebelum diteruskan lewat jalur privat sehingga port server tidak pernah terbuka langsung ke internet.",
    routeSummary: (domain) => `Pengunjung -> HTTPS -> *.${domain}`,
    guarantees: [
      { label: "Sertifikat", value: "HTTPS otomatis pada setiap subdomain" },
      { label: "Origin", value: "Tersembunyi dari pemindaian port publik" },
    ],
    icon: Lock,
  },
  {
    key: "control",
    index: 1,
    code: "02",
    title: "HostPanel Control Plane",
    subtitle: "Verifikasi sesi & hak akses",
    statusLabel: "Terverifikasi",
    description:
      "Setiap aksi pada panel diperiksa kepemilikan akun, status aktif, dan aturan keamanan sebelum dijalankan. Tidak ada akses langsung antar akun maupun dari pengguna tanpa izin.",
    routeSummary: () => "Edge -> Validasi Sesi -> Ruang Akun",
    guarantees: [
      { label: "Otorisasi", value: "Pemeriksaan kepemilikan di setiap permintaan" },
      { label: "Audit", value: "Riwayat aktivitas akun tercatat rapi" },
    ],
    icon: ShieldCheck,
  },
  {
    key: "container",
    index: 2,
    code: "03",
    title: "Kontainer LXD Terisolasi",
    subtitle: "Ruang eksekusi terpisah",
    statusLabel: "Terisolasi",
    description:
      "Layanan web, runtime aplikasi, dan akses file berjalan di dalam kontainer khusus yang terpisah dari sistem panel utama agar gangguan satu komponen tidak merambat ke komponen lain.",
    routeSummary: () => "Control Plane -> Kontainer -> Proses Akun",
    guarantees: [
      { label: "Pemisahan", value: "Layanan web terpisah dari host panel" },
      { label: "Kontrol", value: "Batas kuota disk dan eksekusi per akun" },
    ],
    icon: Box,
  },
  {
    key: "storage",
    index: 3,
    code: "04",
    title: "Storage & Backup Terpisah",
    subtitle: "Data & arsip terkunci per akun",
    statusLabel: "Terpisah",
    description:
      "Direktori file proyek, kredensial database, dan arsip cadangan dipisahkan tegas per pemilik akun sehingga setiap pengguna hanya dapat membaca dan memulihkan datanya sendiri.",
    routeSummary: () => "Kontainer -> Direktori Akun & 3 Slot Backup",
    guarantees: [
      { label: "File & Data", value: "Kredensial database privat per akun" },
      { label: "Pemulihan", value: "Hingga 3 slot backup mandiri siap pulih" },
    ],
    icon: HardDrive,
  },
];

interface ArchitectureDiagramSectionProps {
  baseDomain: string;
}

export function ArchitectureDiagramSection({ baseDomain }: ArchitectureDiagramSectionProps) {
  const displayDomain = !baseDomain || baseDomain === "example.my.id" ? "hostp.my.id" : baseDomain;
  const [selectedKey, setSelectedKey] = useState<StageKey>("edge");
  const reduceMotion = useReducedMotion();

  const selectedStage =
    ARCH_STAGES.find((stage) => stage.key === selectedKey) ?? ARCH_STAGES[0];
  const SelectedIcon = selectedStage.icon;

  function handleHover(key: StageKey) {
    if (typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches) {
      setSelectedKey(key);
    }
  }

  return (
    <section id="arsitektur" className="scroll-mt-24 border-t border-border-hairline">
      <div className="mx-auto w-full max-w-[1380px] px-5 py-20 sm:px-8 lg:px-10 lg:py-28">
        <Reveal className="max-w-2xl">
          <h2 className="text-3xl font-semibold leading-[1.06] tracking-[-0.03em] [text-wrap:balance] sm:text-4xl lg:text-[2.75rem]">
            <span className="text-text-primary">Setiap akun berjalan</span>{" "}
            <span className="text-text-muted">di ruang terisolasi.</span>
          </h2>
          <p className="mt-4 text-[15px] leading-relaxed text-text-secondary [text-wrap:pretty] sm:text-base">
            Pilih setiap tahap untuk melihat bagaimana lalu lintas pengunjung diverifikasi dan
            dipisahkan hingga ke ruang penyimpanan dan backup.
          </p>
        </Reveal>

        <Reveal
          delay={0.08}
          className="mt-12 overflow-hidden rounded-xl border border-border-hairline bg-surface-inset/60"
        >
          <div className="p-5 sm:p-8 lg:p-10">
            <div className="relative hidden lg:block">
              <svg
                viewBox="0 0 1000 120"
                preserveAspectRatio="none"
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-1/2 h-24 w-full -translate-y-1/2"
              >
                {[0, 1, 2].map((segIdx) => {
                  const x1 = segIdx === 0 ? 180 : segIdx === 1 ? 430 : 680;
                  const x2 = x1 + 110;
                  const active = selectedStage.index > segIdx;
                  return (
                    <g key={segIdx}>
                      <line
                        x1={x1}
                        y1={60}
                        x2={x2}
                        y2={60}
                        stroke={active ? "var(--brand-accent)" : "var(--border-strong)"}
                        strokeOpacity={active ? 0.45 : 0.8}
                        strokeWidth={1.5}
                        vectorEffect="non-scaling-stroke"
                      />
                      {active ? (
                        <line
                          x1={x1}
                          y1={60}
                          x2={x2}
                          y2={60}
                          stroke="var(--brand-accent)"
                          strokeWidth={1.75}
                          vectorEffect="non-scaling-stroke"
                          className="arch-flow-line"
                        />
                      ) : null}
                    </g>
                  );
                })}
              </svg>

              <div className="relative z-10 grid grid-cols-4 gap-5">
                {ARCH_STAGES.map((stage) => {
                  const Icon = stage.icon;
                  const isSelected = stage.key === selectedKey;
                  const isInPath = stage.index <= selectedStage.index;
                  return (
                    <button
                      key={stage.key}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setSelectedKey(stage.key)}
                      onFocus={() => setSelectedKey(stage.key)}
                      onMouseEnter={() => handleHover(stage.key)}
                      className={cn(
                        "surface-card flex min-h-[168px] flex-col justify-between rounded-lg p-5 text-left transition-[border-color,background-color,transform] duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
                        isSelected
                          ? "border-brand-accent bg-surface shadow-[0_12px_32px_-20px_rgba(16,26,23,0.2)] dark:shadow-none"
                          : isInPath
                            ? "border-brand-accent/45 bg-surface"
                            : "[@media(hover:hover)]:hover:-translate-y-0.5 [@media(hover:hover)]:hover:border-border-strong",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            "font-mono text-xs font-medium tabular-nums",
                            isInPath ? "text-brand-accent" : "text-text-muted",
                          )}
                        >
                          {stage.code}
                        </span>
                        <span
                          className={cn(
                            "text-xs font-medium",
                            isInPath ? "text-status-active" : "text-text-muted",
                          )}
                        >
                          {stage.statusLabel}
                        </span>
                      </div>

                      <div className="mt-4">
                        <Icon
                          className={cn(
                            "h-4 w-4 transition-colors duration-150",
                            isInPath ? "text-brand-accent" : "text-text-muted",
                          )}
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        <h3 className="mt-2.5 text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
                          {stage.title}
                        </h3>
                        <p className="mt-1 text-[12.5px] leading-relaxed text-text-secondary">
                          {stage.subtitle}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3 lg:hidden">
              {ARCH_STAGES.map((stage, idx) => {
                const Icon = stage.icon;
                const isSelected = stage.key === selectedKey;
                const isInPath = stage.index <= selectedStage.index;
                return (
                  <div key={stage.key} className="space-y-2">
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => setSelectedKey(stage.key)}
                      className={cn(
                        "surface-card flex w-full flex-col gap-2 rounded-lg p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                        isSelected
                          ? "border-brand-accent bg-surface"
                          : isInPath
                            ? "border-brand-accent/45 bg-surface"
                            : "",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-text-primary">
                          <Icon
                            className={cn(
                              "h-4 w-4 shrink-0",
                              isInPath ? "text-brand-accent" : "text-text-muted",
                            )}
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                          <span>{stage.title}</span>
                        </span>
                        <span
                          className={cn(
                            "shrink-0 text-xs font-medium",
                            isInPath ? "text-status-active" : "text-text-muted",
                          )}
                        >
                          {stage.statusLabel}
                        </span>
                      </div>
                      <p className="text-[12.5px] text-text-secondary">{stage.subtitle}</p>
                    </button>
                    {idx < ARCH_STAGES.length - 1 ? (
                      <div className="flex justify-center" aria-hidden="true">
                        <ArrowDown
                          className={cn(
                            "h-3.5 w-3.5",
                            selectedStage.index > idx ? "text-brand-accent" : "text-text-muted",
                          )}
                          strokeWidth={1.5}
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          <m.div
            key={selectedStage.key}
            initial={reduceMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={
              reduceMotion ? { duration: 0 } : { duration: 0.18, ease: [0.22, 1, 0.36, 1] }
            }
            className="grid grid-cols-1 gap-6 border-t border-border-hairline bg-surface px-5 py-6 sm:px-8 lg:grid-cols-12 lg:items-start lg:px-10"
          >
            <div className="space-y-2 lg:col-span-7">
              <p className="inline-flex flex-wrap items-center gap-2 text-[15px] font-semibold text-text-primary">
                <SelectedIcon
                  className="h-4 w-4 shrink-0 text-brand-accent"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span>{selectedStage.title}</span>
                <span className="text-text-muted" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs font-medium text-status-active">
                  {selectedStage.statusLabel}
                </span>
              </p>
              <p className="max-w-2xl text-[13.5px] leading-relaxed text-text-secondary">
                {selectedStage.description}
              </p>
              <p className="pt-1 font-mono text-[11.5px] text-text-muted">
                {selectedStage.routeSummary(displayDomain)}
              </p>
            </div>

            <dl className="divide-y divide-border-hairline rounded-md border border-border-hairline bg-surface-inset px-4 lg:col-span-5">
              {selectedStage.guarantees.map((item) => (
                <div
                  key={item.label}
                  className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <dt className="text-xs font-medium text-text-muted">{item.label}</dt>
                  <dd className="text-[12.5px] font-medium text-text-primary sm:text-right">
                    {item.value}
                  </dd>
                </div>
              ))}
            </dl>
          </m.div>
        </Reveal>
      </div>
    </section>
  );
}
