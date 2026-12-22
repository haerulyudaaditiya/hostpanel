#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"

CONTAINER="${LXD_CONTAINER_NAME:-hosting-server}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE_FILE="${SCRIPT_DIR}/templates/php-fpm-pool.conf.tmpl"

err() {
  echo "provision-user.sh: $*" >&2
  exit 1
}

validate_container() {
  [[ "$1" =~ ^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$ ]] || err "invalid container name"
}

validate_username() {
  local user="$1"
  [[ "$user" =~ ^[a-z][a-z0-9]{2,15}$ ]] || err "invalid username format"
  case "$user" in
    root|admin|www-data|ubuntu|pma|panel|system|mysql|nobody|sftponly|hosting|hostpanel)
      err "reserved username: $user"
      ;;
  esac
}

lxc_run() {
  lxc exec -T -n "$CONTAINER" -- "$@"
}

lxc_pipe() {
  lxc exec -T "$CONTAINER" -- "$@"
}

[[ $# -eq 1 ]] || err "usage: $0 <username>"
USERNAME="$1"

validate_container "$CONTAINER"
validate_username "$USERNAME"
[[ -f "$TEMPLATE_FILE" ]] || err "missing template: $TEMPLATE_FILE"

PASS=""
IFS= read -r PASS || true
if [[ ${#PASS} -lt 8 || ${#PASS} -gt 128 ]]; then
  unset PASS
  err "password from stdin must be between 8 and 128 characters"
fi
if [[ "$PASS" == *$'\r'* ]]; then
  unset PASS
  err "password contains forbidden carriage return"
fi

lxc_run getent group hostpanel >/dev/null 2>&1 || err "shared group 'hostpanel' missing in container $CONTAINER"
lxc_run getent group sftponly >/dev/null 2>&1 || lxc_run groupadd --system sftponly

if ! lxc_run id -u "$USERNAME" >/dev/null 2>&1; then
  lxc_run adduser --home "/home/hosting/${USERNAME}" --no-create-home --disabled-password --gecos "" --shell /bin/bash "$USERNAME"
fi
lxc_run usermod -aG sftponly -s /bin/bash "$USERNAME"

printf '%s:%s\n' "$USERNAME" "$PASS" | lxc_pipe chpasswd
unset PASS

lxc_pipe bash -euo pipefail -s -- "$USERNAME" <<'EOF'
user="$1"
base="/home/hosting"
home_dir="${base}/${user}"
logs_dir="${home_dir}/.logs"
err_log="${logs_dir}/error.log"
tmp_dir="${home_dir}/.tmp"

mkdir -p "$base" "$home_dir" "$logs_dir" "$tmp_dir"
chown root:root "$base" "$home_dir"
chmod 0711 "$base"
chmod 0755 "$home_dir"

chown root:hostpanel "$logs_dir"
chmod 0750 "$logs_dir"
setfacl -m "u:${user}:rx" "$logs_dir"

touch "$err_log"
chown "${user}:hostpanel" "$err_log"
chmod 0664 "$err_log"

chown "${user}:${user}" "$tmp_dir"
chmod 0700 "$tmp_dir"

logrotate_conf="/etc/logrotate.d/hostpanel-clients"
if [[ ! -f "$logrotate_conf" ]] || ! grep -q -- "-access.log" "$logrotate_conf"; then
  cat >"$logrotate_conf" <<'ROTATE'
/home/hosting/*/.logs/error.log
/home/hosting/*/.logs/*-access.log {
    daily
    maxsize 5M
    rotate 3
    compress
    delaycompress
    copytruncate
    missingok
    notifempty
}
ROTATE
  chown root:root "$logrotate_conf"
  chmod 0644 "$logrotate_conf"
fi

limits_conf="/etc/security/limits.d/99-hostpanel-users.conf"
if [[ ! -f "$limits_conf" ]] || ! grep -qE '^@sftponly[[:space:]]+hard[[:space:]]+nproc[[:space:]]+160$' "$limits_conf"; then
  mkdir -p /etc/security/limits.d
  cat >"$limits_conf" <<'LIMITS'
@sftponly soft nproc 128
@sftponly hard nproc 160
@sftponly soft nofile 512
@sftponly hard nofile 1024
@sftponly soft as 524288
@sftponly hard as 786432
@sftponly - priority 10
LIMITS
  chown root:root "$limits_conf"
  chmod 0644 "$limits_conf"
fi
EOF

for ver in 8.2 8.3 8.4; do
  pool_conf="/etc/php/${ver}/fpm/pool.d/hp-${USERNAME}.conf"
  sed -e "s/{{USERNAME}}/${USERNAME}/g" -e "s/{{PHP_VERSION}}/${ver}/g" "$TEMPLATE_FILE" \
    | lxc_pipe bash -euo pipefail -c 'umask 0027; cat > "$1"; chown root:root "$1"; chmod 0640 "$1"' _ "$pool_conf"
  lxc_run "php-fpm${ver}" -t >/dev/null
  lxc_run systemctl reload "php${ver}-fpm"
done
