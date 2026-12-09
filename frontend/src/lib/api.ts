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
export type UserStatus = "pending" | "active" | "suspended";

export interface User {
  id: number;
  name: string;
  username: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  plan_id: number | null;
  created_at: string;
  updated_at: string;
  plan?: Plan;
}

export interface RegisterInput {
  name: string;
  username: string;
  email: string;
  password: string;
  plan_id: number;
}

export interface LoginInput {
  identifier: string;
  password: string;
}

export interface ChangePasswordInput {
  current_password: string;
  new_password: string;
}

export interface PublicStatus {
  brand_name: string;
  base_domain: string;
  announcement: string;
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
}

export interface AdminCounts {
  users_total: number;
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
  sftp_password: string;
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
  created_at: string;
}

export interface AdminResources {
  domains: AdminDomain[];
  databases: AdminDatabase[];
}

export interface AuditLog {
  id: number;
  actor_user_id: number | null;
  actor_username: string | null;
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
  limit: number;
  offset: number;
}

export interface PanelOverview {
  plan: Plan;
  disk_used_bytes: number;
  disk_used_mb: number;
  domains_count: number;
  databases_count: number;
  sftp_enabled: boolean;
  sftp_host?: string;
  sftp_port?: number;
  sftp_username?: string;
  pma_url: string;
  base_domain: string;
  enabled_php_versions: string[];
  default_php_version: string;
  announcement: string;
}

export interface PanelDomain {
  id: number;
  user_id: number;
  subdomain: string;
  full_domain: string;
  php_version: string;
  has_index: boolean;
  created_at: string;
  updated_at: string;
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
  created_at: string;
}

export interface PanelDatabasesResponse {
  databases: PanelDatabase[];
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
        throw new ApiError(response.status, "HTTP_ERROR", response.statusText || "Request failed");
      }
      throw new ApiError(response.status, "INVALID_RESPONSE", "Invalid JSON response from server");
    }
  }

  if (!response.ok) {
    const errPayload = parsed as ApiErrorEnvelope | null;
    const code = errPayload?.error?.code ?? "HTTP_ERROR";
    const message = errPayload?.error?.message ?? (response.statusText || "Request failed");
    throw new ApiError(response.status, code, message);
  }

  const successPayload = parsed as ApiSuccessEnvelope<T> | null;
  if (!successPayload || !("data" in successPayload)) {
    throw new ApiError(response.status, "INVALID_RESPONSE", "Malformed API response");
  }

  return successPayload.data;
}

export const api = {
  health: (): Promise<{ status: string }> => request<{ status: string }>("/api/health"),

  listPublicPlans: (): Promise<Plan[]> => request<Plan[]>("/api/public/plans"),

  register: async (input: RegisterInput): Promise<User> => {
    const data = await request<{ user: User }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return data.user;
  },

  login: async (input: LoginInput): Promise<User> => {
    const data = await request<{ user: User }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return data.user;
  },

  logout: (): Promise<{ status: string }> =>
    request<{ status: string }>("/api/auth/logout", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  me: async (): Promise<User> => {
    const data = await request<{ user: User }>("/api/auth/me");
    return data.user;
  },

  changePassword: (input: ChangePasswordInput): Promise<{ status: string }> =>
    request<{ status: string }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  publicStatus: (): Promise<PublicStatus> => request<PublicStatus>("/api/public/status"),

  adminOverview: (): Promise<AdminOverview> => request<AdminOverview>("/api/admin/overview"),

  adminListUsers: (status?: UserStatus): Promise<User[]> => {
    const query = status ? `?status=${encodeURIComponent(status)}` : "";
    return request<User[]>(`/api/admin/users${query}`);
  },

  adminApproveUser: (id: number): Promise<ApproveUserResult> =>
    request<ApproveUserResult>(`/api/admin/users/${id}/approve`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

  adminSuspendUser: async (id: number): Promise<User> => {
    const data = await request<{ user: User }>(`/api/admin/users/${id}/suspend`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    return data.user;
  },

  adminUnsuspendUser: async (id: number): Promise<User> => {
    const data = await request<{ user: User }>(`/api/admin/users/${id}/unsuspend`, {
      method: "POST",
      body: JSON.stringify({}),
    });
    return data.user;
  },

  adminUpdateUserPlan: async (id: number, planId: number): Promise<User> => {
    const data = await request<{ user: User }>(`/api/admin/users/${id}/plan`, {
      method: "PATCH",
      body: JSON.stringify({ plan_id: planId }),
    });
    return data.user;
  },

  adminResetUserPassword: (id: number): Promise<ResetPasswordResult> =>
    request<ResetPasswordResult>(`/api/admin/users/${id}/reset-password`, {
      method: "POST",
      body: JSON.stringify({}),
    }),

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

  adminListAuditLogs: (limit: number, offset: number): Promise<AuditLogPage> =>
    request<AuditLogPage>(`/api/admin/audit-logs?limit=${limit}&offset=${offset}`),

  panelOverview: (): Promise<PanelOverview> => request<PanelOverview>("/api/panel/overview"),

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
};

const idrFormatter = new Intl.NumberFormat("id-ID");

export function formatIDR(priceIDR: number): string {
  if (priceIDR <= 0) {
    return "Free";
  }
  return `Rp ${idrFormatter.format(priceIDR)}/mo`;
}
