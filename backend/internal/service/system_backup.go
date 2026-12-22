package service

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"hostpanel/internal/store"
)

const MaxSystemDBBackups = 7

var systemBackupFileRe = regexp.MustCompile(`^hostpanel-\d{8}-\d{6}\.db$`)

func RunSystemDBBackup(ctx context.Context, st *store.Store, backupDir string, now time.Time, maxKeep int) (string, int, error) {
	if maxKeep <= 0 {
		maxKeep = MaxSystemDBBackups
	}
	sysDir := filepath.Clean(filepath.Join(backupDir, "system"))
	if err := os.MkdirAll(sysDir, 0o750); err != nil {
		return "", 0, fmt.Errorf("create system backup dir: %w", err)
	}

	entries, err := os.ReadDir(sysDir)
	if err != nil {
		return "", 0, fmt.Errorf("read system backup dir: %w", err)
	}

	nowUTC := now.UTC()
	todayPrefix := "hostpanel-" + nowUTC.Format("20060102") + "-"
	var existing []string
	hasToday := false
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if !systemBackupFileRe.MatchString(name) {
			continue
		}
		existing = append(existing, name)
		if strings.HasPrefix(name, todayPrefix) {
			hasToday = true
		}
	}

	createdPath := ""
	if !hasToday {
		filename := "hostpanel-" + nowUTC.Format("20060102-150405") + ".db"
		destPath := filepath.Join(sysDir, filename)
		if err := st.BackupToFile(ctx, destPath); err != nil {
			return "", 0, err
		}
		createdPath = destPath
		existing = append(existing, filename)
	}

	sort.Strings(existing)
	pruned := 0
	for len(existing) > maxKeep {
		oldest := existing[0]
		existing = existing[1:]
		fullPath := filepath.Join(sysDir, oldest)
		if rmErr := os.Remove(fullPath); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
			return createdPath, pruned, fmt.Errorf("prune system backup %s: %w", oldest, rmErr)
		}
		pruned++
	}
	return createdPath, pruned, nil
}

func StartSystemDBBackupWorker(ctx context.Context, st *store.Store, backupDir string) {
	go func() {
		startupTimer := time.NewTimer(45 * time.Second)
		defer startupTimer.Stop()

		select {
		case <-ctx.Done():
			return
		case <-startupTimer.C:
		}

		runOnce := func() {
			defer func() {
				if r := recover(); r != nil {
					slog.Error("system db backup worker panicked", "panic", r)
				}
			}()
			runCtx, cancel := context.WithTimeout(ctx, 60*time.Second)
			defer cancel()
			created, pruned, err := RunSystemDBBackup(runCtx, st, backupDir, time.Now().UTC(), MaxSystemDBBackups)
			if err != nil && !errors.Is(err, context.Canceled) {
				slog.Warn("system db daily backup failed", "error", err)
				return
			}
			if created != "" || pruned > 0 {
				slog.Info("system db backup check completed", "created", created, "pruned", pruned)
			}
		}

		runOnce()

		ticker := time.NewTicker(24 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				runOnce()
			}
		}
	}()
}
