import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cn } from "@/lib/utils";

export const Drawer = DialogPrimitive.Root;
export const DrawerTrigger = DialogPrimitive.Trigger;
export const DrawerClose = DialogPrimitive.Close;

/** Right drawer for create/edit flows. Sticky footer via DrawerFooter. */
export function DrawerContent({
  className,
  side = "right",
  children,
  ...props
}: ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { side?: "right" | "left" }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="dialog-overlay fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] dark:bg-black/65" />
      <DialogPrimitive.Content
        className={cn(
          side === "left"
            ? "drawer-left-content left-0 border-r"
            : "drawer-content right-0 border-l",
          "fixed inset-y-0 z-50 flex w-full max-w-[460px] flex-col border-border-hairline bg-surface text-text-primary shadow-[var(--shadow-raised)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          className,
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DrawerHeader({
  title,
  description,
  className,
}: {
  title: string;
  description?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-3 border-b border-border-hairline px-5 py-4",
        className,
      )}
    >
      <div className="min-w-0">
        <DialogPrimitive.Title className="text-base font-semibold tracking-tight text-text-primary">
          {title}
        </DialogPrimitive.Title>
        {description ? (
          <DialogPrimitive.Description className="mt-0.5 text-sm text-text-secondary">
            {description}
          </DialogPrimitive.Description>
        ) : null}
      </div>
      <DialogPrimitive.Close
        aria-label="Tutup"
        className="inline-flex h-11 w-11 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-sm text-text-secondary transition-[color,background-color,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer"
      >
        <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
      </DialogPrimitive.Close>
    </div>
  );
}

export function DrawerBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("flex-1 overflow-y-auto px-5 py-4", className)}>{children}</div>;
}

export function DrawerFooter({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "sticky bottom-0 flex items-center justify-end gap-2 border-t border-border-hairline bg-surface px-5 py-4",
        className,
      )}
    >
      {children}
    </div>
  );
}
