# SPEC.md — System Architecture & Scope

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
    - `/home/hosting/<username>` — `root:root`, `0755` (required by OpenSSH chroot).
    - `/home/hosting/<username>/.logs`: `root:hostpanel`, `0750` + ACL `u:<username>:rx`; `.logs/error.log` (`<username>:hostpanel`, `0664`) and `.logs/<subdomain>-access.log` (`root:hostpanel`, `0640`), both rotated via `logrotate` (`daily`, `maxsize 5M`, `rotate 3`, `compress`).
    - `/home/hosting/<username>/.tmp` — `<username>:<username>`, `0700` (isolated PHP upload/session temp dir).
    - `/home/hosting/<username>/<subdomain>/public_html` — `<username>:hostpanel`, `2770` (`setgid`) + access & default POSIX ACL (`u:<username>:rwx,g:hostpanel:rwx,o::---`, blocking cross-user reads in Web Terminal).
- **Cloudflare Tunnel Ingress (on Host):**
  - `BASE_DOMAIN` -> `http://127.0.0.1:<APP_PORT>` (Landing Page, Go Panel, and authenticated `/terminal/` reverse proxy; protected with `__Host-` cookie, strict `Origin`/CSRF checks, and `SecurityHeaders` CSP)
  - `pma.BASE_DOMAIN` -> `http://<LXD_CONTAINER_IP>:80` (phpMyAdmin)
  - `*.BASE_DOMAIN` -> `http://<LXD_CONTAINER_IP>:80` (Client Apache VirtualHosts)
  - Internal `ttyd` (`WEB_TERMINAL_UPSTREAM`, optional `WEB_TERMINAL_URL=/terminal/`) -> proxied behind `/terminal/` with session auth, strict `Origin == APP_ORIGIN` anti-CSWSH checks, and PAM `faillock` + UID `>= 1001` hardening, and monitored alongside `cloudflared` in `CheckServices`.
- **Optional `.env` Integrations:** Google OAuth 2.0, Cloudflare Turnstile, Resend transactional email (falling back to `slog` in dev), and admin support contacts (`SUPPORT_WHATSAPP_URL`, `SUPPORT_EMAIL`).

---

## 3. Tech Stack

- **Backend:** Go (`1.27+` / per `backend/go.mod`), `github.com/labstack/echo/v4`, `database/sql` + `modernc.org/sqlite` (pure Go, no CGO), `github.com/shirou/gopsutil/v4`, `github.com/go-sql-driver/mysql`, `golang.org/x/crypto/bcrypt`, `github.com/golang-jwt/jwt/v5`.
- **Frontend:** React, Vite, TypeScript (`strict: true`), Tailwind CSS, `shadcn/ui`, `lucide-react`, `motion` (`motion/react` `LazyMotion`), `@uiw/react-codemirror` (CodeMirror 6). Embedded into Go via `go:embed`.
- **OS Provisioning:** 8 static Bash scripts in `/usr/local/sbin/panel-scripts/` invoked via restricted `sudoers` and `lxc exec`.

---

## 4. Scope (v1 MVP)

### In-Scope
1. **Public (`/` & `/docs`):**
   - 6-section Landing Page (`Hero` with live HTML/React preview, `TechStackSection` `#stack`, `ArchitectureDiagramSection` `#arsitektur`, `PlansSection` `#paket` pulling active plans from SQLite, `GetStartedSection`, and `FaqAndCtaSection` `#faq` + closing CTA banner) plus active announcement banner (if any).
   - Documentation portal (`/docs` & `/docs/:slug`, including Legal `terms`/`privacy`), optional support contacts from `.env`, and `NotFoundPage` (`*`).
2. **Auth (`/login`, `/register`, `/onboarding`, `/verify-email`, `/forgot-password`, `/reset-password`, `/auth/callback`, `/panel/pending`):**
   - Registration with `name`, `email`, and `password` (plus optional Cloudflare Turnstile and Resend email verification) or Google OAuth; all new accounts start as `onboarding` (with immediate session cookie) until `username` and `plan_id` are submitted via `POST /api/auth/onboarding`, moving status to `pending`. All 9 auth endpoints are rate-limited per client IP.
   - Login (email/username + password, or Google OAuth) sets an `HttpOnly` JWT cookie; `pending` users land on `/panel/pending`.
   - Self-service password change, forgot/reset password via email token, and `POST /api/auth/logout-all`.
3. **Admin (`/admin/*`):**
   - Host telemetry (CPU %, RAM, Disk) and 6-field `ServiceStatus` (`container`, `apache`, `mariadb`, `ssh`, `web_terminal`, `cloudflared`).
   - Users: Filter by `onboarding`/`pending`/`active`/`suspended`; Approve (`pending` -> `active`, provisions OS/SFTP, sends best-effort email), Suspend/Unsuspend, Change Plan, Reset Panel Password, Impersonate client (`Mode Bantuan Admin`, audited), Delete (removes vhosts, DBs, Linux user, SQLite records).
   - Plans CRUD (`/admin/plans`): 2 default seeded plans (`Starter Mahasiswa`, `Bisnis UMKM`); configurable price, `max_domains`, `max_databases`, `disk_quota_mb`, `max_upload_mb` (capped at `<= 95` MB due to Cloudflare Free 100 MB limit), `is_active`.
   - Global Domains/Databases list, System Announcement editor, System Health & Resource Monitor (`/admin/system` with `/proc` host telemetry, 5s cached LXD container health, safe `apache2`/`php*-fpm` reload/restart with `apache2ctl configtest` and 10s cooldown), and filtered Audit Logs (`q`, `category`, `range`, with `AUDIT_RETENTION_DAYS` cleanup).
4. **Client Panel (`/panel/*`):**
   - Overview: Quota usage bars (disk, domains, databases), plan info, announcement banner.
   - **Domains:** Create/delete `<subdomain>.BASE_DOMAIN`, switch PHP version (`8.2`/`8.3`/`8.4`), auto-create starter `index.html`, open external URL.
   - **Databases:** Create/delete `<username>_<suffix>` MariaDB DB + user, one-time password modal, reset DB password, link to phpMyAdmin.
   - **File Manager & SFTP:** Browse `<subdomain>/...`, multi-file drag-and-drop upload, ZIP upload + safe extract, bulk delete & move, single file download, CodeMirror 6 text editor, plus optional SFTP (FileZilla) info card & Reset SFTP Password (shown only when `SFTP_ENABLED=true`).
   - **Web Terminal (`/panel/terminal`):** Optional iframe integration backed by the authenticated `/terminal/` reverse proxy to internal `ttyd` when `WEB_TERMINAL_UPSTREAM` (or explicit `WEB_TERMINAL_URL`) is configured.
   - **Error & Access Logs, Settings & Support:** View, filter (`q`, error level, HTTP status group), live-poll (with visibility pause and `429`/`401` guard), copy, download (`.log`), or clear combined PHP-FPM + Apache error logs and per-subdomain Apache access logs (last 512 KiB / up to 500 lines), manage security/password settings, view scoped **Aktivitas Akun** history (`GET /api/panel/activity` with admin identity redaction), and access optional admin support contacts.

### Out-of-Scope (Deferred / Excluded)
- In-browser SSH daemon or `XTerm.js` emulator (internal `ttyd` behind `/terminal/` reverse proxy via `WEB_TERMINAL_UPSTREAM` is used instead).
- Classic FTP port 21 (`vsftpd`).
- Custom external domains / DNS / ACME management.
- Billing / payment gateway integration.
- PHP 7.x.
