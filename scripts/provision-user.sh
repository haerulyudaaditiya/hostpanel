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

validate_display_errors() {
  case "$1" in
    on|off) ;;
    *) err "invalid display_errors value: $1" ;;
  esac
}

validate_memory_limit_mb() {
  case "$1" in
    64|128|256) ;;
    *) err "invalid memory_limit_mb value: $1" ;;
  esac
}

validate_max_execution_time() {
  case "$1" in
    30|60|120) ;;
    *) err "invalid max_execution_time value: $1" ;;
  esac
}

validate_upload_max_mb() {
  [[ "$1" =~ ^[0-9]+$ ]] || err "invalid upload_max_mb value: $1"
  if (( 10#$1 < 1 || 10#$1 > 95 )); then
    err "upload_max_mb must be between 1 and 95"
  fi
}

validate_db_name() {
  local db="$1"
  [[ "$db" =~ ^[a-z0-9_]{1,32}$ ]] || err "invalid database name"
  case "$db" in
    mysql|information_schema|performance_schema|sys|phpmyadmin|root|panel_admin|mariadb)
      err "reserved database name: $db"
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

validate_git_repo() {
  local repo="$1"
  [[ "$repo" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] || err "invalid git repository name"
  [[ "$repo" != *".."* ]] || err "invalid git repository name"
  local owner="${repo%%/*}"
  local name="${repo#*/}"
  [[ "$owner" != "." && "$owner" != ".." && "$owner" != -* ]] || err "invalid git repository owner"
  [[ "$name" != "." && "$name" != ".." && "$name" != -* ]] || err "invalid git repository name"
}

validate_git_branch() {
  local branch="$1"
  [[ "$branch" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$ ]] || err "invalid git branch name"
  [[ "$branch" != *".."* && "$branch" != *"//"* && "$branch" != *"@{"* && "$branch" != *"/."* && "$branch" != */ && "$branch" != *. && "$branch" != *.lock ]] || err "invalid git branch name"
}

validate_php_version() {
  case "$1" in
    8.2|8.3|8.4) ;;
    *) err "invalid php version: $1" ;;
  esac
}

validate_post_deploy_preset() {
  case "$1" in
    none|composer_install) ;;
    *) err "invalid post_deploy_preset: $1" ;;
  esac
}

validate_cron_command_type() {
  case "$1" in
    laravel_schedule|ci4_spark|php_script) ;;
    *) err "invalid cron command_type: $1" ;;
  esac
}

validate_cron_spark_target() {
  local target="$1"
  [[ "$target" =~ ^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,63}$ ]] || err "invalid ci4_spark command_target"
}

validate_cron_php_script_target() {
  local target="$1"
  [[ "$target" =~ ^[a-zA-Z0-9._/-]{1,160}\.php$ ]] || err "invalid php_script command_target"
  [[ "$target" != /* && "$target" != -* && "$target" != *".."* && "$target" != *"//"* && "$target" != .* && "$target" != *"/."* ]] || err "invalid php_script command_target"
}

validate_framework_action() {
  case "$1" in
    laravel_storage_link|laravel_optimize_clear|laravel_migrate|ci4_cache_clear|ci4_migrate) ;;
    *) err "invalid framework action: $1" ;;
  esac
}

render_php_pools() {
  local user="$1"
  local display_errors="$2"
  local memory_limit_mb="$3"
  local max_execution_time="$4"
  local upload_max_mb="$5"
  local post_max_mb=$(( 10#$upload_max_mb + 2 ))

  for ver in 8.2 8.3 8.4; do
    pool_conf="/etc/php/${ver}/fpm/pool.d/hp-${user}.conf"
    sed \
      -e "s/{{USERNAME}}/${user}/g" \
      -e "s/{{PHP_VERSION}}/${ver}/g" \
      -e "s/{{DISPLAY_ERRORS}}/${display_errors}/g" \
      -e "s/{{MEMORY_LIMIT_MB}}/${memory_limit_mb}/g" \
      -e "s/{{MAX_EXECUTION_TIME}}/${max_execution_time}/g" \
      -e "s/{{UPLOAD_MAX_MB}}/${upload_max_mb}/g" \
      -e "s/{{POST_MAX_MB}}/${post_max_mb}/g" \
      "$TEMPLATE_FILE" \
      | lxc_pipe bash -euo pipefail -c 'umask 0027; cat > "$1"; chown root:root "$1"; chmod 0640 "$1"' _ "$pool_conf"
    lxc_run "php-fpm${ver}" -t >/dev/null
    lxc_run systemctl reload "php${ver}-fpm"
  done
}

lxc_run() {
  lxc exec -T -n "$CONTAINER" -- "$@"
}

lxc_pipe() {
  lxc exec -T "$CONTAINER" -- "$@"
}

UPDATE_PHP_ONLY=0
DISPLAY_ERRORS="off"
MEMORY_LIMIT_MB="128"
MAX_EXECUTION_TIME="30"
UPLOAD_MAX_MB="64"

if [[ $# -eq 2 && "$1" == "--dump-db" ]]; then
  DB_NAME="$2"
  validate_container "$CONTAINER"
  validate_db_name "$DB_NAME"
  lxc_run bash -euo pipefail -c '
    db="$1"
    if command -v mariadb-dump >/dev/null 2>&1; then
      exec mariadb-dump --single-transaction --quick --hex-blob --no-tablespaces --skip-comments -- "$db"
    fi
    exec mysqldump --single-transaction --quick --hex-blob --no-tablespaces --skip-comments -- "$db"
  ' _ "$DB_NAME"
  exit 0
fi

if [[ $# -eq 2 && "$1" == "--restore-db" ]]; then
  DB_NAME="$2"
  validate_container "$CONTAINER"
  validate_db_name "$DB_NAME"
  exists="$(lxc_run bash -euo pipefail -c '
    db="$1"
    cli="mariadb"
    command -v mariadb >/dev/null 2>&1 || cli="mysql"
    "$cli" -N -B -e "SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = '\''${db}'\'';"
  ' _ "$DB_NAME" | tr -d "[:space:]")"
  [[ "$exists" == "1" ]] || err "database not found: $DB_NAME"
  lxc_pipe bash -euo pipefail -c '
    db="$1"
    cli="mariadb"
    command -v mariadb >/dev/null 2>&1 || cli="mysql"
    rst_user="hp_rst_$(od -An -tx1 -N8 /dev/urandom | tr -d " \n")"
    rst_pass="$(od -An -tx1 -N16 /dev/urandom | tr -d " \n")"
    escaped_db="${db//_/\\_}"
    tmp_cnf="$(mktemp /tmp/hp-restore.XXXXXX)"
    chmod 600 "$tmp_cnf"
    cleanup() {
      rm -f "$tmp_cnf"
      printf "DROP USER IF EXISTS '\''%s'\''@'\''localhost'\''; FLUSH PRIVILEGES;\n" "$rst_user" | "$cli" </dev/null >/dev/null 2>&1 || true
    }
    trap cleanup EXIT
    printf "[client]\nuser=%s\npassword=%s\nhost=localhost\n" "$rst_user" "$rst_pass" > "$tmp_cnf"
    printf "CREATE USER '\''%s'\''@'\''localhost'\'' IDENTIFIED BY '\''%s'\''; GRANT ALL PRIVILEGES ON \`%s\`.* TO '\''%s'\''@'\''localhost'\''; FLUSH PRIVILEGES;\n" \
      "$rst_user" "$rst_pass" "$escaped_db" "$rst_user" | "$cli"
    "$cli" --defaults-file="$tmp_cnf" --local-infile=0 --sandbox --one-database -- "$db"
  ' _ "$DB_NAME"
  exit 0
fi

if [[ ($# -eq 5 || $# -eq 6 || $# -eq 7) && "$1" == "--git-deploy" ]]; then
  USERNAME="$2"
  SUBDOMAIN="$3"
  REPO_FULL_NAME="$4"
  BRANCH="$5"
  PHP_VERSION="${6:-8.3}"
  POST_DEPLOY_PRESET="${7:-none}"
  validate_container "$CONTAINER"
  validate_username "$USERNAME"
  validate_subdomain "$SUBDOMAIN"
  validate_git_repo "$REPO_FULL_NAME"
  validate_git_branch "$BRANCH"
  validate_php_version "$PHP_VERSION"
  validate_post_deploy_preset "$POST_DEPLOY_PRESET"
  lxc_run id -u "$USERNAME" >/dev/null 2>&1 || err "user not found in container: $USERNAME"
  GH_TOKEN=""
  IFS= read -r GH_TOKEN || true
  if [[ -z "$GH_TOKEN" || ${#GH_TOKEN} -gt 512 ]]; then
    unset GH_TOKEN
    err "github token from stdin is missing or too long"
  fi
  if [[ "$GH_TOKEN" == *$'\r'* ]]; then
    unset GH_TOKEN
    err "github token contains forbidden carriage return"
  fi
  printf '%s\n' "$GH_TOKEN" | lxc_pipe bash -euo pipefail -c '
    user="$1"
    sub="$2"
    repo="$3"
    branch="$4"
    php_ver="$5"
    post_deploy_preset="$6"
    token=""
    IFS= read -r token || true
    if [[ -z "$token" ]]; then
      echo "missing github token" >&2
      exit 1
    fi
    home_dir="/home/hosting/${user}"
    site_dir="${home_dir}/${sub}"
    target_dir="${site_dir}/public_html"
    repo_url="https://github.com/${repo}.git"

    [[ -d "$home_dir" && ! -L "$home_dir" ]] || { echo "invalid home directory" >&2; exit 1; }
    [[ -d "$site_dir" && ! -L "$site_dir" ]] || { echo "invalid site directory" >&2; exit 1; }
    [[ ! -L "$target_dir" ]] || { echo "target directory cannot be a symlink" >&2; exit 1; }
    [[ ! -L "${target_dir}/.git" ]] || { echo ".git cannot be a symlink" >&2; exit 1; }
    mkdir -p "$target_dir"

    token_file="$(mktemp /tmp/hp-ghtok.XXXXXX)"
    askpass="$(mktemp /tmp/hp-askpass.XXXXXX)"
    clone_dir=""
    env_backup=""
    site_dir_locked=0
    restore_site_dir() {
      if [[ "${site_dir_locked:-0}" -eq 1 && -d "$site_dir" && ! -L "$site_dir" ]]; then
        chown -h "${user}:hostpanel" "$site_dir" || true
        chmod 2770 "$site_dir" || true
        setfacl -P -m "u:${user}:rwx,g:hostpanel:rwx,o::---" -d -m "u:${user}:rwx,g:hostpanel:rwx,o::---" "$site_dir" 2>/dev/null || true
        site_dir_locked=0
      fi
    }
    cleanup() {
      restore_site_dir
      rm -f "$token_file" "$askpass" "$env_backup"
      if [[ -n "$clone_dir" && -d "$clone_dir" ]]; then
        rm -rf "$clone_dir"
      fi
    }
    trap cleanup EXIT

    printf "%s" "$token" > "$token_file"
    unset token
    chown "${user}:${user}" "$token_file"
    chmod 0600 "$token_file"

    cat > "$askpass" <<ASKPASS
#!/bin/sh
case "\$1" in
  *Username*) echo "x-access-token" ;;
  *) cat "${token_file}" ;;
esac
ASKPASS
    chown "${user}:${user}" "$askpass"
    chmod 0700 "$askpass"

    run_git() {
      runuser -u "$user" -- env \
        GIT_TERMINAL_PROMPT=0 \
        GIT_CONFIG_NOSYSTEM=1 \
        GIT_CONFIG_GLOBAL=/dev/null \
        GIT_ASKPASS="$askpass" \
        timeout 120 git \
          -c core.symlinks=false \
          -c core.hooksPath=/dev/null \
          -c core.fsmonitor=false \
          -c core.sshCommand=/bin/false \
          -c credential.helper= \
          -c protocol.allow=never \
          -c protocol.https.allow=always \
          "$@"
    }

    if [[ ! -d "${target_dir}/.git" ]]; then
      clone_dir="$(mktemp -d /tmp/hp-gitdeploy.XXXXXX)"
      chown "${user}:${user}" "$clone_dir"
      chmod 0700 "$clone_dir"

      run_git clone --depth=1 --single-branch --branch "$branch" -- "$repo_url" "$clone_dir/repo"

      if runuser -u "$user" -- sh -c '\''test -f "$1" && test ! -L "$1"'\'' _ "${target_dir}/.env"; then
        env_backup="$(mktemp /tmp/hp-env.XXXXXX)"
        chmod 0600 "$env_backup"
        if ! runuser -u "$user" -- sh -c '\''test -f "$1" && test ! -L "$1" && exec cat -- "$1"'\'' _ "${target_dir}/.env" > "$env_backup"; then
          rm -f "$env_backup"
          env_backup=""
        fi
      fi

      find "$target_dir" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
      find "$clone_dir/repo" -mindepth 1 -maxdepth 1 -exec mv -- {} "$target_dir"/ \;

      if [[ -n "$env_backup" && -f "$env_backup" ]]; then
        rm -f "${target_dir}/.env"
        cp -P -p "$env_backup" "${target_dir}/.env"
        chown -h "${user}:hostpanel" "${target_dir}/.env"
        chmod 0640 "${target_dir}/.env"
      fi
    else
      [[ ! -L "${target_dir}/.git/config" ]] || { echo ".git/config cannot be a symlink" >&2; exit 1; }
      runuser -u "$user" -- sh -c '\''
        cfg="$1"
        repo_url="$2"
        cat > "$cfg" <<GITCFG
[core]
	repositoryformatversion = 0
	filemode = true
	bare = false
	logallrefupdates = false
	symlinks = false
[remote "origin"]
	url = ${repo_url}
	fetch = +refs/heads/*:refs/remotes/origin/*
GITCFG
      '\'' _ "${target_dir}/.git/config" "$repo_url"
      run_git -C "$target_dir" fetch --depth=1 origin "$branch"
      run_git -C "$target_dir" reset --hard FETCH_HEAD
      run_git -C "$target_dir" clean -fd -e .env
    fi

    if [[ "$post_deploy_preset" == "composer_install" ]]; then
      php_bin="/usr/bin/php${php_ver}"
      [[ -x /usr/local/bin/composer ]] || { echo "composer tidak ditemukan di /usr/local/bin/composer" >&2; exit 1; }
      [[ -x "$php_bin" ]] || { echo "binary PHP tidak ditemukan: ${php_bin}" >&2; exit 1; }
      if runuser -u "$user" -- sh -c '\''test -f "$1" && test ! -L "$1"'\'' _ "${target_dir}/composer.json"; then
        cache_parent="${home_dir}/.cache"
        composer_cache="${cache_parent}/composer"
        [[ ! -L "$cache_parent" ]] || { echo "invalid composer cache parent" >&2; exit 1; }
        [[ ! -L "$composer_cache" ]] || { echo "invalid composer cache directory" >&2; exit 1; }
        mkdir -p "$cache_parent"
        chown -h root:root "$cache_parent"
        chmod 0755 "$cache_parent"
        mkdir -p "$composer_cache"
        chown -h "${user}:${user}" "$composer_cache"
        chmod 0700 "$composer_cache"
        [[ -d "$composer_cache" && ! -L "$composer_cache" ]] || { echo "invalid composer cache directory" >&2; exit 1; }

        runuser -u "$user" -- env \
          HOME="$home_dir" \
          COMPOSER_HOME="$composer_cache" \
          COMPOSER_ALLOW_SUPERUSER=0 \
          COMPOSER_MEMORY_LIMIT=512M \
          COMPOSER_NO_INTERACTION=1 \
          COMPOSER_PROCESS_TIMEOUT=180 \
          timeout 180 "$php_bin" /usr/local/bin/composer install \
            --working-dir="$target_dir" \
            --no-dev \
            --prefer-dist \
            --optimize-autoloader \
            --no-interaction \
            --no-progress \
            --no-scripts
      else
        echo "composer.json tidak ditemukan, melewati composer install."
      fi
    fi

    [[ -d "$site_dir" && ! -L "$site_dir" ]] || { echo "invalid site directory" >&2; exit 1; }
    chown -h root:root "$site_dir"
    setfacl -b "$site_dir" 2>/dev/null || true
    chmod 0700 "$site_dir"
    site_dir_locked=1

    [[ -d "$target_dir" && ! -L "$target_dir" ]] || { echo "target directory cannot be a symlink" >&2; exit 1; }
    chown -Rh "${user}:hostpanel" "$target_dir"
    chmod 2770 "$target_dir"

    restore_site_dir

    runuser -u "$user" -- setfacl -R -P -m "u:${user}:rwX,g:hostpanel:rwX,o::---" "$target_dir" 2>/dev/null || true
    runuser -u "$user" -- setfacl -P -d -m "u:${user}:rwx,g:hostpanel:rwx,o::---" "$target_dir" 2>/dev/null || true

    sha="$(run_git -C "$target_dir" rev-parse --short HEAD)"
    msg="$(run_git -C "$target_dir" log -1 --pretty=%s)"
    printf "HP_COMMIT_SHA=%s\n" "$sha"
    printf "HP_COMMIT_MSG=%s\n" "$msg"
  ' _ "$USERNAME" "$SUBDOMAIN" "$REPO_FULL_NAME" "$BRANCH" "$PHP_VERSION" "$POST_DEPLOY_PRESET"
  unset GH_TOKEN
  exit 0
fi

if [[ ($# -eq 5 || $# -eq 6) && "$1" == "--run-cron" ]]; then
  USERNAME="$2"
  SUBDOMAIN="$3"
  PHP_VERSION="$4"
  COMMAND_TYPE="$5"
  COMMAND_TARGET="${6:-}"
  validate_container "$CONTAINER"
  validate_username "$USERNAME"
  validate_subdomain "$SUBDOMAIN"
  validate_php_version "$PHP_VERSION"
  validate_cron_command_type "$COMMAND_TYPE"
  case "$COMMAND_TYPE" in
    laravel_schedule)
      [[ -z "$COMMAND_TARGET" ]] || err "laravel_schedule must not have a command_target"
      ;;
    ci4_spark)
      validate_cron_spark_target "$COMMAND_TARGET"
      ;;
    php_script)
      validate_cron_php_script_target "$COMMAND_TARGET"
      ;;
  esac
  lxc_run id -u "$USERNAME" >/dev/null 2>&1 || err "user not found in container: $USERNAME"
  lxc_run bash -euo pipefail -c '
    user="$1"
    sub="$2"
    php_ver="$3"
    cmd_type="$4"
    cmd_target="$5"
    home_dir="/home/hosting/${user}"
    site_dir="${home_dir}/${sub}"
    pub_dir="${site_dir}/public_html"
    php_bin="/usr/bin/php${php_ver}"

    [[ -x "$php_bin" ]] || { echo "PHP binary not found: ${php_bin}" >&2; exit 1; }
    [[ -d "$home_dir" && ! -L "$home_dir" ]] || { echo "invalid home directory" >&2; exit 1; }
    [[ -d "$site_dir" && ! -L "$site_dir" ]] || { echo "invalid site directory" >&2; exit 1; }
    [[ -d "$pub_dir" && ! -L "$pub_dir" ]] || { echo "invalid public_html directory" >&2; exit 1; }

    pub_real="$(realpath -e -- "$pub_dir")"
    [[ "$pub_real" == "$pub_dir" ]] || { echo "public_html realpath mismatch" >&2; exit 1; }

    runuser -u "$user" -- env HOME="$home_dir" sh -eu -c '\''
      pub_real="$1"
      php_bin="$2"
      cmd_type="$3"
      cmd_target="$4"
      cd "$pub_real"
      case "$cmd_type" in
        laravel_schedule)
          resolved="$(realpath -e -- "${pub_real}/artisan")"
          [ -f "$resolved" ] || { echo "artisan file not found" >&2; exit 1; }
          case "$resolved" in
            "${pub_real}/"*) ;;
            *) echo "artisan path escapes public_html" >&2; exit 1 ;;
          esac
          exec timeout -k 5 60 "$php_bin" -d memory_limit=256M -d max_execution_time=55 -f "$resolved" -- schedule:run --no-interaction
          ;;
        ci4_spark)
          resolved="$(realpath -e -- "${pub_real}/spark")"
          [ -f "$resolved" ] || { echo "spark file not found" >&2; exit 1; }
          case "$resolved" in
            "${pub_real}/"*) ;;
            *) echo "spark path escapes public_html" >&2; exit 1 ;;
          esac
          exec timeout -k 5 60 "$php_bin" -d memory_limit=256M -d max_execution_time=55 -f "$resolved" -- "$cmd_target"
          ;;
        php_script)
          resolved="$(realpath -e -- "${pub_real}/${cmd_target}")"
          [ -f "$resolved" ] || { echo "php script not found" >&2; exit 1; }
          case "$resolved" in
            "${pub_real}/"*) ;;
            *) echo "php script path escapes public_html" >&2; exit 1 ;;
          esac
          exec timeout -k 5 60 "$php_bin" -d memory_limit=256M -d max_execution_time=55 -f "$resolved"
          ;;
        *)
          echo "unsupported command_type" >&2
          exit 1
          ;;
      esac
    '\'' _ "$pub_real" "$php_bin" "$cmd_type" "$cmd_target"
  ' _ "$USERNAME" "$SUBDOMAIN" "$PHP_VERSION" "$COMMAND_TYPE" "$COMMAND_TARGET"
  exit 0
fi

if [[ $# -eq 5 && "$1" == "--framework-action" ]]; then
  USERNAME="$2"
  SUBDOMAIN="$3"
  PHP_VERSION="$4"
  ACTION="$5"
  validate_container "$CONTAINER"
  validate_username "$USERNAME"
  validate_subdomain "$SUBDOMAIN"
  validate_php_version "$PHP_VERSION"
  validate_framework_action "$ACTION"
  lxc_run id -u "$USERNAME" >/dev/null 2>&1 || err "user not found in container: $USERNAME"
  lxc_run bash -euo pipefail -c '
    user="$1"
    sub="$2"
    php_ver="$3"
    action="$4"
    home_dir="/home/hosting/${user}"
    site_dir="${home_dir}/${sub}"
    pub_dir="${site_dir}/public_html"
    php_bin="/usr/bin/php${php_ver}"

    [[ -x "$php_bin" ]] || { echo "PHP binary not found: ${php_bin}" >&2; exit 1; }
    [[ -d "$home_dir" && ! -L "$home_dir" ]] || { echo "invalid home directory" >&2; exit 1; }
    [[ -d "$site_dir" && ! -L "$site_dir" ]] || { echo "invalid site directory" >&2; exit 1; }
    [[ -d "$pub_dir" && ! -L "$pub_dir" ]] || { echo "invalid public_html directory" >&2; exit 1; }

    pub_real="$(realpath -e -- "$pub_dir")"
    [[ "$pub_real" == "$pub_dir" ]] || { echo "public_html realpath mismatch" >&2; exit 1; }

    runuser -u "$user" -- env HOME="$home_dir" sh -eu -c '\''
      pub_real="$1"
      php_bin="$2"
      action="$3"
      cd "$pub_real"
      case "$action" in
        laravel_storage_link|laravel_optimize_clear|laravel_migrate)
          resolved="$(realpath -e -- "${pub_real}/artisan")"
          [ -f "$resolved" ] || { echo "artisan file not found" >&2; exit 1; }
          case "$resolved" in
            "${pub_real}/"*) ;;
            *) echo "artisan path escapes public_html" >&2; exit 1 ;;
          esac
          case "$action" in
            laravel_storage_link)
              exec timeout -k 5 60 "$php_bin" -d memory_limit=256M -d max_execution_time=55 -f "$resolved" -- storage:link --no-interaction
              ;;
            laravel_optimize_clear)
              exec timeout -k 5 60 "$php_bin" -d memory_limit=256M -d max_execution_time=55 -f "$resolved" -- optimize:clear --no-interaction
              ;;
            laravel_migrate)
              exec timeout -k 5 60 "$php_bin" -d memory_limit=256M -d max_execution_time=55 -f "$resolved" -- migrate --force --no-interaction
              ;;
          esac
          ;;
        ci4_cache_clear|ci4_migrate)
          resolved="$(realpath -e -- "${pub_real}/spark")"
          [ -f "$resolved" ] || { echo "spark file not found" >&2; exit 1; }
          case "$resolved" in
            "${pub_real}/"*) ;;
            *) echo "spark path escapes public_html" >&2; exit 1 ;;
          esac
          case "$action" in
            ci4_cache_clear)
              exec timeout -k 5 60 "$php_bin" -d memory_limit=256M -d max_execution_time=55 -f "$resolved" -- cache:clear
              ;;
            ci4_migrate)
              exec timeout -k 5 60 "$php_bin" -d memory_limit=256M -d max_execution_time=55 -f "$resolved" -- migrate
              ;;
          esac
          ;;
        *)
          echo "unsupported framework action" >&2
          exit 1
          ;;
      esac
    '\'' _ "$pub_real" "$php_bin" "$action"
  ' _ "$USERNAME" "$SUBDOMAIN" "$PHP_VERSION" "$ACTION"
  exit 0
fi

if [[ $# -eq 6 && "$1" == "--update-php-config" ]]; then
  UPDATE_PHP_ONLY=1
  USERNAME="$2"
  DISPLAY_ERRORS="$3"
  MEMORY_LIMIT_MB="$4"
  MAX_EXECUTION_TIME="$5"
  UPLOAD_MAX_MB="$6"
elif [[ $# -eq 1 ]]; then
  USERNAME="$1"
elif [[ $# -eq 5 ]]; then
  USERNAME="$1"
  DISPLAY_ERRORS="$2"
  MEMORY_LIMIT_MB="$3"
  MAX_EXECUTION_TIME="$4"
  UPLOAD_MAX_MB="$5"
else
  err "usage: $0 <username> [display_errors memory_limit_mb max_execution_time upload_max_mb] | $0 --update-php-config <username> <on|off> <64|128|256> <30|60|120> <1..95>"
fi

validate_container "$CONTAINER"
validate_username "$USERNAME"
validate_display_errors "$DISPLAY_ERRORS"
validate_memory_limit_mb "$MEMORY_LIMIT_MB"
validate_max_execution_time "$MAX_EXECUTION_TIME"
validate_upload_max_mb "$UPLOAD_MAX_MB"
[[ -f "$TEMPLATE_FILE" ]] || err "missing template: $TEMPLATE_FILE"

if [[ "$UPDATE_PHP_ONLY" -eq 1 ]]; then
  lxc_run id -u "$USERNAME" >/dev/null 2>&1 || err "user not found in container: $USERNAME"
  render_php_pools "$USERNAME" "$DISPLAY_ERRORS" "$MEMORY_LIMIT_MB" "$MAX_EXECUTION_TIME" "$UPLOAD_MAX_MB"
  exit 0
fi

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

render_php_pools "$USERNAME" "$DISPLAY_ERRORS" "$MEMORY_LIMIT_MB" "$MAX_EXECUTION_TIME" "$UPLOAD_MAX_MB"
