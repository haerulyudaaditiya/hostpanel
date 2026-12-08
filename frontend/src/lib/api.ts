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
};

const idrFormatter = new Intl.NumberFormat("id-ID");

export function formatIDR(priceIDR: number): string {
  if (priceIDR <= 0) {
    return "Free";
  }
  return `Rp ${idrFormatter.format(priceIDR)}/mo`;
}
