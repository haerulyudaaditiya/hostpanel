PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    price_idr INTEGER NOT NULL DEFAULT 0 CHECK (price_idr >= 0),
    max_domains INTEGER NOT NULL DEFAULT 2 CHECK (max_domains >= 1),
    max_databases INTEGER NOT NULL DEFAULT 2 CHECK (max_databases >= 1),
    disk_quota_mb INTEGER NOT NULL DEFAULT 150 CHECK (disk_quota_mb >= 10),
    max_upload_mb INTEGER NOT NULL DEFAULT 30 CHECK (max_upload_mb >= 1 AND max_upload_mb <= 95),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    username TEXT UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    google_sub TEXT UNIQUE,
    github_id TEXT,
    github_username TEXT NOT NULL DEFAULT '',
    github_token_enc TEXT NOT NULL DEFAULT '',
    github_scope TEXT NOT NULL DEFAULT '',
    github_connected_at DATETIME,
    github_installation_id INTEGER,
    github_installation_account TEXT NOT NULL DEFAULT '',
    email_verified_at TEXT,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
    status TEXT NOT NULL DEFAULT 'onboarding' CHECK (status IN ('onboarding', 'pending', 'active', 'suspended')),
    plan_id INTEGER REFERENCES plans(id) ON DELETE RESTRICT,
    token_version INTEGER NOT NULL DEFAULT 1,
    expires_at TEXT,
    expiry_reminded_at TEXT,
    disk_warning_sent_at TEXT NOT NULL DEFAULT '',
    suspend_reason TEXT CHECK (suspend_reason IN ('billing', 'admin')),
    php_display_errors INTEGER NOT NULL DEFAULT 0 CHECK (php_display_errors IN (0, 1)),
    php_memory_limit_mb INTEGER NOT NULL DEFAULT 128 CHECK (php_memory_limit_mb IN (64, 128, 256)),
    php_max_execution_time INTEGER NOT NULL DEFAULT 30 CHECK (php_max_execution_time IN (30, 60, 120)),
    totp_secret_enc TEXT NOT NULL DEFAULT '',
    totp_enabled INTEGER NOT NULL DEFAULT 0 CHECK (totp_enabled IN (0, 1)),
    totp_recovery_hashes TEXT NOT NULL DEFAULT '[]',
    totp_last_step INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS auth_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS domains (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subdomain TEXT NOT NULL UNIQUE,
    php_version TEXT NOT NULL DEFAULT '8.3',
    docroot_subpath TEXT NOT NULL DEFAULT '',
    maintenance_mode INTEGER NOT NULL DEFAULT 0 CHECK (maintenance_mode IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS client_databases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    db_name TEXT NOT NULL UNIQUE,
    db_user TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS client_backups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    filename TEXT NOT NULL UNIQUE,
    scope TEXT NOT NULL CHECK (scope IN ('full', 'files', 'databases')),
    size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
    files_count INTEGER NOT NULL DEFAULT 0 CHECK (files_count >= 0),
    databases_json TEXT NOT NULL DEFAULT '[]',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    ip_address TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_number TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id INTEGER NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
    type TEXT NOT NULL CHECK (type IN ('registration', 'renewal', 'upgrade')),
    months INTEGER NOT NULL CHECK (months IN (1, 3, 6)),
    amount_idr INTEGER NOT NULL CHECK (amount_idr > 0),
    bonus_days INTEGER NOT NULL DEFAULT 0 CHECK (bonus_days >= 0),
    status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'paid', 'cancelled', 'expired')),
    admin_note TEXT NOT NULL DEFAULT '',
    paid_at TEXT,
    approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_github_id ON users(github_id) WHERE github_id IS NOT NULL AND github_id != '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_github_installation_id ON users(github_installation_id) WHERE github_installation_id IS NOT NULL AND github_installation_id > 0;
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user_purpose ON auth_tokens(user_id, purpose);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_expires_at ON auth_tokens(expires_at);
CREATE INDEX IF NOT EXISTS idx_domains_user_id ON domains(user_id);
CREATE INDEX IF NOT EXISTS idx_client_databases_user_id ON client_databases(user_id);
CREATE INDEX IF NOT EXISTS idx_client_backups_user_created ON client_backups(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_target_user_created ON audit_logs(target_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_user_created ON audit_logs(actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created ON audit_logs(action, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_user_created ON invoices(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_status_created ON invoices(status, created_at DESC);

CREATE TABLE IF NOT EXISTS domain_git_configs (
    domain_id INTEGER PRIMARY KEY REFERENCES domains(id) ON DELETE CASCADE,
    repo_full_name TEXT NOT NULL,
    branch TEXT NOT NULL,
    auto_deploy INTEGER NOT NULL DEFAULT 0 CHECK (auto_deploy IN (0, 1)),
    post_deploy_preset TEXT NOT NULL DEFAULT 'none' CHECK (post_deploy_preset IN ('none', 'composer_install')),
    webhook_secret_enc TEXT NOT NULL DEFAULT '',
    last_commit_sha TEXT NOT NULL DEFAULT '',
    last_commit_message TEXT NOT NULL DEFAULT '',
    last_deploy_status TEXT NOT NULL DEFAULT '',
    last_deployed_at DATETIME,
    last_fail_email_at TEXT NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS git_deploy_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    domain_id INTEGER NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
    trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'webhook')),
    commit_sha TEXT NOT NULL DEFAULT '',
    commit_message TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
    output TEXT NOT NULL DEFAULT '',
    duration_ms INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_git_deploy_logs_domain_id ON git_deploy_logs(domain_id, id DESC);

CREATE TABLE IF NOT EXISTS cron_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    domain_id INTEGER NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    schedule TEXT NOT NULL,
    command_type TEXT NOT NULL CHECK (command_type IN ('laravel_schedule', 'ci4_spark', 'php_script')),
    command_target TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    last_run_at TEXT,
    last_status TEXT NOT NULL DEFAULT '' CHECK (last_status IN ('', 'ok', 'error', 'timeout')),
    last_exit_code INTEGER,
    last_duration_ms INTEGER,
    last_output TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_cron_jobs_user_id ON cron_jobs(user_id);
CREATE INDEX IF NOT EXISTS idx_cron_jobs_enabled ON cron_jobs(enabled);
