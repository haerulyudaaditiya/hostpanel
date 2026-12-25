# TASKS.md - Implementation Checklist

Work one phase/slice at a time. Run `make check` and `make test` before marking any task `DONE`.

## Phase 0: Repository & Toolchain Bootstrap
- [x] `DONE` Initialize `backend/go.mod` (`module hostpanel`) and install Go dependencies listed in `SPEC.md`.
- [x] `DONE` Implement `backend/internal/config` to load and validate `.env` settings (including `APP_ORIGIN` and `SFTP_ENABLED`).
- [x] `DONE` Initialize `frontend/` with Vite + React + TypeScript (`strict: true`) + Tailwind CSS + `shadcn/ui` + `lucide-react`.

## Phase 1: SQLite Store & Seed
- [x] `DONE` Implement SQLite connection (`PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;`) and auto-apply embedded `backend/db/schema.sql` (including `token_version` and `max_upload_mb <= 95`).
- [x] `DONE` Seed 2 default plans (`Starter Mahasiswa`, `Bisnis UMKM`, `max_upload_mb: 64`) if `plans` is empty, and create initial `admin` from `.env` if no admin exists (exempting seeder from public reserved-username check).
- [x] `DONE` Add unit tests for schema migration, seed idempotency, and DB constraints.

## Phase 2: Authentication & RBAC
- [x] `DONE` Implement `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, and `POST /api/auth/change-password` (incrementing `token_version`).
- [x] `DONE` Implement `__Host-hp_session` JWT `HttpOnly` cookie middleware (`RequireAuth` validating `role`, `status`, and `token_version` against SQLite on every request; `RequireAdmin`, `RequireActiveUser`), strict CSRF middleware (`Origin == APP_ORIGIN`, custom header, reject form-encoding on JSON routes), and loopback-only `CF-Connecting-IP` rate limiter on login/register.
- [x] `DONE` Build frontend `/login`, `/register`, and `/panel/pending`.
- [x] `DONE` Add negative tests (reserved/invalid usernames, wrong password, `pending`/`suspended` blocked from `/api/panel/*`, active JWT revoked on suspend/`token_version` bump, CSRF/`Origin` mismatch, non-admin blocked from `/api/admin/*`).

## Phase 3: Executor Layer (`MockExecutor` & `LinuxExecutor`)
- [x] `DONE` Define `Executor` interface in `backend/internal/executor/executor.go` (user provisioning, suspend/unsuspend, delete, vhost add/delete, SFTP password reset, MariaDB DB/user CRUD, service health check).
- [x] `DONE` Implement `MockExecutor` (`APP_ENV=dev`) operating safely inside `DATA_DIR` (`./data/mock-hosting`).
- [x] `DONE` Implement `LinuxExecutor` (`APP_ENV=prod`) calling static Bash scripts in `SCRIPTS_DIR` (passing SFTP passwords via stdin only, never CLI args; idempotent `add-vhost.sh`; `SFTP_ENABLED` gating) and direct MariaDB DDL queries (granting for both `localhost` and `127.0.0.1`).
- [x] `DONE` Add unit tests verifying regex input rejection before any command execution.

## Phase 4: Admin Dashboard & Plans Management
- [x] `DONE` Implement `GET /api/admin/overview` (host CPU/RAM/Disk via `gopsutil` + service status via `Executor`).
- [x] `DONE` Implement `/api/admin/users` (list, approve, suspend, unsuspend, update plan, reset panel password bumping `token_version`, delete dropping MariaDB DBs/users before `delete-user.sh` and SQLite user delete).
- [x] `DONE` Implement `/api/admin/plans` (list, create, update enforcing `1 <= max_upload_mb <= 95`), `/api/admin/resources`, `/api/admin/announcement`, and `/api/admin/audit-logs`.
- [x] `DONE` Build `/admin/*` UI pages (Overview, Users, Plans, Resources, Audit Logs) including one-time password modal and typed destructive confirmation modal.

## Phase 5: Panel - Domains & Multi-PHP
- [x] `DONE` Implement `GET /api/panel/overview` and `/api/panel/domains` (list, create subdomain + starter `index.html`, switch PHP version `8.2`/`8.3`/`8.4` via idempotent `add-vhost.sh`, delete) enforcing `max_domains`.
- [x] `DONE` Build `/panel` overview and `/panel/domains` UI (with inline PHP-version segmented switcher and typed confirmation when `delete_files=true`).
- [x] `DONE` Add negative tests (dots in subdomain, reserved names, quota exceeded, cross-user IDOR).

## Phase 6: Panel - Databases
- [x] `DONE` Implement `/api/panel/databases` (list, create `<username>_<suffix>` DB + user returning one-time password, reset DB password, delete) enforcing `max_databases`.
- [x] `DONE` Build `/panel/databases` UI with one-time credential modal, typed drop confirmation, and phpMyAdmin link.
- [x] `DONE` Add negative tests (invalid DB suffix, quota exceeded, cross-user IDOR).

## Phase 7A: Panel - File Manager Core & Sandbox Security
- [x] `DONE` Implement `/api/panel/files` core endpoints (list, mkdir, multi-file upload, download, bulk delete) blocking `.logs`/`.tmp` and enforcing `disk_quota_mb` & `max_upload_mb <= 95`.
- [x] `DONE` Build `/panel/files` core UI (directory browser, drag-and-drop upload, mkdir, bulk delete, download).
- [x] `DONE` Add security tests for `../` traversal, symlink escape, `.logs`/`.tmp` access denial, and `disk_quota_mb`/`max_upload_mb` enforcement.

## Phase 7B: Panel - ZIP Extract, Text Editor, Bulk Move, Optional SFTP & Error Log
- [x] `DONE` Implement `/api/panel/files/extract` (anti-Zip Slip, no symlinks, quota-checked anti-Zip Bomb), `/api/panel/files/bulk-move` (blocking move-into-self), and `/api/panel/files/content` (UTF-8 text read/save max 1 MB).
- [x] `DONE` Implement `POST /api/panel/sftp/reset-password` (returning `403 FEATURE_DISABLED` when `SFTP_ENABLED=false`), `GET /api/panel/logs`, and `DELETE /api/panel/logs`.
- [x] `DONE` Build `/panel/files` extract/move/text-editor modals + conditional SFTP FileZilla info card (hidden when `sftp_enabled=false`) and `/panel/logs` UI.
- [x] `DONE` Add security tests for Zip Slip, Zip Bomb, move-into-self, and `SFTP_ENABLED=false` gating.

## Phase 7C: Auth v2, Impersonation, Web Terminal, Docs & Polish
- [x] `DONE` Implement Auth v2 (`backend/internal/oauth`, `turnstile`, `mailer` Resend + slog dev fallback, `onboarding` status with nullable `username`/`password_hash`, `auth_tokens`, email verification/resend, forgot/reset password, `POST /api/auth/logout-all`, admin status notification emails) and wire all frontend auth screens.
- [x] `DONE` Implement Admin Impersonation (`POST /api/admin/users/:id/impersonate`, `POST /api/auth/stop-impersonation`, `impersonated_by` in `/api/auth/me`, `BlockDuringImpersonation`, audit logs) and Client `Mode Bantuan Admin` banner.
- [x] `DONE` Implement optional Web Terminal (`/panel/terminal`, `WEB_TERMINAL_URL`, dynamic CSP `frame-src` middleware) and optional admin support contacts via `.env` (`SUPPORT_WHATSAPP_URL`, `SUPPORT_EMAIL` exposed in `GET /api/public/status` and rendered in Settings & Docs).
- [x] `DONE` Extend service health monitoring (`ServiceStatus`: `container`, `apache`, `mariadb`, `ssh`, `web_terminal`, `cloudflared`), add `/docs` & `/docs/:slug` portal (including Legal `terms`/`privacy`), `PublicShell`, `NotFoundPage`, and dynamic route `<title>`.

## Phase 8: Public Landing Page & Single Binary Build
- [x] `DONE` Implement `GET /api/public/plans` and `GET /api/public/status`.
- [x] `DONE` Build `/` Landing Page with live HTML UI preview frame in hero following `docs/DESIGN.md` and `design-taste-frontend`.
- [x] `DONE` Embed `frontend/dist` into Go via `go:embed` (`backend/internal/webui`) with SPA fallback routing in `server.go` and verify `make build-linux`.

## Phase 9: Bash Scripts & LXD Verification
- [x] `DONE` Implement the 6 Bash scripts in `scripts/` per `docs/INFRA.md` and `scripts/templates/` (shared group `hostpanel` + `2770` + `setfacl` (`o::---`) + `.logs` ACL + `logrotate` `5M`, idempotent `add-vhost.sh`, `pkill` before `userdel` in `delete-user.sh`), passing `shellcheck -S warning`.
- [x] `DONE` Verify end-to-end provisioning, `shift=true` + POSIX ACL behavior, and static IP / LXD `proxy` devices inside Ubuntu 24.04 LXD/Incus container (verified in production).

## v1.1 - Observability & Maintenance
- [x] `DONE` Phase 1.1 - Audit Log & Aktivitas Akun
- [x] `DONE` Phase 1.2 - Live Error & Access Logs Viewer
- [x] `DONE` Phase 1.3 - System Health & Resource Monitor

## v1.2 - Automated Onboarding & Lightweight Billing
- [x] `DONE` Phase 2.1 - Auto-Generated Username (`hp` + 5 digits) & Email-Only Login/Onboarding
- [x] `DONE` Phase 2.2 - Manual Billing (Bank Transfer/E-Wallet + WhatsApp Confirmation), Invoices, `suspend_reason` Billing-Only Access & Admin Payment Approval
- [x] `DONE` Phase 2.2b - QRIS Payment Support (EMVCo Dynamic Amount + Static Fallback)
- [x] `DONE` Phase 2.3 - Plan Upgrade (Full Cycle + Remaining Days Conversion), H-7 Reminder & Auto-Suspend Worker

## v1.3 - Productivity, Backups & Admin 2FA
- [x] `DONE` File Manager ZIP compress, streaming folder ZIP download, and bulk copy/duplicate (PR #47)
- [x] `DONE` Real-time MariaDB database size visibility via batched `information_schema.TABLES` query (PR #48)
- [x] `DONE` Safe PHP options, active extensions modal/endpoint, upload limit sync, Document Root subpath, and Maintenance Mode (PR #49)
- [x] `DONE` Self-service client Backup & Restore (3 slots) and daily `hostpanel.db` `VACUUM INTO` worker (PR #50)
- [x] `DONE` Admin 2FA TOTP (RFC 6238, AES-256-GCM, recovery codes) and strict CSP with external `/theme-init.js` (PR #51)

## v1.3.1 - Security Hardening
- [x] `DONE` Ephemeral least-privilege MariaDB restore, Apache `FollowSymLinks` fix, backup/restore quota enforcement, FIFO rejection, and per-account 2FA rate limiting (PR #53)

## v1.3.2 - Enterprise UI Polish & Landing Redesign
- [x] `DONE` Geist + Geist Mono typography, flat hairline cards, dotless `StatusIndicator`, and `Ekstensi PHP Aktif` modal (PR #54)
- [x] `DONE` Streamlined page headers, centralized Indonesian `formatApiError` mapper, and deterministic 2FA test clock (PR #55)
- [x] `DONE` Landing Page section hierarchy, interactive 4-tab `HeroPanelPreview`, dark Plans estimator, stepper, architecture pipeline, and tech stack explorer (PR #56, PR #57)

## v1.4 - GitHub SSO, Git Deploy, Composer, Domain .env & Hardening (Schema v11)
- [x] `DONE` Phase 4.1: GitHub SSO (`read:user user:email`, schema v8), Google Account Linking, and unified `Akun Terhubung` card in `/panel/settings` (PR #61, PR #62)
- [x] `DONE` Phase 4.2: Git Deploy from Panel (schema v9), auto-deploy webhook, Apache `/.git` + `/.env` 404 protection, and symlink-safety hardening (PR #63)
- [x] `DONE` Enterprise Domain Workspace (`/panel/domains/:id`), URL-synced tabs, deep links to File Manager/Logs, and `Salin Format .env` in DB password modal (PR #64)
- [x] `DONE` First-run `WelcomeLaunchpadModal` (`Panduan (X/4)` trigger), `OneTimePasswordModal` overflow fix, Maintenance & `>= 85%` quota banners, and pixel-dither HTTP 503 page (PR #65, PR #66)
- [x] `DONE` GitHub App granular repository deploy (schema v10, RS256 App JWT, global `/api/webhooks/github-app`), least-privilege GitHub OAuth, and Apache `Alias /.hostpanel-503.html` 503 page (PR #67)
- [x] `DONE` Full-codebase security & hardening sweep across scripts/templates, webhooks, GitHub App ownership, auth/impersonation, File Manager/Backups locks, Web Terminal limits, and frontend UI (PR #68)
- [x] `DONE` Phase 4.3: Composer support & safe `composer_install` post-deploy preset (`--no-scripts`, 512 MB, 180s, schema v11) for Laravel and CodeIgniter 4 (PR #69)
- [x] `DONE` Apache 2.4 `.htaccess` framework compatibility (`AllowOverride Limit Nonfatal=Override`) keeping `FollowSymLinks`, `ExecCGI`, `SetHandler`, and `php_value` blocked (PR #70, PR #71)
- [x] `DONE` Phase 4.4: Domain `.env` Editor tab (`/panel/domains/:id?tab=env`) with Form/Text modes, secret masking, starter template loader, CI4 dotted keys, impersonation block, and `0o660` ACL-safe atomic writes (PR #72, PR #73)

## v1.5 - Client 2FA, Cron Jobs, Framework Actions, Stack Detection & Proactive Emails (Schema v13)
- [x] `DONE` Optional Client 2FA TOTP in `/panel/settings`, `HttpOnly` OAuth 2FA challenge cookie, passwordless OAuth-only support, and admin emergency `Reset 2FA` endpoint (PR #75)
- [x] `DONE` In-app SMTP email setup guide (`/docs/email-dan-smtp`) and troubleshooting cross-reference (PR #76)
- [x] `DONE` Per-client Cron Jobs scheduler (`/panel/cron`, schema v12) with pure-Go WIB (`Asia/Jakarta`) 5-field expression parser, 5-job quota, manual run, and output modal (PR #77)
- [x] `DONE` Quick Framework Actions (`artisan storage:link`, `optimize:clear`, `migrate --force`; `spark cache:clear`, `migrate`) with per-domain lock, migration modal, and PHP CLI `-f "$resolved" --` fix (PR #78)
- [x] `DONE` Automatic Framework Stack Detection (`laravel`, `ci4`, `php`), safe GitHub App `return_to` redirect validation, and Domain Detail / Cron Jobs UI polish (PR #79)
- [x] `DONE` Proactive client email notifications (schema v13): hourly disk quota warnings (`>= 85%`, 7-day cooldown, `< 80%` hysteresis reset) and webhook-only Git auto-deploy failure alerts (30-min cooldown, secret-redacted excerpts) (PR #80)
- [x] `DONE` Release `v1.5.0` documentation sync (`docs-content.ts`, `CHANGELOG.md`, `README.md`, `TASKS.md`, `docs/DESIGN.md`, `docs/DESIGN-SPEC.md`)
