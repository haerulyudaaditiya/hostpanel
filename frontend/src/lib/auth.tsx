import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ApiError, api, type ImpersonatorInfo, type User } from "@/lib/api";

export type AuthHint = "guest" | "user" | "admin";

const AUTH_HINT_KEY = "hp_auth_hint";

function readAuthHint(): AuthHint {
  try {
    const stored = sessionStorage.getItem(AUTH_HINT_KEY);
    if (stored === "admin" || stored === "user" || stored === "guest") {
      return stored;
    }
    return "guest";
  } catch {
    return "guest";
  }
}

function writeAuthHint(hint: AuthHint): void {
  try {
    sessionStorage.setItem(AUTH_HINT_KEY, hint);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

function hintFromUser(user: User | null): AuthHint {
  if (!user) {
    return "guest";
  }
  return user.role === "admin" ? "admin" : "user";
}

interface AuthContextValue {
  user: User | null;
  authHint: AuthHint;
  impersonatedBy: ImpersonatorInfo | null;
  loading: boolean;
  suspendedMessage: string | null;
  refresh: () => Promise<User | null>;
  setUser: (user: User | null) => void;
  clearSuspendedMessage: () => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function getDefaultRouteForUser(user: User): string {
  if (user.role === "admin") {
    return "/admin";
  }
  if (user.status === "onboarding") {
    return "/onboarding";
  }
  if (user.status === "pending") {
    return "/panel/pending";
  }
  if (user.status === "suspended" && user.suspend_reason === "billing") {
    return "/panel/billing";
  }
  return "/panel";
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [authHint, setAuthHint] = useState<AuthHint>(() => readAuthHint());
  const [impersonatedBy, setImpersonatedBy] = useState<ImpersonatorInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [suspendedMessage, setSuspendedMessage] = useState<string | null>(null);

  const syncAuthHint = useCallback((nextUser: User | null) => {
    const hint = hintFromUser(nextUser);
    setAuthHint(hint);
    writeAuthHint(hint);
  }, []);

  const refresh = useCallback(async (): Promise<User | null> => {
    try {
      const session = await api.me();
      setUserState(session.user);
      syncAuthHint(session.user);
      setImpersonatedBy(session.impersonated_by);
      setSuspendedMessage(null);
      return session.user;
    } catch (err) {
      setUserState(null);
      syncAuthHint(null);
      setImpersonatedBy(null);
      if (err instanceof ApiError && err.code === "ACCOUNT_SUSPENDED") {
        setSuspendedMessage(
          "Akun Anda sedang ditangguhkan oleh admin. Hubungi pengelola untuk mengaktifkan kembali.",
        );
      }
      return null;
    }
  }, [syncAuthHint]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const session = await api.me();
        if (active) {
          setUserState(session.user);
          syncAuthHint(session.user);
          setImpersonatedBy(session.impersonated_by);
          setSuspendedMessage(null);
        }
      } catch (err) {
        if (active) {
          setUserState(null);
          syncAuthHint(null);
          setImpersonatedBy(null);
          if (err instanceof ApiError && err.code === "ACCOUNT_SUSPENDED") {
            setSuspendedMessage(
              "Akun Anda sedang ditangguhkan oleh admin. Hubungi pengelola untuk mengaktifkan kembali.",
            );
          }
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [syncAuthHint]);

  const setUser = useCallback(
    (nextUser: User | null) => {
      setUserState(nextUser);
      syncAuthHint(nextUser);
      if (!nextUser) {
        setImpersonatedBy(null);
      } else {
        setSuspendedMessage(null);
      }
    },
    [syncAuthHint],
  );

  const clearSuspendedMessage = useCallback(() => {
    setSuspendedMessage(null);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Session may already be expired; clear local state regardless.
    } finally {
      setUserState(null);
      syncAuthHint(null);
      setImpersonatedBy(null);
    }
  }, [syncAuthHint]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      authHint,
      impersonatedBy,
      loading,
      suspendedMessage,
      refresh,
      setUser,
      clearSuspendedMessage,
      logout,
    }),
    [
      user,
      authHint,
      impersonatedBy,
      loading,
      suspendedMessage,
      refresh,
      setUser,
      clearSuspendedMessage,
      logout,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}
