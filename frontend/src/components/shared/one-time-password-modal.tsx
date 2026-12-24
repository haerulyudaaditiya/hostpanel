import { AlertTriangle } from "lucide-react";
import { CopyButton } from "@/components/shared/copy-button";
import { Modal } from "@/components/shared/modal";
import { Button } from "@/components/ui/button";

export interface OneTimeExtraField {
  label: string;
  value: string;
  copyable?: boolean;
}

interface OneTimePasswordModalProps {
  open: boolean;
  title: string;
  description: string;
  usernameLabel?: string;
  username?: string;
  extraFields?: OneTimeExtraField[];
  passwordLabel?: string;
  password: string;
  copySnippet?: {
    value: string;
    label: string;
    copiedMessage: string;
  };
  note?: string;
  onAcknowledge: () => void;
}

export function OneTimePasswordModal({
  open,
  title,
  description,
  usernameLabel = "Username",
  username,
  extraFields,
  passwordLabel = "Password Sekali Tampil",
  password,
  copySnippet,
  note,
  onAcknowledge,
}: OneTimePasswordModalProps) {
  return (
    <Modal
      open={open}
      onClose={onAcknowledge}
      title={title}
      description={description}
      dismissible={false}
      maxWidthClass="max-w-lg"
    >
      <div className="min-w-0 space-y-4 overflow-x-hidden">
        <div className="flex items-start gap-2.5 rounded-md border border-status-pending/35 bg-status-pending/10 px-3.5 py-3 text-xs text-text-primary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-pending" strokeWidth={1.5} />
          <p>
            Password ini hanya tampil sekali dan tidak dapat dilihat lagi. Simpan sekarang sebelum menutup jendela ini.
          </p>
        </div>

        {username ? (
          <div className="min-w-0">
            <p className="text-xs font-medium text-text-secondary">{usernameLabel}</p>
            <div className="mt-1.5 flex min-w-0 items-center gap-2">
              <div className="min-w-0 flex-1 rounded-md border border-border-hairline bg-surface-inset px-3 py-2 font-mono text-sm text-text-primary select-all break-all">
                {username}
              </div>
              <CopyButton value={username} copiedMessage={`${usernameLabel} disalin`} className="shrink-0" />
            </div>
          </div>
        ) : null}

        {extraFields?.map((field) => (
          <div key={field.label} className="min-w-0">
            <p className="text-xs font-medium text-text-secondary">{field.label}</p>
            <div className="mt-1.5 flex min-w-0 items-center gap-2">
              <div className="min-w-0 flex-1 rounded-md border border-border-hairline bg-surface-inset px-3 py-2 font-mono text-sm text-text-primary select-all break-all">
                {field.value}
              </div>
              {field.copyable ? (
                <CopyButton value={field.value} copiedMessage={`${field.label} disalin`} className="shrink-0" />
              ) : null}
            </div>
          </div>
        ))}

        <div className="min-w-0">
          <p className="text-xs font-medium text-text-secondary">{passwordLabel}</p>
          <div className="mt-1.5 flex min-w-0 items-center gap-2">
            <div className="min-w-0 flex-1 rounded-md border border-border-hairline bg-surface-inset px-3 py-2 font-mono text-sm text-text-primary select-all break-all">
              {password}
            </div>
            <CopyButton value={password} copiedMessage="Password disalin" className="shrink-0" />
          </div>
        </div>

        {note ? <p className="text-xs text-text-muted">{note}</p> : null}

        <div
          className={
            copySnippet
              ? "flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end"
              : "flex justify-end pt-2"
          }
        >
          {copySnippet ? (
            <CopyButton
              value={copySnippet.value}
              label={copySnippet.label}
              copiedMessage={copySnippet.copiedMessage}
              variant="secondary"
              size="default"
              className="h-11 w-full sm:h-9 sm:w-auto"
            />
          ) : null}
          <Button type="button" onClick={onAcknowledge} className="h-11 w-full sm:h-9 sm:w-auto">
            Saya sudah menyimpan password ini
          </Button>
        </div>
      </div>
    </Modal>
  );
}
