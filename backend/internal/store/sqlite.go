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

const currentSchemaVersion = 3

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
		fmt.Sprintf(`PRAGMA user_version = %d`, currentSchemaVersion),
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
