#!/usr/bin/env bash
set -euo pipefail

export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/snap/bin"

CONTAINER="${LXD_CONTAINER_NAME:-hosting-server}"

err() {
  echo "system-health.sh: $*" >&2
  exit 1
}

validate_container() {
  [[ "$1" =~ ^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$ ]] || err "invalid container name"
}

validate_container "$CONTAINER"

if [[ $# -eq 2 && "$1" == "--php-extensions" ]]; then
  php_ver="$2"
  case "$php_ver" in
    8.2|8.3|8.4) ;;
    *) err "unsupported PHP version: $php_ver" ;;
  esac
  lxc exec -T -n "$CONTAINER" -- "php${php_ver}" -m | awk 'NF && $0 !~ /^\[/'
  exit 0
fi

[[ $# -eq 0 ]] || err "usage: $0 [--php-extensions <8.2|8.3|8.4>]"

raw_state="$(lxc list "^${CONTAINER}$" --format csv -c s 2>/dev/null || true)"
trimmed_state="$(printf '%s' "$raw_state" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"

case "$trimmed_state" in
  running)
    echo "container=running"
    ;;
  stopped)
    echo "container=stopped"
    exit 0
    ;;
  "")
    echo "container=unreachable"
    exit 0
    ;;
  *)
    echo "container=${trimmed_state}"
    exit 0
    ;;
esac

lxc exec -T "$CONTAINER" -- bash -s <<'EOF' || true
set -u

disk_line="$(df -B1 --output=size,used,avail / 2>/dev/null | tail -n 1 | xargs || true)"
if [[ -n "$disk_line" ]]; then
  echo "disk_root=${disk_line}"
fi

now_epoch="$(date +%s 2>/dev/null || echo 0)"

php_units="$(systemctl list-unit-files --type=service --no-legend 'php*-fpm.service' 2>/dev/null | awk '{print $1}' | sed 's/\.service$//' | sort -V || true)"
if [[ -z "$php_units" ]]; then
  php_units="php8.2-fpm
php8.3-fpm
php8.4-fpm"
fi

db_unit="mariadb"
db_load="$(systemctl show -p LoadState --value mariadb 2>/dev/null || true)"
if [[ "$db_load" == "not-found" || -z "$db_load" ]]; then
  mysql_load="$(systemctl show -p LoadState --value mysql 2>/dev/null || true)"
  if [[ "$mysql_load" != "not-found" && -n "$mysql_load" ]]; then
    db_unit="mysql"
  fi
fi

units=("apache2")
while IFS= read -r unit; do
  [[ -n "$unit" ]] && units+=("$unit")
done <<< "$php_units"
units+=("$db_unit" "ssh")

for unit in "${units[@]}"; do
  active_state="unknown"
  sub_state="unknown"
  svc_uptime=0

  props="$(TZ=UTC systemctl show -p ActiveState -p SubState -p ActiveEnterTimestamp "$unit" 2>/dev/null || true)"
  if [[ -n "$props" ]]; then
    a_val="$(printf '%s\n' "$props" | awk -F= '$1=="ActiveState"{print $2}')"
    s_val="$(printf '%s\n' "$props" | awk -F= '$1=="SubState"{print $2}')"
    ts_val="$(printf '%s\n' "$props" | awk -F= '$1=="ActiveEnterTimestamp"{print $2}')"

    [[ -n "$a_val" ]] && active_state="$a_val"
    [[ -n "$s_val" ]] && sub_state="$s_val"

    if [[ "$active_state" == "active" && -n "$ts_val" ]]; then
      start_epoch="$(date -u -d "$ts_val" +%s 2>/dev/null || echo 0)"
      if [[ "$start_epoch" =~ ^[0-9]+$ && "$start_epoch" -gt 0 && "$now_epoch" =~ ^[0-9]+$ && "$now_epoch" -ge "$start_epoch" ]]; then
        svc_uptime=$(( now_epoch - start_epoch ))
      fi
    fi
  fi

  echo "service|${unit}|${active_state}|${sub_state}|${svc_uptime}"
done
EOF
