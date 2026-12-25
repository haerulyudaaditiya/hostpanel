package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"hostpanel/db"

	_ "modernc.org/sqlite"
)

type Store struct {
	db   *sql.DB
	path string
}

func Open(ctx context.Context, sqlitePath string) (*Store, error) {
	if strings.TrimSpace(sqlitePath) == "" {
		return nil, errors.New("sqlite path must not be empty")
	}

	if sqlitePath != ":memory:" && !strings.HasPrefix(sqlitePath, "file::memory:") {
		dir := filepath.Dir(sqlitePath)
		if err := os.MkdirAll(dir, 0o750); err != nil {
			return nil, fmt.Errorf("create sqlite directory %s: %w", dir, err)
		}
	}

	sqlDB, err := sql.Open("sqlite", sqlitePath)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}

	sqlDB.SetMaxOpenConns(1)

	pragmas := []string{
		"PRAGMA foreign_keys = ON;",
		"PRAGMA journal_mode = WAL;",
		"PRAGMA busy_timeout = 5000;",
	}
	for _, p := range pragmas {
		if _, err := sqlDB.ExecContext(ctx, p); err != nil {
			if closeErr := sqlDB.Close(); closeErr != nil {
				return nil, fmt.Errorf("exec %q: %w (close: %v)", p, err, closeErr)
			}
			return nil, fmt.Errorf("exec %q: %w", p, err)
		}
	}

	if err := sqlDB.PingContext(ctx); err != nil {
		if closeErr := sqlDB.Close(); closeErr != nil {
			return nil, fmt.Errorf("ping sqlite: %w (close: %v)", err, closeErr)
		}
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}

	return &Store{db: sqlDB, path: sqlitePath}, nil
}

func (s *Store) Path() string {
	return s.path
}

func (s *Store) Ping(ctx context.Context) error {
	return s.db.PingContext(ctx)
}

func (s *Store) Close() error {
	if s.db == nil {
		return nil
	}
	return s.db.Close()
}

func (s *Store) DB() *sql.DB {
	return s.db
}

const currentSchemaVersion = 13

func (s *Store) Migrate(ctx context.Context) error {
	var userVersion int
	if err := s.db.QueryRowContext(ctx, `PRAGMA user_version;`).Scan(&userVersion); err != nil {
		return fmt.Errorf("read schema user_version: %w", err)
	}
	if userVersion >= currentSchemaVersion {
		return nil
	}

	var usersTable string
	err := s.db.QueryRowContext(ctx, `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'`).Scan(&usersTable)
	usersExists := err == nil
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("check users table existence: %w", err)
	}

	if !usersExists {
		if _, err := s.db.ExecContext(ctx, db.SchemaSQL); err != nil {
			return fmt.Errorf("apply schema migration: %w", err)
		}
		if _, err := s.db.ExecContext(ctx, fmt.Sprintf(`PRAGMA user_version = %d;`, currentSchemaVersion)); err != nil {
			return fmt.Errorf("set schema user_version: %w", err)
		}
		return nil
	}

	if userVersion < 2 {
		if err := s.migrateV1ToV2(ctx); err != nil {
			return err
		}
	}
	if userVersion < 3 {
		if err := s.migrateV2ToV3(ctx); err != nil {
			return err
		}
	}
	if userVersion < 4 {
		if err := s.migrateV3ToV4(ctx); err != nil {
			return err
		}
	}
	if userVersion < 5 {
		if err := s.migrateV4ToV5(ctx); err != nil {
			return err
		}
	}
	if userVersion < 6 {
		if err := s.migrateV5ToV6(ctx); err != nil {
			return err
		}
	}
	if userVersion < 7 {
		if err := s.migrateV6ToV7(ctx); err != nil {
			return err
		}
	}
	if userVersion < 8 {
		if err := s.migrateV7ToV8(ctx); err != nil {
			return err
		}
	}
	if userVersion < 9 {
		if err := s.migrateV8ToV9(ctx); err != nil {
			return err
		}
	}
	if userVersion < 10 {
		if err := s.migrateV9ToV10(ctx); err != nil {
			return err
		}
	}
	if userVersion < 11 {
		if err := s.migrateV10ToV11(ctx); err != nil {
			return err
		}
	}
	if userVersion < 12 {
		if err := s.migrateV11ToV12(ctx); err != nil {
			return err
		}
	}
	if userVersion < 13 {
		if err := s.migrateV12ToV13(ctx); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) migrateV1ToV2(ctx context.Context) (retErr error) {
	conn, err := s.db.Conn(ctx)
	if err != nil {
		return fmt.Errorf("acquire sqlite conn for v2 migration: %w", err)
	}
	defer func() {
		if closeErr := conn.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close migration conn: %w", closeErr)
		}
	}()

	if _, err := conn.ExecContext(ctx, `PRAGMA foreign_keys = OFF;`); err != nil {
		return fmt.Errorf("disable foreign_keys for v2 migration: %w", err)
	}
	defer func() {
		if _, fkErr := conn.ExecContext(context.Background(), `PRAGMA foreign_keys = ON;`); fkErr != nil && retErr == nil {
			retErr = fmt.Errorf("re-enable foreign_keys after v2 migration: %w", fkErr)
		}
	}()

	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin v2 migration tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback v2 migration tx: %w", rbErr)
		}
	}()

	stmts := []string{
		`CREATE TABLE users_v2 (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			username TEXT UNIQUE,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT,
			google_sub TEXT UNIQUE,
			email_verified_at TEXT,
			role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
			status TEXT NOT NULL DEFAULT 'onboarding' CHECK (status IN ('onboarding', 'pending', 'active', 'suspended')),
			plan_id INTEGER REFERENCES plans(id) ON DELETE RESTRICT,
			token_version INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`INSERT INTO users_v2 (id, name, username, email, password_hash, google_sub, email_verified_at, role, status, plan_id, token_version, created_at, updated_at)
		 SELECT id, name, NULLIF(username, ''), email, NULLIF(password_hash, ''), NULL,
		        CASE WHEN role = 'admin' OR status = 'active' THEN datetime('now') ELSE NULL END,
		        role, status, plan_id, token_version, created_at, updated_at
		 FROM users`,
		`DROP TABLE users`,
		`ALTER TABLE users_v2 RENAME TO users`,
		`CREATE INDEX IF NOT EXISTS idx_users_status ON users(status)`,
		`CREATE TABLE IF NOT EXISTS auth_tokens (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
			token_hash TEXT NOT NULL UNIQUE,
			expires_at TEXT NOT NULL,
			used_at TEXT,
			created_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE INDEX IF NOT EXISTS idx_auth_tokens_user_purpose ON auth_tokens(user_id, purpose)`,
		`CREATE INDEX IF NOT EXISTS idx_auth_tokens_expires_at ON auth_tokens(expires_at)`,
		`PRAGMA user_version = 2`,
	}

	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("v2 migration stmt failed: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit v2 migration tx: %w", err)
	}

	if _, err := conn.ExecContext(ctx, `PRAGMA foreign_keys = ON;`); err != nil {
		return fmt.Errorf("re-enable foreign_keys before check: %w", err)
	}
	rows, err := conn.QueryContext(ctx, `PRAGMA foreign_key_check;`)
	if err != nil {
		return fmt.Errorf("foreign_key_check after v2 migration: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close foreign_key_check rows: %w", closeErr)
		}
	}()
	if rows.Next() {
		return errors.New("foreign_key_check failed after v2 migration")
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("iterate foreign_key_check rows: %w", err)
	}
	return nil
}

func (s *Store) migrateV2ToV3(ctx context.Context) (retErr error) {
	if _, err := s.db.ExecContext(ctx, `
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
		)`); err != nil {
		return fmt.Errorf("ensure audit_logs table in v3 migration: %w", err)
	}

	hasTargetCol, err := s.hasColumn(ctx, "audit_logs", "target_user_id")
	if err != nil {
		return err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin v3 migration tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback v3 migration tx: %w", rbErr)
		}
	}()

	if !hasTargetCol {
		if _, err := tx.ExecContext(ctx, `ALTER TABLE audit_logs ADD COLUMN target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL`); err != nil {
			return fmt.Errorf("add target_user_id to audit_logs: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `
			UPDATE audit_logs
			SET target_user_id = CAST(target_id AS INTEGER)
			WHERE target_user_id IS NULL
			  AND target_type = 'user'
			  AND target_id GLOB '[0-9]*'
			  AND CAST(target_id AS INTEGER) IN (SELECT id FROM users)`); err != nil {
			return fmt.Errorf("backfill audit_logs target_user_id: %w", err)
		}
	}

	indexStmts := []string{
		`CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_audit_logs_target_user_created ON audit_logs(target_user_id, created_at DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_user_created ON audit_logs(actor_user_id, created_at DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created ON audit_logs(action, created_at DESC)`,
		`PRAGMA user_version = 3`,
	}
	for _, stmt := range indexStmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("v3 migration stmt failed: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit v3 migration tx: %w", err)
	}
	return nil
}

func (s *Store) migrateV3ToV4(ctx context.Context) (retErr error) {
	hasExpiresAt, err := s.hasColumn(ctx, "users", "expires_at")
	if err != nil {
		return err
	}
	hasRemindedAt, err := s.hasColumn(ctx, "users", "expiry_reminded_at")
	if err != nil {
		return err
	}
	hasSuspendReason, err := s.hasColumn(ctx, "users", "suspend_reason")
	if err != nil {
		return err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin v4 migration tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback v4 migration tx: %w", rbErr)
		}
	}()

	var stmts []string
	if !hasExpiresAt {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN expires_at TEXT`)
	}
	if !hasRemindedAt {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN expiry_reminded_at TEXT`)
	}
	if !hasSuspendReason {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN suspend_reason TEXT CHECK (suspend_reason IN ('billing', 'admin'))`)
	}

	stmts = append(stmts,
		`CREATE TABLE IF NOT EXISTS invoices (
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
		)`,
		`CREATE INDEX IF NOT EXISTS idx_invoices_user_created ON invoices(user_id, created_at DESC)`,
		`CREATE INDEX IF NOT EXISTS idx_invoices_status_created ON invoices(status, created_at DESC)`,
		`PRAGMA user_version = 4`,
	)

	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("v4 migration stmt failed: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit v4 migration tx: %w", err)
	}
	return nil
}

func (s *Store) migrateV4ToV5(ctx context.Context) (retErr error) {
	if _, err := s.db.ExecContext(ctx, `
		CREATE TABLE IF NOT EXISTS domains (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			subdomain TEXT NOT NULL UNIQUE,
			php_version TEXT NOT NULL DEFAULT '8.3',
			docroot_subpath TEXT NOT NULL DEFAULT '',
			maintenance_mode INTEGER NOT NULL DEFAULT 0 CHECK (maintenance_mode IN (0, 1)),
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`); err != nil {
		return fmt.Errorf("ensure domains table in v5 migration: %w", err)
	}

	hasDocroot, err := s.hasColumn(ctx, "domains", "docroot_subpath")
	if err != nil {
		return err
	}
	hasMaintenance, err := s.hasColumn(ctx, "domains", "maintenance_mode")
	if err != nil {
		return err
	}
	hasDisplayErrors, err := s.hasColumn(ctx, "users", "php_display_errors")
	if err != nil {
		return err
	}
	hasMemoryLimit, err := s.hasColumn(ctx, "users", "php_memory_limit_mb")
	if err != nil {
		return err
	}
	hasMaxExecTime, err := s.hasColumn(ctx, "users", "php_max_execution_time")
	if err != nil {
		return err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin v5 migration tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback v5 migration tx: %w", rbErr)
		}
	}()

	var stmts []string
	if !hasDocroot {
		stmts = append(stmts, `ALTER TABLE domains ADD COLUMN docroot_subpath TEXT NOT NULL DEFAULT ''`)
	}
	if !hasMaintenance {
		stmts = append(stmts, `ALTER TABLE domains ADD COLUMN maintenance_mode INTEGER NOT NULL DEFAULT 0 CHECK (maintenance_mode IN (0, 1))`)
	}
	if !hasDisplayErrors {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN php_display_errors INTEGER NOT NULL DEFAULT 0 CHECK (php_display_errors IN (0, 1))`)
	}
	if !hasMemoryLimit {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN php_memory_limit_mb INTEGER NOT NULL DEFAULT 128 CHECK (php_memory_limit_mb IN (64, 128, 256))`)
	}
	if !hasMaxExecTime {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN php_max_execution_time INTEGER NOT NULL DEFAULT 30 CHECK (php_max_execution_time IN (30, 60, 120))`)
	}
	stmts = append(stmts, `PRAGMA user_version = 5`)

	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("v5 migration stmt failed: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit v5 migration tx: %w", err)
	}
	return nil
}

func (s *Store) migrateV5ToV6(ctx context.Context) (retErr error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin v6 migration tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback v6 migration tx: %w", rbErr)
		}
	}()

	stmts := []string{
		`CREATE TABLE IF NOT EXISTS client_backups (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			filename TEXT NOT NULL UNIQUE,
			scope TEXT NOT NULL CHECK (scope IN ('full', 'files', 'databases')),
			size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
			files_count INTEGER NOT NULL DEFAULT 0 CHECK (files_count >= 0),
			databases_json TEXT NOT NULL DEFAULT '[]',
			note TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE INDEX IF NOT EXISTS idx_client_backups_user_created ON client_backups(user_id, created_at DESC)`,
		`PRAGMA user_version = 6`,
	}
	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("v6 migration stmt failed: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit v6 migration tx: %w", err)
	}
	return nil
}

func (s *Store) migrateV6ToV7(ctx context.Context) (retErr error) {
	hasSecret, err := s.hasColumn(ctx, "users", "totp_secret_enc")
	if err != nil {
		return err
	}
	hasEnabled, err := s.hasColumn(ctx, "users", "totp_enabled")
	if err != nil {
		return err
	}
	hasRecovery, err := s.hasColumn(ctx, "users", "totp_recovery_hashes")
	if err != nil {
		return err
	}
	hasLastStep, err := s.hasColumn(ctx, "users", "totp_last_step")
	if err != nil {
		return err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin v7 migration tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback v7 migration tx: %w", rbErr)
		}
	}()

	var stmts []string
	if !hasSecret {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN totp_secret_enc TEXT NOT NULL DEFAULT ''`)
	}
	if !hasEnabled {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0 CHECK (totp_enabled IN (0, 1))`)
	}
	if !hasRecovery {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN totp_recovery_hashes TEXT NOT NULL DEFAULT '[]'`)
	}
	if !hasLastStep {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN totp_last_step INTEGER NOT NULL DEFAULT 0`)
	}
	stmts = append(stmts, `PRAGMA user_version = 7`)

	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("v7 migration stmt failed: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit v7 migration tx: %w", err)
	}
	return nil
}

func (s *Store) migrateV7ToV8(ctx context.Context) (retErr error) {
	hasGitHubID, err := s.hasColumn(ctx, "users", "github_id")
	if err != nil {
		return err
	}
	hasGitHubUsername, err := s.hasColumn(ctx, "users", "github_username")
	if err != nil {
		return err
	}
	hasGitHubTokenEnc, err := s.hasColumn(ctx, "users", "github_token_enc")
	if err != nil {
		return err
	}
	hasGitHubScope, err := s.hasColumn(ctx, "users", "github_scope")
	if err != nil {
		return err
	}
	hasGitHubConnectedAt, err := s.hasColumn(ctx, "users", "github_connected_at")
	if err != nil {
		return err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin v8 migration tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback v8 migration tx: %w", rbErr)
		}
	}()

	var stmts []string
	if !hasGitHubID {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN github_id TEXT`)
	}
	if !hasGitHubUsername {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN github_username TEXT NOT NULL DEFAULT ''`)
	}
	if !hasGitHubTokenEnc {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN github_token_enc TEXT NOT NULL DEFAULT ''`)
	}
	if !hasGitHubScope {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN github_scope TEXT NOT NULL DEFAULT ''`)
	}
	if !hasGitHubConnectedAt {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN github_connected_at DATETIME`)
	}
	stmts = append(stmts,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_github_id ON users(github_id) WHERE github_id IS NOT NULL AND github_id != ''`,
		`PRAGMA user_version = 8`,
	)

	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("v8 migration stmt failed: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit v8 migration tx: %w", err)
	}
	return nil
}

func (s *Store) migrateV8ToV9(ctx context.Context) (retErr error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin v9 migration tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback v9 migration tx: %w", rbErr)
		}
	}()

	stmts := []string{
		`CREATE TABLE IF NOT EXISTS domain_git_configs (
			domain_id INTEGER PRIMARY KEY REFERENCES domains(id) ON DELETE CASCADE,
			repo_full_name TEXT NOT NULL,
			branch TEXT NOT NULL,
			auto_deploy INTEGER NOT NULL DEFAULT 0 CHECK (auto_deploy IN (0, 1)),
			webhook_secret_enc TEXT NOT NULL DEFAULT '',
			last_commit_sha TEXT NOT NULL DEFAULT '',
			last_commit_message TEXT NOT NULL DEFAULT '',
			last_deploy_status TEXT NOT NULL DEFAULT '',
			last_deployed_at DATETIME,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS git_deploy_logs (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			domain_id INTEGER NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
			trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'webhook')),
			commit_sha TEXT NOT NULL DEFAULT '',
			commit_message TEXT NOT NULL DEFAULT '',
			status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
			output TEXT NOT NULL DEFAULT '',
			duration_ms INTEGER NOT NULL DEFAULT 0,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE INDEX IF NOT EXISTS idx_git_deploy_logs_domain_id ON git_deploy_logs(domain_id, id DESC)`,
		`PRAGMA user_version = 9`,
	}

	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("v9 migration stmt failed: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit v9 migration tx: %w", err)
	}
	return nil
}

func (s *Store) migrateV9ToV10(ctx context.Context) (retErr error) {
	hasInstallID, err := s.hasColumn(ctx, "users", "github_installation_id")
	if err != nil {
		return err
	}
	hasInstallAccount, err := s.hasColumn(ctx, "users", "github_installation_account")
	if err != nil {
		return err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin v10 migration tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback v10 migration tx: %w", rbErr)
		}
	}()

	var stmts []string
	if !hasInstallID {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN github_installation_id INTEGER`)
	}
	if !hasInstallAccount {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN github_installation_account TEXT NOT NULL DEFAULT ''`)
	}
	stmts = append(stmts,
		`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_github_installation_id ON users(github_installation_id) WHERE github_installation_id IS NOT NULL AND github_installation_id > 0`,
		`PRAGMA user_version = 10`,
	)

	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("v10 migration stmt failed: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit v10 migration tx: %w", err)
	}
	return nil
}

func (s *Store) migrateV10ToV11(ctx context.Context) (retErr error) {
	hasPreset, err := s.hasColumn(ctx, "domain_git_configs", "post_deploy_preset")
	if err != nil {
		return err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin v11 migration tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback v11 migration tx: %w", rbErr)
		}
	}()

	var stmts []string
	if !hasPreset {
		stmts = append(stmts, `ALTER TABLE domain_git_configs ADD COLUMN post_deploy_preset TEXT NOT NULL DEFAULT 'none' CHECK (post_deploy_preset IN ('none', 'composer_install'))`)
	}
	stmts = append(stmts, `PRAGMA user_version = 11`)

	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("v11 migration stmt failed: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit v11 migration tx: %w", err)
	}
	return nil
}

func (s *Store) migrateV11ToV12(ctx context.Context) (retErr error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin v12 migration tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback v12 migration tx: %w", rbErr)
		}
	}()

	stmts := []string{
		`CREATE TABLE IF NOT EXISTS cron_jobs (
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
		)`,
		`CREATE INDEX IF NOT EXISTS idx_cron_jobs_user_id ON cron_jobs(user_id)`,
		`CREATE INDEX IF NOT EXISTS idx_cron_jobs_enabled ON cron_jobs(enabled)`,
		`PRAGMA user_version = 12`,
	}

	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("v12 migration stmt failed: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit v12 migration tx: %w", err)
	}
	return nil
}

func (s *Store) migrateV12ToV13(ctx context.Context) (retErr error) {
	if _, err := s.db.ExecContext(ctx, `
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
		)`); err != nil {
		return fmt.Errorf("ensure domain_git_configs table in v13 migration: %w", err)
	}

	hasDiskWarn, err := s.hasColumn(ctx, "users", "disk_warning_sent_at")
	if err != nil {
		return err
	}
	hasLastFailEmail, err := s.hasColumn(ctx, "domain_git_configs", "last_fail_email_at")
	if err != nil {
		return err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin v13 migration tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback v13 migration tx: %w", rbErr)
		}
	}()

	var stmts []string
	if !hasDiskWarn {
		stmts = append(stmts, `ALTER TABLE users ADD COLUMN disk_warning_sent_at TEXT NOT NULL DEFAULT ''`)
	}
	if !hasLastFailEmail {
		stmts = append(stmts, `ALTER TABLE domain_git_configs ADD COLUMN last_fail_email_at TEXT NOT NULL DEFAULT ''`)
	}
	stmts = append(stmts, `PRAGMA user_version = 13`)

	for _, stmt := range stmts {
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("v13 migration stmt failed: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit v13 migration tx: %w", err)
	}
	return nil
}

func (s *Store) BackupToFile(ctx context.Context, destPath string) error {
	if strings.TrimSpace(destPath) == "" || strings.ContainsRune(destPath, 0) {
		return errors.New("backup destination path is invalid")
	}
	cleaned := filepath.Clean(destPath)
	dir := filepath.Dir(cleaned)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return fmt.Errorf("create backup directory %s: %w", dir, err)
	}
	if _, err := os.Lstat(cleaned); err == nil {
		return fmt.Errorf("backup destination already exists: %s", cleaned)
	} else if !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("stat backup destination %s: %w", cleaned, err)
	}

	if _, err := s.db.ExecContext(ctx, `VACUUM INTO ?`, cleaned); err != nil {
		return fmt.Errorf("vacuum sqlite backup into %s: %w", cleaned, err)
	}
	if err := os.Chmod(cleaned, 0o600); err != nil {
		if rmErr := os.Remove(cleaned); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
			return fmt.Errorf("chmod backup %s: %w (remove failed: %v)", cleaned, err, rmErr)
		}
		return fmt.Errorf("chmod backup %s: %w", cleaned, err)
	}
	return nil
}

func (s *Store) hasColumn(ctx context.Context, table, column string) (hasCol bool, retErr error) {
	rows, err := s.db.QueryContext(ctx, fmt.Sprintf(`PRAGMA table_info(%s)`, table))
	if err != nil {
		return false, fmt.Errorf("inspect %s columns: %w", table, err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close pragma table_info rows: %w", closeErr)
		}
	}()

	for rows.Next() {
		var (
			cid     int
			name    string
			colType string
			notNull int
			dflt    sql.NullString
			pk      int
		)
		if err := rows.Scan(&cid, &name, &colType, &notNull, &dflt, &pk); err != nil {
			return false, fmt.Errorf("scan table_info row: %w", err)
		}
		if name == column {
			return true, nil
		}
	}
	if err := rows.Err(); err != nil {
		return false, fmt.Errorf("iterate table_info rows: %w", err)
	}
	return false, nil
}
