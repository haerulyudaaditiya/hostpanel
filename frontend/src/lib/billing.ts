import type { StatusTone } from "@/components/shared/status-indicator";
import { formatIDRAmount, type BillingCycleMonths, type InvoiceStatus, type InvoiceType } from "@/lib/api";

export const BILLING_CYCLES: readonly BillingCycleMonths[] = [1, 3, 6];

export const INVOICE_STATUS_META: Record<InvoiceStatus, { label: string; tone: StatusTone }> = {
  unpaid: { label: "Belum Dibayar", tone: "pending" },
  paid: { label: "Lunas", tone: "active" },
  cancelled: { label: "Dibatalkan", tone: "neutral" },
  expired: { label: "Kedaluwarsa", tone: "danger" },
};

export const INVOICE_TYPE_LABELS: Record<InvoiceType, string> = {
  registration: "Registrasi",
  renewal: "Perpanjangan",
  upgrade: "Upgrade",
};

export function formatDateID(raw: string | null | undefined): string {
  if (!raw) {
    return "-";
  }
  const iso = raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return raw;
  }
  return parsed.toLocaleDateString("id-ID", {
    year: "numeric",
    month: "short",
    day: "2-digit",
  });
}

export function getRemainingDays(expiresAt: string | null | undefined): number | null {
  if (!expiresAt) {
    return null;
  }
  const iso = expiresAt.includes("T") ? expiresAt : `${expiresAt.replace(" ", "T")}Z`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  const diffMs = parsed.getTime() - Date.now();
  return Math.ceil(diffMs / (24 * 60 * 60 * 1000));
}

export function isSafeHttpUrl(raw: string | null | undefined): boolean {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export interface WhatsAppConfirmDetails {
  invoiceNumber: string;
  email: string;
  username?: string | null;
  planName: string;
  months: number;
  amountIDR: number;
}

function sanitizeInlineField(value: string): string {
  return value.replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ").trim();
}

export function buildWhatsAppConfirmUrl(
  baseUrl: string | null | undefined,
  details: WhatsAppConfirmDetails,
): string | null {
  if (!isSafeHttpUrl(baseUrl)) {
    return null;
  }
  const trimmed = (baseUrl ?? "").trim();
  const parsed = new URL(trimmed);
  const messageLines = [
    "Halo Admin HostPanel, saya ingin konfirmasi pembayaran:",
    `- No. Tagihan: ${sanitizeInlineField(details.invoiceNumber)}`,
    `- Email: ${sanitizeInlineField(details.email)}`,
    ...(details.username ? [`- ID Sistem: ${sanitizeInlineField(details.username)}`] : []),
    `- Paket: ${sanitizeInlineField(details.planName)} (${details.months} bulan)`,
    `- Nominal: ${formatIDRAmount(details.amountIDR)}`,
    "",
    "Bukti transfer saya lampirkan di chat ini. Terima kasih.",
  ];
  parsed.searchParams.set("text", messageLines.join("\n"));
  return parsed.toString();
}
