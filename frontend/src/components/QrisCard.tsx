import { Download } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatIDRAmount } from "@/lib/api";
import { cn } from "@/lib/utils";

export interface QrisCardProps {
  payload: string;
  merchantName: string;
  dynamicAmount: boolean;
  amountIDR?: number;
  invoiceNumber?: string;
  note?: string;
  compact?: boolean;
  showDownload?: boolean;
  className?: string;
}

export function QrisCard({
  payload,
  merchantName,
  dynamicAmount,
  amountIDR,
  invoiceNumber,
  note,
  compact = false,
  showDownload = true,
  className,
}: QrisCardProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const size = compact ? 184 : 216;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !payload) {
      return;
    }

    let cancelled = false;
    setRenderError(null);

    void QRCode.toCanvas(canvas, payload, {
      width: size,
      margin: 3,
      errorCorrectionLevel: "M",
      color: {
        dark: "#0E1412",
        light: "#FFFFFF",
      },
    }).catch(() => {
      if (!cancelled) {
        setRenderError("Gagal merender kode QRIS di browser.");
      }
    });

    return () => {
      cancelled = true;
    };
  }, [payload, size]);

  function handleDownload() {
    const canvas = canvasRef.current;
    if (!canvas || renderError) {
      return;
    }
    canvas.toBlob((blob) => {
      if (!blob) {
        toast.error("Gagal mengekspor gambar QRIS.");
        return;
      }
      const rawInvoice = (invoiceNumber ?? "pembayaran").trim();
      const safeInvoice = rawInvoice.replace(/[^a-zA-Z0-9._-]/g, "-") || "pembayaran";
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `qris-${safeInvoice}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success("Gambar QRIS diunduh");
    }, "image/png");
  }

  return (
    <div
      className={cn(
        "flex flex-col justify-between gap-3 rounded-lg border border-border-hairline bg-surface-inset p-4 text-xs",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-text-muted">QRIS</p>
          <p className="mt-0.5 truncate text-sm font-semibold text-text-primary">{merchantName}</p>
        </div>
        {typeof amountIDR === "number" && amountIDR > 0 ? (
          <p className="shrink-0 font-mono text-sm font-semibold text-brand-accent tabular-nums">
            {formatIDRAmount(amountIDR)}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col items-center justify-center rounded-md border border-border-hairline bg-surface p-3">
        {renderError ? (
          <p role="alert" className="py-8 text-center text-xs text-destructive">
            {renderError}
          </p>
        ) : (
          <canvas
            ref={canvasRef}
            width={size}
            height={size}
            role="img"
            aria-label={`Kode QRIS untuk ${merchantName}${typeof amountIDR === "number" && amountIDR > 0 ? ` sebesar ${formatIDRAmount(amountIDR)}` : ""}`}
            className="h-auto max-w-full rounded-sm"
          />
        )}
      </div>

      <div className="space-y-1.5">
        <p className="text-xs leading-relaxed text-text-secondary">
          {dynamicAmount
            ? "Nominal tagihan terisi otomatis saat dipindai (QRIS dinamis)."
            : "Masukkan nominal tagihan secara manual saat memindai QRIS."}
        </p>
        {note ? <p className="text-[11px] leading-relaxed text-text-muted">{note}</p> : null}
      </div>

      {showDownload && invoiceNumber && !renderError ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={handleDownload}
          className="w-full"
        >
          <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>Unduh QR</span>
        </Button>
      ) : null}
    </div>
  );
}
