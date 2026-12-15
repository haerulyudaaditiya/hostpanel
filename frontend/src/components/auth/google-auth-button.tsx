import { toast } from "sonner";
import { useAuthPublicConfig } from "@/hooks/use-auth-public-config";
import { cn } from "@/lib/utils";

interface GoogleAuthButtonProps {
  planId?: number | null;
  disabled?: boolean;
  enabled?: boolean;
  className?: string;
}

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09a6.97 6.97 0 0 1 0-4.18V7.07H2.18A11 11 0 0 0 1 12c0 1.77.43 3.45 1.18 4.93l3.66-2.84Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38Z"
      />
    </svg>
  );
}

export function GoogleAuthButton({
  planId,
  disabled = false,
  enabled: enabledOverride,
  className,
}: GoogleAuthButtonProps) {
  const { googleOAuthEnabled, loading } = useAuthPublicConfig();
  const isEnabled = enabledOverride ?? googleOAuthEnabled;
  const isInactive = !loading && !isEnabled;

  function handleClick() {
    if (loading) {
      return;
    }
    if (!isEnabled) {
      toast.info("Login Google belum diaktifkan di server ini.");
      return;
    }
    const params = planId && planId > 0 ? `?plan=${encodeURIComponent(String(planId))}` : "";
    window.location.assign(`/api/auth/google/start${params}`);
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled}
      aria-disabled={isInactive || undefined}
      className={cn(
        "inline-flex h-11 sm:h-10 w-full items-center justify-center gap-2.5 rounded-[10px] border border-[rgba(16,26,23,0.12)] bg-white px-4 text-sm font-medium text-text-primary shadow-[0_1px_2px_rgba(16,24,20,0.04)] transition-[background-color,border-color,opacity,transform] duration-150 ease-out hover:border-[rgba(16,26,23,0.18)] hover:bg-[#F7F9F7] active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent/40 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 dark:border-border-hairline dark:bg-surface-raised dark:shadow-none dark:hover:border-border-strong dark:hover:bg-surface-active cursor-pointer",
        isInactive && "opacity-70 hover:opacity-90",
        className,
      )}
    >
      <GoogleIcon className="h-4 w-4 shrink-0" />
      <span>Lanjutkan dengan Google</span>
    </button>
  );
}

export function AuthDivider({ label = "atau" }: { label?: string }) {
  return (
    <div className="my-5 flex items-center gap-3" role="separator" aria-label={label}>
      <div className="h-px flex-1 bg-border-hairline" />
      <span className="text-xs font-medium text-text-muted">{label}</span>
      <div className="h-px flex-1 bg-border-hairline" />
    </div>
  );
}
