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
	db *sql.DB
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

	return &Store{db: sqlDB}, nil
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

func (s *Store) Migrate(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx, db.SchemaSQL); err != nil {
		return fmt.Errorf("apply schema migration: %w", err)
	}
	return nil
}
