import { Check } from "lucide-react";
import { Link } from "react-router-dom";
import { Modal } from "@/components/shared/modal";
import { Button, buttonVariants } from "@/components/ui/button";
import type { PanelDomain } from "@/lib/api";
import { cn } from "@/lib/utils";

const WELCOME_DITHER_MASK =
  "linear-gradient(to left, rgba(0,0,0,0.48) 0%, rgba(0,0,0,0.14) 50%, transparent 85%)";

export function countLaunchpadCompletedSteps(
  domains: PanelDomain[],
  diskUsedBytes: number,
  databasesCount: number,
): number {
  const step1Done = domains.length > 0;
  const step2Done = domains.length > 0 && diskUsedBytes > 51200;
  const step3Done = databasesCount > 0;
  const step4Done =
    domains.length > 0 &&
    diskUsedBytes > 51200 &&
    domains.some((d) => d.has_index && !d.maintenance_mode);
  return [step1Done, step2Done, step3Done, step4Done].filter(Boolean).length;
}

interface WelcomeLaunchpadModalProps {
  open: boolean;
  onClose: () => void;
  userName?: string;
  domains: PanelDomain[];
  diskUsedBytes: number;
  databasesCount: number;
}

export function WelcomeLaunchpadModal({
  open,
  onClose,
  userName,
  domains,
  diskUsedBytes,
  databasesCount,
}: WelcomeLaunchpadModalProps) {
  const step1Done = domains.length > 0;
  const step2Done = domains.length > 0 && diskUsedBytes > 51200;
  const step3Done = databasesCount > 0;
  const step4Done =
    domains.length > 0 &&
    diskUsedBytes > 51200 &&
    domains.some((d) => d.has_index && !d.maintenance_mode);
  const completedCount = [step1Done, step2Done, step3Done, step4Done].filter(Boolean).length;
  const firstDomain = domains[0] ?? null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Panduan Mulai Cepat"
      description="Langkah singkat untuk menerbitkan situs pertama Anda."
      maxWidthClass="max-w-lg"
    >
      <div className="min-w-0 space-y-4 overflow-x-hidden">
        <div className="relative overflow-hidden rounded-md border border-border-hairline bg-surface-inset px-4 py-3.5">
          <img
            src="/assets/hero-overview-light.webp"
            alt=""
            aria-hidden="true"
            decoding="sync"
            className="pointer-events-none select-none absolute inset-0 h-full w-full object-cover object-right dark:hidden"
            style={{ maskImage: WELCOME_DITHER_MASK, WebkitMaskImage: WELCOME_DITHER_MASK }}
          />
          <img
            src="/assets/hero-overview-dark.webp"
            alt=""
            aria-hidden="true"
            decoding="sync"
            className="pointer-events-none select-none absolute inset-0 hidden h-full w-full object-cover object-right dark:block"
            style={{ maskImage: WELCOME_DITHER_MASK, WebkitMaskImage: WELCOME_DITHER_MASK }}
          />
          <div className="relative z-10">
            <p className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
              Selamat datang di HostPanel{userName ? `, ${userName}` : ""}
            </p>
            <p className="mt-0.5 text-xs text-text-secondary tabular-nums">
              {completedCount} dari 4 langkah selesai
            </p>
          </div>
        </div>

        <ol className="divide-y divide-border-hairline rounded-md border border-border-hairline">
          <li className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <span
                className={cn(
                  "mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border font-mono text-xs tabular-nums",
                  step1Done
                    ? "border-status-active/35 bg-status-active/10 text-status-active"
                    : "border-border-hairline bg-surface-inset text-text-secondary",
                )}
                aria-hidden="true"
              >
                {step1Done ? <Check className="h-3.5 w-3.5" strokeWidth={2} /> : "1"}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary">Buat Subdomain Pertama</p>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Siapkan alamat situs dan folder public_html.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-9 sm:shrink-0 sm:pl-0">
              <Link
                to="/panel/domains?create=1"
                onClick={onClose}
                className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-8")}
              >
                Buat Subdomain
              </Link>
            </div>
          </li>

          <li className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <span
                className={cn(
                  "mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border font-mono text-xs tabular-nums",
                  step2Done
                    ? "border-status-active/35 bg-status-active/10 text-status-active"
                    : "border-border-hairline bg-surface-inset text-text-secondary",
                )}
                aria-hidden="true"
              >
                {step2Done ? <Check className="h-3.5 w-3.5" strokeWidth={2} /> : "2"}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary">Terbitkan Kode Aplikasi</p>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Deploy dari GitHub atau unggah lewat File Manager.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-9 sm:shrink-0 sm:pl-0">
              <Link
                to={firstDomain ? `/panel/domains/${firstDomain.id}?tab=git` : "/panel/domains"}
                onClick={onClose}
                className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-8")}
              >
                Git Deploy
              </Link>
              <Link
                to="/panel/files"
                onClick={onClose}
                className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-8")}
              >
                File Manager
              </Link>
            </div>
          </li>

          <li className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <span
                className={cn(
                  "mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border font-mono text-xs tabular-nums",
                  step3Done
                    ? "border-status-active/35 bg-status-active/10 text-status-active"
                    : "border-border-hairline bg-surface-inset text-text-secondary",
                )}
                aria-hidden="true"
              >
                {step3Done ? <Check className="h-3.5 w-3.5" strokeWidth={2} /> : "3"}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary">
                  Siapkan Database MariaDB (Opsional)
                </p>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Buat database dan salin format .env untuk aplikasi.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-9 sm:shrink-0 sm:pl-0">
              <Link
                to="/panel/databases?create=1"
                onClick={onClose}
                className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-8")}
              >
                Buat Database
              </Link>
            </div>
          </li>

          <li className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <span
                className={cn(
                  "mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border font-mono text-xs tabular-nums",
                  step4Done
                    ? "border-status-active/35 bg-status-active/10 text-status-active"
                    : "border-border-hairline bg-surface-inset text-text-secondary",
                )}
                aria-hidden="true"
              >
                {step4Done ? <Check className="h-3.5 w-3.5" strokeWidth={2} /> : "4"}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary">Buka Situs & Pantau Log</p>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Cek situs Anda dan pantau error atau access log.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-9 sm:shrink-0 sm:pl-0">
              {firstDomain ? (
                <a
                  href={`https://${firstDomain.full_domain}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={onClose}
                  className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-8")}
                >
                  Buka Situs
                </a>
              ) : null}
              <Link
                to="/panel/logs"
                onClick={onClose}
                className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-8")}
              >
                Lihat Log
              </Link>
            </div>
          </li>
        </ol>

        <div className="flex flex-col-reverse gap-2 border-t border-border-hairline pt-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            className="h-11 w-full sm:h-9 sm:w-auto"
          >
            Jelajahi Panel Dulu
          </Button>
          <Link
            to={domains.length === 0 ? "/panel/domains?create=1" : "/panel/domains"}
            onClick={onClose}
            className={cn(
              buttonVariants({ variant: "primary" }),
              "h-11 w-full sm:h-9 sm:w-auto",
            )}
          >
            {domains.length === 0 ? "Buat Subdomain Pertama" : "Kelola Domain"}
          </Link>
        </div>
      </div>
    </Modal>
  );
}
