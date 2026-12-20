import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { ComponentPropsWithoutRef } from "react";
import { cn } from "@/lib/utils";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogPortal = DialogPrimitive.Portal;
export const DialogClose = DialogPrimitive.Close;

export function DialogOverlay({
  className,
  instant = false,
  ...props
}: ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay> & { instant?: boolean }) {
  return (
    <DialogPrimitive.Overlay
      className={cn(
        instant ? "cmdk-overlay" : "dialog-overlay",
        "fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] dark:bg-black/65",
        className,
      )}
      {...props}
    />
  );
}

export function DialogContent({
  className,
  children,
  instant = false,
  ...props
}: ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { instant?: boolean }) {
  return (
    <DialogPortal>
      <DialogOverlay instant={instant} />
      <DialogPrimitive.Content
        className={cn(
          instant ? "cmdk-content" : "dialog-content",
          "surface-raised fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas",
          className,
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

export function DialogTitle({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn("text-base font-semibold tracking-tight text-text-primary", className)}
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn("mt-1 text-sm text-text-secondary", className)}
      {...props}
    />
  );
}
