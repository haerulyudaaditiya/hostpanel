import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[10px] text-sm font-medium transition-[color,background-color,border-color,transform,opacity] duration-150 ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:pointer-events-none disabled:opacity-50 disabled:active:scale-100 active:scale-[0.98] cursor-pointer",
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-primary-foreground [@media(hover:hover)]:hover:bg-[#165A48] dark:[@media(hover:hover)]:hover:bg-primary dark:[@media(hover:hover)]:hover:opacity-92",
        secondary:
          "bg-transparent text-text-primary border border-border-strong [@media(hover:hover)]:hover:bg-surface-hover",
        outline:
          "bg-transparent text-text-primary border border-border-strong [@media(hover:hover)]:hover:bg-surface-hover",
        ghost:
          "text-text-secondary [@media(hover:hover)]:hover:text-text-primary [@media(hover:hover)]:hover:bg-surface-hover",
        destructive: "bg-destructive text-destructive-foreground [@media(hover:hover)]:hover:opacity-92",
        "destructive-outline":
          "bg-transparent text-destructive border border-destructive/40 [@media(hover:hover)]:hover:bg-destructive/10",
      },
      size: {
        default: "min-h-11 sm:min-h-9 px-3.5 py-2",
        sm: "min-h-10 sm:min-h-8 px-3 py-1 text-xs",
        icon: "h-11 w-11 sm:h-9 sm:w-9 active:scale-[0.96]",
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
      {loading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" strokeWidth={1.5} aria-hidden="true" /> : null}
      {children}
    </button>
  );
}
