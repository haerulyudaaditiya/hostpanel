import { Eye, EyeOff } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AuthAlert, AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, api } from "@/lib/api";
import { getDefaultRouteForUser, useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";

interface LoginLocationState {
  from?: string;
}

function resolvePostLoginRoute(defaultRoute: string, from?: string): string {
  if (!from) {
    return defaultRoute;
  }
  if (defaultRoute === "/admin" && from.startsWith("/admin")) {
    return from;
  }
  if (defaultRoute === "/panel" && from.startsWith("/panel") && from !== "/panel/pending") {
    return from;
  }
  return defaultRoute;
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { setUser, suspendedMessage, clearSuspendedMessage } = useAuth();

  const registeredSuccess = searchParams.get("registered") === "1";
  const locationState = (location.state as LoginLocationState | null) ?? null;

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorShakeKey, setErrorShakeKey] = useState(0);

  const visibleError = errorMessage ?? suspendedMessage;

  function triggerError(msg: string) {
    setErrorMessage(msg);
    setErrorShakeKey((k) => k + 1);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearSuspendedMessage();

    const trimmedIdentifier = identifier.trim();
    if (!trimmedIdentifier || !password) {
      triggerError("Enter your username or email and password.");
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      const user = await api.login({
        identifier: trimmedIdentifier,
        password,
      });
      setUser(user);
      const target = resolvePostLoginRoute(getDefaultRouteForUser(user), locationState?.from);
      navigate(target, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        triggerError(err.message);
      } else {
        triggerError("Unable to sign in. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Sign in"
      description="Access your HostPanel account."
      topAction={
        <Link
          to="/register"
          className="text-sm font-medium text-text-secondary hover:text-text-primary transition-colors"
        >
          Create account
        </Link>
      }
    >
      <AuthAlert
        tone={visibleError ? "error" : "success"}
        message={
          visibleError ??
          (registeredSuccess ? "Account created. Sign in to check your approval status." : null)
        }
        shakeKey={errorShakeKey}
      />

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="login-identifier">Username or email</Label>
          <Input
            id="login-identifier"
            name="identifier"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            aria-invalid={Boolean(visibleError)}
            autoFocus
            placeholder="username or you@example.com"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            disabled={submitting}
            required
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="login-password">Password</Label>
          <div className="relative">
            <Input
              id="login-password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              enterKeyHint="done"
              aria-invalid={Boolean(visibleError)}
              placeholder="Enter password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={submitting}
              className="pr-10"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-text-muted transition-colors duration-150 hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-r-md cursor-pointer"
            >
              <Eye
                strokeWidth={1.75}
                className={cn(
                  "h-4 w-4 transition-[transform,opacity] duration-150 ease-[var(--ease-out)]",
                  showPassword ? "scale-75 opacity-0" : "scale-100 opacity-100",
                )}
              />
              <EyeOff
                strokeWidth={1.75}
                className={cn(
                  "absolute h-4 w-4 transition-[transform,opacity] duration-150 ease-[var(--ease-out)]",
                  showPassword ? "scale-100 opacity-100" : "scale-75 opacity-0",
                )}
              />
            </button>
          </div>
        </div>

        <Button type="submit" className="w-full" loading={submitting}>
          {submitting ? "Signing in..." : "Sign in"}
        </Button>
      </form>

      <p className="mt-6 text-center text-xs text-text-secondary">
        Need a hosting account?{" "}
        <Link
          to="/register"
          className="font-medium text-text-primary underline underline-offset-4 hover:opacity-80"
        >
          Register
        </Link>
      </p>
    </AuthShell>
  );
}
