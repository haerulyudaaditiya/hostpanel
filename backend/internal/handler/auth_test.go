package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/middleware"
	"hostpanel/internal/oauth"
	"hostpanel/internal/store"
	"hostpanel/internal/totp"
	"hostpanel/internal/turnstile"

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
		BackupDirPath:      t.TempDir(),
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
	if len(resp.Data) != 2 {
		t.Fatalf("len(plans) = %d, want 2 active plans", len(resp.Data))
	}
}

func TestRegisterValidationAndConflicts(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)

	// Password > 72 bytes rejected.
	longPass := string(bytes.Repeat([]byte("a"), 73))
	rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Alice",
		"email":    "alice01@example.test",
		"password": longPass,
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("long password status = %d, want 400", rec.Code)
	}

	// Valid registration creates onboarding user and sets session cookie immediately.
	rec = doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Alice",
		"email":    "Alice01@Example.Test",
		"password": "Password123!",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("valid register status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
	}
	aliceCookie := findCookie(rec, "hp_session")
	if aliceCookie == nil {
		t.Fatal("expected session cookie after registration")
	}

	created, err := env.store.GetUserByEmail(context.Background(), "alice01@example.test")
	if err != nil {
		t.Fatalf("GetUserByEmail() error = %v", err)
	}
	if created.Status != store.UserStatusOnboarding || created.Role != store.UserRoleUser || created.TokenVersion != 1 || created.Username != "" || created.EmailVerified || !created.HasPassword {
		t.Fatalf("unexpected created user state: %+v", created)
	}
	if err := bcrypt.CompareHashAndPassword([]byte(created.PasswordHash), []byte("Password123!")); err != nil {
		t.Fatalf("stored bcrypt hash mismatch: %v", err)
	}

	// Onboarding user blocked from /api/panel/* with 403 ACCOUNT_ONBOARDING.
	panelRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/ping", nil, aliceCookie)
	if panelRec.Code != http.StatusForbidden || decodeErrorCode(t, panelRec) != "ACCOUNT_ONBOARDING" {
		t.Fatalf("onboarding user /api/panel/ping = %d (%s), want 403 ACCOUNT_ONBOARDING", panelRec.Code, panelRec.Body.String())
	}

	// Duplicate email (case-insensitive) -> 409.
	rec = doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Alice Three",
		"email":    "alice01@example.test",
		"password": "Password123!",
	})
	if rec.Code != http.StatusConflict {
		t.Fatalf("duplicate email status = %d, want 409", rec.Code)
	}

	// Unknown field "username" on onboarding is rejected with 400 VALIDATION_ERROR.
	badOnb := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/onboarding", map[string]any{
		"username": "alice01",
		"plan_id":  planID,
	}, aliceCookie)
	if badOnb.Code != http.StatusBadRequest || decodeErrorCode(t, badOnb) != "VALIDATION_ERROR" {
		t.Fatalf("onboarding with username field = %d (%s), want 400 VALIDATION_ERROR", badOnb.Code, badOnb.Body.String())
	}

	// Invalid or inactive plan_id rejected with 400 INVALID_PLAN.
	if _, err := env.store.DB().ExecContext(context.Background(),
		`INSERT INTO plans (name, price_idr, max_domains, max_databases, disk_quota_mb, max_upload_mb, is_active) VALUES ('Inactive Plan', 10000, 1, 1, 100, 10, 0)`,
	); err != nil {
		t.Fatalf("insert inactive plan: %v", err)
	}
	var inactivePlanID int64
	if err := env.store.DB().QueryRowContext(context.Background(), `SELECT id FROM plans WHERE name = 'Inactive Plan'`).Scan(&inactivePlanID); err != nil {
		t.Fatalf("query inactive plan id: %v", err)
	}
	for _, badPlanID := range []int64{0, 99999, inactivePlanID} {
		onb := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/onboarding", map[string]any{
			"plan_id": badPlanID,
		}, aliceCookie)
		if onb.Code != http.StatusBadRequest || decodeErrorCode(t, onb) != "INVALID_PLAN" {
			t.Fatalf("invalid plan_id %d = %d (%s), want 400 INVALID_PLAN", badPlanID, onb.Code, onb.Body.String())
		}
	}

	// Valid onboarding without username transitions user to pending with ^hp[1-9][0-9]{4}$ username.
	onbOK := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/onboarding", map[string]any{
		"plan_id": planID,
	}, aliceCookie)
	if onbOK.Code != http.StatusOK {
		t.Fatalf("valid onboarding status = %d (%s), want 200", onbOK.Code, onbOK.Body.String())
	}
	var onbPayload struct {
		Data struct {
			User store.User `json:"user"`
		} `json:"data"`
	}
	if err := json.Unmarshal(onbOK.Body.Bytes(), &onbPayload); err != nil {
		t.Fatalf("unmarshal onboarding: %v", err)
	}
	if onbPayload.Data.User.Status != store.UserStatusPending || !testAutoUsernameRe.MatchString(onbPayload.Data.User.Username) {
		t.Fatalf("unexpected onboarded user: %+v", onbPayload.Data.User)
	}
	logs, _, err := env.store.ListAuditLogs(context.Background(), 10, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	wantDetail := "username=" + onbPayload.Data.User.Username + " plan_id=" + strconv.FormatInt(planID, 10)
	foundOnbAudit := false
	for _, entry := range logs {
		if entry.Action == "auth.onboarding_completed" && strings.Contains(entry.Details, wantDetail) {
			foundOnbAudit = true
			break
		}
	}
	if !foundOnbAudit {
		t.Fatalf("missing auth.onboarding_completed audit log with %q", wantDetail)
	}

	// Repeating onboarding -> 409 INVALID_STATE.
	onbDup := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/onboarding", map[string]any{
		"plan_id": planID,
	}, aliceCookie)
	if onbDup.Code != http.StatusConflict || decodeErrorCode(t, onbDup) != "INVALID_STATE" {
		t.Fatalf("repeat onboarding status = %d (%s), want 409 INVALID_STATE", onbDup.Code, onbDup.Body.String())
	}
}

func TestCookieAttributesSecureAndDev(t *testing.T) {
	t.Parallel()

	t.Run("prod uses __Host-hp_session", func(t *testing.T) {
		t.Parallel()
		env := newTestEnv(t, true)
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
			"email":    "admin@example.my.id",
			"password": "AdminPassword123!",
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
			"email":    "admin@example.my.id",
			"password": "AdminPassword123!",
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

	// Register and complete onboarding to create pending user.
	bob := registerUser(t, env.server, "Bob", "bob@example.test", planID)

	// Login with valid username (non-email) or legacy identifier field is rejected.
	for _, nonEmail := range []string{bob.Username, "admin"} {
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
			"email":    nonEmail,
			"password": "Password123!",
		})
		if rec.Code != http.StatusUnauthorized || decodeErrorCode(t, rec) != "INVALID_CREDENTIALS" {
			t.Fatalf("username-only login %q = %d (%s), want 401 INVALID_CREDENTIALS", nonEmail, rec.Code, rec.Body.String())
		}
	}
	legacyRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"identifier": "bob@example.test",
		"password":   "Password123!",
	})
	if legacyRec.Code != http.StatusBadRequest || decodeErrorCode(t, legacyRec) != "VALIDATION_ERROR" {
		t.Fatalf("legacy identifier field = %d (%s), want 400 VALIDATION_ERROR", legacyRec.Code, legacyRec.Body.String())
	}

	// Wrong password rejected.
	rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"email":    "bob@example.test",
		"password": "WrongPassword!",
	})
	if rec.Code != http.StatusUnauthorized || decodeErrorCode(t, rec) != "INVALID_CREDENTIALS" {
		t.Fatalf("wrong password got status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Pending user login succeeds; /api/auth/me allowed, /api/panel/* and /api/admin/* blocked.
	rec = doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"email":    "bob@example.test",
		"password": "Password123!",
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
	if _, err := env.store.DB().ExecContext(context.Background(), `UPDATE users SET status = 'active' WHERE id = ?`, bob.ID); err != nil {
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
	if _, err := env.store.DB().ExecContext(context.Background(), `UPDATE users SET status = 'suspended' WHERE id = ?`, bob.ID); err != nil {
		t.Fatalf("suspend bob: %v", err)
	}
	if suspRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/ping", nil, newBobCookie); suspRec.Code != http.StatusForbidden || decodeErrorCode(t, suspRec) != "ACCOUNT_SUSPENDED" {
		t.Fatalf("suspended JWT /api/panel/ping = %d (%s), want 403 ACCOUNT_SUSPENDED", suspRec.Code, suspRec.Body.String())
	}
	// Suspended user login with wrong password returns 401 (not 403) to avoid status oracle.
	if suspWrong := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"email":    "bob@example.test",
		"password": "WrongPassword!",
	}); suspWrong.Code != http.StatusUnauthorized {
		t.Fatalf("suspended user wrong password = %d, want 401", suspWrong.Code)
	}
	// Suspended user login with right password returns 403 ACCOUNT_SUSPENDED.
	if suspRight := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"email":    "bob@example.test",
		"password": "NewPassword123!",
	}); suspRight.Code != http.StatusForbidden || decodeErrorCode(t, suspRight) != "ACCOUNT_SUSPENDED" {
		t.Fatalf("suspended user right password = %d (%s), want 403 ACCOUNT_SUSPENDED", suspRight.Code, suspRight.Body.String())
	}

	// Admin can access /api/admin/ping, and logout clears cookie.
	adminLogin := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"email":    "admin@example.my.id",
		"password": "AdminPassword123!",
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
			"email":    "nobody@example.test",
			"password": "wrongpass",
		})
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d status = %d, want 401", i+1, rec.Code)
		}
	}

	rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"email":    "nobody@example.test",
		"password": "wrongpass",
	})
	if rec.Code != http.StatusTooManyRequests || decodeErrorCode(t, rec) != "RATE_LIMITED" {
		t.Fatalf("3rd attempt status = %d (%s), want 429 RATE_LIMITED", rec.Code, rec.Body.String())
	}
}

type captureMailer struct {
	mu               sync.Mutex
	verifyURL        string
	resetURL         string
	verifyCount      int
	resetCount       int
	approvedCount    int
	suspendedCount   int
	reactivatedCount      int
	paymentConfirmedCount int
	expiryReminderCount   int
	billingSuspendedCount int
	lastApproved          string
	lastLoginURL          string
	lastPaymentInvoice    string
	returnErr             error
}

func (m *captureMailer) SendVerifyEmail(_ context.Context, _, _, verifyURL string) error {
	m.mu.Lock()
	m.verifyURL = verifyURL
	m.verifyCount++
	err := m.returnErr
	m.mu.Unlock()
	return err
}

func (m *captureMailer) SendPasswordReset(_ context.Context, _, _, resetURL string) error {
	m.mu.Lock()
	m.resetURL = resetURL
	m.resetCount++
	err := m.returnErr
	m.mu.Unlock()
	return err
}

func (m *captureMailer) SendAccountApproved(_ context.Context, toEmail, _, username, planName, loginURL string) error {
	m.mu.Lock()
	m.approvedCount++
	m.lastApproved = toEmail + ":" + username + ":" + planName
	m.lastLoginURL = loginURL
	err := m.returnErr
	m.mu.Unlock()
	return err
}

func (m *captureMailer) SendAccountSuspended(_ context.Context, _, _ string) error {
	m.mu.Lock()
	m.suspendedCount++
	err := m.returnErr
	m.mu.Unlock()
	return err
}

func (m *captureMailer) SendAccountReactivated(_ context.Context, _, _, loginURL string) error {
	m.mu.Lock()
	m.reactivatedCount++
	m.lastLoginURL = loginURL
	err := m.returnErr
	m.mu.Unlock()
	return err
}

func (m *captureMailer) SendPaymentConfirmed(_ context.Context, _, _, invoiceNumber, _ string, _, _ int, _, _ string) error {
	m.mu.Lock()
	m.paymentConfirmedCount++
	m.lastPaymentInvoice = invoiceNumber
	err := m.returnErr
	m.mu.Unlock()
	return err
}

func (m *captureMailer) SendExpiryReminder(_ context.Context, _, _, _, _ string, _ int, _ string) error {
	m.mu.Lock()
	m.expiryReminderCount++
	err := m.returnErr
	m.mu.Unlock()
	return err
}

func (m *captureMailer) SendAccountBillingSuspended(_ context.Context, _, _, _, _ string) error {
	m.mu.Lock()
	m.billingSuspendedCount++
	err := m.returnErr
	m.mu.Unlock()
	return err
}

func extractTokenFromURL(t *testing.T, rawURL string) string {
	t.Helper()
	u, err := url.Parse(rawURL)
	if err != nil {
		t.Fatalf("parse email URL %q: %v", rawURL, err)
	}
	tok := u.Query().Get("token")
	if tok == "" {
		t.Fatalf("missing token query param in %q", rawURL)
	}
	return tok
}

func TestVerifyEmailForgotAndResetPasswordFlow(t *testing.T) {
	t.Parallel()
	mailSpy := &captureMailer{}
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute), WithMailer(mailSpy))
	planID := firstPlanID(t, env.store)

	reg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Verify Me",
		"email":    "verify@example.test",
		"password": "Password123!",
	})
	if reg.Code != http.StatusCreated {
		t.Fatalf("register = %d (%s)", reg.Code, reg.Body.String())
	}
	ck := findCookie(reg, "hp_session")
	if ck == nil {
		t.Fatal("missing session cookie")
	}

	// Resend immediately -> 429 cooldown.
	if resend := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/verify-email/resend", map[string]any{}, ck); resend.Code != http.StatusTooManyRequests {
		t.Fatalf("immediate resend = %d (%s), want 429", resend.Code, resend.Body.String())
	}

	verifyTok := extractTokenFromURL(t, mailSpy.verifyURL)
	vRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/verify-email", map[string]string{"token": verifyTok})
	if vRec.Code != http.StatusOK {
		t.Fatalf("verify-email = %d (%s)", vRec.Code, vRec.Body.String())
	}
	// Token is single-use.
	if reuse := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/verify-email", map[string]string{"token": verifyTok}); reuse.Code != http.StatusBadRequest {
		t.Fatalf("reuse verify token = %d, want 400", reuse.Code)
	}

	// Onboarding then admin approve succeeds because email is verified.
	onb := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/onboarding", map[string]any{
		"plan_id": planID,
	}, ck)
	if onb.Code != http.StatusOK {
		t.Fatalf("onboarding = %d (%s)", onb.Code, onb.Body.String())
	}

	// Forgot password: unknown email still returns 200 (anti-enumeration) without sending mail.
	if unknownForgot := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/forgot-password", map[string]string{"email": "ghost@example.test"}); unknownForgot.Code != http.StatusOK {
		t.Fatalf("forgot unknown email = %d, want 200", unknownForgot.Code)
	}
	if mailSpy.resetCount != 0 {
		t.Fatalf("expected 0 reset emails for unknown user, got %d", mailSpy.resetCount)
	}

	if forgot := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/forgot-password", map[string]string{"email": "verify@example.test"}); forgot.Code != http.StatusOK {
		t.Fatalf("forgot known email = %d (%s)", forgot.Code, forgot.Body.String())
	}
	if mailSpy.resetCount != 1 {
		t.Fatalf("expected 1 reset email, got %d", mailSpy.resetCount)
	}
	resetTok := extractTokenFromURL(t, mailSpy.resetURL)
	resetRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/reset-password", map[string]string{
		"token":        resetTok,
		"new_password": "NewPassword456!",
	})
	if resetRec.Code != http.StatusOK {
		t.Fatalf("reset-password = %d (%s)", resetRec.Code, resetRec.Body.String())
	}
	// Old session cookie invalidated via token_version bump.
	if me := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, ck); me.Code != http.StatusUnauthorized {
		t.Fatalf("old cookie after reset-password = %d, want 401", me.Code)
	}
	// Token cannot be reused.
	if reuse := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/reset-password", map[string]string{
		"token":        resetTok,
		"new_password": "AnotherPassword789!",
	}); reuse.Code != http.StatusBadRequest {
		t.Fatalf("reuse reset token = %d, want 400", reuse.Code)
	}
	// New password logs in cleanly.
	_ = loginCookie(t, env.server, "verify@example.test", "NewPassword456!")
}

func TestGoogleOAuthCallbackFlowsAndLogoutAll(t *testing.T) {
	t.Parallel()

	var currentUserJSON string
	tokenSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if _, err := w.Write([]byte(`{"access_token":"tok-1","token_type":"Bearer"}`)); err != nil {
			t.Errorf("write token response: %v", err)
		}
	}))
	defer tokenSrv.Close()

	userInfoSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if _, err := w.Write([]byte(currentUserJSON)); err != nil {
			t.Errorf("write userinfo response: %v", err)
		}
	}))
	defer userInfoSrv.Close()

	cfg := config.Config{
		AppOrigin:          testOrigin,
		GoogleClientID:     "gid",
		GoogleClientSecret: "gsecret",
		GoogleRedirectURL:  testOrigin + "/api/auth/google/callback",
	}
	googleClient := oauth.NewGoogleClientWithEndpoints(cfg, oauth.Endpoints{
		AuthURL:     "https://accounts.example.test/auth",
		TokenURL:    tokenSrv.URL,
		UserInfoURL: userInfoSrv.URL,
	})
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute), WithGoogleOAuth(googleClient))

	startAndCallback := func(plan, code string) *httptest.ResponseRecorder {
		startPath := "/api/auth/google/start"
		if plan != "" {
			startPath += "?plan=" + plan
		}
		startRec := doAPIRequest(t, env.server, http.MethodGet, startPath, nil)
		if startRec.Code != http.StatusFound {
			t.Fatalf("google start = %d, want 302", startRec.Code)
		}
		oauthCk := findCookie(startRec, "hp_oauth")
		if oauthCk == nil {
			t.Fatal("missing hp_oauth cookie")
		}
		loc, err := url.Parse(startRec.Header().Get("Location"))
		if err != nil {
			t.Fatalf("parse redirect Location: %v", err)
		}
		state := loc.Query().Get("state")
		return doAPIRequest(t, env.server, http.MethodGet, "/api/auth/google/callback?code="+code+"&state="+state, nil, oauthCk)
	}

	// 1. New Google user -> onboarding + session cookie + verified email.
	currentUserJSON = `{"sub":"sub-new","email":"gnew@example.test","email_verified":true,"name":"Google New"}`
	cb1 := startAndCallback("pro", "code-1")
	if cb1.Code != http.StatusFound || !strings.Contains(cb1.Header().Get("Location"), "/auth/callback?plan=pro") {
		t.Fatalf("new google user redirect = %d loc=%q", cb1.Code, cb1.Header().Get("Location"))
	}
	gCookie := findCookie(cb1, "hp_session")
	if gCookie == nil {
		t.Fatal("expected hp_session cookie for new Google user")
	}
	// Password login on Google-only account rejected with 401.
	if badLogin := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"email":    "gnew@example.test",
		"password": "Anything123!",
	}); badLogin.Code != http.StatusUnauthorized {
		t.Fatalf("google-only password login = %d, want 401", badLogin.Code)
	}
	// Google OAuth onboarding without username succeeds and generates hpXXXXX username.
	planID := firstPlanID(t, env.store)
	gOnb := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/onboarding", map[string]any{
		"plan_id": planID,
	}, gCookie)
	if gOnb.Code != http.StatusOK {
		t.Fatalf("google onboarding = %d (%s), want 200", gOnb.Code, gOnb.Body.String())
	}
	var gOnbPayload struct {
		Data struct {
			User store.User `json:"user"`
		} `json:"data"`
	}
	if err := json.Unmarshal(gOnb.Body.Bytes(), &gOnbPayload); err != nil {
		t.Fatalf("unmarshal google onboarding: %v", err)
	}
	if gOnbPayload.Data.User.Status != store.UserStatusPending || !testAutoUsernameRe.MatchString(gOnbPayload.Data.User.Username) {
		t.Fatalf("unexpected google onboarded user: %+v", gOnbPayload.Data.User)
	}
	// Google-only user can set initial password without current_password.
	setPW := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/change-password", map[string]string{
		"new_password": "SetPassword123!",
	}, gCookie)
	if setPW.Code != http.StatusOK {
		t.Fatalf("google-only change-password = %d (%s)", setPW.Code, setPW.Body.String())
	}
	newGCookie := findCookie(setPW, "hp_session")
	if newGCookie == nil {
		t.Fatal("missing refreshed session cookie")
	}
	// logout-all revokes the session token immediately.
	logoutAll := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/logout-all", map[string]any{}, newGCookie)
	if logoutAll.Code != http.StatusOK {
		t.Fatalf("logout-all = %d (%s)", logoutAll.Code, logoutAll.Body.String())
	}
	if me := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, newGCookie); me.Code != http.StatusUnauthorized {
		t.Fatalf("me after logout-all = %d, want 401", me.Code)
	}

	// 2. Admin email auto-link is blocked.
	currentUserJSON = `{"sub":"sub-admin","email":"admin@example.my.id","email_verified":true,"name":"Evil Admin"}`
	cbAdmin := startAndCallback("", "code-2")
	if cbAdmin.Code != http.StatusFound || !strings.Contains(cbAdmin.Header().Get("Location"), "error=admin_oauth_forbidden") {
		t.Fatalf("admin oauth redirect = %d loc=%q, want error=admin_oauth_forbidden", cbAdmin.Code, cbAdmin.Header().Get("Location"))
	}

	// 3. Pre-registered unverified onboarding user gets linked via Google: password & old session MUST be invalidated.
	reg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Attacker PreReg",
		"email":    "existing@example.test",
		"password": "Password123!",
	})
	if reg.Code != http.StatusCreated {
		t.Fatalf("register existing = %d", reg.Code)
	}
	attackerCookie := findCookie(reg, "hp_session")
	if attackerCookie == nil {
		t.Fatal("expected hp_session cookie from register")
	}
	currentUserJSON = `{"sub":"sub-existing","email":"existing@example.test","email_verified":true,"name":"Victim Google"}`
	cbLink := startAndCallback("", "code-3")
	if cbLink.Code != http.StatusFound || !strings.HasSuffix(cbLink.Header().Get("Location"), "/auth/callback") {
		t.Fatalf("existing user link redirect = %d loc=%q", cbLink.Code, cbLink.Header().Get("Location"))
	}
	victimCookie := findCookie(cbLink, "hp_session")
	if victimCookie == nil {
		t.Fatal("expected hp_session cookie for victim Google login")
	}
	linked, err := env.store.GetUserByEmail(context.Background(), "existing@example.test")
	if err != nil || !linked.GoogleLinked || !linked.EmailVerified || linked.HasPassword {
		t.Fatalf("expected linked, verified, passwordless user, got %+v err=%v", linked, err)
	}
	if staleMe := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, attackerCookie); staleMe.Code != http.StatusUnauthorized {
		t.Fatalf("attacker pre-reg cookie /api/auth/me = %d, want 401", staleMe.Code)
	}
	if attackerLogin := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"email":    "existing@example.test",
		"password": "Password123!",
	}); attackerLogin.Code != http.StatusUnauthorized {
		t.Fatalf("attacker pre-reg password login = %d, want 401", attackerLogin.Code)
	}
	if victimMe := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, victimCookie); victimMe.Code != http.StatusOK {
		t.Fatalf("victim Google cookie /api/auth/me = %d, want 200", victimMe.Code)
	}

	// 4. Pre-registered unverified user who already completed onboarding (status=pending) is blocked from auto-linking.
	_ = registerUser(t, env.server, "Attacker Onboarded", "onboarded-unverified@example.test", planID)
	currentUserJSON = `{"sub":"sub-onboarded-unverified","email":"onboarded-unverified@example.test","email_verified":true,"name":"Victim Two"}`
	cbConflict := startAndCallback("", "code-4")
	if cbConflict.Code != http.StatusFound || !strings.Contains(cbConflict.Header().Get("Location"), "error=oauth_conflict") {
		t.Fatalf("unverified onboarded auto-link = %d loc=%q, want error=oauth_conflict", cbConflict.Code, cbConflict.Header().Get("Location"))
	}
	conflictUser, err := env.store.GetUserByEmail(context.Background(), "onboarded-unverified@example.test")
	if err != nil || conflictUser.GoogleLinked || conflictUser.EmailVerified {
		t.Fatalf("expected conflict user to remain unlinked and unverified, got %+v err=%v", conflictUser, err)
	}
}

func TestTurnstileBlocksAuthEndpoints(t *testing.T) {
	t.Parallel()

	tsSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			t.Errorf("parse form: %v", err)
		}
		if r.PostForm.Get("response") == "ok" {
			if _, err := w.Write([]byte(`{"success":true}`)); err != nil {
				t.Errorf("write turnstile ok: %v", err)
			}
			return
		}
		if _, err := w.Write([]byte(`{"success":false}`)); err != nil {
			t.Errorf("write turnstile fail: %v", err)
		}
	}))
	defer tsSrv.Close()

	verifier := turnstile.NewCloudflareVerifier("sec", tsSrv.URL)
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute), WithTurnstile(verifier))

	badReg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":            "Bot",
		"email":           "bot@example.test",
		"password":        "Password123!",
		"turnstile_token": "bad",
	})
	if badReg.Code != http.StatusBadRequest || decodeErrorCode(t, badReg) != "TURNSTILE_FAILED" {
		t.Fatalf("turnstile fail on register = %d (%s), want 400 TURNSTILE_FAILED", badReg.Code, badReg.Body.String())
	}

	okReg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":            "Human",
		"email":           "human@example.test",
		"password":        "Password123!",
		"turnstile_token": "ok",
	})
	if okReg.Code != http.StatusCreated {
		t.Fatalf("turnstile pass on register = %d (%s), want 201", okReg.Code, okReg.Body.String())
	}
}

func TestAdmin2FALifecycleAndSecurity(t *testing.T) {
	t.Parallel()
	var nowUnix atomic.Int64
	nowUnix.Store(time.Date(2026, 12, 23, 10, 0, 15, 0, time.UTC).Unix())
	clock := func() time.Time { return time.Unix(nowUnix.Load(), 0).UTC() }

	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute), WithAuthClock(clock))
	planID := firstPlanID(t, env.store)

	// 1. Non-admin user receives 403 on 2FA setup.
	registerUser(t, env.server, "Client User", "client2fa@example.test", planID)
	clientCookie := loginCookie(t, env.server, "client2fa@example.test", "Password123!")
	nonAdminRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/2fa/setup", map[string]string{}, clientCookie)
	if nonAdminRec.Code != http.StatusForbidden {
		t.Fatalf("non-admin 2fa setup = %d (%s), want 403", nonAdminRec.Code, nonAdminRec.Body.String())
	}

	// 2. Admin setup -> enable 2FA.
	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")
	setupRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/2fa/setup", map[string]string{}, adminCookie)
	if setupRec.Code != http.StatusOK {
		t.Fatalf("admin 2fa setup = %d (%s)", setupRec.Code, setupRec.Body.String())
	}
	var setupResp struct {
		Data struct {
			Secret     string `json:"secret"`
			OTPAuthURL string `json:"otpauth_url"`
		} `json:"data"`
	}
	if err := json.Unmarshal(setupRec.Body.Bytes(), &setupResp); err != nil {
		t.Fatalf("unmarshal setupResp: %v", err)
	}
	if setupResp.Data.Secret == "" || !strings.HasPrefix(setupResp.Data.OTPAuthURL, "otpauth://totp/") {
		t.Fatalf("unexpected setup response: %+v", setupResp.Data)
	}

	enableCode, err := totp.GenerateCode(setupResp.Data.Secret, clock())
	if err != nil {
		t.Fatalf("GenerateCode(enable): %v", err)
	}
	enableRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/2fa/enable", map[string]string{
		"current_password": "AdminPassword123!",
		"code":             enableCode,
	}, adminCookie)
	if enableRec.Code != http.StatusOK {
		t.Fatalf("admin 2fa enable = %d (%s)", enableRec.Code, enableRec.Body.String())
	}
	var enableResp struct {
		Data struct {
			TOTPEnabled   bool     `json:"totp_enabled"`
			RecoveryCodes []string `json:"recovery_codes"`
		} `json:"data"`
	}
	if err := json.Unmarshal(enableRec.Body.Bytes(), &enableResp); err != nil {
		t.Fatalf("unmarshal enableResp: %v", err)
	}
	if !enableResp.Data.TOTPEnabled || len(enableResp.Data.RecoveryCodes) != totp.RecoveryCodeCount {
		t.Fatalf("unexpected enableResp: %+v", enableResp.Data)
	}

	// Verify /api/auth/me exposes totp_enabled but never leaks secret or recovery hashes.
	meRec := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, adminCookie)
	if meRec.Code != http.StatusOK {
		t.Fatalf("GET /api/auth/me = %d", meRec.Code)
	}
	meBody := meRec.Body.String()
	if !strings.Contains(meBody, `"totp_enabled":true`) ||
		strings.Contains(meBody, "totp_secret") ||
		strings.Contains(meBody, "totp_recovery") ||
		strings.Contains(meBody, "totp_last_step") {
		t.Fatalf("unexpected /api/auth/me payload: %s", meBody)
	}

	// 3. Admin login returns requires_2fa + challenge_token with NO session cookie.
	requestChallenge := func() string {
		t.Helper()
		loginRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
			"email":    "admin@example.my.id",
			"password": "AdminPassword123!",
		})
		if loginRec.Code != http.StatusOK {
			t.Fatalf("admin login = %d (%s)", loginRec.Code, loginRec.Body.String())
		}
		for _, ck := range loginRec.Result().Cookies() {
			if ck.Name == env.cfg.SessionCookieName() && ck.Value != "" {
				t.Fatalf("session cookie must not be set before 2FA verification: %+v", ck)
			}
		}
		var loginResp struct {
			Data struct {
				Requires2FA    bool   `json:"requires_2fa"`
				ChallengeToken string `json:"challenge_token"`
			} `json:"data"`
		}
		if err := json.Unmarshal(loginRec.Body.Bytes(), &loginResp); err != nil {
			t.Fatalf("unmarshal loginResp: %v", err)
		}
		if !loginResp.Data.Requires2FA || loginResp.Data.ChallengeToken == "" {
			t.Fatalf("expected 2FA challenge, got %+v", loginResp.Data)
		}
		return loginResp.Data.ChallengeToken
	}

	challenge1 := requestChallenge()

	// Challenge token MUST be rejected as a session cookie on /api/auth/me.
	fakeSessionCk := &http.Cookie{Name: env.cfg.SessionCookieName(), Value: challenge1}
	meChallengeRec := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, fakeSessionCk)
	if meChallengeRec.Code != http.StatusUnauthorized {
		t.Fatalf("challenge token on /api/auth/me = %d, want 401", meChallengeRec.Code)
	}

	// 4. Verify 2FA login with next TOTP step succeeds and sets session cookie.
	nowUnix.Add(30)
	loginCode, err := totp.GenerateCode(setupResp.Data.Secret, clock())
	if err != nil {
		t.Fatalf("GenerateCode(login): %v", err)
	}
	v1Rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login/2fa", map[string]string{
		"challenge_token": challenge1,
		"code":            loginCode,
	})
	if v1Rec.Code != http.StatusOK {
		t.Fatalf("login/2fa with TOTP = %d (%s)", v1Rec.Code, v1Rec.Body.String())
	}
	var sessionCk *http.Cookie
	for _, ck := range v1Rec.Result().Cookies() {
		if ck.Name == env.cfg.SessionCookieName() && ck.Value != "" {
			sessionCk = ck
			break
		}
	}
	if sessionCk == nil {
		t.Fatal("expected session cookie after successful 2FA login")
	}

	// 5. Replaying the exact same TOTP code on a fresh challenge fails with 401.
	challenge2 := requestChallenge()
	replayRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login/2fa", map[string]string{
		"challenge_token": challenge2,
		"code":            loginCode,
	})
	if replayRec.Code != http.StatusUnauthorized || decodeErrorCode(t, replayRec) != "INVALID_2FA_CODE" {
		t.Fatalf("replay TOTP = %d (%s), want 401 INVALID_2FA_CODE", replayRec.Code, replayRec.Body.String())
	}

	// 6. Login with recovery code succeeds once, reusing it fails.
	recovery := enableResp.Data.RecoveryCodes[0]
	rec1 := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login/2fa", map[string]string{
		"challenge_token": challenge2,
		"code":            recovery,
	})
	if rec1.Code != http.StatusOK {
		t.Fatalf("login/2fa with recovery code = %d (%s)", rec1.Code, rec1.Body.String())
	}
	challenge3 := requestChallenge()
	rec2 := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login/2fa", map[string]string{
		"challenge_token": challenge3,
		"code":            recovery,
	})
	if rec2.Code != http.StatusUnauthorized || decodeErrorCode(t, rec2) != "INVALID_2FA_CODE" {
		t.Fatalf("reused recovery code = %d (%s), want 401 INVALID_2FA_CODE", rec2.Code, rec2.Body.String())
	}

	// 7. Disable 2FA with a remaining recovery code; subsequent login returns session cookie directly.
	disableRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/2fa/disable", map[string]string{
		"current_password": "AdminPassword123!",
		"code":             enableResp.Data.RecoveryCodes[1],
	}, sessionCk)
	if disableRec.Code != http.StatusOK {
		t.Fatalf("disable 2FA = %d (%s)", disableRec.Code, disableRec.Body.String())
	}
	postDisableLogin := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"email":    "admin@example.my.id",
		"password": "AdminPassword123!",
	})
	if postDisableLogin.Code != http.StatusOK || strings.Contains(postDisableLogin.Body.String(), `"requires_2fa":true`) {
		t.Fatalf("post-disable login = %d (%s), want direct session", postDisableLogin.Code, postDisableLogin.Body.String())
	}
}

func TestAdmin2FAPerAccountRateLimitAcrossIPs(t *testing.T) {
	t.Parallel()
	fixedNow := time.Date(2026, 12, 23, 10, 0, 15, 0, time.UTC)
	clock := func() time.Time { return fixedNow }
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute), WithAuthClock(clock))

	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")
	setupRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/2fa/setup", map[string]string{}, adminCookie)
	if setupRec.Code != http.StatusOK {
		t.Fatalf("admin 2fa setup = %d (%s)", setupRec.Code, setupRec.Body.String())
	}
	var setupResp struct {
		Data struct {
			Secret string `json:"secret"`
		} `json:"data"`
	}
	if err := json.Unmarshal(setupRec.Body.Bytes(), &setupResp); err != nil {
		t.Fatalf("unmarshal setupResp: %v", err)
	}
	enableCode, err := totp.GenerateCode(setupResp.Data.Secret, clock())
	if err != nil {
		t.Fatalf("GenerateCode(enable): %v", err)
	}
	enableRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/2fa/enable", map[string]string{
		"current_password": "AdminPassword123!",
		"code":             enableCode,
	}, adminCookie)
	if enableRec.Code != http.StatusOK {
		t.Fatalf("admin 2fa enable = %d (%s)", enableRec.Code, enableRec.Body.String())
	}

	loginRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]string{
		"email":    "admin@example.my.id",
		"password": "AdminPassword123!",
	})
	if loginRec.Code != http.StatusOK {
		t.Fatalf("admin login = %d (%s)", loginRec.Code, loginRec.Body.String())
	}
	var loginResp struct {
		Data struct {
			ChallengeToken string `json:"challenge_token"`
		} `json:"data"`
	}
	if err := json.Unmarshal(loginRec.Body.Bytes(), &loginResp); err != nil {
		t.Fatalf("unmarshal loginResp: %v", err)
	}

	sendFromIP := func(cfIP string) *httptest.ResponseRecorder {
		t.Helper()
		var buf bytes.Buffer
		if err := json.NewEncoder(&buf).Encode(map[string]string{
			"challenge_token": loginResp.Data.ChallengeToken,
			"code":            "000000",
		}); err != nil {
			t.Fatalf("encode body: %v", err)
		}
		req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/auth/login/2fa", &buf)
		req.RemoteAddr = "127.0.0.1:12345"
		req.Header.Set("CF-Connecting-IP", cfIP)
		req.Header.Set("Origin", testOrigin)
		req.Header.Set("X-Requested-With", "XMLHttpRequest")
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		env.server.ServeHTTP(rec, req)
		return rec
	}

	for i := 1; i <= 5; i++ {
		rec := sendFromIP("203.0.113." + strconv.Itoa(i))
		if rec.Code != http.StatusUnauthorized || decodeErrorCode(t, rec) != "INVALID_2FA_CODE" {
			t.Fatalf("attempt %d = %d (%s), want 401 INVALID_2FA_CODE", i, rec.Code, rec.Body.String())
		}
	}

	sixth := sendFromIP("203.0.113.6")
	if sixth.Code != http.StatusTooManyRequests || decodeErrorCode(t, sixth) != "RATE_LIMITED" {
		t.Fatalf("attempt 6 = %d (%s), want 429 RATE_LIMITED", sixth.Code, sixth.Body.String())
	}
}
