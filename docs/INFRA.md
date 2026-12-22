# INFRA.md - Host, LXD & Provisioning Contract

## 1. Host-to-Container Storage Mount

To allow the Go File Manager and Error Log reader on the Host to access client files safely without SSH loops or UID mismatch:
- Host directory: `/srv/hostpanel/clients` (`DATA_DIR` in `.env`)
- Attached to LXD container `hosting-server` at `/home/hosting` using UID shifting:
  ```bash
  lxc config device add hosting-server clients disk source=/srv/hostpanel/clients path=/home/hosting shift=true
  ```
- **Shared Group & POSIX ACLs:** Create group `hostpanel` with an **identical GID** on both the Host (the `hostpanel` service user's group) and inside `hosting-server`, add `www-data` to `hostpanel` inside `hosting-server` (`usermod -aG hostpanel www-data`) so Apache can read client web roots, and install `acl` (`setfacl`) in `hosting-server`. Client `public_html` uses `<username>:hostpanel 2770` (`setgid`) with access & default POSIX ACLs (`u:<username>:rwx,g:hostpanel:rwx,o::---`) so files created by Go, PHP-FPM, or SFTP remain mutually readable/writable while blocking cross-user reads in Web Terminal. Verified in production with `shift=true` + POSIX ACLs inside Ubuntu 24.04 LXD.

### LXD Networking & MariaDB Access
- Pin a static IP for `hosting-server` on `lxdbr0` (e.g. `lxc config device override hosting-server eth0 ipv4.address=10.x.x.x`), or configure LXD `proxy` devices for Apache (`80`), MariaDB (`listen=tcp:127.0.0.1:3306 connect=tcp:127.0.0.1:3306`), and internal `ttyd` (`listen=tcp:127.0.0.1:7681 connect=tcp:127.0.0.1:7681`).
- Provision client MariaDB users consistently for both `localhost` and `127.0.0.1` with per-user anti-abuse resource limits (`WITH MAX_USER_CONNECTIONS 15 MAX_QUERIES_PER_HOUR 5000 MAX_UPDATES_PER_HOUR 1000 MAX_CONNECTIONS_PER_HOUR 500`), and escape `_` as `\_` in `GRANT ALL PRIVILEGES` queries so database names cannot act as single-character SQL wildcards across tenant databases.

### Service Health Monitoring (`CheckServices`)
`LinuxExecutor.CheckServices` checks 6 targets (`ServiceStatus`: `container`, `apache`, `mariadb`, `ssh`, `web_terminal`, `cloudflared`):
- `container`: Host `lxc list "^<LXD_CONTAINER_NAME>$" --format csv -c s`.
- `apache`: `lxc exec <container> -- systemctl is-active apache2`.
- `mariadb`: TCP `PingContext` to `MARIADB_HOST:MARIADB_PORT`, falling back to `lxc exec <container> -- systemctl is-active mariadb`.
- `ssh`: `"disabled"` when `SFTP_ENABLED=false`; otherwise `lxc exec <container> -- systemctl is-active ssh`.
- `web_terminal`: `"disabled"` when both `WEB_TERMINAL_UPSTREAM` and `WEB_TERMINAL_URL` are empty; otherwise `lxc exec <container> -- systemctl is-active ttyd` with fallback to Host `systemctl is-active ttyd`.
- `cloudflared`: Host `systemctl is-active cloudflared`.
- **Host Permissions:** Because `CheckServices` invokes `lxc` without `sudo`, add the `hostpanel` service user to the `lxd` group on the Host (in addition to `/etc/sudoers.d/hostpanel` for the 8 scripts).

### Web Terminal Reverse Proxy (`ttyd`)
- Bind `ttyd` strictly to loopback/internal LXD IP (never expose a public `terminal.<BASE_DOMAIN>` Cloudflare Tunnel route).
- Set `WEB_TERMINAL_UPSTREAM` (e.g. `http://127.0.0.1:7681`) and leave `WEB_TERMINAL_URL` empty (or `/terminal/`) so HostPanel exposes `/terminal/` behind `RequireAuth` + `RequireActiveUser` + strict `Origin == APP_ORIGIN` anti-CSWSH checks, `frame-ancestors 'self'`, and `Cache-Control: no-store`.
- Harden `/etc/pam.d/login` inside `hosting-server` for `ttyd` (`/bin/login`): enforce `pam_succeed_if.so uid >= 1001` (blocking `root`, `ubuntu`, and system accounts) and `pam_faillock.so` brute-force lockout.
- Enforce per-tenant PAM resource limits in `/etc/security/limits.d/99-hostpanel-users.conf` (`0644 root:root`, managed idempotently by `provision-user.sh`): `@sftponly soft/hard nproc 128/160`, `nofile 512/1024`, `as 524288/786432`, and `- priority 10`.

## 2. Container Directory & SFTP Layout (Inside `hosting-server`)

```text
/home/hosting/                          # root:root, 0711 (blocks ls enumeration of other usernames in Web Terminal; OpenSSH Chroot stays valid)
└── <username>/                         # root:root, 0755 (OpenSSH ChrootDirectory requirement)
    ├── .logs/                          # root:hostpanel, 0750 + ACL u:<username>:rx
    │   └── error.log                   # <username>:hostpanel, 0664 (Apache + PHP-FPM error log)
    ├── .tmp/                           # <username>:<username>, 0700 (per-user PHP upload/session tmp)
    └── <subdomain>/                    # <username>:hostpanel, 2770 + ACL u:<username>:rwx,g:hostpanel:rwx,o::---
        └── public_html/                # <username>:hostpanel, 2770 + ACL u:<username>:rwx,g:hostpanel:rwx,o::--- (web root)
```

- **Log Rotation:** Configure `/etc/logrotate.d/hostpanel-clients` inside `hosting-server` for `/home/hosting/*/.logs/error.log` and `/home/hosting/*/.logs/*-access.log` with `daily`, `maxsize 5M`, `rotate 3`, `compress`, `delaycompress`, `copytruncate`, `missingok`, `notifempty` to prevent disk exhaustion from PHP warning loops and HTTP traffic logs.

OpenSSH SFTP config (`/etc/ssh/sshd_config.d/hosting-sftp.conf` inside `hosting-server`, listening on port `2222`, optional via `SFTP_ENABLED` for LAN/Tailscale/port-forward since Cloudflare Free tunnel does not proxy raw TCP without client `cloudflared`):
```text
Port 2222
Match Group sftponly
    ChrootDirectory /home/hosting/%u
    ForceCommand internal-sftp
    AllowTcpForwarding no
    X11Forwarding no
    PermitTunnel no
```

---

## 3. Static Bash Scripts Contract (`/usr/local/sbin/panel-scripts/`)

All 8 scripts live on the Host at `/usr/local/sbin/panel-scripts/`, owned by `root:root` (`0750`).
`/etc/sudoers.d/hostpanel` grants the `hostpanel` service user `NOPASSWD` strictly for these 8 absolute paths.
Every script must:
- Start with `#!/usr/bin/env bash`, `set -euo pipefail`, and `export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"`.
- Re-validate every argument against strict regex allowlists before running `lxc exec`.
- Pass all sensitive passwords via **stdin** (`read -r PASS` -> piped to `lxc exec -T hosting-server -- chpasswd`; use `-T` for stdin piping and `-T -n` for non-stdin `lxc exec` commands since LXD `lxc exec` has no `-i` flag), never as CLI arguments. Note: `sudo` strips environment variables by default, so scripts default `CONTAINER="${LXD_CONTAINER_NAME:-hosting-server}"`.

1. **`provision-user.sh <username> [display_errors memory_limit_mb max_execution_time upload_max_mb]`** *(idempotent; reads SFTP password from stdin; defaults `off 128 30 64`)*
   - Also supports additional allowlisted modes without adding extra `sudoers` scripts:
     - `provision-user.sh --update-php-config <username> <on|off> <64|128|256> <30|60|120> <1..95>`: computes `post_max_mb = upload_max_mb + 2`, re-renders PHP-FPM pools for `8.2`/`8.3`/`8.4`, runs `php-fpm<ver> -t`, and reloads `php8.2-fpm`, `php8.3-fpm`, and `php8.4-fpm`.
     - `provision-user.sh --dump-db <db_name>`: validates `db_name` strictly (blocking reserved system schemas) and streams `mariadb-dump` (fallback `mysqldump`) `--single-transaction --quick --hex-blob --no-tablespaces` to stdout.
     - `provision-user.sh --restore-db <db_name>`: validates `db_name` strictly, verifies the target database exists, and pipes stdin to `mariadb` (fallback `mysql`).
   - Creates Linux user `<username>` inside `hosting-server` (`--home /home/hosting/<username> --no-create-home --disabled-password --gecos ""`, group `sftponly`, shell `/bin/bash`) if missing. Using `/bin/bash` enables Web Terminal (`ttyd` -> `/bin/login`), while SFTP port `2222` remains locked via `Match Group sftponly` + `ForceCommand internal-sftp` + `ChrootDirectory`.
   - Sets password via `chpasswd` from stdin.
   - Creates `/home/hosting` (`root:root`, `0711`), `/home/hosting/<username>` (`root:root`, `0755`), `.logs` (`root:hostpanel`, `0750` + `setfacl -m u:<username>:rx`), `.logs/error.log` (`<username>:hostpanel`, `0664`), and `.tmp` (`<username>:<username>`, `0700`).
   - Ensures container `logrotate` rule for `/home/hosting/*/.logs/error.log` and `/home/hosting/*/.logs/*-access.log` (`daily`, `maxsize 5M`, `rotate 3`, `compress`, `delaycompress`) exists.
   - Ensures `/etc/security/limits.d/99-hostpanel-users.conf` (`0644 root:root`) exists with `@sftponly` limits (`nproc 128/160`, `nofile 512/1024`, `as 524288/786432`, `priority 10`).
   - Renders PHP-FPM pool configs for `8.2`, `8.3`, and `8.4` (`root:root`, `0640`) from `scripts/templates/php-fpm-pool.conf.tmpl` and reloads `php8.2-fpm`, `php8.3-fpm`, `php8.4-fpm`.

2. **`suspend-user.sh <username> <suspend|unsuspend>`**
   - `suspend`: locks account (`usermod -L`), terminates active user processes (`pkill -u <username> || true` with `pkill -9` fallback), runs `a2dissite` on all `hp-<username>-*.conf`, runs `apache2ctl configtest`, reloads `apache2`.
   - `unsuspend`: unlocks account (`usermod -U`), runs `a2ensite` on all `hp-<username>-*.conf`, runs `apache2ctl configtest`, reloads `apache2`.

3. **`delete-user.sh <username>`**
   - Note: Go drops client MariaDB DBs/users first (while `client_databases` rows exist) before calling `delete-user.sh` and deleting SQLite user records.
   - Disables and deletes all `/etc/apache2/sites-available/hp-<username>-*.conf`, reloads `apache2`.
   - Removes PHP-FPM pool configs for `8.2`, `8.3`, `8.4` and reloads PHP-FPM services.
   - Kills lingering user processes (`pkill -u <username> || true`) **before** deleting the Linux user (`userdel <username>`) and removing `/home/hosting/<username>`.

4. **`add-vhost.sh <username> <subdomain> <base_domain> <php_version> [--php-only] [--docroot <subpath>] [--maintenance <on|off>]`** *(idempotent; `--php-only` is used by `PATCH /api/panel/domains/:id/php`)*
   - `--docroot <subpath>` validates each path segment strictly and rejects symlinks along every prefix segment under `public_html`.
   - `--maintenance on` serves HTTP `503` with `Retry-After: 300` while preserving subdomain routing.
   - Rejects symlinks (`-L`) on home, site, document root, and default index paths; uses `chown -h` and creates starter `index.html` as unprivileged `<username>` via `runuser` (skipped when `--php-only` is passed so PHP switches only update vhost config and reload Apache).
   - Creates `/home/hosting/<username>/<subdomain>` and `public_html` (`<username>:hostpanel`, `2770` + access & default POSIX ACL `u:<username>:rwx,g:hostpanel:rwx,o::---`, blocking cross-user reads in Web Terminal).
   - Writes starter `index.html` only if neither `index.html` nor `index.php` exists.
   - Renders `/etc/apache2/sites-available/hp-<username>-<subdomain>.conf` (`root:root`, `0640`) from `scripts/templates/apache-vhost.conf.tmpl`.
   - Runs `a2ensite hp-<username>-<subdomain>.conf`, verifies `apache2ctl configtest`, and reloads `apache2`.

5. **`delete-vhost.sh <username> <subdomain> <delete_files:true|false>`**
   - Runs `a2dissite hp-<username>-<subdomain>.conf`, removes the `.conf` file, verifies `apache2ctl configtest`, and reloads `apache2`.
   - If `delete_files == "true"`, deletes `/home/hosting/<username>/<subdomain>`.

6. **`reset-sftp-pass.sh <username>`** *(reads new SFTP password from stdin)*
   - Pipes `<username>:<new_password>` into `lxc exec -T hosting-server -- chpasswd`.

7. **`system-health.sh [--php-extensions <8.2|8.3|8.4>]`**
   - With no arguments: queries `hosting-server` state (`running`/`stopped`/`unreachable`) and, when running, executes one `lxc exec` batch to read container ZFS root disk usage (`df -B1 /`) plus `systemctl show` state and uptime for `apache2`, installed `php*-fpm` units, `mariadb` (fallback `mysql`), and `ssh`.
   - With `--php-extensions <8.2|8.3|8.4>`: runs `php<ver> -m` inside `hosting-server` and returns the filtered list of active PHP modules.

8. **`service-control.sh <service> <reload|restart>`**
   - Enforces strict allowlists (`apache2`, `php8.2-fpm`, `php8.3-fpm`, `php8.4-fpm`; actions `reload`, `restart`).
   - Runs `apache2ctl configtest` inside `hosting-server` before any `apache2` reload/restart and aborts with stderr if invalid.

---

## 4. Backup Storage & Retention

- **Root directory:** `<sqlite_dir>/backups/` (overridable via `BACKUP_DIR`).
- **System SQLite daily backups (`<BACKUP_DIR>/system/`):** Created automatically via `VACUUM INTO` (`0750` directory, `0600` file, filename `hostpanel-YYYYMMDD-HHMMSS.db`). The background worker starts after a 45-second delay, runs every 24 hours, skips duplicate snapshots for the same UTC day, and retains up to 7 snapshots (7-day retention).
- **Client backups (`<BACKUP_DIR>/clients/<username>/`):** Self-service client archives (`full`, `files`, or `databases` scope), capped at 3 slots per user. Removed automatically when `AdminService.DeleteUser` deletes an account.

---

## 5. CI/CD Production Deployment

Defined in `.github/workflows/deploy.yml`:
- **Triggers:** `push` to `main` and manual `workflow_dispatch` (serialized via `concurrency.group: deploy-production`, `cancel-in-progress: false`).
- **Build & Test (`ubuntu-latest`):** Runs `make test` (`go test -race ./...`) and `make build-linux` (builds `frontend/dist`, copies into `backend/internal/webui/dist` for `go:embed`, and compiles `dist/hostpanel-linux-amd64`).
- **Network & Staging Upload:** Connects to the private tailnet via ephemeral Tailscale OAuth (`tailscale/github-action`, `tags: tag:ci`), then `rsync`s `dist/hostpanel-linux-amd64` to `/home/deploy/staging/hostpanel-linux-amd64` and `scripts/` (`--delete`) to `/home/deploy/staging/scripts/` on `DEPLOY_USER@DEPLOY_HOST` using `DEPLOY_SSH_KEY`.
- **Remote Deploy, Auto-Rollback & Healthcheck:** Executes `sudo /usr/local/sbin/deploy-hostpanel.sh` over SSH (via restricted `sudoers` for the `deploy` user). The deploy script backs up the running binary to `hostpanel.prev` before replacing it, restarts `hostpanel`, verifies local `/api/health`, and automatically rolls back to `hostpanel.prev` if the local healthcheck fails. GitHub Actions then verifies `curl -fsS --retry 5 --retry-delay 3 https://hostp.my.id/api/public/status`.
