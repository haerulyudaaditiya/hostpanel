# AGENTS.md - Engineering, Security & Workflow Rules

Repository: **hostpanel** - self-hosted shared hosting control panel.
- **Host:** Go (`Echo v4` + `database/sql` SQLite + `go:embed`), single binary (`CGO_ENABLED=0`), managing an **LXD container (`hosting-server`)**.
- **Container (`hosting-server`):** Ubuntu 24.04 LTS, Apache2 (`mpm_event`, `mod_rewrite`, `proxy_fcgi`), PHP-FPM (`8.2`, `8.3`, `8.4` in `ondemand` mode), MariaDB, phpMyAdmin, OpenSSH SFTP (`ChrootDirectory`).
- **Frontend:** React + Vite + TypeScript (`strict: true`) + Tailwind CSS + `shadcn/ui` + `lucide-react` + `motion` (`motion/react` `LazyMotion`) + CodeMirror 6 (`@uiw/react-codemirror`).

Read `SPEC.md` and `TASKS.md` before coding. Treat `backend/db/schema.sql`, `docs/API.md`, `docs/INFRA.md`, and `docs/DESIGN.md` as the single sources of truth.

---

## 1. Non-Negotiable Security Rules (OWASP-Aligned)

1. **Zero Shell String Injection:**
   - Never call `exec.Command("sh", "-c", ...)` or interpolate user input into command strings.
   - All OS/LXD actions must call static scripts in `SCRIPTS_DIR` with separate argument slices, matching `docs/INFRA.md` exactly:
     - `sudo <SCRIPTS_DIR>/add-vhost.sh <username> <subdomain> <base_domain> <php_version>`
   - Never pass secrets/passwords as CLI arguments (they leak in `ps` / `/proc`). Pass SFTP passwords via process **stdin** only.
   - Validate all inputs against allowlist regexes in Go before invoking `Executor`, and re-validate inside every Bash script.

2. **Strict Input Allowlists:**
   - `username`: `^[a-z][a-z0-9]{2,15}$` (nullable in SQLite while an account is in `onboarding` status after email or Google OAuth signup prior to `POST /api/auth/onboarding`; block reserved on registration/onboarding: `root`, `admin`, `www-data`, `ubuntu`, `pma`, `panel`, `system`, `mysql`, `nobody`, `sftponly`, `hosting`, `hostpanel`; the initial `.env` admin seeder `ADMIN_USERNAME=admin` is exempt).
   - `subdomain`: `^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$` (no dots `.`; Cloudflare Universal SSL covers `*.BASE_DOMAIN` only; block reserved: `www`, `pma`, `phpmyadmin`, `admin`, `panel`, `api`, `mail`, `ftp`, `sftp`).
   - `php_version`: must be in `ENABLED_PHP_VERSIONS` (`8.2`, `8.3`, `8.4`).
   - `db_suffix`: `^[a-z0-9_]{1,16}$` (combined `<username>_<db_suffix>` must be `<= 32` chars).

3. **Ownership & Role Enforcement (Anti-IDOR):**
   - `RequireAuth` must query SQLite (`users`) on every request to validate real-time `role`, `status`, and `token_version` (immediately revoking suspended/deleted users and rotated passwords). During admin impersonation, `RequireAuth` must validate both the target user (`role=user`, `status=active`, `token_version`) and the impersonating admin (`role=admin`, `status=active`, `token_version == imp_tv`); `BlockDuringImpersonation` blocks `/api/auth/change-password` and `/api/auth/logout-all`.
   - Every `/api/panel/*` handler must scope SQL queries and filesystem paths strictly to the authenticated `user_id` and `username` from the verified session context. Never accept `user_id` from request payloads.
   - Every `/api/admin/*` route must pass `RequireAuth` + `RequireAdmin`.
   - Every `/api/panel/*` route must pass `RequireAuth` + `RequireActiveUser`.

4. **File Manager Sandboxing (Anti-Path Traversal & Zip Slip):**
   - Client root on Host is `<DATA_DIR>/<username>` (mounted into container at `/home/hosting/<username>` with LXD `shift=true` using shared group `hostpanel` with identical GID, `2770` + access/default POSIX ACL (`u:<username>:rwx,g:hostpanel:rwx,o::---`) on `public_html`, `root:hostpanel 0750` + `u:<username>:rx` ACL on `.logs`, and `<username>:hostpanel 0664` on `.logs/error.log`; in `dev` mode uses `./data/mock-hosting/<username>`).
   - Block all File Manager read/write/move/delete/download/extract access to internal dot-directories `.logs` and `.tmp` at the client root.
   - Before every filesystem operation:
     1. Reject null bytes and clean relative path (`filepath.Clean`).
     2. Resolve symlinks via `filepath.EvalSymlinks` (on target if it exists, or on its nearest existing parent directory).
     3. Verify `resolved == baseDir || strings.HasPrefix(resolved, baseDir + string(os.PathSeparator))`.
   - For ZIP extraction:
     1. Reject entries with `f.Mode()&os.ModeSymlink != 0`.
     2. Enforce total decompressed size limit against remaining `disk_quota_mb` (anti-Zip Bomb).
     3. Verify each entry's resolved destination remains inside the target directory before writing.
   - Enforce `max_upload_mb` (capped at `<= 95` MB for Cloudflare Free 100 MB limit) and `disk_quota_mb` from the user's plan before writing bytes.

5. **Database, Auth & Secret Hygiene:**
   - Use parameterized queries (`?`) for all SQLite queries.
   - For MariaDB DDL (`CREATE DATABASE`, `CREATE USER`, `ALTER USER`, `DROP DATABASE`, `DROP USER`, `GRANT`) where placeholders are unsupported, validate identifiers against `^[a-z0-9_]{1,32}$` and wrap in backticks. Provision client MariaDB users consistently for both `localhost` and `127.0.0.1` (e.g. `'dbuser'@'%'` with MariaDB bound strictly to localhost/LXD bridge, or explicit `'localhost'` + `'127.0.0.1'` grants).
   - Never store MariaDB client passwords or SFTP passwords in SQLite. Return generated passwords once in the API response.
   - Hash panel login passwords with `bcrypt` (cost `12`).
   - Store session JWT in an `HttpOnly`, `SameSite=Lax` cookie named `__Host-hp_session` (`Path=/`, no `Domain` attribute, `Secure=true`) when `COOKIE_SECURE=true` to prevent subdomain cookie tossing from `*.BASE_DOMAIN` (`hp_session` in local HTTP dev). Never store tokens in `localStorage`.
   - Enforce strict CSRF protection on all state-changing `/api/*` requests (`POST`, `PUT`, `PATCH`, `DELETE`) because `*.BASE_DOMAIN` is same-site with `BASE_DOMAIN`: verify exact `Origin` matches `APP_ORIGIN`, require a custom header (`X-CSRF-Token` or `X-Requested-With`), and reject form-encoded bodies (`application/x-www-form-urlencoded`, `text/plain`) on JSON endpoints.
   - Rate-limit all 9 auth endpoints (`register`, `login`, `verify-email`, `forgot-password`, `reset-password`, `google/start`, `google/callback`, `onboarding`, `verify-email/resend`) per client IP, trusting `CF-Connecting-IP` **only** when `RemoteAddr` is loopback (`127.0.0.1` / `::1`) and falling back to `RemoteAddr` otherwise.
   - Never commit real secrets, tokens, or `.env` files.
   - Optional integrations (Google OAuth, Cloudflare Turnstile, Resend transactional email, `WEB_TERMINAL_URL`) must degrade gracefully when unconfigured (`SecurityHeaders` adds `WEB_TERMINAL_URL` origin to `Content-Security-Policy` `frame-src` only when configured).

---

## 2. Anti-Over-Engineering & Code Hygiene

1. **Flat Go Package Layout:** Keep packages flat under `backend/internal/`: `config`, `store`, `executor`, `service`, `handler`, `middleware`, `webui`, `mailer`, `oauth`, `turnstile`. Do not introduce GORM, repository abstractions over SQLite, DI containers, or multi-layer enterprise boilerplate.
2. **Strict Scope Boundary:** Implement only what is specified in `SPEC.md` and `TASKS.md`. Do not add out-of-scope features (classic FTP port 21, custom external domains/DNS/ACME, billing/payment gateway, PHP 7, or an in-browser SSH daemon/XTerm.js server - Web Terminal is supported only via optional external `ttyd` URL in `WEB_TERMINAL_URL`).
3. **Zero Slop Rules:**
   - Never swallow errors silently (`_ = ...`) without a clear reason.
   - Never use `any` or `@ts-ignore` in TypeScript.
   - Ask before adding new Go modules or npm packages beyond `SPEC.md`.
   - Follow `docs/DESIGN.md` for all UI work (no emojis, no neon gradients, no marketing hype).

---

## 3. Skill Routing

- **Task scoping & simplicity:** `lean-build`, `ponytail`
- **Go & Bash implementation:** `antislop`, `antislop-code`, `context7-mcp`
- **Dashboard & Auth UI (`/admin/*`, `/panel/*`, `/login`, `/register`):** `interface-design`, `antislop-ui`, `modern-web-guidance`
- **Landing Page (`/`):** `design-taste-frontend`, `antislop-copywriting`
- **Browser & Cookie verification:** `chrome-devtools`, `cookie-debugging`, `investigate-first`
- **Pre-commit audit:** `security-review`, `find-bugs`, `ponytail-review`, `verify-and-stop`

---

## 4. Learning-by-Doing Protocol (Go Onboarding)

- **Developer background:** Experienced in PHP (Laravel/CodeIgniter) and Python; learning Go through this project.
- **Style:** Write plain, idiomatic ("boring") Go. Avoid unnecessary generics, reflection, or complex concurrency.
- **Keep source clean:** Never put beginner tutorial comments inside `.go` files.
- **Chat takeaway:** After finishing any backend Go task, append a brief `### Go Takeaways` section (max 4 bullets) in the chat reply:
  1. New Go idioms introduced in the diff, mapped concisely to Laravel/PHP or Python equivalents.
  2. One key file and line range the developer should inspect manually (auth, SQL, path check, or command execution).

---

## 5. Verification Gate (Required Before `DONE`)

1. Run `make check` (`go vet`, `golangci-lint`, `gosec`, `shellcheck`, `tsc --noEmit`).
2. Run `make test` (must include negative security tests for path traversal, Zip Slip, invalid identifiers, and RBAC/IDOR checks).
3. Check `git diff` for UI/copywriting guardrail regressions before committing: zero `<Badge` / `components/ui/badge`, zero hardcoded `bg-white` or `transition-all`, zero em dashes (`U+2014`), zero forbidden Indonesian UI/email terms (`kata sandi`, `berkas`, `administrator`, `konsol`, `ID Sistem`), and `backend/internal/webui/dist` contains `.gitkeep` only.
4. Update checkboxes in `TASKS.md`.

---

## 6. Frontend UI Guardrails

1. **Zero-Badge Policy (`StatusIndicator` & Plain Typography):** Do NOT introduce `<Badge>` or bordered/filled pill tags anywhere in the UI. Use `<StatusIndicator>` (colored semantic text without status dot) for operational statuses, audit categories, and actor markers (e.g., `Admin HostPanel`), or plain semantic typography for metadata.
2. **Plain Typographic Card & Section Headers:** Keep card `<h3>` titles and metric labels plain text without decorative icons. Keep icons only inside alert, announcement, or callout banners.
3. **Unified Toolbar Controls & Live Toggle:** Standardize `<Input>`, `<Select>`, `<Button>`, and `<SegmentedControl>` in toolbars to `h-11 sm:h-9` (or `min-h-11 sm:min-h-9`). Render Live polling toggles as `variant="secondary"` with calm semantic text color (no pulsing dot animation), concise label, and `aria-pressed`; show polling cadence as plain `text-xs text-text-muted tabular-nums` text in the header, never a `rounded-full` status pill.
4. **No Repeated Icons on Row Text Buttons:** Avoid repeating identical icons inside consecutive text buttons in lists/tables (e.g., `Setujui`, `Ubah`, `Reload`, `Restart`, session sign-out buttons). Use clean text buttons or icon-only `DropdownMenu` / `CopyButton` controls.
5. **Modal Wrapper & Destructive Confirmations:** Always wrap dialogs in `<Modal>` (never raw `<DialogContent>`). Require explicit confirmation modals (`<Modal>` or `<DestructiveConfirmModal>`) before destructive or security-sensitive actions (`Reset Password`, `Restart`, `Delete`, `Logout All`).
6. **Semantic CSS Tokens & Radius Scale Only:** Use semantic tokens (`bg-surface`, `bg-surface-inset`, `bg-destructive/10`, `bg-status-pending/10`) and the radius scale (`rounded-sm`, `rounded-md`, `rounded-lg`, `rounded-xl`). Never hardcode `bg-white` or light-mode-only hex backgrounds.
7. **Complete Loading, Empty, Error & A11y States:** Never flash `0` in summary strips while loading (`"-"` or skeleton instead); provide a `Reset Filter` action on filtered empty states; use `role="alert"` / `role="status"`, `aria-labelledby`, `aria-describedby`, and `aria-current`; enforce 44px mobile touch targets and `[@media(hover:hover)]:hover:` on hover accents.

---

## 7. Indonesian Copywriting & Glossary Guardrails

Applies to all user-facing Indonesian copy in `frontend/src/`, `backend/internal/mailer/`, `backend/internal/service/` (user-facing activity/error strings), and `scripts/templates/default-index.html.tmpl`.

1. **Locked Glossary (Use -> Avoid):**
   - `admin` / `Admin` -> avoid `administrator`, `pengelola`, `pengelola server`
   - `password` / `Password`, `Reset Password`, `Ubah Password` -> avoid `kata sandi`, `atur ulang`, `pengaturan ulang`
   - `Username` (account, SFTP, Web Terminal; keep `Username Database` for MariaDB) -> avoid `ID Sistem`, `SFTP Username`, `user:`
   - `file` / `File` -> avoid `berkas`
   - `unggah` / `Unggah` and `unduh` / `Unduh` -> avoid `upload` / `download` in Indonesian prose/labels
   - `panel` / `Panel` -> avoid `konsol`
   - `shared hosting` (keep lowercase mid-sentence) -> do not over-translate into stiff literal Indonesian
   - Intentional exceptions to preserve: `UTF-8` in `FileEditorPane` status bar and `Reload` / `Restart` service action buttons on `/admin/system`.
2. **No Internal Jargon Leakage:** Write for panel users, not engineers reading the codebase. Never expose protocol, storage, or implementation internals in UI copy, emails, or client docs (e.g., `CRC-16`, `EMVCo`, `tag 54`, `merchant acquirer`, `nominal injeksi`, `payload`, `VirtualHost`, `soket PHP-FPM`, `ChrootDirectory`, `mpm_event`, `Zip Slip`, `apache2ctl configtest`, `SFTP_ENABLED=false`, `Uptime Proses Go`, `(/ ZFS)`, `72 byte`, `1 MiB`/`64 KiB`, or raw HTTP status numbers like `(429)`/`(401)`).
3. **Natural Indonesian & Punctuation:** Avoid literal AI calques (e.g., `mendekati batas tinggi` -> `sudah tinggi`). Never use the em dash character (`U+2014`) in UI copy, emails, code comments, or `.md` files; use colons, commas, parentheses, or standard hyphens instead.
4. **Truthful Technical Claims:** Never describe limits or capabilities inaccurately (e.g., use `"Password terlalu panjang."` instead of `"maksimal 72 karakter"` for bcrypt's 72-byte limit; never claim clients can change Apache `DocumentRoot` via UI).
