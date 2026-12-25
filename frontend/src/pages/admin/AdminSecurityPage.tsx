import { useState } from "react";
import { ChangePasswordModal } from "@/components/shared/change-password-modal";
import { TwoFactorSection } from "@/components/shared/two-factor-section";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";

export function AdminSecurityPage() {
  const { user } = useAuth();
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);

  return (
    <div className="space-y-5">
      <TwoFactorSection
        variant="card"
        description="Tambahkan verifikasi kode 6 digit dari aplikasi autentikator saat masuk ke panel admin."
      />

      <section className="surface-card rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-text-primary">
              Password Akun
            </h3>
            <p className="text-xs text-text-secondary">
              Akun: <span className="font-mono text-text-primary">{user?.email ?? "-"}</span>
            </p>
          </div>
          <Button type="button" variant="secondary" onClick={() => setPasswordModalOpen(true)}>
            Ubah Password
          </Button>
        </div>
      </section>

      <ChangePasswordModal
        open={passwordModalOpen}
        onClose={() => setPasswordModalOpen(false)}
      />
    </div>
  );
}
