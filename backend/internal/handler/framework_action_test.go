package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
)

func TestDomainFrameworkActionEndpoints(t *testing.T) {
	t.Parallel()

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

	env := newTestEnvWithExecutor(t, false, mockExec, WithRateLimits(100, 100, time.Minute))
	ctx := context.Background()
	planID := firstPlanID(t, env.store)
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	createActiveClient := func(email string) (int64, *http.Cookie) {
		reg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
			"name":     "FW Tester",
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
		return u.ID, ck
	}

	userAID, ckA := createActiveClient("fwa@example.test")
	_, ckB := createActiveClient("fwb@example.test")

	createDom := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]any{
		"subdomain":   "fwapp",
		"php_version": "8.4",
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
	domA := domResp.Data.Domain.ID
	actionURL := "/api/panel/domains/" + strconv.FormatInt(domA, 10) + "/framework-action"

	// Invalid action rejected with 400.
	if rec := doAPIRequest(t, env.server, http.MethodPost, actionURL, map[string]any{
		"action": "laravel_migrate;id",
	}, ckA); rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid action, got %d body=%s", rec.Code, rec.Body.String())
	}

	// Cross-tenant domain rejected with 404.
	if rec := doAPIRequest(t, env.server, http.MethodPost, actionURL, map[string]any{
		"action": "laravel_optimize_clear",
	}, ckB); rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for cross-tenant domain, got %d body=%s", rec.Code, rec.Body.String())
	}

	// Happy path + overlap guard.
	started := make(chan struct{})
	release := make(chan struct{})
	var mu sync.Mutex
	calls := 0
	mockExec.SetRunFrameworkActionHook(func(_ context.Context, req executor.RunFrameworkActionInput) (executor.RunFrameworkActionResult, error) {
		mu.Lock()
		calls++
		c := calls
		mu.Unlock()
		if c == 1 {
			close(started)
			<-release
		}
		return executor.RunFrameworkActionResult{
			Output:     "cleared " + req.Subdomain + " php=" + req.PHPVersion,
			ExitCode:   0,
			DurationMS: 55,
		}, nil
	})

	var firstBody string
	firstCode := make(chan int, 1)
	go func() {
		rec := doAPIRequest(t, env.server, http.MethodPost, actionURL, map[string]any{
			"action": "laravel_optimize_clear",
		}, ckA)
		firstBody = rec.Body.String()
		firstCode <- rec.Code
	}()
	<-started

	overlap := doAPIRequest(t, env.server, http.MethodPost, actionURL, map[string]any{
		"action": "ci4_cache_clear",
	}, ckA)
	if overlap.Code != http.StatusConflict {
		t.Fatalf("expected 409 overlap guard, got %d body=%s", overlap.Code, overlap.Body.String())
	}
	close(release)
	if code := <-firstCode; code != http.StatusOK {
		t.Fatalf("expected 200 happy path, got %d body=%s", code, firstBody)
	}

	var actionResp struct {
		Data struct {
			Action     string `json:"action"`
			ExitCode   int    `json:"exit_code"`
			TimedOut   bool   `json:"timed_out"`
			DurationMS int64  `json:"duration_ms"`
			Output     string `json:"output"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(firstBody), &actionResp); err != nil {
		t.Fatalf("decode framework action response: %v", err)
	}
	if actionResp.Data.Action != "laravel_optimize_clear" ||
		actionResp.Data.ExitCode != 0 ||
		actionResp.Data.TimedOut ||
		actionResp.Data.DurationMS != 55 ||
		actionResp.Data.Output != "cleared fwapp php=8.4" {
		t.Fatalf("unexpected framework action response: %+v", actionResp.Data)
	}

	// Audit log recorded.
	logs, _, err := env.store.ListAuditLogs(ctx, 20, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	foundAudit := false
	for _, l := range logs {
		if l.Action == "domain.framework_action" && l.TargetID == strconv.FormatInt(domA, 10) {
			if !strings.Contains(l.Details, "domain=fwapp") || !strings.Contains(l.Details, "action=laravel_optimize_clear") || !strings.Contains(l.Details, "exit=0") {
				t.Fatalf("unexpected audit details: %q", l.Details)
			}
			foundAudit = true
			break
		}
	}
	if !foundAudit {
		t.Fatalf("expected domain.framework_action audit log entry")
	}

	// Impersonation blocked with 403.
	imp := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(userAID, 10)+"/impersonate", map[string]any{}, adminCk)
	if imp.Code != http.StatusOK {
		t.Fatalf("impersonate = %d body=%s", imp.Code, imp.Body.String())
	}
	impCk := findCookie(imp, "hp_session")
	if rec := doAPIRequest(t, env.server, http.MethodPost, actionURL, map[string]any{
		"action": "laravel_storage_link",
	}, impCk); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 impersonation guard, got %d body=%s", rec.Code, rec.Body.String())
	}
}

func TestDomainStackDetection(t *testing.T) {
	t.Parallel()

	env := newTestEnv(t, false)
	ctx := context.Background()
	planID := firstPlanID(t, env.store)
	if _, err := env.store.DB().ExecContext(ctx, `UPDATE plans SET max_domains = 5 WHERE id = ?`, planID); err != nil {
		t.Fatalf("raise plan max_domains: %v", err)
	}

	reg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Stack Tester",
		"email":    "stack@example.test",
		"password": "Password123!",
	})
	if reg.Code != http.StatusCreated {
		t.Fatalf("register = %d body=%s", reg.Code, reg.Body.String())
	}
	ck := findCookie(reg, "hp_session")
	u, err := env.store.GetUserByEmail(ctx, "stack@example.test")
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
	u, err = env.store.GetUserByID(ctx, u.ID)
	if err != nil {
		t.Fatalf("reload user: %v", err)
	}

	listStacks := func() map[string]string {
		rec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/domains", nil, ck)
		if rec.Code != http.StatusOK {
			t.Fatalf("list domains = %d body=%s", rec.Code, rec.Body.String())
		}
		var resp struct {
			Data []struct {
				Subdomain     string `json:"subdomain"`
				DetectedStack string `json:"detected_stack"`
			} `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("decode domains: %v", err)
		}
		out := make(map[string]string, len(resp.Data))
		for _, d := range resp.Data {
			out[d.Subdomain] = d.DetectedStack
		}
		return out
	}

	for _, sub := range []string{"plainapp", "laravelapp", "ci4app", "symapp"} {
		if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]any{
			"subdomain":   sub,
			"php_version": "8.3",
		}, ck); rec.Code != http.StatusCreated {
			t.Fatalf("create domain %s = %d body=%s", sub, rec.Code, rec.Body.String())
		}
	}

	userRoot := filepath.Join(env.cfg.HostingDataDir(), u.Username)
	for _, sub := range []string{"plainapp", "laravelapp", "ci4app", "symapp"} {
		if err := os.MkdirAll(filepath.Join(userRoot, sub, "public_html"), 0o750); err != nil {
			t.Fatalf("mkdir %s: %v", sub, err)
		}
	}

	if err := os.WriteFile(filepath.Join(userRoot, "laravelapp", "public_html", "artisan"), []byte("<?php\n"), 0o640); err != nil {
		t.Fatalf("write artisan: %v", err)
	}
	if err := os.WriteFile(filepath.Join(userRoot, "ci4app", "public_html", "spark"), []byte("<?php\n"), 0o640); err != nil {
		t.Fatalf("write spark: %v", err)
	}
	// Symlink artisan pointing outside public_html must be ignored.
	outsideFile := filepath.Join(t.TempDir(), "artisan")
	if err := os.WriteFile(outsideFile, []byte("<?php\n"), 0o640); err != nil {
		t.Fatalf("write outside artisan: %v", err)
	}
	if err := os.Symlink(outsideFile, filepath.Join(userRoot, "symapp", "public_html", "artisan")); err != nil {
		t.Fatalf("symlink artisan: %v", err)
	}

	stacks := listStacks()
	want := map[string]string{
		"plainapp":   "php",
		"laravelapp": "laravel",
		"ci4app":     "ci4",
		"symapp":     "php",
	}
	for sub, wantStack := range want {
		if got := stacks[sub]; got != wantStack {
			t.Errorf("stack[%s] = %q, want %q", sub, got, wantStack)
		}
	}

	// Laravel takes precedence if both artisan and spark exist.
	if err := os.WriteFile(filepath.Join(userRoot, "ci4app", "public_html", "artisan"), []byte("<?php\n"), 0o640); err != nil {
		t.Fatalf("write artisan into ci4app: %v", err)
	}
	if got := listStacks()["ci4app"]; got != "laravel" {
		t.Errorf("stack[ci4app] with both files = %q, want laravel", got)
	}
}
