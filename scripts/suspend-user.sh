#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"

CONTAINER="${LXD_CONTAINER_NAME:-hosting-server}"

err() {
  echo "suspend-user.sh: $*" >&2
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

[[ $# -eq 2 ]] || err "usage: $0 <username> <suspend|unsuspend>"
USERNAME="$1"
ACTION="$2"

validate_container "$CONTAINER"
validate_username "$USERNAME"
case "$ACTION" in
  suspend|unsuspend) ;;
  *) err "action must be 'suspend' or 'unsuspend'" ;;
esac

lxc_run id -u "$USERNAME" >/dev/null 2>&1 || err "user not found in container: $USERNAME"

if [[ "$ACTION" == "suspend" ]]; then
  lxc_run usermod -L "$USERNAME"
else
  lxc_run usermod -U "$USERNAME"
fi

lxc_pipe bash -euo pipefail -s -- "$USERNAME" "$ACTION" <<'EOF'
user="$1"
action="$2"
if [[ "$action" == "suspend" ]]; then
  pkill -u "$user" || true
  if pgrep -u "$user" >/dev/null 2>&1; then
    sleep 0.2
    pkill -9 -u "$user" || true
  fi
fi
shopt -s nullglob
confs=(/etc/apache2/sites-available/hp-"${user}"-*.conf)
if [[ ${#confs[@]} -gt 0 ]]; then
  for conf in "${confs[@]}"; do
    site="${conf##*/}"
    if [[ "$action" == "suspend" ]]; then
      a2dissite -q "$site" || true
    else
      a2ensite -q "$site"
    fi
  done
  apache2ctl configtest
  systemctl reload apache2
fi
EOF
