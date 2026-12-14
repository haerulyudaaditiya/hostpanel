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
- **Rate Limiting:** `POST /api/auth/login` and `POST /api/auth/register` trust `CF-Connecting-IP` **only** when `RemoteAddr` is loopback (`127.0.0.1` / `::1`), falling back to `RemoteAddr` otherwise.

---

## 2. Public Endpoints

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Health check (`{"data":{"status":"ok"}}`). |
| `GET` | `/api/public/plans` | Active plans (`is_active = 1`) for Landing Page and Register form. |
| `GET` | `/api/public/status` | Returns `brand_name`, `base_domain`, and `announcement`. |
| `POST` | `/api/auth/register` | Body: `{name, username, email, password, plan_id}`. Creates user with `status = 'pending'`. Rate-limited. |
| `POST` | `/api/auth/login` | Body: `{identifier, password}` (email or username). Sets `HttpOnly` cookie. Rate-limited. |

---

## 3. Authenticated Endpoints (`RequireAuth`)

`RequireAuth` validates `role`, `status`, and `token_version` against SQLite (`users`) on every request so suspended/deleted users and rotated passwords take effect immediately.

| Method | Path | Description |
| :--- | :--- | :--- |
| `POST` | `/api/auth/logout` | Clears session cookie. |
| `GET` | `/api/auth/me` | Current user profile, `role`, `status`, and assigned plan limits. |
| `POST` | `/api/auth/change-password` | Body: `{current_password, new_password}`. Updates bcrypt hash, increments `token_version`, and re-issues current session cookie. |

---

## 4. Admin Endpoints (`RequireAuth` + `RequireAdmin`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/admin/overview` | Host CPU %, RAM bytes, Disk bytes, LXD/Apache/MariaDB status, counts. |
| `GET` | `/api/admin/users` | List users with plan details (`?status=pending|active|suspended`). |
| `POST` | `/api/admin/users/:id/approve` | Provisions OS user + SFTP chroot, sets `status = 'active'`, returns one-time initial SFTP password. |
| `POST` | `/api/admin/users/:id/suspend` | Locks SFTP + disables vhosts, sets `status = 'suspended'`. |
| `POST` | `/api/admin/users/:id/unsuspend` | Unlocks SFTP + re-enables vhosts, sets `status = 'active'`. |
| `PATCH` | `/api/admin/users/:id/plan` | Body: `{plan_id}`. Updates user's assigned plan. |
| `POST` | `/api/admin/users/:id/reset-password` | Generates temporary panel login password (returned once) and increments `token_version` to revoke old sessions. |
| `DELETE` | `/api/admin/users/:id` | Drops MariaDB DBs/users first (while `client_databases` rows exist), calls `delete-user.sh`, then deletes SQLite user record. |
| `GET` | `/api/admin/plans` | List all plans. |
| `POST` | `/api/admin/plans` | Create plan (validates `1 <= max_upload_mb <= 95`). |
| `PUT` | `/api/admin/plans/:id` | Update plan price, quotas (`1 <= max_upload_mb <= 95`), or `is_active`. |
| `GET` | `/api/admin/resources` | List all domains and client databases across users. |
| `PUT` | `/api/admin/announcement` | Body: `{message}`. Saves banner message in `settings` (`key = 'announcement'`). |
| `GET` | `/api/admin/audit-logs` | Paginated audit logs (`?limit=50&offset=0`). |

---

## 5. Client Panel Endpoints (`RequireAuth` + `RequireActiveUser`)

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/panel/overview` | Plan quotas, current disk MB, domain count, DB count, `sftp_enabled` (plus `sftp_host`/`sftp_port` when enabled), `pma_url`, optional `web_terminal_url` (empty string when unconfigured), announcement. |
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
| `POST` | `/api/panel/files/upload` | `multipart/form-data` (`path`, `files[]`). Multi-file upload within quota. |
| `POST` | `/api/panel/files/extract` | Body: `{zip_path, dest_dir}`. Safe ZIP extraction (anti-Zip Slip, no symlinks, quota-checked). |
| `POST` | `/api/panel/files/bulk-delete` | Body: `{paths: [...]}`. Deletes selected paths inside client root. |
| `POST` | `/api/panel/files/bulk-move` | Body: `{paths: [...], dest_dir}`. Moves selected items inside client root. |
| `GET` | `/api/panel/files/download` | Query: `?path=/sub/file.php`. Downloads file attachment. |
| `GET` | `/api/panel/files/content` | Query: `?path=/sub/koneksi.php`. Reads UTF-8 text file (max 1 MB). |
| `PUT` | `/api/panel/files/content` | Body: `{path, content}`. Writes UTF-8 text file (max 1 MB). |
| `POST` | `/api/panel/sftp/reset-password` | Rotates SFTP password in container via stdin and returns it once (`403 FEATURE_DISABLED` when `SFTP_ENABLED=false`). |
| `GET` | `/api/panel/logs` | Returns last 50 lines of `<DATA_DIR>/<username>/.logs/error.log`. |
| `DELETE` | `/api/panel/logs` | Truncates `<DATA_DIR>/<username>/.logs/error.log`. |
