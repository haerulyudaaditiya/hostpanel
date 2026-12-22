# SPEC.md - System Architecture & Scope

## 1. Goal
**hostpanel** is a self-hosted shared hosting control panel for deploying native PHP projects (migrated from XAMPP) onto an Ubuntu Server running LXD for campus/academic shared hosting, built from scratch with original Go and React code.

---

## 2. Infrastructure Topology (Host + LXD)

- **Host (Dual Boot Ubuntu Server 24.04 LTS):**
  - Runs **LXD**, **Tailscale** (team SSH on port 22), **Cloudflare Tunnel (`cloudflared`)**, and the **hostpanel** Go binary (bound to `127.0.0.1:<APP_PORT>` via `APP_PORT`, default `127.0.0.1:8080`, production example `APP_PORT=3000` -> `127.0.0.1:3000`).
  - Does not install Apache, PHP, or MariaDB directly on the host OS.
  - Stores client web roots on Host at `/srv/hostpanel/clients` (`DATA_DIR`), mounted into LXD container `hosting-server` at `/home/hosting` with `shift=true` and shared group `hostpanel` (identical GID on Host & container) + POSIX default ACLs (`setfacl`).
- **LXD Container `hosting-server` (Ubuntu 24.04 LTS, CPU/RAM limited):**
  - Runs **Apache2** (`mpm_event`, `mod_rewrite`, `mod_proxy_fcgi`, `mod_headers`), **PHP-FPM** (`8.2`, `8.3`, `8.4`, `pm = ondemand`), **MariaDB**, **phpMyAdmin**, and optional **OpenSSH SFTP** (`ChrootDirectory /home/hosting/%u`, `ForceCommand internal-sftp`, port `2222`, controlled by `SFTP_ENABLED` for LAN/Tailscale/port-forward). Web File Manager over HTTPS (Cloudflare Tunnel) is the primary upload path from the public internet.
  - Container IP is pinned statically on `lxdbr0` or exposed via LXD `proxy` devices (port `80` and `127.0.0.1:3306` -> container `3306`).
  - Client directory tree inside `hosting-server`:
    - `/home/hosting/<username>`: `root:root`, `0755` (required by OpenSSH chroot).
    - `/home/hosting/<username>/.logs`: `root:hostpanel`, `0750` + ACL `u:<username>:rx`; `.logs/error.log` (`<username>:hostpanel`, `0664`) and `.logs/<subdomain>-access.log` (`root:hostpanel`, `0640`), both rotated via `logrotate` (`daily`, `maxsize 5M`, `rotate 3`, `compress`).
    - `/home/hosting/<username>/.tmp`: `<username>:<username>`, `0700` (isolated PHP upload/session temp dir).
    - `/home/hosting/<username>/<subdomain>/public_html`: `<username>:hostpanel`, `2770` (`setgid`) + access & default POSIX ACL (`u:<username>:rwx,g:hostpanel:rwx,o::---`, blocking cross-user reads in Web Terminal).
- **Cloudflare Tunnel Ingress (on Host):**
  - `BASE_DOMAIN` -> `http://127.0.0.1:<APP_PORT>` (Landing Page, Go Panel, and authenticated `/terminal/` reverse proxy; protected with `__Host-` cookie, strict `Origin`/CSRF checks, and `SecurityHeaders` CSP)
  - `pma.BASE_DOMAIN` -> `http://<LXD_CONTAINER_IP>:80` (phpMyAdmin)
  - `*.BASE_DOMAIN` -> `http://<LXD_CONTAINER_IP>:80` (Client Apache VirtualHosts)
  - Internal `ttyd` (`WEB_TERMINAL_UPSTREAM`, optional `WEB_TERMINAL_URL=/terminal/`) -> proxied behind `/terminal/` with session auth, strict `Origin == APP_ORIGIN` anti-CSWSH checks, PAM `faillock` + UID `>= 1001` hardening, and `/etc/security/limits.d/99-hostpanel-users.conf` (`@sftponly`: `nproc 128/160`, `nofile 512/1024`, `as 524288/786432`, `priority 10`), and monitored alongside `cloudflared` in `CheckServices`.
- **Optional `.env` Integrations:** Google OAuth 2.0, Cloudflare Turnstile, Resend transactional email (falling back to `slog` in dev), and admin support contacts (`SUPPORT_WHATSAPP_URL`, `SUPPORT_EMAIL`).

---

## 3. Tech Stack

- **Backend:** Go (`1.27+` / per `backend/go.mod`), `github.com/labstack/echo/v4`, `database/sql` + `modernc.org/sqlite` (pure Go, no CGO, schema `v7`), `github.com/shirou/gopsutil/v4`, `github.com/go-sql-driver/mysql`, `golang.org/x/crypto/bcrypt`, `github.com/golang-jwt/jwt/v5`, and pure-stdlib RFC 6238 TOTP (`backend/internal/totp`).
- **SQLite Schema v7 Additions:** `client_backups` table; `domains` columns `docroot_subpath`, `maintenance_mode`; `users` columns `php_display_errors`, `php_memory_limit_mb`, `php_max_execution_time`, `totp_secret_enc`, `totp_enabled`, `totp_recovery_hashes`, `totp_last_step`.
- **Frontend:** React, Vite, TypeScript (`strict: true`), Tailwind CSS, `shadcn/ui`, `lucide-react`, `motion` (`motion/react` `LazyMotion`), `@uiw/react-codemirror` (CodeMirror 6). Embedded into Go via `go:embed`.
- **OS Provisioning:** 8 static Bash scripts in `/usr/local/sbin/panel-scripts/` invoked via restricted `sudoers` and `lxc exec`.

---

## 4. Scope (v1.4)

### In-Scope
1. **Public (`/` & `/docs`):**
   - 6-section Landing Page (`Hero` with live HTML/React preview, `TechStackSection` `#stack`, `ArchitectureDiagramSection` `#arsitektur`, `PlansSection` `#paket` pulling active plans from SQLite, `GetStartedSection`, and `FaqAndCtaSection` `#faq` + closing CTA banner) plus active announcement banner (if any).
   - Documentation portal (`/docs` & `/docs/:slug`, including Legal `terms`/`privacy`), optional support contacts from `.env`, and `NotFoundPage` (`*`).
2. **Auth (`/login`, `/register`, `/onboarding`, `/verify-email`, `/forgot-password`, `/reset-password`, `/auth/callback`, `/panel/pending`):**
   - Registration with `name`, `email`, and `password` (plus optional Cloudflare Turnstile and Resend email verification) or Google OAuth; all new accounts start as `onboarding` (with immediate session cookie) until `plan_id` is submitted via `POST /api/auth/onboarding`, which auto-generates a unique `hpXXXXX` username, creates the initial registration invoice, and moves status to `pending`. All 9 auth endpoints are rate-limited per client IP.
   - Email-only login (`email` + password, or Google OAuth) sets an `HttpOnly` JWT cookie; `pending` users land on `/panel/pending`.
   - Self-service password change, forgot/reset password via email token, `POST /api/auth/logout-all`, and Admin 2FA TOTP verification (`POST /api/auth/login/2fa`) and enrollment (`POST /api/auth/2fa/setup`, `POST /api/auth/2fa/enable`, `POST /api/auth/2fa/disable`).
3. **Admin (`/admin/*`):**
   - Host telemetry (CPU %, RAM, Disk) and 6-field `ServiceStatus` (`container`, `apache`, `mariadb`, `ssh`, `web_terminal`, `cloudflared`).
   - Security (`/admin/security`): Admin 2FA TOTP setup/enable/disable with 8 single-use recovery codes and panel password management.
   - Users: Filter by `onboarding`/`pending`/`active`/`suspended`; Approve (`pending` -> `active`, blocked with `409 BILLING_APPROVAL_REQUIRED` while an unpaid registration invoice exists, provisions OS without returning plaintext SFTP passwords to admins, sends best-effort email), Suspend/Unsuspend, Change Plan, Reset Panel Password, Impersonate client (`Mode Bantuan Admin`, audited), Delete (removes vhosts, DBs, Linux user, SQLite records, and client backup directory).
   - Billing (`/admin/billing`): Manual transfer/e-wallet and EMVCo QRIS settings, invoice approval/cancellation, payment activation/renewal/upgrade settlement (recomputing upgrade `bonus_days` at approval time under a shared lifecycle mutex).
   - Plans CRUD (`/admin/plans`): 2 default seeded plans (`Starter Mahasiswa`, `Bisnis UMKM`); configurable price (capped at `<= 100_000_000` IDR), `max_domains`, `max_databases`, `disk_quota_mb`, `max_upload_mb` (capped at `<= 95` MB due to Cloudflare Free 100 MB limit), `is_active`.
   - Global Domains/Databases list (including real-time MariaDB database sizes in `/admin/resources`), System Announcement editor, System Health & Resource Monitor (`/admin/system` with `/proc` host telemetry, 5s cached LXD container health, safe `apache2`/`php*-fpm` reload/restart with `apache2ctl configtest` and 10s cooldown), and filtered Audit Logs (`q`, `category`, `range`, with `AUDIT_RETENTION_DAYS` cleanup).
4. **Client Panel (`/panel/*`):**
   - Overview: Quota usage bars (disk, domains, databases), real-time database size summary, plan info, expiry reminder banner, announcement banner.
   - **Billing & Upgrades (`/panel/billing`):** View registration/renewal/upgrade invoices, pay via manual bank transfer/e-wallet or EMVCo dynamic/static QRIS with WhatsApp confirmation, request higher-tier plan upgrades with server-side remaining-days bonus conversion; accounts suspended for `billing` retain billing-only access while admin-suspended accounts remain locked out.
   - **Domains & PHP:** Create/delete `<subdomain>.BASE_DOMAIN`, switch PHP version (`8.2`/`8.3`/`8.4`), update Document Root subfolder (`public_html/<subpath>`) and HTTP 503 Maintenance Mode with `Retry-After: 300` (`PATCH /api/panel/domains/:id/settings`), configure safe PHP options (`display_errors`, `memory_limit` `64`/`128`/`256`, `max_execution_time` `30`/`60`/`120`, synced with PHP-FPM `upload_max_filesize` via `GET`/`PUT /api/panel/php/options`), view active PHP extensions (`GET /api/panel/php/extensions`), auto-create starter `index.html`, open external URL.
   - **Databases:** Create/delete `<username>_<suffix>` MariaDB DB + user, real-time database size visibility on `/panel/databases` and `/panel/overview`, one-time password modal, reset DB password, link to phpMyAdmin.
   - **File Manager & SFTP:** Browse `<subdomain>/...`, multi-file drag-and-drop upload (5m HTTP deadlines), `.zip` compression (`POST /api/panel/files/compress`), streaming folder `.zip` downloads (`GET /api/panel/files/download`), ZIP upload + safe extract, bulk copy/duplicate (`POST /api/panel/files/bulk-copy`), bulk delete & move, single file download (5m HTTP deadline), atomic `os.Root` overwrites for SFTP-uploaded files, CodeMirror 6 text editor, plus optional SFTP (FileZilla) info card & client self-service Reset SFTP Password in `/panel/settings` (shown only when `SFTP_ENABLED=true`).
   - **Backups (`/panel/backups`):** Self-service backup & restore (`GET`/`POST /api/panel/backups`, `GET /api/panel/backups/:id/download`, `POST /api/panel/backups/:id/restore`, `DELETE /api/panel/backups/:id`; up to 3 slots per user, `full`/`files`/`databases` scopes, two-pass restore validation inside `os.Root`), plus background daily `hostpanel.db` snapshots via `VACUUM INTO` (7-snapshot retention).
   - **Web Terminal (`/panel/terminal`):** Optional iframe integration backed by the authenticated `/terminal/` reverse proxy to internal `ttyd` when `WEB_TERMINAL_UPSTREAM` (or explicit `WEB_TERMINAL_URL`) is configured.
   - **Error & Access Logs, Settings & Support:** View, filter (`q`, error level, HTTP status group), live-poll (with visibility pause and `429`/`401` guard), copy, download (`.log`), or clear combined PHP-FPM + Apache error logs and per-subdomain Apache access logs (last 512 KiB / up to 500 lines), manage security/password/SFTP settings, view scoped **Aktivitas Akun** history (`GET /api/panel/activity` with admin identity and IP redaction), and access optional admin support contacts.

### Out-of-Scope (Deferred / Excluded)
- In-browser SSH daemon or `XTerm.js` emulator (internal `ttyd` behind `/terminal/` reverse proxy via `WEB_TERMINAL_UPSTREAM` is used instead).
- Classic FTP port 21 (`vsftpd`).
- Custom external domains / DNS / ACME management.
- Automated third-party payment gateway integration (lightweight manual billing with bank transfer/e-wallet and QRIS is included).
- PHP 7.x.
