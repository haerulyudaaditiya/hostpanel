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
	diskWarningCount      int
	gitDeployFailedCount  int
	lastApproved          string
	lastLoginURL          string
	lastPaymentInvoice    string
	lastDiskFilesURL      string
	lastGitFailedDomain   string
	lastGitFailedExcerpt  string
	lastGitFailedURL      string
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

func (m *captureMailer) SendDiskQuotaWarning(_ context.Context, _, _ string, _ float64, _, _ int, filesURL string) error {
	m.mu.Lock()
	m.diskWarningCount++
	m.lastDiskFilesURL = filesURL
	err := m.returnErr
	m.mu.Unlock()
	return err
}

func (m *captureMailer) SendGitDeployFailed(_ context.Context, _, _, fullDomain, _, _, errorExcerpt, deployURL string) error {
	m.mu.Lock()
	m.gitDeployFailedCount++
	m.lastGitFailedDomain = fullDomain
	m.lastGitFailedExcerpt = errorExcerpt
	m.lastGitFailedURL = deployURL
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

	// 1. Non-admin client can now call 2FA setup (returns 200).
	registerUser(t, env.server, "Client User", "client2fa@example.test", planID)
	clientCookie := loginCookie(t, env.server, "client2fa@example.test", "Password123!")
	clientSetupRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/2fa/setup", map[string]string{}, clientCookie)
	if clientSetupRec.Code != http.StatusOK {
		t.Fatalf("client 2fa setup = %d (%s), want 200", clientSetupRec.Code, clientSetupRec.Body.String())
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

func TestGitHubOAuthLoginLinkAndDisconnect(t *testing.T) {
	t.Parallel()

	var (
		mu              sync.Mutex
		currentToken    = "gho_initial_token_abc123"
		currentScope    = "read:user user:email repo"
		currentUserJSON = `{"id":1001,"login":"octonew","name":"Octo New"}`
		currentEmails   = `[{"email":"octonew@example.test","primary":true,"verified":true}]`
	)

	tokenSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		tok, sc := currentToken, currentScope
		mu.Unlock()
		if _, err := w.Write([]byte(`{"access_token":"` + tok + `","scope":"` + sc + `","token_type":"bearer"}`)); err != nil {
			t.Errorf("write github token response: %v", err)
		}
	}))
	defer tokenSrv.Close()

	userSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		body := currentUserJSON
		mu.Unlock()
		if _, err := w.Write([]byte(body)); err != nil {
			t.Errorf("write github user response: %v", err)
		}
	}))
	defer userSrv.Close()

	emailsSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		body := currentEmails
		mu.Unlock()
		if _, err := w.Write([]byte(body)); err != nil {
			t.Errorf("write github emails response: %v", err)
		}
	}))
	defer emailsSrv.Close()

	ghCfg := config.Config{
		AppOrigin:          testOrigin,
		GitHubClientID:     "gh-id",
		GitHubClientSecret: "gh-secret",
		GitHubRedirectURL:  testOrigin + "/api/auth/github/callback",
	}
	ghClient := oauth.NewGitHubClientWithEndpoints(ghCfg, oauth.GitHubEndpoints{
		AuthURL:   "https://github.example.test/login/oauth/authorize",
		TokenURL:  tokenSrv.URL,
		UserURL:   userSrv.URL,
		EmailsURL: emailsSrv.URL,
	})
	googleClient := oauth.NewGoogleClientWithEndpoints(config.Config{
		AppOrigin:          testOrigin,
		GoogleClientID:     "g-id",
		GoogleClientSecret: "g-secret",
		GoogleRedirectURL:  testOrigin + "/api/auth/google/callback",
	}, oauth.Endpoints{
		AuthURL:     "https://accounts.example.test/auth",
		TokenURL:    tokenSrv.URL,
		UserInfoURL: userSrv.URL,
	})

	env := newTestEnv(t, false, WithRateLimits(100, 100, time.Minute), WithGitHubOAuth(ghClient), WithGoogleOAuth(googleClient))
	ctx := context.Background()

	startAndCallback := func(startPath string, cookies ...*http.Cookie) (*httptest.ResponseRecorder, *http.Cookie) {
		t.Helper()
		startRec := doAPIRequest(t, env.server, http.MethodGet, startPath, nil, cookies...)
		if startRec.Code != http.StatusFound {
			t.Fatalf("%s = %d (%s), want 302", startPath, startRec.Code, startRec.Body.String())
		}
		oauthCk := findCookie(startRec, "hp_oauth")
		if oauthCk == nil {
			t.Fatalf("missing hp_oauth cookie on %s", startPath)
		}
		loc, err := url.Parse(startRec.Header().Get("Location"))
		if err != nil {
			t.Fatalf("parse redirect Location: %v", err)
		}
		state := loc.Query().Get("state")
		cbRec := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/github/callback?code=gh-code&state="+state, nil, append([]*http.Cookie{oauthCk}, cookies...)...)
		return cbRec, oauthCk
	}

	// 1. New GitHub user -> onboarding + encrypted token stored.
	cbNew, _ := startAndCallback("/api/auth/github")
	if cbNew.Code != http.StatusFound || cbNew.Header().Get("Location") != testOrigin+"/onboarding" {
		t.Fatalf("new github user redirect = %d loc=%q, want /onboarding", cbNew.Code, cbNew.Header().Get("Location"))
	}
	ghSession := findCookie(cbNew, "hp_session")
	if ghSession == nil {
		t.Fatal("missing hp_session cookie for new GitHub user")
	}

	newUser, err := env.store.GetUserByEmail(ctx, "octonew@example.test")
	if err != nil {
		t.Fatalf("GetUserByEmail(octonew): %v", err)
	}
	if !newUser.GitHubConnected || newUser.GitHubID != "1001" || newUser.GitHubUsername != "octonew" || newUser.HasPassword {
		t.Fatalf("unexpected new github user: %+v", newUser)
	}
	if newUser.GitHubTokenEnc == "" || strings.Contains(newUser.GitHubTokenEnc, currentToken) {
		t.Fatalf("expected encrypted github token, got %q", newUser.GitHubTokenEnc)
	}
	decTok, err := totp.DecryptString(newUser.GitHubTokenEnc, []byte("hostpanel-github-oauth-v1:"+env.cfg.JWTSecret))
	if err != nil || decTok != currentToken {
		t.Fatalf("decrypt stored token = (%q, %v), want %q", decTok, err, currentToken)
	}

	// 2. /api/auth/me must expose github_connected/github_username and never leak encrypted or raw token.
	meRec := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, ghSession)
	if meRec.Code != http.StatusOK {
		t.Fatalf("/api/auth/me = %d (%s)", meRec.Code, meRec.Body.String())
	}
	meBody := meRec.Body.String()
	if !strings.Contains(meBody, `"github_connected":true`) || !strings.Contains(meBody, `"github_username":"octonew"`) {
		t.Fatalf("unexpected /api/auth/me body: %s", meBody)
	}
	if strings.Contains(meBody, "github_token_enc") || strings.Contains(meBody, currentToken) || strings.Contains(meBody, "v1:") {
		t.Fatalf("/api/auth/me leaked token material: %s", meBody)
	}

	// 3. Disconnect lockout guard blocks GitHub-only user with no password and no Google link.
	planID := firstPlanID(t, env.store)
	if onb := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/onboarding", map[string]any{"plan_id": planID}, ghSession); onb.Code != http.StatusOK {
		t.Fatalf("onboarding github user = %d (%s)", onb.Code, onb.Body.String())
	}
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")
	if _, err := env.store.ActivatePendingUser(ctx, newUser.ID); err != nil {
		t.Fatalf("activate github user: %v", err)
	}
	lockoutRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/github/disconnect", map[string]any{}, ghSession)
	if lockoutRec.Code != http.StatusBadRequest || decodeErrorCode(t, lockoutRec) != "LAST_AUTH_METHOD" {
		t.Fatalf("lockout disconnect = %d (%s), want 400 LAST_AUTH_METHOD", lockoutRec.Code, lockoutRec.Body.String())
	}

	// 4. Setting a password allows disconnecting GitHub and clears stored token.
	setPW := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/change-password", map[string]string{"new_password": "LocalPassword123!"}, ghSession)
	if setPW.Code != http.StatusOK {
		t.Fatalf("change-password = %d (%s)", setPW.Code, setPW.Body.String())
	}
	ghSession2 := findCookie(setPW, "hp_session")
	discRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/github/disconnect", map[string]any{}, ghSession2)
	if discRec.Code != http.StatusOK {
		t.Fatalf("disconnect = %d (%s), want 200", discRec.Code, discRec.Body.String())
	}
	afterDisc, err := env.store.GetUserByID(ctx, newUser.ID)
	if err != nil {
		t.Fatalf("GetUserByID after disconnect: %v", err)
	}
	if afterDisc.GitHubConnected || afterDisc.GitHubID != "" || afterDisc.GitHubUsername != "" || afterDisc.GitHubTokenEnc != "" || afterDisc.GitHubScope != "" || afterDisc.GitHubConnectedAt != nil {
		t.Fatalf("expected cleared github fields, got %+v", afterDisc)
	}

	// 5. Existing verified client email match refreshes GitHub connection.
	cbExisting, _ := startAndCallback("/api/auth/github")
	if cbExisting.Code != http.StatusFound || cbExisting.Header().Get("Location") != testOrigin+"/auth/callback" {
		t.Fatalf("existing client github login = %d loc=%q, want /auth/callback", cbExisting.Code, cbExisting.Header().Get("Location"))
	}

	// 6. Admin email SSO login is blocked with admin_sso_blocked.
	mu.Lock()
	currentUserJSON = `{"id":9999,"login":"eviladmin","name":"Evil Admin"}`
	currentEmails = `[{"email":"admin@example.my.id","primary":true,"verified":true}]`
	mu.Unlock()
	cbAdmin, _ := startAndCallback("/api/auth/github")
	if cbAdmin.Code != http.StatusFound || !strings.Contains(cbAdmin.Header().Get("Location"), "error=admin_sso_blocked") {
		t.Fatalf("admin github login = %d loc=%q, want error=admin_sso_blocked", cbAdmin.Code, cbAdmin.Header().Get("Location"))
	}
	if findCookie(cbAdmin, "hp_session") != nil {
		t.Fatal("admin github login must not set session cookie")
	}

	// 7. Cross-provider state replay: Google state cookie rejected at GitHub callback.
	gStart := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/google/start", nil)
	gOAuthCk := findCookie(gStart, "hp_oauth")
	gLoc, err := url.Parse(gStart.Header().Get("Location"))
	if err != nil {
		t.Fatalf("parse google redirect Location: %v", err)
	}
	replayRec := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/github/callback?code=x&state="+gLoc.Query().Get("state"), nil, gOAuthCk)
	if replayRec.Code != http.StatusFound || !strings.Contains(replayRec.Header().Get("Location"), "error=oauth_failed") {
		t.Fatalf("cross-provider replay = %d loc=%q, want error=oauth_failed", replayRec.Code, replayRec.Header().Get("Location"))
	}

	// 8. Link flow: happy path, duplicate conflict, mismatched session, impersonation block.
	createActiveClient := func(email string) (store.User, *http.Cookie) {
		reg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
			"name":     "Client",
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

	userA, ckA := createActiveClient("linka@example.test")
	userB, ckB := createActiveClient("linkb@example.test")

	mu.Lock()
	currentUserJSON = `{"id":2002,"login":"linkuser","name":"Link User"}`
	currentEmails = `[{"email":"other@example.test","primary":true,"verified":true}]`
	mu.Unlock()

	cbLinkA, _ := startAndCallback("/api/panel/github/connect", ckA)
	if cbLinkA.Code != http.StatusFound || cbLinkA.Header().Get("Location") != testOrigin+"/panel/settings?github=connected" {
		t.Fatalf("link A redirect = %d loc=%q, want /panel/settings?github=connected", cbLinkA.Code, cbLinkA.Header().Get("Location"))
	}

	// Duplicate github_id rejected for User B.
	cbLinkB, _ := startAndCallback("/api/panel/github/connect", ckB)
	if cbLinkB.Code != http.StatusFound || !strings.Contains(cbLinkB.Header().Get("Location"), "github_error=github_already_linked") {
		t.Fatalf("duplicate link B = %d loc=%q, want github_error=github_already_linked", cbLinkB.Code, cbLinkB.Header().Get("Location"))
	}

	// Mismatched session LinkUserID rejected (User A starts connect, User B completes callback).
	connectA := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/github/connect", nil, ckA)
	oauthCkA := findCookie(connectA, "hp_oauth")
	locA, err := url.Parse(connectA.Header().Get("Location"))
	if err != nil {
		t.Fatalf("parse connectA redirect Location: %v", err)
	}
	mismatch := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/github/callback?code=x&state="+locA.Query().Get("state"), nil, oauthCkA, ckB)
	if mismatch.Code != http.StatusFound || !strings.Contains(mismatch.Header().Get("Location"), "github_error=session_mismatch") {
		t.Fatalf("mismatched link session = %d loc=%q, want github_error=session_mismatch", mismatch.Code, mismatch.Header().Get("Location"))
	}

	// Impersonation blocks connect, disconnect, and link callback.
	impStart := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(userA.ID, 10)+"/impersonate", map[string]any{}, adminCk)
	if impStart.Code != http.StatusOK {
		t.Fatalf("impersonate start = %d (%s)", impStart.Code, impStart.Body.String())
	}
	impCk := findCookie(impStart, "hp_session")
	if rec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/github/connect", nil, impCk); rec.Code != http.StatusForbidden {
		t.Fatalf("impersonated connect = %d, want 403", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/github/disconnect", map[string]any{}, impCk); rec.Code != http.StatusForbidden {
		t.Fatalf("impersonated disconnect = %d, want 403", rec.Code)
	}
	connectA2 := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/github/connect", nil, ckA)
	oauthCkA2 := findCookie(connectA2, "hp_oauth")
	locA2, err := url.Parse(connectA2.Header().Get("Location"))
	if err != nil {
		t.Fatalf("parse connectA2 redirect Location: %v", err)
	}
	impCb := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/github/callback?code=x&state="+locA2.Query().Get("state"), nil, oauthCkA2, impCk)
	if impCb.Code != http.StatusFound || !strings.Contains(impCb.Header().Get("Location"), "github_error=impersonation_blocked") {
		t.Fatalf("impersonated link callback = %d loc=%q, want github_error=impersonation_blocked", impCb.Code, impCb.Header().Get("Location"))
	}

	// Verify audit logs recorded auth.github_connected and auth.github_disconnected.
	var connectedCount, disconnectedCount int
	if err := env.store.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM audit_logs WHERE action = 'auth.github_connected'`).Scan(&connectedCount); err != nil {
		t.Fatalf("query connected audit count: %v", err)
	}
	if err := env.store.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM audit_logs WHERE action = 'auth.github_disconnected'`).Scan(&disconnectedCount); err != nil {
		t.Fatalf("query disconnected audit count: %v", err)
	}
	if connectedCount < 2 || disconnectedCount < 1 {
		t.Fatalf("unexpected audit counts: connected=%d disconnected=%d", connectedCount, disconnectedCount)
	}

	_ = userB
}

func TestGoogleOAuthLinkAndDisconnect(t *testing.T) {
	t.Parallel()

	var (
		mu              sync.Mutex
		currentUserJSON = `{"sub":"g-sub-link-1","email":"glink@example.test","email_verified":true,"name":"Google Link"}`
	)

	tokenSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if _, err := w.Write([]byte(`{"access_token":"tok-google-link","token_type":"Bearer"}`)); err != nil {
			t.Errorf("write google token response: %v", err)
		}
	}))
	defer tokenSrv.Close()

	userInfoSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		body := currentUserJSON
		mu.Unlock()
		if _, err := w.Write([]byte(body)); err != nil {
			t.Errorf("write google userinfo response: %v", err)
		}
	}))
	defer userInfoSrv.Close()

	googleClient := oauth.NewGoogleClientWithEndpoints(config.Config{
		AppOrigin:          testOrigin,
		GoogleClientID:     "g-id",
		GoogleClientSecret: "g-secret",
		GoogleRedirectURL:  testOrigin + "/api/auth/google/callback",
	}, oauth.Endpoints{
		AuthURL:     "https://accounts.example.test/auth",
		TokenURL:    tokenSrv.URL,
		UserInfoURL: userInfoSrv.URL,
	})

	env := newTestEnv(t, false, WithRateLimits(100, 100, time.Minute), WithGoogleOAuth(googleClient))
	ctx := context.Background()
	planID := firstPlanID(t, env.store)
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	createActiveClient := func(email string) (store.User, *http.Cookie) {
		reg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
			"name":     "Client",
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

	connectAndCallback := func(cookies ...*http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		startRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/google/connect", nil, cookies...)
		if startRec.Code != http.StatusFound {
			t.Fatalf("google connect = %d (%s), want 302", startRec.Code, startRec.Body.String())
		}
		oauthCk := findCookie(startRec, "hp_oauth")
		if oauthCk == nil {
			t.Fatal("missing hp_oauth cookie on google connect")
		}
		loc, err := url.Parse(startRec.Header().Get("Location"))
		if err != nil {
			t.Fatalf("parse google connect redirect: %v", err)
		}
		return doAPIRequest(
			t,
			env.server,
			http.MethodGet,
			"/api/auth/google/callback?code=g-code&state="+loc.Query().Get("state"),
			nil,
			append([]*http.Cookie{oauthCk}, cookies...)...,
		)
	}

	userA, ckA := createActiveClient("ga@example.test")
	userB, ckB := createActiveClient("gb@example.test")

	// 1. Happy path link.
	cbLinkA := connectAndCallback(ckA)
	if cbLinkA.Code != http.StatusFound || cbLinkA.Header().Get("Location") != testOrigin+"/panel/settings?google=connected" {
		t.Fatalf("link A redirect = %d loc=%q, want /panel/settings?google=connected", cbLinkA.Code, cbLinkA.Header().Get("Location"))
	}
	reloadedA, err := env.store.GetUserByID(ctx, userA.ID)
	if err != nil || !reloadedA.GoogleLinked || reloadedA.GoogleSub != "g-sub-link-1" {
		t.Fatalf("expected linked user A, got %+v err=%v", reloadedA, err)
	}

	// 2. Duplicate google_sub conflict rejected for User B.
	cbLinkB := connectAndCallback(ckB)
	if cbLinkB.Code != http.StatusFound || !strings.Contains(cbLinkB.Header().Get("Location"), "google_error=google_already_linked") {
		t.Fatalf("duplicate link B = %d loc=%q, want google_error=google_already_linked", cbLinkB.Code, cbLinkB.Header().Get("Location"))
	}

	// 3. Mismatched session LinkUserID rejected without mutating either user.
	connectA := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/google/connect", nil, ckA)
	oauthCkA := findCookie(connectA, "hp_oauth")
	locA, err := url.Parse(connectA.Header().Get("Location"))
	if err != nil {
		t.Fatalf("parse connectA redirect: %v", err)
	}
	mismatch := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/google/callback?code=g-code&state="+locA.Query().Get("state"), nil, oauthCkA, ckB)
	if mismatch.Code != http.StatusFound || !strings.Contains(mismatch.Header().Get("Location"), "google_error=session_mismatch") {
		t.Fatalf("mismatched link session = %d loc=%q, want google_error=session_mismatch", mismatch.Code, mismatch.Header().Get("Location"))
	}
	reloadedB, err := env.store.GetUserByID(ctx, userB.ID)
	if err != nil || reloadedB.GoogleLinked {
		t.Fatalf("expected user B to remain unlinked, got %+v err=%v", reloadedB, err)
	}

	// 4. Impersonation blocks connect, disconnect, and link callback.
	impStart := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(userA.ID, 10)+"/impersonate", map[string]any{}, adminCk)
	if impStart.Code != http.StatusOK {
		t.Fatalf("impersonate start = %d (%s)", impStart.Code, impStart.Body.String())
	}
	impCk := findCookie(impStart, "hp_session")
	if rec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/google/connect", nil, impCk); rec.Code != http.StatusForbidden {
		t.Fatalf("impersonated google connect = %d, want 403", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/google/disconnect", map[string]any{}, impCk); rec.Code != http.StatusForbidden {
		t.Fatalf("impersonated google disconnect = %d, want 403", rec.Code)
	}
	connectA2 := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/google/connect", nil, ckA)
	oauthCkA2 := findCookie(connectA2, "hp_oauth")
	locA2, err := url.Parse(connectA2.Header().Get("Location"))
	if err != nil {
		t.Fatalf("parse connectA2 redirect: %v", err)
	}
	impCb := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/google/callback?code=g-code&state="+locA2.Query().Get("state"), nil, oauthCkA2, impCk)
	if impCb.Code != http.StatusFound || !strings.Contains(impCb.Header().Get("Location"), "google_error=impersonation_blocked") {
		t.Fatalf("impersonated google link callback = %d loc=%q, want google_error=impersonation_blocked", impCb.Code, impCb.Header().Get("Location"))
	}

	// 5. Disconnect happy path for user with local password.
	discA := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/google/disconnect", map[string]any{}, ckA)
	if discA.Code != http.StatusOK {
		t.Fatalf("disconnect user A = %d (%s), want 200", discA.Code, discA.Body.String())
	}
	afterDiscA, err := env.store.GetUserByID(ctx, userA.ID)
	if err != nil || afterDiscA.GoogleLinked || afterDiscA.GoogleSub != "" {
		t.Fatalf("expected user A unlinked, got %+v err=%v", afterDiscA, err)
	}

	// 6. Lockout guard blocks Google-only user with no password and no GitHub link.
	gOnly, err := env.store.CreateGoogleUser(ctx, "Google Only", "gonly@example.test", "g-sub-only")
	if err != nil {
		t.Fatalf("CreateGoogleUser: %v", err)
	}
	if _, err := env.store.CompleteOnboarding(ctx, gOnly.ID, "gonlyuser", planID); err != nil {
		t.Fatalf("CompleteOnboarding(gOnly): %v", err)
	}
	gOnly, err = env.store.ActivatePendingUser(ctx, gOnly.ID)
	if err != nil {
		t.Fatalf("ActivatePendingUser(gOnly): %v", err)
	}
	mu.Lock()
	currentUserJSON = `{"sub":"g-sub-only","email":"gonly@example.test","email_verified":true,"name":"Google Only"}`
	mu.Unlock()
	gLoginStart := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/google/start", nil)
	gLoginOAuth := findCookie(gLoginStart, "hp_oauth")
	gLoginLoc, err := url.Parse(gLoginStart.Header().Get("Location"))
	if err != nil {
		t.Fatalf("parse gLoginStart redirect: %v", err)
	}
	gLoginCb := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/google/callback?code=g-only&state="+gLoginLoc.Query().Get("state"), nil, gLoginOAuth)
	if gLoginCb.Code != http.StatusFound {
		t.Fatalf("gLoginCb = %d, want 302", gLoginCb.Code)
	}
	gOnlyCk := findCookie(gLoginCb, "hp_session")
	lockoutRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/google/disconnect", map[string]any{}, gOnlyCk)
	if lockoutRec.Code != http.StatusBadRequest || decodeErrorCode(t, lockoutRec) != "LAST_AUTH_METHOD" {
		t.Fatalf("lockout google disconnect = %d (%s), want 400 LAST_AUTH_METHOD", lockoutRec.Code, lockoutRec.Body.String())
	}

	// 7. Disconnect allowed when github_connected is true even without local password.
	if _, err := env.store.UpdateUserGitHubConnection(ctx, gOnly.ID, "gh-backup-1", "ghbackup", "v1:enc", "read:user"); err != nil {
		t.Fatalf("UpdateUserGitHubConnection(gOnly): %v", err)
	}
	allowDisc := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/google/disconnect", map[string]any{}, gOnlyCk)
	if allowDisc.Code != http.StatusOK {
		t.Fatalf("google disconnect with github fallback = %d (%s), want 200", allowDisc.Code, allowDisc.Body.String())
	}
	afterAllow, err := env.store.GetUserByID(ctx, gOnly.ID)
	if err != nil || afterAllow.GoogleLinked || !afterAllow.GitHubConnected {
		t.Fatalf("expected google unlinked and github kept, got %+v err=%v", afterAllow, err)
	}

	// Verify audit logs recorded auth.google_connected and auth.google_disconnected.
	var connectedCount, disconnectedCount int
	if err := env.store.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM audit_logs WHERE action = 'auth.google_connected'`).Scan(&connectedCount); err != nil {
		t.Fatalf("query google connected audit count: %v", err)
	}
	if err := env.store.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM audit_logs WHERE action = 'auth.google_disconnected'`).Scan(&disconnectedCount); err != nil {
		t.Fatalf("query google disconnected audit count: %v", err)
	}
	if connectedCount < 1 || disconnectedCount < 2 {
		t.Fatalf("unexpected google audit counts: connected=%d disconnected=%d", connectedCount, disconnectedCount)
	}
}

func TestClient2FALifecycleOAuthAndAdminReset(t *testing.T) {
	t.Parallel()
	var nowUnix atomic.Int64
	nowUnix.Store(time.Date(2026, 12, 25, 12, 0, 15, 0, time.UTC).Unix())
	clock := func() time.Time { return time.Unix(nowUnix.Load(), 0).UTC() }

	var (
		mu          sync.Mutex
		tokenResp   = `{"access_token":"tok-1","token_type":"bearer","scope":"read:user user:email"}`
		userResp    = `{"sub":"g-2fa-sub","id":99001,"login":"c2fa","name":"Client 2FA","email":"oauth2fa@example.test","email_verified":true}`
		emailsResp  = `[{"email":"oauth2fa@example.test","primary":true,"verified":true}]`
	)

	tokenSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		mu.Lock()
		body := tokenResp
		mu.Unlock()
		if _, err := w.Write([]byte(body)); err != nil {
			t.Errorf("write token response: %v", err)
		}
	}))
	defer tokenSrv.Close()

	userSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		mu.Lock()
		body := userResp
		mu.Unlock()
		if _, err := w.Write([]byte(body)); err != nil {
			t.Errorf("write user response: %v", err)
		}
	}))
	defer userSrv.Close()

	emailsSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		mu.Lock()
		body := emailsResp
		mu.Unlock()
		if _, err := w.Write([]byte(body)); err != nil {
			t.Errorf("write emails response: %v", err)
		}
	}))
	defer emailsSrv.Close()

	ghClient := oauth.NewGitHubClientWithEndpoints(config.Config{
		AppOrigin:          testOrigin,
		GitHubClientID:     "gh-id",
		GitHubClientSecret: "gh-secret",
		GitHubRedirectURL:  testOrigin + "/api/auth/github/callback",
	}, oauth.GitHubEndpoints{
		AuthURL:   "https://github.example.test/login/oauth/authorize",
		TokenURL:  tokenSrv.URL,
		UserURL:   userSrv.URL,
		EmailsURL: emailsSrv.URL,
	})
	googleClient := oauth.NewGoogleClientWithEndpoints(config.Config{
		AppOrigin:          testOrigin,
		GoogleClientID:     "g-id",
		GoogleClientSecret: "g-secret",
		GoogleRedirectURL:  testOrigin + "/api/auth/google/callback",
	}, oauth.Endpoints{
		AuthURL:     "https://accounts.example.test/auth",
		TokenURL:    tokenSrv.URL,
		UserInfoURL: userSrv.URL,
	})

	env := newTestEnv(
		t,
		false,
		WithRateLimits(200, 200, time.Minute),
		WithAuthClock(clock),
		WithGitHubOAuth(ghClient),
		WithGoogleOAuth(googleClient),
	)
	ctx := context.Background()
	planID := firstPlanID(t, env.store)
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	doOAuthLogin := func(startPath, cbPath string) *httptest.ResponseRecorder {
		t.Helper()
		startRec := doAPIRequest(t, env.server, http.MethodGet, startPath, nil)
		if startRec.Code != http.StatusFound {
			t.Fatalf("GET %s = %d", startPath, startRec.Code)
		}
		oauthCk := findCookie(startRec, "hp_oauth")
		loc, err := url.Parse(startRec.Header().Get("Location"))
		if err != nil {
			t.Fatalf("parse redirect: %v", err)
		}
		return doAPIRequest(t, env.server, http.MethodGet, cbPath+"?code=ok&state="+loc.Query().Get("state"), nil, oauthCk)
	}

	setupAndEnable2FA := func(ck *http.Cookie, currentPass string) (string, []string) {
		t.Helper()
		setupRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/2fa/setup", map[string]any{}, ck)
		if setupRec.Code != http.StatusOK {
			t.Fatalf("setup 2FA = %d (%s)", setupRec.Code, setupRec.Body.String())
		}
		var setupResp struct {
			Data struct {
				Secret string `json:"secret"`
			} `json:"data"`
		}
		if err := json.Unmarshal(setupRec.Body.Bytes(), &setupResp); err != nil {
			t.Fatalf("unmarshal setup: %v", err)
		}
		code, err := totp.GenerateCode(setupResp.Data.Secret, clock())
		if err != nil {
			t.Fatalf("GenerateCode: %v", err)
		}
		enableRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/2fa/enable", map[string]any{
			"current_password": currentPass,
			"code":             code,
		}, ck)
		if enableRec.Code != http.StatusOK {
			t.Fatalf("enable 2FA = %d (%s)", enableRec.Code, enableRec.Body.String())
		}
		var enableResp struct {
			Data struct {
				TOTPEnabled   bool     `json:"totp_enabled"`
				RecoveryCodes []string `json:"recovery_codes"`
			} `json:"data"`
		}
		if err := json.Unmarshal(enableRec.Body.Bytes(), &enableResp); err != nil {
			t.Fatalf("unmarshal enable: %v", err)
		}
		if !enableResp.Data.TOTPEnabled || len(enableResp.Data.RecoveryCodes) != 8 {
			t.Fatalf("unexpected enable response: %+v", enableResp.Data)
		}
		return setupResp.Data.Secret, enableResp.Data.RecoveryCodes
	}

	// 1. Password client: Setup -> Enable -> Login requires 2FA -> Verify TOTP -> Verify recovery -> Disable.
	registerUser(t, env.server, "Client Pass", "clientpass2fa@example.test", planID)
	clientUser, err := env.store.GetUserByEmail(ctx, "clientpass2fa@example.test")
	if err != nil {
		t.Fatalf("GetUserByEmail: %v", err)
	}
	if _, err := env.store.ActivatePendingUser(ctx, clientUser.ID); err != nil {
		t.Fatalf("ActivatePendingUser: %v", err)
	}
	clientCk := loginCookie(t, env.server, "clientpass2fa@example.test", "Password123!")
	secret, recoveryCodes := setupAndEnable2FA(clientCk, "Password123!")

	loginRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]any{
		"email":    "clientpass2fa@example.test",
		"password": "Password123!",
	})
	if loginRec.Code != http.StatusOK {
		t.Fatalf("client password login with 2FA = %d (%s)", loginRec.Code, loginRec.Body.String())
	}
	if findCookie(loginRec, "hp_session") != nil {
		t.Fatal("session cookie must not be set before 2FA verification")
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

	nowUnix.Add(30)
	nextCode, err := totp.GenerateCode(secret, clock())
	if err != nil {
		t.Fatalf("GenerateCode(next): %v", err)
	}
	verifyTOTPRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login/2fa", map[string]any{
		"challenge_token": loginResp.Data.ChallengeToken,
		"code":            nextCode,
	})
	if verifyTOTPRec.Code != http.StatusOK || findCookie(verifyTOTPRec, "hp_session") == nil {
		t.Fatalf("client verify 2FA TOTP = %d (%s)", verifyTOTPRec.Code, verifyTOTPRec.Body.String())
	}

	verifyRecRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login/2fa", map[string]any{
		"challenge_token": loginResp.Data.ChallengeToken,
		"code":            recoveryCodes[0],
	})
	if verifyRecRec.Code != http.StatusOK || findCookie(verifyRecRec, "hp_session") == nil {
		t.Fatalf("client verify 2FA recovery = %d (%s)", verifyRecRec.Code, verifyRecRec.Body.String())
	}

	disableRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/2fa/disable", map[string]any{
		"current_password": "Password123!",
		"code":             recoveryCodes[1],
	}, clientCk)
	if disableRec.Code != http.StatusOK {
		t.Fatalf("client disable 2FA = %d (%s)", disableRec.Code, disableRec.Body.String())
	}

	// 2. OAuth-only client (has_password=false): Setup -> Enable -> Google & GitHub 2FA challenge cookie -> Login2FA -> Disable.
	gCb := doOAuthLogin("/api/auth/google/start", "/api/auth/google/callback")
	if gCb.Code != http.StatusFound {
		t.Fatalf("initial google login = %d", gCb.Code)
	}
	oauthCk := findCookie(gCb, "hp_session")
	if oauthCk == nil {
		t.Fatal("expected session cookie on initial google login")
	}
	oauthUser, err := env.store.GetUserByEmail(ctx, "oauth2fa@example.test")
	if err != nil {
		t.Fatalf("GetUserByEmail(oauth2fa): %v", err)
	}
	if _, err := env.store.UpdateUserGitHubConnection(ctx, oauthUser.ID, "99001", "c2fa", "v1:enc", "read:user user:email"); err != nil {
		t.Fatalf("UpdateUserGitHubConnection: %v", err)
	}
	if _, err := env.store.CompleteOnboarding(ctx, oauthUser.ID, "hp99001", planID); err != nil {
		t.Fatalf("CompleteOnboarding: %v", err)
	}
	if _, err := env.store.ActivatePendingUser(ctx, oauthUser.ID); err != nil {
		t.Fatalf("ActivatePendingUser(oauth): %v", err)
	}

	nowUnix.Add(30)
	oauthSecret, oauthRecovery := setupAndEnable2FA(oauthCk, "")

	// Impersonation blocked on /api/auth/2fa/*.
	impRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(oauthUser.ID, 10)+"/impersonate", map[string]any{}, adminCk)
	if impRec.Code != http.StatusOK {
		t.Fatalf("impersonate = %d (%s)", impRec.Code, impRec.Body.String())
	}
	impCk := findCookie(impRec, "hp_session")
	for _, path := range []string{"/api/auth/2fa/setup", "/api/auth/2fa/enable", "/api/auth/2fa/disable"} {
		rec := doAPIRequest(t, env.server, http.MethodPost, path, map[string]any{}, impCk)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("impersonated POST %s = %d (%s), want 403", path, rec.Code, rec.Body.String())
		}
	}

	// Google OAuth callback sets hostpanel_2fa_challenge cookie, redirects to /login?2fa=1, no session cookie.
	g2fa := doOAuthLogin("/api/auth/google/start", "/api/auth/google/callback")
	if g2fa.Code != http.StatusFound || g2fa.Header().Get("Location") != testOrigin+"/login?2fa=1" {
		t.Fatalf("google 2FA callback = %d loc=%q", g2fa.Code, g2fa.Header().Get("Location"))
	}
	if findCookie(g2fa, "hp_session") != nil {
		t.Fatal("google 2FA callback must not set session cookie")
	}
	gChCk := findCookie(g2fa, "hostpanel_2fa_challenge")
	if gChCk == nil || !gChCk.HttpOnly || gChCk.Path != "/api/auth" || gChCk.Value == "" {
		t.Fatalf("unexpected google challenge cookie: %+v", gChCk)
	}

	// Wrong 2FA code returns 401 INVALID_2FA_CODE and does NOT clear challenge cookie.
	wrongRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login/2fa", map[string]any{"code": "000000"}, gChCk)
	if wrongRec.Code != http.StatusUnauthorized || decodeErrorCode(t, wrongRec) != "INVALID_2FA_CODE" {
		t.Fatalf("wrong cookie 2FA = %d (%s), want 401 INVALID_2FA_CODE", wrongRec.Code, wrongRec.Body.String())
	}
	if clr := findCookie(wrongRec, "hostpanel_2fa_challenge"); clr != nil && clr.MaxAge < 0 {
		t.Fatal("challenge cookie must remain set after wrong 2FA code")
	}

	// GitHub OAuth callback also enforces 2FA via hostpanel_2fa_challenge cookie.
	gh2fa := doOAuthLogin("/api/auth/github", "/api/auth/github/callback")
	if gh2fa.Code != http.StatusFound || gh2fa.Header().Get("Location") != testOrigin+"/login?2fa=1" {
		t.Fatalf("github 2FA callback = %d loc=%q", gh2fa.Code, gh2fa.Header().Get("Location"))
	}
	if findCookie(gh2fa, "hp_session") != nil {
		t.Fatal("github 2FA callback must not set session cookie")
	}
	ghChCk := findCookie(gh2fa, "hostpanel_2fa_challenge")
	if ghChCk == nil || !ghChCk.HttpOnly || ghChCk.Path != "/api/auth" || ghChCk.Value == "" {
		t.Fatalf("unexpected github challenge cookie: %+v", ghChCk)
	}

	// Tampered challenge cookie returns 401 INVALID_CHALLENGE and clears cookie.
	badCk := &http.Cookie{Name: "hostpanel_2fa_challenge", Value: "tampered.jwt.token", Path: "/api/auth"}
	badRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login/2fa", map[string]any{"code": "123456"}, badCk)
	if badRec.Code != http.StatusUnauthorized || decodeErrorCode(t, badRec) != "INVALID_CHALLENGE" {
		t.Fatalf("tampered challenge = %d (%s), want 401 INVALID_CHALLENGE", badRec.Code, badRec.Body.String())
	}
	if clr := findCookie(badRec, "hostpanel_2fa_challenge"); clr == nil || clr.MaxAge >= 0 {
		t.Fatalf("expected challenge cookie cleared on INVALID_CHALLENGE, got %+v", clr)
	}

	// Valid 2FA completion using challenge cookie sets session cookie and clears challenge cookie.
	nowUnix.Add(30)
	oauthCode, err := totp.GenerateCode(oauthSecret, clock())
	if err != nil {
		t.Fatalf("GenerateCode(oauth): %v", err)
	}
	okRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login/2fa", map[string]any{"code": oauthCode}, ghChCk)
	if okRec.Code != http.StatusOK || findCookie(okRec, "hp_session") == nil {
		t.Fatalf("cookie 2FA verify = %d (%s)", okRec.Code, okRec.Body.String())
	}
	if clr := findCookie(okRec, "hostpanel_2fa_challenge"); clr == nil || clr.MaxAge >= 0 {
		t.Fatalf("expected challenge cookie cleared on success, got %+v", clr)
	}

	// OAuth-only Disable2FA with empty current_password succeeds.
	disOAuth := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/2fa/disable", map[string]any{
		"current_password": "",
		"code":             oauthRecovery[0],
	}, oauthCk)
	if disOAuth.Code != http.StatusOK {
		t.Fatalf("oauth disable 2FA = %d (%s)", disOAuth.Code, disOAuth.Body.String())
	}

	// 3. Admin Reset 2FA endpoint.
	// 409 when 2FA is not enabled.
	resetDisabledRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(oauthUser.ID, 10)+"/reset-2fa", map[string]any{}, adminCk)
	if resetDisabledRec.Code != http.StatusConflict {
		t.Fatalf("reset-2fa when disabled = %d (%s), want 409", resetDisabledRec.Code, resetDisabledRec.Body.String())
	}

	// 403 when target is admin.
	adminUser, err := env.store.GetUserByEmail(ctx, "admin@example.my.id")
	if err != nil {
		t.Fatalf("GetUserByEmail(admin): %v", err)
	}
	resetAdminRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(adminUser.ID, 10)+"/reset-2fa", map[string]any{}, adminCk)
	if resetAdminRec.Code != http.StatusForbidden {
		t.Fatalf("reset-2fa on admin = %d (%s), want 403", resetAdminRec.Code, resetAdminRec.Body.String())
	}

	// Re-enable 2FA on clientUser and reset via admin.
	nowUnix.Add(30)
	setupAndEnable2FA(clientCk, "Password123!")
	resetOKRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(clientUser.ID, 10)+"/reset-2fa", map[string]any{}, adminCk)
	if resetOKRec.Code != http.StatusOK {
		t.Fatalf("reset-2fa client = %d (%s), want 200", resetOKRec.Code, resetOKRec.Body.String())
	}
	afterReset, err := env.store.GetUserByID(ctx, clientUser.ID)
	if err != nil {
		t.Fatalf("GetUserByID(afterReset): %v", err)
	}
	if afterReset.TOTPEnabled {
		t.Fatal("expected totp_enabled=false after admin reset-2fa")
	}
	// Old session cookie revoked by BumpTokenVersion.
	if meRec := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, clientCk); meRec.Code != http.StatusUnauthorized {
		t.Fatalf("stale session after reset-2fa = %d, want 401", meRec.Code)
	}
	var resetAuditCount int
	if err := env.store.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM audit_logs WHERE action = 'admin.user_reset_2fa' AND target_id = ?`, strconv.FormatInt(clientUser.ID, 10)).Scan(&resetAuditCount); err != nil {
		t.Fatalf("query reset audit: %v", err)
	}
	if resetAuditCount != 1 {
		t.Fatalf("expected 1 admin.user_reset_2fa audit log, got %d", resetAuditCount)
	}
}
