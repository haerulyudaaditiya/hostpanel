#!/usr/bin/env bash
set -euo pipefail

CONTAINER="${LXD_CONTAINER_NAME:-hosting-server}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE_FILE="${SCRIPT_DIR}/templates/apache-vhost.conf.tmpl"
DEFAULT_INDEX_TEMPLATE="${SCRIPT_DIR}/templates/default-index.html.tmpl"

err() {
  echo "add-vhost.sh: $*" >&2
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
    www|pma|phpmyadmin|admin|panel|api|mail|ftp|sftp)
      err "reserved subdomain: $sub"
      ;;
  esac
}

validate_base_domain() {
  [[ "$1" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$ ]] || err "invalid base domain"
}

validate_php_version() {
  case "$1" in
    8.2|8.3|8.4) ;;
    *) err "unsupported PHP version: $1" ;;
  esac
}

lxc_run() {
  lxc exec -T -n "$CONTAINER" -- "$@"
}

lxc_pipe() {
  lxc exec -T "$CONTAINER" -- "$@"
}

[[ $# -eq 4 ]] || err "usage: $0 <username> <subdomain> <base_domain> <php_version>"
USERNAME="$1"
SUBDOMAIN="$2"
BASE_DOMAIN="$3"
PHP_VERSION="$4"

validate_container "$CONTAINER"
validate_username "$USERNAME"
validate_subdomain "$SUBDOMAIN"
validate_base_domain "$BASE_DOMAIN"
validate_php_version "$PHP_VERSION"
[[ -f "$TEMPLATE_FILE" ]] || err "missing template: $TEMPLATE_FILE"
[[ -f "$DEFAULT_INDEX_TEMPLATE" ]] || err "missing template: $DEFAULT_INDEX_TEMPLATE"

lxc_run id -u "$USERNAME" >/dev/null 2>&1 || err "user not found in container: $USERNAME"

lxc_pipe bash -euo pipefail -s -- "$USERNAME" "$SUBDOMAIN" <<'EOF'
user="$1"
sub="$2"
site_dir="/home/hosting/${user}/${sub}"
doc_root="${site_dir}/public_html"

mkdir -p "$doc_root"
chown "${user}:hostpanel" "$site_dir" "$doc_root"
chmod 2770 "$site_dir" "$doc_root"
setfacl -m "u:${user}:rwx,g:hostpanel:rwx,o::---" -d -m "u:${user}:rwx,g:hostpanel:rwx,o::---" "$site_dir" "$doc_root"
EOF

doc_root="/home/hosting/${USERNAME}/${SUBDOMAIN}/public_html"
if ! lxc_run test -f "${doc_root}/index.html" && ! lxc_run test -f "${doc_root}/index.php"; then
  sed \
    -e "s|{{DOMAIN}}|${SUBDOMAIN}.${BASE_DOMAIN}|g" \
    -e "s|{{BASE_DOMAIN}}|${BASE_DOMAIN}|g" \
    "$DEFAULT_INDEX_TEMPLATE" \
    | lxc_pipe tee "${doc_root}/index.html" >/dev/null
  lxc_run chown "${USERNAME}:hostpanel" "${doc_root}/index.html"
  lxc_run chmod 0660 "${doc_root}/index.html"
fi

vhost_name="hp-${USERNAME}-${SUBDOMAIN}.conf"
vhost_conf="/etc/apache2/sites-available/${vhost_name}"
sed \
  -e "s/{{USERNAME}}/${USERNAME}/g" \
  -e "s/{{SUBDOMAIN}}/${SUBDOMAIN}/g" \
  -e "s/{{BASE_DOMAIN}}/${BASE_DOMAIN}/g" \
  -e "s/{{PHP_VERSION}}/${PHP_VERSION}/g" \
  "$TEMPLATE_FILE" \
  | lxc_pipe tee "$vhost_conf" >/dev/null

lxc_run chmod 0644 "$vhost_conf"
lxc_run a2ensite -q "$vhost_name"
lxc_run apache2ctl configtest
lxc_run systemctl reload apache2
