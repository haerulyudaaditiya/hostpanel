# DESIGN.md — UI Tokens & Anti-Slop Rules

## 1. Visual System
- **Theme:** Dark-mode default grounded in the neutral `zinc` scale, optional crisp light mode.
- **Semantic CSS Tokens (no hardcoded component hex/zinc classes):**
  - `--canvas`: page background (`zinc-950` dark / `zinc-50` light)
  - `--surface`: card/panel background (`zinc-900` dark / `white` light)
  - `--surface-raised`: popovers/modals (`zinc-850`/`zinc-900` dark / `white` light)
  - `--surface-inset`: text inputs & code/log areas (slightly darker than `--surface` in dark mode)
  - `--border-hairline`: `rgba(255, 255, 255, 0.08)` dark / `rgba(0, 0, 0, 0.08)` light (`1px` solid, no heavy shadows)
  - `--text-primary`, `--text-secondary`, `--text-muted`
  - Primary Action: high-contrast neutral (`zinc-100` on `zinc-950` in dark; `zinc-950` on `zinc-100` in light)
  - Status Colors (badges/dots only): `emerald-500` (`active`/online), `amber-500` (`pending`/warning), `red-500` (`suspended`/error)

## 2. Typography
- **UI Font:** `Inter` or `Geist Sans`, `text-sm` baseline for tables and forms.
- **Monospace Font:** `JetBrains Mono` for subdomains, DB identifiers, file paths, SFTP credentials, error logs, and text editor.
- **Numbers:** Apply `tabular-nums` to CPU/RAM/Disk metrics, quota bars, byte sizes, and IDR prices.

## 3. Prohibitions
- No emojis in any UI element (use `lucide-react`, `strokeWidth={1.75}`, `16px`–`18px`).
- No neon gradients, glowing orbs, or glassmorphism on dashboard views.
- No hype filler copy ("Blazing Fast", "Next-Gen", "AI-Powered"). Use direct labels (`Create Subdomain`, `Extract ZIP`, `Reset Password`).
- No Monaco Editor in v1; use a monospace `<textarea>` with line/character count for config edits.

## 4. Page Shells & Interaction Patterns
- **Dashboard (`/admin/*`, `/panel/*`):** `240px` fixed left sidebar on desktop (drawer on mobile), compact top header with breadcrumbs + account actions, `max-w-6xl` content container.
- **Workbench Signature Elements:**
  - Domain rows include an inline **PHP-version segmented switcher** (`8.2 | 8.3 | 8.4`) alongside a live status dot.
  - `/panel` overview leads with a compact monospace **quota strip** (`tabular-nums`) for Disk, Domains, and Databases.
- **One-Time Password Modal:** Used for Admin user approve SFTP password, Reset SFTP Password, and MariaDB DB create/reset password. Must render inside a monospace credential box with a Copy button, an explicit "shown once — save now" warning, and manual dismiss acknowledgment (never toast-only).
- **Destructive Confirmation Modal:** Deleting a user (`/admin/users`), deleting a domain with `delete_files=true` (`/panel/domains`), or dropping a MariaDB database (`/panel/databases`) requires typing the exact target identifier (`username`, `subdomain`, or `db_name`) before confirming.
- **Conditional SFTP Card:** On `/panel/files`, hide the SFTP (FileZilla) info card and Reset SFTP Password button when `sftp_enabled=false` (Web File Manager is the primary upload path).
- **Landing Page (`/`):** Top navbar (Brand + Login/Register), clear hero (~60–80 words/screen) featuring a **live HTML UI preview frame** of the HostPanel workbench (domain row + inline PHP switcher) + CTA, dynamic Active Plans grid from `/api/public/plans`, 3-step XAMPP deployment guide, minimal footer.
