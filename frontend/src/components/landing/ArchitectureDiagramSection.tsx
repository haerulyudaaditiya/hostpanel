import { Box, HardDrive, Lock, ShieldCheck, type LucideIcon } from "lucide-react";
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

  return (
    <section
      id="arsitektur"
      className="mx-auto w-full max-w-[1280px] scroll-mt-24 border-x border-b border-border-hairline"
    >
      <div className="border-b border-border-hairline bg-canvas p-6 sm:p-10 lg:p-12">
        <Reveal className="max-w-2xl">
          <h2 className="text-3xl font-semibold leading-[1.06] tracking-[-0.03em] [text-wrap:balance] sm:text-4xl">
            <span className="text-text-primary">Setiap akun berjalan</span>{" "}
            <span className="text-text-muted">di ruang terisolasi.</span>
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-text-secondary [text-wrap:pretty]">
            Pilih setiap tahap untuk melihat bagaimana lalu lintas pengunjung diverifikasi dan
            dipisahkan hingga ke ruang penyimpanan dan backup.
          </p>
        </Reveal>
      </div>

      <div className="grid grid-cols-1 gap-px bg-border-hairline sm:grid-cols-2 lg:grid-cols-4">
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
              className={cn(
                "relative flex min-h-[164px] flex-col justify-between bg-surface p-6 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset cursor-pointer",
                isSelected
                  ? "bg-surface-inset/80"
                  : "[@media(hover:hover)]:hover:bg-surface-hover/50",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "absolute inset-x-0 top-0 h-[2px] transition-colors duration-150",
                  isInPath ? "bg-brand-accent" : "bg-transparent",
                )}
              />

              <div className="flex w-full items-center justify-between gap-2">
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

              <div className="mt-5">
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

      <m.div
        key={selectedStage.key}
        initial={reduceMotion ? false : { opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduceMotion ? { duration: 0 } : { duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        className="grid grid-cols-1 gap-6 border-t border-border-hairline bg-surface-inset p-6 sm:p-10 lg:grid-cols-12 lg:items-start lg:p-12"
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

        <dl className="divide-y divide-border-hairline border border-border-hairline bg-surface lg:col-span-5">
          {selectedStage.guarantees.map((item) => (
            <div
              key={item.label}
              className="flex flex-col gap-0.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            >
              <dt className="text-xs font-medium text-text-muted">{item.label}</dt>
              <dd className="text-[12.5px] font-medium text-text-primary sm:text-right">
                {item.value}
              </dd>
            </div>
          ))}
        </dl>
      </m.div>
    </section>
  );
}
