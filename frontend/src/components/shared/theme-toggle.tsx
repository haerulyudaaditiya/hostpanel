import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTheme, type Theme } from "@/lib/theme";
import { cn } from "@/lib/utils";

interface ThemeToggleProps {
  className?: string;
}

const THEME_LABELS: Record<Theme, string> = {
  light: "Terang",
  dark: "Gelap",
  system: "Sistem",
};

const THEME_OPTIONS: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Terang", icon: Sun },
  { value: "dark", label: "Gelap", icon: Moon },
  { value: "system", label: "Sistem", icon: Monitor },
];

export function ThemeToggle({ className }: ThemeToggleProps) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closedByPointerRef = useRef(false);

  function handleSelect(next: Theme) {
    const rect = triggerRef.current?.getBoundingClientRect();
    const origin = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : undefined;
    flushSync(() => {
      setOpen(false);
    });
    setTheme(next, origin);
  }

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          aria-label={`Tema: ${THEME_LABELS[theme]}`}
          className={cn(
            "relative inline-flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-[10px] border transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-canvas cursor-pointer",
            open
              ? "border-brand-accent/60 bg-surface-hover text-text-primary"
              : "border-transparent text-text-secondary [@media(hover:hover)]:hover:bg-surface-hover [@media(hover:hover)]:hover:text-text-primary",
            className,
          )}
        >
          {theme === "system" ? (
            <Monitor className="h-4 w-4" strokeWidth={1.5} />
          ) : theme === "dark" ? (
            <Moon className="h-4 w-4" strokeWidth={1.5} />
          ) : (
            <Sun className="h-4 w-4" strokeWidth={1.5} />
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-40"
        onPointerDownOutside={() => {
          closedByPointerRef.current = true;
        }}
        onCloseAutoFocus={(event) => {
          if (closedByPointerRef.current) {
            event.preventDefault();
            closedByPointerRef.current = false;
          }
        }}
      >
        {THEME_OPTIONS.map((option) => {
          const Icon = option.icon;
          const active = theme === option.value;
          return (
            <DropdownMenuItem
              key={option.value}
              onPointerDown={() => {
                closedByPointerRef.current = true;
              }}
              onSelect={() => handleSelect(option.value)}
              className="justify-between"
            >
              <span className="inline-flex items-center gap-2">
                <Icon className="h-4 w-4 text-text-secondary" strokeWidth={1.5} />
                <span>{option.label}</span>
                {option.value === "system" && active ? (
                  <span className="text-[11px] text-text-muted">({THEME_LABELS[resolvedTheme]})</span>
                ) : null}
              </span>
              {active ? <Check className="h-3.5 w-3.5 text-brand-accent" strokeWidth={1.5} /> : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
