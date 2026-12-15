# HostPanel Design Spec — UI/UX Polish

Status: disepakati untuk diskusi dan pengerjaan panel lebih dulu, 14 Desember 2026.
Referensi: Gutsverse landing dan console, RunCloud. Diadaptasi, bukan disalin.
Arah: rasa dan kualitas sekelas referensi, identitas tetap HostPanel.

## 1. Intent

HostPanel adalah layanan hosting PHP berbayar plan IDR: user mendapat subdomain,
kuota disk, database MariaDB, file manager, ganti versi PHP, dan log, dengan
approval admin. Panel adalah produknya, landing adalah brosurnya. Karena itu
urutan kerja: panel dulu, auth, lalu landing memakai screenshot panel asli.

Janji produk: hosting PHP yang bisa dikelola sendiri tanpa ribet server.
Kesan yang dituju: tenang, operasional, bisa diprediksi. Semua status terlihat,
satu aksi utama jelas di tiap tampilan.

## 2. Principles

1. Bukti, bukan klaim. Tampilkan domain aktif, versi PHP, kuota, status layanan.
2. Satu aksen, satu tombol terisi per tampilan.
3. Border hairline mengalahkan shadow. Shadow hanya untuk popover, drawer, modal.
4. Mono untuk data teknis: domain, nama database, path, kuota, harga, timestamp.
5. Densitas tepat: rapat di tabel, file manager, dan log; longgar di auth dan landing.
6. Status selalu dot plus teks, tidak pernah warna saja.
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
- `--shadow-surface`: `0 1px 2px rgba(16, 24, 20, 0.04), 0 6px 20px -6px rgba(16, 24, 20, 0.06)` (ambient elevation khusus Light Mode; tetap `none` di Dark Mode).

Aturan: gradient hanya di hero overview dan landing. Artwork hanya di login dan
hero. Amber di panel hanya berarti peringatan, bukan brand.

## 4. Typography, radius, spacing

- Sans grotesque (Inter/Geist style) untuk UI. Judul halaman 28px semibold
  tracking rapat, judul kartu 15px, body 13-14px, caption 12px muted.
- JetBrains Mono untuk identifier, angka kuota, harga, path, log, dan micro-label
  uppercase dengan letter-spacing.
- Angka selalu tabular-nums.
- Radius: kontrol 8-10px, kartu 12-16px, panel besar/modal 16px, chip dan pill full.
- Padding kartu 20-24px. Padding konten panel 32px desktop, 16px mobile.
- Baris tabel rapat, target sentuh minimum 40px, tombol auth 46px.

## 5. Shell panel

- Sidebar tetap 244px desktop, bisa diciutkan jadi icon rail 56px,
  drawer di mobile.
- Navigasi berkelompok (hanya fitur hidup di backend):
  - Overview, berdiri sendiri
  - Hosting: Domains, Databases, Files
  - Monitor: Logs
  - Akun: Settings
- Footer sidebar dipin: kartu paket aktif ringkas (tombol secondary)
  lalu baris akun.
- Topbar 56px: nama section kiri; pencarian Ctrl K, indikator WIB/API, tema, akun kanan.
- Konten full width, tanpa max-w-6xl untuk halaman data.
- Command palette Ctrl K: lompat ke domain, database, file, dan halaman.
- Nav aktif: latar `var(--surface-active)` + teks `var(--text-primary)` (bukan warna mint solid).

Admin memakai shell yang sama, grupnya: Overview; KELOLA: Users, Plans,
Resources; MONITOR: Audit Logs, Status Layanan; AKUN: Settings, Support.

## 6. Component inventory

Primitif yang harus distandarkan sebelum memoles halaman:

- Button: primary teal, secondary border transparan, ghost, destructive outline.
  Destructive terisi hanya di danger zone dan konfirmasi akhir.
- Input, textarea, select, label, helper text, error text.
- Card, stat strip berdivider, quota meter.
- Badge/status pill: tint transparan, dot, teks. Aktif teal, pending amber,
  suspended/error merah, netral untuk metadata.
- Table: header muted, divider hairline, hover, angka mono rata kanan,
  menu overflow per baris, checkbox bulk, search kiri atas, filter kanan atas.
- Tabs dan segmented control untuk 2-4 opsi, menggantikan dropdown.
- Drawer kanan 460px untuk buat/edit, footer sticky Cancel dan aksi utama.
- Modal hanya untuk kredensial sekali tampil dan konfirmasi destruktif typed.
- Dropdown menu, popover, tooltip, toast dengan feedback copy.
- Skeleton loading, empty state ikon plus satu kalimat plus satu aksi.
- Chart batang datar teal, bagian error merah, segmented 7/14/30 hari,
  tooltip gelap, strip tick uptime untuk status layanan.
- Focus ring teal selalu terlihat. Escape menutup overlay.

## 7. Page patterns, client panel

### Overview, halaman acuan

Hierarki: plan dulu, kesehatan kedua, detail ketiga.

- Baris atas: kartu hero plan dua pertiga (plan, masa aktif, sisa disk,
  CTA perpanjang, sekunder riwayat) dan kartu keamanan akun sepertiga
  (status SFTP, password terakhir diubah).
- Stat strip empat sel: disk dengan meter, domain, database, bandwidth.
- Grafik aktivitas/bandwidth 7/14/30 hari.
- Usage per domain: baris berperingkat dengan progress bar.
- Baris status layanan: Apache, MariaDB, PHP, dengan dot dan label.
- Signature dipertahankan: quota strip mono.

### Domains

Pola tabel API Keys referensi: search, pill status aktif/pending/suspended,
domain mono, document root, kuota, tanggal dibuat, menu overflow.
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
upload ZIP dan extract dengan progres, editor mono dengan line number dan
status bar. Empty folder memakai pola empty state standar.

### Logs

Toolbar filter rentang waktu, status, domain, pencarian. Tabel mono,
pill kode status, pause live tail, highlight baris error. Empty state dengan
aksi memperlebar rentang waktu.

### Plan & Billing, Settings, Support

Plan sebagai receipt card: harga IDR, kuota, masa aktif, harga perpanjangan,
perilaku saat kuota habis. Riwayat pembayaran tabel pill status.
Settings un-boxed: label dan deskripsi kiri, kontrol kanan, toggle langsung
berlaku, segmented tema Light/Dark/System, danger zone dikarantina di bawah.

## 8. Page patterns, admin

- Overview: kesehatan layanan pola status page, strip tick uptime per layanan,
  CPU/RAM/disk host, hitungan user pending/active/suspended.
- Users: tabel padat, filter status, approve/suspend/ubah plan/reset password
  lewat drawer atau menu overflow, hapus user typed confirmation,
  password sekali tampil modal.
- Plans: receipt card per plan, edit lewat drawer, batas upload maksimum 95 MB
  dijelaskan di helper text.
- Resources: daftar global domain dan database, editor announcement.
- Audit Logs: tabel mono rapat, filter aktor dan aksi, ekspor.

## 9. Auth, setelah panel

Split screen tanpa card. Panel kiri janji produk dan chip stack PHP 8.2-8.4,
MariaDB, WordPress, Laravel, CodeIgniter, dengan artwork sendiri.
Panel kanan kolom 400px: judul fungsional, subcopy penenang keberatan,
form hairline 46px, satu tombol primary teal, legal line di bawah.
Subcopy register menjelaskan approval admin dan estimasi waktunya.
Pending page menampilkan status, plan terpilih, dan langkah berikutnya,
bukan halaman mati.

## 10. Landing, terakhir

Struktur jualan RunCloud, bukti visual Gutsverse, screenshot HostPanel asli.

1. Header sticky: Fitur, Harga, FAQ, Masuk, CTA amber Mulai hosting.
2. Hero gelap: janji satu kalimat, CTA amber, tiga reassurance centang yang
   benar secara operasional, panel bukti berisi domain aktif, PHP switcher,
   quota meter, status 200 OK.
3. Trust strip lokal: framework dan versi PHP didukung, lokasi server,
   metode pembayaran yang benar-benar tersedia.
4. Kartu modul: Subdomain, MariaDB, File Manager, Ganti Versi PHP,
   Kuota dan Usage, Log Error, berisi mini UI asli.
5. Before/after: cara manual versus HostPanel.
6. Harga IDR tampil di homepage sebagai receipt card, termasuk kuota,
   harga perpanjangan, dan perilaku kuota habis.
7. Alur approval tiga langkah dengan estimasi waktu.
8. FAQ: lokasi server, ekstensi PHP, cron/SSH, backup, migrasi, support,
   pembayaran, perhitungan kuota.
9. CTA penutup mengulang tawaran hero, footer gelap.

Tidak ditiru: logo dan artwork referensi, ranking publik, logo provider AI,
klaim failover atau trial yang tidak operasional, angka tanpa konteks,
testimoni yang bukan milik sendiri.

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
