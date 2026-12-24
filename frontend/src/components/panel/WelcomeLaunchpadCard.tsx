import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button, buttonVariants } from "@/components/ui/button";
import type { PanelDomain } from "@/lib/api";
import { cn } from "@/lib/utils";

const LAUNCHPAD_DITHER_MASK =
  "linear-gradient(to left, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0.12) 48%, transparent 82%)";

interface WelcomeLaunchpadCardProps {
  userId: number;
  domains: PanelDomain[];
  diskUsedBytes: number;
  databasesCount: number;
}

function readDismissed(storageKey: string): boolean {
  try {
    return window.localStorage.getItem(storageKey) === "1";
  } catch {
    return false;
  }
}

export function WelcomeLaunchpadCard({
  userId,
  domains,
  diskUsedBytes,
  databasesCount,
}: WelcomeLaunchpadCardProps) {
  const storageKey = `hp_launchpad_dismissed_${userId}`;
  const [dismissed, setDismissed] = useState<boolean>(() => readDismissed(storageKey));

  useEffect(() => {
    setDismissed(readDismissed(storageKey));
  }, [storageKey]);

  const step1Done = domains.length > 0;
  const step2Done = domains.length > 0 && diskUsedBytes > 51200;
  const step3Done = databasesCount > 0;
  const step4Done =
    domains.length > 0 &&
    diskUsedBytes > 51200 &&
    domains.some((d) => d.has_index && !d.maintenance_mode);

  const coreCompletedCount = [step1Done, step2Done, step3Done].filter(Boolean).length;
  const totalCompletedCount = [step1Done, step2Done, step3Done, step4Done].filter(Boolean).length;

  if (dismissed || (domains.length > 0 && coreCompletedCount >= 3)) {
    return null;
  }

  const firstDomain = domains[0] ?? null;

  function handleDismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(storageKey, "1");
    } catch {
      // Ignore storage quota or privacy-mode failures.
    }
  }

  return (
    <section aria-label="Panduan Mulai Cepat" className="surface-card overflow-hidden rounded-lg">
      <div className="relative overflow-hidden border-b border-border-hairline px-5 py-4">
        <img
          src="/assets/hero-overview-light.webp"
          alt=""
          aria-hidden="true"
          decoding="sync"
          className="pointer-events-none select-none absolute inset-0 h-full w-full object-cover object-right dark:hidden"
          style={{ maskImage: LAUNCHPAD_DITHER_MASK, WebkitMaskImage: LAUNCHPAD_DITHER_MASK }}
        />
        <img
          src="/assets/hero-overview-dark.webp"
          alt=""
          aria-hidden="true"
          decoding="sync"
          className="pointer-events-none select-none absolute inset-0 hidden h-full w-full object-cover object-right dark:block"
          style={{ maskImage: LAUNCHPAD_DITHER_MASK, WebkitMaskImage: LAUNCHPAD_DITHER_MASK }}
        />
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[15.5px] font-semibold tracking-[-0.015em] text-text-primary">
              Panduan Mulai Cepat
            </h3>
            <p className="mt-0.5 text-xs text-text-secondary tabular-nums">
              {totalCompletedCount} dari 4 langkah selesai
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleDismiss}
            className="h-11 text-text-secondary sm:h-8"
          >
            Sembunyikan panduan
          </Button>
        </div>
      </div>

      <ol className="divide-y divide-border-hairline">
        <li className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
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
                Siapkan alamat situs dan folder public_html untuk aplikasi Anda.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pl-9 sm:shrink-0 sm:pl-0">
            <Link
              to="/panel/domains?create=1"
              className={cn(
                buttonVariants({ variant: step1Done ? "secondary" : "primary", size: "sm" }),
                "h-11 sm:h-8",
              )}
            >
              Buat Subdomain
            </Link>
          </div>
        </li>

        <li className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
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
                Deploy dari repositori GitHub atau unggah file langsung lewat File Manager.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pl-9 sm:shrink-0 sm:pl-0">
            <Link
              to={firstDomain ? `/panel/domains/${firstDomain.id}?tab=git` : "/panel/domains"}
              className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-8")}
            >
              Git Deploy
            </Link>
            <Link
              to="/panel/files"
              className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-8")}
            >
              File Manager
            </Link>
          </div>
        </li>

        <li className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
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
                Buat database dan salin format .env untuk koneksi aplikasi PHP.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pl-9 sm:shrink-0 sm:pl-0">
            <Link
              to="/panel/databases?create=1"
              className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-8")}
            >
              Buat Database
            </Link>
          </div>
        </li>

        <li className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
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
                Pastikan situs dapat diakses dan periksa catatan error atau akses.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pl-9 sm:shrink-0 sm:pl-0">
            {firstDomain ? (
              <a
                href={`https://${firstDomain.full_domain}`}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-8")}
              >
                Buka Situs
              </a>
            ) : null}
            <Link
              to="/panel/logs"
              className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "h-11 sm:h-8")}
            >
              Lihat Log
            </Link>
          </div>
        </li>
      </ol>
    </section>
  );
}
