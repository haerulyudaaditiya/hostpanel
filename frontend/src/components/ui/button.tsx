import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[10px] text-sm font-medium transition-[color,background-color,border-color,transform,opacity] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:pointer-events-none disabled:opacity-50 disabled:active:scale-100 active:scale-[0.985] cursor-pointer",
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-foreground hover:bg-[#1C5949] dark:hover:bg-primary dark:hover:opacity-92",
        cta: "bg-cta-landing text-cta-landing-foreground hover:opacity-92",
        secondary:
          "bg-white text-text-primary border border-[rgba(16,26,23,0.12)] shadow-[0_1px_2px_rgba(16,24,20,0.04)] hover:bg-[#F7F9F7] hover:border-[rgba(16,26,23,0.18)] dark:bg-surface-raised dark:border-border-hairline dark:shadow-none dark:hover:border-border-strong dark:hover:bg-surface-active",
        outline:
          "bg-transparent text-text-primary border border-border-strong hover:bg-surface-hover",
        ghost: "text-text-secondary hover:text-text-primary hover:bg-surface-hover",
        destructive: "bg-destructive text-destructive-foreground hover:opacity-92",
        "destructive-outline":
          "bg-transparent text-destructive border border-destructive/40 hover:bg-destructive/10",
      },
      size: {
        default: "min-h-11 sm:min-h-9 px-3.5 py-2",
        sm: "min-h-10 sm:min-h-8 px-3 py-1 text-xs",
        icon: "h-11 w-11 sm:h-9 sm:w-9",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  },
);

export { buttonVariants };

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  loading?: boolean;
}

export function Button({
  className,
  variant,
  size,
  type = "button",
  loading = false,
  disabled,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}
