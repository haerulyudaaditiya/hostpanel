package handler

import (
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
)

func TestDomainEnvEndpoints(t *testing.T) {
	t.Parallel()

	mockDataDir := filepath.Join(t.TempDir(), "mock-hosting")
	mockExec, err := executor.NewMockExecutor(config.Config{
		AppEnv:             config.EnvDev,
		BaseDomain:         "example.my.id",
		EnabledPHPVersions: []string{"8.2", "8.3", "8.4"},
		DefaultPHPVersion:  "8.3",
		DataDir:            mockDataDir,
	})
	if err != nil {
		t.Fatalf("NewMockExecutor: %v", err)
	}

	env := newTestEnvWithExecutor(t, false, mockExec, WithRateLimits(100, 100, time.Minute))
	ctx := context.Background()
	planID := firstPlanID(t, env.store)
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	createActiveClient := func(email string) (int64, string, *http.Cookie) {
		reg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
			"name":     "Env Tester",
			"email":    email,
			"password": "Password123!",
		})
		if reg.Code != http.StatusCreated {
			t.Fatalf("register %s = %d", email, reg.Code)
		}
		ck := findCookie(reg, "hp_session")
		u, err := env.store.GetUserByEmail(ctx, email)
		if err != nil {
			t.Fatalf("get %s: %v", email, err)
		}
		if _, err := env.store.MarkEmailVerified(ctx, u.ID); err != nil {
			t.Fatalf("verify %s: %v", email, err)
		}
		if onb := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/onboarding", map[string]any{"plan_id": planID}, ck); onb.Code != http.StatusOK {
			t.Fatalf("onboard %s = %d", email, onb.Code)
		}
		if _, err := env.store.ActivatePendingUser(ctx, u.ID); err != nil {
			t.Fatalf("activate %s: %v", email, err)
		}
		u, err = env.store.GetUserByID(ctx, u.ID)
		if err != nil {
			t.Fatalf("reload %s: %v", email, err)
		}
		return u.ID, u.Username, ck
	}

	userAID, userAName, ckA := createActiveClient("enva@example.test")
	_, _, ckB := createActiveClient("envb@example.test")

	createDom := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]any{
		"subdomain":   "envapp",
		"php_version": "8.3",
	}, ckA)
	if createDom.Code != http.StatusCreated {
		t.Fatalf("create domain = %d body=%s", createDom.Code, createDom.Body.String())
	}
	var domResp struct {
		Data struct {
			Domain struct {
				ID int64 `json:"id"`
			} `json:"domain"`
		} `json:"data"`
	}
	if err := json.Unmarshal(createDom.Body.Bytes(), &domResp); err != nil {
		t.Fatalf("decode domain: %v", err)
	}
	domainID := domResp.Data.Domain.ID
	envURL := "/api/panel/domains/" + strconv.FormatInt(domainID, 10) + "/env"
	pubDir := filepath.Join(env.cfg.HostingDataDir(), userAName, "envapp", "public_html")
	if err := os.MkdirAll(pubDir, 0o750); err != nil {
		t.Fatalf("mkdir public_html: %v", err)
	}

	// Initially absent and detects Laravel .env.example.
	examplePath := filepath.Join(pubDir, ".env.example")
	if err := os.WriteFile(examplePath, []byte("APP_ENV=local\nAPP_KEY=\n"), 0o640); err != nil {
		t.Fatalf("write .env.example: %v", err)
	}
	getAbsent := doAPIRequest(t, env.server, http.MethodGet, envURL, nil, ckA)
	if getAbsent.Code != http.StatusOK {
		t.Fatalf("GET absent = %d body=%s", getAbsent.Code, getAbsent.Body.String())
	}
	var absentBody struct {
		Data service.DomainEnvResponse `json:"data"`
	}
	if err := json.Unmarshal(getAbsent.Body.Bytes(), &absentBody); err != nil {
		t.Fatalf("decode absent: %v", err)
	}
	if absentBody.Data.Exists {
		t.Fatalf("expected exists=false")
	}
	if !absentBody.Data.ExampleExists || absentBody.Data.ExampleFilename != ".env.example" || !strings.Contains(absentBody.Data.ExampleContent, "APP_ENV=local") {
		t.Fatalf("unexpected example payload: %+v", absentBody.Data)
	}

	// Falls back to CodeIgniter 4 `env` file when .env.example is absent.
	if err := os.Remove(examplePath); err != nil {
		t.Fatalf("remove .env.example: %v", err)
	}
	ciEnvPath := filepath.Join(pubDir, "env")
	if err := os.WriteFile(ciEnvPath, []byte("CI_ENVIRONMENT = production\napp.baseURL = 'https://envapp.example.my.id'\n"), 0o640); err != nil {
		t.Fatalf("write ci4 env: %v", err)
	}
	getCI := doAPIRequest(t, env.server, http.MethodGet, envURL, nil, ckA)
	if getCI.Code != http.StatusOK {
		t.Fatalf("GET ci4 example = %d", getCI.Code)
	}
	var ciBody struct {
		Data service.DomainEnvResponse `json:"data"`
	}
	if err := json.Unmarshal(getCI.Body.Bytes(), &ciBody); err != nil {
		t.Fatalf("decode ci4: %v", err)
	}
	if !ciBody.Data.ExampleExists || ciBody.Data.ExampleFilename != "env" {
		t.Fatalf("expected ci4 starter env, got %+v", ciBody.Data)
	}

	// Skips non-regular `env/` directory cleanly.
	if err := os.Remove(ciEnvPath); err != nil {
		t.Fatalf("remove ci4 env: %v", err)
	}
	if err := os.Mkdir(ciEnvPath, 0o750); err != nil {
		t.Fatalf("mkdir env/: %v", err)
	}
	getDir := doAPIRequest(t, env.server, http.MethodGet, envURL, nil, ckA)
	if getDir.Code != http.StatusOK {
		t.Fatalf("GET with env dir = %d", getDir.Code)
	}
	var dirBody struct {
		Data service.DomainEnvResponse `json:"data"`
	}
	if err := json.Unmarshal(getDir.Body.Bytes(), &dirBody); err != nil {
		t.Fatalf("decode dirBody: %v", err)
	}
	if dirBody.Data.ExampleExists {
		t.Fatalf("expected env directory to be ignored")
	}

	// Save valid content with CRLF, comment, and CI4 dotted keys.
	secretVal := "SuperSecretTokenValue98765"
	rawEnv := "# App config\r\nAPP_ENV=production\r\nAPP_SECRET=" + secretVal + "\r\napp.baseURL = 'https://envapp.example.my.id'\r\ndatabase.default.hostname = 127.0.0.1\r\n"
	putOK := doAPIRequest(t, env.server, http.MethodPut, envURL, map[string]any{"content": rawEnv}, ckA)
	if putOK.Code != http.StatusOK {
		t.Fatalf("PUT valid = %d body=%s", putOK.Code, putOK.Body.String())
	}

	// File stored with LF line endings and 0660/umask-safe mode with zero world bits.
	envFilePath := filepath.Join(pubDir, ".env")
	diskBytes, err := os.ReadFile(envFilePath)
	if err != nil {
		t.Fatalf("read saved .env: %v", err)
	}
	if strings.Contains(string(diskBytes), "\r") {
		t.Fatalf("expected CRLF normalized to LF")
	}
	info, err := os.Stat(envFilePath)
	if err != nil {
		t.Fatalf("stat .env: %v", err)
	}
	if got := info.Mode().Perm(); got&0o007 != 0 || got&^0o660 != 0 || got&0o600 != 0o600 {
		t.Fatalf("mode = %04o, want subset of 0660 with owner rw and zero world bits", got)
	}

	// Reload via GET returns saved content.
	getSaved := doAPIRequest(t, env.server, http.MethodGet, envURL, nil, ckA)
	if getSaved.Code != http.StatusOK {
		t.Fatalf("GET saved = %d", getSaved.Code)
	}
	var savedBody struct {
		Data service.DomainEnvResponse `json:"data"`
	}
	if err := json.Unmarshal(getSaved.Body.Bytes(), &savedBody); err != nil {
		t.Fatalf("decode saved: %v", err)
	}
	if !savedBody.Data.Exists || savedBody.Data.Content != string(diskBytes) {
		t.Fatalf("unexpected saved response: %+v", savedBody.Data)
	}

	// Audit log records domain.env_updated without secret values.
	logs, _, err := env.store.ListAuditLogs(ctx, 50, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	foundAudit := false
	for _, l := range logs {
		if l.Action == "domain.env_updated" && l.TargetID == strconv.FormatInt(domainID, 10) {
			foundAudit = true
			if strings.Contains(l.Details, secretVal) || strings.Contains(l.Details, "APP_SECRET") {
				t.Fatalf("audit log leaked env secret: %s", l.Details)
			}
			if !strings.Contains(l.Details, "subdomain=envapp") || !strings.Contains(l.Details, "lines=") {
				t.Fatalf("unexpected audit details: %s", l.Details)
			}
		}
	}
	if !foundAudit {
		t.Fatalf("expected domain.env_updated audit log")
	}

	// Validation: invalid line number reported.
	putBadLine := doAPIRequest(t, env.server, http.MethodPut, envURL, map[string]any{
		"content": "APP_ENV=production\nNOT_A_PAIR\n",
	}, ckA)
	if putBadLine.Code != http.StatusBadRequest || !strings.Contains(putBadLine.Body.String(), "baris 2") {
		t.Fatalf("PUT invalid line = %d body=%s", putBadLine.Code, putBadLine.Body.String())
	}

	// Validation: invalid key rejected.
	putBadKey := doAPIRequest(t, env.server, http.MethodPut, envURL, map[string]any{
		"content": "1INVALID=val\n",
	}, ckA)
	if putBadKey.Code != http.StatusBadRequest {
		t.Fatalf("PUT invalid key = %d body=%s", putBadKey.Code, putBadKey.Body.String())
	}

	// Validation: null byte rejected.
	putNull := doAPIRequest(t, env.server, http.MethodPut, envURL, map[string]any{
		"content": "APP_ENV=prod\x00uct",
	}, ckA)
	if putNull.Code != http.StatusBadRequest {
		t.Fatalf("PUT null byte = %d body=%s", putNull.Code, putNull.Body.String())
	}

	// Validation: > 64 KiB rejected.
	bigContent := "BIG_VAL=" + strings.Repeat("a", service.MaxDomainEnvBytes)
	putBig := doAPIRequest(t, env.server, http.MethodPut, envURL, map[string]any{
		"content": bigContent,
	}, ckA)
	if putBig.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("PUT >64KB = %d body=%s", putBig.Code, putBig.Body.String())
	}

	// Cross-user IDOR rejected (404) on both GET and PUT.
	if res := doAPIRequest(t, env.server, http.MethodGet, envURL, nil, ckB); res.Code != http.StatusNotFound {
		t.Fatalf("IDOR GET = %d, want 404", res.Code)
	}
	if res := doAPIRequest(t, env.server, http.MethodPut, envURL, map[string]any{"content": "A=1"}, ckB); res.Code != http.StatusNotFound {
		t.Fatalf("IDOR PUT = %d, want 404", res.Code)
	}

	// Admin impersonation blocked (403) on both GET and PUT.
	impRes := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(userAID, 10)+"/impersonate", map[string]any{}, adminCk)
	if impRes.Code != http.StatusOK {
		t.Fatalf("impersonate = %d body=%s", impRes.Code, impRes.Body.String())
	}
	impCk := findCookie(impRes, "hp_session")
	if res := doAPIRequest(t, env.server, http.MethodGet, envURL, nil, impCk); res.Code != http.StatusForbidden {
		t.Fatalf("impersonated GET = %d, want 403", res.Code)
	}
	if res := doAPIRequest(t, env.server, http.MethodPut, envURL, map[string]any{"content": "A=1"}, impCk); res.Code != http.StatusForbidden {
		t.Fatalf("impersonated PUT = %d, want 403", res.Code)
	}

	// Symlink .env rejected (403) on both GET and PUT.
	outsideFile := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("OUTSIDE=1\n"), 0o600); err != nil {
		t.Fatalf("write outside file: %v", err)
	}
	if err := os.Remove(envFilePath); err != nil {
		t.Fatalf("remove .env: %v", err)
	}
	if err := os.Symlink(outsideFile, envFilePath); err != nil {
		t.Fatalf("symlink .env: %v", err)
	}
	if res := doAPIRequest(t, env.server, http.MethodGet, envURL, nil, ckA); res.Code != http.StatusForbidden {
		t.Fatalf("symlink GET = %d body=%s", res.Code, res.Body.String())
	}
	if res := doAPIRequest(t, env.server, http.MethodPut, envURL, map[string]any{"content": "A=1"}, ckA); res.Code != http.StatusForbidden {
		t.Fatalf("symlink PUT = %d body=%s", res.Code, res.Body.String())
	}
}
