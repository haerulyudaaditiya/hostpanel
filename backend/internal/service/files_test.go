package service

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"hostpanel/internal/config"
	"hostpanel/internal/store"
)

func TestNextDuplicateName(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatalf("OpenRoot: %v", err)
	}
	defer func() {
		if closeErr := root.Close(); closeErr != nil {
			t.Errorf("root.Close: %v", closeErr)
		}
	}()

	reserved := map[string]struct{}{}

	// Regular file with extension
	got, err := nextDuplicateName(root, "", "index.php", false, reserved)
	if err != nil || got != "index (salinan).php" {
		t.Fatalf("first file dup = %q (err=%v), want index (salinan).php", got, err)
	}
	if err := os.WriteFile(filepath.Join(dir, got), []byte("x"), 0o600); err != nil {
		t.Fatalf("write %s: %v", got, err)
	}
	got2, err := nextDuplicateName(root, "", "index.php", false, reserved)
	if err != nil || got2 != "index (salinan 2).php" {
		t.Fatalf("second file dup = %q (err=%v), want index (salinan 2).php", got2, err)
	}

	// Reserved set skips already-planned name
	reserved["index (salinan 2).php"] = struct{}{}
	got3, err := nextDuplicateName(root, "", "index.php", false, reserved)
	if err != nil || got3 != "index (salinan 3).php" {
		t.Fatalf("third file dup with reserved = %q (err=%v), want index (salinan 3).php", got3, err)
	}

	// Dotfile keeps whole name as stem
	dotGot, err := nextDuplicateName(root, "", ".htaccess", false, reserved)
	if err != nil || dotGot != ".htaccess (salinan)" {
		t.Fatalf("dotfile dup = %q (err=%v), want .htaccess (salinan)", dotGot, err)
	}

	// Directory ignores dots in name
	dirGot, err := nextDuplicateName(root, "", "site.v1", true, reserved)
	if err != nil || dirGot != "site.v1 (salinan)" {
		t.Fatalf("dir dup = %q (err=%v), want site.v1 (salinan)", dirGot, err)
	}
	if err := os.Mkdir(filepath.Join(dir, dirGot), 0o700); err != nil {
		t.Fatalf("mkdir %s: %v", dirGot, err)
	}
	dirGot2, err := nextDuplicateName(root, "", "site.v1", true, reserved)
	if err != nil || dirGot2 != "site.v1 (salinan 2)" {
		t.Fatalf("second dir dup = %q (err=%v), want site.v1 (salinan 2)", dirGot2, err)
	}
}

func TestBulkCopyFilesRollbackOnMidCopyFailure(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root bypasses permission checks")
	}

	dataDir := t.TempDir()
	userRoot := filepath.Join(dataDir, "alice01")
	srcDir := filepath.Join(userRoot, "src")
	destDir := filepath.Join(userRoot, "dest")

	for _, d := range []string{srcDir, destDir} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			t.Fatalf("mkdir %s: %v", d, err)
		}
	}
	if err := os.WriteFile(filepath.Join(srcDir, "a.txt"), []byte("0123456789"), 0o600); err != nil {
		t.Fatalf("write a.txt: %v", err)
	}
	lockedFile := filepath.Join(srcDir, "b.txt")
	if err := os.WriteFile(lockedFile, []byte("abcdefghij"), 0o600); err != nil {
		t.Fatalf("write b.txt: %v", err)
	}
	if err := os.Chmod(lockedFile, 0o000); err != nil {
		t.Fatalf("chmod b.txt: %v", err)
	}
	t.Cleanup(func() {
		if err := os.Chmod(lockedFile, 0o600); err != nil {
			t.Errorf("restore b.txt mode: %v", err)
		}
	})

	svc := &PanelService{cfg: config.Config{AppEnv: config.EnvDev, DataDir: dataDir}}
	user := store.User{
		ID:       1,
		Username: "alice01",
		Plan:     &store.Plan{DiskQuotaMB: 10},
	}

	_, err := svc.BulkCopyFiles(context.Background(), user, BulkCopyInput{
		Paths:   []string{"/src"},
		DestDir: "/dest",
	}, "127.0.0.1")
	if err == nil {
		t.Fatal("expected error when copying unreadable file b.txt, got nil")
	}

	if _, statErr := os.Lstat(filepath.Join(destDir, "src")); !os.IsNotExist(statErr) {
		t.Fatalf("expected /dest/src to be rolled back, stat err = %v", statErr)
	}

	entries, readErr := os.ReadDir(destDir)
	if readErr != nil {
		t.Fatalf("ReadDir destDir: %v", readErr)
	}
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), atomicTempPrefix) {
			t.Fatalf("orphan temp file left in destDir: %s", e.Name())
		}
	}
}
