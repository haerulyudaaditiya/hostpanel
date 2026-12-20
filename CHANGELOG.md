# Changelog

All notable changes to HostPanel are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.1] - 2026-12-20

### Security
- **Vhost directory TOCTOU guard (`scripts/add-vhost.sh`):** Locked `$site_dir` to `root:root 0700` with ACLs cleared before checking, creating, or applying `chmod`/`setfacl` on `$doc_root`, eliminating the user symlink swap window when recreating deleted subdomains.
- **Admin IP redaction in client activity (`GET /api/panel/activity`):** Cleared `ip_address` on admin-initiated activity items (`by_admin: true`) while preserving client and failed-login IPs.
- **Per-user rate limits on panel log & activity endpoints:** Added `UserMiddleware` keyed by authenticated user ID (with IP fallback) on `/api/panel/logs`, `/api/panel/logs/error` (45 req/min), and `/api/panel/activity` (60 req/min).
- **Client log regex ReDoS fix (`PanelLogsPage.tsx`):** Excluded `[` from the negated character class and bounded tag length (`{1,64}`) in `APACHE_ERROR_LEVEL_RE` to eliminate quadratic backtracking on malformed log lines.
- **Strict JSON body decoding in service control:** Replaced `c.Bind` with `decodeJSON` in `AdminHandler.ControlService` and fixed `decodeJSONWithLimit` to return a non-nil error after writing `400 VALIDATION_ERROR`, enforcing the 1 MiB limit, `DisallowUnknownFields`, and blocking query-param binding.

## [1.1.0] - 2026-12-20

### Added
- **Unified Audit Log & Admin Filters:** Added `target_user_id` and composite indexes to `audit_logs` via additive v3 migration, plus server-side `q` (escaped `LIKE`), `category`, and `range` filters on `GET /api/admin/audit-logs` and `/admin/audit-logs`.
- **Client Account Activity (`GET /api/panel/activity`):** Added scoped account activity history inside `/panel/settings` with strict session-only IDOR isolation, `"Admin HostPanel"` privacy redaction, Indonesian descriptions, category filter, and pagination.
- **Auth & Security Event Coverage + Retention:** Recorded `auth.login`, `auth.login_failed` (without storing secrets), and `auth.password_change`; removed noisy `file.edit` audit logs; added background `AUDIT_RETENTION_DAYS` (default `90`, min `7`) retention cleanup.
- **Live Error & Access Logs Viewer (`GET /api/panel/logs`, `/panel/logs`):** Extended client logs with `type=error|access`, anti-IDOR per-subdomain ownership verification, 512 KiB memory-safe tail reading, server-side `q`/`level`/`status` filtering, ANSI/control-character sanitization, graceful `200 OK` `{available: false}` for legacy subdomains without access logs, smart visibility-aware Live polling with `429`/`401` auto-pause, `.log` snapshot download, and per-subdomain `CustomLog` + daily `logrotate` rules in `scripts/`.
- **Admin System Health & Resource Monitor (`GET /api/admin/system/health`, `POST /api/admin/system/services/control`, `/admin/system`):** Added pure-Go host telemetry (`/proc/stat` CPU delta, `/proc/loadavg`, `/proc/meminfo`, `/proc/uptime`, `syscall.Statfs` disks), HostPanel runtime metrics (process uptime, SQLite ping/size), 5-second cached single-call LXD container health (`scripts/system-health.sh`), safe `apache2`/`php*-fpm` reload/restart (`scripts/service-control.sh`) with `apache2ctl configtest`, 10-second per-service cooldown, audit logging, and conditional threshold/degraded alert banner on `/admin`.

### Changed
- **Design System Unification & Zero-Badge Policy:** Added semantic CSS tokens (`--status-info`, `--primary-hover`, `--surface-unread`), unified border-radius scale and Light/Dark surfaces, introduced reusable `<Select>` and `<StatusIndicator>` primitives, removed `components/ui/badge.tsx` and unused UI primitives (`card.tsx`, `separator.tsx`, `tabs.tsx`, `empty-state.tsx`), and enforced typography-first dot indicators across Admin, Client, and Docs pages.
- **Panel-Wide UI & Copy Consistency:** Aligned Live polling controls across `/admin/system` and `/panel/logs`, removed decorative card header icons and repeated per-row button icons, standardized Indonesian File Manager labels, updated `/panel/support` FAQ and admin contact display, and documented 7 permanent `Frontend UI Guardrails` in `AGENTS.md`.

### Fixed
- **Admin Audit Log Category Filter & Detail Preview:** Included `service.%` in `categorySQLClause("admin")` so `service.reload` and `service.restart` entries appear under the Admin filter, completed Indonesian `AUDIT_ACTION_META` labels, and added a detail preview modal for truncated rows.
- **Modal Safety & Accessibility:** Migrated the `/admin/system` Restart confirmation dialog to `<Modal>`, added a confirmation modal before `Reset Password Panel` in `/admin/users`, fixed loading-state `0` flashes across summary strips, fixed duplicate `tabIndex` wrappers, and resolved WCAG focus/touch-target gaps.
- **LXD Production Script Reliability:** Hardened `scripts/system-health.sh` and `scripts/service-control.sh` with explicit `PATH` (including `/snap/bin`), exact `^container$` matching, and `ActiveEnterTimestamp` uptime calculation inside LXD containers.

## [1.0.0] - 2026-12-19

### Added
- **Public & Documentation Portal:** 6-section Landing Page (`/`), live system announcement banner, `/docs` and `/docs/:slug` documentation portal (including terms and privacy), and 404 handling.
- **Authentication & Onboarding (Auth v2):** Email/password registration and Google OAuth 2.0 flow with `onboarding` completion (`POST /api/auth/onboarding`), optional Cloudflare Turnstile bot protection, Resend transactional email templates (`html/template` + plain-text fallback) with `slog` dev fallback, email verification/resend, forgot/reset password, and `POST /api/auth/logout-all`.
- **Admin Dashboard (`/admin/*`):** Host CPU/RAM/Disk telemetry via `gopsutil`, 6-target `ServiceStatus` monitoring (`container`, `apache`, `mariadb`, `ssh`, `web_terminal`, `cloudflared`), user lifecycle management (approve, suspend, unsuspend, plan change, password reset, delete), audited Admin Impersonation (`Mode Bantuan Admin`), Plans CRUD (`max_upload_mb <= 95`), global Domains/Databases view, system announcement editor, and paginated Audit Logs.
- **Client Panel (`/panel/*`):** Overview with disk/domain/database quota bars, Domains & Multi-PHP (`8.2`/`8.3`/`8.4`) management with starter `index.html`, MariaDB `<username>_<suffix>` database provisioning and phpMyAdmin integration, Web File Manager (multi-file upload, ZIP extraction, bulk move/delete, download, CodeMirror 6 editor), optional SFTP info card (`SFTP_ENABLED`), combined Apache + PHP-FPM Error Logs viewer, and Web Terminal integration.
- **Host & LXD Provisioning:** 6 static Bash scripts in `scripts/` (`provision-user.sh`, `suspend-user.sh`, `delete-user.sh`, `add-vhost.sh`, `delete-vhost.sh`, `reset-sftp-pass.sh`) managing LXD container `hosting-server` with `shift=true`, shared `hostpanel` group, POSIX ACLs, `logrotate` (`5M`), and PHP-FPM `ondemand` pools.
- **Single-Binary Build & CI/CD:** Embedded React/Vite frontend via `go:embed` (`CGO_ENABLED=0`), pure-Go SQLite (`modernc.org/sqlite`), and automated GitHub Actions build/test/deploy workflow over ephemeral Tailscale OAuth.

### Security
- **Symlink privilege escalation guard (`add-vhost.sh`):** Added `--php-only` mode for PHP version switches without touching user-owned paths; rejected symlinks (`-L`) on home, site, document root, and default index paths; used `chown -h`; and created starter `index.html` as the unprivileged tenant user via `runuser`.
- **MariaDB wildcard grant escaping:** Escaped `_` as `\_` in `GRANT ALL PRIVILEGES` queries (`backend/internal/executor/linux.go`) while keeping raw identifiers for `CREATE DATABASE` and `DROP DATABASE`.
- **Google OAuth pre-account takeover guard:** Blocked auto-linking to unverified local email accounts past `onboarding`, and cleared `password_hash` plus incremented `token_version` when linking during `onboarding`.
- **Multipart upload quota bypass fix:** Rejected duplicate target file paths within a single multipart upload batch in `UploadFiles` to prevent double-counting reclaimed bytes.
- **Instant suspend revocation & process termination:** Incremented `token_version` on `AdminService.SuspendUser` and terminated lingering user processes (`pkill -u`) in `scripts/suspend-user.sh`.
- **Subdomain reservation:** Added `terminal` to reserved subdomains and dynamically blocked subdomains matching configured `WEB_TERMINAL_URL` or `PMA_URL` hostnames.
- **Authenticated `/terminal/` reverse proxy:** Replaced public external `ttyd` exposure with `WEB_TERMINAL_UPSTREAM` proxied behind `RequireAuth` + `RequireActiveUser`, strict `Origin == APP_ORIGIN` anti-CSWSH checks, upstream `Cookie` header stripping, `Cache-Control: no-store`, `frame-ancestors 'self'`, generic `502` error responses, and per-connection deadline clearing via `http.NewResponseController`.
- **Tenant config isolation:** Tightened Apache vhost (`/etc/apache2/sites-available/hp-*.conf`) and PHP-FPM pool (`/etc/php/*/fpm/pool.d/hp-*.conf`) permissions to `0640` (`root:root`) to prevent cross-tenant enumeration.
- **PAM login hardening for `ttyd`:** Documented and enforced `pam_succeed_if.so uid >= 1001` (blocking `root`, `ubuntu`, and system accounts) and `pam_faillock.so` brute-force lockout in `/etc/pam.d/login` inside `hosting-server`.
- **HTTP headers, caching & dependencies:** Added strict CSP directives (`base-uri 'self'`, `object-src 'none'`, `form-action 'self'`, `Permissions-Policy`), split `Cache-Control` for hashed vs unhashed static assets, added Apache `X-Content-Type-Options: nosniff`, and upgraded `golang.org/x/net` to `v0.64.0` (`GO-2026-7051`).
