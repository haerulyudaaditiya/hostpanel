# API.md — REST API Contract

All API routes are prefixed with `/api` and exchange `application/json` (except file upload/download).

## 1. Response Envelope

- **Success (`200` / `201`):**
  ```json
  { "data": { ... } }
  ```
- **Error (`400`, `401`, `403`, `404`, `409`, `413`, `422`, `429`, `500`):**
  ```json
  {
    "error": {
      "code": "VALIDATION_ERROR",
      "message": "Clear actionable error message"
    }
  }
  ```

### Security, Cookie & CSRF Contract
- **Session Cookie:** Named `__Host-hp_session` when `COOKIE_SECURE=true` (`HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain` attribute) to prevent subdomain cookie tossing from `*.BASE_DOMAIN`; named `hp_session` in local HTTP dev.
- **CSRF Protection:** Because `*.BASE_DOMAIN` is same-site with `BASE_DOMAIN`, all `POST`, `PUT`, `PATCH`, and `DELETE` requests to `/api/*` must pass:
  1. Exact `Origin` header match against `APP_ORIGIN`.
  2. Required custom header (`X-CSRF-Token` or `X-Requested-With`).
  3. Rejection of form-encoded bodies (`application/x-www-form-urlencoded`, `text/plain`) on JSON endpoints.
- **Rate Limiting:** All 9 auth endpoints (`POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/verify-email`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `GET /api/auth/google/start`, `GET /api/auth/google/callback`, `POST /api/auth/onboarding`, `POST /api/auth/verify-email/resend`) are rate-limited per client IP, trusting `CF-Connecting-IP` **only** when `RemoteAddr` is loopback (`127.0.0.1` / `::1`) and falling back to `RemoteAddr` otherwise.

---

## 2. Public Endpoints

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Health check (`{"data":{"status":"ok"}}`). |
| `GET` | `/api/public/plans` | Active plans (`is_active = 1`) for Landing Page and Register/Onboarding forms. |
| `GET` | `/api/public/status` | Returns `brand_name`, `base_domain`, `announcement`, `google_oauth_enabled`, `turnstile_site_key`, `support_whatsapp_url`, and `support_email`. |
| `POST` | `/api/auth/register` | Body: `{name, email, password, turnstile_token?}`. Creates user with `status = 'onboarding'` (nullable `username`/`plan_id`), sets `HttpOnly` session cookie immediately, and sends verification email. Rate-limited. |
| `POST` | `/api/auth/login` | Body: `{identifier, password, turnstile_token?}` (email or username). Sets `HttpOnly` cookie. Rate-limited. |
| `POST` | `/api/auth/verify-email` | Body: `{token}`. Marks `email_verified_at` for user. Rate-limited. |
| `POST` | `/api/auth/forgot-password` | Body: `{email, turnstile_token?}`. Sends reset token email if account has password. Rate-limited. |
| `POST` | `/api/auth/reset-password` | Body: `{token, new_password}`. Resets password and increments `token_version`. Rate-limited. |
| `GET` | `/api/auth/google/start` | Redirects to Google OAuth 2.0 consent screen with CSRF `state` cookie. Rate-limited. |
| `GET` | `/api/auth/google/callback` | Handles Google OAuth callback; creates `onboarding` user (if new), blocks auto-linking to unverified local accounts past `onboarding` (and clears `password_hash` + bumps `token_version` if linking during `onboarding`), and sets session cookie. Rate-limited. |

---

## 3. Authenticated Endpoints (`RequireAuth`)

`RequireAuth` validates `role`, `status`, and `token_version` against SQLite (`users`) on every request so suspended/deleted users and rotated passwords take effect immediately. During admin impersonation, both the target user and impersonating admin are validated against SQLite on every request.

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/auth/logout` | Clears session cookie. |
| `POST` | `/api/auth/logout-all` | Increments `token_version` and clears session cookie (`BlockDuringImpersonation`). |
| `POST` | `/api/auth/stop-impersonation` | Restores original admin session and logs `admin.impersonate_stop`. |
| `GET` | `/api/auth/me` | Returns `{user, impersonated_by}` (`username` nullable during `onboarding`, `has_password`, `google_linked`, `email_verified`, `email_verified_at`, `role`, `status`, `plan`). |
| `POST` | `/api/auth/change-password` | Body: `{current_password, new_password}`. Updates bcrypt hash, increments `token_version`, and re-issues current session cookie (`BlockDuringImpersonation`). |
| `POST` | `/api/auth/onboarding` | Body: `{username, plan_id}`. Completes `onboarding` -> `pending` for both email and Google OAuth signups. Rate-limited. |
| `POST` | `/api/auth/verify-email/resend` | Re-sends verification email for authenticated user. Rate-limited. |

---

## 4. Admin Endpoints (`RequireAuth` + `RequireAdmin`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/admin/overview` | Host CPU %, RAM bytes, Disk bytes, 6-field `ServiceStatus` (`container`, `apache`, `mariadb`, `ssh`, `web_terminal`, `cloudflared`), counts. |
| `GET` | `/api/admin/users` | List users with plan details (`?status=onboarding\|pending\|active\|suspended`). |
| `POST` | `/api/admin/users/:id/approve` | Provisions OS user + SFTP chroot, sets `status = 'active'`, sends best-effort email, returns one-time initial SFTP password. |
| `POST` | `/api/admin/users/:id/suspend` | Locks SFTP + terminates active user processes (`pkill -u`), disables vhosts, bumps `token_version` for instant session revocation, sets `status = 'suspended'`, and sends best-effort email. |
| `POST` | `/api/admin/users/:id/unsuspend` | Unlocks SFTP + re-enables vhosts, sets `status = 'active'`, sends best-effort email. |
| `PATCH` | `/api/admin/users/:id/plan` | Body: `{plan_id}`. Updates user's assigned plan. |
| `POST` | `/api/admin/users/:id/reset-password` | Generates temporary panel login password (returned once) and increments `token_version` to revoke old sessions. |
| `POST` | `/api/admin/users/:id/impersonate` | Issues short-lived 60m impersonation JWT for target `active` `user` and records `admin.impersonate_start`. |
| `DELETE` | `/api/admin/users/:id` | Drops MariaDB DBs/users first (while `client_databases` rows exist), calls `delete-user.sh`, then deletes SQLite user record. |
| `GET` | `/api/admin/plans` | List all plans. |
| `POST` | `/api/admin/plans` | Create plan (validates `1 <= max_upload_mb <= 95`). |
| `PUT` | `/api/admin/plans/:id` | Update plan price, quotas (`1 <= max_upload_mb <= 95`), or `is_active`. |
| `GET` | `/api/admin/resources` | List all domains and client databases across users. |
| `PUT` | `/api/admin/announcement` | Body: `{message}`. Saves banner message in `settings` (`key = 'announcement'`). |
| `GET` | `/api/admin/audit-logs` | Paginated audit logs (`?limit=50&offset=0&page=1&q=&category=all&range=all`). Supports escaped `LIKE` search (`q`), `category` (`all\|auth\|domain\|database\|admin\|impersonation`), and `range` (`24h\|7d\|30d\|all`). |
| `GET` | `/api/admin/system/health` | Returns host CPU % (`/proc/stat` delta), load average (`/proc/loadavg`), RAM (`/proc/meminfo`), uptime, host disk(s) (`syscall.Statfs`), HostPanel runtime (process uptime, SQLite ping & size), and LXD container `hosting-server` disk + service states (`apache2`, `php*-fpm`, `mariadb`, `ssh`) cached for 5 seconds. Returns `200 OK` degraded state if container is stopped/unreachable. |
| `POST` | `/api/admin/system/services/control` | Body: `{service, action}`. Strict allowlist: `service` in `apache2 \| php8.2-fpm \| php8.3-fpm \| php8.4-fpm`, `action` in `reload \| restart` (`mariadb`/`ssh` return `403 SERVICE_READ_ONLY`). Runs `apache2ctl configtest` before `apache2` actions, enforces a 10s per-service cooldown (`429 COOLDOWN_ACTIVE`), invalidates the 5s health cache on success, and records every attempt in `audit_logs`. |

---

## 5. Client Panel Endpoints (`RequireAuth` + `RequireActiveUser`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/panel/overview` | Plan quotas, `disk_used_bytes`, `disk_used_mb`, `domains_count`, `databases_count`, `sftp_enabled` (plus `sftp_host`, `sftp_port`, `sftp_username` when enabled), `pma_url`, optional `web_terminal_url` (defaults to `/terminal/` when `WEB_TERMINAL_UPSTREAM` is set and `WEB_TERMINAL_URL` is empty; empty string when unconfigured), `base_domain`, `enabled_php_versions`, `default_php_version`, `announcement`. |
| `GET` | `/api/panel/activity` | Scoped client account activity (`?page=1&limit=15&category=all`). Reads user ID strictly from verified session context (anti-IDOR), redacts admin identity to `"Admin HostPanel"` (`by_admin: true`), and returns Indonesian descriptions, timestamps, and IP addresses. |
| `GET` | `/api/panel/domains` | User's domains (`full_domain`, `php_version`, `has_index`). |
| `POST` | `/api/panel/domains` | Body: `{subdomain, php_version}`. Checks `max_domains`, creates vhost + starter `index.html`. |
| `PATCH` | `/api/panel/domains/:id/php` | Body: `{php_version}`. Re-runs idempotent `add-vhost.sh` with new PHP-FPM socket and reloads Apache. |
| `DELETE` | `/api/panel/domains/:id` | Deletes vhost (`?delete_files=true|false`). |
| `GET` | `/api/panel/databases` | User's MariaDB databases. |
| `POST` | `/api/panel/databases` | Body: `{db_suffix}`. Checks `max_databases`, creates `<username>_<suffix>` DB + user, returns one-time password. |
| `POST` | `/api/panel/databases/:id/reset-password` | Rotates MariaDB password and returns it once. |
| `DELETE` | `/api/panel/databases/:id` | Drops MariaDB DB + user and removes record. |
| `GET` | `/api/panel/files` | Query: `?path=/sub/dir`. Lists entries inside client root (hiding `.logs` and `.tmp`). |
| `POST` | `/api/panel/files/mkdir` | Body: `{path, name}`. Creates folder. |
| `POST` | `/api/panel/files/rename` | Body: `{path, new_name}`. Renames/moves item inside client root. |
| `DELETE` | `/api/panel/files` | Query/Body: `path`. Deletes a single file or directory inside client root. |
| `POST` | `/api/panel/files/upload` | `multipart/form-data` (`path`, `files[]`). Multi-file upload within quota. |
| `POST` | `/api/panel/files/extract` | Body: `{zip_path, dest_dir}`. Safe ZIP extraction (anti-Zip Slip, no symlinks, quota-checked). |
| `POST` | `/api/panel/files/bulk-delete` | Body: `{paths: [...]}`. Deletes selected paths inside client root. |
| `POST` | `/api/panel/files/bulk-move` | Body: `{paths: [...], dest_dir}`. Moves selected items inside client root. |
| `GET` | `/api/panel/files/download` | Query: `?path=/sub/file.php`. Downloads file attachment. |
| `GET` | `/api/panel/files/content` | Query: `?path=/sub/koneksi.php`. Reads UTF-8 text file (max 1 MB). |
| `PUT` | `/api/panel/files/content` | Body: `{path, content}`. Writes UTF-8 text file (max 1 MB). |
| `POST` | `/api/panel/sftp/reset-password` | Rotates SFTP password in container via stdin and returns it once (`403 FEATURE_DISABLED` when `SFTP_ENABLED=false`). |
| `GET` | `/api/panel/logs` | Query: `?type=error\|access&subdomain=...&lines=200&q=...&level=all\|error\|warning\|notice&status=all\|2xx3xx\|4xx\|5xx`. Reads up to last 512 KiB of `<DATA_DIR>/<username>/.logs/error.log` (default) or `.logs/<subdomain>-access.log` (with anti-IDOR subdomain check, symlink containment, control-char sanitization, and `200 OK` `{available: false}` if a legacy subdomain has no access log yet; alias: `GET /api/panel/logs/error`). Returns `{type, subdomain?, source, lines, content, exists, available, truncated, total_matched, max_read_bytes}`. |
| `DELETE` | `/api/panel/logs` | Truncates `<DATA_DIR>/<username>/.logs/error.log`. |

---

## 6. Web Terminal Reverse Proxy (`/terminal` and `/terminal/*`)

Registered only when `WEB_TERMINAL_UPSTREAM` is configured (returns `404` otherwise, even with embedded SPA fallback enabled).

- **Routing & Prefix Stripping:** `GET`/`HEAD /terminal` redirects `302` to `/terminal/`. Requests under `/terminal/` and `/terminal/*` strip the `/terminal` prefix before proxying to `WEB_TERMINAL_UPSTREAM` (`httputil.ReverseProxy` with `FlushInterval: -1`).
- **Authentication & Authorization (`RequireAuthWithRedirect` + `RequireActiveUser`):**
  - Unauthenticated HTML browser navigation (`GET`/`HEAD` to `/terminal` or `/terminal/` with `Accept: text/html` or `Sec-Fetch-Mode: navigate`) redirects `302` to `/login` with `Cache-Control: no-store`.
  - Unauthenticated WebSocket or non-HTML requests return `401 UNAUTHORIZED`.
  - Authenticated users whose status is not `active` (`onboarding`, `pending`, `suspended`) receive `403`.
- **Anti-CSWSH Origin Enforcement:** WebSocket upgrade requests (`Upgrade: websocket`) require an exact single `Origin` header matching `APP_ORIGIN` (`403 CSRF_FAILED` if missing or mismatched). Non-WebSocket `/terminal/*` requests that include an `Origin` header must also match `APP_ORIGIN`.
- **Header & Connection Hygiene:** Upstream `Cookie` headers are stripped so `__Host-hp_session` is never forwarded to `ttyd`. Responses set `Cache-Control: no-store`, remove `X-Frame-Options`, override `Content-Security-Policy` to `base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'self'`, clear per-connection read/write deadlines via `http.NewResponseController` for long-lived WebSocket sessions, and return a generic `502 BAD_GATEWAY` JSON error if the upstream is unreachable.
