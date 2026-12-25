# HostPanel

HostPanel is a self-hosted shared hosting control panel for PHP projects: one Go binary (`CGO_ENABLED=0`) with an embedded React UI (`go:embed`) and pure-Go SQLite (`modernc.org/sqlite`, schema `v13`), managing one isolated Ubuntu 24.04 LXD container (`hosting-server`) through a strict allowlist of 8 host scripts.

**Status:** `v1.5.0` (SemVer), running in production at `https://hostp.my.id`, hardened through internal security audits (no independent third-party audit yet). See [SECURITY.md](SECURITY.md) and [CHANGELOG.md](CHANGELOG.md).

| | |
| :---: | :---: |
| ![Landing page](docs/screenshots/landing.png) | ![Client dashboard](docs/screenshots/panel-overview.png) |
| *Public landing page with live plans and status* | *Client overview: disk, domain, and database quotas* |
| ![File manager](docs/screenshots/panel-files.png) | ![Web terminal](docs/screenshots/panel-terminal.png) |
| *Web File Manager with upload, ZIP extract, and code editor* | *Authenticated Web Terminal behind `/terminal/` proxy* |

![Admin dashboard](docs/screenshots/admin-dashboard.png)
*Admin dashboard: host telemetry and 6-service health monitoring*

## Who it is for

HostPanel is built for campus labs, academic shared hosting, and small teams migrating native PHP projects (for example, from XAMPP) onto an Ubuntu Server + LXD host behind Cloudflare Tunnel.

What it is **not**: HostPanel has no automated third-party payment gateway (lightweight manual billing with bank transfer/e-wallet and QRIS is built in), no built-in mail server, no custom external domain DNS/ACME management, and no PHP 7.x support.

## Principles

| Principle | Implementation |
| :--- | :--- |
| Host / container separation | The Go panel runs on the host (`127.0.0.1:<APP_PORT>`); Apache2, PHP-FPM (`8.2`/`8.3`/`8.4`), MariaDB, OpenSSH SFTP, and `ttyd` stay isolated inside LXD container `hosting-server`. |
| Fixed script allowlist | The non-root `hostpanel` service invokes only 8 static Bash scripts in `/usr/local/sbin/panel-scripts/` via restricted `sudoers`, with explicit `PATH`, regex input validation, and passwords piped strictly over stdin. |
| Single binary | One statically compiled Go binary embeds the React/TypeScript frontend via `go:embed` and stores panel metadata in SQLite (`modernc.org/sqlite`, no CGO). |
| Multi-tenant defense in depth | Per-client Linux users, `2770` + POSIX ACL (`o::---`), `0640` Apache vhost and PHP-FPM pool configs, authenticated `/terminal/` reverse proxy with anti-CSWSH, PAM `faillock` + UID `>= 1001` restriction, `@sftponly` resource limits (`nproc 128/160`, `nofile 512/1024`, `as 524288/786432`), and escaped MariaDB wildcard grants. |
| All Rights Reserved | Published for documentation, academic evaluation, and portfolio review without an open-source license grant. |

## What you can do with it

Status markers: `real` = verified on the live production server; `unit` = verified via unit tests and `MockExecutor` only.

| Area | Capabilities | Status |
| :--- | :--- | :--- |
| Domains & Multi-PHP | Dedicated `/panel/domains/:id` workspace (`Pengaturan`, `Git Deploy`, `Environment (.env)`), automatic stack detection (`laravel`, `ci4`, `php`) with stack-aware Quick Framework Actions (`artisan` / `spark`), per-subdomain PHP `8.2`/`8.3`/`8.4` switching (`--php-only`), Document Root subfolder (`public_html/<subpath>`), Apache `.htaccess` framework compatibility (`AllowOverride Limit Nonfatal=Override`), pixel-dither HTTP 503 Maintenance Mode (`Alias /.hostpanel-503.html`), safe PHP options, upload limit sync, active PHP extensions modal, and deep links to File Manager, Logs, and Cron Jobs. | `real` |
| Cron Jobs & Notifications | Per-client WIB (`Asia/Jakarta`) 5-field Cron Jobs scheduler (`/panel/cron`, up to 5 jobs per account, `QuotaMeter`, manual run, output modal with copy), hourly disk quota warning emails (`>= 85%`, 7-day cooldown, `< 80%` hysteresis reset), and webhook-only Git auto-deploy failure emails (30-minute per-domain cooldown, redacted excerpts). | `real` |
| Git Deploy & `.env` Editor | GitHub App granular repo deploy (RS256 JWT, short-lived installation tokens, global `/api/webhooks/github-app` auto-deploy), safe `composer_install` post-deploy preset (`--no-scripts`, 512 MB, 180s) for Laravel and CodeIgniter 4, and Domain `.env` Editor (Form/Text modes, secret masking, `.env.example`/CI4 `env` starter loader, `0o660` ACL-safe atomic writes). | `real` |
| Databases | MariaDB `<username>_<suffix>` database + user provisioning, real-time database size visibility, per-user anti-abuse resource limits, one-time password generation/reset with `Salin Format .env` snippet, phpMyAdmin integration. | `real` |
| File Manager & SFTP | Web File Manager with multi-file upload (`<= 95` MB), atomic `os.Root` overwrites for SFTP-uploaded files, `.zip` compression, streaming folder `.zip` downloads, safe ZIP extraction, copy/duplicate (`bulk-copy`), CodeMirror 6 editor, and disk quota enforcement (`real`); optional OpenSSH SFTP chroot on port `2222` with client self-service password reset (`unit`). | `real` / `unit` |
| Backups & Recovery | Self-service client backup and two-pass validated restore (`/panel/backups`, up to 3 slots, files + MariaDB dumps) and automated daily `hostpanel.db` snapshots (`VACUUM INTO`, 7-snapshot retention). | `real` |
| Web Terminal | Authenticated `/terminal/` reverse proxy to internal `ttyd`, strict `Origin == APP_ORIGIN` anti-CSWSH check, PAM `faillock` + UID `>= 1001` enforcement. | `real` |
| Logs & Monitoring | Live Apache + PHP-FPM error log and per-subdomain access log viewer with 5 MB `logrotate`, host CPU/RAM/Disk telemetry, `/admin/system` container health monitor with safe `apache2`/`php*-fpm` control, and 6-target service health checks. | `real` |
| Auth & Admin Operations | Email-only login, Google OAuth 2.0, least-privilege GitHub SSO (`read:user user:email`), unified `Akun Terhubung` linking/disconnecting in `/panel/settings`, first-run `WelcomeLaunchpadModal`, optional Client & Admin 2FA TOTP (`/panel/settings`, `/admin/security`) with recovery codes and admin emergency `Reset 2FA`, Cloudflare Turnstile, Resend transactional email, Admin Impersonation, Plans CRUD, filtered Audit Logs, Account Activity, and system announcement banner. | `real` |
| Billing & Subscriptions | Manual bank transfer/e-wallet and EMVCo dynamic/static QRIS invoices, WhatsApp confirmation flow, plan upgrades with remaining-days bonus conversion, H-7 expiry reminders, billing-only auto-suspend worker, and admin payment approval. | `real` |
| CI/CD Deployment | Single-binary Linux build (`make build-linux`), ephemeral Tailscale OAuth upload, and staged production deploy via GitHub Actions. | `real` |

**Not built (Out of scope):** Classic FTP port 21 (`vsftpd`), custom external domain DNS/ACME automation, automated third-party payment gateways, built-in mail server, and PHP 7.x.

## Requirements & Quick Start

### Local development (`MockExecutor`, no LXD or MariaDB required)

Requirements: Go `1.27+` (see [backend/go.mod](backend/go.mod)), Node.js, and `pnpm`.

1. Copy the environment template and adjust values if needed (`APP_ENV=dev` uses `MockExecutor` and stores mock client directories under `./data/mock-hosting`). Optional integrations (`GOOGLE_*`, `GITHUB_*`, `GITHUB_APP_*`, `TURNSTILE_*`, `RESEND_*`, `WEB_TERMINAL_URL`) degrade gracefully when omitted:

   ```bash
   cp .env.example .env
   ```

2. Start the Go backend (listens on `127.0.0.1:8080` by default via `APP_PORT`):

   ```bash
   make dev-backend
   ```

3. In a second terminal, install frontend dependencies and start the Vite dev server (listens on `http://localhost:5173` and proxies `/api` to `http://localhost:8080`):

   ```bash
   cd frontend && pnpm install
   make dev-frontend
   ```

4. To build the production single binary with the React UI embedded via `go:embed`:

   ```bash
   make build-linux
   ```

### Production topology

Production runs on Ubuntu 24.04 LTS with LXD (`hosting-server`), Cloudflare Tunnel (`cloudflared`), Apache2 (`mpm_event`), PHP-FPM (`8.2`/`8.3`/`8.4`), MariaDB, and internal `ttyd` proxied behind `/terminal/`. Follow [docs/INFRA.md](docs/INFRA.md) for container setup, shared group/ACL configuration, sudoers rules, PAM hardening, and GitHub Actions deployment.

## Security in short

- **Session, 2FA, CSP & CSRF:** `__Host-hp_session` `HttpOnly` `SameSite=Lax` cookie (`COOKIE_SECURE=true`), per-request SQLite validation of `role`, `status`, and `token_version`, optional Client & Admin 2FA TOTP (AES-256-GCM encrypted secrets, atomic anti-replay, 8 single-use recovery codes, `HttpOnly` `hostpanel_2fa_challenge` cookie on OAuth sign-ins), strict `/panel/` `return_to` redirect validation on GitHub App install (`__Host-hp_oauth_return`), secret-redacted deploy error excerpts, strict CSP (`script-src 'self' https://challenges.cloudflare.com`, external `/theme-init.js`), plus strict `Origin == APP_ORIGIN` and custom header (`X-CSRF-Token` or `X-Requested-With`) CSRF enforcement on mutating `/api/*` endpoints.
- **File & archive sandboxing:** Null-byte rejection, `filepath.EvalSymlinks` boundary checks, atomic `os.Root` file overwrites (`0o660`, no symlink follow), `.logs`/`.tmp` blocking, anti-Zip Slip and anti-Zip Bomb quota checks, duplicate multipart target rejection, and 5-minute transfer deadlines.
- **Tenant, Apache & PHP-FPM isolation:** Non-root `hostpanel` service user, 8-script `sudoers` allowlist with explicit `PATH` and stdin password passing (including `--git-deploy` and `--restore-db`), Apache `ProxyRequests Off`, `<Proxy "*"> Require all denied`, `RedirectMatch 404` blocking `/.git` and `/.env*`, `AllowOverride Limit Nonfatal=Override`, PHP-FPM `sendmail_path=""` with dangerous functions disabled (`mail`, `pcntl_fork`, `posix_kill`), `0640` (`root:root`) vhost/pool configs, `2770` + POSIX ACL (`o::---`) web roots, and `.env` blocked during admin impersonation.
- **Web Terminal & DB hardening:** Internal `ttyd` exposed only through authenticated `/terminal/` reverse proxy (anti-CSWSH `Origin` check, `Cookie` stripped upstream, `Cache-Control: no-store`, `frame-ancestors 'self'`, iframe `sandbox`, 4/user & 32 global WS caps, 4h max duration, 60s session revalidation), PAM `faillock` + UID `>= 1001` login restriction, `/etc/security/limits.d/99-hostpanel-users.conf` (`@sftponly`: `nproc 128/160`, `nofile 512/1024`, `as 524288/786432`, `priority 10`), and escaped `\_` wildcard grants in MariaDB.

### Honest limits

Compromising `root` on the host or the `hostpanel` service account compromises the managed LXD container. LXD containers share the host Linux kernel and do not provide a hardware-virtualized hypervisor boundary. HostPanel has been hardened through an internal security audit, and has not yet been reviewed by an independent external auditor.

## Documentation

- [SPEC.md](SPEC.md): System architecture, tech stack, and v1.3 scope.
- [docs/API.md](docs/API.md): REST API endpoints, security contracts, and `/terminal/` proxy behavior.
- [docs/INFRA.md](docs/INFRA.md): Host, LXD, PAM, MariaDB, Bash script contracts, backup retention, and CI/CD deployment.
- [docs/DESIGN.md](docs/DESIGN.md): Active UI design system and typography/token rules.
- [CHANGELOG.md](CHANGELOG.md): Release history (`v1.0.0` through `v1.5.0`).
- [SECURITY.md](SECURITY.md): Private vulnerability reporting and security boundaries.

## Project

- **Vulnerability reporting:** Report security issues privately via the GitHub Security tab. See [SECURITY.md](SECURITY.md).
- **Versioning:** Semantic Versioning (`v1.5.0`).
- **Verification:** Run `make check` (`go vet`, `golangci-lint`, `gosec`, `shellcheck`, `tsc --noEmit`) and `make test` (`go test -race ./...`).

## Copyright

Copyright (c) 2026 Haerul Yuda Aditiya. All rights reserved.

This source code is published for documentation, academic evaluation, and portfolio review. No open-source license is granted, and redistribution or commercial use without explicit permission is not permitted.
