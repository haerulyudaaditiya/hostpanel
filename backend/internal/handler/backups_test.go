package handler

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"hostpanel/internal/service"
	"hostpanel/internal/store"
)

func TestClientBackupsLifecycleLimitsAndSecurity(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	spy := newSpyExecutor(t)
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)

	alice, aliceCookie := createActivePanelUser(t, env, "aliceb1", "aliceb1@example.test", planID)
	bob, bobCookie := createActivePanelUser(t, env, "bobb1", "bobb1@example.test", planID)

	// Seed Alice files (including protected .logs and .tmp that must be excluded).
	pubDir := filepath.Join(env.cfg.DataDir, alice.Username, "site1", "public_html")
	logsDir := filepath.Join(env.cfg.DataDir, alice.Username, ".logs")
	tmpDir := filepath.Join(env.cfg.DataDir, alice.Username, ".tmp")
	for _, d := range []string{pubDir, logsDir, tmpDir} {
		if err := os.MkdirAll(d, 0o750); err != nil {
			t.Fatalf("mkdir %s: %v", d, err)
		}
	}
	indexPath := filepath.Join(pubDir, "index.php")
	if err := os.WriteFile(indexPath, []byte("<?php echo 'v1';"), 0o600); err != nil {
		t.Fatalf("write index.php: %v", err)
	}
	if err := os.WriteFile(filepath.Join(logsDir, "error.log"), []byte("secret-log"), 0o600); err != nil {
		t.Fatalf("write error.log: %v", err)
	}
	if err := os.WriteFile(filepath.Join(tmpDir, "sess_1"), []byte("secret-sess"), 0o600); err != nil {
		t.Fatalf("write sess_1: %v", err)
	}

	// Seed Alice and Bob DB records.
	aliceDB, err := env.store.CreateDatabase(ctx, alice.ID, alice.Username+"_app", alice.Username+"_app")
	if err != nil {
		t.Fatalf("create alice db: %v", err)
	}
	bobDB, err := env.store.CreateDatabase(ctx, bob.ID, bob.Username+"_db", bob.Username+"_db")
	if err != nil {
		t.Fatalf("create bob db: %v", err)
	}

	spy.onDumpDatabase = func(dbName string, dst io.Writer, _ int64) error {
		_, writeErr := io.WriteString(dst, "-- original "+dbName+"\nSELECT 1;\n")
		return writeErr
	}
	restoredSQL := make(map[string]string)
	spy.onRestoreDatabase = func(dbName string, sqlData io.Reader) error {
		b, readErr := io.ReadAll(sqlData)
		if readErr != nil {
			return readErr
		}
		restoredSQL[dbName] = string(b)
		return nil
	}

	// 1. Create 3 backups (full, files, databases); 4th must return 409 QUOTA_EXCEEDED.
	createBackup := func(scope, note string) store.ClientBackup {
		t.Helper()
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/backups", map[string]string{
			"scope": scope,
			"note":  note,
		}, aliceCookie)
		if rec.Code != http.StatusCreated {
			t.Fatalf("create backup(%s) = %d (%s)", scope, rec.Code, rec.Body.String())
		}
		var resp struct {
			Data struct {
				Backup store.ClientBackup `json:"backup"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("unmarshal create backup: %v", err)
		}
		return resp.Data.Backup
	}

	fullBkp := createBackup("full", "before upgrade")
	filesBkp := createBackup("files", "files only")
	dbBkp := createBackup("databases", "db only")

	rec4 := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/backups", map[string]string{
		"scope": "files",
	}, aliceCookie)
	if rec4.Code != http.StatusConflict || decodeErrorCode(t, rec4) != "QUOTA_EXCEEDED" {
		t.Fatalf("4th backup = %d (%s), want 409 QUOTA_EXCEEDED", rec4.Code, rec4.Body.String())
	}

	// 2. Download full backup .zip and verify manifest, files (no .logs/.tmp), and database dump.
	fullIDStr := strconv.FormatInt(fullBkp.ID, 10)
	dlRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/backups/"+fullIDStr+"/download", nil, aliceCookie)
	if dlRec.Code != http.StatusOK {
		t.Fatalf("download backup = %d (%s)", dlRec.Code, dlRec.Body.String())
	}
	if ct := dlRec.Header().Get("Content-Type"); ct != "application/zip" {
		t.Fatalf("Content-Type = %q, want application/zip", ct)
	}
	zr, err := zip.NewReader(bytes.NewReader(dlRec.Body.Bytes()), int64(dlRec.Body.Len()))
	if err != nil {
		t.Fatalf("open downloaded zip: %v", err)
	}
	entryNames := make(map[string]bool)
	for _, zf := range zr.File {
		entryNames[zf.Name] = true
	}
	if !entryNames["manifest.json"] || !entryNames["files/site1/public_html/index.php"] || !entryNames["databases/"+aliceDB.DBName+".sql"] {
		t.Fatalf("missing expected zip entries: %+v", entryNames)
	}
	if entryNames["files/.logs/error.log"] || entryNames["files/.tmp/sess_1"] {
		t.Fatalf("protected dirs leaked into backup zip: %+v", entryNames)
	}

	// 3. Cross-user IDOR checks: Bob gets 404 on download, restore, and delete.
	if r := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/backups/"+fullIDStr+"/download", nil, bobCookie); r.Code != http.StatusNotFound {
		t.Fatalf("IDOR download = %d, want 404", r.Code)
	}
	if r := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/backups/"+fullIDStr+"/restore", map[string]bool{"restore_files": true}, bobCookie); r.Code != http.StatusNotFound {
		t.Fatalf("IDOR restore = %d, want 404", r.Code)
	}
	if r := doAPIRequest(t, env.server, http.MethodDelete, "/api/panel/backups/"+fullIDStr, nil, bobCookie); r.Code != http.StatusNotFound {
		t.Fatalf("IDOR delete = %d, want 404", r.Code)
	}

	// 4. Modify file and restore from full backup.
	if err := os.WriteFile(indexPath, []byte("<?php echo 'modified';"), 0o600); err != nil {
		t.Fatalf("overwrite index.php: %v", err)
	}
	restRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/backups/"+fullIDStr+"/restore", map[string]bool{
		"restore_files":     true,
		"restore_databases": true,
	}, aliceCookie)
	if restRec.Code != http.StatusOK {
		t.Fatalf("restore backup = %d (%s)", restRec.Code, restRec.Body.String())
	}
	restoredContent, err := os.ReadFile(indexPath)
	if err != nil {
		t.Fatalf("read restored index.php: %v", err)
	}
	if string(restoredContent) != "<?php echo 'v1';" {
		t.Fatalf("restored index.php = %q, want v1", string(restoredContent))
	}
	if restoredSQL[aliceDB.DBName] != "-- original "+aliceDB.DBName+"\nSELECT 1;\n" {
		t.Fatalf("unexpected restored sql: %+v", restoredSQL)
	}

	// 5. Negative security tests: zip-slip and unowned DB inside archive.
	tamperedSlip := filepath.Join(env.cfg.BackupDir(), "clients", alice.Username, filesBkp.Filename)
	writeTestZip(t, tamperedSlip, []testZipEntry{
		{name: "files/../../escape.txt", content: "pwned"},
	})
	slipRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/backups/"+strconv.FormatInt(filesBkp.ID, 10)+"/restore", map[string]bool{
		"restore_files": true,
	}, aliceCookie)
	if slipRec.Code != http.StatusBadRequest || decodeErrorCode(t, slipRec) != "INVALID_ARCHIVE" {
		t.Fatalf("zip-slip restore = %d (%s), want 400 INVALID_ARCHIVE", slipRec.Code, slipRec.Body.String())
	}

	tamperedDB := filepath.Join(env.cfg.BackupDir(), "clients", alice.Username, dbBkp.Filename)
	writeTestZip(t, tamperedDB, []testZipEntry{
		{name: "databases/" + bobDB.DBName + ".sql", content: "DROP TABLE users;"},
		{name: "databases/" + aliceDB.DBName + ".sql", content: "SELECT 7;"},
	})
	spy.restoreDBCalls = nil
	dbRestRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/backups/"+strconv.FormatInt(dbBkp.ID, 10)+"/restore", map[string]bool{
		"restore_databases": true,
	}, aliceCookie)
	if dbRestRec.Code != http.StatusOK {
		t.Fatalf("db restore with foreign entry = %d (%s)", dbRestRec.Code, dbRestRec.Body.String())
	}
	var dbRestResp struct {
		Data service.RestoreBackupResult `json:"data"`
	}
	if err := json.Unmarshal(dbRestRec.Body.Bytes(), &dbRestResp); err != nil {
		t.Fatalf("unmarshal dbRestResp: %v", err)
	}
	if len(dbRestResp.Data.SkippedDatabases) != 1 || dbRestResp.Data.SkippedDatabases[0] != bobDB.DBName {
		t.Fatalf("expected bob db skipped, got %+v", dbRestResp.Data)
	}
	for _, called := range spy.restoreDBCalls {
		if called == bobDB.DBName {
			t.Fatalf("RestoreDatabase must never be called for unowned db %s", bobDB.DBName)
		}
	}

	// 6. Delete backup removes both archive file and DB row.
	archivePath := filepath.Join(env.cfg.BackupDir(), "clients", alice.Username, fullBkp.Filename)
	delRec := doAPIRequest(t, env.server, http.MethodDelete, "/api/panel/backups/"+fullIDStr, nil, aliceCookie)
	if delRec.Code != http.StatusOK {
		t.Fatalf("delete backup = %d (%s)", delRec.Code, delRec.Body.String())
	}
	if _, err := os.Stat(archivePath); !os.IsNotExist(err) {
		t.Fatalf("expected backup archive %s removed", archivePath)
	}

	// 7. Admin DeleteUser removes the client's backup directory.
	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")
	aliceBackupDir := filepath.Join(env.cfg.BackupDir(), "clients", alice.Username)
	delUserRec := doAPIRequest(t, env.server, http.MethodDelete, "/api/admin/users/"+strconv.FormatInt(alice.ID, 10), nil, adminCookie)
	if delUserRec.Code != http.StatusOK {
		t.Fatalf("admin delete user = %d (%s)", delUserRec.Code, delUserRec.Body.String())
	}
	if _, err := os.Stat(aliceBackupDir); !os.IsNotExist(err) {
		t.Fatalf("expected client backup dir %s removed on user delete", aliceBackupDir)
	}
}

type testZipEntry struct {
	name    string
	content string
}

func writeTestZip(t *testing.T, destPath string, entries []testZipEntry) {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		w, err := zw.Create(e.name)
		if err != nil {
			t.Fatalf("create zip entry %s: %v", e.name, err)
		}
		if _, err := io.WriteString(w, e.content); err != nil {
			t.Fatalf("write zip entry %s: %v", e.name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close test zip: %v", err)
	}
	if err := os.WriteFile(destPath, buf.Bytes(), 0o600); err != nil {
		t.Fatalf("write test zip file %s: %v", destPath, err)
	}
}

func TestClientBackupsRestoreQuotaBypass(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	spy := newSpyExecutor(t)
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))

	smallPlan, err := env.store.CreatePlan(ctx, store.PlanWrite{
		Name:         "Tiny Quota Plan",
		PriceIDR:     10000,
		MaxDomains:   1,
		MaxDatabases: 1,
		DiskQuotaMB:  10,
		MaxUploadMB:  5,
		IsActive:     true,
	})
	if err != nil {
		t.Fatalf("create small plan: %v", err)
	}

	alice, aliceCookie := createActivePanelUser(t, env, "aliceq1", "aliceq1@example.test", smallPlan.ID)
	pubDir := filepath.Join(env.cfg.DataDir, alice.Username, "site1", "public_html")
	if err := os.MkdirAll(pubDir, 0o750); err != nil {
		t.Fatalf("mkdir pubDir: %v", err)
	}
	payload := bytes.Repeat([]byte("A"), 6*1024*1024)
	aPath := filepath.Join(pubDir, "a.bin")
	if err := os.WriteFile(aPath, payload, 0o600); err != nil {
		t.Fatalf("write a.bin: %v", err)
	}

	rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/backups", map[string]string{
		"scope": "files",
		"note":  "quota test",
	}, aliceCookie)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create backup = %d (%s)", rec.Code, rec.Body.String())
	}
	var createResp struct {
		Data struct {
			Backup store.ClientBackup `json:"backup"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &createResp); err != nil {
		t.Fatalf("unmarshal backup: %v", err)
	}
	backupIDStr := strconv.FormatInt(createResp.Data.Backup.ID, 10)

	// Rename a.bin -> b.bin so restoring a.bin would total 12 MB on a 10 MB plan.
	bPath := filepath.Join(pubDir, "b.bin")
	if err := os.Rename(aPath, bPath); err != nil {
		t.Fatalf("rename a.bin to b.bin: %v", err)
	}
	blocked := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/backups/"+backupIDStr+"/restore", map[string]bool{
		"restore_files": true,
	}, aliceCookie)
	if blocked.Code != http.StatusForbidden || decodeErrorCode(t, blocked) != "QUOTA_EXCEEDED" {
		t.Fatalf("rename+restore bypass = %d (%s), want 403 QUOTA_EXCEEDED", blocked.Code, blocked.Body.String())
	}
	if _, err := os.Stat(aPath); !os.IsNotExist(err) {
		t.Fatalf("a.bin should not be created when restore exceeds quota")
	}

	// Overwriting the existing 6 MB a.bin in place fits within the 10 MB quota.
	if err := os.Remove(bPath); err != nil {
		t.Fatalf("remove b.bin: %v", err)
	}
	if err := os.WriteFile(aPath, payload, 0o600); err != nil {
		t.Fatalf("rewrite a.bin: %v", err)
	}
	okRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/backups/"+backupIDStr+"/restore", map[string]bool{
		"restore_files": true,
	}, aliceCookie)
	if okRec.Code != http.StatusOK {
		t.Fatalf("in-quota overwrite restore = %d (%s), want 200", okRec.Code, okRec.Body.String())
	}
}
