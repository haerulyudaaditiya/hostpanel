import { Link } from "react-router-dom";
import { PublicShell } from "@/components/public/public-shell";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function NotFoundPage() {
  return (
    <PublicShell>
      <main className="mx-auto w-full max-w-[1380px] px-5 py-16 sm:px-8 sm:py-24 lg:px-10">
        <div className="max-w-xl">
          <h1 className="text-[32px] font-semibold leading-[1.12] tracking-[-0.03em] text-text-primary sm:text-[42px]">
            Halaman tidak ditemukan
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-text-secondary">
            Tautan mungkin rusak atau halaman ini telah dipindahkan.
          </p>
        </div>

        <section className="mt-10 rounded-[14px] border border-border-hairline bg-surface-raised/70 px-6 py-14 text-center sm:py-16">
          <p className="text-[15px] font-medium text-text-primary">
            Lanjutkan navigasi
          </p>
          <p className="mx-auto mt-1.5 max-w-md text-[14px] leading-relaxed text-text-secondary">
            Kembali ke beranda atau temukan panduan yang Anda cari di dokumentasi.
          </p>
          <div className="mt-7 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
            <Link
              to="/"
              className={cn(
                buttonVariants({ variant: "primary" }),
                "rounded-[10px] px-5",
              )}
            >
              Kembali ke Beranda
            </Link>
            <Link
              to="/docs"
              className={cn(
                buttonVariants({ variant: "secondary" }),
                "rounded-[10px] px-5",
              )}
            >
              Baca Dokumentasi
            </Link>
          </div>
        </section>
      </main>
    </PublicShell>
  );
}
