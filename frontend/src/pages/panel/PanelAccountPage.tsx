import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { QuotaMeter, quotaPercent, quotaTone } from "@/components/ui/quota-meter";
import { SkeletonCard } from "@/components/ui/skeleton";
import { api, formatIDR, type PanelOverview } from "@/lib/api";
import { cn } from "@/lib/utils";

function useOverview() {
  const [overview, setOverview] = useState<PanelOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    api
      .panelOverview()
      .then((data) => {
        if (!cancelled) setOverview(data);
      })
      .catch(() => {
        if (!cancelled) setError("Gagal memuat data plan. Coba muat ulang halaman.");
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return { overview, error };
}

function PageShell({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-[28px] font-semibold tracking-tight text-text-primary">{title}</h2>
        <p className="mt-1 text-sm text-text-secondary">{description}</p>
      </div>
      {children}
    </div>
  );
}

function QuotaRow({ label, used, max, unit }: { label: string; used: number; max: number; unit: string }) {
  const percent = quotaPercent(used, max);
  const tone = quotaTone(percent);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-text-secondary">{label}</span>
        <span className="font-mono text-xs tabular-nums text-text-primary">
          {used} / {max} {unit} <span className={tone.text}>({percent.toFixed(0)}%)</span>
        </span>
      </div>
      <QuotaMeter used={used} max={max} label={label} className="mt-2" />
      {percent >= 100 ? (
        <p className="mt-1.5 text-xs text-status-suspended">
          Kuota penuh. Hapus file atau database yang tidak dipakai, atau naikkan plan.
        </p>
      ) : percent >= 90 ? (
        <p className="mt-1.5 text-xs text-status-pending">
          Hampir penuh. Sisa {Math.max(0, max - used)} {unit}.
        </p>
      ) : null}
    </div>
  );
}

export function PanelUsagePage() {
  const { overview, error } = useOverview();
  return (
    <PageShell title="Usage" description="Pemakaian kuota plan kamu saat ini.">
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {!overview && !error ? <SkeletonCard className="h-56" /> : null}
      {overview ? (
        <Card>
          <CardHeader>
            <CardTitle>Kuota {overview.plan.name}</CardTitle>
            <CardDescription>Angka langsung dari akunmu, bukan estimasi.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <QuotaRow label="Disk" used={Math.round(overview.disk_used_mb)} max={overview.plan.disk_quota_mb} unit="MB" />
            <QuotaRow label="Domains" used={overview.domains_count} max={overview.plan.max_domains} unit="domain" />
            <QuotaRow label="Databases" used={overview.databases_count} max={overview.plan.max_databases} unit="database" />
          </CardContent>
        </Card>
      ) : null}
    </PageShell>
  );
}

export function PanelPlanPage() {
  const { overview, error } = useOverview();
  return (
    <PageShell title="Plan & Billing" description="Plan aktif dan batas kuotanya.">
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {!overview && !error ? <SkeletonCard className="h-56" /> : null}
      {overview ? (
        <Card className="max-w-xl">
          <CardHeader>
            <div className="flex items-center gap-2">
              <CardTitle>{overview.plan.name}</CardTitle>
              <Badge tone="active">Aktif</Badge>
            </div>
            <CardDescription>
              <span className="font-mono tabular-nums">{formatIDR(overview.plan.price_idr)}</span>
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y divide-border-hairline text-sm">
              {[
                ["Disk", `${overview.plan.disk_quota_mb} MB`],
                ["Subdomain", `${overview.plan.max_domains}`],
                ["Database MariaDB", `${overview.plan.max_databases}`],
                ["Maksimum upload", `${overview.plan.max_upload_mb} MB`],
                ["Domain dasar", overview.base_domain],
              ].map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-3 py-2.5">
                  <dt className="text-text-secondary">{label}</dt>
                  <dd className="font-mono tabular-nums text-text-primary">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 text-xs text-text-muted">
              Perpanjangan dan perubahan plan dilakukan lewat admin. Riwayat pembayaran belum
              tersedia di panel.
            </p>
          </CardContent>
        </Card>
      ) : null}
    </PageShell>
  );
}

export function PanelSettingsPage() {
  return (
    <PageShell title="Settings" description="Pengaturan akun dan tampilan panel.">
      <div className="divide-y divide-border-hairline border-y border-border-hairline">
        <div className="flex flex-wrap items-center justify-between gap-3 py-5">
          <div>
            <h3 className="text-[15px] font-semibold text-text-primary">Tema</h3>
            <p className="mt-0.5 text-sm text-text-secondary">
              Ganti light, dark, atau system lewat tombol tema di topbar.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 py-5">
          <div>
            <h3 className="text-[15px] font-semibold text-text-primary">Password</h3>
            <p className="mt-0.5 text-sm text-text-secondary">
              Ganti password lewat menu akun di kanan atas.
            </p>
          </div>
        </div>
      </div>
    </PageShell>
  );
}

export function PanelSupportPage() {
  return (
    <PageShell title="Support" description="Bantuan untuk akun hosting kamu.">
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle>Sebelum menghubungi admin</CardTitle>
          <CardDescription>
            Cek error log dan pemakaian kuota dulu, dua hal itu penyebab paling umum website
            bermasalah.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Link to="/panel/logs">
            <Button type="button" size="sm">Lihat Error Log</Button>
          </Link>
          <Link to="/panel/usage">
            <Button type="button" variant="secondary" size="sm">Lihat Usage</Button>
          </Link>
        </CardContent>
      </Card>
      <p className={cn("text-xs text-text-muted")}>
        Kanal support resmi belum dikonfigurasi di panel ini.
      </p>
    </PageShell>
  );
}
