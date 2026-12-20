import { Command } from "cmdk";
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  Check,
  Database,
  KeyRound,
  Layers,
  LifeBuoy,
  LogOut,
  Megaphone,
  Monitor,
  Moon,
  Plus,
  ScrollText,
  Search,
  Sun,
  Terminal,
  Users,
} from "lucide-react";
import { useEffect } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router-dom";
import type { DashboardNavItem } from "@/components/shared/dashboard-shell";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useTheme, type Theme } from "@/lib/theme";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  navItems: DashboardNavItem[];
  sectionLabel: string;
  webTerminalUrl?: string;
  disablePasswordChange?: boolean;
  onOpenPasswordModal: () => void;
  onSignOut: () => void;
}

const PALETTE_ITEM_CLASS =
  "flex cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-2.5 text-sm text-text-primary outline-none transition-colors duration-100 data-[selected=true]:bg-surface-hover";

export function CommandPalette({
  open,
  onOpenChange,
  navItems,
  sectionLabel,
  webTerminalUrl,
  disablePasswordChange = false,
  onOpenPasswordModal,
  onSignOut,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  const { theme, setTheme } = useTheme();

  const themeCommands: { value: Theme; label: string; icon: typeof Sun }[] = [
    { value: "light", label: "Tema: Terang", icon: Sun },
    { value: "dark", label: "Tema: Gelap", icon: Moon },
    { value: "system", label: "Tema: Sistem", icon: Monitor },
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

  function openExternal(url: string) {
    window.open(url, "_blank", "noopener,noreferrer");
  }

  const trimmedTerminalUrl = webTerminalUrl?.trim() ?? "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        instant
        aria-describedby={undefined}
        className="max-w-lg overflow-hidden p-0 top-[20%] translate-y-0"
      >
        <DialogTitle className="sr-only">Palet perintah</DialogTitle>
        <Command
          label={`Perintah ${sectionLabel}`}
          className="bg-surface-raised text-text-primary"
        >
          <div className="flex items-center gap-2.5 border-b border-border-hairline px-4 focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring/35">
            <Search className="h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.5} aria-hidden="true" />
            <Command.Input
              aria-label="Cari halaman atau aksi"
              placeholder={`Cari halaman atau aksi ${sectionLabel.toLowerCase()}...`}
              autoFocus
              className="h-12 w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted outline-none"
            />
            <kbd className="hidden shrink-0 rounded border border-border-hairline bg-surface-inset px-1.5 py-0.5 font-mono text-[11px] text-text-muted sm:inline-block">
              ESC
            </kbd>
          </div>

          <Command.List className="max-h-80 overflow-y-auto p-2">
            <Command.Empty className="py-8 text-center text-sm text-text-muted">
              Tidak ada halaman atau aksi yang cocok.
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
                    value={`${item.label} ${item.external ? "external" : item.to}`}
                    onSelect={() =>
                      runAndClose(() => {
                        if (item.external) {
                          openExternal(item.to);
                        } else {
                          navigate(item.to);
                        }
                      })
                    }
                    className={PALETTE_ITEM_CLASS}
                  >
                    <Icon className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.5} />
                    <span>{item.label}</span>
                    {item.external ? (
                      <ArrowUpRight className="ml-auto h-3.5 w-3.5 text-text-muted" strokeWidth={1.5} />
                    ) : (
                      <span className="ml-auto font-mono text-[11px] text-text-muted">{item.to}</span>
                    )}
                  </Command.Item>
                );
              })}
            </Command.Group>

            {sectionLabel === "Panel" ? (
              <>
                <Command.Separator className="my-1.5 h-px bg-border-hairline" />
                <Command.Group
                  heading="Aksi Cepat"
                  className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-text-muted"
                >
                  <Command.Item
                    value="buat subdomain baru create domain"
                    onSelect={() => runAndClose(() => navigate("/panel/domains?create=1"))}
                    className={PALETTE_ITEM_CLASS}
                  >
                    <Plus className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.5} />
                    <span>Buat Subdomain Baru</span>
                  </Command.Item>
                  <Command.Item
                    value="buat database baru create mariadb"
                    onSelect={() => runAndClose(() => navigate("/panel/databases?create=1"))}
                    className={PALETTE_ITEM_CLASS}
                  >
                    <Database className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.5} />
                    <span>Buat Database Baru</span>
                  </Command.Item>
                  <Command.Item
                    value="baca buka dokumentasi docs panduan"
                    onSelect={() => runAndClose(() => openExternal("/docs"))}
                    className={PALETTE_ITEM_CLASS}
                  >
                    <BookOpen className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.5} />
                    <span>Baca Dokumentasi</span>
                    <ArrowUpRight className="ml-auto h-3.5 w-3.5 text-text-muted" strokeWidth={1.5} />
                  </Command.Item>
                  <Command.Item
                    value="buka support faq bantuan"
                    onSelect={() => runAndClose(() => navigate("/panel/support"))}
                    className={PALETTE_ITEM_CLASS}
                  >
                    <LifeBuoy className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.5} />
                    <span>Buka Bantuan & FAQ</span>
                  </Command.Item>
                  {trimmedTerminalUrl ? (
                    <Command.Item
                      value="buka web terminal shell console"
                      onSelect={() => runAndClose(() => openExternal(trimmedTerminalUrl))}
                      className={PALETTE_ITEM_CLASS}
                    >
                      <Terminal className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.5} />
                      <span>Buka Web Terminal (Tab Baru)</span>
                      <ArrowUpRight className="ml-auto h-3.5 w-3.5 text-text-muted" strokeWidth={1.5} />
                    </Command.Item>
                  ) : null}
                </Command.Group>
              </>
            ) : sectionLabel === "Admin" ? (
              <>
                <Command.Separator className="my-1.5 h-px bg-border-hairline" />
                <Command.Group
                  heading="Aksi Cepat"
                  className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-text-muted"
                >
                  <Command.Item
                    value="tinjau akun menunggu pending users persetujuan"
                    onSelect={() => runAndClose(() => navigate("/admin/users?status=pending"))}
                    className={PALETTE_ITEM_CLASS}
                  >
                    <Users className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.5} />
                    <span>Tinjau Akun Menunggu</span>
                  </Command.Item>
                  <Command.Item
                    value="kelola paket hosting plans kuota"
                    onSelect={() => runAndClose(() => navigate("/admin/plans"))}
                    className={PALETTE_ITEM_CLASS}
                  >
                    <Layers className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.5} />
                    <span>Kelola Paket Hosting</span>
                  </Command.Item>
                  <Command.Item
                    value="edit pengumuman global announcement banner"
                    onSelect={() => runAndClose(() => navigate("/admin/resources#announcement"))}
                    className={PALETTE_ITEM_CLASS}
                  >
                    <Megaphone className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.5} />
                    <span>Edit Pengumuman Global</span>
                  </Command.Item>
                  <Command.Item
                    value="kesehatan sistem health monitor cpu ram disk layanan"
                    onSelect={() => runAndClose(() => navigate("/admin/system"))}
                    className={PALETTE_ITEM_CLASS}
                  >
                    <Activity className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.5} />
                    <span>Kesehatan Sistem</span>
                  </Command.Item>
                  <Command.Item
                    value="buka log audit logs riwayat keamanan"
                    onSelect={() => runAndClose(() => navigate("/admin/audit-logs"))}
                    className={PALETTE_ITEM_CLASS}
                  >
                    <ScrollText className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.5} />
                    <span>Buka Log Audit</span>
                  </Command.Item>
                </Command.Group>
              </>
            ) : null}

            <Command.Separator className="my-1.5 h-px bg-border-hairline" />

            <Command.Group
              heading="Akun & Preferensi"
              className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-text-muted"
            >
              {themeCommands.map((cmd) => {
                const Icon = cmd.icon;
                const active = theme === cmd.value;
                return (
                  <Command.Item
                    key={cmd.value}
                    value={`${cmd.label} appearance mode`}
                    onSelect={() => {
                      flushSync(() => onOpenChange(false));
                      setTheme(cmd.value);
                    }}
                    className={PALETTE_ITEM_CLASS}
                  >
                    <Icon className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.5} />
                    <span>{cmd.label}</span>
                    {active ? (
                      <Check className="ml-auto h-3.5 w-3.5 text-brand-accent" strokeWidth={1.5} />
                    ) : null}
                  </Command.Item>
                );
              })}

              {!disablePasswordChange ? (
                <Command.Item
                  value="change password security ubah"
                  onSelect={() => runAndClose(onOpenPasswordModal)}
                  className={PALETTE_ITEM_CLASS}
                >
                  <KeyRound className="h-4 w-4 shrink-0 text-text-secondary" strokeWidth={1.5} />
                  <span>Ubah Password</span>
                </Command.Item>
              ) : null}

              <Command.Item
                value="sign out logout keluar"
                onSelect={() => runAndClose(onSignOut)}
                className="flex cursor-pointer items-center gap-2.5 rounded-[8px] px-2.5 py-2.5 text-sm text-destructive outline-none transition-colors duration-100 data-[selected=true]:bg-destructive/10"
              >
                <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                <span>Keluar</span>
              </Command.Item>
            </Command.Group>
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
