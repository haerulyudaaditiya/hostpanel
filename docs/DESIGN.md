# DESIGN.md — UI Tokens & Anti-Slop Rules

> Acuan utama: `docs/DESIGN-SPEC.md` (disepakati 14 Desember 2026). File ini ringkasan token yang berlaku; bila bertentangan, DESIGN-SPEC yang menang.

## 1. Visual System
- **Theme:** Light sage mode and dark green-charcoal mode, both first-class toggle (`hostpanel-theme` in `localStorage`, applied synchronously before first paint).
- **Semantic CSS Tokens (no hardcoded component hex or raw palette classes):**
  - `--canvas`: page background (`#F6F7F4` light / `#08110F` dark)
  - `--surface`: card/panel background (`#FFFFFF` light / `#0D1714` dark)
  - `--surface-raised`: popovers, menus, dialogs (`#FFFFFF` light / `#12201B` dark)
  - `--surface-inset`: text inputs, credential boxes, log/code areas (`#EEF1EC` light / `#0A130F` dark)
  - `--surface-hover`: subtle hover fill (`#EEF1EC` light / `#0A130F` dark)
  - `--border-hairline`: `#DDE2DC` light / `rgba(255, 255, 255, 0.09)` dark
  - `--border-strong`: `#C9D2CA` light / `rgba(255, 255, 255, 0.16)` dark
  - `--text-primary`: `#101A17` light / `#EDF3F0` dark
  - `--text-secondary`: `#4C5A54` light / `#9DB0A8` dark
  - `--text-muted`: `#5F6D66` light / `#7E938A` dark
  - Primary Action: teal (`#007A66` light, white text / `#00C9A7` dark, `#04110D` text). Amber `#F5B83D` only for the main landing CTA, never panel brand
  - Brand Accent (focus rings & active markers): teal `--brand-accent` (`#007A66` light / `#00C9A7` dark), sidebar `--sidebar` (`#EEF1EC` light)
  - Status Colors (badges/dots only): Teal (`active`), amber `#B97A1E`/`#E8A33D` (`pending`/warning), red `#C62F36`/`#E5484D` (`suspended`/destructive)
- **Elevation Strategy:**
  - Light mode: crisp 1px hairline borders paired with subtle layered shadows (`--shadow-surface`, `--shadow-raised`).
  - Dark mode: hairline borders paired with a quiet top-edge inner highlight (`inset 0 1px 0 rgba(255, 255, 255, 0.05)`) rather than heavy drop shadows.

## 2. Typography
- **UI Font:** Self-hosted `Plus Jakarta Sans Variable` (`@fontsource-variable/plus-jakarta-sans`), `text-sm` baseline for tables and forms.
- **Monospace Font:** Self-hosted `JetBrains Mono Variable` (`@fontsource-variable/jetbrains-mono`) for subdomains, DB identifiers, file paths, SFTP credentials, error logs, and text editor.
- **Numbers:** Apply `tabular-nums` to CPU/RAM/Disk metrics, quota bars, byte sizes, and IDR prices.

## 3. Motion Timing
- **Easing:** `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for entering/interactive controls; `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)` for on-screen sliding indicators.
- **Durations:** Button press `150ms` (`active:scale-[0.97]`), tooltips/dropdowns `125–180ms`, modals/drawers `180–240ms`. Keyboard-initiated `Cmd+K` command palette opens/closes instantaneously.
- **Accessibility:** Respect `prefers-reduced-motion` by suppressing transform motion and status breathing loops while preserving subtle opacity feedback.

## 4. Prohibitions
- No emojis in any UI element (use `lucide-react`, `strokeWidth={1.75}`, `16px`–`18px`).
- No neon gradients, glowing orbs, or glassmorphism spread across dashboard cards/sidebars.
- No hype filler copy ("Blazing Fast", "Next-Gen", "AI-Powered") and no em dashes (`—`) in UI prose. Use direct labels (`Create Subdomain`, `Extract ZIP`, `Reset Password`).
- No Monaco Editor in v1; use a monospace `<textarea>` with line/character count for config edits.

## 5. Page Shells & Interaction Patterns
- **Dashboard (`/admin/*`, `/panel/*`):** `250px` fixed left sidebar, collapsible to 56px icon rail on desktop (slide-over drawer on mobile with `>= 44px` tap targets), sticky top header with breadcrumb + `Cmd+K` trigger + theme toggle + account menu, full-width content, 32px desktop padding.
- **Workbench Signature Elements:**
  - Domain rows include an inline **PHP-version segmented switcher** (`8.2 | 8.3 | 8.4`) alongside a live status dot.
  - `/panel` overview leads with a compact monospace **quota strip** (`tabular-nums`) for Disk, Domains, and Databases.
- **One-Time Password Modal:** Used for Admin user approve SFTP password, Reset SFTP Password, and MariaDB DB create/reset password. Must render inside a monospace credential box with a Copy button, an explicit "shown once" warning, and manual dismiss acknowledgment (never toast-only).
- **Destructive Confirmation Modal:** Deleting a user (`/admin/users`), deleting a domain with `delete_files=true` (`/panel/domains`), or dropping a MariaDB database (`/panel/databases`) requires typing the exact target identifier (`username`, `subdomain`, or `db_name`) before confirming.
- **Conditional SFTP Card:** On `/panel/files`, hide the SFTP (FileZilla) info card and Reset SFTP Password button when `sftp_enabled=false` (Web File Manager is the primary upload path).
- **Landing Page (`/`):** Top navbar (Brand + Login/Register), clear hero (~60–80 words/screen) featuring a **live HTML UI preview frame** of the HostPanel workbench (domain row + inline PHP switcher) + CTA, dynamic Active Plans grid from `/api/public/plans`, 3-step XAMPP deployment guide, minimal footer.
