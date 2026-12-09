package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/middleware"
	"hostpanel/internal/store"

	"github.com/labstack/echo/v4"
	"golang.org/x/crypto/bcrypt"
)

const testOrigin = "http://localhost:5173"

type testEnv struct {
	server *Server
	store  *store.Store
	cfg    config.Config
}

func newTestEnv(t *testing.T, cookieSecure bool, opts ...ServerOption) *testEnv {
	t.Helper()
	return newTestEnvWithExecutor(t, cookieSecure, nil, opts...)
}

func newTestEnvWithExecutor(t *testing.T, cookieSecure bool, customExec executor.Executor, opts ...ServerOption) *testEnv {
	t.Helper()
	ctx := context.Background()
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("store.Open() error = %v", err)
	}
	t.Cleanup(func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("store.Close() error = %v", closeErr)
		}
	})

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("store.Migrate() error = %v", err)
	}

	cfg := config.Config{
		AppEnv:             config.EnvDev,
		AppBrandName:       "HostPanel",
		AppOrigin:          testOrigin,
		BaseDomain:         "example.my.id",
		PMAURL:             "https://pma.example.my.id",
		EnabledPHPVersions: []string{"8.2", "8.3", "8.4"},
		DefaultPHPVersion:  "8.3",
		JWTSecret:          "test-jwt-secret-key-at-least-32-characters-long",
		CookieSecure:       cookieSecure,
		AdminName:          "Administrator",
		AdminUsername:      "admin",
		AdminEmail:         "admin@example.my.id",
		AdminPassword:      "AdminPassword123!",
		DataDir:            t.TempDir(),
	}
	if err := st.Seed(ctx, cfg); err != nil {
		t.Fatalf("store.Seed() error = %v", err)
	}

	exec := customExec
	if exec == nil {
		var execErr error
		exec, execErr = executor.New(cfg)
		if execErr != nil {
			t.Fatalf("executor.New() error = %v", execErr)
		}
		t.Cleanup(func() {
			if closeErr := exec.Close(); closeErr != nil {
				t.Errorf("executor.Close() error = %v", closeErr)
			}
		})
	}

	srv := NewServer(cfg, st, exec, opts...)
	srv.Panel.GET("/ping", func(c echo.Context) error {
		u, ok := middleware.CurrentUser(c)
		if !ok {
			return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "missing user")
		}
		return WriteData(c, http.StatusOK, map[string]string{"username": u.Username})
	})
	srv.Admin.GET("/ping", func(c echo.Context) error {
		u, ok := middleware.CurrentUser(c)
		if !ok {
			return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "missing user")
		}
		return WriteData(c, http.StatusOK, map[string]string{"username": u.Username})
	})

	return &testEnv{
		server: srv,
		store:  st,
		cfg:    cfg,
	}
}

func doAPIRequest(t *testing.T, srv *Server, method, path string, body any, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode request body: %v", err)
		}
	}
	req := httptest.NewRequestWithContext(context.Background(), method, path, &buf)
	req.RemoteAddr = "198.51.100.10:12345"
	if method == http.MethodPost || method == http.MethodPut || method == http.MethodPatch || method == http.MethodDelete {
		req.Header.Set("Origin", testOrigin)
		req.Header.Set("X-Requested-With", "XMLHttpRequest")
		req.Header.Set("Content-Type", "application/json")
	}
	for _, ck := range cookies {
		req.AddCookie(ck)
	}
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	return rec
}

func decodeErrorCode(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var payload ErrorResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("unmarshal error response (%s): %v", rec.Body.String(), err)
	}
	return payload.Error.Code
}

func findCookie(rec *httptest.ResponseRecorder, name string) *http.Cookie {
	for _, ck := range rec.Result().Cookies() {
		if ck.Name == name {
			return ck
		}
	}
	return nil
}

func firstPlanID(t *testing.T, st *store.Store) int64 {
	t.Helper()
	plans, err := st.ListActivePlans(context.Background())
	if err != nil || len(plans) == 0 {
		t.Fatalf("ListActivePlans() len=%d err=%v", len(plans), err)
	}
	return plans[0].ID
}

func TestHealthAndPublicPlans(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false)

	rec := doAPIRequest(t, env.server, http.MethodGet, "/api/health", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/health = %d, want 200", rec.Code)
	}

	if _, err := env.store.DB().ExecContext(context.Background(),
		`INSERT INTO plans (name, price_idr, max_domains, max_databases, disk_quota_mb, max_upload_mb, is_active) VALUES ('Hidden', 99000, 1, 1, 100, 10, 0)`,
	); err != nil {
		t.Fatalf("insert inactive plan: %v", err)
	}

	rec = doAPIRequest(t, env.server, http.MethodGet, "/api/public/plans", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/public/plans = %d, want 200", rec.Code)
	}
	var resp struct {
		Data []store.Plan `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal plans: %v", err)
	}
	if len(resp.Data) != 3 {
		t.Fatalf("len(plans) = %d, want 3 active plans", len(resp.Data))
	}
}

func TestRegisterValidationAndConflicts(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)

	reserved := []string{
		"root", "admin", "www-data", "ubuntu", "pma", "panel",
		"system", "mysql", "nobody", "sftponly", "hosting", "hostpanel",
	}
	for _, uname := range reserved {
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
			"name":     "Test User",
			"username": uname,
			"email":    uname + "@example.test",
			"password": "Password123!",
			"plan_id":  planID,
		})
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("reserved username %q status = %d, want 400", uname, rec.Code)
		}
	}

	invalidUsernames := []string{"Alice", "ab", "a1234567890123456", "1alice", "al_ice", "al.ice", " al"}
	for _, uname := range invalidUsernames {
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
			"name":     "Test User",
			"username": uname,
			"email":    "baduser@example.test",
			"password": "Password123!",
			"plan_id":  planID,
		})
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("invalid username %q status = %d, want 400", uname, rec.Code)
		}
	}

	// Password > 72 bytes rejected.
	longPass := string(bytes.Repeat([]byte("a"), 73))
	rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Alice",
		"username": "alice01",
		"email":    "alice01@example.test",
		"password": longPass,
		"plan_id":  planID,
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("long password status = %d, want 400", rec.Code)
	}

	// Valid registration.
	rec = doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Alice",
		"username": "alice01",
		"email":    "Alice01@Example.Test",
		"password": "Password123!",
		"plan_id":  planID,
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("valid register status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
	}

	created, err := env.store.GetUserByIdentifier(context.Background(), "alice01")
	if err != nil {
		t.Fatalf("GetUserByIdentifier() error = %v", err)
	}
	if created.Status != store.UserStatusPending || created.Role != store.UserRoleUser || created.TokenVersion != 1 {
		t.Fatalf("unexpected created user state: %+v", created)
	}
	if err := bcrypt.CompareHashAndPassword([]byte(created.PasswordHash), []byte("Password123!")); err != nil {
		t.Fatalf("stored bcrypt hash mismatch: %v", err)
	}

	// Duplicate username -> 409.
	rec = doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Alice Two",
		"username": "alice01",
		"email":    "other@example.test",
		"password": "Password123!",
		"plan_id":  planID,
	})
	if rec.Code != http.StatusConflict {
		t.Fatalf("duplicate username status = %d, want 409", rec.Code)
	}

	// Duplicate email (case-insensitive) -> 409.
	rec = doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Alice Three",
		"username": "alice02",
		"email":    "alice01@example.test",
		"password": "Password123!",
		"plan_id":  planID,
	})
	if rec.Code != http.StatusConflict {
		t.Fatalf("duplicate email status = %d, want 409", rec.Code)
	}
}

func TestCookieAttributesSecureAndDev(t *testing.T) {
	t.Parallel()

	t.Run("prod uses __Host-hp_session", func(t *testing.T) {
		t.Parallel()
		env := newTestEnv(t, true)
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
			"identifier": "admin",
			"password":   "AdminPassword123!",
		})
		if rec.Code != http.StatusOK {
			t.Fatalf("login status = %d, want 200", rec.Code)
		}
		ck := findCookie(rec, "__Host-hp_session")
		if ck == nil {
			t.Fatal("expected __Host-hp_session cookie")
		}
		if !ck.HttpOnly || !ck.Secure || ck.Path != "/" || ck.Domain != "" || ck.SameSite != http.SameSiteLaxMode {
			t.Fatalf("unexpected __Host cookie attributes: %+v", ck)
		}
	})

	t.Run("dev uses hp_session", func(t *testing.T) {
		t.Parallel()
		env := newTestEnv(t, false)
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
			"identifier": "admin@example.my.id",
			"password":   "AdminPassword123!",
		})
		if rec.Code != http.StatusOK {
			t.Fatalf("login status = %d, want 200", rec.Code)
		}
		ck := findCookie(rec, "hp_session")
		if ck == nil {
			t.Fatal("expected hp_session cookie")
		}
		if !ck.HttpOnly || ck.Secure || ck.Path != "/" || ck.Domain != "" || ck.SameSite != http.SameSiteLaxMode {
			t.Fatalf("unexpected dev cookie attributes: %+v", ck)
		}
	})
}

func TestRBACAndRealTimeRevocation(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)

	// Register pending user.
	rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Bob",
		"username": "bobuser",
		"email":    "bob@example.test",
		"password": "Password123!",
		"plan_id":  planID,
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("register bob = %d, want 201", rec.Code)
	}

	// Wrong password rejected.
	rec = doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"identifier": "bobuser",
		"password":   "WrongPassword!",
	})
	if rec.Code != http.StatusUnauthorized || decodeErrorCode(t, rec) != "INVALID_CREDENTIALS" {
		t.Fatalf("wrong password got status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Pending user login succeeds; /api/auth/me allowed, /api/panel/* and /api/admin/* blocked.
	rec = doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"identifier": "bobuser",
		"password":   "Password123!",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("login bob = %d, want 200", rec.Code)
	}
	bobCookie := findCookie(rec, "hp_session")
	if bobCookie == nil {
		t.Fatal("missing bob cookie")
	}

	if meRec := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, bobCookie); meRec.Code != http.StatusOK {
		t.Fatalf("pending user /api/auth/me = %d, want 200", meRec.Code)
	}
	panelRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/ping", nil, bobCookie)
	if panelRec.Code != http.StatusForbidden || decodeErrorCode(t, panelRec) != "ACCOUNT_PENDING" {
		t.Fatalf("pending user /api/panel/ping = %d (%s), want 403 ACCOUNT_PENDING", panelRec.Code, panelRec.Body.String())
	}
	adminRec := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/ping", nil, bobCookie)
	if adminRec.Code != http.StatusForbidden || decodeErrorCode(t, adminRec) != "FORBIDDEN" {
		t.Fatalf("pending user /api/admin/ping = %d (%s), want 403 FORBIDDEN", adminRec.Code, adminRec.Body.String())
	}

	// Activate bob -> /api/panel/ping allowed, /api/admin/ping still blocked.
	if _, err := env.store.DB().ExecContext(context.Background(), `UPDATE users SET status = 'active' WHERE username = 'bobuser'`); err != nil {
		t.Fatalf("activate bob: %v", err)
	}
	if panelRec = doAPIRequest(t, env.server, http.MethodGet, "/api/panel/ping", nil, bobCookie); panelRec.Code != http.StatusOK {
		t.Fatalf("active user /api/panel/ping = %d, want 200", panelRec.Code)
	}
	if adminRec = doAPIRequest(t, env.server, http.MethodGet, "/api/admin/ping", nil, bobCookie); adminRec.Code != http.StatusForbidden {
		t.Fatalf("active user /api/admin/ping = %d, want 403", adminRec.Code)
	}

	// Wrong current_password on change-password fails without revoking token.
	cpBad := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/change-password", map[string]string{
		"current_password": "WrongPassword!",
		"new_password":     "NewPassword123!",
	}, bobCookie)
	if cpBad.Code != http.StatusBadRequest || decodeErrorCode(t, cpBad) != "INVALID_CURRENT_PASSWORD" {
		t.Fatalf("wrong current password got %d (%s)", cpBad.Code, cpBad.Body.String())
	}

	// Valid change-password increments token_version and invalidates old cookie immediately.
	cpOK := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/change-password", map[string]string{
		"current_password": "Password123!",
		"new_password":     "NewPassword123!",
	}, bobCookie)
	if cpOK.Code != http.StatusOK {
		t.Fatalf("change-password = %d, want 200 (%s)", cpOK.Code, cpOK.Body.String())
	}
	newBobCookie := findCookie(cpOK, "hp_session")
	if newBobCookie == nil {
		t.Fatal("expected refreshed session cookie after change-password")
	}

	if staleRec := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, bobCookie); staleRec.Code != http.StatusUnauthorized {
		t.Fatalf("stale token_version /api/auth/me = %d, want 401", staleRec.Code)
	}
	if freshRec := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, newBobCookie); freshRec.Code != http.StatusOK {
		t.Fatalf("fresh token_version /api/auth/me = %d, want 200", freshRec.Code)
	}

	// Suspend bob -> active JWT immediately rejected with 403 ACCOUNT_SUSPENDED.
	if _, err := env.store.DB().ExecContext(context.Background(), `UPDATE users SET status = 'suspended' WHERE username = 'bobuser'`); err != nil {
		t.Fatalf("suspend bob: %v", err)
	}
	if suspRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/ping", nil, newBobCookie); suspRec.Code != http.StatusForbidden || decodeErrorCode(t, suspRec) != "ACCOUNT_SUSPENDED" {
		t.Fatalf("suspended JWT /api/panel/ping = %d (%s), want 403 ACCOUNT_SUSPENDED", suspRec.Code, suspRec.Body.String())
	}
	// Suspended user login with wrong password returns 401 (not 403) to avoid status oracle.
	if suspWrong := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"identifier": "bobuser",
		"password":   "WrongPassword!",
	}); suspWrong.Code != http.StatusUnauthorized {
		t.Fatalf("suspended user wrong password = %d, want 401", suspWrong.Code)
	}
	// Suspended user login with right password returns 403 ACCOUNT_SUSPENDED.
	if suspRight := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"identifier": "bobuser",
		"password":   "NewPassword123!",
	}); suspRight.Code != http.StatusForbidden || decodeErrorCode(t, suspRight) != "ACCOUNT_SUSPENDED" {
		t.Fatalf("suspended user right password = %d (%s), want 403 ACCOUNT_SUSPENDED", suspRight.Code, suspRight.Body.String())
	}

	// Admin can access /api/admin/ping, and logout clears cookie.
	adminLogin := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"identifier": "admin",
		"password":   "AdminPassword123!",
	})
	if adminLogin.Code != http.StatusOK {
		t.Fatalf("admin login = %d, want 200", adminLogin.Code)
	}
	adminCookie := findCookie(adminLogin, "hp_session")
	if adminPing := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/ping", nil, adminCookie); adminPing.Code != http.StatusOK {
		t.Fatalf("admin /api/admin/ping = %d, want 200", adminPing.Code)
	}
	logoutRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/logout", map[string]any{}, adminCookie)
	if logoutRec.Code != http.StatusOK {
		t.Fatalf("logout = %d, want 200", logoutRec.Code)
	}
	cleared := findCookie(logoutRec, "hp_session")
	if cleared == nil || cleared.MaxAge >= 0 {
		t.Fatalf("expected cleared session cookie with MaxAge < 0, got %+v", cleared)
	}
}

func TestLoginRateLimitEndpoint(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(2, 2, time.Minute))

	for i := range 2 {
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
			"identifier": "nobody",
			"password":   "wrongpass",
		})
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d status = %d, want 401", i+1, rec.Code)
		}
	}

	rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"identifier": "nobody",
		"password":   "wrongpass",
	})
	if rec.Code != http.StatusTooManyRequests || decodeErrorCode(t, rec) != "RATE_LIMITED" {
		t.Fatalf("3rd attempt status = %d (%s), want 429 RATE_LIMITED", rec.Code, rec.Body.String())
	}
}
