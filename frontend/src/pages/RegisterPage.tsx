import { Eye, EyeOff, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { AuthAlert, AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api, formatIDR, type Plan } from "@/lib/api";
import { cn } from "@/lib/utils";

const USERNAME_PATTERN = /^[a-z][a-z0-9]{2,15}$/;
const RESERVED_USERNAMES = new Set([
  "root",
  "admin",
  "www-data",
  "ubuntu",
  "pma",
  "panel",
  "system",
  "mysql",
  "nobody",
  "sftponly",
  "hosting",
  "hostpanel",
]);

export function RegisterPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedPlanId = Number(searchParams.get("plan"));

  const [plans, setPlans] = useState<Plan[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<number | null>(null);

  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorShakeKey, setErrorShakeKey] = useState(0);

  function triggerError(msg: string) {
    setErrorMessage(msg);
    setErrorShakeKey((k) => k + 1);
  }

  const loadPlans = useCallback(async () => {
    setPlansLoading(true);
    setPlansError(null);
    try {
      const activePlans = await api.listPublicPlans();
      setPlans(activePlans);
      if (activePlans.length > 0) {
        const matched = activePlans.find((plan) => plan.id === requestedPlanId);
        setSelectedPlanId(matched ? matched.id : activePlans[0].id);
      } else {
        setSelectedPlanId(null);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setPlansError(err.message);
      } else {
        setPlansError("Unable to load hosting plans.");
      }
    } finally {
      setPlansLoading(false);
    }
  }, [requestedPlanId]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  function validateForm(): string | null {
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > 100) {
      return "Full name must be between 1 and 100 characters.";
    }
    if (!USERNAME_PATTERN.test(username)) {
      return "Username must be 3 to 16 lowercase alphanumeric characters starting with a letter.";
    }
    if (RESERVED_USERNAMES.has(username)) {
      return "This username is reserved.";
    }
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes("@") || !trimmedEmail.split("@")[1]?.includes(".")) {
      return "Enter a valid email address.";
    }
    if (password.length < 8) {
      return "Password must be at least 8 characters.";
    }
    if (new TextEncoder().encode(password).length > 72) {
      return "Password must be at most 72 bytes.";
    }
    if (password !== confirmPassword) {
      return "Passwords do not match.";
    }
    if (!selectedPlanId) {
      return "Select a hosting plan.";
    }
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationError = validateForm();
    if (validationError) {
      triggerError(validationError);
      return;
    }
    if (!selectedPlanId) {
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      await api.register({
        name: name.trim(),
        username,
        email: email.trim(),
        password,
        plan_id: selectedPlanId,
      });
      navigate("/login?registered=1", { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        triggerError(err.message);
      } else {
        triggerError("Registration failed. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Create account"
      description="New accounts require administrator approval before provisioning."
      maxWidthClass="max-w-xl"
      topAction={
        <Link
          to="/login"
          className="text-sm font-medium text-text-secondary hover:text-text-primary transition-colors"
        >
          Sign in
        </Link>
      }
    >
      <AuthAlert tone="error" message={errorMessage} shakeKey={errorShakeKey} className="mb-1" />

      <form onSubmit={handleSubmit} className="space-y-5" noValidate>
        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-text-secondary">Select plan</legend>

          {plansLoading ? (
            <div className="grid gap-2.5 sm:grid-cols-3" aria-busy="true">
              {[0, 1, 2].map((idx) => (
                <div
                  key={idx}
                  className="rounded-md border border-border-hairline bg-surface-inset p-3 space-y-2.5"
                >
                  <Skeleton className="h-4 w-16" />
                  <Skeleton className="h-3.5 w-20" />
                  <div className="space-y-1.5 border-t border-border-hairline pt-2">
                    <Skeleton className="h-3 w-full" />
                    <Skeleton className="h-3 w-4/5" />
                  </div>
                </div>
              ))}
            </div>
          ) : plansError ? (
            <div className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-surface-inset px-4 py-3 text-xs text-text-primary">
              <span>{plansError}</span>
              <Button type="button" variant="secondary" size="sm" onClick={() => void loadPlans()}>
                <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Retry</span>
              </Button>
            </div>
          ) : plans.length === 0 ? (
            <div className="rounded-md border border-border-hairline bg-surface-inset px-4 py-3 text-xs text-text-muted">
              No active plans are currently available for registration.
            </div>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-3">
              {plans.map((plan) => {
                const selected = plan.id === selectedPlanId;
                return (
                  <label
                    key={plan.id}
                    className={cn(
                      "flex cursor-pointer flex-col justify-between rounded-md border p-3 transition-[border-color,background-color,box-shadow] duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface",
                      selected
                        ? "border-brand-accent bg-brand-accent-soft"
                        : "border-border-hairline bg-surface-inset hover:border-border-strong",
                    )}
                  >
                    <input
                      type="radio"
                      name="plan_id"
                      value={plan.id}
                      checked={selected}
                      onChange={() => setSelectedPlanId(plan.id)}
                      className="sr-only"
                    />
                    <div>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-sm font-semibold text-text-primary">{plan.name}</span>
                      </div>
                      <p className="mt-1 font-mono text-xs text-text-secondary tabular-nums">
                        {formatIDR(plan.price_idr)}
                      </p>
                    </div>
                    <dl className="mt-3 space-y-1 border-t border-border-hairline pt-2 font-mono text-[11px] text-text-muted tabular-nums">
                      <div className="flex justify-between">
                        <dt>Domains</dt>
                        <dd className="text-text-secondary">{plan.max_domains}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>Databases</dt>
                        <dd className="text-text-secondary">{plan.max_databases}</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>Disk</dt>
                        <dd className="text-text-secondary">{plan.disk_quota_mb} MB</dd>
                      </div>
                      <div className="flex justify-between">
                        <dt>Upload</dt>
                        <dd className="text-text-secondary">{plan.max_upload_mb} MB</dd>
                      </div>
                    </dl>
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="reg-name">Full name</Label>
            <Input
              id="reg-name"
              name="name"
              type="text"
              autoComplete="name"
              autoFocus
              placeholder="Your Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={submitting}
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="reg-username">Username</Label>
            <Input
              id="reg-username"
              name="username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              placeholder="yourhandle"
              className="font-mono"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={submitting}
              required
            />
            <p className="font-mono text-[11px] text-text-muted">
              3 to 16 chars: lowercase a-z, 0-9, starts with letter
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="reg-email">Email</Label>
          <Input
            id="reg-email"
            name="email"
            type="email"
            autoComplete="email"
            spellCheck={false}
            enterKeyHint="next"
            placeholder="email@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={submitting}
            required
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="reg-password">Password</Label>
            <div className="relative">
              <Input
                id="reg-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Min 8 characters"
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

          <div className="space-y-1.5">
            <Label htmlFor="reg-confirm-password">Confirm password</Label>
            <Input
              id="reg-confirm-password"
              name="confirm_password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              placeholder="Repeat password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              disabled={submitting}
              required
            />
          </div>
        </div>

        <Button
          type="submit"
          className="w-full"
          loading={submitting}
          disabled={plansLoading || plans.length === 0}
        >
          {submitting ? "Creating account..." : "Create account"}
        </Button>
      </form>

      <p className="mt-6 text-center text-xs text-text-secondary">
        Already have an account?{" "}
        <Link
          to="/login"
          className="font-medium text-text-primary underline underline-offset-4 hover:opacity-80"
        >
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}
