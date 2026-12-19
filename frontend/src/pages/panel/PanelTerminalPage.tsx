import { ExternalLink, Loader2, RefreshCw, Terminal } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CopyButton } from "@/components/shared/copy-button";
import { EmptyState } from "@/components/shared/empty-state";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api, type PanelOverview } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

function resolveWebTerminalUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed === "/terminal" ? "/terminal/" : trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return "";
  } catch {
    return "";
  }
}

export function PanelTerminalPage() {
  const { user } = useAuth();
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sessionKey, setSessionKey] = useState(0);
  const [iframeLoaded, setIframeLoaded] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.panelOverview();
      setOverview(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Gagal memuat konfigurasi Web Terminal.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const webTerminalUrl = resolveWebTerminalUrl(overview?.web_terminal_url ?? "");
  const username = overview?.sftp_username || user?.username || "";

  function handleReloadSession() {
    setIframeLoaded(false);
    setSessionKey((prev) => prev + 1);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[26px] sm:text-[28px] font-semibold leading-tight tracking-[-0.025em] text-text-primary">
            Web Terminal
          </h2>
          <p className="mt-1 text-[14px] text-text-secondary">
            Akses shell Linux terisolasi langsung dari browser menggunakan kredensial SFTP akun
            Anda.
          </p>
        </div>

        {!loading && !error && webTerminalUrl ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" onClick={handleReloadSession}>
              <RefreshCw className="h-4 w-4" strokeWidth={1.5} />
              <span>Muat Ulang Sesi</span>
            </Button>
            <a
              href={webTerminalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "primary" })}
            >
              <span>Buka di Tab Baru</span>
              <ExternalLink className="h-4 w-4" strokeWidth={1.5} />
            </a>
          </div>
        ) : null}
      </div>

      {loading ? (
        <div className="space-y-4" aria-busy="true">
          <Skeleton className="h-[68px] w-full rounded-[14px]" />
          <Skeleton className="h-[65vh] min-h-[460px] w-full rounded-[14px]" />
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-col items-start justify-between gap-3 rounded-[14px] border border-destructive/30 bg-destructive/10 px-4 py-4 text-sm text-text-primary sm:flex-row sm:items-center sm:px-5"
        >
          <span>{error}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadOverview()}>
            Coba lagi
          </Button>
        </div>
      ) : webTerminalUrl ? (
        <>
          <section
            aria-label="Informasi kredensial terminal"
            className="surface-card flex flex-col gap-3 rounded-[14px] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <span className="text-[12.5px] font-medium text-text-muted">Username</span>
              <span className="truncate font-mono text-sm font-medium text-text-primary">
                {username || "-"}
              </span>
              <CopyButton
                value={username}
                disabled={!username}
                variant="ghost"
                size="icon"
                showLabel={false}
                label="Salin username terminal"
                copiedMessage="Username disalin"
                className="h-10 w-10 sm:h-7 sm:w-7"
              />
            </div>

            <p className="text-[13px] text-text-secondary">
              Autentikasi terminal menggunakan Password SFTP/OS akun Anda.{" "}
              <Link
                to="/panel/settings"
                className="rounded-sm font-medium text-brand-accent hover:underline focus:outline-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand-accent"
              >
                Reset Password SFTP
              </Link>
            </p>
          </section>

          <section
            aria-label="Sesi Web Terminal"
            className="surface-card overflow-hidden rounded-[14px] border border-border-hairline"
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-[#121615] px-4 py-2.5 font-mono text-xs text-[#9AA6A1]">
              <div className="flex min-w-0 items-center gap-2">
                <Terminal className="h-3.5 w-3.5 shrink-0 text-[#74E3BE]" strokeWidth={1.5} />
                <span className="truncate">{username || "client"}@hosting-server</span>
              </div>
              <span className="shrink-0 text-[11px] text-[#9AA6A1]">
                {iframeLoaded ? "Sesi siap" : "Menyambungkan..."}
              </span>
            </div>

            <div className="relative h-[65vh] min-h-[460px] w-full rounded-b-[12px] bg-[#0B0E0D]">
              {!iframeLoaded ? (
                <div
                  aria-live="polite"
                  className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-[#0B0E0D] px-4 text-center"
                >
                  <Loader2
                    className="h-5 w-5 animate-spin text-[#74E3BE] motion-reduce:animate-none"
                    strokeWidth={1.5}
                  />
                  <span className="font-mono text-xs text-[#9AA6A1]">
                    Menghubungkan ke sesi Web Terminal...
                  </span>
                </div>
              ) : null}

              <iframe
                key={sessionKey}
                src={webTerminalUrl}
                title="Web Terminal HostPanel"
                className="h-full w-full border-0 bg-[#0B0E0D]"
                allow="clipboard-read; clipboard-write"
                referrerPolicy="no-referrer"
                onLoad={() => setIframeLoaded(true)}
              />
            </div>
          </section>
        </>
      ) : (
        <EmptyState
          icon="logs"
          title="Web Terminal Belum Diaktifkan"
          description="Layanan Web Terminal (ttyd) belum dikonfigurasi oleh administrator server. Anda tetap dapat mengelola file proyek melalui File Manager atau membaca panduan koneksi SFTP."
          className="surface-card rounded-[14px] border-solid border-border-hairline py-14"
          action={
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <Link to="/panel/files" className={cn(buttonVariants({ variant: "primary" }))}>
                Buka File Manager
              </Link>
              <Link to="/docs/sftp-dan-terminal" className={buttonVariants({ variant: "secondary" })}>
                Panduan SFTP & Terminal
              </Link>
            </div>
          }
        />
      )}
    </div>
  );
}
