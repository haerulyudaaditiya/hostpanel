#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"

CONTAINER="${LXD_CONTAINER_NAME:-hosting-server}"

err() {
  echo "service-control.sh: $*" >&2
  exit 1
}

validate_container() {
  [[ "$1" =~ ^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$ ]] || err "invalid container name"
}

validate_service() {
  case "$1" in
    apache2|php8.2-fpm|php8.3-fpm|php8.4-fpm) ;;
    *) err "service not allowed: $1" ;;
  esac
}

validate_action() {
  case "$1" in
    reload|restart) ;;
    *) err "action not allowed: $1" ;;
  esac
}

[[ $# -eq 2 ]] || err "usage: $0 <service> <reload|restart>"
SERVICE="$1"
ACTION="$2"

validate_container "$CONTAINER"
validate_service "$SERVICE"
validate_action "$ACTION"

if [[ "$SERVICE" == "apache2" ]]; then
  lxc exec -T -n "$CONTAINER" -- apache2ctl configtest
fi

lxc exec -T -n "$CONTAINER" -- systemctl "$ACTION" "$SERVICE"
lxc exec -T -n "$CONTAINER" -- systemctl is-active "$SERVICE" || true
