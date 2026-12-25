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
	"net/url"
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

	// Invalid post-deploy preset rejected with 400.
	for _, badPreset := range []string{"rm -rf", "artisan"} {
		badRec := doAPIRequest(t, env.server, http.MethodPut, "/api/panel/domains/"+domainIDStr+"/git", map[string]any{
			"repo_full_name":     "octocat/webapp",
			"branch":             "main",
			"auto_deploy":        true,
			"post_deploy_preset": badPreset,
		}, ckA)
		if badRec.Code != http.StatusBadRequest || decodeErrorCode(t, badRec) != "VALIDATION_ERROR" {
			t.Fatalf("invalid preset %q = %d (%s), want 400 VALIDATION_ERROR", badPreset, badRec.Code, badRec.Body.String())
		}
	}

	// 2. Save git config -> empty preset normalizes to "none", returns one-time webhook_secret, GET does not expose secret.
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
	if webhookSecret == "" || !saveResp.Data.Config.HasWebhookSecret || saveResp.Data.Config.PostDeployPreset != store.GitPostDeployNone || !strings.Contains(saveResp.Data.WebhookURL, "/api/webhooks/github/"+domainIDStr) {
		t.Fatalf("unexpected save git resp: %+v", saveResp.Data)
	}

	// Update preset to composer_install and verify persistence.
	presetRec := doAPIRequest(t, env.server, http.MethodPut, "/api/panel/domains/"+domainIDStr+"/git", map[string]any{
		"repo_full_name":     "octocat/webapp",
		"branch":             "main",
		"auto_deploy":        true,
		"post_deploy_preset": store.GitPostDeployComposerInstall,
	}, ckA)
	if presetRec.Code != http.StatusOK || !strings.Contains(presetRec.Body.String(), `"post_deploy_preset":"composer_install"`) {
		t.Fatalf("update preset = %d (%s)", presetRec.Code, presetRec.Body.String())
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

	// 5. Manual deploy succeeds, forwards PHPVersion and PostDeployPreset, and records log + marker file.
	var capturedManual executor.GitDeployRequest
	mockExec.SetGitDeployHook(func(_ context.Context, req executor.GitDeployRequest) (executor.GitDeployResult, error) {
		capturedManual = req
		return executor.GitDeployResult{CommitSHA: "man1234", CommitMessage: "manual composer"}, nil
	})
	depRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains/"+domainIDStr+"/git/deploy", map[string]any{}, ckA)
	if depRec.Code != http.StatusOK || !strings.Contains(depRec.Body.String(), `"status":"success"`) {
		t.Fatalf("manual deploy = %d (%s)", depRec.Code, depRec.Body.String())
	}
	if capturedManual.PHPVersion != "8.3" || capturedManual.PostDeployPreset != store.GitPostDeployComposerInstall {
		t.Fatalf("manual deploy forwarded php=%q preset=%q, want 8.3 composer_install", capturedManual.PHPVersion, capturedManual.PostDeployPreset)
	}
	mockExec.SetGitDeployHook(nil)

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

	var capturedWebhook executor.GitDeployRequest
	mockExec.SetGitDeployHook(func(_ context.Context, req executor.GitDeployRequest) (executor.GitDeployResult, error) {
		capturedWebhook = req
		return executor.GitDeployResult{CommitSHA: "whk1234", CommitMessage: "webhook composer"}, nil
	})
	mainPushBody := []byte(`{"ref":"refs/heads/main"}`)
	pushRec := sendWebhook("push", signWebhookBody(webhookSecret, mainPushBody), mainPushBody)
	if pushRec.Code != http.StatusAccepted || !strings.Contains(pushRec.Body.String(), `"status":"queued"`) {
		t.Fatalf("valid main push = %d (%s), want 202 queued", pushRec.Code, pushRec.Body.String())
	}
	env.server.PanelSvc.WaitGitDeploys()
	mockExec.SetGitDeployHook(nil)
	if capturedWebhook.PHPVersion != "8.3" || capturedWebhook.PostDeployPreset != store.GitPostDeployComposerInstall {
		t.Fatalf("webhook deploy forwarded php=%q preset=%q, want 8.3 composer_install", capturedWebhook.PHPVersion, capturedWebhook.PostDeployPreset)
	}

	// Deleted-branch pushes must be ignored (both deleted:true and zero-SHA after).
	delFlagBody := []byte(`{"ref":"refs/heads/main","deleted":true}`)
	if rec := sendWebhook("push", signWebhookBody(webhookSecret, delFlagBody), delFlagBody); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"status":"ignored"`) {
		t.Fatalf("deleted flag push = %d (%s), want 200 ignored", rec.Code, rec.Body.String())
	}
	zeroSHABody := []byte(`{"ref":"refs/heads/main","after":"0000000000000000000000000000000000000000"}`)
	if rec := sendWebhook("push", signWebhookBody(webhookSecret, zeroSHABody), zeroSHABody); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"status":"ignored"`) {
		t.Fatalf("zero-sha push = %d (%s), want 200 ignored", rec.Code, rec.Body.String())
	}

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

type stubGitHubApp struct {
	enabled      bool
	installation oauth.GitHubInstallation
	token        string
	repos        []oauth.GitHubRepo
	branches     []string
}

func (s *stubGitHubApp) Enabled() bool                 { return s.enabled }
func (s *stubGitHubApp) InstallURL(state string) string { return "https://github.test/apps/hp/installations/new?state=" + url.QueryEscape(state) }
func (s *stubGitHubApp) GetInstallation(_ context.Context, id int64) (oauth.GitHubInstallation, error) {
	if id != s.installation.ID {
		return oauth.GitHubInstallation{}, oauth.ErrGitHubUnauthorized
	}
	return s.installation, nil
}
func (s *stubGitHubApp) CreateInstallationToken(_ context.Context, id int64) (string, error) {
	if id != s.installation.ID {
		return "", oauth.ErrGitHubUnauthorized
	}
	return s.token, nil
}
func (s *stubGitHubApp) ListInstallationRepos(_ context.Context, _ string) ([]oauth.GitHubRepo, error) {
	return s.repos, nil
}
func (s *stubGitHubApp) ListBranches(_ context.Context, _, _, _ string) ([]string, error) {
	return s.branches, nil
}

func TestGitHubAppInstallDeployAndWebhook(t *testing.T) {
	t.Parallel()

	const appWebhookSecret = "app-webhook-secret-123"
	stubApp := &stubGitHubApp{
		enabled:      true,
		installation: oauth.GitHubInstallation{ID: 8801, AccountLogin: "octo-org", AccountID: 55, AccountType: "User"},
		token:        "ghs_ephemeral_token_abc",
		repos: []oauth.GitHubRepo{{
			FullName:      "octo-org/portal",
			Private:       true,
			DefaultBranch: "main",
		}},
		branches: []string{"main"},
	}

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

	env := newTestEnvWithExecutor(
		t,
		false,
		mockExec,
		WithRateLimits(100, 100, time.Minute),
		WithGitHubApp(stubApp),
		func(sc *ServerConfig) {
			_ = sc
		},
	)
	_ = appWebhookSecret

	// Rebuild server with GitHubAppWebhookSecret configured in cfg.
	appCfg := env.cfg
	appCfg.GitHubAppID = "12345"
	appCfg.GitHubAppSlug = "hostpanel-deploy"
	appCfg.GitHubAppPrivateKeyPath = "/tmp/unused.pem"
	appCfg.GitHubAppWebhookSecret = appWebhookSecret
	srv := NewServer(appCfg, env.store, mockExec, WithRateLimits(100, 100, time.Minute), WithGitHubApp(stubApp))

	ctx := context.Background()
	planID := firstPlanID(t, env.store)
	adminCk := loginCookie(t, srv, "admin@example.my.id", "AdminPassword123!")

	createClient := func(email string) (store.User, *http.Cookie) {
		reg := doAPIRequest(t, srv, http.MethodPost, "/api/auth/register", map[string]any{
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
			t.Fatalf("verify: %v", err)
		}
		if onb := doAPIRequest(t, srv, http.MethodPost, "/api/auth/onboarding", map[string]any{"plan_id": planID}, ck); onb.Code != http.StatusOK {
			t.Fatalf("onboard = %d", onb.Code)
		}
		if _, err := env.store.ActivatePendingUser(ctx, u.ID); err != nil {
			t.Fatalf("activate: %v", err)
		}
		u, err = env.store.GetUserByID(ctx, u.ID)
		if err != nil {
			t.Fatalf("reload: %v", err)
		}
		return u, ck
	}

	uA, ckA := createClient("appa@example.test")
	uB, ckB := createClient("appb@example.test")

	// Unlinked user cannot start GitHub App install.
	unlinkedReq := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/panel/github/app/install", nil)
	unlinkedReq.AddCookie(ckA)
	unlinkedRec := httptest.NewRecorder()
	srv.ServeHTTP(unlinkedRec, unlinkedReq)
	if !strings.Contains(unlinkedRec.Header().Get("Location"), "github_app_error=github_required") {
		t.Fatalf("unlinked install = %s, want github_required", unlinkedRec.Header().Get("Location"))
	}

	// Link GitHub OAuth identities: uA owns AccountID 55, uB owns AccountID 99.
	if _, err := env.store.UpdateUserGitHubConnection(ctx, uA.ID, "55", "octo-user", "enc-a", "read:user user:email"); err != nil {
		t.Fatalf("link github uA: %v", err)
	}
	if _, err := env.store.UpdateUserGitHubConnection(ctx, uB.ID, "99", "attacker-user", "enc-b", "read:user user:email"); err != nil {
		t.Fatalf("link github uB: %v", err)
	}

	// Start install flow as user A.
	startReq := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/panel/github/app/install", nil)
	startReq.AddCookie(ckA)
	startRec := httptest.NewRecorder()
	srv.ServeHTTP(startRec, startReq)
	if startRec.Code != http.StatusFound {
		t.Fatalf("GET /api/panel/github/app/install = %d, want 302", startRec.Code)
	}
	oauthCk := findCookie(startRec, "hp_oauth")
	locURL, err := url.Parse(startRec.Header().Get("Location"))
	if err != nil {
		t.Fatalf("parse install location: %v", err)
	}
	state := locURL.Query().Get("state")

	// Session mismatch rejected.
	mismatchReq := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/auth/github/app/callback?state="+url.QueryEscape(state)+"&installation_id=8801", nil)
	mismatchReq.AddCookie(ckB)
	mismatchReq.AddCookie(oauthCk)
	mismatchRec := httptest.NewRecorder()
	srv.ServeHTTP(mismatchRec, mismatchReq)
	if !strings.Contains(mismatchRec.Header().Get("Location"), "github_app_error=session_mismatch") {
		t.Fatalf("expected session_mismatch, got %s", mismatchRec.Header().Get("Location"))
	}

	// Impersonated install start blocked.
	impStart := doAPIRequest(t, srv, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(uA.ID, 10)+"/impersonate", map[string]any{}, adminCk)
	impCk := findCookie(impStart, "hp_session")
	impReq := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/panel/github/app/install", nil)
	impReq.AddCookie(impCk)
	impRec := httptest.NewRecorder()
	srv.ServeHTTP(impRec, impReq)
	if impRec.Code != http.StatusForbidden {
		t.Fatalf("impersonated install = %d, want 403", impRec.Code)
	}

	// Happy path install callback for user A.
	cbReq := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/auth/github/app/callback?state="+url.QueryEscape(state)+"&installation_id=8801", nil)
	cbReq.AddCookie(ckA)
	cbReq.AddCookie(oauthCk)
	cbRec := httptest.NewRecorder()
	srv.ServeHTTP(cbRec, cbReq)
	if !strings.Contains(cbRec.Header().Get("Location"), "github_app=installed") {
		t.Fatalf("expected github_app=installed, got %s", cbRec.Header().Get("Location"))
	}

	// Attacker B (GitHub ID 99) cannot hijack installation 8801 owned by AccountID 55.
	startBReq := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/panel/github/app/install", nil)
	startBReq.AddCookie(ckB)
	startBRec := httptest.NewRecorder()
	srv.ServeHTTP(startBRec, startBReq)
	oauthBCk := findCookie(startBRec, "hp_oauth")
	locBURL, err := url.Parse(startBRec.Header().Get("Location"))
	if err != nil {
		t.Fatalf("parse installB location: %v", err)
	}
	hijackReq := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/auth/github/app/callback?state="+url.QueryEscape(locBURL.Query().Get("state"))+"&installation_id=8801", nil)
	hijackReq.AddCookie(ckB)
	hijackReq.AddCookie(oauthBCk)
	hijackRec := httptest.NewRecorder()
	srv.ServeHTTP(hijackRec, hijackReq)
	if !strings.Contains(hijackRec.Header().Get("Location"), "github_app_error=github_app_owner_mismatch") {
		t.Fatalf("expected github_app_owner_mismatch, got %s", hijackRec.Header().Get("Location"))
	}

	// Organization installation rejected without App user OAuth.
	origType := stubApp.installation.AccountType
	stubApp.installation.AccountType = "Organization"
	orgStartReq := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/panel/github/app/install", nil)
	orgStartReq.AddCookie(ckA)
	orgStartRec := httptest.NewRecorder()
	srv.ServeHTTP(orgStartRec, orgStartReq)
	orgOAuthCk := findCookie(orgStartRec, "hp_oauth")
	orgLoc, err := url.Parse(orgStartRec.Header().Get("Location"))
	if err != nil {
		t.Fatalf("parse org install location: %v", err)
	}
	orgCbReq := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/auth/github/app/callback?state="+url.QueryEscape(orgLoc.Query().Get("state"))+"&installation_id=8801", nil)
	orgCbReq.AddCookie(ckA)
	orgCbReq.AddCookie(orgOAuthCk)
	orgCbRec := httptest.NewRecorder()
	srv.ServeHTTP(orgCbRec, orgCbReq)
	if !strings.Contains(orgCbRec.Header().Get("Location"), "github_app_error=github_app_owner_mismatch") {
		t.Fatalf("expected org github_app_owner_mismatch, got %s", orgCbRec.Header().Get("Location"))
	}
	stubApp.installation.AccountType = origType

	// List repos + create domain + save config + manual deploy using ephemeral installation token.
	reposRec := doAPIRequest(t, srv, http.MethodGet, "/api/panel/github/repos", nil, ckA)
	if reposRec.Code != http.StatusOK || !strings.Contains(reposRec.Body.String(), `"octo-org/portal"`) {
		t.Fatalf("app repos = %d (%s)", reposRec.Code, reposRec.Body.String())
	}
	domRec := doAPIRequest(t, srv, http.MethodPost, "/api/panel/domains", map[string]string{
		"subdomain":   "portal",
		"php_version": "8.3",
	}, ckA)
	var domResp struct {
		Data struct {
			Domain store.Domain `json:"domain"`
		} `json:"data"`
	}
	if err := json.Unmarshal(domRec.Body.Bytes(), &domResp); err != nil {
		t.Fatalf("unmarshal domain: %v", err)
	}
	domIDStr := strconv.FormatInt(domResp.Data.Domain.ID, 10)
	if rec := doAPIRequest(t, srv, http.MethodPut, "/api/panel/domains/"+domIDStr+"/git", map[string]any{
		"repo_full_name": "octo-org/portal",
		"branch":         "main",
		"auto_deploy":    true,
	}, ckA); rec.Code != http.StatusOK {
		t.Fatalf("save app git config = %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := doAPIRequest(t, srv, http.MethodPost, "/api/panel/domains/"+domIDStr+"/git/deploy", map[string]any{}, ckA); rec.Code != http.StatusOK {
		t.Fatalf("manual app deploy = %d (%s)", rec.Code, rec.Body.String())
	}

	// Global webhook: invalid sig -> 401, ping -> 200, push -> 202 queued, installation.deleted -> clears link.
	sendAppHook := func(event, sig string, body []byte) *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/webhooks/github-app", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-GitHub-Event", event)
		if sig != "" {
			req.Header.Set("X-Hub-Signature-256", sig)
		}
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}

	pingBody := []byte(`{"zen":"less privilege"}`)
	if rec := sendAppHook("ping", "sha256=bad", pingBody); rec.Code != http.StatusUnauthorized {
		t.Fatalf("invalid app webhook sig = %d, want 401", rec.Code)
	}
	if rec := sendAppHook("ping", signWebhookBody(appWebhookSecret, pingBody), pingBody); rec.Code != http.StatusOK {
		t.Fatalf("valid app ping = %d", rec.Code)
	}

	// Deleted-branch pushes must be ignored (both deleted:true and zero-SHA after).
	delFlagAppBody := []byte(`{"ref":"refs/heads/main","deleted":true,"installation":{"id":8801},"repository":{"full_name":"octo-org/portal"}}`)
	if rec := sendAppHook("push", signWebhookBody(appWebhookSecret, delFlagAppBody), delFlagAppBody); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"status":"ignored"`) {
		t.Fatalf("app deleted push = %d (%s), want 200 ignored", rec.Code, rec.Body.String())
	}
	zeroSHAAppBody := []byte(`{"ref":"refs/heads/main","after":"0000000000000000000000000000000000000000","installation":{"id":8801},"repository":{"full_name":"octo-org/portal"}}`)
	if rec := sendAppHook("push", signWebhookBody(appWebhookSecret, zeroSHAAppBody), zeroSHAAppBody); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"status":"ignored"`) {
		t.Fatalf("app zero-sha push = %d (%s), want 200 ignored", rec.Code, rec.Body.String())
	}

	// Legacy per-domain webhook must be ignored when GitHub App mode is enabled.
	legacyReq := httptest.NewRequestWithContext(ctx, http.MethodPost, "/api/webhooks/github/"+domIDStr, bytes.NewReader([]byte(`{"ref":"refs/heads/main"}`)))
	legacyReq.Header.Set("Content-Type", "application/json")
	legacyReq.Header.Set("X-GitHub-Event", "push")
	legacyRec := httptest.NewRecorder()
	srv.ServeHTTP(legacyRec, legacyReq)
	if legacyRec.Code != http.StatusOK || !strings.Contains(legacyRec.Body.String(), `"status":"ignored"`) {
		t.Fatalf("legacy webhook under github app mode = %d (%s), want 200 ignored", legacyRec.Code, legacyRec.Body.String())
	}

	pushBody := []byte(`{"ref":"refs/heads/main","installation":{"id":8801},"repository":{"full_name":"octo-org/portal"}}`)
	if rec := sendAppHook("push", signWebhookBody(appWebhookSecret, pushBody), pushBody); rec.Code != http.StatusAccepted {
		t.Fatalf("valid app push = %d (%s), want 202", rec.Code, rec.Body.String())
	}
	srv.PanelSvc.WaitGitDeploys()

	logs, err := env.store.ListGitDeployLogs(ctx, domResp.Data.Domain.ID, 10)
	if err != nil || len(logs) != 2 {
		t.Fatalf("expected 2 deploy logs, got %d (err=%v)", len(logs), err)
	}

	delBody := []byte(`{"action":"deleted","installation":{"id":8801}}`)
	if rec := sendAppHook("installation", signWebhookBody(appWebhookSecret, delBody), delBody); rec.Code != http.StatusOK {
		t.Fatalf("installation.deleted = %d", rec.Code)
	}
	reloaded, err := env.store.GetUserByID(ctx, uA.ID)
	if err != nil || reloaded.GitHubAppInstalled {
		t.Fatalf("expected installation cleared, got %+v (err=%v)", reloaded, err)
	}
}

func TestGitHubAppReturnToRedirectSafety(t *testing.T) {
	t.Parallel()

	stubApp := &stubGitHubApp{
		enabled:      true,
		installation: oauth.GitHubInstallation{ID: 9901, AccountID: 12345, AccountLogin: "alice", AccountType: "User"},
	}
	mockExec, err := executor.NewMockExecutor(config.Config{
		AppEnv:             config.EnvDev,
		BaseDomain:         "example.my.id",
		EnabledPHPVersions: []string{"8.2", "8.3", "8.4"},
		DefaultPHPVersion:  "8.3",
		DataDir:            filepath.Join(t.TempDir(), "mock-hosting"),
	})
	if err != nil {
		t.Fatalf("NewMockExecutor: %v", err)
	}
	env := newTestEnvWithExecutor(t, false, mockExec, WithGitHubApp(stubApp), WithRateLimits(100, 100, time.Minute))
	ctx := context.Background()
	planID := firstPlanID(t, env.store)

	reg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Alice Return",
		"email":    "alicereturn@example.test",
		"password": "Password123!",
	})
	if reg.Code != http.StatusCreated {
		t.Fatalf("register = %d", reg.Code)
	}
	ck := findCookie(reg, "hp_session")
	u, err := env.store.GetUserByEmail(ctx, "alicereturn@example.test")
	if err != nil {
		t.Fatalf("get user: %v", err)
	}
	if _, err := env.store.MarkEmailVerified(ctx, u.ID); err != nil {
		t.Fatalf("verify email: %v", err)
	}
	if onb := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/onboarding", map[string]any{"plan_id": planID}, ck); onb.Code != http.StatusOK {
		t.Fatalf("onboard = %d", onb.Code)
	}
	if _, err := env.store.ActivatePendingUser(ctx, u.ID); err != nil {
		t.Fatalf("activate: %v", err)
	}
	if _, err := env.store.UpdateUserGitHubConnection(ctx, u.ID, "12345", "alice", "enc", "read:user user:email"); err != nil {
		t.Fatalf("connect github: %v", err)
	}

	runInstallAndCallback := func(rawReturnTo string) (string, *http.Cookie) {
		installURL := "/api/panel/github/app/install"
		if rawReturnTo != "" {
			installURL += "?return_to=" + url.QueryEscape(rawReturnTo)
		}
		req := httptest.NewRequestWithContext(ctx, http.MethodGet, installURL, nil)
		req.AddCookie(ck)
		rec := httptest.NewRecorder()
		env.server.ServeHTTP(rec, req)
		if rec.Code != http.StatusFound {
			t.Fatalf("install (%q) = %d, want 302", rawReturnTo, rec.Code)
		}
		locURL, err := url.Parse(rec.Header().Get("Location"))
		if err != nil {
			t.Fatalf("parse install redirect: %v", err)
		}
		state := locURL.Query().Get("state")
		oauthCk := findCookie(rec, "hp_oauth")
		retCk := findCookie(rec, "hp_oauth_return")

		cbReq := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/auth/github/app/callback?state="+url.QueryEscape(state)+"&installation_id=9901", nil)
		cbReq.AddCookie(ck)
		if oauthCk != nil {
			cbReq.AddCookie(oauthCk)
		}
		if retCk != nil {
			cbReq.AddCookie(retCk)
		}
		cbRec := httptest.NewRecorder()
		env.server.ServeHTTP(cbRec, cbReq)
		if cbRec.Code != http.StatusFound {
			t.Fatalf("callback (%q) = %d, want 302", rawReturnTo, cbRec.Code)
		}
		return cbRec.Header().Get("Location"), findCookie(cbRec, "hp_oauth_return")
	}

	// Valid return_to preserves path and existing query params, clears cookie.
	loc, cleared := runInstallAndCallback("/panel/domains/12?tab=git")
	parsed, err := url.Parse(loc)
	if err != nil {
		t.Fatalf("parse callback location: %v", err)
	}
	if parsed.Path != "/panel/domains/12" || parsed.Query().Get("tab") != "git" || parsed.Query().Get("github_app") != "installed" {
		t.Fatalf("unexpected valid redirect: %s", loc)
	}
	if cleared == nil || cleared.MaxAge >= 0 {
		t.Fatalf("expected hp_oauth_return cookie to be cleared, got %+v", cleared)
	}

	// Open Redirect and out-of-scope values must fall back to /panel/settings.
	rejected := []string{
		"https://evil.com",
		"//evil.com",
		"/admin/users",
		"/panel/../admin/users",
		"javascript:alert(1)",
		"/panel/domains/1\r\nSet-Cookie:x=1",
		`\evil`,
	}
	for _, bad := range rejected {
		badLoc, _ := runInstallAndCallback(bad)
		badURL, err := url.Parse(badLoc)
		if err != nil {
			t.Fatalf("parse rejected location for %q: %v", bad, err)
		}
		if badURL.Path != "/panel/settings" || badURL.Query().Get("github_app") != "installed" {
			t.Errorf("return_to=%q redirected to %q, want /panel/settings?github_app=installed", bad, badLoc)
		}
	}
}
