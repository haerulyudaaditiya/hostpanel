# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `1.0.x` | Yes |
| `< 1.0.0` | No |

## Reporting a Vulnerability

Please report security vulnerabilities privately through the **GitHub Security** tab (**Report a vulnerability**) on this repository.

Do **not** open a public GitHub issue or pull request for security-sensitive bugs. Include reproduction steps, affected endpoints or scripts, and potential impact so the issue can be verified and patched before disclosure.

## Security Architecture Overview

- **Host / container separation:** The Go control panel runs as a non-root `hostpanel` user on the host (`127.0.0.1:<APP_PORT>`), while client workloads (Apache2, PHP-FPM, MariaDB, OpenSSH SFTP, and `ttyd`) run inside an isolated Ubuntu 24.04 LXD container (`hosting-server`).
- **Fixed 6-script allowlist:** Host-to-container provisioning uses 6 static Bash scripts in `/usr/local/sbin/panel-scripts/` invoked via restricted `sudoers`. Go validates all inputs against strict allowlist regexes, Bash scripts re-validate every argument, and passwords are piped over **stdin** only (never CLI arguments).
- **Filesystem & tenant isolation:** Client web roots use `<username>:hostpanel 2770` with POSIX default ACLs (`o::---`), `.logs`/`.tmp` are blocked from the File Manager, all file operations resolve symlinks via `filepath.EvalSymlinks` before access, ZIP extraction blocks symlinks and Zip Bombs, and Apache vhost / PHP-FPM pool configs use `0640` (`root:root`) permissions to prevent cross-tenant enumeration.
- **Sessions, CSRF & rate limiting:** Session JWTs are stored in `__Host-hp_session` (`HttpOnly`, `SameSite=Lax`, `Secure=true` in production), `RequireAuth` verifies `role`, `status`, and `token_version` against SQLite on every request, mutating `/api/*` endpoints enforce exact `Origin == APP_ORIGIN` plus a custom CSRF header, and all 9 auth endpoints are rate-limited per client IP (trusting `CF-Connecting-IP` only on loopback).
- **Web Terminal proxy & PAM hardening:** `ttyd` binds strictly to loopback/internal LXD networking and is exposed only through `/terminal/` behind `RequireAuth` + `RequireActiveUser`, strict `Origin == APP_ORIGIN` anti-CSWSH checks, upstream `Cookie` stripping, `Cache-Control: no-store`, and `frame-ancestors 'self'`. Inside `hosting-server`, `/etc/pam.d/login` enforces `pam_succeed_if.so uid >= 1001` and `pam_faillock.so`.
- **MariaDB isolation:** Client database identifiers are regex-validated and backtick-quoted, `GRANT ALL PRIVILEGES` escapes `_` as `\_`, and client MariaDB accounts are capped with per-user connection and query limits.

## Honest Limits

- Compromising `root` on the host or the `hostpanel` service account compromises the managed LXD container.
- LXD containers share the host Linux kernel and do not provide a hardware-virtualized hypervisor boundary.
- HostPanel has been hardened through an internal security audit, and has not yet been reviewed by an independent third-party security auditor.
