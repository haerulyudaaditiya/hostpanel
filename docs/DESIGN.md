# DESIGN.md — UI Tokens & Anti-Slop Rules

## 1. Visual System
- **Theme:** Dark-mode default (`zinc` neutral scale), optional crisp light mode.
- **Surfaces & Borders:**
  - Canvas: `bg-zinc-950` (dark) / `bg-zinc-50` (light)
  - Card/Panel: `bg-zinc-900` with `border border-zinc-800` (`1px` solid, no heavy shadows)
  - Text: `text-zinc-100` primary, `text-zinc-400` muted
  - Primary Button: `bg-zinc-100 text-zinc-950 hover:bg-zinc-200`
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

## 4. Page Shells
- **Dashboard (`/admin/*`, `/panel/*`):** `240px` fixed left sidebar on desktop (drawer on mobile), compact top header with breadcrumbs + account actions, `max-w-6xl` content container.
- **Landing Page (`/`):** Top navbar (Brand + Login/Register), clear hero + CTA, dynamic Active Plans grid from `/api/public/plans`, 3-step XAMPP deployment guide, minimal footer.
