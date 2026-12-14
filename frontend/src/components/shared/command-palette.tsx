import { Command } from "cmdk";
import { Check, KeyRound, LogOut, Monitor, Moon, Search, Sun } from "lucide-react";
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import type { DashboardNavItem } from "@/components/shared/dashboard-shell";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useTheme, type Theme } from "@/lib/theme";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  navItems: DashboardNavItem[];
  sectionLabel: string;
  onOpenPasswordModal: () => void;
  onSignOut: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
  navItems,
  sectionLabel,
  onOpenPasswordModal,
  onSignOut,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  const { theme, setTheme } = useTheme();

  const themeCommands: { value: Theme; label: string; icon: typeof Sun }[] = [
    { value: "light", label: "Theme: Light", icon: Sun },
    { value: "dark", label: "Theme: Dark", icon: Moon },
    { value: "system", label: "Theme: System", icon: Monitor },
  ];

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.isComposing) {
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onOpenChange]);

  function runAndClose(action: () => void) {
    onOpenChange(false);
    action();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        instant
        aria-describedby={undefined}
        className="max-w-lg overflow-hidden p-0 top-[20%] translate-y-0"
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <Command label={`${sectionLabel} commands`} className="bg-surface-raised text-text-primary">
          <div className="flex items-center gap-2.5 border-b border-border-hairline px-4">
            <Search className="h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.75} />
            <Command.Input
              placeholder={`Jump to ${sectionLabel.toLowerCase()} page or action...`}
              autoFocus
              className="h-12 w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted outline-none"
            />
            <kbd className="hidden shrink-0 rounded border border-border-hairline bg-surface-inset px-1.5 py-0.5 font-mono text-[11px] text-text-muted sm:inline-block">
              ESC
            </kbd>
          </div>

          <Command.List className="max-h-72 overflow-y-auto p-2">
            <Command.Empty className="py-8 text-center text-sm text-text-muted">
              No matching pages or actions.
            </Command.Empty>

            <Command.Group
              heading={sectionLabel}
              className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-text-muted"
            >
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Command.Item
                    key={item.to}
                    value={`${item.label} ${item.to}`}
                    onSelect={() => runAndClose(() => navigate(item.to))}
                    className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2.5 text-sm text-text-primary outline-none data-[selected=true]:bg-surface-hover"
                  >
                    <Icon className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.75} />
                    <span>{item.label}</span>
                    <span className="ml-auto font-mono text-[11px] text-text-muted">{item.to}</span>
                  </Command.Item>
                );
              })}
            </Command.Group>

            <Command.Separator className="my-1.5 h-px bg-border-hairline" />

            <Command.Group
              heading="Account & Preferences"
              className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-text-muted"
            >
              {themeCommands.map((cmd) => {
                const Icon = cmd.icon;
                const active = theme === cmd.value;
                return (
                  <Command.Item
                    key={cmd.value}
                    value={`${cmd.label} appearance mode`}
                    onSelect={() => runAndClose(() => setTheme(cmd.value))}
                    className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2.5 text-sm text-text-primary outline-none data-[selected=true]:bg-surface-hover"
                  >
                    <Icon className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.75} />
                    <span>{cmd.label}</span>
                    {active ? (
                      <Check className="ml-auto h-3.5 w-3.5 text-brand-accent" strokeWidth={2} />
                    ) : null}
                  </Command.Item>
                );
              })}

              <Command.Item
                value="change password security"
                onSelect={() => runAndClose(onOpenPasswordModal)}
                className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2.5 text-sm text-text-primary outline-none data-[selected=true]:bg-surface-hover"
              >
                <KeyRound className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.75} />
                <span>Change Password</span>
              </Command.Item>

              <Command.Item
                value="sign out logout"
                onSelect={() => runAndClose(onSignOut)}
                className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2.5 text-sm text-destructive outline-none data-[selected=true]:bg-destructive/10"
              >
                <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                <span>Sign out</span>
              </Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
