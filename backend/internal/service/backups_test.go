package service

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/store"
)

func TestRestoreBackupRejectsOversizedSQLDump(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	tmpDir := t.TempDir()
	cfg := config.Config{
		AppEnv:             config.EnvDev,
		BaseDomain:         "example.test",
		EnabledPHPVersions: []string{"8.3"},
		DefaultPHPVersion:  "8.3",
		SQLitePath:         filepath.Join(tmpDir, "hostpanel.db"),
		BackupDirPath:      filepath.Join(tmpDir, "backups"),
		DataDir:            filepath.Join(tmpDir, "clients"),
	}
	st, err := store.Open(ctx, cfg.SQLitePath)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("close store: %v", closeErr)
		}
	})

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("migrate store: %v", err)
	}
	plan, err := st.CreatePlan(ctx, store.PlanWrite{
		Name:         "SQL Limit Plan",
		PriceIDR:     10000,
		MaxDomains:   1,
		MaxDatabases: 2,
		DiskQuotaMB:  50,
		MaxUploadMB:  10,
		IsActive:     true,
	})
	if err != nil {
		t.Fatalf("create plan: %v", err)
	}
	user, err := st.CreateOnboardingUser(ctx, "Alice", "alice@example.test", "hashed")
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	user, err = st.CompleteOnboarding(ctx, user.ID, "alicesql1", plan.ID)
	if err != nil {
		t.Fatalf("complete onboarding: %v", err)
	}
	dbRec, err := st.CreateDatabase(ctx, user.ID, "alicesql1_app", "alicesql1_app")
	if err != nil {
		t.Fatalf("create db: %v", err)
	}

	userBackupDir := filepath.Join(cfg.BackupDir(), "clients", user.Username)
	if err := os.MkdirAll(userBackupDir, 0o750); err != nil {
		t.Fatalf("mkdir backup dir: %v", err)
	}
	archiveName := "backup-alicesql1-oversize.zip"
	archivePath := filepath.Join(userBackupDir, archiveName)
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, err := zw.Create("databases/" + dbRec.DBName + ".sql")
	if err != nil {
		t.Fatalf("create zip entry: %v", err)
	}
	if _, err := io.WriteString(w, strings.Repeat("SELECT 1;\n", 20)); err != nil {
		t.Fatalf("write sql entry: %v", err)
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close zip: %v", err)
	}
	if err := os.WriteFile(archivePath, buf.Bytes(), 0o600); err != nil {
		t.Fatalf("write archive: %v", err)
	}

	bkp, err := st.CreateClientBackup(ctx, store.ClientBackupCreate{
		UserID:        user.ID,
		Filename:      archiveName,
		Scope:         store.BackupScopeDatabases,
		SizeBytes:     int64(buf.Len()),
		DatabasesJSON: `["` + dbRec.DBName + `"]`,
	})
	if err != nil {
		t.Fatalf("insert backup row: %v", err)
	}

	mockExec, err := executor.NewMockExecutor(cfg)
	if err != nil {
		t.Fatalf("new mock executor: %v", err)
	}
	svc := NewPanelService(st, mockExec, cfg)
	svc.maxDBDumpBytes = 64

	_, err = svc.RestoreBackup(ctx, user, bkp.ID, RestoreBackupInput{RestoreDatabases: true}, "127.0.0.1")
	var appErr *AppError
	if !errors.As(err, &appErr) || appErr.Status != http.StatusRequestEntityTooLarge || appErr.Code != "BACKUP_TOO_LARGE" {
		t.Fatalf("RestoreBackup(oversized SQL) err = %v, want 413 BACKUP_TOO_LARGE", err)
	}

	// Verify cappedSQLReader returns ErrDumpTooLarge instead of truncating silently.
	cr := &cappedSQLReader{r: strings.NewReader(strings.Repeat("x", 65)), limit: 64}
	_, readErr := io.ReadAll(cr)
	if !errors.Is(readErr, executor.ErrDumpTooLarge) {
		t.Fatalf("cappedSQLReader err = %v, want ErrDumpTooLarge", readErr)
	}
}
