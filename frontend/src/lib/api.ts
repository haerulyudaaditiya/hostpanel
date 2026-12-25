export interface Plan {
  id: number;
  name: string;
  price_idr: number;
  max_domains: number;
  max_databases: number;
  disk_quota_mb: number;
  max_upload_mb: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type UserRole = "admin" | "user";
export type UserStatus = "onboarding" | "pending" | "active" | "suspended";
export type SuspendReason = "billing" | "admin";
export type BillingCycleMonths = 1 | 3 | 6;
export type InvoiceType = "registration" | "renewal" | "upgrade";
export type InvoiceStatus = "unpaid" | "paid" | "cancelled" | "expired";

export interface User {
  id: number;
  name: string;
  username: string | null;
  email: string;
  has_password: boolean;
  google_linked: boolean;
  github_connected: boolean;
  github_username: string;
  github_app_installed: boolean;
  github_installation_account: string;
  email_verified: boolean;
  email_verified_at: string | null;
  role: UserRole;
  status: UserStatus;
  plan_id: number | null;
  expires_at: string | null;
  suspend_reason: SuspendReason | null;
  totp_enabled: boolean;
  created_at: string;
  updated_at: string;
  plan?: Plan;
  unpaid_registration_invoice_number?: string;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  turnstile_token?: string;
}

export interface OnboardingInput {
  plan_id: number;
  months?: BillingCycleMonths;
}

export interface ForgotPasswordInput {
  email: string;
  turnstile_token?: string;
}

export interface ResetPasswordInput {
  token: string;
  new_password: string;
}

export interface LoginInput {
  email: string;
  password: string;
  turnstile_token?: string;
}

export type LoginResponse =
  | { requires_2fa: true; challenge_token: string }
  | { requires_2fa: false; user: User };

export interface Verify2FALoginInput {
  challenge_token?: string;
  code: string;
}

export interface Setup2FAResult {
  secret: string;
  otpauth_url: string;
}

export interface Enable2FAInput {
  current_password: string;
  code: string;
}

export interface Enable2FAResult {
  totp_enabled: boolean;
  recovery_codes: string[];
}

export interface Disable2FAInput {
  current_password: string;
  code: string;
}

export interface ChangePasswordInput {
  current_password?: string;
  new_password: string;
}

export interface PublicStatus {
  brand_name: string;
  base_domain: string;
  announcement: string;
  google_oauth_enabled: boolean;
  github_oauth_enabled: boolean;
  github_app_enabled: boolean;
  turnstile_site_key: string;
  support_whatsapp_url: string;
  support_email: string;
}

export interface ImpersonatorInfo {
  id: number;
  username: string;
}

export interface AuthMeResponse {
  user: User;
  impersonated_by: ImpersonatorInfo | null;
}

export interface HostMetrics {
  cpu_percent: number;
  ram_used_bytes: number;
  ram_total_bytes: number;
  ram_used_percent: number;
  disk_used_bytes: number;
  disk_total_bytes: number;
  disk_used_percent: number;
}

export interface ServiceStatus {
  container: string;
  apache: string;
  mariadb: string;
  ssh: string;
  web_terminal: string;
  cloudflared: string;
}

export interface AdminCounts {
  users_total: number;
  users_onboarding: number;
  users_pending: number;
  users_active: number;
  users_suspended: number;
  domains_total: number;
  databases_total: number;
  plans_total: number;
}

export interface AdminOverview {
  host: HostMetrics;
  services: ServiceStatus;
  counts: AdminCounts;
}

export interface ApproveUserResult {
  user: User;
  sftp_enabled: boolean;
}

export interface ResetPasswordResult {
  user_id: number;
  username: string;
  temporary_password: string;
}

export interface PlanInput {
  name: string;
  price_idr: number;
  max_domains: number;
  max_databases: number;
  disk_quota_mb: number;
  max_upload_mb: number;
  is_active: boolean;
}

export interface AdminDomain {
  id: number;
  user_id: number;
  username: string;
  subdomain: string;
  full_domain: string;
  php_version: string;
  created_at: string;
  updated_at: string;
}

export interface AdminDatabase {
  id: number;
  user_id: number;
  username?: string;
  db_name: string;
  db_user: string;
  size_bytes: number | null;
  created_at: string;
}

export interface AdminResources {
  domains: AdminDomain[];
  databases: AdminDatabase[];
  total_database_bytes: number | null;
}

export type AuditLogCategory =
  | "all"
  | "auth"
  | "domain"
  | "database"
  | "backup"
  | "admin"
  | "impersonation";
export type AuditLogRange = "24h" | "7d" | "30d" | "all";

export interface AuditLog {
  id: number;
  actor_user_id: number | null;
  actor_username: string | null;
  target_user_id: number | null;
  target_username: string | null;
  category: string;
  action: string;
  target_type: string;
  target_id: string;
  details: string;
  ip_address: string;
  created_at: string;
}

export interface AuditLogPage {
  items: AuditLog[];
  total: number;
  page: number;
  limit: number;
  offset: number;
}

export interface AuditLogQuery {
  limit?: number;
  offset?: number;
  page?: number;
  q?: string;
  category?: AuditLogCategory;
  range?: AuditLogRange;
}

export interface LoadAverage {
  one: number;
  five: number;
  fifteen: number;
}

export interface RAMMetrics {
  total_bytes: number;
  used_bytes: number;
  available_bytes: number;
  percent: number;
}

export interface DiskMountMetrics {
  mount: string;
  label: string;
  total_bytes: number;
  used_bytes: number;
  avail_bytes: number;
  percent: number;
}

export interface SystemHostMetrics {
  cpu_percent: number;
  cpu_cores: number;
  load_avg: LoadAverage;
  ram: RAMMetrics;
  uptime_seconds: number;
  disks: DiskMountMetrics[];
}

export interface SystemRuntimeMetrics {
  process_uptime_seconds: number;
  sqlite_status: string;
  sqlite_size_bytes: number;
}

export interface ContainerDisk {
  available: boolean;
  total_bytes: number;
  used_bytes: number;
  avail_bytes: number;
  percent: number;
}

export interface SystemServiceInfo {
  name: string;
  label: string;
  active_state: string;
  sub_state: string;
  uptime_seconds: number;
  controllable: boolean;
}

export interface ContainerHealth {
  name: string;
  state: string;
  disk: ContainerDisk;
  services: SystemServiceInfo[];
  error?: string;
}

export interface SystemHealthResponse {
  collected_at: string;
  host: SystemHostMetrics;
  runtime: SystemRuntimeMetrics;
  container: ContainerHealth;
}

export interface ServiceControlRequest {
  service: string;
  action: "reload" | "restart";
}

export interface ServiceControlResponse {
  service: string;
  action: string;
  state: string;
  cooldown_seconds: number;
  message: string;
}

export interface PanelActivityItem {
  id: number;
  category: string;
  action: string;
  description: string;
  actor_label: string;
  by_admin: boolean;
  ip_address: string;
  created_at: string;
}

export interface PanelActivityPage {
  items: PanelActivityItem[];
  total: number;
  page: number;
  limit: number;
  offset: number;
}

export interface PanelActivityQuery {
  page?: number;
  limit?: number;
  category?: AuditLogCategory;
}

export interface PanelOverview {
  plan: Plan;
  disk_used_bytes: number;
  disk_used_mb: number;
  database_used_bytes: number | null;
  database_used_mb: number | null;
  domains_count: number;
  databases_count: number;
  sftp_enabled: boolean;
  sftp_host?: string;
  sftp_port?: number;
  sftp_username?: string;
  pma_url: string;
  web_terminal_url: string;
  base_domain: string;
  enabled_php_versions: string[];
  default_php_version: string;
  announcement: string;
}

export type DomainStack = "laravel" | "ci4" | "php";

export interface PanelDomain {
  id: number;
  user_id: number;
  subdomain: string;
  full_domain: string;
  php_version: string;
  docroot_subpath: string;
  maintenance_mode: boolean;
  has_index: boolean;
  detected_stack: DomainStack;
  created_at: string;
  updated_at: string;
}

export interface UpdateDomainSettingsInput {
  docroot_subpath: string;
  maintenance_mode: boolean;
}

export interface PHPOptions {
  display_errors: boolean;
  memory_limit_mb: number;
  max_execution_time: number;
  upload_max_mb: number;
  post_max_mb: number;
  enabled_php_versions: string[];
  default_php_version: string;
}

export interface UpdatePHPOptionsInput {
  display_errors: boolean;
  memory_limit_mb: number;
  max_execution_time: number;
}

export interface PHPExtensionsResponse {
  version: string;
  extensions: string[];
}

export type BackupScope = "full" | "files" | "databases";

export interface ClientBackup {
  id: number;
  user_id: number;
  filename: string;
  scope: BackupScope;
  size_bytes: number;
  files_count: number;
  databases: string[];
  note: string;
  created_at: string;
}

export interface PanelBackupsResponse {
  backups: ClientBackup[];
  max_slots: number;
}

export interface CreateBackupInput {
  scope: BackupScope;
  note?: string;
}

export interface RestoreBackupInput {
  restore_files: boolean;
  restore_databases: boolean;
}

export interface RestoreBackupResult {
  restored_files: number;
  restored_databases: string[];
  skipped_databases: string[];
}

export interface CreateDomainInput {
  subdomain: string;
  php_version: string;
}

export interface PanelDatabase {
  id: number;
  user_id: number;
  db_name: string;
  db_user: string;
  size_bytes: number | null;
  created_at: string;
}

export interface PanelDatabasesResponse {
  databases: PanelDatabase[];
  total_size_bytes: number | null;
  pma_url: string;
  db_host: string;
}

export interface CreateDatabaseResult {
  database: PanelDatabase;
  password: string;
  db_host: string;
  pma_url: string;
}

export interface ResetDatabasePasswordResult {
  database: PanelDatabase;
  password: string;
  db_host: string;
}

export interface FileEntry {
  name: string;
  path: string;
  type: "dir" | "file";
  size: number;
  mod_time: string;
}

export interface FileListResponse {
  path: string;
  entries: FileEntry[];
}

export interface FileContentResponse {
  path: string;
  content: string;
  size: number;
}

export interface UploadResult {
  path: string;
  files: FileEntry[];
}

export interface ExtractResult {
  dest_dir: string;
  files_extracted: number;
  bytes_extracted: number;
}

export interface CompressResult {
  path: string;
  name: string;
  size: number;
  files_archived: number;
}

export interface BulkCopyResult {
  copied: number;
  paths: string[];
}

export type PanelLogType = "error" | "access";
export type PanelErrorLogLevel = "all" | "error" | "warning" | "notice";
export type PanelAccessLogStatus = "all" | "2xx3xx" | "4xx" | "5xx";

export interface PanelLogQuery {
  type?: PanelLogType;
  subdomain?: string;
  lines?: number;
  q?: string;
  level?: PanelErrorLogLevel;
  status?: PanelAccessLogStatus;
}

export interface ErrorLogResponse {
  type: PanelLogType;
  subdomain?: string;
  source: string;
  lines: string[];
  content: string;
  exists: boolean;
  available: boolean;
  truncated: boolean;
  total_matched: number;
  max_read_bytes: number;
}

export interface SFTPResetResult {
  username: string;
  password: string;
  host: string;
  port: number;
}

export interface GitHubRepo {
  full_name: string;
  private: boolean;
  default_branch: string;
  updated_at: string;
  html_url: string;
}

export type GitPostDeployPreset = "none" | "composer_install";

export interface DomainGitConfig {
  domain_id: number;
  repo_full_name: string;
  branch: string;
  auto_deploy: boolean;
  post_deploy_preset: GitPostDeployPreset;
  has_webhook_secret: boolean;
  last_commit_sha: string;
  last_commit_message: string;
  last_deploy_status: string;
  last_deployed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface GitDeployLog {
  id: number;
  domain_id: number;
  trigger: "manual" | "webhook";
  commit_sha: string;
  commit_message: string;
  status: "success" | "failed";
  output: string;
  duration_ms: number;
  created_at: string;
}

export interface DomainGitResponse {
  config: DomainGitConfig | null;
  logs: GitDeployLog[];
  webhook_url: string;
}

export interface UpsertDomainGitInput {
  repo_full_name: string;
  branch: string;
  auto_deploy: boolean;
  post_deploy_preset?: GitPostDeployPreset;
  regenerate_secret?: boolean;
}

export interface UpsertDomainGitResponse {
  config: DomainGitConfig;
  webhook_url: string;
  webhook_secret?: string;
}

export interface DomainEnvResponse {
  path: string;
  exists: boolean;
  content: string;
  size: number;
  example_exists: boolean;
  example_filename?: string;
  example_content?: string;
}

export interface SaveDomainEnvResponse {
  path: string;
  size: number;
  lines: number;
}

export type FrameworkAction =
  | "laravel_storage_link"
  | "laravel_optimize_clear"
  | "laravel_migrate"
  | "ci4_cache_clear"
  | "ci4_migrate";

export interface FrameworkActionResult {
  action: FrameworkAction;
  exit_code: number;
  timed_out: boolean;
  duration_ms: number;
  output: string;
}

export type CronCommandType = "laravel_schedule" | "ci4_spark" | "php_script";
export type CronRunStatus = "" | "ok" | "error" | "timeout";

export interface CronJob {
  id: number;
  user_id: number;
  domain_id: number;
  subdomain?: string;
  php_version?: string;
  name: string;
  schedule: string;
  command_type: CronCommandType;
  command_target: string;
  enabled: boolean;
  last_run_at: string | null;
  last_status: CronRunStatus;
  last_exit_code: number | null;
  last_duration_ms: number | null;
  last_output: string;
  created_at: string;
  updated_at: string;
}

export interface CronJobsResponse {
  jobs: CronJob[];
  max_jobs: number;
  timezone: string;
}

export interface CreateCronJobInput {
  domain_id: number;
  name: string;
  schedule: string;
  command_type: CronCommandType;
  command_target: string;
  enabled?: boolean;
}

export interface UpdateCronJobInput {
  domain_id?: number;
  name?: string;
  schedule?: string;
  command_type?: CronCommandType;
  command_target?: string;
  enabled?: boolean;
}

export interface PaymentAccount {
  id: string;
  bank_name: string;
  account_number: string;
  account_holder: string;
  note: string;
}

export interface QRISConfig {
  enabled: boolean;
  merchant_name: string;
  static_payload: string;
  dynamic_amount: boolean;
  note: string;
}

export interface PanelQRISInfo {
  enabled: boolean;
  merchant_name: string;
  dynamic_amount: boolean;
  note: string;
  payload: string;
}

export interface Invoice {
  id: number;
  invoice_number: string;
  user_id: number;
  plan_id: number;
  plan_name: string;
  type: InvoiceType;
  months: BillingCycleMonths;
  amount_idr: number;
  bonus_days: number;
  status: InvoiceStatus;
  admin_note: string;
  paid_at: string | null;
  approved_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface AdminInvoice extends Invoice {
  user_name: string;
  user_email: string;
  user_username: string | null;
  user_status: UserStatus;
  user_email_verified: boolean;
  user_suspend_reason: SuspendReason | null;
}

export interface PanelSubscriptionSummary {
  plan?: Plan;
  status: UserStatus;
  suspend_reason: SuspendReason | null;
  expires_at: string | null;
  email_verified: boolean;
  username: string;
  email: string;
}

export interface UpgradePreviewResponse {
  current_plan: Plan;
  target_plan: Plan;
  months: BillingCycleMonths;
  amount_idr: number;
  remaining_days: number;
  bonus_days: number;
  estimated_expires_at: string;
}

export interface PanelBillingResponse {
  subscription: PanelSubscriptionSummary;
  payment_accounts: PaymentAccount[];
  qris?: PanelQRISInfo;
  support_whatsapp_url: string;
  invoices: Invoice[];
  upgrade_plans: Plan[];
}

export interface ApproveInvoiceResult {
  invoice: Invoice;
  user: User;
  sftp_enabled: boolean;
}

export interface AdminInvoiceQuery {
  status?: InvoiceStatus | "all";
  type?: InvoiceType | "all";
  q?: string;
}

interface ApiSuccessEnvelope<T> {
  data: T;
}

interface ApiErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
  };
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("X-Requested-With", "XMLHttpRequest");

  const hasBody = init.body !== undefined && init.body !== null;
  if (hasBody && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    ...init,
    credentials: "include",
    headers,
  });

  const text = await response.text();
  let parsed: unknown = null;
  if (text.trim() !== "") {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      if (!response.ok) {
        throw new ApiError(response.status, "HTTP_ERROR", response.statusText || "Permintaan gagal");
      }
      throw new ApiError(response.status, "INVALID_RESPONSE", "Respons server tidak valid");
    }
  }

  if (!response.ok) {
    const errPayload = parsed as ApiErrorEnvelope | null;
    const code = errPayload?.error?.code ?? "HTTP_ERROR";
    const message = errPayload?.error?.message ?? (response.statusText || "Permintaan gagal");
    throw new ApiError(response.status, code, message);
  }

  const successPayload = parsed as ApiSuccessEnvelope<T> | null;
  if (!successPayload || !("data" in successPayload)) {
    throw new ApiError(response.status, "INVALID_RESPONSE", "Respons server tidak valid");
  }

  return successPayload.data;
}

function normalizeUser(user: User): User {
  return {
    ...user,
    username: user.username && user.username.trim() !== "" ? user.username : null,
  };
}

export const api = {
  health: (): Promise<{ status: string }> => request<{ status: string }>("/api/health"),

  listPublicPlans: (): Promise<Plan[]> => request<Plan[]>("/api/public/plans"),

  register: async (input: RegisterInput): Promise<User> => {
    const data = await request<{ user: User }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return normalizeUser(data.user);
  },

  onboarding: async (input: OnboardingInput): Promise<User> => {
    const data = await request<{ user: User }>("/api/auth/onboarding", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return normalizeUser(data.user);
  },

  verifyEmail: async (token: string): Promise<User> => {
    const data = await request<{ user: User }>("/api/auth/verify-email", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
    return normalizeUser(data.user);
  },

  resendVerifyEmail: (): Promise<{ already_verified: boolean; status: string }> =>
    request<{ already_verified: boolean; status: string }>("/api/auth/verify-email/resend", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  forgotPassword: (input: ForgotPasswordInput): Promise<{ message: string }> =>
    request<{ message: string }>("/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  resetPassword: (input: ResetPasswordInput): Promise<{ status: string }> =>
    request<{ status: string }>("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  login: async (input: LoginInput): Promise<LoginResponse> => {
    const data = await request<{
      user?: User;
      requires_2fa?: boolean;
      challenge_token?: string;
    }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(input),
    });
    if (data.requires_2fa && data.challenge_token) {
      return { requires_2fa: true, challenge_token: data.challenge_token };
    }
    if (!data.user) {
      throw new ApiError(500, "INTERNAL_ERROR", "Respons login tidak valid.");
    }
    return { requires_2fa: false, user: normalizeUser(data.user) };
  },

  login2FA: async (input: Verify2FALoginInput): Promise<User> => {
    const data = await request<{ user: User }>("/api/auth/login/2fa", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return normalizeUser(data.user);
  },

  setup2FA: (): Promise<Setup2FAResult> =>
    request<Setup2FAResult>("/api/auth/2fa/setup", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  enable2FA: (input: Enable2FAInput): Promise<Enable2FAResult> =>
    request<Enable2FAResult>("/api/auth/2fa/enable", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  disable2FA: (input: Disable2FAInput): Promise<{ totp_enabled: boolean }> =>
    request<{ totp_enabled: boolean }>("/api/auth/2fa/disable", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  logout: (): Promise<{ status: string }> =>
    request<{ status: string }>("/api/auth/logout", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  logoutAll: (): Promise<{ status: string }> =>
    request<{ status: string }>("/api/auth/logout-all", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  me: async (): Promise<AuthMeResponse> => {
    const data = await request<{ user: User; impersonated_by?: ImpersonatorInfo | null }>("/api/auth/me");
    return {
      user: normalizeUser(data.user),
      impersonated_by: data.impersonated_by ?? null,
    };
  },

  stopImpersonation: async (): Promise<AuthMeResponse> => {
    const data = await request<{ user: User; impersonated_by?: ImpersonatorInfo | null }>(
      "/api/auth/stop-impersonation",
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
    return {
      user: normalizeUser(data.user),
      impersonated_by: data.impersonated_by ?? null,
    };
  },

  changePassword: (input: ChangePasswordInput): Promise<{ status: string }> =>
    request<{ status: string }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  publicStatus: (): Promise<PublicStatus> => request<PublicStatus>("/api/public/status"),

  adminOverview: (): Promise<AdminOverview> => request<AdminOverview>("/api/admin/overview"),

  adminListUsers: async (status?: UserStatus): Promise<User[]> => {
    const query = status ? `?status=${encodeURIComponent(status)}` : "";
    const users = await request<User[]>(`/api/admin/users${query}`);
    return users.map(normalizeUser);
  },

  adminApproveUser: async (id: number): Promise<ApproveUserResult> => {
    const res = await request<ApproveUserResult>(`/api/admin/users/${id}/approve`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    return { ...res, user: normalizeUser(res.user) };
  },

  adminSuspendUser: async (id: number): Promise<User> => {
    const data = await request<{ user: User }>(`/api/admin/users/${id}/suspend`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    return normalizeUser(data.user);
  },

  adminUnsuspendUser: async (id: number): Promise<User> => {
    const data = await request<{ user: User }>(`/api/admin/users/${id}/unsuspend`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    return normalizeUser(data.user);
  },

  adminUpdateUserPlan: async (id: number, planId: number): Promise<User> => {
    const data = await request<{ user: User }>(`/api/admin/users/${id}/plan`, {
      method: "PATCH",
      body: JSON.stringify({ plan_id: planId }),
    });
    return normalizeUser(data.user);
  },

  adminResetUserPassword: (id: number): Promise<ResetPasswordResult> =>
    request<ResetPasswordResult>(`/api/admin/users/${id}/reset-password`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  adminResetUser2FA: async (id: number): Promise<User> => {
    const data = await request<{ user: User }>(`/api/admin/users/${id}/reset-2fa`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    return normalizeUser(data.user);
  },

  adminImpersonateUser: async (id: number): Promise<AuthMeResponse> => {
    const data = await request<{ user: User; impersonated_by?: ImpersonatorInfo | null }>(
      `/api/admin/users/${id}/impersonate`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    );
    return {
      user: normalizeUser(data.user),
      impersonated_by: data.impersonated_by ?? null,
    };
  },

  adminDeleteUser: (id: number): Promise<{ status: string }> =>
    request<{ status: string }>(`/api/admin/users/${id}`, {
      method: "DELETE",
    }),

  adminListPlans: (): Promise<Plan[]> => request<Plan[]>("/api/admin/plans"),

  adminCreatePlan: async (input: PlanInput): Promise<Plan> => {
    const data = await request<{ plan: Plan }>("/api/admin/plans", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return data.plan;
  },

  adminUpdatePlan: async (id: number, input: PlanInput): Promise<Plan> => {
    const data = await request<{ plan: Plan }>(`/api/admin/plans/${id}`, {
      method: "PUT",
      body: JSON.stringify(input),
    });
    return data.plan;
  },

  adminResources: (): Promise<AdminResources> => request<AdminResources>("/api/admin/resources"),

  adminUpdateAnnouncement: (message: string): Promise<{ message: string }> =>
    request<{ message: string }>("/api/admin/announcement", {
      method: "PUT",
      body: JSON.stringify({ message }),
    }),

  adminListAuditLogs: (query: AuditLogQuery = {}): Promise<AuditLogPage> => {
    const params = new URLSearchParams();
    if (query.limit !== undefined) {
      params.set("limit", String(query.limit));
    }
    if (query.offset !== undefined) {
      params.set("offset", String(query.offset));
    } else if (query.page !== undefined) {
      params.set("page", String(query.page));
    }
    if (query.q && query.q.trim() !== "") {
      params.set("q", query.q.trim());
    }
    if (query.category && query.category !== "all") {
      params.set("category", query.category);
    }
    if (query.range && query.range !== "all") {
      params.set("range", query.range);
    }
    const qs = params.toString();
    return request<AuditLogPage>(`/api/admin/audit-logs${qs ? `?${qs}` : ""}`);
  },

  adminSystemHealth: (): Promise<SystemHealthResponse> =>
    request<SystemHealthResponse>("/api/admin/system/health"),

  adminControlService: (input: ServiceControlRequest): Promise<ServiceControlResponse> =>
    request<ServiceControlResponse>("/api/admin/system/services/control", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  panelOverview: (): Promise<PanelOverview> => request<PanelOverview>("/api/panel/overview"),

  panelListActivity: (query: PanelActivityQuery = {}): Promise<PanelActivityPage> => {
    const params = new URLSearchParams();
    if (query.page !== undefined) {
      params.set("page", String(query.page));
    }
    if (query.limit !== undefined) {
      params.set("limit", String(query.limit));
    }
    if (query.category && query.category !== "all") {
      params.set("category", query.category);
    }
    const qs = params.toString();
    return request<PanelActivityPage>(`/api/panel/activity${qs ? `?${qs}` : ""}`);
  },

  panelListDomains: (): Promise<PanelDomain[]> => request<PanelDomain[]>("/api/panel/domains"),

  panelCreateDomain: async (input: CreateDomainInput): Promise<PanelDomain> => {
    const data = await request<{ domain: PanelDomain }>("/api/panel/domains", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return data.domain;
  },

  panelSwitchDomainPHP: async (id: number, phpVersion: string): Promise<PanelDomain> => {
    const data = await request<{ domain: PanelDomain }>(`/api/panel/domains/${id}/php`, {
      method: "PATCH",
      body: JSON.stringify({ php_version: phpVersion }),
    });
    return data.domain;
  },

  panelUpdateDomainSettings: async (
    id: number,
    input: UpdateDomainSettingsInput,
  ): Promise<PanelDomain> => {
    const data = await request<{ domain: PanelDomain }>(`/api/panel/domains/${id}/settings`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
    return data.domain;
  },

  panelGetPHPOptions: (): Promise<PHPOptions> => request<PHPOptions>("/api/panel/php/options"),

  panelUpdatePHPOptions: (input: UpdatePHPOptionsInput): Promise<PHPOptions> =>
    request<PHPOptions>("/api/panel/php/options", {
      method: "PUT",
      body: JSON.stringify(input),
    }),

  panelGetPHPExtensions: (version: string): Promise<PHPExtensionsResponse> =>
    request<PHPExtensionsResponse>(
      `/api/panel/php/extensions?version=${encodeURIComponent(version)}`,
    ),

  panelListBackups: (): Promise<PanelBackupsResponse> =>
    request<PanelBackupsResponse>("/api/panel/backups"),

  panelCreateBackup: async (input: CreateBackupInput): Promise<ClientBackup> => {
    const data = await request<{ backup: ClientBackup }>("/api/panel/backups", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return data.backup;
  },

  panelBackupDownloadUrl: (id: number): string => `/api/panel/backups/${id}/download`,

  panelRestoreBackup: (id: number, input: RestoreBackupInput): Promise<RestoreBackupResult> =>
    request<RestoreBackupResult>(`/api/panel/backups/${id}/restore`, {
      method: "POST",
      body: JSON.stringify(input),
    }),

  panelDeleteBackup: (id: number): Promise<{ status: string }> =>
    request<{ status: string }>(`/api/panel/backups/${id}`, {
      method: "DELETE",
    }),

  panelDeleteDomain: (id: number, deleteFiles: boolean): Promise<{ status: string }> =>
    request<{ status: string }>(`/api/panel/domains/${id}?delete_files=${deleteFiles ? "true" : "false"}`, {
      method: "DELETE",
    }),

  panelListDatabases: (): Promise<PanelDatabasesResponse> =>
    request<PanelDatabasesResponse>("/api/panel/databases"),

  panelCreateDatabase: (dbSuffix: string): Promise<CreateDatabaseResult> =>
    request<CreateDatabaseResult>("/api/panel/databases", {
      method: "POST",
      body: JSON.stringify({ db_suffix: dbSuffix }),
    }),

  panelResetDatabasePassword: (id: number): Promise<ResetDatabasePasswordResult> =>
    request<ResetDatabasePasswordResult>(`/api/panel/databases/${id}/reset-password`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  panelDeleteDatabase: (id: number): Promise<{ status: string }> =>
    request<{ status: string }>(`/api/panel/databases/${id}`, {
      method: "DELETE",
    }),

  panelListFiles: (path: string): Promise<FileListResponse> =>
    request<FileListResponse>(`/api/panel/files?path=${encodeURIComponent(path)}`),

  panelGetFileContent: (path: string): Promise<FileContentResponse> =>
    request<FileContentResponse>(`/api/panel/files/content?path=${encodeURIComponent(path)}`),

  panelSaveFileContent: (path: string, content: string): Promise<{ path: string; size: number }> =>
    request<{ path: string; size: number }>("/api/panel/files/content", {
      method: "PUT",
      body: JSON.stringify({ path, content }),
    }),

  panelCreateDir: async (path: string, name: string): Promise<FileEntry> => {
    const data = await request<{ entry: FileEntry }>("/api/panel/files/mkdir", {
      method: "POST",
      body: JSON.stringify({ path, name }),
    });
    return data.entry;
  },

  panelRenameFile: (from: string, to: string): Promise<{ path: string }> =>
    request<{ path: string }>("/api/panel/files/rename", {
      method: "POST",
      body: JSON.stringify({ from, to }),
    }),

  panelBulkMoveFiles: (paths: string[], destDir: string): Promise<{ moved: number }> =>
    request<{ moved: number }>("/api/panel/files/bulk-move", {
      method: "POST",
      body: JSON.stringify({ paths, dest_dir: destDir }),
    }),

  panelDeleteFile: (path: string): Promise<{ deleted: number }> =>
    request<{ deleted: number }>(`/api/panel/files?path=${encodeURIComponent(path)}`, {
      method: "DELETE",
    }),

  panelBulkDeleteFiles: (paths: string[]): Promise<{ deleted: number }> =>
    request<{ deleted: number }>("/api/panel/files/bulk-delete", {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),

  panelUploadFiles: (path: string, files: File[]): Promise<UploadResult> => {
    const form = new FormData();
    form.append("path", path);
    for (const file of files) {
      form.append("files", file);
    }
    return request<UploadResult>("/api/panel/files/upload", {
      method: "POST",
      body: form,
    });
  },

  panelUploadFilesWithProgress: (
    path: string,
    files: File[],
    onProgress?: (progress: { percent: number; loaded: number; total: number }) => void,
    signal?: AbortSignal,
  ): Promise<UploadResult> =>
    new Promise<UploadResult>((resolve, reject) => {
      const form = new FormData();
      form.append("path", path);
      for (const file of files) {
        form.append("files", file);
      }

      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/panel/files/upload", true);
      xhr.withCredentials = true;
      xhr.setRequestHeader("X-Requested-With", "XMLHttpRequest");

      const handleAbort = () => {
        xhr.abort();
      };
      if (signal) {
        if (signal.aborted) {
          reject(new ApiError(0, "UPLOAD_ABORTED", "Unggahan dibatalkan."));
          return;
        }
        signal.addEventListener("abort", handleAbort, { once: true });
      }

      const cleanup = () => {
        if (signal) {
          signal.removeEventListener("abort", handleAbort);
        }
      };

      xhr.upload.onprogress = (event) => {
        if (!onProgress || !event.lengthComputable || event.total <= 0) {
          return;
        }
        const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
        onProgress({ percent, loaded: event.loaded, total: event.total });
      };

      xhr.onload = () => {
        cleanup();
        const text = xhr.responseText ?? "";
        let parsed: unknown = null;
        if (text.trim() !== "") {
          try {
            parsed = JSON.parse(text) as unknown;
          } catch {
            if (xhr.status < 200 || xhr.status >= 300) {
              reject(new ApiError(xhr.status, "HTTP_ERROR", xhr.statusText || "Unggahan gagal"));
              return;
            }
            reject(new ApiError(xhr.status, "INVALID_RESPONSE", "Respons server tidak valid"));
            return;
          }
        }

        if (xhr.status < 200 || xhr.status >= 300) {
          const errPayload = parsed as ApiErrorEnvelope | null;
          const code = errPayload?.error?.code ?? "HTTP_ERROR";
          const message = errPayload?.error?.message ?? (xhr.statusText || "Unggahan gagal");
          reject(new ApiError(xhr.status, code, message));
          return;
        }

        const successPayload = parsed as ApiSuccessEnvelope<UploadResult> | null;
        if (!successPayload || !("data" in successPayload)) {
          reject(new ApiError(xhr.status, "INVALID_RESPONSE", "Respons server tidak valid"));
          return;
        }
        resolve(successPayload.data);
      };

      xhr.onerror = () => {
        cleanup();
        reject(new ApiError(0, "NETWORK_ERROR", "Gangguan jaringan saat mengunggah file."));
      };

      xhr.onabort = () => {
        cleanup();
        reject(new ApiError(0, "UPLOAD_ABORTED", "Unggahan dibatalkan."));
      };

      xhr.send(form);
    }),

  panelExtractArchive: (zipPath: string, destDir: string): Promise<ExtractResult> =>
    request<ExtractResult>("/api/panel/files/extract", {
      method: "POST",
      body: JSON.stringify({ zip_path: zipPath, dest_dir: destDir }),
    }),

  panelCompressFiles: (
    paths: string[],
    destDir: string,
    archiveName: string,
  ): Promise<CompressResult> =>
    request<CompressResult>("/api/panel/files/compress", {
      method: "POST",
      body: JSON.stringify({ paths, dest_dir: destDir, archive_name: archiveName }),
    }),

  panelBulkCopyFiles: (paths: string[], destDir: string): Promise<BulkCopyResult> =>
    request<BulkCopyResult>("/api/panel/files/bulk-copy", {
      method: "POST",
      body: JSON.stringify({ paths, dest_dir: destDir }),
    }),

  panelDownloadUrl: (path: string): string =>
    `/api/panel/files/download?path=${encodeURIComponent(path)}`,

  panelResetSFTPPassword: (): Promise<SFTPResetResult> =>
    request<SFTPResetResult>("/api/panel/sftp/reset-password", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  disconnectGoogle: async (): Promise<User> => {
    const data = await request<{ user: User; status: string }>("/api/panel/google/disconnect", {
      method: "POST",
      body: JSON.stringify({}),
    });
    return normalizeUser(data.user);
  },

  panelDisconnectGitHub: async (): Promise<User> => {
    const data = await request<{ user: User; status: string }>("/api/panel/github/disconnect", {
      method: "POST",
      body: JSON.stringify({}),
    });
    return normalizeUser(data.user);
  },

  panelDisconnectGitHubApp: async (): Promise<User> => {
    const data = await request<{ user: User; status: string }>("/api/panel/github/app/disconnect", {
      method: "POST",
      body: JSON.stringify({}),
    });
    return normalizeUser(data.user);
  },

  panelListGitHubRepos: async (): Promise<GitHubRepo[]> => {
    const data = await request<{ repos: GitHubRepo[] }>("/api/panel/github/repos");
    return data.repos;
  },

  panelListGitHubBranches: async (owner: string, repo: string): Promise<string[]> => {
    const data = await request<{ branches: string[] }>(
      `/api/panel/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`,
    );
    return data.branches;
  },

  panelGetDomainGit: (domainId: number): Promise<DomainGitResponse> =>
    request<DomainGitResponse>(`/api/panel/domains/${domainId}/git`),

  panelUpsertDomainGit: (
    domainId: number,
    input: UpsertDomainGitInput,
  ): Promise<UpsertDomainGitResponse> =>
    request<UpsertDomainGitResponse>(`/api/panel/domains/${domainId}/git`, {
      method: "PUT",
      body: JSON.stringify(input),
    }),

  panelDeleteDomainGit: (domainId: number): Promise<{ status: string }> =>
    request<{ status: string }>(`/api/panel/domains/${domainId}/git`, {
      method: "DELETE",
    }),

  panelDeployDomainGit: async (domainId: number): Promise<GitDeployLog> => {
    const data = await request<{ log: GitDeployLog }>(`/api/panel/domains/${domainId}/git/deploy`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    return data.log;
  },

  panelGetDomainEnv: (domainId: number): Promise<DomainEnvResponse> =>
    request<DomainEnvResponse>(`/api/panel/domains/${domainId}/env`),

  panelSaveDomainEnv: (domainId: number, content: string): Promise<SaveDomainEnvResponse> =>
    request<SaveDomainEnvResponse>(`/api/panel/domains/${domainId}/env`, {
      method: "PUT",
      body: JSON.stringify({ content }),
    }),

  panelRunFrameworkAction: (
    domainId: number,
    action: FrameworkAction,
  ): Promise<FrameworkActionResult> =>
    request<FrameworkActionResult>(`/api/panel/domains/${domainId}/framework-action`, {
      method: "POST",
      body: JSON.stringify({ action }),
    }),

  panelListCronJobs: (): Promise<CronJobsResponse> =>
    request<CronJobsResponse>("/api/panel/cron"),

  panelCreateCronJob: async (input: CreateCronJobInput): Promise<CronJob> => {
    const data = await request<{ job: CronJob }>("/api/panel/cron", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return data.job;
  },

  panelUpdateCronJob: async (jobId: number, input: UpdateCronJobInput): Promise<CronJob> => {
    const data = await request<{ job: CronJob }>(`/api/panel/cron/${jobId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
    return data.job;
  },

  panelDeleteCronJob: (jobId: number): Promise<{ status: string }> =>
    request<{ status: string }>(`/api/panel/cron/${jobId}`, {
      method: "DELETE",
    }),

  panelRunCronJob: async (jobId: number): Promise<CronJob> => {
    const data = await request<{ job: CronJob }>(`/api/panel/cron/${jobId}/run`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    return data.job;
  },

  panelGetLogs: (query: PanelLogQuery = {}): Promise<ErrorLogResponse> => {
    const params = new URLSearchParams();
    if (query.type) params.set("type", query.type);
    if (query.subdomain) params.set("subdomain", query.subdomain);
    if (query.lines !== undefined) params.set("lines", String(query.lines));
    if (query.q && query.q.trim() !== "") params.set("q", query.q.trim());
    if (query.level && query.level !== "all") params.set("level", query.level);
    if (query.status && query.status !== "all") params.set("status", query.status);
    const qs = params.toString();
    return request<ErrorLogResponse>(`/api/panel/logs${qs ? `?${qs}` : ""}`);
  },

  panelGetErrorLog: (lines = 200): Promise<ErrorLogResponse> =>
    api.panelGetLogs({ type: "error", lines }),

  panelClearErrorLog: (): Promise<{ status: string }> =>
    request<{ status: string }>("/api/panel/logs", {
      method: "DELETE",
    }),

  panelBilling: (): Promise<PanelBillingResponse> =>
    request<PanelBillingResponse>("/api/panel/billing"),

  panelCreateInvoice: async (months: BillingCycleMonths): Promise<Invoice> => {
    const data = await request<{ invoice: Invoice }>("/api/panel/billing/invoices", {
      method: "POST",
      body: JSON.stringify({ months }),
    });
    return data.invoice;
  },

  getPanelUpgradePreview: (
    planId: number,
    months: BillingCycleMonths,
  ): Promise<UpgradePreviewResponse> =>
    request<UpgradePreviewResponse>(
      `/api/panel/billing/upgrade-preview?plan_id=${encodeURIComponent(String(planId))}&months=${encodeURIComponent(String(months))}`,
    ),

  createPanelUpgradeInvoice: async (input: {
    plan_id: number;
    months: BillingCycleMonths;
  }): Promise<Invoice> => {
    const data = await request<{ invoice: Invoice }>("/api/panel/billing/upgrade", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return data.invoice;
  },

  panelCancelInvoice: async (invoiceId: number): Promise<Invoice> => {
    const data = await request<{ invoice: Invoice }>(`/api/panel/billing/invoices/${invoiceId}/cancel`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    return data.invoice;
  },

  adminListBillingInvoices: (query: AdminInvoiceQuery = {}): Promise<AdminInvoice[]> => {
    const params = new URLSearchParams();
    if (query.status && query.status !== "all") params.set("status", query.status);
    if (query.type && query.type !== "all") params.set("type", query.type);
    if (query.q && query.q.trim() !== "") params.set("q", query.q.trim());
    const qs = params.toString();
    return request<AdminInvoice[]>(`/api/admin/billing/invoices${qs ? `?${qs}` : ""}`);
  },

  adminApproveInvoice: async (invoiceId: number, adminNote = ""): Promise<ApproveInvoiceResult> => {
    const res = await request<ApproveInvoiceResult>(`/api/admin/billing/invoices/${invoiceId}/approve`, {
      method: "POST",
      body: JSON.stringify({ admin_note: adminNote }),
    });
    return { ...res, user: normalizeUser(res.user) };
  },

  adminCancelInvoice: async (invoiceId: number, adminNote = ""): Promise<Invoice> => {
    const data = await request<{ invoice: Invoice }>(`/api/admin/billing/invoices/${invoiceId}/cancel`, {
      method: "POST",
      body: JSON.stringify({ admin_note: adminNote }),
    });
    return data.invoice;
  },

  adminGetPaymentAccounts: async (): Promise<PaymentAccount[]> => {
    const data = await request<{ accounts: PaymentAccount[] }>("/api/admin/billing/payment-accounts");
    return data.accounts;
  },

  adminUpdatePaymentAccounts: async (accounts: PaymentAccount[]): Promise<PaymentAccount[]> => {
    const data = await request<{ accounts: PaymentAccount[] }>("/api/admin/billing/payment-accounts", {
      method: "PUT",
      body: JSON.stringify({ accounts }),
    });
    return data.accounts;
  },

  adminGetQRIS: async (): Promise<QRISConfig> => {
    const data = await request<{ qris: QRISConfig }>("/api/admin/billing/qris");
    return data.qris;
  },

  adminUpdateQRIS: async (config: QRISConfig): Promise<QRISConfig> => {
    const data = await request<{ qris: QRISConfig }>("/api/admin/billing/qris", {
      method: "PUT",
      body: JSON.stringify(config),
    });
    return data.qris;
  },
};

const idrFormatter = new Intl.NumberFormat("id-ID");

export function formatIDRAmount(amountIDR: number): string {
  if (amountIDR <= 0) {
    return "Rp0";
  }
  return `Rp${idrFormatter.format(amountIDR)}`;
}

export function formatIDR(priceIDR: number): string {
  if (priceIDR <= 0) {
    return "Rp0/bulan";
  }
  return `Rp${idrFormatter.format(priceIDR)}/bulan`;
}
