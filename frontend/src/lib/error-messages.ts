import { ApiError } from "@/lib/api";

const ERROR_CODE_MESSAGES: Record<string, string> = {
  INVALID_2FA_CODE: "Kode 2FA tidak valid atau sudah digunakan.",
  INVALID_CHALLENGE: "Sesi verifikasi 2FA kedaluwarsa. Masuk ulang untuk melanjutkan.",
  RATE_LIMITED: "Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.",
  QUOTA_EXCEEDED: "Kuota paket sudah penuh. Hapus data lama atau tingkatkan paket.",
  DEPLOY_IN_PROGRESS: "Deploy sedang berjalan untuk domain ini. Tunggu hingga selesai.",
  CRON_ALREADY_RUNNING: "Cron job ini sedang berjalan. Tunggu hingga selesai.",
  CRON_BUSY: "Antrean cron server sedang penuh. Coba lagi beberapa saat.",
  FRAMEWORK_ACTION_IN_PROGRESS:
    "Aksi framework sedang berjalan untuk domain ini. Tunggu hingga selesai.",
  GITHUB_NOT_CONNECTED: "Hubungkan akun GitHub terlebih dahulu di menu Pengaturan.",
  GITHUB_APP_NOT_INSTALLED: "Pasang GitHub App terlebih dahulu untuk memilih repository.",
  GITHUB_TOKEN_REVOKED: "Koneksi GitHub kedaluwarsa atau dicabut.",
  GIT_DEPLOY_FAILED: "Deploy gagal dijalankan. Periksa riwayat log deploy.",
  BACKUP_TOO_LARGE: "Ukuran cadangan melebihi batas yang diizinkan.",
  BACKUP_IN_PROGRESS: "Proses cadangan atau pemulihan lain masih berjalan.",
  FILE_OP_IN_PROGRESS: "Operasi file lain sedang berjalan. Tunggu sebentar lalu coba lagi.",
  FILE_TOO_LARGE: "Ukuran file melebihi batas yang diizinkan.",
  UPLOAD_TOO_LARGE: "Ukuran unggahan melebihi batas paket.",
  ARCHIVE_TOO_LARGE: "Ukuran hasil ekstrak arsip melebihi batas atau sisa kuota.",
  TOO_MANY_ENTRIES: "Jumlah file di dalam arsip melebihi batas maksimal.",
  INVALID_ARCHIVE: "File arsip ZIP rusak atau tidak valid.",
  BINARY_FILE: "File biner tidak dapat dibuka di editor teks.",
  CONFLICT: "Data sudah ada atau sedang digunakan.",
  UNPAID_INVOICE_EXISTS:
    "Masih ada tagihan yang belum dibayar. Selesaikan atau batalkan terlebih dahulu.",
  BILLING_APPROVAL_REQUIRED:
    "Akun ini memiliki tagihan registrasi belum dibayar. Konfirmasi pembayaran lewat menu Tagihan.",
  SYMLINK_FORBIDDEN: "Symlink tidak diizinkan untuk operasi ini.",
  ZIP_SYMLINK_FORBIDDEN: "Arsip ZIP mengandung symlink yang tidak diizinkan.",
  ZIP_SLIP: "Struktur path di dalam arsip ZIP tidak aman dan ditolak.",
  PATH_FORBIDDEN: "Path ini dilindungi sistem dan tidak dapat diakses.",
  VALIDATION_ERROR: "Data yang dimasukkan tidak valid. Periksa kembali isian Anda.",
  INVALID_CREDENTIALS: "Email atau password salah.",
  INVALID_CURRENT_PASSWORD: "Password saat ini salah.",
  INVALID_PLAN: "Paket yang dipilih tidak valid atau sudah tidak aktif.",
  INVALID_TOKEN: "Tautan tidak valid atau sudah digunakan.",
  TOKEN_EXPIRED: "Tautan sudah kedaluwarsa. Minta tautan baru.",
  TURNSTILE_FAILED: "Verifikasi keamanan gagal. Muat ulang halaman lalu coba lagi.",
  OAUTH_FAILED: "Gagal memverifikasi akun. Silakan coba lagi.",
  ADMIN_SSO_BLOCKED: "Akun admin tidak dapat masuk dengan SSO. Gunakan email dan password.",
  GOOGLE_ALREADY_LINKED: "Akun Google ini sudah terhubung dengan akun HostPanel lain.",
  GITHUB_ALREADY_LINKED: "Akun GitHub ini sudah terhubung dengan akun HostPanel lain.",
  LAST_AUTH_METHOD: "Atur password terlebih dahulu sebelum memutuskan koneksi akun ini.",
  UNAUTHORIZED: "Sesi berakhir. Silakan masuk kembali.",
  FORBIDDEN: "Anda tidak memiliki izin untuk tindakan ini.",
  CSRF_FAILED: "Permintaan ditolak demi keamanan. Muat ulang halaman lalu coba lagi.",
  NOT_FOUND: "Data yang diminta tidak ditemukan.",
  INVALID_STATE: "Tindakan tidak sesuai dengan status akun atau data saat ini.",
  EMAIL_NOT_VERIFIED: "Email belum diverifikasi. Periksa kotak masuk atau kirim ulang tautan.",
  ACCOUNT_ONBOARDING: "Penyiapan akun belum selesai.",
  ACCOUNT_PENDING: "Akun masih menunggu verifikasi pembayaran dan aktivasi admin.",
  ACCOUNT_SUSPENDED: "Akun sedang ditangguhkan. Hubungi admin untuk informasi lebih lanjut.",
  ACCOUNT_ADMIN_SUSPENDED: "Akun ditangguhkan oleh admin. Hubungi admin untuk mengaktifkan kembali.",
  MAINTENANCE_MODE: "Situs sedang dalam mode pemeliharaan.",
  FEATURE_DISABLED: "Fitur ini belum diaktifkan di server.",
  SERVICE_READ_ONLY: "Layanan ini tidak dapat dikendalikan dari panel.",
  SERVICE_CONTROL_FAILED: "Gagal menjalankan perintah pada layanan. Periksa status kontainer.",
  UPLOAD_ABORTED: "Unggahan dibatalkan.",
  NETWORK_ERROR: "Koneksi ke server terputus. Periksa jaringan lalu coba lagi.",
  INVALID_RESPONSE: "Respons server tidak dapat dibaca. Coba lagi.",
  INTERNAL_ERROR: "Terjadi gangguan pada server. Coba beberapa saat lagi.",
};

function messageByStatus(status: number): string | null {
  if (status === 401) return ERROR_CODE_MESSAGES.UNAUTHORIZED;
  if (status === 403) return ERROR_CODE_MESSAGES.FORBIDDEN;
  if (status === 404) return ERROR_CODE_MESSAGES.NOT_FOUND;
  if (status === 409) return ERROR_CODE_MESSAGES.CONFLICT;
  if (status === 413) return ERROR_CODE_MESSAGES.UPLOAD_TOO_LARGE;
  if (status === 429) return ERROR_CODE_MESSAGES.RATE_LIMITED;
  if (status >= 500) return ERROR_CODE_MESSAGES.INTERNAL_ERROR;
  return null;
}

export function formatApiError(
  err: unknown,
  fallback = "Permintaan gagal diproses. Coba lagi.",
): string {
  if (!(err instanceof ApiError)) {
    return fallback;
  }
  const mapped = ERROR_CODE_MESSAGES[err.code];
  if (mapped) {
    return mapped;
  }
  return messageByStatus(err.status) ?? fallback;
}

export function formatOAuthError(code: string | null): string | null {
  if (!code) {
    return null;
  }
  switch (code) {
    case "disabled":
    case "oauth_disabled":
      return "Layanan masuk pihak ketiga saat ini belum tersedia.";
    case "admin_sso_blocked":
      return "Akun admin tidak dapat masuk dengan GitHub. Gunakan email dan password.";
    case "admin_oauth_forbidden":
      return "Akun admin tidak dapat masuk dengan Google. Gunakan email dan password.";
    case "google_already_linked":
      return "Akun Google ini sudah terhubung dengan akun HostPanel lain.";
    case "github_already_linked":
      return "Akun GitHub ini sudah terhubung dengan akun HostPanel lain.";
    case "github_app_already_linked":
      return "Instalasi GitHub App ini sudah terhubung dengan akun HostPanel lain.";
    case "github_required":
      return "Hubungkan akun GitHub terlebih dahulu sebelum memasang GitHub App.";
    case "github_app_owner_mismatch":
      return "Instalasi GitHub App harus milik akun GitHub yang terhubung dengan akun Anda.";
    case "LAST_AUTH_METHOD":
      return "Atur password terlebih dahulu sebelum memutuskan koneksi akun ini.";
    case "account_suspended":
      return "Akun Anda sedang ditangguhkan. Hubungi admin untuk mengaktifkannya kembali.";
    case "email_not_verified":
      return "Email pada akun Anda belum terverifikasi.";
    case "oauth_conflict":
      return "Email ini sudah terhubung dengan akun lain.";
    case "cancelled":
    case "access_denied":
      return "Proses autentikasi dibatalkan.";
    case "impersonation_blocked":
      return "Tindakan ini tidak diizinkan selama mode bantuan admin.";
    case "session":
    case "session_mismatch":
    case "unauthorized":
      return "Sesi Anda tidak dapat diverifikasi. Silakan masuk kembali.";
    case "oauth_failed":
    default:
      return "Gagal memverifikasi akun. Silakan coba lagi atau gunakan email dan password.";
  }
}
