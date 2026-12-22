#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"

CONTAINER="${LXD_CONTAINER_NAME:-hosting-server}"

err() {
  echo "delete-user.sh: $*" >&2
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

lxc_pipe() {
  lxc exec -T "$CONTAINER" -- "$@"
}

[[ $# -eq 1 ]] || err "usage: $0 <username>"
USERNAME="$1"

validate_container "$CONTAINER"
validate_username "$USERNAME"

lxc_pipe bash -euo pipefail -s -- "$USERNAME" <<'EOF'
user="$1"
shopt -s nullglob

apache_changed=0
for conf in /etc/apache2/sites-available/hp-"${user}"-*.conf; do
  site="${conf##*/}"
  a2dissite -q "$site" || true
  rm -f -- "$conf"
  apache_changed=1
done
for enabled in /etc/apache2/sites-enabled/hp-"${user}"-*.conf; do
  rm -f -- "$enabled"
  apache_changed=1
done
if [[ "$apache_changed" -eq 1 ]]; then
  apache2ctl configtest
  systemctl reload apache2
fi

for ver in 8.2 8.3 8.4; do
  pool_conf="/etc/php/${ver}/fpm/pool.d/hp-${user}.conf"
  if [[ -f "$pool_conf" ]]; then
    rm -f -- "$pool_conf"
    if systemctl is-active --quiet "php${ver}-fpm"; then
      systemctl reload "php${ver}-fpm"
    fi
  fi
done

if id -u "$user" >/dev/null 2>&1; then
  pkill -u "$user" || true
  if pgrep -u "$user" >/dev/null 2>&1; then
    sleep 0.2
    pkill -9 -u "$user" || true
  fi
  userdel "$user"
fi

rm -rf -- "/home/hosting/${user}"
EOF
