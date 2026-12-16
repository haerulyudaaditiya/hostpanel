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

interface AuthContextValue {
  user: User | null;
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
  return "/panel";
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [impersonatedBy, setImpersonatedBy] = useState<ImpersonatorInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [suspendedMessage, setSuspendedMessage] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<User | null> => {
    try {
      const session = await api.me();
      setUserState(session.user);
      setImpersonatedBy(session.impersonated_by);
      setSuspendedMessage(null);
      return session.user;
    } catch (err) {
      setUserState(null);
      setImpersonatedBy(null);
      if (err instanceof ApiError && err.code === "ACCOUNT_SUSPENDED") {
        setSuspendedMessage(
          "Akun Anda sedang ditangguhkan oleh admin. Hubungi pengelola untuk mengaktifkan kembali.",
        );
      }
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const session = await api.me();
        if (active) {
          setUserState(session.user);
          setImpersonatedBy(session.impersonated_by);
          setSuspendedMessage(null);
        }
      } catch (err) {
        if (active) {
          setUserState(null);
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
  }, []);

  const setUser = useCallback((nextUser: User | null) => {
    setUserState(nextUser);
    if (!nextUser) {
      setImpersonatedBy(null);
    } else {
      setSuspendedMessage(null);
    }
  }, []);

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
      setImpersonatedBy(null);
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      impersonatedBy,
      loading,
      suspendedMessage,
      refresh,
      setUser,
      clearSuspendedMessage,
      logout,
    }),
    [user, impersonatedBy, loading, suspendedMessage, refresh, setUser, clearSuspendedMessage, logout],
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
