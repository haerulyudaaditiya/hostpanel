#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"

CONTAINER="${LXD_CONTAINER_NAME:-hosting-server}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE_FILE="${SCRIPT_DIR}/templates/apache-vhost.conf.tmpl"
DEFAULT_INDEX_TEMPLATE="${SCRIPT_DIR}/templates/default-index.html.tmpl"
MAINTENANCE_TEMPLATE="${SCRIPT_DIR}/templates/maintenance-503.html.tmpl"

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

validate_docroot_subpath() {
  local subpath="$1"
  [[ -z "$subpath" ]] && return 0
  [[ "$subpath" =~ ^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,63}$ ]] || err "invalid docroot subpath"
  [[ "$subpath" != *".."* && "$subpath" != *"//"* && "$subpath" != /* && "$subpath" != */ ]] || err "invalid docroot subpath"
  local IFS='/'
  local -a parts
  read -r -a parts <<< "$subpath"
  local seg
  for seg in "${parts[@]}"; do
    if [[ -z "$seg" || "$seg" == "." || "$seg" == ".." || "$seg" == .* ]]; then
      err "forbidden docroot subpath segment"
    fi
  done
}

validate_maintenance_mode() {
  case "$1" in
    on|off) ;;
    *) err "invalid maintenance mode: $1" ;;
  esac
}

lxc_run() {
  lxc exec -T -n "$CONTAINER" -- "$@"
}

lxc_pipe() {
  lxc exec -T "$CONTAINER" -- "$@"
}

usage_err() {
  err "usage: $0 <username> <subdomain> <base_domain> <php_version> [--php-only] [--docroot <subpath>] [--maintenance <on|off>]"
}

[[ $# -ge 4 ]] || usage_err
USERNAME="$1"
SUBDOMAIN="$2"
BASE_DOMAIN="$3"
PHP_VERSION="$4"
shift 4

PHP_ONLY=0
DOCROOT_SUBPATH=""
MAINTENANCE_MODE="off"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --php-only)
      PHP_ONLY=1
      shift
      ;;
    --docroot)
      [[ $# -ge 2 ]] || usage_err
      DOCROOT_SUBPATH="$2"
      shift 2
      ;;
    --maintenance)
      [[ $# -ge 2 ]] || usage_err
      MAINTENANCE_MODE="$2"
      shift 2
      ;;
    *)
      usage_err
      ;;
  esac
done

validate_container "$CONTAINER"
validate_username "$USERNAME"
validate_subdomain "$SUBDOMAIN"
validate_base_domain "$BASE_DOMAIN"
validate_php_version "$PHP_VERSION"
validate_docroot_subpath "$DOCROOT_SUBPATH"
validate_maintenance_mode "$MAINTENANCE_MODE"
[[ -f "$TEMPLATE_FILE" ]] || err "missing template: $TEMPLATE_FILE"
[[ -f "$DEFAULT_INDEX_TEMPLATE" ]] || err "missing template: $DEFAULT_INDEX_TEMPLATE"

DOCROOT_REL="public_html"
if [[ -n "$DOCROOT_SUBPATH" ]]; then
  DOCROOT_REL="public_html/${DOCROOT_SUBPATH}"
fi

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

lxc_pipe bash -euo pipefail -s -- "$USERNAME" "$SUBDOMAIN" "$DOCROOT_SUBPATH" <<'EOF'
user="$1"
sub="$2"
subpath="$3"
home_dir="/home/hosting/${user}"
site_dir="${home_dir}/${sub}"
pub_dir="${site_dir}/public_html"

for p in "$home_dir" "$site_dir" "$pub_dir"; do
  if [[ -L "$p" ]]; then
    echo "symlink detected at path: $p" >&2
    exit 1
  fi
  if [[ -e "$p" && ! -d "$p" ]]; then
    echo "path is not a directory: $p" >&2
    exit 1
  fi
done

if [[ -n "$subpath" ]]; then
  cur="$pub_dir"
  IFS='/' read -r -a segs <<< "$subpath"
  for seg in "${segs[@]}"; do
    cur="${cur}/${seg}"
    if [[ -L "$cur" ]]; then
      echo "symlink detected at docroot path: $cur" >&2
      exit 1
    fi
    if [[ -e "$cur" && ! -d "$cur" ]]; then
      echo "docroot path is not a directory: $cur" >&2
      exit 1
    fi
  done
fi
EOF

vhost_name="hp-${USERNAME}-${SUBDOMAIN}.conf"
vhost_conf="/etc/apache2/sites-available/${vhost_name}"
rendered_vhost="$(sed \
  -e "s|{{USERNAME}}|${USERNAME}|g" \
  -e "s|{{SUBDOMAIN}}|${SUBDOMAIN}|g" \
  -e "s|{{BASE_DOMAIN}}|${BASE_DOMAIN}|g" \
  -e "s|{{PHP_VERSION}}|${PHP_VERSION}|g" \
  -e "s|{{DOCROOT_REL}}|${DOCROOT_REL}|g" \
  "$TEMPLATE_FILE")"

{
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" == "{{MAINTENANCE_BLOCK}}" ]]; then
      if [[ "$MAINTENANCE_MODE" == "on" ]]; then
        if [[ -f "$MAINTENANCE_TEMPLATE" ]]; then
          lxc_pipe bash -euo pipefail -c '
            dir="/var/www/hostpanel-503"
            file="${dir}/index.html"
            [[ ! -L "$dir" ]] || { echo "maintenance dir cannot be a symlink" >&2; exit 1; }
            [[ ! -L "$file" ]] || { echo "maintenance file cannot be a symlink" >&2; exit 1; }
            mkdir -p "$dir"
            chown -h root:root "$dir"
            chmod 0755 "$dir"
            cat > "$file"
            chown -h root:root "$file"
            chmod 0644 "$file"
          ' < "$MAINTENANCE_TEMPLATE"
        fi
        cat <<'MAINT'
    <IfModule mod_headers.c>
        Header always set Retry-After "300"
    </IfModule>
    Alias /.hostpanel-503.html /var/www/hostpanel-503/index.html
    <Directory /var/www/hostpanel-503>
        Require all granted
    </Directory>
    ErrorDocument 503 /.hostpanel-503.html
    RewriteEngine On
    RewriteCond %{REQUEST_URI} !=/.hostpanel-503.html
    RewriteRule ^ - [R=503,L]
MAINT
      fi
    else
      printf '%s\n' "$line"
    fi
  done <<< "$rendered_vhost"
} | lxc_pipe bash -euo pipefail -c 'umask 0027; cat > "$1"; chown root:root "$1"; chmod 0640 "$1"' _ "$vhost_conf"

lxc_run a2ensite -q "$vhost_name"
lxc_run apache2ctl configtest
lxc_run systemctl reload apache2
