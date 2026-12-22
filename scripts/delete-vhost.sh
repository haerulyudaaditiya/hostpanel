#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"

CONTAINER="${LXD_CONTAINER_NAME:-hosting-server}"

err() {
  echo "delete-vhost.sh: $*" >&2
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

validate_subdomain() {
  local sub="$1"
  [[ "$sub" =~ ^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$ ]] || err "invalid subdomain format"
  case "$sub" in
    www|pma|phpmyadmin|admin|panel|api|mail|ftp|sftp|terminal)
      err "reserved subdomain: $sub"
      ;;
  esac
}

lxc_run() {
  lxc exec -T -n "$CONTAINER" -- "$@"
}

[[ $# -eq 3 ]] || err "usage: $0 <username> <subdomain> <true|false>"
USERNAME="$1"
SUBDOMAIN="$2"
DELETE_FILES="$3"

validate_container "$CONTAINER"
validate_username "$USERNAME"
validate_subdomain "$SUBDOMAIN"
case "$DELETE_FILES" in
  true|false) ;;
  *) err "delete_files must be 'true' or 'false'" ;;
esac

vhost_name="hp-${USERNAME}-${SUBDOMAIN}.conf"
lxc_run a2dissite -q "$vhost_name" || true
lxc_run rm -f -- "/etc/apache2/sites-available/${vhost_name}"
lxc_run apache2ctl configtest
lxc_run systemctl reload apache2

if [[ "$DELETE_FILES" == "true" ]]; then
  lxc_run rm -rf -- "/home/hosting/${USERNAME}/${SUBDOMAIN}"
fi
