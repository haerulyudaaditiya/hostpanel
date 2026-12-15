import { ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

interface TurnstileAPI {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: "light" | "dark";
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileAPI;
  }
}

const TURNSTILE_SCRIPT_ID = "cf-turnstile-script";
const TURNSTILE_SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const PREVIEW_TOKEN = "turnstile-preview-token";

interface TurnstileWidgetProps {
  onTokenChange: (token: string | null) => void;
  resetSignal?: number;
}

function ensureTurnstileScript(onReady: () => void): void {
  if (window.turnstile) {
    onReady();
    return;
  }
  const existing = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
  if (existing) {
    existing.addEventListener("load", onReady, { once: true });
    return;
  }
  const script = document.createElement("script");
  script.id = TURNSTILE_SCRIPT_ID;
  script.src = TURNSTILE_SCRIPT_SRC;
  script.async = true;
  script.defer = true;
  script.addEventListener("load", onReady, { once: true });
  document.head.appendChild(script);
}

export function TurnstileWidget({ onTokenChange, resetSignal = 0 }: TurnstileWidgetProps) {
  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY?.trim() ?? "";
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenChangeRef = useRef(onTokenChange);
  const [previewVerified, setPreviewVerified] = useState(false);

  onTokenChangeRef.current = onTokenChange;

  useEffect(() => {
    if (!siteKey) {
      return;
    }
    let cancelled = false;

    function mount() {
      if (cancelled || !containerRef.current || !window.turnstile) {
        return;
      }
      if (widgetIdRef.current) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: siteKey,
        theme: resolvedTheme,
        callback: (token: string) => onTokenChangeRef.current(token),
        "expired-callback": () => onTokenChangeRef.current(null),
        "error-callback": () => onTokenChangeRef.current(null),
      });
    }

    ensureTurnstileScript(mount);

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, resolvedTheme]);

  useEffect(() => {
    if (resetSignal === 0) {
      return;
    }
    if (siteKey) {
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.reset(widgetIdRef.current);
      }
    } else {
      setPreviewVerified(false);
    }
    onTokenChangeRef.current(null);
  }, [resetSignal, siteKey]);

  if (siteKey) {
    return <div ref={containerRef} className="min-h-[65px] w-full" />;
  }

  function togglePreviewVerification() {
    setPreviewVerified((prev) => {
      const next = !prev;
      onTokenChange(next ? PREVIEW_TOKEN : null);
      return next;
    });
  }

  return (
    <div className="flex items-center justify-between gap-3 rounded-[10px] border border-border-hairline bg-surface-raised px-3.5 py-2.5">
      <button
        type="button"
        role="checkbox"
        aria-checked={previewVerified}
        onClick={togglePreviewVerification}
        className="inline-flex min-h-8 items-center gap-2.5 rounded-[6px] text-left text-[13px] font-medium text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent/40 cursor-pointer"
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border transition-colors duration-150",
            previewVerified
              ? "border-status-active bg-status-active/15 text-status-active"
              : "border-border-strong bg-surface-inset text-transparent",
          )}
        >
          <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.5} />
        </span>
        <span>{previewVerified ? "Terverifikasi" : "Verifikasi keamanan"}</span>
      </button>
      <span className="shrink-0 font-mono text-[10.5px] text-text-muted">
        Cloudflare Turnstile · Pratinjau
      </span>
    </div>
  );
}
