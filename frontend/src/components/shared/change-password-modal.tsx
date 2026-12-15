import { useEffect, useId, useState, type FormEvent } from "react";
import { Modal } from "@/components/shared/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { ApiError, api } from "@/lib/api";

interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
}

export function ChangePasswordModal({ open, onClose }: ChangePasswordModalProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const currentId = useId();
  const newId = useId();
  const confirmId = useId();

  useEffect(() => {
    if (open) {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setError(null);
      setSaved(false);
    }
  }, [open]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSaved(false);

    if (newPassword.length < 8) {
      setError("Password baru minimal 8 karakter.");
      return;
    }
    if (new TextEncoder().encode(newPassword).length > 72) {
      setError("Password baru maksimal 72 byte.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Konfirmasi password baru tidak cocok.");
      return;
    }

    setSubmitting(true);
    try {
      await api.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setSaved(true);
      toast.success("Password berhasil diperbarui");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Gagal memperbarui password.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Ubah Password"
      description="Perbarui password login panel Anda. Sesi aktif pada perangkat lain akan dicabut."
      dismissible={!submitting}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <Label htmlFor={currentId}>Password Saat Ini</Label>
          <Input
            id={currentId}
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            autoComplete="current-password"
            required
            disabled={submitting}
            className="mt-1.5"
            autoFocus
          />
        </div>

        <div>
          <Label htmlFor={newId}>Password Baru</Label>
          <Input
            id={newId}
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            autoComplete="new-password"
            required
            disabled={submitting}
            className="mt-1.5"
          />
        </div>

        <div>
          <Label htmlFor={confirmId}>Konfirmasi Password Baru</Label>
          <Input
            id={confirmId}
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            required
            disabled={submitting}
            className="mt-1.5"
          />
        </div>

        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}

        {saved ? (
          <p className="text-xs text-status-active">Password berhasil diperbarui dan sesi saat ini disegarkan.</p>
        ) : null}

        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            {saved ? "Tutup" : "Batal"}
          </Button>
          <Button type="submit" loading={submitting}>
            {submitting ? "Menyimpan..." : "Simpan Password"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
