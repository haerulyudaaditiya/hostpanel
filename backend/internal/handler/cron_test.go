package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"path/filepath"
	"strconv"
	"sync"
	"testing"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/service"
)

func TestCronEndpointsLifecycleQuotaAndSecurity(t *testing.T) {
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

	createActiveClient := func(email string) (int64, string, *http.Cookie) {
		reg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
			"name":     "Cron Tester",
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

	userAID, userAName, ckA := createActiveClient("crona@example.test")
	_, _, ckB := createActiveClient("cronb@example.test")

	createDom := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/domains", map[string]any{
		"subdomain":   "cronapp",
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
	domA := domResp.Data.Domain.ID

	// Reject too-frequent schedule for non-Laravel commands.
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/cron", map[string]any{
		"domain_id":      domA,
		"name":           "Too Fast Spark",
		"schedule":       "* * * * *",
		"command_type":   "ci4_spark",
		"command_target": "cache:clear",
	}, ckA); rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for 1m ci4_spark, got %d body=%s", rec.Code, rec.Body.String())
	}

	// Reject path traversal for php_script.
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/cron", map[string]any{
		"domain_id":      domA,
		"name":           "Bad Script",
		"schedule":       "*/5 * * * *",
		"command_type":   "php_script",
		"command_target": "../secret.php",
	}, ckA); rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for traversal php_script, got %d body=%s", rec.Code, rec.Body.String())
	}

	// Allow 1-minute schedule for laravel_schedule.
	createRes := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/cron", map[string]any{
		"domain_id":    domA,
		"name":         "Laravel Scheduler",
		"schedule":     "* * * * *",
		"command_type": "laravel_schedule",
	}, ckA)
	if createRes.Code != http.StatusCreated {
		t.Fatalf("create laravel cron = %d body=%s", createRes.Code, createRes.Body.String())
	}
	var jobResp struct {
		Data struct {
			Job struct {
				ID int64 `json:"id"`
			} `json:"job"`
		} `json:"data"`
	}
	if err := json.Unmarshal(createRes.Body.Bytes(), &jobResp); err != nil {
		t.Fatalf("decode cron job: %v", err)
	}
	jobID := jobResp.Data.Job.ID
	jobURL := "/api/panel/cron/" + strconv.FormatInt(jobID, 10)

	// Reject switching laravel_schedule (* * * * *) to php_script without updating schedule.
	if rec := doAPIRequest(t, env.server, http.MethodPatch, jobURL, map[string]any{
		"command_type":   "php_script",
		"command_target": "cron.php",
	}, ckA); rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when switching 1m laravel job to php_script, got %d body=%s", rec.Code, rec.Body.String())
	}

	// Cross-tenant isolation: user B cannot create on domain A, read, update, run, or delete job A.
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/cron", map[string]any{
		"domain_id":    domA,
		"name":         "IDOR",
		"schedule":     "*/5 * * * *",
		"command_type": "laravel_schedule",
	}, ckB); rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 cross-tenant create, got %d", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodPatch, jobURL, map[string]any{"enabled": false}, ckB); rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 cross-tenant patch, got %d", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodPost, jobURL+"/run", map[string]any{}, ckB); rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 cross-tenant run, got %d", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodDelete, jobURL, nil, ckB); rec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 cross-tenant delete, got %d", rec.Code)
	}

	// Quota enforcement: max 5 cron jobs per user.
	for i := 2; i <= service.MaxCronJobsPerUser; i++ {
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/cron", map[string]any{
			"domain_id":      domA,
			"name":           "Job " + strconv.Itoa(i),
			"schedule":       "*/5 * * * *",
			"command_type":   "ci4_spark",
			"command_target": "cache:clear",
		}, ckA)
		if rec.Code != http.StatusCreated {
			t.Fatalf("create job %d = %d body=%s", i, rec.Code, rec.Body.String())
		}
	}
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/cron", map[string]any{
		"domain_id":      domA,
		"name":           "Job Over Quota",
		"schedule":       "0 * * * *",
		"command_type":   "ci4_spark",
		"command_target": "cache:clear",
	}, ckA); rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 quota exceeded, got %d body=%s", rec.Code, rec.Body.String())
	}

	// Manual RunNow overlap guard & output persistence.
	started := make(chan struct{})
	release := make(chan struct{})
	var mu sync.Mutex
	calls := 0
	mockExec.SetRunCronJobHook(func(_ context.Context, req executor.RunCronJobInput) (executor.RunCronJobResult, error) {
		mu.Lock()
		calls++
		c := calls
		mu.Unlock()
		if c == 1 {
			close(started)
			<-release
		}
		return executor.RunCronJobResult{
			Output:     "ran ok on " + req.Subdomain,
			ExitCode:   0,
			DurationMS: 33,
		}, nil
	})

	runDone := make(chan int, 1)
	go func() {
		rec := doAPIRequest(t, env.server, http.MethodPost, jobURL+"/run", map[string]any{}, ckA)
		runDone <- rec.Code
	}()
	<-started

	overlap := doAPIRequest(t, env.server, http.MethodPost, jobURL+"/run", map[string]any{}, ckA)
	if overlap.Code != http.StatusConflict {
		t.Fatalf("expected 409 overlap while running, got %d body=%s", overlap.Code, overlap.Body.String())
	}
	close(release)
	if code := <-runDone; code != http.StatusOK {
		t.Fatalf("first manual run status = %d, want 200", code)
	}

	persisted, err := env.store.GetCronJobByID(ctx, jobID)
	if err != nil {
		t.Fatalf("GetCronJobByID: %v", err)
	}
	if persisted.LastStatus != "ok" || persisted.LastOutput != "ran ok on cronapp" || persisted.LastRunAt == nil {
		t.Fatalf("unexpected persisted cron job: %+v", persisted)
	}

	// Worker tick dedup within the same WIB minute.
	var tickMu sync.Mutex
	tickCalls := 0
	mockExec.SetRunCronJobHook(func(_ context.Context, req executor.RunCronJobInput) (executor.RunCronJobResult, error) {
		if req.Username == userAName {
			tickMu.Lock()
			tickCalls++
			tickMu.Unlock()
		}
		return executor.RunCronJobResult{Output: "tick", ExitCode: 0, DurationMS: 10}, nil
	})
	fixedTime := time.Date(2026, 12, 25, 10, 0, 10, 0, service.CronWIBLocation())
	env.server.PanelSvc.SetCronClock(func() time.Time { return fixedTime })
	env.server.PanelSvc.RunCronTick(ctx)
	env.server.PanelSvc.WaitCronRuns()
	env.server.PanelSvc.RunCronTick(ctx)
	env.server.PanelSvc.WaitCronRuns()

	tickMu.Lock()
	gotTickCalls := tickCalls
	tickMu.Unlock()
	if gotTickCalls != 5 {
		t.Fatalf("expected 5 worker runs (1 per job in minute), got %d", gotTickCalls)
	}

	// Impersonation blocked on all mutating cron routes.
	imp := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(userAID, 10)+"/impersonate", map[string]any{}, adminCk)
	if imp.Code != http.StatusOK {
		t.Fatalf("impersonate = %d body=%s", imp.Code, imp.Body.String())
	}
	impCk := findCookie(imp, "hp_session")
	for _, tc := range []struct {
		method string
		path   string
		body   any
	}{
		{http.MethodPost, "/api/panel/cron", map[string]any{"domain_id": domA, "name": "Imp", "schedule": "0 * * * *", "command_type": "laravel_schedule"}},
		{http.MethodPatch, jobURL, map[string]any{"enabled": false}},
		{http.MethodPost, jobURL + "/run", map[string]any{}},
		{http.MethodDelete, jobURL, nil},
	} {
		rec := doAPIRequest(t, env.server, tc.method, tc.path, tc.body, impCk)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 impersonation on %s %s, got %d body=%s", tc.method, tc.path, rec.Code, rec.Body.String())
		}
	}

	// Happy-path delete.
	if rec := doAPIRequest(t, env.server, http.MethodDelete, jobURL, nil, ckA); rec.Code != http.StatusOK {
		t.Fatalf("delete cron job = %d body=%s", rec.Code, rec.Body.String())
	}
}
