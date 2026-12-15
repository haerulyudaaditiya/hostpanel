import { Check, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AuthAlert, AuthShell } from "@/components/auth/auth-shell";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api, formatIDR, type Plan } from "@/lib/api";
import type { RegisterDraftState } from "@/pages/RegisterPage";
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

function readDraftState(state: unknown): RegisterDraftState | null {
  if (!state || typeof state !== "object") {
    return null;
  }
  const candidate = state as Partial<RegisterDraftState>;
  if (
    typeof candidate.fullName !== "string" ||
    typeof candidate.email !== "string" ||
    typeof candidate.password !== "string" ||
    !candidate.email.trim()
  ) {
    return null;
  }
  return {
    fullName: candidate.fullName,
    email: candidate.email,
    password: candidate.password,
    turnstileToken: typeof candidate.turnstileToken === "string" ? candidate.turnstileToken : "",
  };
}

export function OnboardingPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const requestedPlanId = Number(searchParams.get("plan"));
  const draft = readDraftState(location.state);

  const [username, setUsername] = useState("");
  const [plans, setPlans] = useState<Plan[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<number | null>(null);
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
      setPlansError(err instanceof ApiError ? err.message : "Gagal memuat daftar paket hosting.");
    } finally {
      setPlansLoading(false);
    }
  }, [requestedPlanId]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  const previewHandle = username.trim() || "namapengguna";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) {
      triggerError("Data pendaftaran tidak ditemukan. Silakan mulai dari halaman pendaftaran.");
      return;
    }

    const cleanUsername = username.trim().toLowerCase();
    if (!USERNAME_PATTERN.test(cleanUsername)) {
      triggerError("Username harus terdiri dari 3 sampai 16 huruf kecil atau angka, diawali huruf.");
      return;
    }
    if (RESERVED_USERNAMES.has(cleanUsername)) {
      triggerError("Username ini dicadangkan oleh sistem.");
      return;
    }
    if (!selectedPlanId) {
      triggerError("Pilih paket hosting terlebih dahulu.");
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    try {
      await api.register({
        name: draft.fullName,
        username: cleanUsername,
        email: draft.email,
        password: draft.password,
        plan_id: selectedPlanId,
      });
      navigate("/verify-email", {
        replace: true,
        state: { email: draft.email, fromRegister: true },
      });
    } catch (err) {
      if (err instanceof ApiError) {
        triggerError(err.message);
      } else {
        triggerError("Gagal menyelesaikan pendaftaran. Silakan coba lagi.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Siapkan ruang hosting Anda"
      description="Tentukan username SFTP dan pilih paket untuk mulai membangun."
      contentMaxWidth="max-w-[440px]"
      artworkTitle={["Konfigurasi awal.", "Siap dalam hitungan detik."]}
    >
      {!draft ? (
        <div className="space-y-4">
          <div className="surface-card rounded-[14px] p-5 text-sm leading-relaxed text-text-secondary">
            Langkah ini memerlukan data pendaftaran awal (nama, email, dan password). Silakan mulai
            dari halaman pendaftaran terlebih dahulu.
          </div>
          <Link
            to="/register"
            className={cn(buttonVariants({ variant: "primary" }), "h-10 w-full rounded-[10px]")}
          >
            Kembali ke pendaftaran
          </Link>
        </div>
      ) : (
        <>
          <AuthAlert tone="error" message={errorMessage} shakeKey={errorShakeKey} />

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5" noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="onboard-username">Username Hosting / SFTP</Label>
              <Input
                id="onboard-username"
                name="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                placeholder="namapengguna"
                value={username}
                onChange={(e) => setUsername(e.target.value.toLowerCase())}
                disabled={submitting}
                className="h-11 sm:h-10 bg-white font-mono dark:bg-surface-inset"
                required
              />
              <p className="font-mono text-[11px] text-text-muted">
                SFTP: {previewHandle} · Home: /home/{previewHandle}
              </p>
              <p className="text-[11.5px] text-text-muted">
                3-16 karakter huruf kecil (a-z) atau angka (0-9), diawali huruf.
              </p>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-text-secondary">Paket Hosting</legend>

              {plansLoading ? (
                <div className="space-y-2.5" aria-busy="true">
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="space-y-2 rounded-[14px] border border-border-hairline bg-surface-inset p-4"
                    >
                      <div className="flex justify-between">
                        <Skeleton className="h-4 w-24" />
                        <Skeleton className="h-4 w-20" />
                      </div>
                      <Skeleton className="h-3 w-52" />
                    </div>
                  ))}
                </div>
              ) : plansError ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-destructive/35 bg-destructive/10 px-4 py-3 text-xs text-text-primary">
                  <span>{plansError}</span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void loadPlans()}
                  >
                    <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Coba lagi</span>
                  </Button>
                </div>
              ) : plans.length === 0 ? (
                <div className="rounded-[10px] border border-border-hairline bg-surface-inset px-4 py-3 text-xs text-text-muted">
                  Belum ada paket aktif yang tersedia saat ini.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {plans.map((plan) => {
                    const selected = plan.id === selectedPlanId;
                    return (
                      <label
                        key={plan.id}
                        className={cn(
                          "block cursor-pointer rounded-[14px] border p-4 transition-[border-color,background-color,box-shadow] duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-accent/40 has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-canvas",
                          selected
                            ? "border-brand-accent bg-brand-accent/8 dark:bg-brand-accent/10"
                            : "border-border-hairline bg-white hover:border-border-strong dark:bg-surface",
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
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-sm font-semibold text-text-primary">
                              {plan.name}
                            </span>
                            {selected ? (
                              <Check
                                className="h-4 w-4 shrink-0 text-brand-accent"
                                strokeWidth={1.5}
                                aria-hidden="true"
                              />
                            ) : null}
                          </div>
                          <span className="shrink-0 font-mono text-xs font-medium text-text-primary tabular-nums">
                            {formatIDR(plan.price_idr)}
                          </span>
                        </div>
                        <p className="mt-1.5 font-mono text-[11.5px] text-text-muted tabular-nums">
                          {plan.disk_quota_mb} MB · {plan.max_domains} domain · {plan.max_databases}{" "}
                          database · {plan.max_upload_mb} MB upload
                        </p>
                      </label>
                    );
                  })}
                </div>
              )}
            </fieldset>

            <Button
              type="submit"
              className="h-10 w-full rounded-[10px]"
              loading={submitting}
              disabled={plansLoading || plans.length === 0}
            >
              {submitting ? "Menyiapkan akun..." : "Selesaikan Pendaftaran"}
            </Button>
          </form>

          <p className="mt-6 text-left text-[13px] text-text-secondary">
            Ingin mengubah email atau nama?{" "}
            <Link
              to="/register"
              className="rounded-[4px] font-medium text-text-primary underline underline-offset-4 transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent/40 focus-visible:ring-offset-2"
            >
              Kembali ke pendaftaran
            </Link>
          </p>
        </>
      )}
    </AuthShell>
  );
}
