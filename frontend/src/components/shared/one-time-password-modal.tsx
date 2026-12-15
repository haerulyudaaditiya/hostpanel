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
  passwordLabel = "One-Time Password",
  password,
  note,
  onAcknowledge,
}: OneTimePasswordModalProps) {
  return (
    <Modal open={open} onClose={onAcknowledge} title={title} description={description} dismissible={false}>
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-md border border-status-pending/35 bg-status-pending/10 px-3.5 py-3 text-xs text-text-primary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-pending" strokeWidth={1.5} />
          <p>
            Kredensial ini hanya ditampilkan sekali dan tidak disimpan dalam teks biasa. Simpan sekarang sebelum menutup dialog ini.
          </p>
        </div>

        {username ? (
          <div>
            <p className="text-xs font-medium text-text-secondary">{usernameLabel}</p>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="min-w-0 flex-1 rounded-md border border-border-hairline bg-surface-inset px-3 py-2 font-mono text-sm text-text-primary select-all break-all">
                {username}
              </div>
              <CopyButton value={username} copiedMessage={`${usernameLabel} disalin`} />
            </div>
          </div>
        ) : null}

        {extraFields?.map((field) => (
          <div key={field.label}>
            <p className="text-xs font-medium text-text-secondary">{field.label}</p>
            <div className="mt-1.5 flex items-center gap-2">
              <div className="min-w-0 flex-1 rounded-md border border-border-hairline bg-surface-inset px-3 py-2 font-mono text-sm text-text-primary select-all break-all">
                {field.value}
              </div>
              {field.copyable ? (
                <CopyButton value={field.value} copiedMessage={`${field.label} disalin`} />
              ) : null}
            </div>
          </div>
        ))}

        <div>
          <p className="text-xs font-medium text-text-secondary">{passwordLabel}</p>
          <div className="mt-1.5 flex items-center gap-2">
            <div className="min-w-0 flex-1 rounded-md border border-border-hairline bg-surface-inset px-3 py-2 font-mono text-sm text-text-primary select-all break-all">
              {password}
            </div>
            <CopyButton value={password} copiedMessage="Password disalin" />
          </div>
        </div>

        {note ? <p className="text-xs text-text-muted">{note}</p> : null}

        <div className="flex justify-end pt-2">
          <Button type="button" onClick={onAcknowledge}>
            Saya sudah menyimpan password ini
          </Button>
        </div>
      </div>
    </Modal>
  );
}
