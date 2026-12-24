package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/service"
	"hostpanel/internal/store"
)

func createActivePanelUser(t *testing.T, env *testEnv, name, email string, planID int64) (store.User, *http.Cookie) {
	t.Helper()
	u := registerUser(t, env.server, "Client "+name, email, planID)
	if _, err := env.store.UpdateUserStatus(context.Background(), u.ID, store.UserStatusActive); err != nil {
		t.Fatalf("activate %s: %v", name, err)
	}
	ck := loginCookie(t, env.server, email, "Password123!")
	return u, ck
}

func TestPanelBlocksPendingSuspendedAndUnauth(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)

	pendUser := registerUser(t, env.server, "Pending User", "pend01@example.test", planID)
	pendCookie := loginCookie(t, env.server, "pend01@example.test", "Password123!")

	_, activeCookie := createActivePanelUser(t, env, "susp01", "susp01@example.test", planID)
	if _, err := env.store.UpdateUserStatus(context.Background(), pendUser.ID+1, store.UserStatusSuspended); err != nil {
		t.Fatalf("suspend susp01: %v", err)
	}

	routes := []struct {
		method string
		path   string
		body   any
	}{
		{http.MethodGet, "/api/panel/overview", nil},
		{http.MethodGet, "/api/panel/domains", nil},
		{http.MethodPost, "/api/panel/domains", map[string]string{"subdomain": "site1", "php_version": "8.3"}},
		{http.MethodPatch, "/api/panel/domains/1/php", map[string]string{"php_version": "8.4"}},
		{http.MethodPatch, "/api/panel/domains/1/settings", map[string]any{"docroot_subpath": "public", "maintenance_mode": true}},
		{http.MethodDelete, "/api/panel/domains/1", nil},
		{http.MethodGet, "/api/panel/php/options", nil},
		{http.MethodPut, "/api/panel/php/options", map[string]any{"display_errors": false, "memory_limit_mb": 128, "max_execution_time": 30}},
		{http.MethodGet, "/api/panel/php/extensions?version=8.3", nil},
		{http.MethodGet, "/api/panel/databases", nil},
		{http.MethodPost, "/api/panel/databases", map[string]string{"db_suffix": "app"}},
		{http.MethodPost, "/api/panel/databases/1/reset-password", map[string]string{}},
		{http.MethodDelete, "/api/panel/databases/1", nil},
	}

	for _, r := range routes {
		unauth := doAPIRequest(t, env.server, r.method, r.path, r.body)
		if unauth.Code != http.StatusUnauthorized {
			t.Fatalf("unauth %s %s = %d, want 401", r.method, r.path, unauth.Code)
		}

		pend := doAPIRequest(t, env.server, r.method, r.path, r.body, pendCookie)
		if pend.Code != http.StatusForbidden || decodeErrorCode(t, pend) != "ACCOUNT_PENDING" {
			t.Fatalf("pending %s %s = %d (%s), want 403 ACCOUNT_PENDING", r.method, r.path, pend.Code, pend.Body.String())
		}

		susp := doAPIRequest(t, env.server, r.method, r.path, r.body, activeCookie)
		if susp.Code != http.StatusForbidden || decodeErrorCode(t, susp) != "ACCOUNT_SUSPENDED" {
			t.Fatalf("suspended %s %s = %d (%s), want 403 ACCOUNT_SUSPENDED", r.method, r.path, susp.Code, susp.Body.String())
		}
	}
}

func TestPanelOverviewDiskUsageAndSFTPGating(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	// Test with SFTP disabled (default in newTestEnv).
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	aliceUser, aliceCookie := createActivePanelUser(t, env, "alice01", "alice01@example.test", planID)

	if err := env.store.SetSetting(ctx, store.SettingAnnouncement, "Scheduled upgrade Sunday"); err != nil {
		t.Fatalf("set announcement: %v", err)
	}

	// Write 1 MiB regular file in alice/app/public_html and 2 MiB file in .logs (should be ignored).
	pubDir := filepath.Join(env.cfg.DataDir, aliceUser.Username, "app", "public_html")
	logsDir := filepath.Join(env.cfg.DataDir, aliceUser.Username, ".logs")
	if err := os.MkdirAll(pubDir, 0o750); err != nil {
		t.Fatalf("mkdir pubDir: %v", err)
	}
	if err := os.MkdirAll(logsDir, 0o750); err != nil {
		t.Fatalf("mkdir logsDir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(pubDir, "bundle.bin"), bytes.Repeat([]byte("a"), 1024*1024), 0o600); err != nil {
		t.Fatalf("write bundle.bin: %v", err)
	}
	if err := os.WriteFile(filepath.Join(logsDir, "error.log"), bytes.Repeat([]byte("b"), 2*1024*1024), 0o600); err != nil {
		t.Fatalf("write error.log: %v", err)
	}

	rec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/overview", nil, aliceCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/panel/overview = %d (%s)", rec.Code, rec.Body.String())
	}
	var payload struct {
		Data service.PanelOverview `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("unmarshal overview: %v", err)
	}
	if payload.Data.DiskUsedBytes != 1024*1024 || payload.Data.DiskUsedMB != 1 {
		t.Fatalf("expected 1 MiB disk usage (excluding .logs), got bytes=%d mb=%v", payload.Data.DiskUsedBytes, payload.Data.DiskUsedMB)
	}
	if payload.Data.SFTPEnabled || payload.Data.SFTPHost != "" || payload.Data.SFTPUsername != "" {
		t.Fatalf("expected SFTP fields omitted when disabled, got %+v", payload.Data)
	}
	if payload.Data.Announcement != "Scheduled upgrade Sunday" || payload.Data.PMAURL != "https://pma.example.my.id" {
		t.Fatalf("unexpected overview metadata: %+v", payload.Data)
	}
	if payload.Data.WebTerminalURL != "" {
		t.Fatalf("expected empty web_terminal_url when unconfigured, got %q", payload.Data.WebTerminalURL)
	}

	// Test with SFTP enabled.
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "sftp.db"))
	if err != nil {
		t.Fatalf("store.Open() error = %v", err)
	}
	t.Cleanup(func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("close sftp store: %v", closeErr)
		}
	})
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	cfg := config.Config{
		AppEnv:             config.EnvDev,
		AppBrandName:       "HostPanel",
		AppOrigin:          testOrigin,
		BaseDomain:         "example.my.id",
		PMAURL:             "https://pma.example.my.id",
		WebTerminalURL:     "https://term.example.my.id",
		SFTPEnabled:        true,
		SFTPHost:           "sftp.example.my.id",
		SFTPPort:           2222,
		EnabledPHPVersions: []string{"8.2", "8.3", "8.4"},
		DefaultPHPVersion:  "8.3",
		JWTSecret:          "test-jwt-secret-key-at-least-32-characters-long",
		AdminName:          "Administrator",
		AdminUsername:      "admin",
		AdminEmail:         "admin@example.my.id",
		AdminPassword:      "AdminPassword123!",
		DataDir:            t.TempDir(),
	}
	if err := st.Seed(ctx, cfg); err != nil {
		t.Fatalf("seed: %v", err)
	}
	exec, err := executor.New(cfg)
	if err != nil {
		t.Fatalf("executor.New: %v", err)
	}
	t.Cleanup(func() {
		if closeErr := exec.Close(); closeErr != nil {
			t.Errorf("close exec: %v", closeErr)
		}
	})
	srv := NewServer(cfg, st, exec, WithRateLimits(50, 50, time.Minute))
	bob := registerUser(t, srv, "Bob", "bob@example.test", firstPlanID(t, st))
	if _, err := st.UpdateUserStatus(ctx, bob.ID, store.UserStatusActive); err != nil {
		t.Fatalf("activate bob: %v", err)
	}
	bobCookie := loginCookie(t, srv, "bob@example.test", "Password123!")

	sftpRec := doAPIRequest(t, srv, http.MethodGet, "/api/panel/overview", nil, bobCookie)
	if sftpRec.Code != http.StatusOK {
		t.Fatalf("GET /api/panel/overview (sftp=true) = %d", sftpRec.Code)
	}
	var sftpPayload struct {
		Data service.PanelOverview `json:"data"`
	}
	if err := json.Unmarshal(sftpRec.Body.Bytes(), &sftpPayload); err != nil {
		t.Fatalf("unmarshal sftp overview: %v", err)
	}
	if !sftpPayload.Data.SFTPEnabled || sftpPayload.Data.SFTPHost != "sftp.example.my.id" || sftpPayload.Data.SFTPPort != 2222 || sftpPayload.Data.SFTPUsername != bob.Username {
		t.Fatalf("expected SFTP details when enabled, got %+v", sftpPayload.Data)
	}
	if sftpPayload.Data.WebTerminalURL != "https://term.example.my.id" {
		t.Fatalf("expected web_terminal_url https://term.example.my.id, got %q", sftpPayload.Data.WebTerminalURL)
	}
}

func TestPanelDomainsCRUDWithMockExecutor(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	plans, err := env.store.ListActivePlans(context.Background())
	if err != nil || len(plans) < 2 {
		t.Fatalf("ListActivePlans() len=%d err=%v", len(plans), err)
	}
	// Use Bisnis UMKM plan (max_domains = 3).
	aliceUser, aliceCookie := createActivePanelUser(t, env, "alice01", "alice01@example.test", plans[1].ID)

	// Create first subdomain.
	createRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]string{
		"subdomain":   "shop",
		"php_version": "8.3",
	}, aliceCookie)
	if createRec.Code != http.StatusCreated {
		t.Fatalf("POST /api/panel/domains = %d (%s)", createRec.Code, createRec.Body.String())
	}
	var createPayload struct {
		Data struct {
			Domain store.Domain `json:"domain"`
		} `json:"data"`
	}
	if err := json.Unmarshal(createRec.Body.Bytes(), &createPayload); err != nil {
		t.Fatalf("unmarshal create domain: %v", err)
	}
	dom := createPayload.Data.Domain
	if dom.FullDomain != "shop.example.my.id" || dom.PHPVersion != "8.3" || !dom.HasIndex {
		t.Fatalf("unexpected created domain: %+v", dom)
	}

	// Verify starter index.html exists in MockExecutor dataDir.
	indexPath := filepath.Join(env.cfg.DataDir, aliceUser.Username, "shop", "public_html", "index.html")
	if _, statErr := os.Stat(indexPath); statErr != nil {
		t.Fatalf("expected starter index.html at %s: %v", indexPath, statErr)
	}

	// List domains.
	listRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/domains", nil, aliceCookie)
	if listRec.Code != http.StatusOK {
		t.Fatalf("GET /api/panel/domains = %d", listRec.Code)
	}
	var listPayload struct {
		Data []store.Domain `json:"data"`
	}
	if err := json.Unmarshal(listRec.Body.Bytes(), &listPayload); err != nil {
		t.Fatalf("unmarshal list domains: %v", err)
	}
	if len(listPayload.Data) != 1 || listPayload.Data[0].Subdomain != "shop" {
		t.Fatalf("unexpected domain list: %+v", listPayload.Data)
	}

	// Switch PHP 8.3 -> 8.4 must not recreate a deleted starter index.html.
	if rmErr := os.Remove(indexPath); rmErr != nil {
		t.Fatalf("remove starter index.html: %v", rmErr)
	}
	domIDStr := strconv.FormatInt(dom.ID, 10)
	phpRec := doAPIRequest(t, env.server, http.MethodPatch, "/api/panel/domains/"+domIDStr+"/php", map[string]string{
		"php_version": "8.4",
	}, aliceCookie)
	if phpRec.Code != http.StatusOK {
		t.Fatalf("PATCH /api/panel/domains/%s/php = %d (%s)", domIDStr, phpRec.Code, phpRec.Body.String())
	}
	if _, statErr := os.Stat(indexPath); !os.IsNotExist(statErr) {
		t.Fatalf("expected SwitchDomainPHP not to recreate index.html, statErr=%v", statErr)
	}
	var phpPayload struct {
		Data struct {
			Domain store.Domain `json:"domain"`
		} `json:"data"`
	}
	if err := json.Unmarshal(phpRec.Body.Bytes(), &phpPayload); err != nil {
		t.Fatalf("unmarshal switch php: %v", err)
	}
	if phpPayload.Data.Domain.PHPVersion != "8.4" {
		t.Fatalf("expected php_version=8.4, got %s", phpPayload.Data.Domain.PHPVersion)
	}

	// Restore starter index.html for delete_files=false preservation assertion below.
	if writeErr := os.WriteFile(indexPath, []byte("custom"), 0o600); writeErr != nil {
		t.Fatalf("restore index.html: %v", writeErr)
	}

	// Delete with delete_files=false preserves files.
	delKeep := doAPIRequest(t, env.server, http.MethodDelete, "/api/panel/domains/"+domIDStr+"?delete_files=false", nil, aliceCookie)
	if delKeep.Code != http.StatusOK {
		t.Fatalf("DELETE domain (keep files) = %d (%s)", delKeep.Code, delKeep.Body.String())
	}
	if _, statErr := os.Stat(indexPath); statErr != nil {
		t.Fatalf("expected index.html preserved when delete_files=false: %v", statErr)
	}

	// Create another domain and delete with delete_files=true removes files.
	create2 := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]string{
		"subdomain":   "blog",
		"php_version": "8.2",
	}, aliceCookie)
	if create2.Code != http.StatusCreated {
		t.Fatalf("create second domain = %d", create2.Code)
	}
	var create2Payload struct {
		Data struct {
			Domain store.Domain `json:"domain"`
		} `json:"data"`
	}
	if err := json.Unmarshal(create2.Body.Bytes(), &create2Payload); err != nil {
		t.Fatalf("unmarshal second domain: %v", err)
	}
	dom2IDStr := strconv.FormatInt(create2Payload.Data.Domain.ID, 10)
	delPurge := doAPIRequest(t, env.server, http.MethodDelete, "/api/panel/domains/"+dom2IDStr+"?delete_files=true", nil, aliceCookie)
	if delPurge.Code != http.StatusOK {
		t.Fatalf("DELETE domain (delete_files=true) = %d (%s)", delPurge.Code, delPurge.Body.String())
	}
	if _, statErr := os.Stat(filepath.Join(env.cfg.DataDir, aliceUser.Username, "blog")); !os.IsNotExist(statErr) {
		t.Fatalf("expected blog directory removed when delete_files=true, statErr=%v", statErr)
	}
}

func TestPanelDomainsNegativeSecurityAndIDOR(t *testing.T) {
	t.Parallel()
	spy := newSpyExecutor(t)
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))
	starterPlanID := firstPlanID(t, env.store) // Starter Mahasiswa: max_domains = 1

	_, aliceCookie := createActivePanelUser(t, env, "alice01", "alice01@example.test", starterPlanID)
	_, bobCookie := createActivePanelUser(t, env, "bob02", "bob02@example.test", starterPlanID)

	// Invalid subdomains (dots, uppercase, hyphens, empty) rejected before Executor.
	badSubdomains := []string{"", "a.b", "sub.example", "..", "MySite", "-bad", "bad-", "a_b"}
	for _, sub := range badSubdomains {
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]string{
			"subdomain":   sub,
			"php_version": "8.3",
		}, aliceCookie)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("bad subdomain %q status = %d, want 400", sub, rec.Code)
		}
	}

	// Reserved subdomains rejected before Executor.
	reserved := []string{"www", "pma", "phpmyadmin", "admin", "panel", "api", "mail", "ftp", "sftp", "terminal"}
	for _, sub := range reserved {
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]string{
			"subdomain":   sub,
			"php_version": "8.3",
		}, aliceCookie)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("reserved subdomain %q status = %d, want 400", sub, rec.Code)
		}
	}

	// Unsupported PHP versions rejected before Executor.
	for _, php := range []string{"7.4", "8.1", "9.0"} {
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]string{
			"subdomain":   "validapp",
			"php_version": php,
		}, aliceCookie)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("unsupported PHP %q status = %d, want 400", php, rec.Code)
		}
	}
	if len(spy.calls) != 0 {
		t.Fatalf("expected 0 executor calls after validation rejections, got %v", spy.calls)
	}

	// Alice creates 1 domain (reaches max_domains = 1).
	createRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]string{
		"subdomain":   "aliceapp",
		"php_version": "8.3",
	}, aliceCookie)
	if createRec.Code != http.StatusCreated {
		t.Fatalf("create aliceapp = %d (%s)", createRec.Code, createRec.Body.String())
	}
	var createPayload struct {
		Data struct {
			Domain store.Domain `json:"domain"`
		} `json:"data"`
	}
	if err := json.Unmarshal(createRec.Body.Bytes(), &createPayload); err != nil {
		t.Fatalf("unmarshal aliceapp: %v", err)
	}
	aliceDomID := strconv.FormatInt(createPayload.Data.Domain.ID, 10)

	// Quota exceeded on second domain.
	spy.calls = nil
	quotaRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]string{
		"subdomain":   "aliceapp2",
		"php_version": "8.3",
	}, aliceCookie)
	if quotaRec.Code != http.StatusForbidden || decodeErrorCode(t, quotaRec) != "QUOTA_EXCEEDED" {
		t.Fatalf("quota exceeded = %d (%s), want 403 QUOTA_EXCEEDED", quotaRec.Code, quotaRec.Body.String())
	}

	// Unsupported PHP on PATCH rejected.
	badPatch := doAPIRequest(t, env.server, http.MethodPatch, "/api/panel/domains/"+aliceDomID+"/php", map[string]string{
		"php_version": "7.4",
	}, aliceCookie)
	if badPatch.Code != http.StatusBadRequest {
		t.Fatalf("PATCH unsupported PHP = %d, want 400", badPatch.Code)
	}

	// Cross-user IDOR: Bob cannot switch PHP or delete Alice's domain, and Bob cannot steal Alice's subdomain.
	idorPatch := doAPIRequest(t, env.server, http.MethodPatch, "/api/panel/domains/"+aliceDomID+"/php", map[string]string{
		"php_version": "8.4",
	}, bobCookie)
	if idorPatch.Code != http.StatusNotFound {
		t.Fatalf("IDOR PATCH = %d, want 404", idorPatch.Code)
	}
	idorDelete := doAPIRequest(t, env.server, http.MethodDelete, "/api/panel/domains/"+aliceDomID+"?delete_files=true", nil, bobCookie)
	if idorDelete.Code != http.StatusNotFound {
		t.Fatalf("IDOR DELETE = %d, want 404", idorDelete.Code)
	}
	dupSub := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]string{
		"subdomain":   "aliceapp",
		"php_version": "8.3",
	}, bobCookie)
	if dupSub.Code != http.StatusConflict {
		t.Fatalf("duplicate subdomain across users = %d, want 409", dupSub.Code)
	}

	if len(spy.calls) != 0 {
		t.Fatalf("expected 0 executor calls on quota/IDOR/conflict checks, got %v", spy.calls)
	}

	// Dynamic service hosts configured via WEB_TERMINAL_URL / PMA_URL are also reserved.
	customSpy := newSpyExecutor(t)
	customEnv := newTestEnvWithExecutor(t, false, customSpy, WithRateLimits(50, 50, time.Minute))
	customEnv.cfg.WebTerminalURL = "https://shell.example.my.id"
	customEnv.cfg.PMAURL = "https://dbadmin.example.my.id"
	customEnv.server = NewServer(customEnv.cfg, customEnv.store, customSpy, WithRateLimits(50, 50, time.Minute))
	_, carolCookie := createActivePanelUser(t, customEnv, "carol03", "carol03@example.test", starterPlanID)
	for _, sub := range []string{"shell", "dbadmin"} {
		rec := doAPIRequest(t, customEnv.server, http.MethodPost, "/api/panel/domains", map[string]string{
			"subdomain":   sub,
			"php_version": "8.3",
		}, carolCookie)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("dynamic reserved subdomain %q = %d (%s), want 400", sub, rec.Code, rec.Body.String())
		}
	}
	if len(customSpy.calls) != 0 {
		t.Fatalf("expected 0 executor calls for dynamic reserved subdomains, got %v", customSpy.calls)
	}
}

func TestPanelDatabasesCRUDAndAudit(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	spy := &spyExecutor{}
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))
	plans, err := env.store.ListActivePlans(ctx)
	if err != nil || len(plans) < 2 {
		t.Fatalf("ListActivePlans() len=%d err=%v", len(plans), err)
	}
	aliceUser, aliceCookie := createActivePanelUser(t, env, "alice01", "alice01@example.test", plans[1].ID)
	// Empty list includes pma_url and db_host.
	listRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/databases", nil, aliceCookie)
	if listRec.Code != http.StatusOK {
		t.Fatalf("GET /api/panel/databases = %d (%s)", listRec.Code, listRec.Body.String())
	}
	var listPayload struct {
		Data service.PanelDatabasesResponse `json:"data"`
	}
	if err := json.Unmarshal(listRec.Body.Bytes(), &listPayload); err != nil {
		t.Fatalf("unmarshal list: %v", err)
	}
	if len(listPayload.Data.Databases) != 0 || listPayload.Data.PMAURL != "https://pma.example.my.id" || listPayload.Data.DBHost != "localhost" {
		t.Fatalf("unexpected initial databases list: %+v", listPayload.Data)
	}

	// Create database.
	createRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/databases", map[string]string{
		"db_suffix": "shop_db",
	}, aliceCookie)
	if createRec.Code != http.StatusCreated {
		t.Fatalf("POST /api/panel/databases = %d (%s)", createRec.Code, createRec.Body.String())
	}
	var createPayload struct {
		Data service.CreateDatabaseResult `json:"data"`
	}
	if err := json.Unmarshal(createRec.Body.Bytes(), &createPayload); err != nil {
		t.Fatalf("unmarshal create: %v", err)
	}
	created := createPayload.Data
	expectedDB := aliceUser.Username + "_shop_db"
	if created.Database.DBName != expectedDB || created.Database.DBUser != expectedDB {
		t.Fatalf("unexpected db identifiers: %+v", created.Database)
	}
	if len(created.Password) < 12 {
		t.Fatalf("expected generated one-time password, got len=%d", len(created.Password))
	}

	// Reset password.
	spy.calls = nil
	resetRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/databases/"+strconv.FormatInt(created.Database.ID, 10)+"/reset-password", map[string]string{}, aliceCookie)
	if resetRec.Code != http.StatusOK {
		t.Fatalf("POST reset-password = %d (%s)", resetRec.Code, resetRec.Body.String())
	}
	var resetPayload struct {
		Data service.ResetDatabasePasswordResult `json:"data"`
	}
	if err := json.Unmarshal(resetRec.Body.Bytes(), &resetPayload); err != nil {
		t.Fatalf("unmarshal reset: %v", err)
	}
	if len(resetPayload.Data.Password) < 12 || resetPayload.Data.Password == created.Password {
		t.Fatalf("expected distinct new password")
	}
	if len(spy.calls) != 1 || spy.calls[0] != "reset_db:"+expectedDB {
		t.Fatalf("unexpected executor calls on reset: %v", spy.calls)
	}

	// Audit logs must record actions without leaking passwords.
	logs, total, err := env.store.ListAuditLogs(ctx, 20, 0)
	if err != nil || total < 2 {
		t.Fatalf("ListAuditLogs() total=%d err=%v", total, err)
	}
	for _, entry := range logs {
		if entry.Details == created.Password || entry.Details == resetPayload.Data.Password {
			t.Fatalf("audit log leaked database password: %+v", entry)
		}
	}

	// Delete database.
	spy.calls = nil
	delRec := doAPIRequest(t, env.server, http.MethodDelete, "/api/panel/databases/"+strconv.FormatInt(created.Database.ID, 10), nil, aliceCookie)
	if delRec.Code != http.StatusOK {
		t.Fatalf("DELETE /api/panel/databases/:id = %d (%s)", delRec.Code, delRec.Body.String())
	}
	if len(spy.calls) != 1 || spy.calls[0] != "delete_db:"+expectedDB+":"+expectedDB {
		t.Fatalf("expected Executor.DeleteDatabase before SQLite delete, got %v", spy.calls)
	}

	remaining, err := env.store.ListUserDatabases(ctx, created.Database.UserID)
	if err != nil {
		t.Fatalf("ListUserDatabases: %v", err)
	}
	if len(remaining) != 0 {
		t.Fatalf("expected 0 remaining databases, got %d", len(remaining))
	}
}

func TestPanelDatabasesNegativeSecurity(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	spy := &spyExecutor{}
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store) // Starter Mahasiswa: max_databases = 2.

	// Set 16-char legacy username so 16 + '_' + 16 = 33 chars (> 32 max identifier length).
	alice16, aliceCookie := createActivePanelUser(t, env, "alice16", "alice16@example.test", planID)
	if _, err := env.store.DB().ExecContext(ctx, `UPDATE users SET username = 'alice12345678901' WHERE id = ?`, alice16.ID); err != nil {
		t.Fatalf("set 16-char username: %v", err)
	}
	_, bobCookie := createActivePanelUser(t, env, "bobuser01", "bob01@example.test", planID)

	badSuffixes := []string{
		"",
		"UPPER",
		"with-dash",
		"with.dot",
		"app; DROP TABLE users;--",
		"app`test",
		"too_long_suffix17", // 17 chars (> 16 max suffix)
		"1234567890123456",  // 16 chars -> 16 + 1 + 16 = 33 chars (> 32 max identifier)
	}
	for _, suffix := range badSuffixes {
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/databases", map[string]string{
			"db_suffix": suffix,
		}, aliceCookie)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("bad db_suffix %q = %d (%s), want 400", suffix, rec.Code, rec.Body.String())
		}
	}
	if len(spy.calls) != 0 {
		t.Fatalf("expected 0 executor calls after invalid suffixes, got %v", spy.calls)
	}

	// Create 1 valid database (reaches max_databases = 1).
	createRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/databases", map[string]string{
		"db_suffix": "app1",
	}, aliceCookie)
	if createRec.Code != http.StatusCreated {
		t.Fatalf("create app1 = %d (%s)", createRec.Code, createRec.Body.String())
	}
	var createPayload struct {
		Data service.CreateDatabaseResult `json:"data"`
	}
	if err := json.Unmarshal(createRec.Body.Bytes(), &createPayload); err != nil {
		t.Fatalf("unmarshal create: %v", err)
	}
	aliceDBID := strconv.FormatInt(createPayload.Data.Database.ID, 10)

	// Duplicate DB conflict when quota allows (bump plan to Bisnis UMKM first to test 409 specifically).
	plans, err := env.store.ListActivePlans(ctx)
	if err != nil || len(plans) < 2 {
		t.Fatalf("ListActivePlans: %v", err)
	}
	if _, err := env.store.UpdateUserPlan(ctx, createPayload.Data.Database.UserID, plans[1].ID); err != nil {
		t.Fatalf("upgrade plan: %v", err)
	}
	spy.calls = nil
	dupRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/databases", map[string]string{
		"db_suffix": "app1",
	}, aliceCookie)
	if dupRec.Code != http.StatusConflict {
		t.Fatalf("duplicate db = %d (%s), want 409", dupRec.Code, dupRec.Body.String())
	}

	// Downgrade back to Starter Mahasiswa (max_databases = 2): second DB succeeds, third hits quota.
	if _, err := env.store.UpdateUserPlan(ctx, createPayload.Data.Database.UserID, planID); err != nil {
		t.Fatalf("downgrade plan: %v", err)
	}
	secondRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/databases", map[string]string{
		"db_suffix": "app2",
	}, aliceCookie)
	if secondRec.Code != http.StatusCreated {
		t.Fatalf("second db = %d (%s), want 201", secondRec.Code, secondRec.Body.String())
	}
	spy.calls = nil
	quotaRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/databases", map[string]string{
		"db_suffix": "app3",
	}, aliceCookie)
	if quotaRec.Code != http.StatusForbidden || decodeErrorCode(t, quotaRec) != "QUOTA_EXCEEDED" {
		t.Fatalf("quota exceeded = %d (%s), want 403 QUOTA_EXCEEDED", quotaRec.Code, quotaRec.Body.String())
	}

	// Cross-user IDOR: Bob cannot reset password or delete Alice's database.
	idorReset := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/databases/"+aliceDBID+"/reset-password", map[string]string{}, bobCookie)
	if idorReset.Code != http.StatusNotFound {
		t.Fatalf("IDOR reset-password = %d, want 404", idorReset.Code)
	}
	idorDelete := doAPIRequest(t, env.server, http.MethodDelete, "/api/panel/databases/"+aliceDBID, nil, bobCookie)
	if idorDelete.Code != http.StatusNotFound {
		t.Fatalf("IDOR delete = %d, want 404", idorDelete.Code)
	}

	if len(spy.calls) != 0 {
		t.Fatalf("expected 0 executor calls on conflict/quota/IDOR checks, got %v", spy.calls)
	}
}

func TestPanelActivityIsolationRedactionAndFailedLogin(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)

	alice, aliceCookie := createActivePanelUser(t, env, "alice02", "alice02@example.test", planID)
	bob, bobCookie := createActivePanelUser(t, env, "bob02", "bob02@example.test", planID)
	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	// Admin updates Alice's plan and starts impersonation.
	if rec := doAPIRequest(t, env.server, http.MethodPatch, "/api/admin/users/"+strconv.FormatInt(alice.ID, 10)+"/plan", map[string]int64{"plan_id": planID}, adminCookie); rec.Code != http.StatusOK {
		t.Fatalf("admin update plan = %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(alice.ID, 10)+"/impersonate", map[string]any{}, adminCookie); rec.Code != http.StatusOK {
		t.Fatalf("admin impersonate = %d (%s)", rec.Code, rec.Body.String())
	}

	// Bob creates a domain (must never appear in Alice's activity).
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]string{
		"subdomain":   "bobsite",
		"php_version": "8.3",
	}, bobCookie); rec.Code != http.StatusCreated {
		t.Fatalf("bob create domain = %d (%s)", rec.Code, rec.Body.String())
	}

	// Failed login attempt against Alice must never store the wrong password secret.
	const wrongSecret = "SuperSecretWrongPass!99"
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"email":    "alice02@example.test",
		"password": wrongSecret,
	}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("wrong login = %d, want 401", rec.Code)
	}

	// Alice cannot hijack Bob's activity via ?user_id=.
	actRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/activity?user_id="+strconv.FormatInt(bob.ID, 10)+"&limit=50", nil, aliceCookie)
	if actRec.Code != http.StatusOK {
		t.Fatalf("GET /api/panel/activity = %d (%s)", actRec.Code, actRec.Body.String())
	}

	rawBody := actRec.Body.String()
	if strings.Contains(rawBody, "bobsite") || strings.Contains(rawBody, bob.Username) {
		t.Fatalf("IDOR leak in /api/panel/activity: %s", rawBody)
	}
	if strings.Contains(rawBody, "admin@example.my.id") || strings.Contains(rawBody, "actor_username") || strings.Contains(rawBody, `"actor_label":"admin"`) {
		t.Fatalf("admin identity leaked in /api/panel/activity: %s", rawBody)
	}
	if strings.Contains(rawBody, wrongSecret) {
		t.Fatalf("failed login secret leaked in /api/panel/activity: %s", rawBody)
	}

	var actPayload struct {
		Data service.PanelActivityPage `json:"data"`
	}
	if err := json.Unmarshal(actRec.Body.Bytes(), &actPayload); err != nil {
		t.Fatalf("unmarshal activity: %v", err)
	}

	var sawLogin, sawFailedLogin, sawAdminPlan, sawImpersonate bool
	for _, item := range actPayload.Data.Items {
		if item.Action == "auth.login" {
			sawLogin = true
			if item.ByAdmin || item.IPAddress == "" {
				t.Fatalf("expected client login activity to retain ip_address, got %+v", item)
			}
		}
		if item.Action == "auth.login_failed" {
			sawFailedLogin = true
			if item.ByAdmin || item.IPAddress == "" {
				t.Fatalf("expected failed login activity to retain ip_address, got %+v", item)
			}
		}
		if item.Action == "user.update_plan" {
			sawAdminPlan = true
			if !item.ByAdmin || item.ActorLabel != "Admin HostPanel" || item.IPAddress != "" {
				t.Fatalf("expected redacted Admin HostPanel label and empty ip_address, got %+v", item)
			}
		}
		if item.Action == "admin.impersonate_start" {
			sawImpersonate = true
			if !item.ByAdmin || item.ActorLabel != "Admin HostPanel" || item.IPAddress != "" {
				t.Fatalf("expected redacted Admin HostPanel label and empty ip_address for impersonate, got %+v", item)
			}
		}
	}
	if !sawLogin || !sawFailedLogin || !sawAdminPlan || !sawImpersonate {
		t.Fatalf("missing expected activity items: login=%v failed=%v adminPlan=%v imp=%v", sawLogin, sawFailedLogin, sawAdminPlan, sawImpersonate)
	}

	// Verify underlying DB row for admin action actually recorded a non-empty IP (proving active redaction).
	var adminRowIP string
	if err := env.store.DB().QueryRowContext(ctx, `SELECT ip_address FROM audit_logs WHERE action = 'user.update_plan' AND target_user_id = ? LIMIT 1`, alice.ID).Scan(&adminRowIP); err != nil {
		t.Fatalf("query admin audit_log ip: %v", err)
	}
	if adminRowIP == "" {
		t.Fatal("expected underlying audit_logs row for user.update_plan to record admin IP")
	}

	// Verify raw audit_logs table never stored wrongSecret.
	var leakCount int
	if err := env.store.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM audit_logs WHERE details LIKE ? OR target_id LIKE ?`, "%"+wrongSecret+"%", "%"+wrongSecret+"%").Scan(&leakCount); err != nil {
		t.Fatalf("query audit_logs secret check: %v", err)
	}
	if leakCount != 0 {
		t.Fatalf("expected 0 secret leaks in audit_logs, got %d", leakCount)
	}

	// Impersonation: DB password reset blocked (403) and panel action attributed to admin with redacted IP.
	dbRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/databases", map[string]string{"db_suffix": "imptest"}, aliceCookie)
	if dbRec.Code != http.StatusCreated {
		t.Fatalf("create db = %d (%s)", dbRec.Code, dbRec.Body.String())
	}
	var dbPayload struct {
		Data struct {
			Database store.ClientDatabase `json:"database"`
		} `json:"data"`
	}
	if err := json.Unmarshal(dbRec.Body.Bytes(), &dbPayload); err != nil {
		t.Fatalf("unmarshal db: %v", err)
	}
	impRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(alice.ID, 10)+"/impersonate", map[string]any{}, adminCookie)
	if impRec.Code != http.StatusOK {
		t.Fatalf("start impersonation = %d (%s)", impRec.Code, impRec.Body.String())
	}
	impCookie := findCookie(impRec, "hp_session")
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/databases/"+strconv.FormatInt(dbPayload.Data.Database.ID, 10)+"/reset-password", map[string]any{}, impCookie); rec.Code != http.StatusForbidden {
		t.Fatalf("impersonated db reset-password = %d, want 403", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodPut, "/api/panel/php/options", map[string]any{
		"display_errors":     false,
		"memory_limit_mb":    128,
		"max_execution_time": 30,
	}, impCookie); rec.Code != http.StatusOK {
		t.Fatalf("impersonated update php options = %d (%s)", rec.Code, rec.Body.String())
	}
	actRec2 := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/activity?limit=20", nil, aliceCookie)
	if actRec2.Code != http.StatusOK {
		t.Fatalf("GET activity 2 = %d (%s)", actRec2.Code, actRec2.Body.String())
	}
	var actPage2 struct {
		Data service.PanelActivityPage `json:"data"`
	}
	if err := json.Unmarshal(actRec2.Body.Bytes(), &actPage2); err != nil {
		t.Fatalf("unmarshal activity 2: %v", err)
	}
	foundImpPHP := false
	for _, item := range actPage2.Data.Items {
		if item.Action == "php.update_options" {
			foundImpPHP = true
			if !item.ByAdmin || item.ActorLabel != "Admin HostPanel" || item.IPAddress != "" {
				t.Fatalf("expected impersonated php.update_options attributed to admin with redacted ip, got %+v", item)
			}
		}
	}
	if !foundImpPHP {
		t.Fatalf("expected php.update_options activity item after impersonation")
	}
}

func TestPanelLogsAndActivityRateLimiting(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)

	_, aliceCookie := createActivePanelUser(t, env, "alice03", "alice03@example.test", planID)
	_, bobCookie := createActivePanelUser(t, env, "bob03", "bob03@example.test", planID)

	// /api/panel/logs allows 45 req/min per user; 46th is 429 RATE_LIMITED; Bob on same IP is unaffected.
	for i := 0; i < 45; i++ {
		rec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/logs", nil, aliceCookie)
		if rec.Code != http.StatusOK {
			t.Fatalf("alice logs req %d = %d (%s), want 200", i+1, rec.Code, rec.Body.String())
		}
	}
	logs46 := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/logs", nil, aliceCookie)
	if logs46.Code != http.StatusTooManyRequests || decodeErrorCode(t, logs46) != "RATE_LIMITED" {
		t.Fatalf("alice logs req 46 = %d (%s), want 429 RATE_LIMITED", logs46.Code, logs46.Body.String())
	}
	bobLogs := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/logs", nil, bobCookie)
	if bobLogs.Code != http.StatusOK {
		t.Fatalf("bob logs on same IP = %d (%s), want 200", bobLogs.Code, bobLogs.Body.String())
	}

	// /api/panel/activity allows 60 req/min per user; 61st is 429 RATE_LIMITED; Bob on same IP is unaffected.
	for i := 0; i < 60; i++ {
		rec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/activity", nil, aliceCookie)
		if rec.Code != http.StatusOK {
			t.Fatalf("alice activity req %d = %d (%s), want 200", i+1, rec.Code, rec.Body.String())
		}
	}
	act61 := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/activity", nil, aliceCookie)
	if act61.Code != http.StatusTooManyRequests || decodeErrorCode(t, act61) != "RATE_LIMITED" {
		t.Fatalf("alice activity req 61 = %d (%s), want 429 RATE_LIMITED", act61.Code, act61.Body.String())
	}
	bobAct := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/activity", nil, bobCookie)
	if bobAct.Code != http.StatusOK {
		t.Fatalf("bob activity on same IP = %d (%s), want 200", bobAct.Code, bobAct.Body.String())
	}
}

func TestDomainSettingsAndPHPPreservation(t *testing.T) {
	t.Parallel()
	spy := newSpyExecutor(t)
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)

	alice, aliceCookie := createActivePanelUser(t, env, "alice04", "alice04@example.test", planID)
	_, bobCookie := createActivePanelUser(t, env, "bob04", "bob04@example.test", planID)

	createRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]string{
		"subdomain":   "laravelapp",
		"php_version": "8.3",
	}, aliceCookie)
	if createRec.Code != http.StatusCreated {
		t.Fatalf("create domain = %d (%s)", createRec.Code, createRec.Body.String())
	}
	var createResp struct {
		Data struct {
			Domain store.Domain `json:"domain"`
		} `json:"data"`
	}
	if err := json.Unmarshal(createRec.Body.Bytes(), &createResp); err != nil {
		t.Fatalf("unmarshal create domain: %v", err)
	}
	domID := strconv.FormatInt(createResp.Data.Domain.ID, 10)

	// Invalid subpaths rejected with 400 and zero UpdateVhostConfig calls.
	spy.vhostConfigCalls = nil
	for _, bad := range []string{"../etc", "/public", "public/", "a//b", ".logs"} {
		rec := doAPIRequest(t, env.server, http.MethodPatch, "/api/panel/domains/"+domID+"/settings", map[string]any{
			"docroot_subpath":  bad,
			"maintenance_mode": false,
		}, aliceCookie)
		if rec.Code != http.StatusBadRequest || decodeErrorCode(t, rec) != "VALIDATION_ERROR" {
			t.Fatalf("bad subpath %q = %d (%s), want 400 VALIDATION_ERROR", bad, rec.Code, rec.Body.String())
		}
	}
	if len(spy.vhostConfigCalls) != 0 {
		t.Fatalf("expected 0 vhost config calls on validation failure, got %v", spy.vhostConfigCalls)
	}

	// IDOR check: Bob cannot modify Alice's domain settings.
	idorRec := doAPIRequest(t, env.server, http.MethodPatch, "/api/panel/domains/"+domID+"/settings", map[string]any{
		"docroot_subpath":  "public",
		"maintenance_mode": true,
	}, bobCookie)
	if idorRec.Code != http.StatusNotFound {
		t.Fatalf("IDOR update settings = %d, want 404", idorRec.Code)
	}

	// Create public/index.php so has_index verifies the custom docroot.
	pubDir := filepath.Join(env.cfg.DataDir, alice.Username, "laravelapp", "public_html", "public")
	if err := os.MkdirAll(pubDir, 0o750); err != nil {
		t.Fatalf("mkdir pubDir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(pubDir, "index.php"), []byte("<?php echo 'ok';"), 0o600); err != nil {
		t.Fatalf("write index.php: %v", err)
	}

	setRec := doAPIRequest(t, env.server, http.MethodPatch, "/api/panel/domains/"+domID+"/settings", map[string]any{
		"docroot_subpath":  "public",
		"maintenance_mode": true,
	}, aliceCookie)
	if setRec.Code != http.StatusOK {
		t.Fatalf("update settings = %d (%s)", setRec.Code, setRec.Body.String())
	}
	var setResp struct {
		Data struct {
			Domain store.Domain `json:"domain"`
		} `json:"data"`
	}
	if err := json.Unmarshal(setRec.Body.Bytes(), &setResp); err != nil {
		t.Fatalf("unmarshal setResp: %v", err)
	}
	if setResp.Data.Domain.DocrootSubpath != "public" || !setResp.Data.Domain.MaintenanceMode || !setResp.Data.Domain.HasIndex {
		t.Fatalf("unexpected domain after settings update: %+v", setResp.Data.Domain)
	}

	// Switching PHP version MUST preserve docroot_subpath and maintenance_mode.
	spy.vhostConfigCalls = nil
	phpRec := doAPIRequest(t, env.server, http.MethodPatch, "/api/panel/domains/"+domID+"/php", map[string]string{
		"php_version": "8.4",
	}, aliceCookie)
	if phpRec.Code != http.StatusOK {
		t.Fatalf("switch php = %d (%s)", phpRec.Code, phpRec.Body.String())
	}
	wantCall := "update_vhost:" + alice.Username + ":laravelapp:8.4:public:on"
	if len(spy.vhostConfigCalls) != 1 || spy.vhostConfigCalls[0] != wantCall {
		t.Fatalf("vhostConfigCalls = %v, want [%s]", spy.vhostConfigCalls, wantCall)
	}
	var phpResp struct {
		Data struct {
			Domain store.Domain `json:"domain"`
		} `json:"data"`
	}
	if err := json.Unmarshal(phpRec.Body.Bytes(), &phpResp); err != nil {
		t.Fatalf("unmarshal phpResp: %v", err)
	}
	if phpResp.Data.Domain.DocrootSubpath != "public" || !phpResp.Data.Domain.MaintenanceMode || phpResp.Data.Domain.PHPVersion != "8.4" {
		t.Fatalf("switch php lost settings: %+v", phpResp.Data.Domain)
	}
}

func TestPHPOptionsAndExtensionsEndpoints(t *testing.T) {
	t.Parallel()
	spy := newSpyExecutor(t)
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	plan, err := env.store.GetPlanByID(context.Background(), planID)
	if err != nil {
		t.Fatalf("GetPlanByID: %v", err)
	}

	alice, aliceCookie := createActivePanelUser(t, env, "alice05", "alice05@example.test", planID)

	getRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/php/options", nil, aliceCookie)
	if getRec.Code != http.StatusOK {
		t.Fatalf("GET php options = %d (%s)", getRec.Code, getRec.Body.String())
	}
	var getResp struct {
		Data service.PHPOptionsResponse `json:"data"`
	}
	if err := json.Unmarshal(getRec.Body.Bytes(), &getResp); err != nil {
		t.Fatalf("unmarshal php options: %v", err)
	}
	wantUpload := service.EffectiveMaxUploadMB(&plan)
	if getResp.Data.DisplayErrors || getResp.Data.MemoryLimitMB != 128 || getResp.Data.MaxExecutionTime != 30 || getResp.Data.UploadMaxMB != wantUpload || getResp.Data.PostMaxMB != wantUpload+2 {
		t.Fatalf("unexpected default php options: %+v", getResp.Data)
	}

	// Reject invalid allowlist values.
	badRec := doAPIRequest(t, env.server, http.MethodPut, "/api/panel/php/options", map[string]any{
		"display_errors":     true,
		"memory_limit_mb":    512,
		"max_execution_time": 30,
	}, aliceCookie)
	if badRec.Code != http.StatusBadRequest || decodeErrorCode(t, badRec) != "VALIDATION_ERROR" {
		t.Fatalf("invalid memory_limit_mb = %d (%s), want 400", badRec.Code, badRec.Body.String())
	}

	// Valid update persists and calls UpdateUserPHPConfig.
	spy.phpConfigCalls = nil
	putRec := doAPIRequest(t, env.server, http.MethodPut, "/api/panel/php/options", map[string]any{
		"display_errors":     true,
		"memory_limit_mb":    256,
		"max_execution_time": 60,
	}, aliceCookie)
	if putRec.Code != http.StatusOK {
		t.Fatalf("PUT php options = %d (%s)", putRec.Code, putRec.Body.String())
	}
	wantPHPCall := "update_php:" + alice.Username + ":on:256:60:" + strconv.Itoa(wantUpload)
	if len(spy.phpConfigCalls) != 1 || spy.phpConfigCalls[0] != wantPHPCall {
		t.Fatalf("phpConfigCalls = %v, want [%s]", spy.phpConfigCalls, wantPHPCall)
	}

	// Extensions endpoint caches per version for 5 minutes and rejects unsupported versions.
	spy.phpExtCalls = nil
	ext1 := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/php/extensions?version=8.4", nil, aliceCookie)
	if ext1.Code != http.StatusOK {
		t.Fatalf("GET php extensions 8.4 = %d (%s)", ext1.Code, ext1.Body.String())
	}
	ext2 := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/php/extensions?version=8.4", nil, aliceCookie)
	if ext2.Code != http.StatusOK {
		t.Fatalf("second GET php extensions 8.4 = %d (%s)", ext2.Code, ext2.Body.String())
	}
	if len(spy.phpExtCalls) != 1 {
		t.Fatalf("expected cached ListPHPExtensions (1 call), got %d (%v)", len(spy.phpExtCalls), spy.phpExtCalls)
	}

	badExt := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/php/extensions?version=7.4", nil, aliceCookie)
	if badExt.Code != http.StatusBadRequest {
		t.Fatalf("GET php extensions 7.4 = %d, want 400", badExt.Code)
	}
}
