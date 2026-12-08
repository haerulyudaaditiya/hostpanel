# TASKS.md — Implementation Checklist

Work one phase/slice at a time. Run `make check` and `make test` before marking any task `DONE`.

## Phase 0: Repository & Toolchain Bootstrap
- [ ] `TODO` Initialize `backend/go.mod` (`module hostpanel`) and install Go dependencies listed in `SPEC.md`.
- [ ] `TODO` Implement `backend/internal/config` to load and validate `.env` settings.
- [ ] `TODO` Initialize `frontend/` with Vite + React + TypeScript (`strict: true`) + Tailwind CSS + `shadcn/ui` + `lucide-react`.

## Phase 1: SQLite Store & Seed
- [ ] `TODO` Implement SQLite connection (`PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;`) and auto-apply embedded `backend/db/schema.sql`.
- [ ] `TODO` Seed 3 default plans (`Starter`, `Standard`, `Pro`) if `plans` is empty, and create initial `admin` from `.env` if no admin exists.
- [ ] `TODO` Add unit tests for schema migration, seed idempotency, and DB constraints.

## Phase 2: Authentication & RBAC
- [ ] `TODO` Implement `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, and `POST /api/auth/change-password`.
- [ ] `TODO` Implement JWT `HttpOnly` cookie middleware (`RequireAuth`, `RequireAdmin`, `RequireActiveUser`) and IP rate limiter on login/register.
- [ ] `TODO` Build frontend `/login`, `/register`, and `/panel/pending`.
- [ ] `TODO` Add negative tests (reserved/invalid usernames, wrong password, `pending`/`suspended` blocked from `/api/panel/*`, non-admin blocked from `/api/admin/*`).

## Phase 3: Executor Layer (`MockExecutor` & `LinuxExecutor`)
- [ ] `TODO` Define `Executor` interface in `backend/internal/executor/executor.go` (user provisioning, suspend/unsuspend, delete, vhost add/delete, SFTP password reset, MariaDB DB/user CRUD, service health check).
- [ ] `TODO` Implement `MockExecutor` (`APP_ENV=dev`) operating safely inside `DATA_DIR` (`./data/mock-hosting`).
- [ ] `TODO` Implement `LinuxExecutor` (`APP_ENV=prod`) calling static Bash scripts in `SCRIPTS_DIR` (passing SFTP passwords via stdin only, never CLI args) and direct MariaDB DDL queries.
- [ ] `TODO` Add unit tests verifying regex input rejection before any command execution.

## Phase 4: Admin Dashboard & Plans Management
- [ ] `TODO` Implement `GET /api/admin/overview` (host CPU/RAM/Disk via `gopsutil` + service status via `Executor`).
- [ ] `TODO` Implement `/api/admin/users` (list, approve, suspend, unsuspend, update plan, reset panel password, delete).
- [ ] `TODO` Implement `/api/admin/plans` (list, create, update), `/api/admin/resources`, `/api/admin/announcement`, and `/api/admin/audit-logs`.
- [ ] `TODO` Build `/admin/*` UI pages (Overview, Users, Plans, Resources, Audit Logs).

## Phase 5: Panel — Domains & Multi-PHP
- [ ] `TODO` Implement `GET /api/panel/overview` and `/api/panel/domains` (list, create subdomain + starter `index.html`, switch PHP version `8.2`/`8.3`/`8.4`, delete) enforcing `max_domains`.
- [ ] `TODO` Build `/panel` overview and `/panel/domains` UI.
- [ ] `TODO` Add negative tests (dots in subdomain, reserved names, quota exceeded, cross-user IDOR).

## Phase 6: Panel — Databases
- [ ] `TODO` Implement `/api/panel/databases` (list, create `<username>_<suffix>` DB + user returning one-time password, reset DB password, delete) enforcing `max_databases`.
- [ ] `TODO` Build `/panel/databases` UI with one-time credential modal and phpMyAdmin link.
- [ ] `TODO` Add negative tests (invalid DB suffix, quota exceeded, cross-user IDOR).

## Phase 7: Panel — File Manager, SFTP & Error Log
- [ ] `TODO` Implement `/api/panel/files` (list, mkdir, multi-file upload, ZIP extract, bulk delete, bulk move, download, read/save text) blocking `.logs`/`.tmp` and enforcing `disk_quota_mb` & `max_upload_mb`.
- [ ] `TODO` Implement `POST /api/panel/sftp/reset-password`, `GET /api/panel/logs`, and `DELETE /api/panel/logs`.
- [ ] `TODO` Build `/panel/files` (with SFTP FileZilla info card) and `/panel/logs` UI.
- [ ] `TODO` Add security tests for `../` traversal, symlink escape, `.logs`/`.tmp` access denial, and Zip Slip / Zip Bomb payloads.

## Phase 8: Public Landing Page & Single Binary Build
- [ ] `TODO` Implement `GET /api/public/plans` and `GET /api/public/status`.
- [ ] `TODO` Build `/` Landing Page following `docs/DESIGN.md` and `design-taste-frontend`.
- [ ] `TODO` Embed `frontend/dist` into Go via `go:embed` with SPA fallback routing and verify `make build-linux`.

## Phase 9: Bash Scripts & LXD Verification
- [ ] `TODO` Implement the 6 Bash scripts in `scripts/` per `docs/INFRA.md` and `scripts/templates/`, passing `shellcheck -S warning`.
- [ ] `TODO` Verify end-to-end provisioning inside Ubuntu 24.04 LXD/Incus container.
