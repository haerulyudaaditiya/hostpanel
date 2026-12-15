import { ShieldCheck } from "lucide-react";
import { useEffect, useRef } from "react";
import { useAuthPublicConfig } from "@/hooks/use-auth-public-config";
import { useTheme } from "@/lib/theme";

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

interface TurnstileWidgetProps {
  onTokenChange: (token: string | null) => void;
  siteKey?: string;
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

export function TurnstileWidget({
  onTokenChange,
  siteKey: siteKeyProp,
  resetSignal = 0,
}: TurnstileWidgetProps) {
  const { turnstileSiteKey, loading } = useAuthPublicConfig();
  const siteKey = (siteKeyProp ?? turnstileSiteKey).trim();
  const { resolvedTheme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenChangeRef = useRef(onTokenChange);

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
    if (siteKey && widgetIdRef.current && window.turnstile) {
      window.turnstile.reset(widgetIdRef.current);
    }
    onTokenChangeRef.current(null);
  }, [resetSignal, siteKey]);

  if (siteKey) {
    return <div ref={containerRef} className="min-h-[65px] w-full" />;
  }

  if (loading) {
    return null;
  }

  return (
    <div className="flex items-center justify-between gap-3 rounded-[10px] border border-border-hairline bg-surface-raised px-3.5 py-2.5">
      <div className="inline-flex items-center gap-2 text-[12.5px] text-text-secondary">
        <ShieldCheck className="h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.5} />
        <span>Verifikasi bot dinonaktifkan pada mode lokal</span>
      </div>
      <span className="shrink-0 font-mono text-[10.5px] text-text-muted">Dev</span>
    </div>
  );
}
