package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

const (
	BackupScopeFull      = "full"
	BackupScopeFiles     = "files"
	BackupScopeDatabases = "databases"
)

var ErrBackupFilenameTaken = errors.New("backup filename already exists")

type ClientBackup struct {
	ID            int64    `json:"id"`
	UserID        int64    `json:"user_id"`
	Filename      string   `json:"filename"`
	Scope         string   `json:"scope"`
	SizeBytes     int64    `json:"size_bytes"`
	FilesCount    int      `json:"files_count"`
	DatabasesJSON string   `json:"-"`
	Databases     []string `json:"databases"`
	Note          string   `json:"note"`
	CreatedAt     string   `json:"created_at"`
}

type ClientBackupCreate struct {
	UserID        int64
	Filename      string
	Scope         string
	SizeBytes     int64
	FilesCount    int
	DatabasesJSON string
	Note          string
}

func (s *Store) ListUserBackups(ctx context.Context, userID int64) (backups []ClientBackup, retErr error) {
	const query = `
		SELECT id, user_id, filename, scope, size_bytes, files_count, databases_json, note, created_at
		FROM client_backups
		WHERE user_id = ?
		ORDER BY created_at DESC, id DESC`

	rows, err := s.db.QueryContext(ctx, query, userID)
	if err != nil {
		return nil, fmt.Errorf("query backups for user %d: %w", userID, err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close user backups rows: %w", closeErr)
		}
	}()

	backups = make([]ClientBackup, 0)
	for rows.Next() {
		b, scanErr := scanClientBackupRow(rows)
		if scanErr != nil {
			return nil, scanErr
		}
		backups = append(backups, b)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate user backups: %w", err)
	}
	return backups, nil
}

func (s *Store) CountUserBackups(ctx context.Context, userID int64) (int, error) {
	var count int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM client_backups WHERE user_id = ?`, userID).Scan(&count); err != nil {
		return 0, fmt.Errorf("count backups for user %d: %w", userID, err)
	}
	return count, nil
}

func (s *Store) GetUserBackupByID(ctx context.Context, userID, backupID int64) (ClientBackup, error) {
	const query = `
		SELECT id, user_id, filename, scope, size_bytes, files_count, databases_json, note, created_at
		FROM client_backups
		WHERE id = ? AND user_id = ?`

	b, err := scanClientBackupRow(s.db.QueryRowContext(ctx, query, backupID, userID))
	if errors.Is(err, sql.ErrNoRows) {
		return ClientBackup{}, ErrNotFound
	}
	if err != nil {
		return ClientBackup{}, fmt.Errorf("query backup %d for user %d: %w", backupID, userID, err)
	}
	return b, nil
}

func (s *Store) CreateClientBackup(ctx context.Context, in ClientBackupCreate) (ClientBackup, error) {
	dbJSON := strings.TrimSpace(in.DatabasesJSON)
	if dbJSON == "" {
		dbJSON = "[]"
	}
	const query = `
		INSERT INTO client_backups (user_id, filename, scope, size_bytes, files_count, databases_json, note)
		VALUES (?, ?, ?, ?, ?, ?, ?)`

	res, err := s.db.ExecContext(ctx, query,
		in.UserID, in.Filename, in.Scope, in.SizeBytes, in.FilesCount, dbJSON, in.Note,
	)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed: client_backups.filename") {
			return ClientBackup{}, ErrBackupFilenameTaken
		}
		return ClientBackup{}, fmt.Errorf("insert client backup %q: %w", in.Filename, err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return ClientBackup{}, fmt.Errorf("last insert id for client backup: %w", err)
	}
	return s.GetUserBackupByID(ctx, in.UserID, id)
}

func (s *Store) DeleteClientBackup(ctx context.Context, userID, backupID int64) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM client_backups WHERE id = ? AND user_id = ?`, backupID, userID)
	if err != nil {
		return fmt.Errorf("delete backup %d: %w", backupID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected deleting backup %d: %w", backupID, err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

func scanClientBackupRow(row rowScanner) (ClientBackup, error) {
	var b ClientBackup
	if err := row.Scan(
		&b.ID, &b.UserID, &b.Filename, &b.Scope, &b.SizeBytes,
		&b.FilesCount, &b.DatabasesJSON, &b.Note, &b.CreatedAt,
	); err != nil {
		return ClientBackup{}, err
	}
	var dbs []string
	if strings.TrimSpace(b.DatabasesJSON) != "" {
		if err := json.Unmarshal([]byte(b.DatabasesJSON), &dbs); err != nil {
			dbs = []string{}
		}
	}
	if dbs == nil {
		dbs = []string{}
	}
	b.Databases = dbs
	return b, nil
}
