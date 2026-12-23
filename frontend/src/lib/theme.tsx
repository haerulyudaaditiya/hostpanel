import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

export type Theme = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";
export type ThemeMode = Theme;

export interface ThemeTransitionOrigin {
  x: number;
  y: number;
}

const STORAGE_KEY = "hostpanel-theme";
const MEDIA_QUERY = "(prefers-color-scheme: dark)";

function readStoredTheme(): Theme {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "dark" || stored === "system" || stored === "light") {
      return stored;
    }
    return "light";
  } catch {
    return "light";
  }
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || !window.matchMedia) {
    return "light";
  }
  return window.matchMedia(MEDIA_QUERY).matches ? "dark" : "light";
}

function resolveTheme(theme: Theme): ResolvedTheme {
  return theme === "system" ? getSystemTheme() : theme;
}

function applyThemeToDOM(theme: Theme, resolved: ResolvedTheme): void {
  const root = document.documentElement;
  root.classList.remove("dark", "light");
  root.classList.add(resolved);
  const bg = resolved === "dark" ? "#000000" : "#FAFAFA";
  root.style.backgroundColor = bg;
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (schemeMeta) {
    schemeMeta.setAttribute("content", theme === "system" ? "light dark" : resolved);
  }
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.setAttribute("content", bg);
  }
}

function persistTheme(theme: Theme): void {
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

interface ThemeContextValue {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme, origin?: ThemeTransitionOrigin) => void;
  toggleTheme: (origin?: ThemeTransitionOrigin) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => readStoredTheme());
  const [resolvedTheme, setResolvedThemeState] = useState<ResolvedTheme>(() =>
    resolveTheme(readStoredTheme()),
  );
  const themeRef = useRef<Theme>(theme);
  const resolvedThemeRef = useRef<ResolvedTheme>(resolvedTheme);
  const vtSeqRef = useRef(0);
  const fallbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    themeRef.current = theme;
    resolvedThemeRef.current = resolvedTheme;
    applyThemeToDOM(theme, resolvedTheme);
  }, [theme, resolvedTheme]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) {
      return;
    }
    const mql = window.matchMedia(MEDIA_QUERY);
    function handleChange(event: MediaQueryListEvent) {
      if (themeRef.current !== "system") {
        return;
      }
      const nextResolved: ResolvedTheme = event.matches ? "dark" : "light";
      resolvedThemeRef.current = nextResolved;
      setResolvedThemeState(nextResolved);
      applyThemeToDOM("system", nextResolved);
    }
    mql.addEventListener("change", handleChange);
    return () => mql.removeEventListener("change", handleChange);
  }, []);

  useEffect(() => {
    function handleStorage(event: StorageEvent) {
      if (event.key !== STORAGE_KEY) {
        return;
      }
      const next: Theme =
        event.newValue === "dark" || event.newValue === "system" || event.newValue === "light"
          ? event.newValue
          : "light";
      const nextResolved = resolveTheme(next);
      themeRef.current = next;
      resolvedThemeRef.current = nextResolved;
      setThemeState(next);
      setResolvedThemeState(nextResolved);
      applyThemeToDOM(next, nextResolved);
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const setTheme = useCallback((next: Theme, origin?: ThemeTransitionOrigin) => {
    const nextResolved = resolveTheme(next);
    themeRef.current = next;
    persistTheme(next);

    // Skip view transition when the visual theme does not change (e.g. light -> system on light OS).
    if (nextResolved === resolvedThemeRef.current) {
      setThemeState(next);
      applyThemeToDOM(next, nextResolved);
      return;
    }

    resolvedThemeRef.current = nextResolved;

    const canTransition =
      typeof document !== "undefined" &&
      typeof document.startViewTransition === "function" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!canTransition) {
      const prefersReduced =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!prefersReduced) {
        if (fallbackTimerRef.current !== null) {
          window.clearTimeout(fallbackTimerRef.current);
        }
        document.documentElement.classList.add("theme-fallback-transition");
        fallbackTimerRef.current = window.setTimeout(() => {
          document.documentElement.classList.remove("theme-fallback-transition");
          fallbackTimerRef.current = null;
        }, 600);
      }
      setThemeState(next);
      setResolvedThemeState(nextResolved);
      applyThemeToDOM(next, nextResolved);
      return;
    }

    const x = origin ? origin.x : window.innerWidth / 2;
    const y = origin ? origin.y : window.innerHeight / 2;
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );

    const vtId = ++vtSeqRef.current;
    document.documentElement.classList.add("theme-vt-active");

    let transition: ViewTransition;
    try {
      transition = document.startViewTransition(() => {
        flushSync(() => {
          setThemeState(next);
          setResolvedThemeState(nextResolved);
        });
        applyThemeToDOM(next, nextResolved);
      });
    } catch {
      setThemeState(next);
      setResolvedThemeState(nextResolved);
      applyThemeToDOM(next, nextResolved);
      if (vtSeqRef.current === vtId) {
        document.documentElement.classList.remove("theme-vt-active");
      }
      return;
    }

    transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${endRadius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 750,
            easing: "cubic-bezier(0.37, 0, 0.63, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => {
        // Ignore aborted transitions when switched rapidly.
      });

    const cleanup = () => {
      if (vtSeqRef.current === vtId) {
        document.documentElement.classList.remove("theme-vt-active");
      }
    };
    transition.finished.then(cleanup, cleanup);
  }, []);

  const toggleTheme = useCallback(
    (origin?: ThemeTransitionOrigin) => {
      setTheme(resolvedThemeRef.current === "dark" ? "light" : "dark", origin);
    },
    [setTheme],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, resolvedTheme, setTheme, toggleTheme }),
    [theme, resolvedTheme, setTheme, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return ctx;
}
