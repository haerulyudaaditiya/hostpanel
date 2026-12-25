# HostPanel Design Spec - UI/UX Polish

> **Spesifikasi Historis (14 Desember 2026):** Dokumen ini disimpan sebagai arsip perencanaan awal. Sumber kebenaran aktif (`v1.3.2`) untuk token warna, komponen, Auth, Panel, dan Landing Page berada di `docs/DESIGN.md`.

Status: disepakati untuk diskusi dan pengerjaan panel lebih dulu, 14 Desember 2026.
Referensi: Gutsverse landing dan console, RunCloud. Diadaptasi, bukan disalin.
Arah: rasa dan kualitas sekelas referensi, identitas tetap HostPanel.

## 1. Intent

HostPanel adalah platform self-hosted shared hosting PHP untuk proyek kuliah/akademik
berbasis Ubuntu + LXD: user mendapat subdomain, kuota disk, database MariaDB,
file manager, ganti versi PHP, dan log, dengan approval admin. Panel adalah produknya,
landing adalah etalasenya. Karena itu urutan kerja: panel dulu, auth, lalu landing
memakai pratinjau panel asli.

Janji produk: hosting PHP yang bisa dikelola sendiri tanpa ribet server.
Kesan yang dituju: tenang, operasional, bisa diprediksi. Semua status terlihat,
satu aksi utama jelas di tiap tampilan.

## 2. Principles

1. Bukti, bukan klaim. Tampilkan domain aktif, versi PHP, kuota, status layanan.
2. Satu aksen, satu tombol terisi per tampilan.
3. Border hairline mengalahkan shadow. Shadow hanya untuk popover, drawer, modal.
4. Mono untuk data teknis: domain, nama database, path, kuota, harga, timestamp.
5. Densitas tepat: rapat di tabel, file manager, dan log; longgar di auth dan landing.
6. Status selalu teks berwarna semantik yang jelas (`StatusIndicator`, tanpa dot berkedip).
7. State lengkap: loading skeleton, empty state satu aksi, error dengan jalan keluar,
   kuota hampir habis, akun pending, domain suspended.
8. Light dan dark sama serius, bukan hasil membalik warna.
9. Bahasa Indonesia sederhana, istilah teknis tetap Inggris bila itu yang dicari user
   (Domains, Databases, Files, Logs).

## 3. Color tokens

Aksen: teal untuk panel dan status. Amber hanya untuk CTA utama landing.

### Dark, Charcoal Netral + Soft Mint

- `--canvas`: #0E1110
- `--sidebar`: #111413
- `--surface`: #151918
- `--surface-inset`: #111514
- `--surface-raised`: #1D2220
- `--surface-active`: #242A28 (nav aktif, tab aktif, segmented control aktif)
- `--border-hairline`: rgba(255, 255, 255, 0.07) (hover/fokus rgba(255, 255, 255, 0.14))
- `--text-primary`: #EFF3F1
- `--text-secondary`: #9AA6A1
- `--text-muted`: #7F8E88 (lolos WCAG AA di atas #151918 dan #1D2220)
- `--accent`: #74E3BE, teks di atasnya #081410
- `--accent-cta-landing`: #F5B83D, teks di atasnya #1A1206
- `--warning`: #E8A33D
- `--destructive`: #E55353, teks di atasnya #081410
- Nol shadow berat pada kartu di atas kanvas; gunakan `1px solid var(--border-hairline)`.

### Light

- `--canvas`: #F2F4F2
- `--sidebar`: #ECEFEC (border kanan `rgba(16, 26, 23, 0.07)`)
- `--surface`: #FFFFFF
- `--surface-inset`: #F4F6F4
- `--surface-active`: #E5EAE6
- `--border-hairline`: rgba(16, 26, 23, 0.08) (tepi kartu utama `rgba(16, 26, 23, 0.06)`)
- `--text-primary`: #101A17
- `--text-secondary`: #4B5853
- `--text-muted`: #5D6B65 (lolos WCAG AA di atas #FFFFFF, #F2F4F2, #F4F6F4, #ECEFEC)
- `--accent`: #236B58 (hover #1C5949), teks di atasnya #FFFFFF
- `--accent-cta-landing`: #F5B83D, teks di atasnya #1A1206
- `--warning`: #9A6214
- `--destructive`: #C62F36, teks di atasnya #FFFFFF
- `--shadow-surface`: `none` (flat hairline border pada kartu di kedua mode; shadow hanya pada `.surface-raised`).

Aturan: gradient hanya di hero overview dan landing. Artwork hanya di login dan
hero. Amber di panel hanya berarti peringatan, bukan brand.

## 4. Typography, radius, spacing

- Geist (`@fontsource-variable/geist`) untuk UI, angka kuota, harga, dan tanggal (`tabular-nums`). Judul halaman 28px semibold
  tracking rapat, judul kartu 15px, body 13-14px, caption 12px muted.
- Geist Mono (`@fontsource-variable/geist-mono`) khusus untuk domain, nama database, path, log, terminal, kode pemulihan, dan editor.
- Angka selalu tabular-nums.
- Radius: kontrol 10px, kartu/tabel 14px, panel besar/modal 16px, badge/status 6px.
- Padding kartu 20-24px. Padding konten panel 32px desktop, 16px mobile.
- Baris tabel rapat, target sentuh minimum 40px, tombol auth 46px.

## 5. Shell panel

- Sidebar tetap 244px desktop, bisa diciutkan jadi icon rail 56px,
  drawer di mobile.
- Navigasi berkelompok (hanya fitur hidup di backend):
  - Overview, berdiri sendiri
  - Hosting: Domains, Databases, Files, Terminal (opsional bila `web_terminal_url` aktif)
  - Monitor: Logs
  - Akun: Settings, Support, Dokumentasi
- Footer sidebar dipin: kartu paket aktif ringkas (tombol secondary)
  lalu baris akun.
- Topbar 56px: nama section kiri; pencarian Ctrl K, notifikasi, tema, akun kanan.
- Konten full width, tanpa max-w-6xl untuk halaman data.
- Command palette Ctrl K: lompat ke domain, database, file, dan halaman.
- Nav aktif: latar `var(--surface-active)` + teks `var(--text-primary)` (bukan warna mint solid).

Admin memakai shell yang sama, grupnya: Overview; Manajemen: Users, Plans,
Resources; Keamanan: Audit Logs, Dokumentasi.

## 6. Component inventory

Primitif yang harus distandarkan sebelum memoles halaman:

- Button: primary teal, secondary border transparan, ghost, destructive outline.
  Destructive terisi hanya di danger zone dan konfirmasi akhir.
- Input, textarea, select, label, helper text, error text.
- Card, stat strip berdivider, quota meter.
- `StatusIndicator`: teks berwarna semantik tanpa dot dan tanpa pill badge (Zero-Badge Policy). Aktif teal, pending amber,
  suspended/error merah, info biru, netral untuk metadata.
- Table: header muted, divider hairline, hover, angka mono rata kanan,
  menu overflow per baris, checkbox bulk, search kiri atas, filter kanan atas.
- Tabs dan segmented control untuk 2-4 opsi, menggantikan dropdown.
- Drawer kanan 460px untuk buat/edit, footer sticky Cancel dan aksi utama.
- Modal hanya untuk kredensial sekali tampil dan konfirmasi destruktif typed.
- Dropdown menu, popover, tooltip, toast dengan feedback copy.
- Skeleton loading, empty state ikon plus satu kalimat plus satu aksi.
- Focus ring teal selalu terlihat. Escape menutup overlay.

## 7. Page patterns, client panel

### Overview, halaman acuan

> Catatan sinkronisasi `v1.4.0`: `/panel` memakai first-run `WelcomeLaunchpadModal` (banner dither `hero-overview` + tombol header ringkas `Panduan (X/4)` saat langkah `< 4`), banner Mode Pemeliharaan, dan banner kuota `>= 85%` dengan tautan `Tingkatkan Paket` / `Kelola File`.

Hierarki: plan dulu, kesehatan kedua, detail ketiga.

- Baris atas: kartu hero plan dua pertiga (plan, sisa kuota, CTA kelola domain)
  dan kartu keamanan akun sepertiga (status SFTP, keamanan akun).
- Stat strip: disk dengan meter, domain, database.
- Baris status layanan: Container, Apache, MariaDB, SSH/SFTP, Web Terminal, Cloudflared,
  dengan teks status berwarna (`StatusIndicator`, tanpa dot).
- Signature dipertahankan: quota strip mono.

### Domains

> Catatan sinkronisasi `v1.5.0`: `/panel/domains/:id` menambahkan auto-deteksi stack (`Laravel`, `CodeIgniter 4`, `PHP Native`), kartu `Aksi Cepat Framework` yang menyesuaikan stack (dengan `<Modal>` konfirmasi migrasi dan `CopyButton`), preset Document Root aktif, serta pintasan ke `/panel/cron` (single topbar `<h1>`, `QuotaMeter`, jadwal WIB, dan modal output dengan `CopyButton`).

> Catatan sinkronisasi `v1.4.0`: pengelolaan domain dipindahkan ke workspace `/panel/domains/:id` dengan tab underline URL-synced (`Pengaturan`, `Git Deploy`, `Environment (.env)`), deep link ke File Manager/Log Situs, Composer preset (`composer_install`), editor `.env` (Form/Text + masking rahasia), dan halaman 503 Maintenance pixel-dither (`Alias /.hostpanel-503.html`).

Pola tabel API Keys referensi: search, status teks berwarna aktif/pending/suspended,
domain mono, document root, kuota, tanggal dibuat, menu overflow, dan modal `Ekstensi PHP Aktif`.
PHP version segmented switcher 8.2 | 8.3 | 8.4 inline di baris, optimistic
update dengan rollback bila gagal. Buat subdomain lewat drawer kanan.
Hapus dengan delete_files memakai typed confirmation.

### Databases

Tabel sama: nama database dan user mono, ukuran, tanggal, status, menu overflow
untuk reset password dan hapus. Buat database lewat drawer. Kredensial tampil
sekali dalam modal mono dengan tombol copy dan peringatan simpan sekarang,
tidak pernah toast saja. Link phpMyAdmin sebagai aksi sekunder.

### Files

Layout dua pane: rail pohon folder kiri, daftar file atau editor kanan,
toolbar sticky, bulk action bar muncul saat ada seleksi, drag-drop zone jelas,
upload ZIP dan extract dengan progres, editor CodeMirror 6 dengan line number dan
status bar. Empty folder memakai pola empty state standar.

### Logs

Toolbar pencarian dan tombol refresh / bersihkan log. Tampilan monospace
untuk 50 baris terakhir `error.log` (Apache + PHP-FPM), highlight baris error,
dan empty state saat log kosong.

### Settings, Support & Terminal

> Catatan sinkronisasi `v1.5.0`: bagian `Keamanan & Akses` memakai komponen bersama `TwoFactorSection` untuk 2FA TOTP opsional klien (termasuk akun OAuth tanpa password lokal) dan proteksi Mode Bantuan Admin.

> Catatan sinkronisasi `v1.4.0`: kartu `Akun Terhubung` menyatukan koneksi Google OAuth, GitHub SSO, dan GitHub App granular repo access dengan konfirmasi `<Modal>` untuk pemutusan koneksi.

Settings un-boxed: profil, keamanan password/Google OAuth, keluar dari semua
perangkat, segmented tema Light/Dark/System, serta kartu kontak bantuan admin
bila `SUPPORT_WHATSAPP_URL` / `SUPPORT_EMAIL` dikonfigurasi di `.env`.
Terminal menampilkan iframe `ttyd` saat `WEB_TERMINAL_URL` aktif dan empty state
yang jelas saat belum dikonfigurasi.

## 8. Page patterns, admin

> Catatan sinkronisasi `v1.5.0`: `/admin/users` menyediakan aksi darurat `Reset 2FA` untuk akun klien yang terkunci.

- Overview: kesehatan 5 layanan + container (`ServiceStatus`),
  CPU/RAM/disk host, hitungan user onboarding/pending/active/suspended, editor announcement.
- Users: tabel padat, filter status (`all`/`onboarding`/`pending`/`active`/`suspended`),
  approve/suspend/ubah plan/reset password/impersonate lewat menu overflow atau drawer,
  hapus user typed confirmation, password sekali tampil modal.
- Plans: kartu paket (`Starter Mahasiswa`, `Bisnis UMKM`), edit lewat drawer,
  batas upload maksimum 95 MB dijelaskan di helper text.
- Resources: daftar global domain dan database.
- Audit Logs: tabel mono rapat, filter pencarian dan paginasi.

## 9. Auth, setelah panel

Split screen tanpa card. Panel kiri janji produk dan chip stack PHP 8.2-8.4,
MariaDB, WordPress, Laravel, CodeIgniter, dengan artwork sendiri.
Panel kanan kolom 400px: judul fungsional, subcopy penenang keberatan,
form hairline 46px, satu tombol primary teal, legal line di bawah.
Subcopy register menjelaskan approval admin dan estimasi waktunya.
Pending page menampilkan status, plan terpilih, dan langkah berikutnya,
bukan halaman mati.

## 10. Landing, terakhir

> Catatan sinkronisasi `v1.3.2`: implementasi aktif di `main` menggunakan satu aksen emerald (`#1D6F5A` light / `#74E3BE` dark), nol status dot, dan urutan 6 section: `Hero` (4-item Trust Strip + `HeroPanelPreview` 4 tab) -> `Paket` (`#paket`) -> `Cara Kerja` (`#cara-kerja`) -> `Arsitektur` (`#arsitektur`) -> `Teknologi` (`#stack`) -> `FAQ & CTA` (`#faq`). Rincian aktif ada di `docs/DESIGN.md`.

Struktur jelas dengan bukti UI HostPanel asli (nada layanan kampus/proyek kuliah,
tanpa klaim komersial, SLA 24/7, atau fitur non-operasional).

1. Header sticky: Fitur, Paket, Dokumentasi, Masuk, CTA amber Mulai Hosting.
2. Hero gelap: janji satu kalimat, CTA amber, tiga reassurance centang yang
   benar secara operasional, live HTML UI preview frame berisi domain aktif,
   PHP switcher (`8.2 | 8.3 | 8.4`), quota meter, status `200 OK`.
3. Trust strip lokal: PHP 8.2–8.4, MariaDB, Apache2, serta framework populer
   (Native PHP, Laravel, CodeIgniter, WordPress).
4. Kartu modul: Subdomain, MariaDB, File Manager, Ganti Versi PHP,
   Kuota dan Usage, Log Error, berisi mini UI asli.
5. Before/after: cara manual versus HostPanel.
6. Paket dari `/api/public/plans` (`Starter Mahasiswa`, `Bisnis UMKM`) tampil di
   homepage sebagai receipt card lengkap dengan kuota domain, database, disk, dan upload.
7. Alur deploy XAMPP & approval admin dalam tiga langkah jelas.
8. FAQ faktual: ekstensi PHP, SFTP/File Manager, Web Terminal opsional, migrasi XAMPP,
   perhitungan kuota, dan kontak bantuan admin.
9. CTA penutup mengulang tawaran hero, footer gelap bertaut ke `/docs`, `/docs/terms`, `/docs/privacy`.

Tidak ditiru: logo dan artwork referensi, ranking publik, logo provider AI,
klaim SLA 24/7 atau billing otomatis yang tidak operasional, angka tanpa konteks,
testimoni palsu.

## 11. Quota and status rules

- 70% kuota: beri konteks sisa.
- 90%: peringatan amber dengan jalan keluar, misalnya upgrade atau hapus file besar.
- 100%: jelaskan apa yang berhenti dan apa yang harus dilakukan.
- Status akun: pending amber, active teal, suspended merah.
- Status domain: aktif teal, pending amber, suspended merah.
- Layanan: operasional teal, degraded amber, down merah.

## 12. Responsive and accessibility

- Desktop multi-kolom, bukan satu kolom panjang.
- Mobile: sidebar drawer, tabel scroll horizontal dengan kolom identifier tetap
  terlihat, drawer jadi full width, target sentuh minimum 40px.
- Kontras teks memenuhi WCAG AA di kedua tema.
- Focus ring terlihat, navigasi keyboard untuk menu, drawer, dan palette.
- Reduced motion dihormati. Animasi hanya menjawab aksi user.

## 13. Work sequence

1. Spec ini disepakati.
2. Fondasi: token warna dan primitif komponen.
3. Shell dan client overview sebagai halaman acuan.
4. Domains, lalu Databases.
5. Logs, lalu Files.
6. Admin: overview, users, plans, resources, audit logs.
7. Auth: login, register, pending.
8. Landing memakai screenshot panel asli.
9. QA dark/light, mobile, dan alur demo dua menit:
   register, approve admin, buat subdomain, ganti versi PHP, upload file,
   buat database, lihat log.

## 14. Acceptance checklist

- Tidak ada warna, radius, atau gaya tabel acak di luar token dan primitif.
- Satu tombol primary terisi per tampilan.
- Semua halaman punya loading, empty, dan error state.
- Screenshot overview layak dipakai di landing tanpa diubah.
- Alur demo dua menit berjalan tanpa penjelasan tambahan.
- Dark dan light sama rapi, mobile tidak rusak.
- Tidak ada aset, logo, copy, atau klaim milik referensi.
