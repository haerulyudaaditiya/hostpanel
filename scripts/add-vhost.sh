#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"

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
    www|pma|phpmyadmin|admin|panel|api|mail|ftp|sftp|terminal)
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

PHP_ONLY=0
if [[ $# -eq 5 && "$5" == "--php-only" ]]; then
  PHP_ONLY=1
elif [[ $# -ne 4 ]]; then
  err "usage: $0 <username> <subdomain> <base_domain> <php_version> [--php-only]"
fi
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

if [[ "$PHP_ONLY" -eq 0 ]]; then
  lxc_pipe bash -euo pipefail -s -- "$USERNAME" "$SUBDOMAIN" <<'EOF'
user="$1"
sub="$2"
home_dir="/home/hosting/${user}"
logs_dir="${home_dir}/.logs"
access_log="${logs_dir}/${sub}-access.log"
site_dir="${home_dir}/${sub}"
doc_root="${site_dir}/public_html"

[[ ! -L "$home_dir" ]] || { echo "home directory cannot be a symlink: $home_dir" >&2; exit 1; }
[[ ! -L "$logs_dir" ]] || { echo "logs directory cannot be a symlink: $logs_dir" >&2; exit 1; }
if [[ ! -d "$logs_dir" ]]; then
  mkdir -p "$logs_dir"
  chown -h root:hostpanel "$logs_dir"
  chmod 0750 "$logs_dir"
  setfacl -m "u:${user}:rx" "$logs_dir"
fi
if [[ -L "$access_log" || ( -e "$access_log" && ! -f "$access_log" ) ]]; then
  echo "invalid access log path: $access_log" >&2
  exit 1
fi
if [[ ! -f "$access_log" ]]; then
  ( umask 0027; : > "$access_log" )
  chown -h root:hostpanel "$access_log"
  chmod 0640 "$access_log"
fi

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

if [[ -L "$site_dir" || ( -e "$site_dir" && ! -d "$site_dir" ) ]]; then
  echo "invalid site directory: $site_dir" >&2
  exit 1
fi
if [[ ! -d "$site_dir" ]]; then
  mkdir -p "$site_dir"
fi
[[ ! -L "$site_dir" && -d "$site_dir" ]] || { echo "invalid site directory after mkdir: $site_dir" >&2; exit 1; }

# Lock site_dir before touching doc_root to prevent user symlink TOCTOU.
chown -h root:root "$site_dir"
setfacl -b "$site_dir"
chmod 0700 "$site_dir"

if [[ -L "$doc_root" || ( -e "$doc_root" && ! -d "$doc_root" ) ]]; then
  echo "invalid document root: $doc_root" >&2
  exit 1
fi
if [[ ! -d "$doc_root" ]]; then
  mkdir -p "$doc_root"
fi
[[ ! -L "$doc_root" && -d "$doc_root" ]] || { echo "symlink detected after mkdir" >&2; exit 1; }
chown -h "${user}:hostpanel" "$doc_root"
chmod 2770 "$doc_root"
setfacl -m "u:${user}:rwx,g:hostpanel:rwx,o::---" -d -m "u:${user}:rwx,g:hostpanel:rwx,o::---" "$doc_root"

chown -h "${user}:hostpanel" "$site_dir"
chmod 2770 "$site_dir"
setfacl -m "u:${user}:rwx,g:hostpanel:rwx,o::---" -d -m "u:${user}:rwx,g:hostpanel:rwx,o::---" "$site_dir"
EOF

  doc_root="/home/hosting/${USERNAME}/${SUBDOMAIN}/public_html"
  if lxc_run test -L "${doc_root}/index.html" || lxc_run test -L "${doc_root}/index.php"; then
    err "symlink detected at default index path"
  fi
  if ! lxc_run test -e "${doc_root}/index.html" && ! lxc_run test -e "${doc_root}/index.php"; then
    sed \
      -e "s|{{DOMAIN}}|${SUBDOMAIN}.${BASE_DOMAIN}|g" \
      -e "s|{{BASE_DOMAIN}}|${BASE_DOMAIN}|g" \
      "$DEFAULT_INDEX_TEMPLATE" \
      | lxc_pipe runuser -u "$USERNAME" -- bash -euo pipefail -c 'set -C; umask 0007; target="$1"; [[ ! -L "$target" ]] || exit 1; cat > "$target"' _ "${doc_root}/index.html"
  fi
fi

vhost_name="hp-${USERNAME}-${SUBDOMAIN}.conf"
vhost_conf="/etc/apache2/sites-available/${vhost_name}"
sed \
  -e "s/{{USERNAME}}/${USERNAME}/g" \
  -e "s/{{SUBDOMAIN}}/${SUBDOMAIN}/g" \
  -e "s/{{BASE_DOMAIN}}/${BASE_DOMAIN}/g" \
  -e "s/{{PHP_VERSION}}/${PHP_VERSION}/g" \
  "$TEMPLATE_FILE" \
  | lxc_pipe bash -euo pipefail -c 'umask 0027; cat > "$1"; chown root:root "$1"; chmod 0640 "$1"' _ "$vhost_conf"

lxc_run a2ensite -q "$vhost_name"
lxc_run apache2ctl configtest
lxc_run systemctl reload apache2
