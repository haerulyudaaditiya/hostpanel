#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"

CONTAINER="${LXD_CONTAINER_NAME:-hosting-server}"

err() {
  echo "reset-sftp-pass.sh: $*" >&2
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

if ! lxc_run id -u "$USERNAME" >/dev/null 2>&1; then
  unset PASS
  err "user not found in container: $USERNAME"
fi

printf '%s:%s\n' "$USERNAME" "$PASS" | lxc_pipe chpasswd
unset PASS
