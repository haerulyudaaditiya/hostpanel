import { useEffect, useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { PasswordStrength } from "@/components/auth/password-strength";
import { Modal } from "@/components/shared/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
}

export function ChangePasswordModal({ open, onClose }: ChangePasswordModalProps) {
  const { user, refresh } = useAuth();
  const hasPassword = user?.has_password ?? true;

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
      setError("Password baru terlalu panjang.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Konfirmasi password baru tidak cocok.");
      return;
    }

    setSubmitting(true);
    try {
      await api.changePassword(
        hasPassword
          ? { current_password: currentPassword, new_password: newPassword }
          : { new_password: newPassword },
      );
      await refresh();
      setSaved(true);
      toast.success(hasPassword ? "Password berhasil diperbarui" : "Password berhasil diatur");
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
      title={hasPassword ? "Ubah Password" : "Atur Password"}
      description={
        hasPassword
          ? "Perbarui password login panel Anda. Sesi aktif pada perangkat lain akan dicabut."
          : "Tambahkan password lokal agar akun Google Anda juga dapat masuk dengan email dan password."
      }
      dismissible={!submitting}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {hasPassword ? (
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
        ) : null}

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
            autoFocus={!hasPassword}
          />
          <PasswordStrength password={newPassword} />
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
          <p role="status" className="text-xs text-status-active">
            {hasPassword
              ? "Password berhasil diperbarui dan sesi login Anda tetap aktif."
              : "Password lokal berhasil diatur dan sesi login Anda tetap aktif."}
          </p>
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
