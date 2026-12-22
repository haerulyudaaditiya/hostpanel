package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"hostpanel/internal/store"
)

func TestRunSystemDBBackupRotationAndDailySkip(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	tmp := t.TempDir()
	dbPath := filepath.Join(tmp, "hostpanel.db")
	st, err := store.Open(ctx, dbPath)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("close store: %v", closeErr)
		}
	}()
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("migrate store: %v", err)
	}

	backupDir := filepath.Join(tmp, "backups")
	sysDir := filepath.Join(backupDir, "system")
	if err := os.MkdirAll(sysDir, 0o750); err != nil {
		t.Fatalf("mkdir sysDir: %v", err)
	}

	// Seed 7 older snapshots.
	baseDay := time.Date(2026, 12, 10, 2, 0, 0, 0, time.UTC)
	for i := range 7 {
		name := "hostpanel-" + baseDay.AddDate(0, 0, i).Format("20060102-150405") + ".db"
		if err := os.WriteFile(filepath.Join(sysDir, name), []byte("old"), 0o600); err != nil {
			t.Fatalf("seed old snapshot %s: %v", name, err)
		}
	}

	dayNow := time.Date(2026, 12, 23, 3, 15, 0, 0, time.UTC)
	created, pruned, err := RunSystemDBBackup(ctx, st, backupDir, dayNow, MaxSystemDBBackups)
	if err != nil {
		t.Fatalf("RunSystemDBBackup() error = %v", err)
	}
	if created == "" || pruned != 1 {
		t.Fatalf("created=%q pruned=%d, want non-empty created and pruned=1", created, pruned)
	}

	// Calling again on the same UTC date skips creating a duplicate.
	created2, pruned2, err := RunSystemDBBackup(ctx, st, backupDir, dayNow.Add(2*time.Hour), MaxSystemDBBackups)
	if err != nil {
		t.Fatalf("second RunSystemDBBackup() error = %v", err)
	}
	if created2 != "" || pruned2 != 0 {
		t.Fatalf("expected skip on same UTC day, got created=%q pruned=%d", created2, pruned2)
	}

	entries, err := os.ReadDir(sysDir)
	if err != nil {
		t.Fatalf("read sysDir: %v", err)
	}
	if len(entries) != MaxSystemDBBackups {
		t.Fatalf("remaining snapshots = %d, want %d", len(entries), MaxSystemDBBackups)
	}
	oldest := "hostpanel-" + baseDay.Format("20060102-150405") + ".db"
	if _, err := os.Stat(filepath.Join(sysDir, oldest)); !os.IsNotExist(err) {
		t.Fatalf("expected oldest snapshot %s to be pruned", oldest)
	}
}
