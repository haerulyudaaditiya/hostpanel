package service

import (
	"os"
	"path/filepath"
	"testing"

	"hostpanel/internal/config"
)

func TestCalculateUserDiskBytesSkipsInaccessibleAndMissingEntries(t *testing.T) {
	t.Parallel()

	t.Run("missing_user_root", func(t *testing.T) {
		t.Parallel()
		dataDir := t.TempDir()
		svc := &PanelService{cfg: config.Config{AppEnv: config.EnvDev, DataDir: dataDir}}

		got, err := svc.calculateUserDiskBytes("alice01")
		if err != nil {
			t.Fatalf("calculateUserDiskBytes() error = %v, want nil", err)
		}
		if got != 0 {
			t.Fatalf("calculateUserDiskBytes() = %d, want 0", got)
		}
	})

	t.Run("skips_unreadable_dir_and_counts_siblings", func(t *testing.T) {
		t.Parallel()
		if os.Geteuid() == 0 {
			t.Skip("root bypasses permission checks")
		}

		dataDir := t.TempDir()
		userRoot := filepath.Join(dataDir, "alice01")
		lockedDir := filepath.Join(userRoot, "b_locked")
		logsDir := filepath.Join(userRoot, ".logs")
		tmpDir := filepath.Join(userRoot, ".tmp")

		for _, dir := range []string{lockedDir, logsDir, tmpDir} {
			if err := os.MkdirAll(dir, 0o700); err != nil {
				t.Fatalf("mkdir %s: %v", dir, err)
			}
		}

		if err := os.WriteFile(filepath.Join(userRoot, "a.txt"), make([]byte, 10), 0o600); err != nil {
			t.Fatalf("write a.txt: %v", err)
		}
		if err := os.WriteFile(filepath.Join(lockedDir, "hidden.txt"), make([]byte, 500), 0o600); err != nil {
			t.Fatalf("write hidden.txt: %v", err)
		}
		if err := os.WriteFile(filepath.Join(userRoot, "z.txt"), make([]byte, 25), 0o600); err != nil {
			t.Fatalf("write z.txt: %v", err)
		}
		if err := os.WriteFile(filepath.Join(logsDir, "error.log"), make([]byte, 100), 0o600); err != nil {
			t.Fatalf("write error.log: %v", err)
		}
		if err := os.WriteFile(filepath.Join(tmpDir, "sess"), make([]byte, 100), 0o600); err != nil {
			t.Fatalf("write sess: %v", err)
		}
		if err := os.Symlink("/nonexistent/target", filepath.Join(userRoot, "broken")); err != nil {
			t.Fatalf("symlink broken: %v", err)
		}

		if err := os.Chmod(lockedDir, 0o000); err != nil {
			t.Fatalf("chmod lockedDir: %v", err)
		}
		t.Cleanup(func() {
			if err := os.Chmod(lockedDir, 0o700); err != nil {
				t.Errorf("restore lockedDir mode: %v", err)
			}
		})

		svc := &PanelService{cfg: config.Config{AppEnv: config.EnvDev, DataDir: dataDir}}
		got, err := svc.calculateUserDiskBytes("alice01")
		if err != nil {
			t.Fatalf("calculateUserDiskBytes() error = %v, want nil", err)
		}
		if got != 35 {
			t.Fatalf("calculateUserDiskBytes() = %d, want 35", got)
		}
	})

	t.Run("unreadable_root_dir", func(t *testing.T) {
		t.Parallel()
		if os.Geteuid() == 0 {
			t.Skip("root bypasses permission checks")
		}

		dataDir := t.TempDir()
		userRoot := filepath.Join(dataDir, "alice01")
		if err := os.MkdirAll(userRoot, 0o700); err != nil {
			t.Fatalf("mkdir userRoot: %v", err)
		}
		if err := os.Chmod(userRoot, 0o000); err != nil {
			t.Fatalf("chmod userRoot: %v", err)
		}
		t.Cleanup(func() {
			if err := os.Chmod(userRoot, 0o700); err != nil {
				t.Errorf("restore userRoot mode: %v", err)
			}
		})

		svc := &PanelService{cfg: config.Config{AppEnv: config.EnvDev, DataDir: dataDir}}
		got, err := svc.calculateUserDiskBytes("alice01")
		if err != nil {
			t.Fatalf("calculateUserDiskBytes() error = %v, want nil", err)
		}
		if got != 0 {
			t.Fatalf("calculateUserDiskBytes() = %d, want 0", got)
		}
	})
}
