# Changelog

All notable changes to HostPanel are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.5.0] - 2026-12-26

### Added
- **Optional Client 2FA (TOTP) (PR #75):** Enabled optional RFC 6238 TOTP two-factor authentication for client accounts in `/panel/settings` via shared `TwoFactorSection`, with passwordless OAuth-only account support and admin emergency reset endpoint (`POST /api/admin/users/:id/reset-2fa`).
- **In-App Documentation Guides (PR #76, #81):** Added Indonesian guides for SMTP Email Setup (`/docs/email-dan-smtp`), Cron Jobs & Quick Framework Actions (`/docs/cron-dan-aksi-framework`), and Client 2FA (TOTP) inside `/docs/akun-dan-paket` with troubleshooting cross-references.
- **Per-Client Cron Jobs Scheduler (PR #77, #79):** Added `/panel/cron` (SQLite schema `v12`) with a pure-Go WIB (`Asia/Jakarta`) 5-field expression parser, 5-job per-account quota, `QuotaMeter`, manual execution trigger, and output log viewer with `CopyButton`.
- **Quick Framework Actions (PR #78):** Added allowlisted one-click maintenance actions on domain settings (`artisan storage:link`, `optimize:clear`, `migrate --force`; `spark cache:clear`, `migrate`) with per-domain concurrency lock and migration confirmation modal.
- **Automatic Framework Stack Detection (PR #79):** Added host-side `os.Root` + `Lstat` stack detection (`laravel`, `ci4`, `php`) powering stack-aware Quick Framework Actions and Cron Job creation defaults.
- **Proactive Client Email Notifications (PR #80):** Added SQLite schema `v13` (`users.disk_warning_sent_at`, `domain_git_configs.last_fail_email_at`), hourly disk quota warning sweep at `>= 85%` usage (7-day cooldown, `< 80%` hysteresis reset), and webhook-only Git auto-deploy failure alerts (30-minute per-domain cooldown).

### Security
- **OAuth 2FA Challenge Cookie (PR #75):** Enforced 2FA verification on Google and GitHub OAuth sign-ins via a short-lived `HttpOnly` `hostpanel_2fa_challenge` cookie (never exposing challenge tokens in URLs).
- **Safe GitHub App `return_to` Redirect Validation (PR #79):** Validated `return_to` during GitHub App install/manage-repository flow (`__Host-hp_oauth_return`, strict `/panel/` prefix allowlist blocking Open Redirect and CRLF injection).
- **Secret-Redacted Deploy Failure Excerpts (PR #80):** Redacted URL credentials, GitHub tokens (`gh*`, `github_pat_*`), `x-access-token`, and `Bearer`/`Basic` auth headers before including error excerpts in Git auto-deploy failure emails.

### Fixed
- **PHP CLI Argument Order (PR #78):** Fixed PHP CLI `-f "$resolved" --` argument order across all `--run-cron` and `--framework-action` invocations so Artisan and Spark output is captured reliably.
- **Domain Detail & Cron Jobs UI Polish (PR #79):** Removed duplicate `<h1>` on `/panel/cron`, added `CopyButton` for command and cron outputs, preserved unsaved domain settings drafts on save error, highlighted active Document Root presets, and added direct `Cron Jobs` shortcut from the domain workspace.

## [1.4.0] - 2026-12-25

### Added
- **GitHub SSO & Google Account Linking (PR #61, #62):** Added least-privilege GitHub OAuth (`read:user user:email`, SQLite schema `v8`), Google account linking/disconnecting with lockout guards (`LAST_AUTH_METHOD`) and admin SSO blocking (`admin_sso_blocked`), and a unified `Akun Terhubung` card in `/panel/settings`.
- **Git Deploy & GitHub App Granular Repository Access (PR #63, #67):** Added Git Deploy from Panel (SQLite schema `v9` -> `v10`) with GitHub App granular repo selection, RS256 App JWT authentication, short-lived installation tokens (never persisted in SQLite), global `POST /api/webhooks/github-app` auto-deploy webhook, and per-domain deploy logs (retaining latest 10 runs).
- **Composer Support & Safe Post-Deploy Preset (PR #69):** Added SQLite schema `v11` (`domain_git_configs.post_deploy_preset`: `none` | `composer_install`) running `composer install --no-dev --prefer-dist --optimize-autoloader --no-interaction --no-progress --no-scripts` strictly as the tenant user (`COMPOSER_ALLOW_SUPERUSER=0`, 512 MB limit, 180s timeout, domain PHP version) for Laravel and CodeIgniter 4.
- **Domain `.env` Editor Tab (PR #72, #73):** Added `/panel/domains/:id?tab=env` with `GET`/`PUT /api/panel/domains/:id/env`, synced Form (key-value with secret masking and show/hide toggle) and Text modes, `.env.example` (Laravel) and `env` (CodeIgniter 4) starter template loader, dotted CI4 key validation, CRLF-to-LF normalization, `os.Root` atomic writes (`0o660` preserving POSIX ACL mask for tenant writes), and secret-free `domain.env_updated` audit logging.
- **Enterprise Domain Workspace, Launchpad Modal & Pixel-Dither 503 Page (PR #64, #65, #66, #67):** Refactored domain management into `/panel/domains/:id` with URL-synced tabs (`Pengaturan`, `Git Deploy`, `Environment (.env)`), deep links to File Manager and Error Logs, `Salin Format .env` in the database password modal, first-run `WelcomeLaunchpadModal` with compact `Panduan (X/4)` header trigger, Maintenance and `>= 85%` quota banners with action links, and a pixel-identical HTTP 503 Maintenance page (`scripts/templates/maintenance-503.html.tmpl`) served via Apache `Alias /.hostpanel-503.html`.

### Security
- **Full-codebase security & hardening sweep (PR #68):** Isolated `--git-deploy` clone directory under `/tmp/hp-gitdeploy.XXXXXX` with `runuser` `.env` backup and `setfacl -R -P` as tenant user; piped MariaDB `--restore-db` credentials via stdin with `--local-infile=0`; added Apache `ProxyRequests Off`, `<Proxy "*"> Require all denied`, `<If "-f %{REQUEST_FILENAME}">`, and `RedirectMatch 404` blocking `/.git` and `/.env*`; cleared PHP-FPM `sendmail_path=""` and disabled `mail`, `mb_send_mail`, `imap_open`, `pcntl_fork`, `pcntl_rfork`, `pcntl_wait`, `pcntl_waitpid`, `pcntl_signal`, `pcntl_alarm`, `posix_kill`, `posix_setsid`, `posix_mkfifo`, and `proc_nice`; updated `suspend-user.sh` to disable Apache vhosts and PHP-FPM pools before `pkill`; enforced GitHub App `AccountID` ownership verification (`github_required`, `github_app_owner_mismatch`); ignored deleted-branch push webhooks and legacy webhooks when GitHub App mode is active; bounded upstream GitHub/Google/Turnstile JSON reads with `io.LimitReader`; added Web Terminal WS slot caps (4/user, 32 global), 4h duration limit, 60s session revalidation, and iframe `sandbox`; added per-user file-write and provisioning locks (`409 FILE_OP_IN_PROGRESS`); and enforced admin impersonation guards across sensitive routes including `.env` read/write and database password resets.

### Fixed
- **Apache 2.4 `.htaccess` framework compatibility (PR #70, #71):** Updated vhost template inside `<Directory .../public_html/{{DOCROOT_REL}}>` to `AllowOverride Limit Nonfatal=Override` so default CodeIgniter 4, Laravel, and WordPress `.htaccess` files (including `Options +FollowSymlinks`) work without HTTP 500 errors while keeping `FollowSymLinks`, `ExecCGI`, `SetHandler`, and `php_value` blocked.
- **OneTimePasswordModal mobile/narrow overflow (PR #65):** Fixed horizontal overflow caused by side-by-side footer buttons and long credential values inside `OneTimePasswordModal`.

## [1.3.2] - 2026-12-23

### Changed
- **Enterprise UI foundation & Geist typography (PR #54):** Replaced Plus Jakarta Sans and JetBrains Mono with self-hosted `Geist Variable` (`@fontsource-variable/geist`) and `Geist Mono Variable` (`@fontsource-variable/geist-mono`), standardized flat hairline `.surface-card` containers (`box-shadow: none` in light and dark modes, reserving `--shadow-raised` for overlays), updated `StatusIndicator` to dotless colored semantic text without pulsing animations, refined `DashboardShell` topbar/sidebar chrome, and moved active PHP extensions on `/panel/domains` (`PanelDomainsPage.tsx`) into the `Ekstensi PHP Aktif` modal.
- **Streamlined headers, Indonesian API error mapping & copy polish (PR #55):** Removed duplicate `<h2>` page titles and filler subtitles across `/panel/*` and `/admin/*` in favor of compact single-row action bars beneath the topbar `<h1>` (demoting `/panel` refresh to `ghost`/`sm`), added centralized Indonesian `formatApiError` mapping in `frontend/src/lib/error-messages.ts` across auth, panel, admin, and landing flows, and unified toast/empty-state microcopy.
- **Landing Page hierarchy & interactive demos (PR #56, PR #57):** Removed remaining manual status dots and step circles across landing components, reordered `/` and `PublicShell` scroll-spy to `Hero` -> `Paket` (`#paket`) -> `Cara Kerja` (`#cara-kerja`) -> `Arsitektur` (`#arsitektur`) -> `Teknologi` (`#stack`) -> `FAQ` (`#faq`) + CTA, expanded `HeroPanelPreview` to 4 interactive tabs (`Domain` PHP 8.2/8.3/8.4 + Maintenance toggle, `Database`, `File Manager`, `Cadangan`), added `1 / 3 / 6 / 12 Bulan` pricing estimator in `PlansSection`, interactive 3-step stepper in `GetStartedSection`, 4-stage pipeline in `ArchitectureDiagramSection`, categorized `<SegmentedControl>` explorer in `TechStackSection`, and updated 6-item `v1.3` FAQ + title-case footer columns.

### Fixed
- **Deterministic 2FA TOTP test clock (PR #55):** Added injectable `AuthDeps.Now` / `handler.WithAuthClock` and updated `TestAdmin2FALifecycleAndSecurity` and `TestAdmin2FAPerAccountRateLimitAcrossIPs` in `backend/internal/handler/auth_test.go` to use deterministic UTC clocks, preventing 30-second TOTP step-boundary flakiness.

## [1.3.1] - 2026-12-23

### Security
- **Ephemeral least-privilege MariaDB restore & dump comment hardening (`scripts/provision-user.sh`, `backend/internal/service/backups.go`):** Added `--skip-comments` to `mariadb-dump`/`mysqldump` in `--dump-db`, executed `--restore-db` via a temporary per-restore MariaDB account restricted strictly to `` `<escaped_db>`.* `` with `--defaults-extra-file` (`0600`), `--sandbox`, and `--one-database` (cleaned up by `trap EXIT`), rejected oversized `.sql` entries (`> 200 MB`) in Pass 1 of `RestoreBackup`, and replaced silent stream truncation with `cappedSQLReader` returning `413 BACKUP_TOO_LARGE`.
- **Apache `FollowSymLinks` inheritance fix (`scripts/templates/apache-vhost.conf.tmpl`):** Switched `<Directory>` options to non-relative `Options SymLinksIfOwnerMatch` and added a parent `<Directory /home/hosting/{{USERNAME}}>` block so tenant web roots and docroot subpaths cannot inherit `FollowSymLinks` from `<Directory />`.
- **Backup & restore disk quota enforcement (`backend/internal/service/backups.go`):** Accounted for existing disk usage minus overwritten regular files during `RestoreBackup` (Pass 1 and Pass 2) to block rename-and-restore quota bypasses, and capped total file bytes archived in `writeUserFilesToBackupZip` against `plan.disk_quota_mb`.
- **Non-regular file (FIFO) rejection (`backend/internal/service/files.go`):** Rejected non-regular files (`!info.Mode().IsRegular()`) with `400 VALIDATION_ERROR` before calling `root.Open` in `GetFileContent`, `ExtractArchive`, `OpenDownloadFile`, `writeRootZipEntries`, and `copyFileInRoot` to prevent indefinite blocking on named pipes.
- **Per-account Admin 2FA rate limiting (`backend/internal/service/auth.go`):** Added a `UserID`-scoped failure limiter (max 5 failed attempts per 5 minutes, cleared on success, returning `429 RATE_LIMITED`) in `VerifyLogin2FA` to prevent distributed brute-force attempts across IPs.

## [1.3.0] - 2026-12-23

### Added
- **File Manager ZIP compress, folder download & copy (PR #47):** Added `POST /api/panel/files/compress` (atomic `.zip` archive creation inside `os.Root` with symlink, entry-count, and quota checks plus a 5-minute write deadline), streaming folder `.zip` download on `GET /api/panel/files/download`, and `POST /api/panel/files/bulk-copy` for copying/duplicating files and directories.
- **Real-time MariaDB database size visibility (PR #48):** Added a batched `information_schema.TABLES` size query (`GetDatabaseSizes`) with graceful degradation (`null` on error) surfaced in `/panel/databases`, `/panel/overview`, and `/admin/resources`.
- **Safe PHP Options, active extensions, Document Root subfolder & Maintenance Mode (PR #49):** Added SQLite schema v5 (`domains.docroot_subpath`, `domains.maintenance_mode`, `users.php_display_errors`, `users.php_memory_limit_mb`, `users.php_max_execution_time`), `PATCH /api/panel/domains/:id/settings` (`public_html/<subpath>` Document Root and HTTP 503 Maintenance Mode with `Retry-After: 300`), `GET`/`PUT /api/panel/php/options` (`display_errors`, `memory_limit` `64`/`128`/`256`, `max_execution_time` `30`/`60`/`120`), and cached `GET /api/panel/php/extensions` via `system-health.sh --php-extensions`.
- **Self-service client Backup & Restore + automated daily `hostpanel.db` backup (PR #50):** Added SQLite schema v6 (`client_backups`), `/panel/backups` and `/api/panel/backups*` (up to 3 slots per user, `full`/`files`/`databases` scopes, streaming `mariadb-dump` via `provision-user.sh --dump-db`/`--restore-db`, two-pass restore validation inside `os.Root`), plus a background daily `hostpanel.db` snapshot worker using `VACUUM INTO` (`<sqlite_dir>/backups/system/`, retaining 7 snapshots).

### Changed
- **PHP-FPM upload limit synchronization (PR #49):** Synced per-user PHP-FPM `upload_max_filesize` (and `post_max_size = upload_max_mb + 2`) with `plan.max_upload_mb` via `provision-user.sh --update-php-config` on user approval, plan changes, billing upgrade approval, and PHP options updates.

### Security
- **Admin 2FA TOTP (PR #51):** Added pure-stdlib RFC 6238 TOTP (`backend/internal/totp`) with SQLite schema v7 (`totp_secret_enc`, `totp_enabled`, `totp_recovery_hashes`, `totp_last_step`), AES-256-GCM at-rest secret encryption, atomic `totp_last_step` anti-replay protection, 8 single-use SHA-256-hashed recovery codes, `POST /api/auth/login/2fa`, admin-only `POST /api/auth/2fa/{setup,enable,disable}`, and `/admin/security` management page.
- **Strict Content-Security-Policy & theme script extraction (PR #51):** Moved inline theme initialization from `frontend/index.html` to `/theme-init.js` and tightened `Content-Security-Policy` to `script-src 'self' https://challenges.cloudflare.com` (removing `'unsafe-inline'` and `'unsafe-eval'` from `script-src`) alongside explicit `default-src`, `style-src`, `img-src`, `font-src`, and `connect-src` directives.

## [1.2.1] - 2026-12-22

### Fixed
- **File transfer HTTP deadlines (`backend/internal/handler/files.go`):** Extended read and write deadlines to 5 minutes on `UploadFiles` and write deadline to 5 minutes on `DownloadFile` via `http.NewResponseController` (ignoring `http.ErrNotSupported`) so large transfers are not terminated by the global 30-second server timeout.
- **Resilient disk usage calculation (`backend/internal/service/panel.go`):** Updated `calculateUserDiskBytes` to skip individual entries returning `os.ErrPermission` or `os.ErrNotExist` (returning `filepath.SkipDir` for unreadable directories and `nil` for files/metadata errors) and log `slog.Warn` instead of aborting the entire walk.
- **Anchored container lookup (`backend/internal/executor/linux.go`):** Changed `lxc list` target argument in `CheckServices` to `^<container>$` so containers sharing a name prefix cannot produce false matches.
- **Frontend lazy-chunk & route error handling (PR #45):** Added `RouteErrorBoundary` on the root router and a `vite:preloadError` reload guard in `main.tsx` with a 15-second `sessionStorage` cooldown.

### Security
- **Explicit `PATH` in host scripts:** Added `export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"` to `provision-user.sh`, `add-vhost.sh`, `delete-user.sh`, `delete-vhost.sh`, `suspend-user.sh`, and `reset-sftp-pass.sh`.
- **Idempotent `@sftponly` PAM limits (`scripts/provision-user.sh`):** Ensured `/etc/security/limits.d/99-hostpanel-users.conf` (`0644 root:root`, `nproc 128/160`, `nofile 512/1024`, `as 524288/786432`, `priority 10`) is provisioned idempotently inside `hosting-server`.

### Changed
- **Documentation sync for v1.2:** Updated `README.md`, `SPEC.md`, `SECURITY.md`, and `docs/INFRA.md` to reflect 8 host scripts, manual billing + QRIS support, `1.2.x` security support, anchored `lxc list`, and `@sftponly` PAM limits.

## [1.2.0] - 2026-12-22

### Added
- **Auto-generated username & email-only login (Phase 2.1, PR #35):** Generated `hpXXXXX` usernames via `crypto/rand` during onboarding and switched login to email-only (`email` + password or Google OAuth).
- **Manual billing & invoices (Phase 2.2, PR #36):** Added schema v4 (`invoices`, `users.expires_at`, `expiry_reminded_at`, `suspend_reason`), bank transfer/e-wallet instructions with WhatsApp confirmation, billing-only access for `billing`-suspended accounts, and `/admin/billing` payment approval.
- **EMVCo QRIS payment support (Phase 2.2b, PR #37):** Added pure-Go EMVCo TLV parser, CRC-16/CCITT-FALSE validator, dynamic amount injection with static fallback, and client-side `<canvas>` QR rendering.
- **Plan upgrade & lifecycle worker (Phase 2.3, PR #38):** Added full-cycle higher-tier plan upgrades with remaining-days `bonus_days` conversion, H-7 expiry reminder emails, and automatic suspension of overdue accounts.
- **Client self-service SFTP password setup (PR #42):** Removed one-time initial SFTP password exposure from admin approval responses and enabled active clients to generate/reset their own SFTP password in `/panel/settings`.

### Changed
- **Indonesian copywriting unification & guardrails (PR #39, PR #40):** Standardized UI, docs, and email copy against the locked glossary in `AGENTS.md`, added diff guardrails, and pinned `gosec` to `v2.31.0` in CI with justified `#nosec` annotations for intentional `os.Root` group permissions.

### Fixed
- **Atomic File Manager overwrites for SFTP files (PR #44):** Implemented crypto-random temp-file replacement inside `os.Root` (`0o660`, rejecting symlinks) for editor saves, uploads, and ZIP extraction so files uploaded via SFTP (`0644` / `mask::r--`) can be overwritten cleanly.
- **Billing approval bypass guard (PR #41):** Blocked manual approval in `/admin/users` (`409 BILLING_APPROVAL_REQUIRED`) while a pending user has an unpaid registration invoice.

### Security
- **v1.2 pre-release audit hardening (PR #43):** Added shared `lifecycleMu` serialization across `BillingService` and `AdminService` with best-effort suspend rollback, atomic `WHERE status = 'pending'` activation, approval-time `bonus_days` recomputation, `100_000_000` IDR plan price cap, per-user rate limits on panel billing mutations, panic recovery in background workers, and strict `user.Role == UserRoleUser` enforcement in `RequireActiveUser`.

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

[Unreleased]: https://github.com/haerulyudaaditiya/hostpanel/compare/v1.5.0...HEAD
[1.5.0]: https://github.com/haerulyudaaditiya/hostpanel/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/haerulyudaaditiya/hostpanel/compare/v1.3.2...v1.4.0
[1.3.2]: https://github.com/haerulyudaaditiya/hostpanel/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/haerulyudaaditiya/hostpanel/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/haerulyudaaditiya/hostpanel/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/haerulyudaaditiya/hostpanel/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/haerulyudaaditiya/hostpanel/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/haerulyudaaditiya/hostpanel/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/haerulyudaaditiya/hostpanel/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/haerulyudaaditiya/hostpanel/releases/tag/v1.0.0
