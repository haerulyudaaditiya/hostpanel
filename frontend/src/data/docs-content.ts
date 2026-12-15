export type DocGroup =
  | "MULAI CEPAT"
  | "HOSTING & RUNTIME"
  | "DATABASE & AKSES"
  | "OPERASIONAL";

export const DOCS_GROUP_ORDER: readonly DocGroup[] = [
  "MULAI CEPAT",
  "HOSTING & RUNTIME",
  "DATABASE & AKSES",
  "OPERASIONAL",
];

export interface DocsRuntimeContext {
  baseDomain: string;
  username: string;
  phpVersions: readonly string[];
  maxUploadMb: number;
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
  keywords: string;
  showFullHero?: boolean;
  sections: readonly DocSection[];
}

export function buildDocsArticles(ctx: DocsRuntimeContext): readonly DocArticle[] {
  const phpList = ctx.phpVersions.join(", ");
  const dbSample = `${ctx.username}_app`;
  const sftpTarget = `sftp://${ctx.sftpHost || ctx.baseDomain}:${ctx.sftpPort || 22}`;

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
        "Referensi operasional HostPanel untuk mengelola subdomain PHP multi-versi, database MariaDB, File Manager, dan pemantauan error log dalam container terisolasi.",
      keywords: "ringkasan overview arsitektur apache php mariadb hostpanel",
      showFullHero: true,
      sections: [
        {
          id: "host-runtime",
          heading: "Host & Runtime",
          blocks: [
            {
              type: "p",
              text: "Seluruh aplikasi client berjalan di dalam container LXD `hosting-server` berbasis Ubuntu 24.04 LTS dengan konfigurasi layanan berikut.",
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
                  value: `${ctx.maxUploadMb} MB per permintaan`,
                  copyValue: `${ctx.maxUploadMb} MB`,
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
              text: "Setiap akun client memiliki direktori terisolasi di `/home/hosting/<username>` dengan file log error gabungan di `.logs/error.log` agar diagnosa tetap aman dan tidak saling mengganggu antar akun.",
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
                ["Batas Upload", `<= ${ctx.maxUploadMb} MB`, "Ceiling global 95 MB di bawah proxy 100 MB"],
                ["Editor Kode", "CodeMirror 6 (UTF-8)", "Batas 1 MiB per file teks"],
                ["SFTP", ctx.sftpEnabled ? "Aktif (Port 22)" : "Opsional (Nonaktif)", "ChrootDirectory terisolasi per akun"],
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
                "Manajemen subdomain satu level dengan switcher PHP 8.2, 8.3, dan 8.4 langsung di baris tabel.",
                "File Manager berbasis browser dengan pohon direktori, File Baru, Folder Baru, unggah drag-and-drop berindikator progres, ekstraksi ZIP aman, dan pindah/hapus massal.",
                "Database MariaDB dengan pembuat password acak sekali tampil, reset password, dan tautan phpMyAdmin.",
                "Viewer Error Logs untuk membaca 50 hingga 500 baris terakhir (batas 64 KiB), lengkap dengan filter Error/Warn, pencarian, mode wrap, dan bersihkan log.",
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
      duration: "2 min",
      keywords: "mulai cepat quickstart deploy pertama register approval subdomain zip",
      sections: [
        {
          id: "registrasi-approval",
          heading: "1. Registrasi & Approval Admin",
          blocks: [
            {
              type: "steps",
              items: [
                {
                  title: "Daftar melalui halaman /register",
                  detail:
                    "Isi nama lengkap, username (3 sampai 16 karakter, diawali huruf kecil, diikuti huruf kecil atau angka), email aktif, password minimal 8 karakter, dan pilih paket hosting yang tersedia.",
                },
                {
                  title: "Tunggu persetujuan administrator",
                  detail:
                    "Akun baru berstatus pending hingga administrator menyetujui pendaftaran, mengaktifkan akun, dan menyiapkan direktori hosting beserta kuota paket Anda.",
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
              text: "Setelah akun berstatus `active`, buka menu `Domains` di sidebar lalu klik tombol `Buat Subdomain`. Masukkan nama satu level tanpa titik (contoh `tugas1`) dan pilih versi PHP sesuai kebutuhan proyek.",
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
                    "Buka menu `Files`, masuk ke direktori `<subdomain>/public_html`, seret file `.zip` ke area unggah, lalu klik `Extract ZIP` pada baris file tersebut.",
                },
              ],
            },
            {
              type: "callout",
              tone: "info",
              title: "Hapus file starter bawaan jika perlu",
              body: "Saat subdomain baru dibuat, sistem menempatkan file `index.html` awal. Jika proyek Anda memakai `index.php`, pastikan `index.html` bawaan dihapus atau ditimpa agar tidak memprioritaskan halaman awal.",
            },
          ],
        },
        {
          id: "verifikasi-tayang",
          heading: "4. Verifikasi & Cek Error Logs",
          blocks: [
            {
              type: "p",
              text: "Klik tautan eksternal pada baris subdomain di halaman `Domains` untuk membuka situs Anda. Bila muncul halaman kosong atau status HTTP 500, periksa menu `Logs` untuk membaca pesan fatal PHP terbaru.",
            },
          ],
        },
      ],
    },
    {
      slug: "akun-dan-paket",
      group: "MULAI CEPAT",
      title: "Akun, Approval & Kuota",
      description:
        "Memahami siklus status akun HostPanel, alokasi kuota per paket, serta perilaku sistem ketika pemakaian mendekati atau mencapai batas.",
      keywords: "akun approval pending active suspended kuota quota 70 90 100 paket",
      sections: [
        {
          id: "alur-approval",
          heading: "Alur Approval Akun",
          blocks: [
            {
              type: "table",
              headers: ["Status Akun", "Akses Panel", "Keterangan"],
              rows: [
                ["pending", "Terbatas (/panel/pending)", "Menunggu peninjauan dan provisi direktori oleh administrator"],
                ["active", "Penuh (/panel/*)", "Seluruh fitur hosting, database, file, dan log dapat digunakan"],
                ["suspended", "Diblokir sementara", "Situs dinonaktifkan dan sesi login dicabut hingga diaktifkan kembali"],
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
                "Perubahan atau upgrade paket dilakukan oleh administrator tanpa menghapus file maupun database yang sudah ada.",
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
              text: "Gunakan switcher segmen pada tabel `Domains` untuk memindahkan soket PHP-FPM subdomain secara instan. File di dalam `public_html` tetap utuh.",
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
              text: "Menu `Files` menyediakan pohon direktori di sisi kiri, aksi `File Baru` dan `Folder Baru`, serta unggah multi-file dengan drag-and-drop dan indikator persentase unggahan langsung (0% sampai 100%). Anda juga dapat memilih banyak berkas sekaligus untuk dipindahkan atau dihapus lewat bilah aksi massal di bagian bawah layar.",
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
              text: "Klik file teks atau kode (`php`, `html`, `css`, `js`, `json`, `sql`, `env`, dan sejenisnya) untuk membukanya pada editor CodeMirror 6 dengan deteksi sintaks otomatis dan tema mengikuti Light/Dark mode.",
            },
            {
              type: "callout",
              tone: "info",
              title: "Batas file editor 1 MiB",
              body: "Gunakan shortcut `Ctrl+S` (atau `Cmd+S` di macOS) untuk menyimpan perubahan. Berkas biner atau teks berukuran di atas 1 MiB ditolak oleh editor dan sebaiknya diunduh lewat aksi `Download` (atau dikelola via SFTP bila diaktifkan administrator).",
            },
          ],
        },
        {
          id: "batas-unggah-95mb",
          heading: "Batas Unggah Maksimal 95 MB",
          blocks: [
            {
              type: "p",
              text: `Batas unggah per permintaan mengikuti konfigurasi paket Anda (saat ini \`${ctx.maxUploadMb} MB\`) dan dibatasi secara global pada maksimal \`95 MB\` agar selalu aman di bawah ceiling proxy Cloudflare Free (100 MB).`,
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
              text: "Buka menu `Databases`, masukkan suffix (huruf kecil, angka, atau underscore), lalu sistem akan membentuk nama database dan user dengan pola `<username>_<suffix>` maksimal 32 karakter.",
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
              text: "Jika proyek Anda memakai ekstensi `mysqli`, gunakan contoh berikut dan sesuaikan nama database serta password dari modal pembuatan database.",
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
                ? `Gunakan tombol **Buka phpMyAdmin** di halaman \`Databases\` untuk mengimpor file SQL, meninjau struktur tabel, dan menjalankan query melalui browser.`
                : "Tautan phpMyAdmin akan tampil di halaman `Databases` begitu URL layanan dikonfigurasi oleh administrator.",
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
      keywords: "sftp filezilla winscp ssh port 22 chroot web terminal ttyd",
      sections: [
        {
          id: "konfigurasi-sftp",
          heading: "Konfigurasi SFTP (FileZilla)",
          blocks: [
            {
              type: "p",
              text: ctx.sftpEnabled
                ? "Akses SFTP aktif di server ini. Masukkan detail koneksi berikut pada FileZilla atau WinSCP dengan protokol SFTP (SSH File Transfer Protocol)."
                : "Saat ini akses SFTP tidak diaktifkan oleh administrator. Gunakan Web File Manager di menu `Files` untuk mengelola seluruh berkas proyek.",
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
                  value: String(ctx.sftpPort || 22),
                  copyValue: String(ctx.sftpPort || 22),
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
              text: "Bila SFTP aktif, Anda dapat membuat ulang password melalui kartu SFTP di halaman `Files` atau bagian Keamanan di halaman `Settings`. Password baru dikirim aman ke sistem dan hanya ditampilkan satu kali.",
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
                ? "Web Terminal tersedia pada server ini. Anda dapat membukanya melalui item `Terminal` di sidebar grup Hosting atau melalui Command Palette (`Ctrl+K`)."
                : "Web Terminal belum dikonfigurasi pada server ini. Hubungi administrator apabila memerlukan akses terminal berbasis browser.",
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
        "Cara memfilter, membungkus baris panjang, mendiagnosa error HTTP 500 PHP, dan membersihkan file log terisolasi per akun.",
      keywords: "error logs apache php 500 tail 50 100 200 500 wrap clear",
      sections: [
        {
          id: "filter-baris-wrap",
          heading: "Filter Baris 50-500 & Mode Wrap",
          blocks: [
            {
              type: "p",
              text: "Menu `Logs` menampilkan baris terakhir dari file `.logs/error.log` akun Anda (dibatasi maksimal 64 KiB) agar tidak membebani memori browser maupun server. Tersedia filter tingkat `Semua | Error | Warn` dan pencarian kata kunci dengan shortcut `/`.",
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
          id: "diagnosa-500",
          heading: "Diagnosa Error 500 PHP",
          blocks: [
            {
              type: "steps",
              items: [
                {
                  title: "Periksa syntax error atau fungsi deprecated",
                  detail:
                    "Pastikan versi PHP di menu `Domains` sesuai dengan proyek Anda. Kesalahan parse biasanya menampilkan nama file dan nomor baris tepat di baris terakhir log.",
                },
                {
                  title: "Cek kredensial database dan file .env",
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
                ["413 Too Large", "Ukuran file melebihi batas unggahan paket atau proxy", "Kompres aset atau hapus folder vendor sementara agar <= 95 MB"],
                ["500 Server Error", "Syntax error PHP, ekstensi hilang, atau kegagalan koneksi DB", "Buka menu Logs dan periksa 100 baris terakhir .logs/error.log"],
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
                "`Access denied for user`: Reset password database di menu `Databases`, lalu perbarui file konfigurasi aplikasi.",
                "`Connection refused`: Pastikan aplikasi memakai host `127.0.0.1` (bukan nama domain publik).",
                "`Quota exceeded`: Bersihkan arsip `.zip` lama di `Files` atau hapus subdomain yang sudah tidak dipakai.",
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
              text: "Apabila kendala tidak terselesaikan setelah mengecek log dan batas kuota, hubungi administrator hosting dengan menyertakan informasi berikut agar penanganan lebih cepat.",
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
  ];
}
