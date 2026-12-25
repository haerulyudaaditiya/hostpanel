# DESIGN.md - UI Tokens & Anti-Slop Rules

> **Sumber kebenaran aktif (`v1.5.0`):** File ini adalah acuan utama untuk token warna, komponen, Auth, Panel, dan Landing Page. `docs/DESIGN-SPEC.md` disimpan sebagai arsip spesifikasi historis (14 Desember 2026).

## 1. Visual System
- **Theme:** 3-mode engine (`light`, `dark`, `system`, stored in `hostpanel-theme` in `localStorage`, applied synchronously before first paint).
- **Semantic CSS Tokens (no hardcoded component hex or raw palette classes):**
  - `--canvas`: page background (`#F2F4F2` light / `#0E1110` dark)
  - `--surface`: card/panel background (`#FFFFFF` light / `#151918` dark)
  - `--surface-raised`: popovers, menus, dialogs (`#FFFFFF` light / `#1D2220` dark)
  - `--surface-inset`: text inputs, credential boxes, log/code areas (`#F4F6F4` light / `#111514` dark)
  - `--surface-active`: active nav/tab/segmented item (`#D5DED8` light / `#242A28` dark)
  - `--surface-hover`: subtle hover fill (`#DFE6E1` light / `#1D2220` dark)
  - `--border-hairline`: `rgba(16, 26, 23, 0.08)` light / `rgba(255, 255, 255, 0.07)` dark
  - `--border-strong`: `rgba(16, 26, 23, 0.14)` light / `rgba(255, 255, 255, 0.14)` dark
  - `--text-primary`: `#101A17` light / `#EFF3F1` dark
  - `--text-secondary`: `#4B5853` light / `#9AA6A1` dark
  - `--text-muted`: `#5D6B65` light / `#7F8E88` dark
  - Primary Action: Emerald (`#1D6F5A` light, hover `#165A48`, white text) / Soft Mint (`#74E3BE` dark, `#081410` text) - single emerald accent across Landing, Auth, and Panel.
  - Brand Accent (focus rings & active markers): `--brand-accent` (`#1D6F5A` light / `#74E3BE` dark), sidebar `--sidebar` (`#ECEFEC` light / `#111413` dark)
  - Status Colors (colored text only, no status dot): `#1E8E6E`/`#74E3BE` (`active`), amber `#9A6214`/`#E8A33D` (`pending`/warning), red `#C62F36`/`#E55353` (`suspended`/destructive)
- **Elevation Strategy:**
  - Both light and dark modes use flat hairline `.surface-card` (`border: 1px solid var(--border-hairline); box-shadow: none;`).
  - Reserve `--shadow-raised` strictly for `.surface-raised` overlays (popovers, dropdowns, modals).

## 2. Typography
- **UI Font:** Self-hosted `Geist Variable` (`@fontsource-variable/geist`), `text-sm` baseline for tables and forms; use Geist Sans + `tabular-nums` for dates, timestamps, and quota/summary counters.
- **Monospace Font:** Self-hosted `Geist Mono Variable` (`@fontsource-variable/geist-mono`) strictly for subdomains, DB identifiers, file paths, SFTP credentials, error logs, terminal, recovery codes, and text editor.
- **Numbers:** Apply `tabular-nums` to CPU/RAM/Disk metrics, quota bars, byte sizes, dates, and IDR prices.

## 3. Motion Timing
- **Easing:** `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for entering/interactive controls; `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)` for on-screen sliding indicators.
- **Durations:** Button press `150ms` (`active:scale-[0.98]` for standard buttons, `active:scale-[0.96]` for icon buttons), tooltips/dropdowns `125–180ms`, modals/drawers `180–240ms`. Theme switch uses a `750ms` `cubic-bezier(0.37, 0, 0.63, 1)` circular View Transition reveal. Keyboard-initiated `Cmd+K` command palette opens/closes instantaneously.
- **Accessibility:** Respect `prefers-reduced-motion` by suppressing transform motion and status breathing loops while preserving subtle opacity feedback.

## 4. Prohibitions
- No emojis in any UI element (use `lucide-react`, `strokeWidth={1.5}`, `16px`–`18px`).
- No neon gradients, glowing orbs, or glassmorphism spread across dashboard cards/sidebars.
- No hype filler copy ("Blazing Fast", "Next-Gen", "AI-Powered", `"Gratis"`), no em dashes (`-`) in UI prose, no `type="search"`, no `<canvas>`, no `transition-all`, and no `\bmotion\.` (use `m.*` under `<LazyMotion strict>`). Use direct pragmatic Indonesian/technical labels (`Buat Subdomain`, `Extract ZIP`, `Reset Password`).
- No Monaco Editor in v1; use CodeMirror 6 (`@uiw/react-codemirror` with lightweight web-hosting language extensions) for in-app file editing.

## 5. Page Shells & Interaction Patterns
- **Dashboard (`/admin/*`, `/panel/*`):** `244px` fixed left sidebar, collapsible to `56px` icon rail on desktop (slide-over drawer on mobile with `>= 44px` tap targets), sticky top header (`56px`) with breadcrumb + `Cmd+K` trigger + notifications + theme toggle + account menu, full-width content, `32px` desktop padding. Halaman konten memakai bar aksi satu baris yang ramping tanpa duplikasi `<h2>` atau subtitle klise, error API dipetakan ke bahasa Indonesia lewat `formatApiError` (`frontend/src/lib/error-messages.ts`), dan ekstensi PHP aktif pada `/panel/domains` dibuka lewat modal `Ekstensi PHP Aktif`. Controls use `rounded-md`, cards/tables `rounded-lg`, small interactive elements `rounded-sm`, large overlays `rounded-xl`.
- **Workbench Signature Elements:**
  - `/panel/domains` keeps a clean scannable list with `Kelola` (`/panel/domains/:id`) and `Git Deploy` (`/panel/domains/:id?tab=git`) actions plus dotless semantic `StatusIndicator` (`Aktif` / `Pemeliharaan`).
  - `/panel/domains/:id` provides a dedicated workspace with breadcrumb, deep links to File Manager, Error Logs, and Cron Jobs, URL-synced flat underline tabs (`Pengaturan`, `Git Deploy`, `Environment (.env)`), active Document Root preset highlighting, automatic stack detection (`Laravel`, `CodeIgniter 4`, `PHP Native`), and stack-aware `Aksi Cepat Framework` (migration confirmation `<Modal>` and `CopyButton` on output).
  - `/panel/cron` uses a single topbar `<h1>`, `QuotaMeter` summary card, stack-aware create defaults (WIB `Asia/Jakarta` schedules), and a monospace output modal with `CopyButton`.
  - Shared `TwoFactorSection` powers optional TOTP 2FA management across both `/admin/security` and `/panel/settings` (including passwordless OAuth-only account handling and impersonation guards).
  - `/panel` overview leads with a compact **quota strip** (`tabular-nums`) for Disk, Domains, and Databases, surfaces Maintenance and `>= 85%` quota banners with direct action links, and offers a compact `Panduan (X/4)` header trigger opening the first-run `WelcomeLaunchpadModal` (featuring the `hero-overview` Bayer dither banner).
- **One-Time Password Modal:** Used for Admin panel password reset, Client Reset SFTP Password, and MariaDB DB create/reset password (including a responsive `Salin Format .env` snippet button). Must render inside a wrapping-safe monospace credential box with a Copy button, an explicit "shown once" warning, and manual dismiss acknowledgment (never toast-only).
- **HTTP 503 Maintenance Page:** Standalone pixel-dither page (`scripts/templates/maintenance-503.html.tmpl`) matching `default-index.html.tmpl` light/dark sage tokens, served cleanly via Apache `Alias /.hostpanel-503.html` with `Retry-After: 300` and zero inline JS.
- **Destructive Confirmation Modal:** Deleting a user (`/admin/users`), deleting a domain with `delete_files=true` (`/panel/domains`), or dropping a MariaDB database (`/panel/databases`) requires typing the exact target identifier (`username`, `subdomain`, or `db_name`) before confirming.
- **Conditional SFTP Card:** On `/panel/files`, hide the SFTP (FileZilla) info card and Reset SFTP Password button when `sftp_enabled=false` (Web File Manager is the primary upload path).
- **Cloudflare Turnstile (Auth Forms):** Render with `size: "flexible"`, `theme: resolvedTheme` (`light` / `dark`), and `language: "id"` inside a `w-full min-h-[65px]` wrapper without `overflow-hidden`.
- **Bayer 8x8 Dither Artwork Pipeline:** `14/14` active `.webp` assets (`7` Light/Dark pairs: `auth-gateway`, `landing-hero`, `landing-cta`, `footer-dither`, `docs-banner`, `hero-overview`, `hero-support`) generated via `frontend/scripts/dither-artwork.py` (`uv run`), rendered as dual static `<img>` (`dark:hidden` / `hidden dark:block`) with zero `<canvas>`.
- **Landing Page (`/`):** Unified `max-w-[1380px]` container, sticky navbar (`Paket`, `Cara Kerja`, `Arsitektur`, `Teknologi`, `FAQ`, `Dokumentasi`, 3-mode theme toggle, primary CTA) with `IntersectionObserver` scroll-spy, 6 sections (`Hero` with 4-item dotless Trust Strip + interactive 4-tab `HeroPanelPreview` for `Domain`, `Database`, `File Manager`, `Cadangan`; `PlansSection` `#paket` dark showcase band with `1 / 3 / 6 / 12 Bulan` `<SegmentedControl>` from `/api/public/plans`; `GetStartedSection` `#cara-kerja` 2-column stepper `01`/`02`/`03`; `ArchitectureDiagramSection` `#arsitektur` 4-stage interactive pipeline; `TechStackSection` `#stack` categorized `<SegmentedControl>` explorer; `FaqAndCtaSection` `#faq` 6-item `v1.3` FAQ + full-width CTA banner), and minimal dither footer with title-case columns (`Platform`, `Dokumentasi`, `Legal`) linking `/docs`, `/docs/terms`, `/docs/privacy`.
