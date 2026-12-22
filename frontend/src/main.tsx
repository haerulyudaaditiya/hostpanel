import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/jetbrains-mono";
import "./index.css";
import { App } from "./App";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root not found");
}

const PRELOAD_RELOAD_KEY = "hostpanel:vite-preload-reload-at";
const PRELOAD_RELOAD_COOLDOWN_MS = 15_000;

window.addEventListener("vite:preloadError", (event) => {
  try {
    const now = Date.now();
    const raw = window.sessionStorage.getItem(PRELOAD_RELOAD_KEY);
    const lastReloadAt = raw ? Number(raw) : 0;
    if (!Number.isFinite(lastReloadAt) || now - lastReloadAt >= PRELOAD_RELOAD_COOLDOWN_MS) {
      window.sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(now));
      event.preventDefault();
      window.location.reload();
    }
  } catch {
    // Storage unavailable; fall through to RouteErrorBoundary without reload loop risk.
  }
});

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
