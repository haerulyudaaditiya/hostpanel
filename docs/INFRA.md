# INFRA.md — Host, LXD & Provisioning Contract

## 1. Host-to-Container Storage Mount

To allow the Go File Manager and Error Log reader on the Host to access client files safely without SSH loops or UID mismatch:
- Host directory: `/srv/hostpanel/clients` (`DATA_DIR` in `.env`)
- Attached to LXD container `hosting-server` at `/home/hosting` using UID shifting:
  ```bash
  lxc config device add hosting-server clients disk source=/srv/hostpanel/clients path=/home/hosting shift=true
  ```

## 2. Container Directory & SFTP Layout (Inside `hosting-server`)

```text
/home/hosting/                          # root:root, 0755
└── <username>/                         # root:root, 0755 (OpenSSH ChrootDirectory requirement)
    ├── .logs/                          # root:<username>, 0750
    │   └── error.log                   # <username>:www-data, 0660 (Apache + PHP-FPM error log)
    ├── .tmp/                           # <username>:<username>, 0700 (per-user PHP upload/session tmp)
    └── <subdomain>/
        └── public_html/                # <username>:<username>, 0755 (web root)
```

OpenSSH SFTP config (`/etc/ssh/sshd_config.d/hosting-sftp.conf` inside `hosting-server`, listening on port `2222`):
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

All 6 scripts live on the Host at `/usr/local/sbin/panel-scripts/`, owned by `root:root` (`0750`).
`/etc/sudoers.d/hostpanel` grants the `hostpanel` service user `NOPASSWD` strictly for these 6 absolute paths.
Every script must:
- Start with `#!/usr/bin/env bash` and `set -euo pipefail`.
- Re-validate every argument against strict regex allowlists before running `lxc exec`.
- Pass all sensitive passwords via **stdin** (`read -r PASS` -> piped to `lxc exec -i hosting-server -- chpasswd`), never as CLI arguments.

1. **`provision-user.sh <username>`** *(reads SFTP password from stdin)*
   - Creates Linux user `<username>` inside `hosting-server` (`--home /home/hosting/<username> --no-create-home --disabled-password --gecos ""`, group `sftponly`, shell `/usr/sbin/nologin`).
   - Sets password via `chpasswd` from stdin.
   - Creates `/home/hosting/<username>` (`root:root`, `0755`), `.logs` (`root:<username>`, `0750`), `.logs/error.log` (`<username>:www-data`, `0660`), and `.tmp` (`<username>:<username>`, `0700`).
   - Renders PHP-FPM pool configs for `8.2`, `8.3`, and `8.4` from `scripts/templates/php-fpm-pool.conf.tmpl` and reloads `php8.2-fpm`, `php8.3-fpm`, `php8.4-fpm`.

2. **`suspend-user.sh <username> <suspend|unsuspend>`**
   - `suspend`: locks account (`usermod -L`), runs `a2dissite` on all `hp-<username>-*.conf`, runs `apache2ctl configtest`, reloads `apache2`.
   - `unsuspend`: unlocks account (`usermod -U`), runs `a2ensite` on all `hp-<username>-*.conf`, runs `apache2ctl configtest`, reloads `apache2`.

3. **`delete-user.sh <username>`**
   - Disables and deletes all `/etc/apache2/sites-available/hp-<username>-*.conf`, reloads `apache2`.
   - Removes PHP-FPM pool configs for `8.2`, `8.3`, `8.4` and reloads PHP-FPM services.
   - Deletes Linux user (`userdel <username>`) and removes `/home/hosting/<username>`.

4. **`add-vhost.sh <username> <subdomain> <base_domain> <php_version>`**
   - Creates `/home/hosting/<username>/<subdomain>/public_html` (`<username>:<username>`, `0755`).
   - Writes starter `index.html` only if neither `index.html` nor `index.php` exists.
   - Renders `/etc/apache2/sites-available/hp-<username>-<subdomain>.conf` from `scripts/templates/apache-vhost.conf.tmpl`.
   - Runs `a2ensite hp-<username>-<subdomain>.conf`, verifies `apache2ctl configtest`, and reloads `apache2`.

5. **`delete-vhost.sh <username> <subdomain> <delete_files:true|false>`**
   - Runs `a2dissite hp-<username>-<subdomain>.conf`, removes the `.conf` file, verifies `apache2ctl configtest`, and reloads `apache2`.
   - If `delete_files == "true"`, deletes `/home/hosting/<username>/<subdomain>`.

6. **`reset-sftp-pass.sh <username>`** *(reads new SFTP password from stdin)*
   - Pipes `<username>:<new_password>` into `lxc exec -i hosting-server -- chpasswd`.
