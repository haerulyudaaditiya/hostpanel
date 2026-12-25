export type DocGroup =
  | "MULAI CEPAT"
  | "HOSTING & RUNTIME"
  | "DATABASE & AKSES"
  | "OPERASIONAL"
  | "LEGAL";

export const DOCS_GROUP_ORDER: readonly DocGroup[] = [
  "MULAI CEPAT",
  "HOSTING & RUNTIME",
  "DATABASE & AKSES",
  "OPERASIONAL",
  "LEGAL",
];

export interface DocsRuntimeContext {
  baseDomain: string;
  username: string;
  phpVersions: readonly string[];
  maxUploadMb: number | null;
  sftpEnabled: boolean;
  sftpHost: string;
  sftpPort: number;
  sftpUsername: string;
  webTerminalUrl: string;
  pmaUrl: string;
}

export interface DocConfigItem {
  badge: string;
  badgeTone?: "teal" | "neutral";
  prefix?: string;
  value: string;
  copyValue?: string;
}

export type DocBlock =
  | { type: "p"; text: string }
  | { type: "config-stack"; items: readonly DocConfigItem[] }
  | { type: "table"; headers: readonly string[]; rows: readonly (readonly string[])[] }
  | { type: "code"; filename: string; lang: string; code: string }
  | { type: "steps"; items: readonly { title: string; detail: string; code?: string }[] }
  | { type: "list"; items: readonly string[] }
  | { type: "callout"; tone: "info" | "warning"; title: string; body: string }
  | { type: "flow"; nodes: readonly { label: string; detail: string }[] };

export interface DocSection {
  id: string;
  heading: string;
  blocks: readonly DocBlock[];
}

export interface DocArticle {
  slug: string;
  group: DocGroup;
  title: string;
  description: string;
  duration?: string;
  updatedAt?: string;
  keywords: string;
  showFullHero?: boolean;
  sections: readonly DocSection[];
}

export function buildDocsArticles(ctx: DocsRuntimeContext): readonly DocArticle[] {
  const phpList = ctx.phpVersions.join(", ");
  const dbSample = `${ctx.username}_app`;
  const sftpPort = ctx.sftpPort || 2222;
  const sftpTarget = `sftp://${ctx.sftpHost || ctx.baseDomain}:${sftpPort}`;

  const pdoSnippet = `<?php
$dsn = "mysql:host=127.0.0.1;dbname=${dbSample};charset=utf8mb4";
$pdo = new PDO($dsn, "${dbSample}", "PASSWORD_DATABASE_ANDA", [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
]);`;

  const mysqliSnippet = `<?php
$conn = new mysqli(
    "127.0.0.1",
    "${dbSample}",
    "PASSWORD_DATABASE_ANDA",
    "${dbSample}"
);
if ($conn->connect_error) {
    die("Koneksi gagal: " . $conn->connect_error);
}`;

  const htaccessSnippet = `RewriteEngine On
RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule ^ index.php [L]`;

  const laravelMailEnvSnippet = `MAIL_MAILER=smtp
MAIL_HOST=smtp-relay.brevo.com
MAIL_PORT=587
MAIL_USERNAME=akun-smtp@contoh.com
MAIL_PASSWORD=SMTP_KEY_ATAU_APP_PASSWORD
MAIL_ENCRYPTION=tls
MAIL_FROM_ADDRESS=noreply@domain-anda.com
MAIL_FROM_NAME="Nama Aplikasi Anda"`;

  const ci4MailEnvSnippet = `email.fromEmail = 'noreply@domain-anda.com'
email.fromName = 'Nama Aplikasi Anda'
email.protocol = smtp
email.SMTPHost = smtp-relay.brevo.com
email.SMTPPort = 587
email.SMTPCrypto = tls
email.SMTPUser = akun-smtp@contoh.com
email.SMTPPass = SMTP_KEY_ATAU_APP_PASSWORD`;

  return [
    {
      slug: "ringkasan",
      group: "MULAI CEPAT",
      title: "Ringkasan",
      description:
        "Panduan praktis menggunakan HostPanel untuk mengelola subdomain PHP multi-versi, database MariaDB, File Manager, dan error log di server bersama.",
      keywords: "ringkasan overview arsitektur apache php mariadb hostpanel",
      showFullHero: true,
      sections: [
        {
          id: "host-runtime",
          heading: "Host & Runtime",
          blocks: [
            {
              type: "p",
              text: "Seluruh aplikasi Anda berjalan di lingkungan Linux terisolasi berbasis Ubuntu 24.04 LTS dengan konfigurasi berikut.",
            },
            {
              type: "config-stack",
              items: [
                {
                  badge: "DOMAIN",
                  badgeTone: "teal",
                  prefix: "https://",
                  value: `*.${ctx.baseDomain}`,
                  copyValue: `https://nama-proyek.${ctx.baseDomain}`,
                },
                {
                  badge: "PHP-FPM",
                  badgeTone: "teal",
                  prefix: "VERSI",
                  value: ctx.phpVersions.join(" | "),
                  copyValue: phpList,
                },
                {
                  badge: "MARIADB",
                  badgeTone: "neutral",
                  prefix: "HOST",
                  value: "127.0.0.1:3306",
                  copyValue: "127.0.0.1:3306",
                },
                {
                  badge: "UNGGAH",
                  badgeTone: "neutral",
                  prefix: "MAX",
                  value:
                    ctx.maxUploadMb !== null
                      ? `${ctx.maxUploadMb} MB per unggahan`
                      : "Sesuai paket aktif (maksimal 95 MB)",
                  copyValue: ctx.maxUploadMb !== null ? `${ctx.maxUploadMb} MB` : undefined,
                },
              ],
            },
          ],
        },
        {
          id: "arsitektur-request",
          heading: "Alur Request",
          blocks: [
            {
              type: "p",
              text: "Permintaan pengunjung melewati koneksi HTTPS lalu diteruskan ke web server Apache dan versi PHP yang dipilih pada tiap subdomain.",
            },
            {
              type: "flow",
              nodes: [
                { label: "Browser", detail: "Pengunjung HTTPS" },
                { label: "Cloudflare", detail: "TLS wildcard proxy" },
                { label: "Apache2", detail: "mpm_event + rewrite" },
                { label: "PHP-FPM", detail: `Versi ${phpList}` },
                { label: "MariaDB", detail: "127.0.0.1 InnoDB" },
              ],
            },
            {
              type: "p",
              text: "Setiap akun klien memiliki direktori terisolasi di `/home/hosting/<username>` dengan file log error gabungan di `.logs/error.log` agar diagnosis tetap aman dan tidak saling mengganggu antar akun.",
            },
          ],
        },
        {
          id: "spesifikasi-teknis",
          heading: "Spesifikasi Teknis",
          blocks: [
            {
              type: "table",
              headers: ["Komponen", "Nilai / Batas", "Keterangan"],
              rows: [
                ["Web Server", "Apache2 + mod_rewrite", "Mendukung .htaccess standar aplikasi PHP"],
                ["Runtime PHP", `PHP ${phpList}`, "Mode ondemand terpisah per subdomain"],
                ["Database", "MariaDB (InnoDB)", "Maksimal 32 karakter nama database dan user"],
                ctx.maxUploadMb !== null
                  ? [
                      "Batas Upload",
                      `<= ${ctx.maxUploadMb} MB`,
                      "Mengikuti kuota paket aktif (plafon sistem 95 MB di bawah batas 100 MB Cloudflare)",
                    ]
                  : [
                      "Batas Upload",
                      "Sesuai paket aktif",
                      "Plafon sistem 95 MB di bawah batas 100 MB Cloudflare",
                    ],
                ["Editor Kode", "Editor kode bawaan", "Batas 1 MB per file teks"],
                [
                  "SFTP",
                  ctx.sftpEnabled ? `Aktif (Port ${sftpPort})` : "Opsional (Nonaktif)",
                  "Akses terbatas pada folder akun sendiri",
                ],
              ],
            },
          ],
        },
        {
          id: "ringkasan-fitur",
          heading: "Ringkasan Fitur Panel",
          blocks: [
            {
              type: "list",
              items: [
                "Manajemen subdomain satu level dengan pilihan versi PHP 8.2, 8.3, dan 8.4 langsung di baris tabel.",
                "File Manager berbasis browser dengan daftar folder, File Baru, Folder Baru, unggah drag-and-drop berindikator progres, ekstraksi ZIP aman, dan pindah/hapus massal.",
                "Database MariaDB dengan pembuat password acak sekali tampil, reset password, dan tautan phpMyAdmin.",
                "Tampilan Error Logs untuk membaca 50 hingga 500 baris terakhir (batas 512 KB), lengkap dengan filter Error/Warning, pencarian, mode wrap, dan bersihkan log.",
                "Kontrol keamanan akun: ganti password panel, reset password SFTP, dan pemantauan kuota otomatis.",
              ],
            },
          ],
        },
      ],
    },
    {
      slug: "mulai-cepat",
      group: "MULAI CEPAT",
      title: "Mulai Cepat",
      description:
        "Panduan langkah demi langkah menayangkan proyek PHP atau HTML pertama Anda dari pendaftaran akun hingga subdomain aktif diakses publik.",
      duration: "2 menit",
      keywords: "mulai cepat quickstart deploy pertama register approval subdomain zip",
      sections: [
        {
          id: "registrasi-approval",
          heading: "1. Registrasi & Persetujuan Admin",
          blocks: [
            {
              type: "steps",
              items: [
                {
                  title: "Daftar melalui halaman /register",
                  detail:
                    "Buat akun dengan nama lengkap, email aktif, dan password minimal 8 karakter (atau gunakan login Google jika diaktifkan), lalu verifikasi email Anda.",
                },
                {
                  title: "Pilih paket & durasi di /onboarding",
                  detail:
                    "Pilih paket hosting dan durasi langganan (1, 3, atau 6 bulan). Username Anda (untuk SFTP, Web Terminal, dan awalan nama database) beserta tagihan pendaftaran dibuat otomatis.",
                },
                {
                  title: "Bayar & konfirmasi via WhatsApp di /panel/pending",
                  detail:
                    "Pindai kode QRIS atau transfer nominal tagihan ke rekening yang tertera pada halaman /panel/pending, verifikasi email, lalu kirim bukti pembayaran melalui tombol WhatsApp agar admin dapat mengaktifkan akun Anda.",
                },
              ],
            },
          ],
        },
        {
          id: "buat-subdomain",
          heading: "2. Buat Subdomain & Pilih PHP",
          blocks: [
            {
              type: "p",
              text: "Setelah akun berstatus aktif, buka menu `Domain` di sidebar lalu klik tombol `Buat Subdomain`. Masukkan nama satu level tanpa titik (contoh `tugas1`) dan pilih versi PHP sesuai kebutuhan proyek.",
            },
            {
              type: "config-stack",
              items: [
                {
                  badge: "URL",
                  badgeTone: "teal",
                  prefix: "https://",
                  value: `tugas1.${ctx.baseDomain}`,
                  copyValue: `https://tugas1.${ctx.baseDomain}`,
                },
                {
                  badge: "DOCROOT",
                  badgeTone: "neutral",
                  prefix: "PATH",
                  value: `tugas1/public_html`,
                  copyValue: "tugas1/public_html",
                },
              ],
            },
          ],
        },
        {
          id: "unggah-ekstrak",
          heading: "3. Unggah & Ekstrak Proyek",
          blocks: [
            {
              type: "steps",
              items: [
                {
                  title: "Siapkan arsip ZIP tanpa folder besar yang tidak perlu",
                  detail:
                    "Pastikan file `index.php` atau `index.html` berada di root arsip. Hindari menyertakan cache lokal agar ukuran tetap di bawah batas paket.",
                },
                {
                  title: "Unggah ke folder public_html subdomain",
                  detail:
                    "Buka menu `File Manager`, masuk ke folder `<subdomain>/public_html`, seret file `.zip` ke area unggah, lalu klik `Ekstrak ZIP` pada baris file tersebut.",
                },
              ],
            },
            {
              type: "callout",
              tone: "info",
              title: "Hapus file starter bawaan jika perlu",
              body: "Saat subdomain baru dibuat, sistem menempatkan file `index.html` awal. Jika proyek Anda menggunakan `index.php`, pastikan `index.html` bawaan dihapus atau ditimpa agar halaman awal tidak tampil lebih dulu.",
            },
          ],
        },
        {
          id: "verifikasi-tayang",
          heading: "4. Verifikasi & Periksa Log Error",
          blocks: [
            {
              type: "p",
              text: "Klik tautan eksternal pada baris subdomain di halaman `Domain` untuk membuka situs Anda. Bila muncul halaman kosong atau status HTTP 500, periksa menu `Log` untuk membaca pesan fatal PHP terbaru.",
            },
          ],
        },
      ],
    },
    {
      slug: "akun-dan-paket",
      group: "MULAI CEPAT",
      title: "Akun, Persetujuan & Kuota",
      description:
        "Panduan status akun HostPanel, batas kuota tiap paket, dan apa yang terjadi saat pemakaian mendekati batas.",
      keywords: "akun approval pending active suspended kuota quota 70 90 100 paket 2fa totp autentikator recovery code reset 2fa peringatan disk",
      sections: [
        {
          id: "alur-approval",
          heading: "Alur Persetujuan Akun",
          blocks: [
            {
              type: "table",
              headers: ["Status Akun", "Akses Panel", "Keterangan"],
              rows: [
                ["Menunggu Aktivasi", "Terbatas (/panel/pending)", "Menunggu verifikasi email, pembayaran tagihan, dan aktivasi admin"],
                ["Aktif", "Penuh (/panel/*)", "Seluruh fitur hosting, tagihan, database, file, dan log dapat digunakan"],
                ["Ditangguhkan (Tagihan)", "Khusus Tagihan (/panel/billing)", "Layanan web dihentikan sementara hingga pembayaran perpanjangan dikonfirmasi"],
                ["Ditangguhkan (Admin)", "Diblokir penuh", "Situs dinonaktifkan dan sesi login diakhiri oleh admin"],
              ],
            },
          ],
        },
        {
          id: "pembagian-kuota",
          heading: "Pembagian Kuota Disk, Domain & Database",
          blocks: [
            {
              type: "p",
              text: "Setiap paket hosting memiliki empat batas utama: kapasitas disk total, jumlah subdomain, jumlah database MariaDB, dan ukuran maksimal per unggahan.",
            },
            {
              type: "list",
              items: [
                "Perhitungan disk mencakup seluruh file proyek, arsip `.zip`, dan aset media di dalam folder akun Anda.",
                "Penghapusan subdomain dengan opsi hapus file akan langsung membebaskan kuota disk dan slot domain.",
                "Upgrade paket dapat diajukan di menu `Tagihan` atau disesuaikan oleh admin tanpa menghapus file maupun database yang sudah ada.",
              ],
            },
          ],
        },
        {
          id: "ambang-batas",
          heading: "Aturan Ambang 70%, 90%, dan 100%",
          blocks: [
            {
              type: "table",
              headers: ["Rentang Pemakaian", "Indikator Visual", "Dampak Operasional"],
              rows: [
                ["< 70%", "Normal", "Operasional berjalan penuh tanpa peringatan"],
                ["70% - 89%", "Perlu dipantau", "Mulai bersihkan arsip ZIP atau file cadangan tidak terpakai"],
                ["90% - 99%", "Peringatan (Amber)", "Notifikasi lonceng di topbar menampilkan peringatan otomatis beserta tautan kelola cepat"],
                ["100%", "Kuota penuh (Merah)", "Pembuatan subdomain, database, atau unggahan baru ditolak sistem"],
              ],
            },
            {
              type: "p",
              text: "Saat pemakaian disk mencapai `85%` atau lebih, sistem juga mengirim email peringatan otomatis (maksimal 1 kali per 7 hari). Pengingat akan direset otomatis ketika pemakaian disk kembali turun di bawah `80%`.",
            },
          ],
        },
        {
          id: "keamanan-2fa",
          heading: "Autentikasi Dua Faktor (2FA TOTP)",
          blocks: [
            {
              type: "p",
              text: "Aktifkan 2FA opsional di menu **Pengaturan** (`/panel/settings`) menggunakan aplikasi autentikator seperti Google Authenticator atau Authy untuk menambah lapisan perlindungan pada akun Anda.",
            },
            {
              type: "list",
              items: [
                "Kode 6 digit akan diminta setiap kali Anda masuk, baik melalui email dan password maupun lewat **Google** dan **GitHub SSO**.",
                "Akun yang masuk khusus lewat Google atau GitHub tanpa password lokal tetap dapat mengaktifkan atau menonaktifkan 2FA menggunakan kode TOTP atau kode pemulihan.",
                "Simpan 8 kode pemulihan sekali pakai di tempat aman. Jika perangkat autentikator hilang dan kode pemulihan habis, hubungi admin untuk melakukan **Reset 2FA**.",
              ],
            },
          ],
        },
      ],
    },
    {
      slug: "domains-dan-php",
      group: "HOSTING & RUNTIME",
      title: "Subdomain & Versi PHP",
      description:
        "Aturan penamaan subdomain wildcard HTTPS, struktur direktori document root, dan pergantian versi PHP-FPM per subdomain.",
      keywords: "domain subdomain php 8.2 8.3 8.4 fpm vhost htaccess public_html",
      sections: [
        {
          id: "aturan-subdomain",
          heading: "Aturan Penamaan Subdomain",
          blocks: [
            {
              type: "p",
              text: `HostPanel hanya mengizinkan subdomain satu level tanpa titik agar seluruh domain tercakup sertifikat HTTPS wildcard \`*.${ctx.baseDomain}\`.`,
            },
            {
              type: "table",
              headers: ["Aturan", "Pola / Nilai", "Catatan"],
              rows: [
                ["Karakter Diizinkan", "a-z, 0-9, tanda hubung (-)", "Huruf kecil saja, tanpa spasi atau titik"],
                ["Panjang Nama", "1 sampai 32 karakter", "Tidak boleh diawali atau diakhiri tanda hubung"],
                ["Nama Dicadangkan", "www, pma, phpmyadmin, admin, panel, api, mail, ftp, sftp", "Ditolak otomatis untuk mencegah bentrok sistem"],
              ],
            },
          ],
        },
        {
          id: "struktur-docroot",
          heading: "Struktur Document Root",
          blocks: [
            {
              type: "p",
              text: "Setiap subdomain memiliki folder `public_html` terpisah di dalam folder utama akun Anda.",
            },
            {
              type: "config-stack",
              items: [
                {
                  badge: "ROOT",
                  badgeTone: "neutral",
                  prefix: "CONTAINER",
                  value: `/home/hosting/${ctx.username}/<subdomain>/public_html`,
                  copyValue: `/home/hosting/${ctx.username}/`,
                },
              ],
            },
            {
              type: "code",
              filename: "public_html/.htaccess",
              lang: "apache",
              code: htaccessSnippet,
            },
          ],
        },
        {
          id: "multi-php",
          heading: "Ganti Versi PHP 8.2, 8.3 & 8.4",
          blocks: [
            {
              type: "p",
              text: "Gunakan pilihan versi pada tabel `Domain` untuk mengganti versi PHP subdomain secara langsung. File di dalam `public_html` tetap utuh.",
            },
            {
              type: "config-stack",
              items: [
                {
                  badge: "PHP 8.4",
                  badgeTone: "teal",
                  value: "Direkomendasikan untuk proyek baru dan Laravel modern",
                },
                {
                  badge: "PHP 8.3",
                  badgeTone: "neutral",
                  value: "Standar seimbang untuk mayoritas aplikasi PHP",
                },
                {
                  badge: "PHP 8.2",
                  badgeTone: "neutral",
                  value: "Kompatibilitas baik untuk proyek lama seperti CodeIgniter atau aplikasi PHP lawas",
                },
              ],
            },
          ],
        },
      ],
    },
    {
      slug: "files-dan-upload",
      group: "HOSTING & RUNTIME",
      title: "File Manager & Batas Unggah",
      description:
        "Cara mengelola file proyek, mengedit kode langsung di browser, mengekstrak arsip ZIP dengan aman, dan memahami batas ukuran unggahan.",
      keywords: "file manager upload zip extract codemirror 1mb 95mb .logs .tmp",
      sections: [
        {
          id: "unggah-dan-ekstrak",
          heading: "Unggah Drag-and-Drop & Ekstrak ZIP",
          blocks: [
            {
              type: "p",
              text: "Menu `File Manager` menyediakan daftar folder di sisi kiri, aksi `File Baru` dan `Folder Baru`, serta unggah banyak file sekaligus dengan drag-and-drop dan indikator persentase unggahan langsung (0% sampai 100%). Anda juga dapat memilih banyak file sekaligus untuk dipindahkan atau dihapus melalui bilah aksi massal di bagian bawah layar.",
            },
            {
              type: "list",
              items: [
                "Saat mengekstrak arsip `.zip`, sistem memeriksa keamanan jalur file secara otomatis.",
                "Tautan simbolik (symlink) di dalam arsip `.zip` ditolak secara otomatis.",
                "Total ukuran hasil dekompresi selalu diverifikasi terhadap sisa kuota disk akun Anda.",
              ],
            },
          ],
        },
        {
          id: "editor-kode",
          heading: "Editor Kode 1 MB",
          blocks: [
            {
              type: "p",
              text: "Klik file teks atau kode (`php`, `html`, `css`, `js`, `json`, `sql`, `env`, dan sejenisnya) untuk membukanya pada editor kode bawaan dengan deteksi sintaks otomatis dan tema mengikuti mode Terang/Gelap.",
            },
            {
              type: "callout",
              tone: "info",
              title: "Batas file editor 1 MB",
              body: "Gunakan pintasan `Ctrl+S` (atau `Cmd+S` di macOS) untuk menyimpan perubahan. File biner atau teks berukuran di atas 1 MB ditolak oleh editor dan sebaiknya diunduh melalui aksi `Unduh` (atau dikelola melalui SFTP bila diaktifkan admin).",
            },
          ],
        },
        {
          id: "batas-unggah-95mb",
          heading: "Batas Unggah Paket & Maksimal 95 MB",
          blocks: [
            {
              type: "p",
              text:
                ctx.maxUploadMb !== null
                  ? `Batas unggah mengikuti kuota paket Anda (saat ini \`${ctx.maxUploadMb} MB\`), dengan batas maksimal sistem \`95 MB\`.`
                  : "Batas unggah sesuai kuota paket aktif (maksimal `95 MB`).",
            },
          ],
        },
        {
          id: "direktori-terlindungi",
          heading: "Direktori Sistem Terlindungi",
          blocks: [
            {
              type: "p",
              text: "Folder internal `.logs` dan `.tmp` di root akun disembunyikan serta diblokir dari operasi baca, ubah, pindah, unduh, maupun hapus di File Manager untuk menjaga konsistensi layanan.",
            },
          ],
        },
      ],
    },
    {
      slug: "email-dan-smtp",
      group: "HOSTING & RUNTIME",
      title: "Email Aplikasi & Setup SMTP",
      description:
        "Alasan fungsi mail() PHP dinonaktifkan dan cara mengirim email transaksional secara andal lewat SMTP eksternal atau API HTTPS menggunakan Editor .env di Laravel, CodeIgniter 4, dan PHPMailer.",
      keywords:
        "email smtp mail sendmail brevo resend gmail app password laravel codeigniter phpmailer env 587 465",
      sections: [
        {
          id: "kenapa-mail-nonaktif",
          heading: "Kenapa Fungsi mail() PHP Dinonaktifkan",
          blocks: [
            {
              type: "callout",
              tone: "warning",
              title: "Fungsi mail() PHP lokal dinonaktifkan",
              body: "Pengiriman email langsung lewat fungsi `mail()` dan `sendmail_path` lokal dinonaktifkan untuk pencegahan spam serta menjaga reputasi IP server bersama. Untuk email transaksional (verifikasi akun, reset password, atau notifikasi), gunakan SMTP eksternal atau API HTTPS.",
            },
            {
              type: "config-stack",
              items: [
                {
                  badge: "STARTTLS",
                  badgeTone: "teal",
                  prefix: "PORT",
                  value: "587 (direkomendasikan untuk SMTP)",
                  copyValue: "587",
                },
                {
                  badge: "SMTPS",
                  badgeTone: "neutral",
                  prefix: "PORT",
                  value: "465 (TLS implisit untuk SMTP)",
                  copyValue: "465",
                },
                {
                  badge: "HTTPS API",
                  badgeTone: "neutral",
                  prefix: "PORT",
                  value: "443 (API email berbasis HTTP/TLS)",
                  copyValue: "443",
                },
              ],
            },
          ],
        },
        {
          id: "rekomendasi-smtp",
          heading: "Pilihan Layanan SMTP Gratis yang Direkomendasikan",
          blocks: [
            {
              type: "p",
              text: "Tiga penyedia berikut menyediakan kuota gratis yang cukup untuk email transaksional proyek web, praktikum, maupun aplikasi produksi skala kecil.",
            },
            {
              type: "config-stack",
              items: [
                {
                  badge: "BREVO",
                  badgeTone: "teal",
                  prefix: "HOST",
                  value: "smtp-relay.brevo.com:587",
                  copyValue: "smtp-relay.brevo.com",
                },
                {
                  badge: "RESEND",
                  badgeTone: "neutral",
                  prefix: "HOST",
                  value: "smtp.resend.com:465",
                  copyValue: "smtp.resend.com",
                },
                {
                  badge: "GMAIL",
                  badgeTone: "neutral",
                  prefix: "HOST",
                  value: "smtp.gmail.com:587",
                  copyValue: "smtp.gmail.com",
                },
              ],
            },
            {
              type: "list",
              items: [
                "**Brevo**: kuota gratis sekitar 300 email/hari lewat `smtp-relay.brevo.com` port `587` (`STARTTLS`). Cocok untuk notifikasi harian dan verifikasi pengguna.",
                "**Resend**: kuota gratis sekitar 3.000 email/bulan lewat SMTP `smtp.resend.com` port `465` (`SMTPS`) atau HTTPS API (port `443`).",
                "**Gmail App Password**: lewat `smtp.gmail.com` port `587` (`STARTTLS`), wajib mengaktifkan 2FA Google dan membuat App Password khusus. Cocok untuk proyek tugas atau demo.",
              ],
            },
          ],
        },
        {
          id: "konfigurasi-laravel",
          heading: "Contoh Konfigurasi di Editor .env (Laravel)",
          blocks: [
            {
              type: "steps",
              items: [
                {
                  title: "Buka tab Environment (.env) di workspace domain",
                  detail:
                    "Masuk ke menu `Domain`, pilih subdomain aplikasi Anda, lalu buka tab **Environment (.env)**.",
                },
                {
                  title: "Tempel konfigurasi SMTP dan simpan",
                  detail:
                    "Tempel contoh di bawah ke **Mode Teks** (atau isi satu per satu lewat **Mode Form**), ganti kredensial sesuai penyedia SMTP Anda, lalu klik **Simpan .env**.",
                },
              ],
            },
            {
              type: "code",
              filename: "public_html/.env (Laravel)",
              lang: "env",
              code: laravelMailEnvSnippet,
            },
          ],
        },
        {
          id: "konfigurasi-ci4-phpmailer",
          heading: "Contoh Konfigurasi CodeIgniter 4 & PHPMailer",
          blocks: [
            {
              type: "p",
              text: "Untuk proyek CodeIgniter 4, tambahkan kunci berikut ke file `.env` melalui tab **Environment (.env)**.",
            },
            {
              type: "code",
              filename: "public_html/.env (CodeIgniter 4)",
              lang: "env",
              code: ci4MailEnvSnippet,
            },
            {
              type: "p",
              text: "Untuk PHP native, pasang paket `phpmailer/phpmailer` lewat Composer (`composer require phpmailer/phpmailer`). Aktifkan `isSMTP()`, `SMTPAuth = true`, dan enkripsi `STARTTLS` pada port `587` dengan membaca host, username, serta password dari file `.env`. Jika memakai Git Deploy, aktifkan preset **Composer Install** agar folder `vendor/` terpasang otomatis.",
            },
          ],
        },
        {
          id: "inbox-email-domain",
          heading: "Catatan Inbox Email Domain Sendiri",
          blocks: [
            {
              type: "callout",
              tone: "info",
              title: "HostPanel berfokus pada web hosting",
              body: "HostPanel tidak menjalankan server kotak masuk (inbox) email. Untuk menerima email di alamat `@domain`, gunakan **Cloudflare Email Routing** (penerusan email gratis) atau layanan inbox eksternal seperti **Zoho Mail** dan **Google Workspace**.",
            },
          ],
        },
      ],
    },
    {
      slug: "cron-dan-aksi-framework",
      group: "HOSTING & RUNTIME",
      title: "Cron Jobs & Aksi Cepat Framework",
      description:
        "Panduan penjadwalan Cron Jobs berbasis WIB di /panel/cron, auto-deteksi stack framework, serta aksi cepat Laravel dan CodeIgniter 4 dari halaman Detail Domain.",
      keywords:
        "cron job schedule wib laravel artisan spark codeigniter framework action storage link migrate cache queue",
      sections: [
        {
          id: "cron-jobs-panel",
          heading: "Menjadwalkan Cron Jobs (/panel/cron)",
          blocks: [
            {
              type: "config-stack",
              items: [
                {
                  badge: "WIB",
                  badgeTone: "teal",
                  prefix: "ZONA",
                  value: "Asia/Jakarta (UTC+7)",
                  copyValue: "Asia/Jakarta",
                },
                {
                  badge: "KUOTA",
                  badgeTone: "neutral",
                  prefix: "MAKS",
                  value: "5 tugas per akun",
                },
                {
                  badge: "LARAVEL",
                  badgeTone: "teal",
                  prefix: "MIN",
                  value: "1 menit (* * * * *)",
                  copyValue: "* * * * *",
                },
                {
                  badge: "CI4 / PHP",
                  badgeTone: "neutral",
                  prefix: "MIN",
                  value: "5 menit (*/5 * * * *)",
                  copyValue: "*/5 * * * *",
                },
              ],
            },
            {
              type: "list",
              items: [
                "**Laravel Scheduler**: menjalankan `php artisan schedule:run` di dalam `public_html` domain terpilih (interval minimal 1 menit).",
                "**CodeIgniter 4 (`php spark`)**: menjalankan perintah Spark terizinkan seperti `cache:clear` (interval minimal 5 menit).",
                "**Skrip PHP**: menjalankan file `.php` relatif di dalam `public_html` menggunakan versi PHP aktif domain (interval minimal 5 menit).",
                "Gunakan tombol **Jalankan** untuk menguji tugas secara langsung, lalu buka modal **Lihat Output** dan tombol **Salin Output** untuk memeriksa hasil eksekusi terakhir.",
              ],
            },
            {
              type: "callout",
              tone: "info",
              title: "Tip antrean (queue) ringan Laravel",
              body: "Untuk antrean ringan tanpa daemon permanen, jadwalkan `queue:work --stop-when-empty` melalui Laravel Scheduler di dalam aplikasi Anda, lalu cukup daftarkan satu tugas **Laravel Scheduler** (`* * * * *`) di `/panel/cron`.",
            },
          ],
        },
        {
          id: "deteksi-stack-otomatis",
          heading: "Auto-Deteksi Stack di Detail Domain",
          blocks: [
            {
              type: "p",
              text: "Di halaman **Detail Domain** (`/panel/domains/:id`), HostPanel memeriksa keberadaan file penanda di dalam `public_html` secara otomatis. Klik **Deteksi Ulang** jika Anda baru saja memindahkan atau melakukan deploy proyek baru.",
            },
            {
              type: "table",
              headers: ["Stack Terdeteksi", "File Penanda di public_html", "Perilaku di Panel"],
              rows: [
                ["Laravel", "artisan", "Menampilkan grup aksi Laravel dan preset bawaan Laravel Scheduler di Cron Jobs"],
                ["CodeIgniter 4", "spark", "Menampilkan grup aksi CodeIgniter 4 dan preset bawaan php spark di Cron Jobs"],
                ["PHP Native", "Tanpa artisan / spark", "Menyembunyikan tombol framework dan memakai preset bawaan Skrip PHP di Cron Jobs"],
              ],
            },
          ],
        },
        {
          id: "aksi-cepat-framework",
          heading: "Aksi Cepat Framework Sekali Klik",
          blocks: [
            {
              type: "p",
              text: "Kartu **Aksi Cepat Framework** pada tab **Pengaturan** di `/panel/domains/:id` menjalankan perintah pemeliharaan resmi menggunakan versi PHP aktif domain dan menampilkan output lengkap beserta tombol salin.",
            },
            {
              type: "table",
              headers: ["Framework", "Aksi di Panel", "Perintah & Catatan"],
              rows: [
                ["Laravel", "Storage Link", "Menjalankan `artisan storage:link`"],
                ["Laravel", "Bersihkan Cache", "Menjalankan `artisan optimize:clear`"],
                ["Laravel", "Jalankan Migrasi", "Menjalankan `artisan migrate --force` (meminta konfirmasi modal)"],
                ["CodeIgniter 4", "Bersihkan Cache", "Menjalankan `spark cache:clear`"],
                ["CodeIgniter 4", "Jalankan Migrasi", "Menjalankan `spark migrate` (meminta konfirmasi modal)"],
              ],
            },
          ],
        },
      ],
    },
    {
      slug: "mariadb-dan-koneksi",
      group: "DATABASE & AKSES",
      title: "Database MariaDB & Koneksi PHP",
      description:
        "Membuat database MariaDB terisolasi, menyalin password sekali tampil, mengelola tabel di phpMyAdmin, dan menghubungkannya dari aplikasi PHP.",
      keywords: "mariadb mysql database pdo mysqli phpmyadmin 127.0.0.1 reset password",
      sections: [
        {
          id: "pembuatan-database",
          heading: "Membuat Database & Password Sekali Tampil",
          blocks: [
            {
              type: "p",
              text: "Buka menu `Database`, masukkan nama database (huruf kecil, angka, atau garis bawah), lalu sistem akan membentuk nama database dan username dengan pola `<username>_<nama>` maksimal 32 karakter.",
            },
            {
              type: "callout",
              tone: "warning",
              title: "Simpan password segera saat ditampilkan",
              body: "HostPanel tidak menyimpan password MariaDB dalam teks biasa di database panel. Password hanya muncul sekali pada modal saat pembuatan atau reset. Jika lupa, gunakan aksi Reset Password di baris database.",
            },
            {
              type: "table",
              headers: ["Batas Sumber Daya", "Nilai Default", "Tujuan"],
              rows: [
                ["MAX_USER_CONNECTIONS", "15", "Mencegah satu aplikasi menghabiskan pool koneksi"],
                ["MAX_QUERIES_PER_HOUR", "5.000", "Proteksi dasar terhadap loop query tak terbatas"],
                ["MAX_UPDATES_PER_HOUR", "1.000", "Menjaga stabilitas I/O disk bersama"],
                ["MAX_CONNECTIONS_PER_HOUR", "500", "Membatasi lonjakan koneksi baru per jam"],
              ],
            },
          ],
        },
        {
          id: "snippet-pdo",
          heading: "Koneksi PHP PDO",
          blocks: [
            {
              type: "config-stack",
              items: [
                {
                  badge: "HOST",
                  badgeTone: "teal",
                  prefix: "TCP",
                  value: "127.0.0.1",
                  copyValue: "127.0.0.1",
                },
                {
                  badge: "PORT",
                  badgeTone: "neutral",
                  value: "3306",
                  copyValue: "3306",
                },
                {
                  badge: "DB NAME",
                  badgeTone: "neutral",
                  prefix: "CONTOH",
                  value: dbSample,
                  copyValue: dbSample,
                },
              ],
            },
            {
              type: "code",
              filename: "config/database.php",
              lang: "php",
              code: pdoSnippet,
            },
          ],
        },
        {
          id: "snippet-mysqli",
          heading: "Koneksi mysqli",
          blocks: [
            {
              type: "p",
              text: "Jika proyek Anda menggunakan ekstensi `mysqli`, gunakan contoh berikut dan sesuaikan nama database serta password dari modal pembuatan database.",
            },
            {
              type: "code",
              filename: "koneksi.php",
              lang: "php",
              code: mysqliSnippet,
            },
          ],
        },
        {
          id: "phpmyadmin",
          heading: "Mengelola Tabel dengan phpMyAdmin",
          blocks: [
            {
              type: "p",
              text: ctx.pmaUrl
                ? "Gunakan tombol **Buka phpMyAdmin** di halaman `Database` untuk mengimpor file SQL, meninjau struktur tabel, dan menjalankan query melalui browser."
                : "Tautan phpMyAdmin akan tampil di halaman `Database` begitu URL layanan diaktifkan oleh admin.",
            },
          ],
        },
      ],
    },
    {
      slug: "sftp-dan-terminal",
      group: "DATABASE & AKSES",
      title: "Akses SFTP & Web Terminal",
      description:
        "Panduan menyambungkan FileZilla atau WinSCP melalui SFTP serta membuka Web Terminal bila diaktifkan pada server.",
      keywords: "sftp filezilla winscp ssh port 2222 chroot web terminal ttyd",
      sections: [
        {
          id: "konfigurasi-sftp",
          heading: "Konfigurasi SFTP (FileZilla)",
          blocks: [
            {
              type: "p",
              text: ctx.sftpEnabled
                ? "Akses SFTP aktif di server ini. Masukkan detail koneksi berikut pada FileZilla atau WinSCP dengan protokol SFTP (SSH File Transfer Protocol)."
                : "Saat ini akses SFTP tidak diaktifkan oleh admin. Gunakan File Manager di menu `File Manager` untuk mengelola seluruh file proyek.",
            },
            {
              type: "config-stack",
              items: [
                {
                  badge: "SFTP",
                  badgeTone: ctx.sftpEnabled ? "teal" : "neutral",
                  prefix: "URI",
                  value: sftpTarget,
                  copyValue: sftpTarget,
                },
                {
                  badge: "PORT",
                  badgeTone: "neutral",
                  value: String(sftpPort),
                  copyValue: String(sftpPort),
                },
                {
                  badge: "USER",
                  badgeTone: "neutral",
                  value: ctx.sftpUsername || ctx.username,
                  copyValue: ctx.sftpUsername || ctx.username,
                },
              ],
            },
            {
              type: "p",
              text: "Akses SFTP dibatasi hanya di dalam folder akun Anda sendiri.",
            },
          ],
        },
        {
          id: "reset-password-sftp",
          heading: "Membuat & Reset Password SFTP",
          blocks: [
            {
              type: "p",
              text: "Demi keamanan, password SFTP tidak disimpan di server dan tidak dapat dilihat oleh admin. Bila SFTP aktif, buat atau reset password SFTP Anda sendiri melalui bagian Akses SFTP di halaman `Pengaturan`. Password baru hanya ditampilkan satu kali, termasuk untuk koneksi pertama kali.",
            },
          ],
        },
        {
          id: "web-terminal",
          heading: "Penggunaan Web Terminal",
          blocks: [
            {
              type: "p",
              text: ctx.webTerminalUrl
                ? "Web Terminal tersedia pada server ini. Buka menu `Web Terminal` di sidebar grup Hosting (atau melalui pencarian cepat `Ctrl+K`). Masuk menggunakan Username dan password SFTP akun Anda."
                : "Web Terminal belum diaktifkan pada server ini. Untuk sementara gunakan File Manager di menu `File Manager`, atau tanyakan ke admin bila memerlukan akses terminal.",
            },
          ],
        },
      ],
    },
    {
      slug: "error-logs",
      group: "OPERASIONAL",
      title: "Membaca Error Logs",
      description:
        "Cara memfilter, melipat baris panjang, mendiagnosis error HTTP 500 PHP, dan membersihkan file log terisolasi per akun.",
      keywords: "error logs apache php 500 tail 50 100 200 500 wrap clear",
      sections: [
        {
          id: "filter-baris-wrap",
          heading: "Filter Baris 50-500 & Mode Wrap",
          blocks: [
            {
              type: "p",
              text: "Menu `Log` menampilkan baris terakhir dari file `.logs/error.log` akun Anda (dibatasi maksimal 512 KB) agar tidak membebani memori browser maupun server. Tersedia filter tingkat `Semua | Error | Warning` dan pencarian kata kunci dengan pintasan `/`.",
            },
            {
              type: "config-stack",
              items: [
                {
                  badge: "FILE",
                  badgeTone: "teal",
                  prefix: "PATH",
                  value: ".logs/error.log",
                  copyValue: ".logs/error.log",
                },
                {
                  badge: "TAIL",
                  badgeTone: "neutral",
                  value: "50 | 100 | 200 | 500 baris terakhir",
                },
              ],
            },
            {
              type: "p",
              text: "Aktifkan tombol `Wrap` untuk melipat baris error panjang pada layar kecil, atau klik `Salin` bila perlu membagikan kutipan log ke admin.",
            },
          ],
        },
        {
          id: "diagnosis-500",
          heading: "Diagnosis Error 500 PHP",
          blocks: [
            {
              type: "steps",
              items: [
                {
                  title: "Periksa syntax error atau fungsi deprecated",
                  detail:
                    "Pastikan versi PHP di menu `Domain` sesuai dengan proyek Anda. Kesalahan parse biasanya menampilkan nama file dan nomor baris tepat di baris terakhir log.",
                },
                {
                  title: "Periksa kredensial database dan file .env",
                  detail:
                    "Pastikan host database diisi `127.0.0.1` dan nama database serta password sesuai hasil pembuatan terbaru.",
                },
                {
                  title: "Tinjau aturan rewrite .htaccess",
                  detail:
                    "Aturan .htaccess yang tidak didukung server dapat memicu error 500. Uji dengan menonaktifkan baris terakhir yang diubah.",
                },
              ],
            },
          ],
        },
        {
          id: "pembersihan-log",
          heading: "Membersihkan File Log",
          blocks: [
            {
              type: "p",
              text: "Setelah bug diperbaiki, klik tombol `Bersihkan Log` lalu ketik `error.log` pada modal konfirmasi untuk mengosongkan `.logs/error.log` agar error baru mudah terlihat.",
            },
          ],
        },
      ],
    },
    {
      slug: "pemecahan-masalah",
      group: "OPERASIONAL",
      title: "Pemecahan Masalah",
      description:
        "Referensi cepat kode status HTTP 403, 404, 413, 500, dan 502 beserta penyebab umum dan solusi langsung di HostPanel.",
      keywords: "troubleshooting pemecahan masalah 403 404 413 500 502 error email smtp mail cron 2fa artisan spark",
      sections: [
        {
          id: "tabel-kode-error",
          heading: "Kode Error Umum (403, 404, 413, 500, 502)",
          blocks: [
            {
              type: "table",
              headers: ["Kode", "Penyebab Umum", "Solusi di HostPanel"],
              rows: [
                ["403 Forbidden", "Tidak ada index.php/index.html atau aturan .htaccess memblokir akses", "Pastikan file indeks berada langsung di dalam public_html subdomain"],
                ["404 Not Found", "Rute URL tidak ditemukan atau mod_rewrite belum diatur", "Periksa nama file dan tambahkan konfigurasi .htaccess front controller"],
                ["413 Too Large", "Ukuran file melebihi batas unggah paket atau maksimal 95 MB", "Kompres aset atau hapus folder vendor sementara agar tidak melebihi batas paket"],
                ["500 Server Error", "Syntax error PHP, ekstensi hilang, atau kegagalan koneksi DB", "Buka menu Log dan periksa 100 baris terakhir .logs/error.log"],
                ["502 Bad Gateway", "Layanan PHP pada subdomain tidak merespons atau sedang di-restart", "Muat ulang halaman beberapa saat lagi atau hubungi admin"],
              ],
            },
          ],
        },
        {
          id: "kendala-database-kuota",
          heading: "Kendala Database & Kuota Penuh",
          blocks: [
            {
              type: "list",
              items: [
                "`Access denied for user`: Reset password database di menu `Database`, lalu perbarui file konfigurasi aplikasi.",
                "`Connection refused`: Pastikan aplikasi menggunakan host `127.0.0.1` (bukan nama domain publik).",
                "`Quota exceeded`: Bersihkan arsip `.zip` lama di `File Manager` atau hapus subdomain yang sudah tidak digunakan.",
                "Email aplikasi tidak terkirim (`mail()` gagal): Fungsi `mail()` PHP lokal dinonaktifkan untuk keamanan server. Gunakan SMTP eksternal atau API HTTPS sesuai panduan `/docs/email-dan-smtp`.",
                "Cron Job atau Aksi Cepat Framework gagal: Pastikan `artisan`, `spark`, atau file `.php` berada langsung di dalam `public_html` dan interval memenuhi aturan (minimal 1 menit untuk Laravel Scheduler, 5 menit untuk CI4/PHP). Periksa hasil pada modal `Lihat Output` sesuai panduan `/docs/cron-dan-aksi-framework`.",
                "Terkunci dari login karena perangkat 2FA hilang: Gunakan salah satu kode pemulihan sekali pakai saat verifikasi 2FA, atau hubungi admin untuk melakukan **Reset 2FA** (lihat `/docs/akun-dan-paket`).",
              ],
            },
          ],
        },
        {
          id: "hubungi-admin",
          heading: "Menghubungi Admin",
          blocks: [
            {
              type: "p",
              text: "Apabila kendala tidak terselesaikan setelah memeriksa log dan batas kuota, hubungi admin dengan menyertakan informasi berikut agar penanganan lebih cepat.",
            },
            {
              type: "list",
              items: [
                `Username Anda (\`${ctx.username}\`) dan nama subdomain yang bermasalah.`,
                "Kode status HTTP atau potongan baris terbaru dari `.logs/error.log`.",
                "Perkiraan waktu kejadian serta perubahan terakhir sebelum error muncul.",
              ],
            },
          ],
        },
      ],
    },
    {
      slug: "terms",
      group: "LEGAL",
      title: "Ketentuan Layanan",
      description:
        "Aturan penggunaan layanan hosting HostPanel, termasuk proses aktivasi akun, batasan kuota, keamanan kredensial, dan kebijakan penggunaan wajar.",
      updatedAt: "16 Desember 2026",
      keywords: "legal terms ketentuan layanan syarat penggunaan kuota penangguhan fair use",
      sections: [
        {
          id: "ruang-lingkup",
          heading: "1. Ruang Lingkup Layanan",
          blocks: [
            {
              type: "p",
              text: "HostPanel adalah layanan shared hosting untuk kebutuhan praktikum, tugas, dan publikasi proyek web.",
            },
            {
              type: "list",
              items: [
                `Web server Apache dengan subdomain \`*.${ctx.baseDomain}\`.`,
                `Runtime PHP multi-versi (${phpList}) yang dapat dipilih per domain.`,
                "Database MariaDB dengan akses pengelolaan melalui phpMyAdmin.",
                "File Manager berbasis web, editor teks, unggah dan ekstrak arsip ZIP, serta pemantauan error log.",
                "Akses SFTP terisolasi dan Web Terminal apabila diaktifkan oleh admin.",
              ],
            },
          ],
        },
        {
          id: "pendaftaran-dan-persetujuan",
          heading: "2. Pendaftaran Akun, Verifikasi, & Persetujuan Admin",
          blocks: [
            {
              type: "p",
              text: "Pengguna dapat mendaftar menggunakan email dan password atau melalui akun Google apabila fitur tersebut diaktifkan.",
            },
            {
              type: "p",
              text: "Seluruh akun baru wajib menyelesaikan verifikasi email dan melunasi tagihan registrasi (QRIS, transfer bank, atau e-wallet sesuai instruksi di `/panel/pending` dan konfirmasi WhatsApp). Ruang hosting (folder akun, domain, dan akses SFTP) disiapkan setelah admin mengonfirmasi pembayaran.",
            },
          ],
        },
        {
          id: "paket-dan-kuota",
          heading: "3. Paket Hosting & Batasan Kuota",
          blocks: [
            {
              type: "p",
              text: "Setiap akun terikat pada paket hosting yang dipilih saat pendaftaran atau ditetapkan oleh admin. Batasan mencakup kuota ruang disk, jumlah maksimal subdomain, jumlah maksimal database MariaDB, serta batas ukuran unggah file.",
            },
            {
              type: "p",
              text: "Pengguna aktif dapat mengajukan upgrade paket melalui `/panel/billing` untuk durasi 1, 3, atau 6 bulan, dengan sisa masa aktif ditambahkan sebagai bonus hari. Sistem mengirim email pengingat 7 hari sebelum masa aktif berakhir; jika melewati batas waktu, layanan ditangguhkan sementara hingga tagihan perpanjangan dilunasi di `/panel/billing`.",
            },
            {
              type: "p",
              text:
                ctx.maxUploadMb !== null
                  ? `Ukuran unggah file pada paket Anda saat ini dibatasi maksimal ${ctx.maxUploadMb} MB (batas maksimal sistem 95 MB). Permintaan penyesuaian kuota khusus dapat dilakukan melalui admin.`
                  : "Ukuran unggah file sesuai kuota paket aktif (batas maksimal sistem 95 MB). Permintaan penyesuaian kuota khusus dapat dilakukan melalui admin.",
            },
          ],
        },
        {
          id: "penggunaan-wajar",
          heading: "4. Kebijakan Penggunaan Wajar",
          blocks: [
            {
              type: "p",
              text: "Agar server bersama tetap nyaman dan stabil digunakan semua pengguna, mohon hindari aktivitas berikut:",
            },
            {
              type: "list",
              items: [
                "Mengunggah atau menjalankan malware, webshell, ransomware, atau skrip berbahaya.",
                "Menyelenggarakan phishing, penipuan, konten ilegal, atau distribusi spam.",
                "Menyerang jaringan, memindai port tanpa izin, menjalankan DoS, atau mencoba mengambil alih hak akses.",
                "Menjalankan penambangan kripto (crypto mining) atau proses latar belakang yang membebani CPU, RAM, maupun I/O disk secara berlebihan.",
                "Menyalahgunakan akses File Manager, SFTP, atau database untuk mengakses data milik pengguna lain.",
              ],
            },
          ],
        },
        {
          id: "keamanan-kredensial",
          heading: "5. Keamanan Kredensial Akun & SFTP",
          blocks: [
            {
              type: "p",
              text: "Pengguna bertanggung jawab penuh atas kerahasiaan password panel, password database MariaDB, dan password SFTP. Password database dan SFTP hanya ditampilkan satu kali saat pembuatan atau reset dan tidak disimpan dalam bentuk teks biasa oleh server.",
            },
            {
              type: "p",
              text: "Segera reset password melalui panel apabila Anda mencurigai adanya akses tidak sah, dan laporkan kejadian tersebut kepada admin.",
            },
          ],
        },
        {
          id: "pencadangan-dan-ketersediaan",
          heading: "6. Pencadangan Data & Ketersediaan Sistem",
          blocks: [
            {
              type: "p",
              text: "Server ini dikelola untuk kebutuhan proyek dan pembelajaran, sehingga tidak ada jaminan uptime komersial atau dukungan 24/7. Pemeliharaan atau gangguan jaringan dapat membuat layanan berhenti sementara. Pengumuman akan ditampilkan melalui banner di panel.",
            },
            {
              type: "p",
              text: "Pengguna tetap dianjurkan menyimpan salinan cadangan (backup) mandiri atas file aplikasi dan ekspor database MariaDB secara berkala.",
            },
          ],
        },
        {
          id: "penangguhan-dan-penghentian",
          heading: "7. Penangguhan & Penghentian Akun",
          blocks: [
            {
              type: "p",
              text: "Admin berhak menangguhkan akun yang melanggar Ketentuan Layanan, membahayakan stabilitas server, atau terindikasi disalahgunakan. Saat ditangguhkan, akses panel, website, dan SFTP dihentikan sementara hingga tinjauan selesai.",
            },
            {
              type: "p",
              text: "Penghapusan akun bersifat permanen dan menghapus seluruh database MariaDB, subdomain, akses SFTP, file pengguna, serta catatan akun di sistem.",
            },
          ],
        },
        {
          id: "perubahan-dan-kontak",
          heading: "8. Perubahan Ketentuan & Kontak Admin",
          blocks: [
            {
              type: "p",
              text: "Aturan ini dapat disesuaikan seiring perkembangan proyek atau kebutuhan server. Tanggal pembaruan terakhir selalu dicantumkan di bagian atas halaman ini.",
            },
            {
              type: "p",
              text: "Jika ada pertanyaan mengenai aturan penggunaan, kuota, atau ingin menghapus akun, hubungi admin melalui kontak bantuan yang tersedia di `Pengaturan` atau halaman `/docs`.",
            },
          ],
        },
      ],
    },
    {
      slug: "privacy",
      group: "LEGAL",
      title: "Kebijakan Privasi",
      description:
        "Penjelasan transparan mengenai data yang dikumpulkan HostPanel, penggunaan Google OAuth dan Cloudflare Turnstile, pencatatan log keamanan, serta hak pengguna.",
      updatedAt: "16 Desember 2026",
      keywords: "legal privacy kebijakan privasi data google oauth turnstile cookie audit log",
      sections: [
        {
          id: "data-dikumpulkan",
          heading: "1. Data yang Dikumpulkan",
          blocks: [
            {
              type: "p",
              text: "HostPanel hanya mengumpulkan data minimal yang diperlukan untuk menyediakan dan mengamankan layanan hosting:",
            },
            {
              type: "list",
              items: [
                "Identitas akun: nama lengkap, alamat email, dan status persetujuan akun.",
                "Identitas teknis: Username, pilihan paket hosting, serta versi PHP yang dipilih.",
                "Metadata sumber daya: daftar subdomain yang dibuat, nama database MariaDB, username database, dan total pemakaian disk.",
              ],
            },
            {
              type: "p",
              text: "Password login panel disimpan dalam bentuk terenkripsi (hash), sedangkan password database MariaDB dan password SFTP tidak disimpan dalam database kontrol panel.",
            },
          ],
        },
        {
          id: "google-oauth",
          heading: "2. Autentikasi Google OAuth",
          blocks: [
            {
              type: "p",
              text: "Apabila pengguna memilih masuk atau mendaftar dengan Google, HostPanel hanya meminta profil dasar (nama tampilan) dan alamat email yang telah terverifikasi oleh Google untuk keperluan identifikasi dan pembuatan akun.",
            },
            {
              type: "p",
              text: "HostPanel tidak meminta akses ke Google Drive, kontak, kalender, atau isi kotak masuk Gmail pengguna.",
            },
          ],
        },
        {
          id: "verifikasi-anti-bot",
          heading: "3. Keamanan & Verifikasi Anti-Bot",
          blocks: [
            {
              type: "p",
              text: "Halaman login, pendaftaran, dan reset password dapat menggunakan Cloudflare Turnstile untuk melindungi layanan dari bot dan penyalahgunaan otomatis.",
            },
            {
              type: "p",
              text: "Saat widget aktif, Cloudflare dapat memproses sinyal teknis browser sesuai kebijakan privasi Cloudflare guna memvalidasi bahwa permintaan berasal dari pengguna manusia.",
            },
          ],
        },
        {
          id: "log-sistem",
          heading: "4. Log Sistem & Keamanan",
          blocks: [
            {
              type: "p",
              text: "Untuk kebutuhan audit dan pemecahan masalah, sistem mencatat dua jenis log yang terpisah:",
            },
            {
              type: "list",
              items: [
                "Log Audit administratif: mencatat aksi penting (seperti persetujuan akun, perubahan paket, penangguhan, penghapusan sumber daya, dan reset password), waktu kejadian, target, serta alamat IP sumber.",
                "Error Logs aplikasi: catatan error Apache dan PHP pada `.logs/error.log` yang hanya dapat diakses oleh pemilik akun terkait melalui panel.",
              ],
            },
          ],
        },
        {
          id: "penggunaan-data-cookie",
          heading: "5. Penggunaan Data & Cookie Sesi",
          blocks: [
            {
              type: "p",
              text: "Data digunakan semata-mata untuk mengautentikasi sesi, membatasi kuota sesuai paket, mengonfigurasi layanan hosting, dan mencegah penyalahgunaan sistem.",
            },
            {
              type: "list",
              items: [
                "Cookie sesi autentikasi (`HttpOnly`, `SameSite=Lax`, serta `Secure` pada HTTPS) untuk menjaga status login Anda dengan aman.",
                "Penyimpanan lokal browser (`localStorage`) hanya digunakan untuk preferensi tampilan tema (Terang, Gelap, atau Sistem) dan status baca notifikasi, tidak pernah untuk menyimpan token autentikasi atau password.",
              ],
            },
          ],
        },
        {
          id: "pihak-ketiga",
          heading: "6. Pembagian Data dengan Pihak Ketiga",
          blocks: [
            {
              type: "p",
              text: "Data akun tidak dibagikan ke pihak lain untuk kepentingan iklan atau komersial. Komunikasi eksternal hanya terjadi ke layanan autentikasi dan keamanan yang memang diaktifkan pada server (seperti Google OAuth atau Cloudflare Turnstile).",
            },
          ],
        },
        {
          id: "retensi-dan-penghapusan",
          heading: "7. Retensi, Keamanan, & Penghapusan Akun",
          blocks: [
            {
              type: "p",
              text: "Data akun dan sumber daya disimpan selama akun aktif. Komunikasi antara browser dan server dilindungi dengan enkripsi HTTPS, pembatasan akses berbasis kepemilikan akun, serta pencabutan sesi seketika ketika password direset atau akun ditangguhkan.",
            },
            {
              type: "p",
              text: "Apabila akun dihapus oleh admin, seluruh file hosting, database MariaDB, subdomain, akses SFTP, serta data akun di sistem akan dihapus secara permanen. Catatan Log Audit dapat dipertahankan seperlunya untuk jejak keamanan sistem.",
            },
          ],
        },
        {
          id: "hak-pengguna",
          heading: "8. Hak Pengguna & Pembaruan Kebijakan",
          blocks: [
            {
              type: "p",
              text: "Pengguna berhak melihat informasi akun, mengelola atau menghapus domain dan database miliknya, mengganti password, serta mengajukan permintaan perbaikan atau penghapusan akun kepada admin.",
            },
            {
              type: "p",
              text: "Catatan privasi ini dapat diperbarui bila ada perubahan fitur atau pengaturan server. Tanggal pembaruan terakhir selalu tampil di bagian atas halaman ini.",
            },
          ],
        },
      ],
    },
  ];
}
