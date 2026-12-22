import { isRouteErrorResponse, useRouteError } from "react-router-dom";
import { HostpanelLogo } from "@/components/brand/hostpanel-logo";
import { Button } from "@/components/ui/button";

const CHUNK_LOAD_ERROR_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk/i;

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = error.message;
    if (typeof message === "string") {
      return message;
    }
  }
  return "";
}

interface ErrorCopy {
  eyebrow: string;
  title: string;
  description: string;
}

function resolveErrorCopy(error: unknown): ErrorCopy {
  if (isRouteErrorResponse(error) && error.status === 404) {
    return {
      eyebrow: "404",
      title: "Halaman tidak ditemukan",
      description: "Halaman yang Anda tuju tidak tersedia atau tautannya sudah berubah.",
    };
  }

  const message = extractErrorMessage(error);
  if (CHUNK_LOAD_ERROR_RE.test(message)) {
    return {
      eyebrow: "Pembaruan Halaman",
      title: "Halaman perlu dimuat ulang",
      description:
        "Koneksi sempat terputus atau aplikasi baru saja diperbarui. Muat ulang halaman untuk mengambil versi terbaru.",
    };
  }

  return {
    eyebrow: "Gangguan Sementara",
    title: "Terjadi kendala saat membuka halaman",
    description:
      "Sistem mengalami gangguan sementara. Silakan muat ulang halaman atau kembali ke beranda.",
  };
}

export function RouteErrorBoundary() {
  const error = useRouteError();
  const copy = resolveErrorCopy(error);

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-5 py-12 text-text-primary">
      <section
        role="alert"
        aria-labelledby="route-error-title"
        className="surface-card w-full max-w-md rounded-xl p-6 sm:p-8"
      >
        <HostpanelLogo size="sm" />
        <p className="mt-6 font-mono text-xs uppercase tracking-[0.06em] text-text-muted">
          {copy.eyebrow}
        </p>
        <h1
          id="route-error-title"
          className="mt-2 text-2xl font-semibold tracking-[-0.02em] text-text-primary"
        >
          {copy.title}
        </h1>
        <p className="mt-2.5 text-sm leading-relaxed text-text-secondary">
          {copy.description}
        </p>
        <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
          <Button variant="primary" onClick={() => window.location.reload()}>
            Muat Ulang
          </Button>
          <Button variant="secondary" onClick={() => window.location.assign("/")}>
            Ke Beranda
          </Button>
        </div>
      </section>
    </main>
  );
}
