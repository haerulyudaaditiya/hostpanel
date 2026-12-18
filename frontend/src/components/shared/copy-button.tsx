import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface CopyButtonProps {
  value: string;
  label?: string;
  copiedMessage?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
  showLabel?: boolean;
  disabled?: boolean;
}

export function CopyButton({
  value,
  label = "Salin",
  copiedMessage = "Berhasil disalin",
  variant = "secondary",
  size = "sm",
  className,
  showLabel = true,
  disabled = false,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success(copiedMessage);
    } catch {
      toast.error("Gagal menyalin. Salin secara manual.");
    }
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      disabled={disabled}
      onClick={() => void handleCopy()}
      aria-label={copied ? "Disalin" : label}
      title={copied ? "Disalin" : label}
      className={cn(
        "shrink-0",
        showLabel && "min-w-[88px]",
        copied && "border-brand-accent/40 text-brand-accent",
        className,
      )}
    >
      <span className="relative inline-flex h-3.5 w-3.5 items-center justify-center">
        <Copy
          strokeWidth={1.5}
          className={cn(
            "h-3.5 w-3.5 transition-[transform,opacity] duration-200 ease-[var(--ease-out)]",
            copied ? "scale-75 opacity-0" : "scale-100 opacity-100",
          )}
        />
        <Check
          strokeWidth={1.5}
          className={cn(
            "absolute h-3.5 w-3.5 text-brand-accent transition-[transform,opacity] duration-200 ease-[var(--ease-out)]",
            copied ? "scale-100 opacity-100" : "scale-75 opacity-0",
          )}
        />
      </span>
      {showLabel ? <span>{copied ? "Disalin" : label}</span> : null}
    </Button>
  );
}
