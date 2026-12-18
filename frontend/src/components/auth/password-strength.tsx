import { cn } from "@/lib/utils";

interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  barClass: string;
  textClass: string;
}

function evaluatePassword(password: string): PasswordStrengthResult {
  if (!password) {
    return {
      score: 0,
      label: "",
      barClass: "bg-surface-active",
      textClass: "text-text-muted",
    };
  }

  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password) && /[^a-zA-Z0-9]/.test(password)) score += 1;
  else if (/\d/.test(password) || /[^a-zA-Z0-9]/.test(password)) score = Math.max(score, 2);

  if (password.length < 8) {
    return {
      score: 1,
      label: "Lemah",
      barClass: "bg-status-suspended",
      textClass: "text-status-suspended",
    };
  }
  if (score <= 2) {
    return {
      score: 2,
      label: "Cukup",
      barClass: "bg-status-pending",
      textClass: "text-status-pending",
    };
  }
  if (score === 3) {
    return {
      score: 3,
      label: "Kuat",
      barClass: "bg-status-active",
      textClass: "text-status-active",
    };
  }
  return {
    score: 4,
    label: "Sangat kuat",
    barClass: "bg-status-active",
    textClass: "text-status-active",
  };
}

export function PasswordStrength({ password }: { password: string }) {
  const result = evaluatePassword(password);

  return (
    <div className="space-y-1.5 pt-1" aria-live="polite">
      <div className="grid grid-cols-4 gap-1.5">
        {[1, 2, 3, 4].map((step) => (
          <div
            key={step}
            className={cn(
              "h-1 rounded-full transition-colors duration-200 ease-[var(--ease-out)]",
              step <= result.score ? result.barClass : "bg-surface-active",
            )}
          />
        ))}
      </div>
      <div className="flex items-center justify-between gap-2 text-[11.5px]">
        <span className="text-text-muted">Minimal 8 karakter (maksimal 72 byte), huruf & angka/simbol</span>
        {result.label ? (
          <span className={cn("shrink-0 font-medium", result.textClass)}>{result.label}</span>
        ) : null}
      </div>
    </div>
  );
}
