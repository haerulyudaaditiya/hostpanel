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
              text: "Seluruh aplikasi klien berjalan di dalam container LXD `hosting-server` berbasis Ubuntu 24.04 LTS dengan konfigurasi layanan berikut.",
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
                  badge: "UPLOAD",
                  badgeTone: "neutral",
                  prefix: "MAX",
                  value:
                    ctx.maxUploadMb !== null
                      ? `${ctx.maxUploadMb} MB per permintaan`
                      : "Sesuai paket aktif (plafon 95 MB)",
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
              text: "Permintaan HTTP dari pengunjung melewati lapisan proxy HTTPS lalu diteruskan ke VirtualHost Apache2 dan soket PHP-FPM sesuai versi yang dipilih pada tiap subdomain.",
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
                ["Editor Kode", "CodeMirror 6 (UTF-8)", "Batas 1 MiB per file teks"],
                [
                  "SFTP",
                  ctx.sftpEnabled ? `Aktif (Port ${sftpPort})` : "Opsional (Nonaktif)",
                  "ChrootDirectory terisolasi per akun",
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
                "File Manager berbasis browser dengan pohon direktori, File Baru, Folder Baru, unggah drag-and-drop berindikator progres, ekstraksi ZIP aman, dan pindah/hapus massal.",
                "Database MariaDB dengan pembuat password acak sekali tampil, reset password, dan tautan phpMyAdmin.",
                "Tampilan Error Logs untuk membaca 50 hingga 500 baris terakhir (batas 64 KiB), lengkap dengan filter Error/Warning, pencarian, mode wrap, dan bersihkan log.",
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
          heading: "1. Registrasi & Persetujuan Administrator",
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
                    "Pilih paket hosting dan durasi langganan (1, 3, atau 6 bulan). ID Sistem Anda (format hpXXXXX untuk SFTP, Web Terminal, dan prefix database) beserta tagihan registrasi dibuat otomatis oleh sistem.",
                },
                {
                  title: "Bayar & konfirmasi via WhatsApp di /panel/pending",
                  detail:
                    "Pindai kode QRIS atau transfer nominal tagihan ke rekening yang tertera pada halaman /panel/pending, verifikasi email, lalu kirim bukti pembayaran melalui tombol WhatsApp agar administrator dapat mengaktifkan akun Anda.",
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
              text: "Setelah akun berstatus `active`, buka menu `Domain` di sidebar lalu klik tombol `Buat Subdomain`. Masukkan nama satu level tanpa titik (contoh `tugas1`) dan pilih versi PHP sesuai kebutuhan proyek.",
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
                    "Buka menu `File Manager`, masuk ke direktori `<subdomain>/public_html`, seret file `.zip` ke area unggah, lalu klik `Extract ZIP` pada baris file tersebut.",
                },
              ],
            },
            {
              type: "callout",
              tone: "info",
              title: "Hapus file starter bawaan jika perlu",
              body: "Saat subdomain baru dibuat, sistem menempatkan file `index.html` awal. Jika proyek Anda menggunakan `index.php`, pastikan `index.html` bawaan dihapus atau ditimpa agar tidak memprioritaskan halaman awal.",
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
        "Memahami siklus status akun HostPanel, alokasi kuota per paket, serta perilaku sistem ketika pemakaian mendekati atau mencapai batas.",
      keywords: "akun approval pending active suspended kuota quota 70 90 100 paket",
      sections: [
        {
          id: "alur-approval",
          heading: "Alur Persetujuan Akun",
          blocks: [
            {
              type: "table",
              headers: ["Status Akun", "Akses Panel", "Keterangan"],
              rows: [
                ["pending", "Terbatas (/panel/pending)", "Menunggu verifikasi email, pembayaran tagihan, dan aktivasi administrator"],
                ["active", "Penuh (/panel/*)", "Seluruh fitur hosting, tagihan, database, file, dan log dapat digunakan"],
                ["suspended (tagihan)", "Khusus Tagihan (/panel/billing)", "Layanan web dihentikan sementara hingga pembayaran perpanjangan dikonfirmasi"],
                ["suspended (admin)", "Diblokir penuh", "Situs dinonaktifkan dan sesi login dicabut oleh administrator"],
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
              text: "Setiap paket hosting menetapkan empat batas utama yang diperiksa langsung oleh server: kapasitas disk total (`disk_quota_mb`), jumlah subdomain (`max_domains`), jumlah database MariaDB (`max_databases`), dan ukuran maksimal per unggahan (`max_upload_mb`).",
            },
            {
              type: "list",
              items: [
                "Perhitungan disk mencakup seluruh file proyek, arsip `.zip`, dan aset media di dalam direktori akun Anda.",
                "Penghapusan subdomain dengan opsi hapus file akan langsung membebaskan kuota disk dan slot domain.",
                "Perubahan atau peningkatan paket dilakukan oleh administrator tanpa menghapus file maupun database yang sudah ada.",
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
              text: "Setiap subdomain memiliki folder `public_html` terpisah di dalam direktori rumah akun Anda.",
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
              text: "Gunakan pemilih versi pada tabel `Domain` untuk memindahkan soket PHP-FPM subdomain secara instan. File di dalam `public_html` tetap utuh.",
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
        "Cara mengelola berkas proyek, mengedit kode langsung di browser, mengekstrak arsip ZIP dengan aman, dan memahami batas ukuran unggahan.",
      keywords: "file manager upload zip extract codemirror 1mb 95mb .logs .tmp",
      sections: [
        {
          id: "unggah-dan-ekstrak",
          heading: "Drag-and-Drop Upload & Ekstrak ZIP",
          blocks: [
            {
              type: "p",
              text: "Menu `File Manager` menyediakan pohon direktori di sisi kiri, aksi `File Baru` dan `Folder Baru`, serta unggah multi-file dengan drag-and-drop dan indikator persentase unggahan langsung (0% sampai 100%). Anda juga dapat memilih banyak berkas sekaligus untuk dipindahkan atau dihapus melalui bilah aksi massal di bagian bawah layar.",
            },
            {
              type: "list",
              items: [
                "Ekstraksi arsip `.zip` memvalidasi setiap jalur file agar terlindung dari Zip Slip.",
                "Entri symlink di dalam arsip `.zip` ditolak secara otomatis.",
                "Total ukuran hasil dekompresi selalu diverifikasi terhadap sisa kuota disk akun Anda.",
              ],
            },
          ],
        },
        {
          id: "editor-kode",
          heading: "Editor Kode 1 MiB (CodeMirror 6)",
          blocks: [
            {
              type: "p",
              text: "Klik file teks atau kode (`php`, `html`, `css`, `js`, `json`, `sql`, `env`, dan sejenisnya) untuk membukanya pada editor CodeMirror 6 dengan deteksi sintaks otomatis dan tema mengikuti mode Terang/Gelap.",
            },
            {
              type: "callout",
              tone: "info",
              title: "Batas file editor 1 MiB",
              body: "Gunakan pintasan `Ctrl+S` (atau `Cmd+S` di macOS) untuk menyimpan perubahan. Berkas biner atau teks berukuran di atas 1 MiB ditolak oleh editor dan sebaiknya diunduh melalui aksi `Download` (atau dikelola melalui SFTP bila diaktifkan administrator).",
            },
          ],
        },
        {
          id: "batas-unggah-95mb",
          heading: "Batas Upload Paket & Plafon 95 MB",
          blocks: [
            {
              type: "p",
              text:
                ctx.maxUploadMb !== null
                  ? `Batas upload per permintaan mengikuti kuota paket Anda (saat ini \`${ctx.maxUploadMb} MB\`), dengan plafon sistem maksimal \`95 MB\` agar tetap aman di bawah batas unggahan \`100 MB\` Cloudflare Tunnel.`
                  : "Batas upload per permintaan sesuai kuota paket aktif (plafon sistem `95 MB`) agar tetap aman di bawah batas unggahan `100 MB` Cloudflare Tunnel.",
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
              text: "Buka menu `Database`, masukkan suffix (huruf kecil, angka, atau underscore), lalu sistem akan membentuk nama database dan user dengan pola `<username>_<suffix>` maksimal 32 karakter.",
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
                : "Tautan phpMyAdmin akan tampil di halaman `Database` begitu URL layanan dikonfigurasi oleh administrator.",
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
        "Panduan menyambungkan FileZilla atau WinSCP melalui SFTP chroot serta membuka Web Terminal bila diaktifkan pada server.",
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
                : "Saat ini akses SFTP tidak diaktifkan oleh administrator. Gunakan File Manager di menu `File Manager` untuk mengelola seluruh berkas proyek.",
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
              text: "Sesi SFTP dikunci menggunakan `ChrootDirectory` sehingga Anda hanya dapat mengakses direktori hosting milik akun sendiri.",
            },
          ],
        },
        {
          id: "reset-password-sftp",
          heading: "Reset Password SFTP",
          blocks: [
            {
              type: "p",
              text: "Bila SFTP aktif, Anda dapat membuat ulang password melalui kartu SFTP di halaman `File Manager` atau bagian Keamanan di halaman `Pengaturan`. Password baru dikirim aman ke sistem dan hanya ditampilkan satu kali.",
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
                ? "Web Terminal tersedia pada server ini. Buka menu `Web Terminal` di sidebar grup Hosting (atau melalui Command Palette `Ctrl+K`). Masuk menggunakan username hosting dan password SFTP/OS akun Anda."
                : "Web Terminal belum diaktifkan pada server ini. Untuk sementara gunakan File Manager di menu `File Manager`, atau tanyakan ke pengelola server bila memerlukan akses terminal.",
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
        "Cara memfilter, membungkus baris panjang, mendiagnosis error HTTP 500 PHP, dan membersihkan file log terisolasi per akun.",
      keywords: "error logs apache php 500 tail 50 100 200 500 wrap clear",
      sections: [
        {
          id: "filter-baris-wrap",
          heading: "Filter Baris 50-500 & Mode Wrap",
          blocks: [
            {
              type: "p",
              text: "Menu `Log` menampilkan baris terakhir dari file `.logs/error.log` akun Anda (dibatasi maksimal 64 KiB) agar tidak membebani memori browser maupun server. Tersedia filter tingkat `Semua | Error | Warning` dan pencarian kata kunci dengan pintasan `/`.",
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
              text: "Aktifkan tombol `Wrap` untuk membungkus stack trace panjang pada layar kecil, atau klik `Salin` bila perlu membagikan kutipan log ke administrator.",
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
                    "Direktif Apache yang tidak didukung pada `mpm_event` dapat memicu HTTP 500. Uji dengan menonaktifkan baris terakhir yang diubah.",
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
      keywords: "troubleshooting pemecahan masalah 403 404 413 500 502 error",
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
                ["413 Too Large", "Ukuran file melebihi batas upload paket atau plafon 95 MB", "Kompres aset atau hapus folder vendor sementara agar tidak melebihi batas paket"],
                ["500 Server Error", "Syntax error PHP, ekstensi hilang, atau kegagalan koneksi DB", "Buka menu Log dan periksa 100 baris terakhir .logs/error.log"],
                ["502 Bad Gateway", "Soket PHP-FPM subdomain tidak merespons atau sedang restart", "Muat ulang halaman beberapa saat lagi atau hubungi administrator server"],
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
              ],
            },
          ],
        },
        {
          id: "hubungi-admin",
          heading: "Menghubungi Administrator",
          blocks: [
            {
              type: "p",
              text: "Apabila kendala tidak terselesaikan setelah memeriksa log dan batas kuota, hubungi administrator hosting dengan menyertakan informasi berikut agar penanganan lebih cepat.",
            },
            {
              type: "list",
              items: [
                `Username akun Anda (\`${ctx.username}\`) dan nama subdomain yang bermasalah.`,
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
              text: "HostPanel adalah layanan shared hosting skala kampus/proyek kuliah yang berjalan di dalam container LXD `hosting-server` untuk kebutuhan praktikum, tugas, dan publikasi proyek web.",
            },
            {
              type: "list",
              items: [
                `Web server Apache2 dengan VirtualHost subdomain \`*.${ctx.baseDomain}\`.`,
                `Runtime PHP-FPM multi-versi (${phpList}) yang dapat dipilih per domain.`,
                "Database MariaDB dengan akses pengelolaan melalui phpMyAdmin.",
                "File Manager berbasis web, editor teks, unggah dan ekstrak arsip ZIP, serta pemantauan error log.",
                "Akses SFTP terisolasi (chroot) dan Web Terminal apabila diaktifkan oleh administrator.",
              ],
            },
          ],
        },
        {
          id: "pendaftaran-dan-persetujuan",
          heading: "2. Pendaftaran Akun, Verifikasi, & Persetujuan Administrator",
          blocks: [
            {
              type: "p",
              text: "Pengguna dapat mendaftar menggunakan alamat email dan password atau melalui penyedia identitas Google OAuth apabila fitur tersebut diaktifkan pada server.",
            },
            {
              type: "p",
              text: "Seluruh akun baru wajib menyelesaikan verifikasi email dan melunasi tagihan registrasi (QRIS, transfer bank, atau e-wallet sesuai instruksi di `/panel/pending` dan konfirmasi WhatsApp). Lingkungan hosting (direktori akun, VirtualHost, dan akses SFTP) disiapkan setelah administrator mengonfirmasi pembayaran.",
            },
          ],
        },
        {
          id: "paket-dan-kuota",
          heading: "3. Paket Hosting & Batasan Kuota",
          blocks: [
            {
              type: "p",
              text: "Setiap akun terikat pada paket hosting yang dipilih saat pendaftaran atau ditetapkan oleh administrator. Batasan mencakup kuota ruang disk, jumlah maksimal subdomain, jumlah maksimal database MariaDB, serta batas ukuran unggah file per permintaan.",
            },
            {
              type: "p",
              text: "Pengguna aktif dapat mengajukan upgrade ke paket yang lebih tinggi melalui `/panel/billing` (siklus penuh 1, 3, atau 6 bulan dengan konversi proporsional sisa hari aktif menjadi hari bonus). Sistem mengirim email pengingat pada H-7 sebelum masa aktif berakhir; jika melewati masa berlaku, akun ditangguhkan otomatis (`suspended` tagihan) hingga tagihan perpanjangan dilunasi di `/panel/billing`.",
            },
            {
              type: "p",
              text:
                ctx.maxUploadMb !== null
                  ? `Ukuran unggah file pada paket Anda saat ini dibatasi maksimal ${ctx.maxUploadMb} MB (dengan plafon sistem 95 MB agar tetap selaras dengan batas permintaan Cloudflare Tunnel). Permintaan perubahan paket atau penyesuaian kuota dilakukan melalui administrator.`
                  : "Ukuran unggah file sesuai kuota paket aktif (plafon sistem 95 MB agar tetap selaras dengan batas permintaan Cloudflare Tunnel). Permintaan perubahan paket atau penyesuaian kuota dilakukan melalui administrator.",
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
                "Melakukan serangan jaringan, pemindaian port tanpa izin, DoS, atau upaya eskalasi hak akses.",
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
              text: "Segera lakukan reset password melalui panel apabila Anda menduga adanya akses tidak sah, dan laporkan kejadian tersebut kepada administrator.",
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
              text: "Pengguna tetap dianjurkan menyimpan salinan cadangan (backup) mandiri atas berkas aplikasi dan ekspor database MariaDB secara berkala.",
            },
          ],
        },
        {
          id: "penangguhan-dan-penghentian",
          heading: "7. Penangguhan & Penghentian Akun",
          blocks: [
            {
              type: "p",
              text: "Administrator berhak menangguhkan akun yang melanggar Ketentuan Layanan, membahayakan stabilitas server, atau terindikasi mengalami kompromi keamanan. Saat ditangguhkan, akses panel, VirtualHost, dan SFTP dihentikan sementara hingga tinjauan selesai.",
            },
            {
              type: "p",
              text: "Penghapusan akun bersifat permanen dan mencakup penghapusan seluruh database MariaDB, VirtualHost, akun SFTP Linux, berkas direktori pengguna, serta catatan akun di sistem.",
            },
          ],
        },
        {
          id: "perubahan-dan-kontak",
          heading: "8. Perubahan Ketentuan & Kontak Pengelola",
          blocks: [
            {
              type: "p",
              text: "Aturan ini dapat disesuaikan seiring perkembangan proyek atau kebutuhan server. Tanggal pembaruan terakhir selalu dicantumkan di bagian atas halaman ini.",
            },
            {
              type: "p",
              text: "Jika ada pertanyaan mengenai aturan penggunaan, kuota, atau ingin menghapus akun, hubungi pengelola server melalui kontak bantuan yang tersedia di `Pengaturan` atau halaman `/docs`.",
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
                "Identitas teknis: username hosting / SFTP, pilihan paket hosting, serta versi PHP yang dipilih.",
                "Metadata sumber daya: daftar subdomain yang dibuat, nama database MariaDB, nama user database, dan total pemakaian disk.",
              ],
            },
            {
              type: "p",
              text: "Password login panel disimpan dalam bentuk hash bcrypt, sedangkan password database MariaDB dan password SFTP tidak disimpan dalam database kontrol panel.",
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
              text: "Gerbang autentikasi (masuk, pendaftaran, dan permintaan reset password) dapat menggunakan Cloudflare Turnstile untuk melindungi layanan dari bot dan penyalahgunaan otomatis.",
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
              text: "Data akun dan sumber daya disimpan selama akun aktif. Komunikasi antara browser dan server dilindungi dengan enkripsi HTTPS, pembatasan akses berbasis kepemilikan akun, serta pencabutan sesi seketika ketika password diatur ulang atau akun ditangguhkan.",
            },
            {
              type: "p",
              text: "Apabila akun dihapus oleh administrator, seluruh berkas hosting, database MariaDB, VirtualHost, akun SFTP, serta baris pengguna pada SQLite akan dihapus secara permanen. Catatan Log Audit dapat dipertahankan seperlunya untuk jejak keamanan sistem.",
            },
          ],
        },
        {
          id: "hak-pengguna",
          heading: "8. Hak Pengguna & Pembaruan Kebijakan",
          blocks: [
            {
              type: "p",
              text: "Pengguna berhak melihat informasi akun, mengelola atau menghapus domain dan database miliknya, mengganti password, serta mengajukan permintaan perbaikan atau penghapusan akun kepada administrator hosting.",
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
