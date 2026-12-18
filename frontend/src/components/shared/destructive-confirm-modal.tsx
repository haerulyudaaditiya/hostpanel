import { AlertTriangle } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Modal } from "@/components/shared/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface DestructiveConfirmModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  targetLabel: string;
  targetValue: string;
  confirmLabel?: string;
  submitting?: boolean;
  error?: string | null;
  onConfirm: () => Promise<void> | void;
}

export function DestructiveConfirmModal({
  open,
  onClose,
  title,
  description,
  targetLabel,
  targetValue,
  confirmLabel = "Hapus",
  submitting = false,
  error,
  onConfirm,
}: DestructiveConfirmModalProps) {
  const [typed, setTyped] = useState("");
  const inputId = useId();

  useEffect(() => {
    if (open) {
      setTyped("");
    }
  }, [open, targetValue]);

  const matches = typed === targetValue && targetValue !== "";

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!matches || submitting) {
      return;
    }
    void onConfirm();
  }

  return (
    <Modal open={open} onClose={onClose} title={title} description={description} dismissible={!submitting}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-md border border-destructive/30 bg-destructive/8 px-3.5 py-3 text-xs text-text-primary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" strokeWidth={1.5} />
          <p>
            Ketik <span className="font-mono font-semibold select-all">{targetValue}</span> untuk mengonfirmasi penghapusan permanen.
          </p>
        </div>

        <div>
          <Label htmlFor={inputId}>Konfirmasi {targetLabel}</Label>
          <Input
            id={inputId}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            placeholder={targetValue}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            disabled={submitting}
            className="mt-1.5 font-mono"
            autoFocus
          />
        </div>

        {error ? (
          <p role="alert" className="text-xs font-medium text-destructive">
            {error}
          </p>
        ) : null}

        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            Batal
          </Button>
          <Button type="submit" variant="destructive" loading={submitting} disabled={!matches || submitting}>
            {submitting ? "Menghapus..." : confirmLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
