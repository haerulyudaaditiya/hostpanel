# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `1.3.x` | Yes |
| `< 1.3.0` | No |

## Reporting a Vulnerability

Please report security vulnerabilities privately through the **GitHub Security** tab (**Report a vulnerability**) on this repository.

Do **not** open a public GitHub issue or pull request for security-sensitive bugs. Include reproduction steps, affected endpoints or scripts, and potential impact so the issue can be verified and patched before disclosure.

## Security Architecture Overview

- **Host / container separation:** The Go control panel runs as a non-root `hostpanel` user on the host (`127.0.0.1:<APP_PORT>`), while client workloads (Apache2, PHP-FPM, MariaDB, OpenSSH SFTP, and `ttyd`) run inside an isolated Ubuntu 24.04 LXD container (`hosting-server`).
- **Fixed 8-script allowlist:** Host-to-container provisioning uses 8 static Bash scripts in `/usr/local/sbin/panel-scripts/` invoked via restricted `sudoers` with an explicit `PATH`. Go validates all inputs against strict allowlist regexes, Bash scripts re-validate every argument, and passwords are piped over **stdin** only (never CLI arguments).
- **Filesystem & tenant isolation:** Client web roots use `<username>:hostpanel 2770` with POSIX default ACLs (`o::---`), `.logs`/`.tmp` are blocked from the File Manager, all file operations resolve symlinks via `filepath.EvalSymlinks` before access, file overwrites use atomic `os.Root` temp-file replacement (`0o660`, no symlink follow), ZIP extraction blocks symlinks and Zip Bombs, and Apache vhost / PHP-FPM pool configs use `0640` (`root:root`) permissions to prevent cross-tenant enumeration.
- **Sessions, CSRF, billing isolation & rate limiting:** Session JWTs are stored in `__Host-hp_session` (`HttpOnly`, `SameSite=Lax`, `Secure=true` in production), `RequireAuth` verifies `role`, `status`, and `token_version` against SQLite on every request, `RequireActiveUser` enforces `role == user`, billing-suspended accounts (`suspend_reason = 'billing'`) retain billing-only access while admin-suspended accounts remain locked out, client SFTP passwords are set exclusively via self-service (never returned on admin approvals), mutating `/api/*` endpoints enforce exact `Origin == APP_ORIGIN` plus a custom CSRF header, and auth, panel logs, panel activity, panel billing mutation, and backup create/restore (`5 req/min` each) endpoints are rate-limited (trusting `CF-Connecting-IP` only on loopback).
- **Admin 2FA TOTP:** Admin accounts support pure-stdlib RFC 6238 TOTP (`backend/internal/totp`) with AES-256-GCM at-rest secret encryption (key derived via SHA-256 from `JWT_SECRET`), atomic `totp_last_step` anti-replay checks, 8 single-use SHA-256-hashed recovery codes, short-lived `2fa_challenge` JWTs, and Google OAuth blocked for admin logins.
- **Strict Content-Security-Policy:** Theme initialization is externalized to `/theme-init.js` (no inline `<script>` in `index.html`), enforcing `script-src 'self' https://challenges.cloudflare.com` without `'unsafe-inline'` or `'unsafe-eval'`, alongside `base-uri 'self'`, `object-src 'none'`, `form-action 'self'`, `frame-ancestors 'none'`, and `Permissions-Policy`.
- **Two-pass backup & restore sandboxing:** Client backups and restores run under per-user concurrency locks inside `os.Root`, skipping `.logs`, `.tmp`, and symlinks; restores perform two-pass validation (archive structure, symlink/Zip Slip rejection, disk quota check, and database ownership verification) before modifying user files or restoring MariaDB dumps.
- **Web Terminal proxy & PAM hardening:** `ttyd` binds strictly to loopback/internal LXD networking and is exposed only through `/terminal/` behind `RequireAuth` + `RequireActiveUser`, strict `Origin == APP_ORIGIN` anti-CSWSH checks, upstream `Cookie` stripping, `Cache-Control: no-store`, and `frame-ancestors 'self'`. Inside `hosting-server`, `/etc/pam.d/login` enforces `pam_succeed_if.so uid >= 1001` and `pam_faillock.so`, and `/etc/security/limits.d/99-hostpanel-users.conf` caps `@sftponly` sessions (`nproc 128/160`, `nofile 512/1024`, `as 524288/786432`, `priority 10`).
- **MariaDB isolation:** Client database identifiers are regex-validated and backtick-quoted, `GRANT ALL PRIVILEGES` escapes `_` as `\_`, and client MariaDB accounts are capped with per-user connection and query limits.

## Honest Limits

- Compromising `root` on the host or the `hostpanel` service account compromises the managed LXD container.
- LXD containers share the host Linux kernel and do not provide a hardware-virtualized hypervisor boundary.
- HostPanel has been hardened through an internal security audit, and has not yet been reviewed by an independent third-party security auditor.
