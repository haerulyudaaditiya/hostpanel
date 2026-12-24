package handler

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/oauth"
	"hostpanel/internal/store"
	"hostpanel/internal/totp"
)

func signWebhookBody(secret string, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

func TestGitDeployAndWebhookFlow(t *testing.T) {
	t.Parallel()

	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/user/repos":
			if _, err := w.Write([]byte(`[{"full_name":"octocat/webapp","private":true,"default_branch":"main","updated_at":"2026-12-24T00:00:00Z","html_url":"https://github.com/octocat/webapp"}]`)); err != nil {
				t.Errorf("write repos: %v", err)
			}
		case "/repos/octocat/webapp/branches":
			if _, err := w.Write([]byte(`[{"name":"main"},{"name":"develop"}]`)); err != nil {
				t.Errorf("write branches: %v", err)
			}
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer apiSrv.Close()

	ghClient := oauth.NewGitHubClientWithEndpoints(config.Config{
		AppOrigin:          testOrigin,
		GitHubClientID:     "gh-id",
		GitHubClientSecret: "gh-secret",
		GitHubRedirectURL:  testOrigin + "/api/auth/github/callback",
	}, oauth.GitHubEndpoints{APIBaseURL: apiSrv.URL})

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
	env := newTestEnvWithExecutor(t, false, mockExec, WithRateLimits(100, 100, time.Minute), WithGitHubOAuth(ghClient))
	ctx := context.Background()
	planID := firstPlanID(t, env.store)
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	createActiveClient := func(email string) (store.User, *http.Cookie) {
		reg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
			"name":     "Dev",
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
		return u, ck
	}

	userA, ckA := createActiveClient("gita@example.test")
	_, ckB := createActiveClient("gitb@example.test")

	// Encrypt and attach GitHub token for userA.
	encTok, err := totp.EncryptString("gho_panel_token_123", []byte("hostpanel-github-oauth-v1:"+env.cfg.JWTSecret))
	if err != nil {
		t.Fatalf("encrypt github token: %v", err)
	}
	if _, err := env.store.UpdateUserGitHubConnection(ctx, userA.ID, "5001", "octocat", encTok, "read:user user:email repo"); err != nil {
		t.Fatalf("attach github token: %v", err)
	}

	// Create domain for userA.
	domRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]string{
		"subdomain":   "webapp",
		"php_version": "8.3",
	}, ckA)
	if domRec.Code != http.StatusCreated {
		t.Fatalf("create domain = %d (%s)", domRec.Code, domRec.Body.String())
	}
	var domResp struct {
		Data struct {
			Domain store.Domain `json:"domain"`
		} `json:"data"`
	}
	if err := json.Unmarshal(domRec.Body.Bytes(), &domResp); err != nil {
		t.Fatalf("unmarshal domain: %v", err)
	}
	domainID := domResp.Data.Domain.ID
	domainIDStr := strconv.FormatInt(domainID, 10)

	// 1. Repo & branch listing.
	reposRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/github/repos", nil, ckA)
	if reposRec.Code != http.StatusOK || !strings.Contains(reposRec.Body.String(), `"octocat/webapp"`) {
		t.Fatalf("repos = %d (%s)", reposRec.Code, reposRec.Body.String())
	}
	branchesRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/github/repos/octocat/webapp/branches", nil, ckA)
	if branchesRec.Code != http.StatusOK || !strings.Contains(branchesRec.Body.String(), `"main"`) {
		t.Fatalf("branches = %d (%s)", branchesRec.Code, branchesRec.Body.String())
	}

	// 2. Save git config -> returns one-time webhook_secret, GET does not expose secret.
	saveRec := doAPIRequest(t, env.server, http.MethodPut, "/api/panel/domains/"+domainIDStr+"/git", map[string]any{
		"repo_full_name": "octocat/webapp",
		"branch":         "main",
		"auto_deploy":    true,
	}, ckA)
	if saveRec.Code != http.StatusOK {
		t.Fatalf("save git config = %d (%s)", saveRec.Code, saveRec.Body.String())
	}
	var saveResp struct {
		Data struct {
			Config        store.DomainGitConfig `json:"config"`
			WebhookURL    string                `json:"webhook_url"`
			WebhookSecret string                `json:"webhook_secret"`
		} `json:"data"`
	}
	if err := json.Unmarshal(saveRec.Body.Bytes(), &saveResp); err != nil {
		t.Fatalf("unmarshal save git config: %v", err)
	}
	webhookSecret := saveResp.Data.WebhookSecret
	if webhookSecret == "" || !saveResp.Data.Config.HasWebhookSecret || !strings.Contains(saveResp.Data.WebhookURL, "/api/webhooks/github/"+domainIDStr) {
		t.Fatalf("unexpected save git resp: %+v", saveResp.Data)
	}

	getRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/domains/"+domainIDStr+"/git", nil, ckA)
	if getRec.Code != http.StatusOK {
		t.Fatalf("get git config = %d (%s)", getRec.Code, getRec.Body.String())
	}
	if strings.Contains(getRec.Body.String(), webhookSecret) || strings.Contains(getRec.Body.String(), "webhook_secret_enc") {
		t.Fatalf("GET git config leaked webhook secret: %s", getRec.Body.String())
	}

	// 3. Cross-user IDOR rejected with 404.
	if rec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/domains/"+domainIDStr+"/git", nil, ckB); rec.Code != http.StatusNotFound {
		t.Fatalf("IDOR GET git = %d, want 404", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains/"+domainIDStr+"/git/deploy", map[string]any{}, ckB); rec.Code != http.StatusNotFound {
		t.Fatalf("IDOR deploy git = %d, want 404", rec.Code)
	}

	// 4. Impersonation blocks PUT, DELETE, and POST deploy.
	impStart := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(userA.ID, 10)+"/impersonate", map[string]any{}, adminCk)
	if impStart.Code != http.StatusOK {
		t.Fatalf("impersonate start = %d", impStart.Code)
	}
	impCk := findCookie(impStart, "hp_session")
	if rec := doAPIRequest(t, env.server, http.MethodPut, "/api/panel/domains/"+domainIDStr+"/git", map[string]any{"repo_full_name": "octocat/webapp", "branch": "main"}, impCk); rec.Code != http.StatusForbidden {
		t.Fatalf("impersonated PUT git = %d, want 403", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodDelete, "/api/panel/domains/"+domainIDStr+"/git", nil, impCk); rec.Code != http.StatusForbidden {
		t.Fatalf("impersonated DELETE git = %d, want 403", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains/"+domainIDStr+"/git/deploy", map[string]any{}, impCk); rec.Code != http.StatusForbidden {
		t.Fatalf("impersonated deploy git = %d, want 403", rec.Code)
	}

	// 5. Manual deploy succeeds and records log + marker file.
	depRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains/"+domainIDStr+"/git/deploy", map[string]any{}, ckA)
	if depRec.Code != http.StatusOK || !strings.Contains(depRec.Body.String(), `"status":"success"`) {
		t.Fatalf("manual deploy = %d (%s)", depRec.Code, depRec.Body.String())
	}
	markerPath := filepath.Join(mockDataDir, userA.Username, "webapp", "public_html", ".hostpanel-git-deploy")
	if _, err := os.Stat(markerPath); err != nil {
		t.Fatalf("expected mock deploy marker at %s: %v", markerPath, err)
	}

	// 6. Webhook requests are CSRF-exempt and authenticated via HMAC-SHA256.
	sendWebhook := func(event, sig string, payload []byte) *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/webhooks/github/"+domainIDStr, bytes.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-GitHub-Event", event)
		if sig != "" {
			req.Header.Set("X-Hub-Signature-256", sig)
		}
		rec := httptest.NewRecorder()
		env.server.ServeHTTP(rec, req)
		return rec
	}

	pingBody := []byte(`{"zen":"keep it simple"}`)
	if rec := sendWebhook("ping", "sha256=deadbeef", pingBody); rec.Code != http.StatusUnauthorized {
		t.Fatalf("invalid sig webhook = %d, want 401", rec.Code)
	}
	if rec := sendWebhook("ping", signWebhookBody(webhookSecret, pingBody), pingBody); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"event":"ping"`) {
		t.Fatalf("valid ping webhook = %d (%s)", rec.Code, rec.Body.String())
	}

	otherBranchBody := []byte(`{"ref":"refs/heads/feature"}`)
	if rec := sendWebhook("push", signWebhookBody(webhookSecret, otherBranchBody), otherBranchBody); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"status":"ignored"`) {
		t.Fatalf("other branch push = %d (%s)", rec.Code, rec.Body.String())
	}

	mainPushBody := []byte(`{"ref":"refs/heads/main"}`)
	pushRec := sendWebhook("push", signWebhookBody(webhookSecret, mainPushBody), mainPushBody)
	if pushRec.Code != http.StatusAccepted || !strings.Contains(pushRec.Body.String(), `"status":"queued"`) {
		t.Fatalf("valid main push = %d (%s), want 202 queued", pushRec.Code, pushRec.Body.String())
	}
	env.server.PanelSvc.WaitGitDeploys()

	logs, err := env.store.ListGitDeployLogs(ctx, domainID, 10)
	if err != nil {
		t.Fatalf("ListGitDeployLogs: %v", err)
	}
	if len(logs) != 2 || logs[0].Trigger != store.GitDeployTriggerWebhook || logs[1].Trigger != store.GitDeployTriggerManual {
		t.Fatalf("unexpected deploy logs: %+v", logs)
	}

	// 7. Concurrent deploy returns 409 DEPLOY_IN_PROGRESS.
	started := make(chan struct{})
	release := make(chan struct{})
	mockExec.SetGitDeployHook(func(_ context.Context, _ executor.GitDeployRequest) (executor.GitDeployResult, error) {
		close(started)
		<-release
		return executor.GitDeployResult{CommitSHA: "blk1234", CommitMessage: "slow"}, nil
	})
	done := make(chan int, 1)
	go func() {
		r := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains/"+domainIDStr+"/git/deploy", map[string]any{}, ckA)
		done <- r.Code
	}()
	<-started
	conflictRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains/"+domainIDStr+"/git/deploy", map[string]any{}, ckA)
	close(release)
	if conflictRec.Code != http.StatusConflict || decodeErrorCode(t, conflictRec) != "DEPLOY_IN_PROGRESS" {
		t.Fatalf("concurrent deploy = %d (%s), want 409 DEPLOY_IN_PROGRESS", conflictRec.Code, conflictRec.Body.String())
	}
	if code := <-done; code != http.StatusOK {
		t.Fatalf("first concurrent deploy = %d, want 200", code)
	}
	mockExec.SetGitDeployHook(nil)

	// 8. Deploy auth failure returns 401 GITHUB_TOKEN_REVOKED.
	mockExec.SetGitDeployHook(func(_ context.Context, _ executor.GitDeployRequest) (executor.GitDeployResult, error) {
		return executor.GitDeployResult{Output: "fatal: Authentication failed for 'https://github.com/octocat/webapp.git/'"}, errors.New("exit status 128")
	})
	authFailRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains/"+domainIDStr+"/git/deploy", map[string]any{}, ckA)
	if authFailRec.Code != http.StatusUnauthorized || decodeErrorCode(t, authFailRec) != "GITHUB_TOKEN_REVOKED" {
		t.Fatalf("deploy auth failure = %d (%s), want 401 GITHUB_TOKEN_REVOKED", authFailRec.Code, authFailRec.Body.String())
	}
	mockExec.SetGitDeployHook(nil)
}

func TestGitHubRevokedTokenReturns401(t *testing.T) {
	t.Parallel()

	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer apiSrv.Close()

	ghClient := oauth.NewGitHubClientWithEndpoints(config.Config{
		AppOrigin:          testOrigin,
		GitHubClientID:     "gh-id",
		GitHubClientSecret: "gh-secret",
		GitHubRedirectURL:  testOrigin + "/api/auth/github/callback",
	}, oauth.GitHubEndpoints{APIBaseURL: apiSrv.URL})

	env := newTestEnv(t, false, WithRateLimits(100, 100, time.Minute), WithGitHubOAuth(ghClient))
	ctx := context.Background()
	planID := firstPlanID(t, env.store)

	reg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Dev",
		"email":    "revoked@example.test",
		"password": "Password123!",
	})
	if reg.Code != http.StatusCreated {
		t.Fatalf("register = %d", reg.Code)
	}
	ck := findCookie(reg, "hp_session")
	u, err := env.store.GetUserByEmail(ctx, "revoked@example.test")
	if err != nil {
		t.Fatalf("get user: %v", err)
	}
	if _, err := env.store.MarkEmailVerified(ctx, u.ID); err != nil {
		t.Fatalf("verify: %v", err)
	}
	if onb := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/onboarding", map[string]any{"plan_id": planID}, ck); onb.Code != http.StatusOK {
		t.Fatalf("onboard = %d", onb.Code)
	}
	if _, err := env.store.ActivatePendingUser(ctx, u.ID); err != nil {
		t.Fatalf("activate: %v", err)
	}
	encTok, err := totp.EncryptString("gho_revoked", []byte("hostpanel-github-oauth-v1:"+env.cfg.JWTSecret))
	if err != nil {
		t.Fatalf("encrypt: %v", err)
	}
	if _, err := env.store.UpdateUserGitHubConnection(ctx, u.ID, "6001", "revokeduser", encTok, "read:user user:email repo"); err != nil {
		t.Fatalf("attach token: %v", err)
	}

	rec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/github/repos", nil, ck)
	if rec.Code != http.StatusUnauthorized || decodeErrorCode(t, rec) != "GITHUB_TOKEN_REVOKED" {
		t.Fatalf("repos 401 = %d (%s), want 401 GITHUB_TOKEN_REVOKED", rec.Code, rec.Body.String())
	}
}
