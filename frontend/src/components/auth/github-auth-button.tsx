import { useAuthPublicConfig } from "@/hooks/use-auth-public-config";
import { cn } from "@/lib/utils";

interface GitHubAuthButtonProps {
  planId?: number | null;
  disabled?: boolean;
  className?: string;
}

export function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="currentColor">
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  );
}

export function GitHubAuthButton({
  planId,
  disabled = false,
  className,
}: GitHubAuthButtonProps) {
  const { githubOAuthEnabled, loading } = useAuthPublicConfig();

  if (loading || !githubOAuthEnabled) {
    return null;
  }

  function handleClick() {
    const params = planId && planId > 0 ? `?plan=${encodeURIComponent(String(planId))}` : "";
    window.location.assign(`/api/auth/github${params}`);
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-11 sm:h-10 w-full items-center justify-center gap-2.5 rounded-md border border-border-strong bg-transparent px-4 text-sm font-medium text-text-primary transition-[background-color,border-color,opacity,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:bg-surface-hover active:scale-[0.98] disabled:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
        className,
      )}
    >
      <GitHubIcon className="h-4 w-4 shrink-0" />
      <span>Lanjutkan dengan GitHub</span>
    </button>
  );
}
