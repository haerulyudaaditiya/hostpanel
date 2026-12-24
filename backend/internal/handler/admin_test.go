package handler

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"hostpanel/internal/executor"
	"hostpanel/internal/service"
	"hostpanel/internal/store"
)

type spyExecutor struct {
	executor.Executor
	calls               []string
	onDeleteDB          func(dbName, dbUser string) error
	onDeleteUser        func(username string) error
	onGetDatabaseSizes   func(dbNames []string) (map[string]int64, error)
	onGetContainerHealth func() (executor.ContainerHealth, error)
	onControlService     func(service, action string) (string, error)
	onUpdateVhostConfig  func(username, subdomain, phpVersion string, opts executor.VhostOptions) error
	onUpdateUserPHPConfig func(username string, cfg executor.PHPConfig) error
	onListPHPExtensions  func(phpVersion string) ([]string, error)
	onDumpDatabase       func(dbName string, dst io.Writer, maxBytes int64) error
	onRestoreDatabase    func(dbName string, sqlData io.Reader) error
	provisionCalls       []string
	resetSFTPCalls       []string
	vhostConfigCalls     []string
	phpConfigCalls       []string
	phpExtCalls          []string
	dumpDBCalls          []string
	restoreDBCalls       []string
}

func newSpyExecutor(t *testing.T) *spyExecutor {
	t.Helper()
	return &spyExecutor{
		calls: make([]string, 0),
	}
}

func (s *spyExecutor) ProvisionUser(_ context.Context, username, sftpPassword string) error {
	s.calls = append(s.calls, "provision:"+username)
	s.provisionCalls = append(s.provisionCalls, username+":"+sftpPassword)
	return nil
}

func (s *spyExecutor) SuspendUser(_ context.Context, username string) error {
	s.calls = append(s.calls, "suspend:"+username)
	return nil
}

func (s *spyExecutor) UnsuspendUser(_ context.Context, username string) error {
	s.calls = append(s.calls, "unsuspend:"+username)
	return nil
}

func (s *spyExecutor) DeleteUser(_ context.Context, username string) error {
	s.calls = append(s.calls, "delete_user:"+username)
	if s.onDeleteUser != nil {
		return s.onDeleteUser(username)
	}
	return nil
}

func (s *spyExecutor) AddVhost(_ context.Context, username, subdomain, phpVersion string) error {
	s.calls = append(s.calls, "add_vhost:"+username+":"+subdomain+":"+phpVersion)
	return nil
}

func (s *spyExecutor) SwitchVhostPHP(_ context.Context, username, subdomain, phpVersion string) error {
	s.calls = append(s.calls, "switch_vhost_php:"+username+":"+subdomain+":"+phpVersion)
	return nil
}

func (s *spyExecutor) UpdateVhostConfig(_ context.Context, username, subdomain, phpVersion string, opts executor.VhostOptions) error {
	maint := "off"
	if opts.MaintenanceMode {
		maint = "on"
	}
	entry := "update_vhost:" + username + ":" + subdomain + ":" + phpVersion + ":" + opts.DocrootSubpath + ":" + maint
	s.calls = append(s.calls, entry)
	s.vhostConfigCalls = append(s.vhostConfigCalls, entry)
	if s.onUpdateVhostConfig != nil {
		return s.onUpdateVhostConfig(username, subdomain, phpVersion, opts)
	}
	return nil
}

func (s *spyExecutor) UpdateUserPHPConfig(_ context.Context, username string, cfg executor.PHPConfig) error {
	disp := "off"
	if cfg.DisplayErrors {
		disp = "on"
	}
	entry := "update_php:" + username + ":" + disp + ":" + strconv.Itoa(cfg.MemoryLimitMB) + ":" + strconv.Itoa(cfg.MaxExecutionTime) + ":" + strconv.Itoa(cfg.UploadMaxMB)
	s.calls = append(s.calls, entry)
	s.phpConfigCalls = append(s.phpConfigCalls, entry)
	if s.onUpdateUserPHPConfig != nil {
		return s.onUpdateUserPHPConfig(username, cfg)
	}
	return nil
}

func (s *spyExecutor) ListPHPExtensions(_ context.Context, phpVersion string) ([]string, error) {
	s.calls = append(s.calls, "list_php_ext:"+phpVersion)
	s.phpExtCalls = append(s.phpExtCalls, phpVersion)
	if s.onListPHPExtensions != nil {
		return s.onListPHPExtensions(phpVersion)
	}
	return []string{"curl", "gd", "mbstring", "pdo_mysql", "zip"}, nil
}

func (s *spyExecutor) DeleteVhost(_ context.Context, username, subdomain string, _ bool) error {
	s.calls = append(s.calls, "delete_vhost:"+username+":"+subdomain)
	return nil
}

func (s *spyExecutor) ResetSFTPPassword(_ context.Context, username, password string) error {
	s.calls = append(s.calls, "reset_sftp:"+username)
	s.resetSFTPCalls = append(s.resetSFTPCalls, username+":"+password)
	return nil
}

func (s *spyExecutor) CreateDatabase(_ context.Context, dbName, dbUser, _ string) error {
	s.calls = append(s.calls, "create_db:"+dbName+":"+dbUser)
	return nil
}

func (s *spyExecutor) ResetDatabasePassword(_ context.Context, dbUser, _ string) error {
	s.calls = append(s.calls, "reset_db:"+dbUser)
	return nil
}

func (s *spyExecutor) DeleteDatabase(_ context.Context, dbName, dbUser string) error {
	s.calls = append(s.calls, "delete_db:"+dbName+":"+dbUser)
	if s.onDeleteDB != nil {
		return s.onDeleteDB(dbName, dbUser)
	}
	return nil
}

func (s *spyExecutor) GetDatabaseSizes(_ context.Context, dbNames []string) (map[string]int64, error) {
	s.calls = append(s.calls, "get_db_sizes")
	if s.onGetDatabaseSizes != nil {
		return s.onGetDatabaseSizes(dbNames)
	}
	out := make(map[string]int64, len(dbNames))
	for _, name := range dbNames {
		out[name] = 0
	}
	return out, nil
}

func (s *spyExecutor) DumpDatabase(_ context.Context, dbName string, dst io.Writer, maxBytes int64) error {
	s.calls = append(s.calls, "dump_db:"+dbName)
	s.dumpDBCalls = append(s.dumpDBCalls, dbName)
	if s.onDumpDatabase != nil {
		return s.onDumpDatabase(dbName, dst, maxBytes)
	}
	_, err := io.WriteString(dst, "-- dump "+dbName+"\nSELECT 1;\n")
	return err
}

func (s *spyExecutor) RestoreDatabase(_ context.Context, dbName string, sqlData io.Reader) error {
	s.calls = append(s.calls, "restore_db:"+dbName)
	s.restoreDBCalls = append(s.restoreDBCalls, dbName)
	if s.onRestoreDatabase != nil {
		return s.onRestoreDatabase(dbName, sqlData)
	}
	_, err := io.Copy(io.Discard, sqlData)
	return err
}

func (s *spyExecutor) CheckServices(_ context.Context) (executor.ServiceStatus, error) {
	return executor.ServiceStatus{
		Container:   "running",
		Apache:      "active",
		MariaDB:     "active",
		SSH:         "disabled",
		WebTerminal: "disabled",
		Cloudflared: "active",
	}, nil
}

func (s *spyExecutor) GetContainerHealth(_ context.Context) (executor.ContainerHealth, error) {
	s.calls = append(s.calls, "get_container_health")
	if s.onGetContainerHealth != nil {
		return s.onGetContainerHealth()
	}
	return executor.ContainerHealth{
		Name:  "hosting-server",
		State: "running",
		Disk: executor.ContainerDisk{
			Available:  true,
			TotalBytes: 1000,
			UsedBytes:  250,
			AvailBytes: 750,
			Percent:    25.0,
		},
		Services: []executor.SystemServiceInfo{
			{Name: "apache2", Label: "Apache2", ActiveState: "active", SubState: "running", UptimeSeconds: 120, Controllable: true},
			{Name: "php8.3-fpm", Label: "PHP 8.3 FPM", ActiveState: "active", SubState: "running", UptimeSeconds: 120, Controllable: true},
			{Name: "mariadb", Label: "MariaDB", ActiveState: "active", SubState: "running", UptimeSeconds: 120, Controllable: false},
			{Name: "ssh", Label: "SSH (SFTP)", ActiveState: "inactive", SubState: "dead", UptimeSeconds: 0, Controllable: false},
		},
	}, nil
}

func (s *spyExecutor) ControlService(_ context.Context, service, action string) (string, error) {
	s.calls = append(s.calls, "control_service:"+service+":"+action)
	if s.onControlService != nil {
		return s.onControlService(service, action)
	}
	return "active", nil
}

func (s *spyExecutor) Close() error {
	return nil
}

func loginCookie(t *testing.T, srv *Server, email, password string) *http.Cookie {
	t.Helper()
	rec := doAPIRequest(t, srv, http.MethodPost, "/api/auth/login", map[string]string{
		"email":    email,
		"password": password,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("login %q failed: status=%d body=%s", email, rec.Code, rec.Body.String())
	}
	ck := findCookie(rec, "hp_session")
	if ck == nil {
		t.Fatalf("missing session cookie for %q", email)
	}
	return ck
}

var testAutoUsernameRe = regexp.MustCompile(`^hp[1-9][0-9]{4}$`)

func registerUser(t *testing.T, srv *Server, name, email string, planID int64) store.User {
	t.Helper()
	rec := doAPIRequest(t, srv, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     name,
		"email":    email,
		"password": "Password123!",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("register %q failed: status=%d body=%s", email, rec.Code, rec.Body.String())
	}
	ck := findCookie(rec, "hp_session")
	if ck == nil {
		t.Fatalf("missing session cookie after register %q", email)
	}
	onb := doAPIRequest(t, srv, http.MethodPost, "/api/auth/onboarding", map[string]any{
		"plan_id": planID,
	}, ck)
	if onb.Code != http.StatusOK {
		t.Fatalf("onboarding %q failed: status=%d body=%s", email, onb.Code, onb.Body.String())
	}
	var payload struct {
		Data struct {
			User store.User `json:"user"`
		} `json:"data"`
	}
	if err := json.Unmarshal(onb.Body.Bytes(), &payload); err != nil {
		t.Fatalf("unmarshal onboarding response: %v", err)
	}
	if !testAutoUsernameRe.MatchString(payload.Data.User.Username) {
		t.Fatalf("generated username %q does not match ^hp[1-9][0-9]{4}$", payload.Data.User.Username)
	}
	return payload.Data.User
}

func findUnpaidRegistrationInvoiceID(t *testing.T, st *store.Store, userID int64) int64 {
	t.Helper()
	invoices, err := st.ListUserInvoices(context.Background(), userID)
	if err != nil {
		t.Fatalf("list invoices for user %d: %v", userID, err)
	}
	for _, inv := range invoices {
		if inv.Type == store.InvoiceTypeRegistration && inv.Status == store.InvoiceStatusUnpaid {
			return inv.ID
		}
	}
	t.Fatalf("expected unpaid registration invoice for user %d", userID)
	return 0
}

func approveRegistrationInvoiceForUser(t *testing.T, srv *Server, st *store.Store, userID int64, adminCookie *http.Cookie) {
	t.Helper()
	invID := findUnpaidRegistrationInvoiceID(t, st, userID)
	rec := doAPIRequest(t, srv, http.MethodPost, "/api/admin/billing/invoices/"+strconv.FormatInt(invID, 10)+"/approve", map[string]any{}, adminCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("approve registration invoice %d = %d (%s), want 200", invID, rec.Code, rec.Body.String())
	}
}

func cancelRegistrationInvoiceForUser(t *testing.T, srv *Server, st *store.Store, userID int64, adminCookie *http.Cookie) {
	t.Helper()
	invID := findUnpaidRegistrationInvoiceID(t, st, userID)
	rec := doAPIRequest(t, srv, http.MethodPost, "/api/admin/billing/invoices/"+strconv.FormatInt(invID, 10)+"/cancel", map[string]any{}, adminCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("cancel registration invoice %d = %d (%s), want 200", invID, rec.Code, rec.Body.String())
	}
}

func TestAdminRBACBlocksNonAdmin(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)

	user := registerUser(t, env.server, "Client One", "client01@example.test", planID)
	pendingCookie := loginCookie(t, env.server, "client01@example.test", "Password123!")

	if _, err := env.store.UpdateUserStatus(context.Background(), user.ID, store.UserStatusActive); err != nil {
		t.Fatalf("activate client01: %v", err)
	}
	activeCookie := loginCookie(t, env.server, "client01@example.test", "Password123!")

	endpoints := []struct {
		method string
		path   string
		body   any
	}{
		{http.MethodGet, "/api/admin/overview", nil},
		{http.MethodGet, "/api/admin/users", nil},
		{http.MethodPost, "/api/admin/users/1/approve", map[string]any{}},
		{http.MethodPost, "/api/admin/users/1/suspend", map[string]any{}},
		{http.MethodPost, "/api/admin/users/1/unsuspend", map[string]any{}},
		{http.MethodPatch, "/api/admin/users/1/plan", map[string]any{"plan_id": planID}},
		{http.MethodPost, "/api/admin/users/1/reset-password", map[string]any{}},
		{http.MethodDelete, "/api/admin/users/1", nil},
		{http.MethodGet, "/api/admin/plans", nil},
		{http.MethodPost, "/api/admin/plans", map[string]any{"name": "X", "price_idr": 0, "max_domains": 1, "max_databases": 1, "disk_quota_mb": 50, "max_upload_mb": 10}},
		{http.MethodPut, "/api/admin/plans/1", map[string]any{"name": "X", "price_idr": 0, "max_domains": 1, "max_databases": 1, "disk_quota_mb": 50, "max_upload_mb": 10}},
		{http.MethodGet, "/api/admin/resources", nil},
		{http.MethodPut, "/api/admin/announcement", map[string]any{"message": "hi"}},
		{http.MethodGet, "/api/admin/audit-logs", nil},
		{http.MethodGet, "/api/admin/system/health", nil},
		{http.MethodPost, "/api/admin/system/services/control", map[string]any{"service": "apache2", "action": "reload"}},
	}

	for _, ep := range endpoints {
		unauth := doAPIRequest(t, env.server, ep.method, ep.path, ep.body)
		if unauth.Code != http.StatusUnauthorized {
			t.Fatalf("unauth %s %s = %d, want 401", ep.method, ep.path, unauth.Code)
		}
		for _, ck := range []*http.Cookie{pendingCookie, activeCookie} {
			rec := doAPIRequest(t, env.server, ep.method, ep.path, ep.body, ck)
			if rec.Code != http.StatusForbidden || decodeErrorCode(t, rec) != "FORBIDDEN" {
				t.Fatalf("non-admin %s %s = %d (%s), want 403 FORBIDDEN", ep.method, ep.path, rec.Code, rec.Body.String())
			}
		}
	}
}

func TestAdminOverviewUsersAndAuditLogs(t *testing.T) {
	t.Parallel()
	spy := newSpyExecutor(t)
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))
	plans, err := env.store.ListActivePlans(context.Background())
	if err != nil || len(plans) < 2 {
		t.Fatalf("ListActivePlans() len=%d err=%v", len(plans), err)
	}

	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")
	alice := registerUser(t, env.server, "Alice", "alice01@example.test", plans[0].ID)
	aliceIDStr := strconv.FormatInt(alice.ID, 10)

	// Overview returns real gopsutil host metrics + services + counts.
	ovRec := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/overview", nil, adminCookie)
	if ovRec.Code != http.StatusOK {
		t.Fatalf("GET /api/admin/overview = %d (%s)", ovRec.Code, ovRec.Body.String())
	}
	var ovPayload struct {
		Data service.AdminOverview `json:"data"`
	}
	if err := json.Unmarshal(ovRec.Body.Bytes(), &ovPayload); err != nil {
		t.Fatalf("unmarshal overview: %v", err)
	}
	if ovPayload.Data.Host.RAMTotalBytes == 0 || ovPayload.Data.Host.DiskTotalBytes == 0 {
		t.Fatalf("expected non-zero host RAM/Disk bytes, got %+v", ovPayload.Data.Host)
	}
	if ovPayload.Data.Services.Container != "running" || ovPayload.Data.Counts.UsersTotal != 2 || ovPayload.Data.Counts.UsersPending != 1 {
		t.Fatalf("unexpected overview payload: %+v", ovPayload.Data)
	}

	// ListUsers with filter + invalid filter rejection.
	if badFilter := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/users?status=bogus", nil, adminCookie); badFilter.Code != http.StatusBadRequest {
		t.Fatalf("invalid status filter = %d, want 400", badFilter.Code)
	}
	pendRec := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/users?status=pending", nil, adminCookie)
	if pendRec.Code != http.StatusOK {
		t.Fatalf("list pending users = %d", pendRec.Code)
	}
	var usersResp struct {
		Data []store.User `json:"data"`
	}
	if err := json.Unmarshal(pendRec.Body.Bytes(), &usersResp); err != nil {
		t.Fatalf("unmarshal users: %v", err)
	}
	if len(usersResp.Data) != 1 || usersResp.Data[0].Username != alice.Username || usersResp.Data[0].Plan == nil || usersResp.Data[0].UnpaidRegistrationInvoiceNumber == "" {
		t.Fatalf("unexpected pending users list: %+v", usersResp.Data)
	}

	// Approve user before email verification -> 409 EMAIL_NOT_VERIFIED.
	unverifiedApp := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+aliceIDStr+"/approve", map[string]any{}, adminCookie)
	if unverifiedApp.Code != http.StatusConflict || decodeErrorCode(t, unverifiedApp) != "EMAIL_NOT_VERIFIED" {
		t.Fatalf("approve unverified user = %d (%s), want 409 EMAIL_NOT_VERIFIED", unverifiedApp.Code, unverifiedApp.Body.String())
	}
	if _, err := env.store.MarkEmailVerified(context.Background(), alice.ID); err != nil {
		t.Fatalf("mark alice email verified: %v", err)
	}

	// Direct manual approval is blocked while an unpaid registration invoice exists.
	blockedApp := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+aliceIDStr+"/approve", map[string]any{}, adminCookie)
	if blockedApp.Code != http.StatusConflict || decodeErrorCode(t, blockedApp) != "BILLING_APPROVAL_REQUIRED" {
		t.Fatalf("approve user with unpaid registration invoice = %d (%s), want 409 BILLING_APPROVAL_REQUIRED", blockedApp.Code, blockedApp.Body.String())
	}
	if len(spy.provisionCalls) != 0 {
		t.Fatalf("expected 0 ProvisionUser calls when blocked by unpaid invoice, got %v", spy.provisionCalls)
	}
	cancelRegistrationInvoiceForUser(t, env.server, env.store, alice.ID, adminCookie)

	// Approve user -> ProvisionUser called internally with strong password, but response never exposes SFTP password, re-approve -> 409.
	appRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+aliceIDStr+"/approve", map[string]any{}, adminCookie)
	if appRec.Code != http.StatusOK {
		t.Fatalf("approve user = %d (%s)", appRec.Code, appRec.Body.String())
	}
	appBody := appRec.Body.String()
	if strings.Contains(appBody, "sftp_password") || strings.Contains(appBody, "initial_sftp_password") {
		t.Fatalf("approve user response must not expose SFTP password: %s", appBody)
	}
	var appPayload struct {
		Data service.ApproveUserResult `json:"data"`
	}
	if err := json.Unmarshal(appRec.Body.Bytes(), &appPayload); err != nil {
		t.Fatalf("unmarshal approve: %v", err)
	}
	if appPayload.Data.User.Status != store.UserStatusActive {
		t.Fatalf("unexpected approve result: %+v", appPayload.Data)
	}
	if len(spy.provisionCalls) != 1 {
		t.Fatalf("expected 1 spy ProvisionUser call, got %v", spy.provisionCalls)
	}
	parts := strings.SplitN(spy.provisionCalls[0], ":", 2)
	if len(parts) != 2 || parts[0] != alice.Username || len(parts[1]) < 12 {
		t.Fatalf("unexpected ProvisionUser call %q", spy.provisionCalls[0])
	}
	provisionedSFTPPass := parts[1]
	if strings.Contains(appBody, provisionedSFTPPass) {
		t.Fatal("approve response leaked internally generated SFTP password")
	}
	if reApp := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+aliceIDStr+"/approve", map[string]any{}, adminCookie); reApp.Code != http.StatusConflict {
		t.Fatalf("re-approve active user = %d, want 409", reApp.Code)
	}

	// Self-suspend rejected.
	adminUser, err := env.store.GetUserByEmail(context.Background(), "admin@example.my.id")
	if err != nil {
		t.Fatalf("get admin user: %v", err)
	}
	adminIDStr := strconv.FormatInt(adminUser.ID, 10)
	if selfSusp := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+adminIDStr+"/suspend", map[string]any{}, adminCookie); selfSusp.Code != http.StatusBadRequest {
		t.Fatalf("self-suspend = %d, want 400", selfSusp.Code)
	}

	// Alice logs in, then gets suspended -> active JWT is immediately revoked (401) and stays revoked after unsuspend.
	aliceCookie := loginCookie(t, env.server, "alice01@example.test", "Password123!")
	if suspRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+aliceIDStr+"/suspend", map[string]any{}, adminCookie); suspRec.Code != http.StatusOK {
		t.Fatalf("suspend user = %d (%s)", suspRec.Code, suspRec.Body.String())
	}
	if panelRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/ping", nil, aliceCookie); panelRec.Code != http.StatusUnauthorized {
		t.Fatalf("suspended alice old JWT /api/panel/ping = %d (%s), want 401", panelRec.Code, panelRec.Body.String())
	}
	if unsuspRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+aliceIDStr+"/unsuspend", map[string]any{}, adminCookie); unsuspRec.Code != http.StatusOK {
		t.Fatalf("unsuspend user = %d (%s)", unsuspRec.Code, unsuspRec.Body.String())
	}
	if staleAfterUnsusp := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/ping", nil, aliceCookie); staleAfterUnsusp.Code != http.StatusUnauthorized {
		t.Fatalf("pre-suspend JWT after unsuspend = %d, want 401", staleAfterUnsusp.Code)
	}
	aliceCookie = loginCookie(t, env.server, "alice01@example.test", "Password123!")
	if panelRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/ping", nil, aliceCookie); panelRec.Code != http.StatusOK {
		t.Fatalf("unsuspended alice fresh login /api/panel/ping = %d, want 200", panelRec.Code)
	}

	// Update user plan.
	if badPlan := doAPIRequest(t, env.server, http.MethodPatch, "/api/admin/users/"+aliceIDStr+"/plan", map[string]any{"plan_id": 9999}, adminCookie); badPlan.Code != http.StatusBadRequest {
		t.Fatalf("invalid plan update = %d, want 400", badPlan.Code)
	}
	if okPlan := doAPIRequest(t, env.server, http.MethodPatch, "/api/admin/users/"+aliceIDStr+"/plan", map[string]any{"plan_id": plans[1].ID}, adminCookie); okPlan.Code != http.StatusOK {
		t.Fatalf("valid plan update = %d (%s)", okPlan.Code, okPlan.Body.String())
	}

	// Reset password bumps token_version -> old JWT rejected with 401; new password works.
	resetRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+aliceIDStr+"/reset-password", map[string]any{}, adminCookie)
	if resetRec.Code != http.StatusOK {
		t.Fatalf("reset password = %d (%s)", resetRec.Code, resetRec.Body.String())
	}
	var resetPayload struct {
		Data service.ResetPasswordResult `json:"data"`
	}
	if err := json.Unmarshal(resetRec.Body.Bytes(), &resetPayload); err != nil {
		t.Fatalf("unmarshal reset password: %v", err)
	}
	if len(resetPayload.Data.TemporaryPassword) < 12 {
		t.Fatalf("expected temporary password, got %q", resetPayload.Data.TemporaryPassword)
	}
	if staleRec := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, aliceCookie); staleRec.Code != http.StatusUnauthorized {
		t.Fatalf("old JWT after reset-password = %d, want 401", staleRec.Code)
	}
	_ = loginCookie(t, env.server, "alice01@example.test", resetPayload.Data.TemporaryPassword)

	// Audit logs recorded all mutations without leaking passwords.
	logRec := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/audit-logs?limit=20&offset=0", nil, adminCookie)
	if logRec.Code != http.StatusOK {
		t.Fatalf("GET /api/admin/audit-logs = %d (%s)", logRec.Code, logRec.Body.String())
	}
	var logPayload struct {
		Data service.AuditLogPage `json:"data"`
	}
	if err := json.Unmarshal(logRec.Body.Bytes(), &logPayload); err != nil {
		t.Fatalf("unmarshal audit logs: %v", err)
	}
	if logPayload.Data.Total != 12 || len(logPayload.Data.Items) != 12 {
		t.Fatalf("expected 12 audit logs, got total=%d items=%d", logPayload.Data.Total, len(logPayload.Data.Items))
	}
	rawLogs := logRec.Body.String()
	if strings.Contains(rawLogs, provisionedSFTPPass) || strings.Contains(rawLogs, resetPayload.Data.TemporaryPassword) {
		t.Fatal("audit logs must never contain generated passwords")
	}
	if badLimit := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/audit-logs?limit=999", nil, adminCookie); badLimit.Code != http.StatusBadRequest {
		t.Fatalf("limit > 200 = %d, want 400", badLimit.Code)
	}
}

func TestAdminDeleteUserOrderAndSelfDeleteGuard(t *testing.T) {
	t.Parallel()
	spy := newSpyExecutor(t)
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	adminUser, err := env.store.GetUserByEmail(context.Background(), "admin@example.my.id")
	if err != nil {
		t.Fatalf("get admin: %v", err)
	}
	if selfDel := doAPIRequest(t, env.server, http.MethodDelete, "/api/admin/users/"+strconv.FormatInt(adminUser.ID, 10), nil, adminCookie); selfDel.Code != http.StatusBadRequest {
		t.Fatalf("self-delete = %d, want 400", selfDel.Code)
	}

	bob := registerUser(t, env.server, "Bob", "bob@example.test", planID)
	bobIDStr := strconv.FormatInt(bob.ID, 10)
	ctx := context.Background()
	if _, err := env.store.UpdateUserStatus(ctx, bob.ID, store.UserStatusActive); err != nil {
		t.Fatalf("activate bob: %v", err)
	}
	if _, err := env.store.DB().ExecContext(ctx, `INSERT INTO domains (user_id, subdomain, php_version) VALUES (?, 'bobsite', '8.3')`, bob.ID); err != nil {
		t.Fatalf("insert domain: %v", err)
	}
	dbApp := bob.Username + "_app"
	dbShop := bob.Username + "_shop"
	if _, err := env.store.DB().ExecContext(ctx, `INSERT INTO client_databases (user_id, db_name, db_user) VALUES (?, ?, ?)`, bob.ID, dbApp, dbApp); err != nil {
		t.Fatalf("insert db 1: %v", err)
	}
	if _, err := env.store.DB().ExecContext(ctx, `INSERT INTO client_databases (user_id, db_name, db_user) VALUES (?, ?, ?)`, bob.ID, dbShop, dbShop); err != nil {
		t.Fatalf("insert db 2: %v", err)
	}

	// Verify DB rows still exist in SQLite when DeleteDatabase is invoked.
	var sqliteRowsDuringDrop int
	spy.onDeleteDB = func(_, _ string) error {
		dbs, listErr := env.store.ListUserDatabases(ctx, bob.ID)
		if listErr != nil {
			return listErr
		}
		sqliteRowsDuringDrop = len(dbs)
		return nil
	}

	delRec := doAPIRequest(t, env.server, http.MethodDelete, "/api/admin/users/"+bobIDStr, nil, adminCookie)
	if delRec.Code != http.StatusOK {
		t.Fatalf("delete user = %d (%s)", delRec.Code, delRec.Body.String())
	}
	if sqliteRowsDuringDrop != 2 {
		t.Fatalf("expected 2 client_databases rows in SQLite during DeleteDatabase, got %d", sqliteRowsDuringDrop)
	}

	wantOrder := []string{
		"delete_db:" + dbApp + ":" + dbApp,
		"delete_db:" + dbShop + ":" + dbShop,
		"delete_user:" + bob.Username,
	}
	if len(spy.calls) != len(wantOrder) {
		t.Fatalf("executor calls = %v, want %v", spy.calls, wantOrder)
	}
	for i := range wantOrder {
		if spy.calls[i] != wantOrder[i] {
			t.Fatalf("executor call[%d] = %q, want %q", i, spy.calls[i], wantOrder[i])
		}
	}

	if _, err := env.store.GetUserByID(ctx, bob.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("expected user deleted from SQLite, err=%v", err)
	}
	if remDBs, err := env.store.ListUserDatabases(ctx, bob.ID); err != nil || len(remDBs) != 0 {
		t.Fatalf("expected 0 remaining DB rows, len=%d err=%v", len(remDBs), err)
	}

	// Failure in DeleteDatabase must abort before DeleteUser or SQLite cascade.
	carol := registerUser(t, env.server, "Carol", "carol@example.test", planID)
	if _, err := env.store.DB().ExecContext(ctx, `INSERT INTO client_databases (user_id, db_name, db_user) VALUES (?, 'carol01_db', 'carol01_db')`, carol.ID); err != nil {
		t.Fatalf("insert carol db: %v", err)
	}
	spy.calls = nil
	spy.onDeleteDB = func(_, _ string) error {
		return errors.New("mariadb unreachable")
	}

	failRec := doAPIRequest(t, env.server, http.MethodDelete, "/api/admin/users/"+strconv.FormatInt(carol.ID, 10), nil, adminCookie)
	if failRec.Code != http.StatusInternalServerError {
		t.Fatalf("delete user on db failure = %d, want 500", failRec.Code)
	}
	for _, c := range spy.calls {
		if strings.HasPrefix(c, "delete_user:") {
			t.Fatalf("DeleteUser must not be called when DeleteDatabase fails; calls=%v", spy.calls)
		}
	}
	if _, err := env.store.GetUserByID(ctx, carol.ID); err != nil {
		t.Fatalf("expected carol to remain in SQLite after failure, err=%v", err)
	}
}

func TestAdminPlansResourcesAndAnnouncement(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	// Reject max_upload_mb > 95 and <= 0.
	for _, uploadMB := range []int{0, 96} {
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/plans", map[string]any{
			"name":          "InvalidUpload",
			"price_idr":     10000,
			"max_domains":   2,
			"max_databases": 2,
			"disk_quota_mb": 200,
			"max_upload_mb": uploadMB,
		}, adminCookie)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("max_upload_mb=%d status = %d, want 400", uploadMB, rec.Code)
		}
	}

	// Reject price_idr > 100_000_000.
	overPriceRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/plans", map[string]any{
		"name":          "OverPriced",
		"price_idr":     100_000_001,
		"max_domains":   2,
		"max_databases": 2,
		"disk_quota_mb": 200,
		"max_upload_mb": 50,
	}, adminCookie)
	if overPriceRec.Code != http.StatusBadRequest || decodeErrorCode(t, overPriceRec) != "VALIDATION_ERROR" {
		t.Fatalf("price_idr=100000001 status = %d (%s), want 400 VALIDATION_ERROR", overPriceRec.Code, overPriceRec.Body.String())
	}

	// Create valid inactive plan.
	inactive := false
	createRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/plans", map[string]any{
		"name":          "Enterprise",
		"price_idr":     99000,
		"max_domains":   10,
		"max_databases": 10,
		"disk_quota_mb": 4096,
		"max_upload_mb": 95,
		"is_active":     inactive,
	}, adminCookie)
	if createRec.Code != http.StatusCreated {
		t.Fatalf("create plan = %d (%s)", createRec.Code, createRec.Body.String())
	}
	var createPayload struct {
		Data struct {
			Plan store.Plan `json:"plan"`
		} `json:"data"`
	}
	if err := json.Unmarshal(createRec.Body.Bytes(), &createPayload); err != nil {
		t.Fatalf("unmarshal created plan: %v", err)
	}
	planIDStr := strconv.FormatInt(createPayload.Data.Plan.ID, 10)

	// Duplicate name rejected with 409.
	dupRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/plans", map[string]any{
		"name":          "Enterprise",
		"price_idr":     99000,
		"max_domains":   10,
		"max_databases": 10,
		"disk_quota_mb": 4096,
		"max_upload_mb": 95,
	}, adminCookie)
	if dupRec.Code != http.StatusConflict {
		t.Fatalf("duplicate plan = %d, want 409", dupRec.Code)
	}

	// Update plan with max_upload_mb > 95 rejected.
	badUpd := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/plans/"+planIDStr, map[string]any{
		"name":          "Enterprise",
		"price_idr":     99000,
		"max_domains":   10,
		"max_databases": 10,
		"disk_quota_mb": 4096,
		"max_upload_mb": 96,
	}, adminCookie)
	if badUpd.Code != http.StatusBadRequest {
		t.Fatalf("update max_upload_mb=96 = %d, want 400", badUpd.Code)
	}

	// Update plan with price_idr > 100_000_000 rejected; exact boundary accepted.
	overUpd := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/plans/"+planIDStr, map[string]any{
		"name":          "Enterprise",
		"price_idr":     100_000_001,
		"max_domains":   10,
		"max_databases": 10,
		"disk_quota_mb": 4096,
		"max_upload_mb": 90,
	}, adminCookie)
	if overUpd.Code != http.StatusBadRequest || decodeErrorCode(t, overUpd) != "VALIDATION_ERROR" {
		t.Fatalf("update price_idr=100000001 = %d (%s), want 400 VALIDATION_ERROR", overUpd.Code, overUpd.Body.String())
	}
	maxPriceUpd := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/plans/"+planIDStr, map[string]any{
		"name":          "Enterprise",
		"price_idr":     100_000_000,
		"max_domains":   10,
		"max_databases": 10,
		"disk_quota_mb": 4096,
		"max_upload_mb": 90,
	}, adminCookie)
	if maxPriceUpd.Code != http.StatusOK {
		t.Fatalf("update price_idr=100000000 = %d (%s), want 200", maxPriceUpd.Code, maxPriceUpd.Body.String())
	}

	// Valid update & admin list includes inactive plans.
	updRec := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/plans/"+planIDStr, map[string]any{
		"name":          "Enterprise Plus",
		"price_idr":     120000,
		"max_domains":   12,
		"max_databases": 12,
		"disk_quota_mb": 8192,
		"max_upload_mb": 90,
	}, adminCookie)
	if updRec.Code != http.StatusOK {
		t.Fatalf("update plan = %d (%s)", updRec.Code, updRec.Body.String())
	}
	listRec := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/plans", nil, adminCookie)
	if listRec.Code != http.StatusOK {
		t.Fatalf("list admin plans = %d", listRec.Code)
	}
	var listPayload struct {
		Data []store.Plan `json:"data"`
	}
	if err := json.Unmarshal(listRec.Body.Bytes(), &listPayload); err != nil {
		t.Fatalf("unmarshal admin plans: %v", err)
	}
	if len(listPayload.Data) != 3 {
		t.Fatalf("expected 3 plans (2 active + 1 inactive), got %d", len(listPayload.Data))
	}

	// Resources endpoint returns domains and databases across users.
	planID := firstPlanID(t, env.store)
	dave := registerUser(t, env.server, "Dave", "dave01@example.test", planID)
	ctx := context.Background()
	if _, err := env.store.DB().ExecContext(ctx, `INSERT INTO domains (user_id, subdomain, php_version) VALUES (?, 'davesite', '8.4')`, dave.ID); err != nil {
		t.Fatalf("insert domain: %v", err)
	}
	if _, err := env.store.DB().ExecContext(ctx, `INSERT INTO client_databases (user_id, db_name, db_user) VALUES (?, 'dave01_app', 'dave01_app')`, dave.ID); err != nil {
		t.Fatalf("insert db: %v", err)
	}
	resRec := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/resources", nil, adminCookie)
	if resRec.Code != http.StatusOK {
		t.Fatalf("GET /api/admin/resources = %d (%s)", resRec.Code, resRec.Body.String())
	}
	var resPayload struct {
		Data service.AdminResources `json:"data"`
	}
	if err := json.Unmarshal(resRec.Body.Bytes(), &resPayload); err != nil {
		t.Fatalf("unmarshal resources: %v", err)
	}
	if len(resPayload.Data.Domains) != 1 || resPayload.Data.Domains[0].FullDomain != "davesite.example.my.id" || resPayload.Data.Domains[0].Username != dave.Username {
		t.Fatalf("unexpected resources domains: %+v", resPayload.Data.Domains)
	}
	if len(resPayload.Data.Databases) != 1 || resPayload.Data.Databases[0].DBName != "dave01_app" {
		t.Fatalf("unexpected resources databases: %+v", resPayload.Data.Databases)
	}

	// Announcement + public status.
	tooLong := strings.Repeat("a", 501)
	if badAnn := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/announcement", map[string]string{"message": tooLong}, adminCookie); badAnn.Code != http.StatusBadRequest {
		t.Fatalf("announcement > 500 chars = %d, want 400", badAnn.Code)
	}
	annRec := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/announcement", map[string]string{"message": "  Maintenance at 02:00 WIB  "}, adminCookie)
	if annRec.Code != http.StatusOK {
		t.Fatalf("PUT /api/admin/announcement = %d (%s)", annRec.Code, annRec.Body.String())
	}
	statusRec := doAPIRequest(t, env.server, http.MethodGet, "/api/public/status", nil)
	if statusRec.Code != http.StatusOK {
		t.Fatalf("GET /api/public/status = %d (%s)", statusRec.Code, statusRec.Body.String())
	}
	var statusPayload struct {
		Data struct {
			BrandName    string `json:"brand_name"`
			BaseDomain   string `json:"base_domain"`
			Announcement string `json:"announcement"`
		} `json:"data"`
	}
	if err := json.Unmarshal(statusRec.Body.Bytes(), &statusPayload); err != nil {
		t.Fatalf("unmarshal public status: %v", err)
	}
	if statusPayload.Data.BrandName != "HostPanel" || statusPayload.Data.BaseDomain != "example.my.id" || statusPayload.Data.Announcement != "Maintenance at 02:00 WIB" {
		t.Fatalf("unexpected public status: %+v", statusPayload.Data)
	}
}

func TestAdminDeleteOnboardingUserSkipsExecutor(t *testing.T) {
	t.Parallel()
	spy := newSpyExecutor(t)
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))
	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	reg := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Newbie",
		"email":    "newbie@example.test",
		"password": "Password123!",
	})
	if reg.Code != http.StatusCreated {
		t.Fatalf("register newbie = %d (%s)", reg.Code, reg.Body.String())
	}
	u, err := env.store.GetUserByEmail(context.Background(), "newbie@example.test")
	if err != nil {
		t.Fatalf("get newbie: %v", err)
	}
	idStr := strconv.FormatInt(u.ID, 10)

	// Reset password on onboarding account must be rejected.
	if resetRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+idStr+"/reset-password", map[string]any{}, adminCookie); resetRec.Code != http.StatusConflict {
		t.Fatalf("reset password on onboarding = %d, want 409", resetRec.Code)
	}

	// Self-reset of admin password via admin reset endpoint must be rejected.
	adminUser, err := env.store.GetUserByEmail(context.Background(), "admin@example.my.id")
	if err != nil {
		t.Fatalf("get admin user: %v", err)
	}
	if resetSelf := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(adminUser.ID, 10)+"/reset-password", map[string]any{}, adminCookie); resetSelf.Code != http.StatusBadRequest {
		t.Fatalf("admin self reset-password = %d (%s), want 400", resetSelf.Code, resetSelf.Body.String())
	}

	delRec := doAPIRequest(t, env.server, http.MethodDelete, "/api/admin/users/"+idStr, nil, adminCookie)
	if delRec.Code != http.StatusOK {
		t.Fatalf("delete onboarding user = %d (%s)", delRec.Code, delRec.Body.String())
	}
	if len(spy.calls) != 0 {
		t.Fatalf("expected 0 executor calls for onboarding delete, got %v", spy.calls)
	}
	if _, err := env.store.GetUserByID(context.Background(), u.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("expected newbie deleted from SQLite, err=%v", err)
	}
}

func TestAdminStatusEmailNotificationsBestEffort(t *testing.T) {
	t.Parallel()
	spy := newSpyExecutor(t)
	mailSpy := &captureMailer{}
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute), WithMailer(mailSpy))
	planID := firstPlanID(t, env.store)
	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	user := registerUser(t, env.server, "Notify User", "notify01@example.test", planID)
	if _, err := env.store.MarkEmailVerified(context.Background(), user.ID); err != nil {
		t.Fatalf("mark email verified: %v", err)
	}
	idStr := strconv.FormatInt(user.ID, 10)

	cancelRegistrationInvoiceForUser(t, env.server, env.store, user.ID, adminCookie)

	// Force mailer failures; approve, suspend, and unsuspend must still succeed.
	mailSpy.returnErr = errors.New("resend unavailable")

	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+idStr+"/approve", map[string]any{}, adminCookie); rec.Code != http.StatusOK {
		t.Fatalf("approve with failing mailer = %d (%s), want 200", rec.Code, rec.Body.String())
	}
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+idStr+"/suspend", map[string]any{}, adminCookie); rec.Code != http.StatusOK {
		t.Fatalf("suspend with failing mailer = %d (%s), want 200", rec.Code, rec.Body.String())
	}
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+idStr+"/unsuspend", map[string]any{}, adminCookie); rec.Code != http.StatusOK {
		t.Fatalf("unsuspend with failing mailer = %d (%s), want 200", rec.Code, rec.Body.String())
	}

	if mailSpy.approvedCount != 1 || mailSpy.suspendedCount != 1 || mailSpy.reactivatedCount != 1 {
		t.Fatalf("unexpected mailer counts: approved=%d suspended=%d reactivated=%d",
			mailSpy.approvedCount, mailSpy.suspendedCount, mailSpy.reactivatedCount)
	}
	wantApproved := "notify01@example.test:" + user.Username + ":Starter Mahasiswa"
	if mailSpy.lastApproved != wantApproved {
		t.Fatalf("lastApproved = %q, want %s", mailSpy.lastApproved, wantApproved)
	}
	if mailSpy.lastLoginURL != testOrigin+"/login" {
		t.Fatalf("lastLoginURL = %q, want %s/login", mailSpy.lastLoginURL, testOrigin)
	}
}

func TestAdminImpersonationFlowAndGuards(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	spy := newSpyExecutor(t)
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)

	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")
	adminUser, err := env.store.GetUserByEmail(ctx, "admin@example.my.id")
	if err != nil {
		t.Fatalf("load admin: %v", err)
	}

	// Create a second admin to verify admin-to-admin impersonation is blocked.
	secondAdmin, err := env.store.CreateOnboardingUser(ctx, "Second Admin", "admin2@example.test", adminUser.PasswordHash)
	if err != nil {
		t.Fatalf("create second admin: %v", err)
	}
	if _, err := env.store.DB().ExecContext(ctx, `UPDATE users SET role = 'admin', status = 'active', username = 'admin2', email_verified_at = datetime('now') WHERE id = ?`, secondAdmin.ID); err != nil {
		t.Fatalf("promote second admin: %v", err)
	}

	activeUser := registerUser(t, env.server, "Client Active", "client01@example.test", planID)
	if _, err := env.store.MarkEmailVerified(ctx, activeUser.ID); err != nil {
		t.Fatalf("verify client01: %v", err)
	}
	activeID := strconv.FormatInt(activeUser.ID, 10)
	approveRegistrationInvoiceForUser(t, env.server, env.store, activeUser.ID, adminCookie)

	pendingUser := registerUser(t, env.server, "Client Pending", "client02@example.test", planID)
	pendingID := strconv.FormatInt(pendingUser.ID, 10)

	suspendedUser := registerUser(t, env.server, "Client Suspended", "client03@example.test", planID)
	if _, err := env.store.MarkEmailVerified(ctx, suspendedUser.ID); err != nil {
		t.Fatalf("verify client03: %v", err)
	}
	suspendedID := strconv.FormatInt(suspendedUser.ID, 10)
	approveRegistrationInvoiceForUser(t, env.server, env.store, suspendedUser.ID, adminCookie)
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+suspendedID+"/suspend", map[string]any{}, adminCookie); rec.Code != http.StatusOK {
		t.Fatalf("suspend client03 = %d (%s)", rec.Code, rec.Body.String())
	}

	// Non-admin rejected.
	clientCookie := loginCookie(t, env.server, "client01@example.test", "Password123!")
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+activeID+"/impersonate", map[string]any{}, clientCookie); rec.Code != http.StatusForbidden {
		t.Fatalf("non-admin impersonate = %d, want 403", rec.Code)
	}

	// Self, other admin, pending, and suspended targets rejected.
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(adminUser.ID, 10)+"/impersonate", map[string]any{}, adminCookie); rec.Code != http.StatusBadRequest {
		t.Fatalf("self impersonate = %d, want 400", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(secondAdmin.ID, 10)+"/impersonate", map[string]any{}, adminCookie); rec.Code != http.StatusForbidden {
		t.Fatalf("admin-to-admin impersonate = %d, want 403", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+pendingID+"/impersonate", map[string]any{}, adminCookie); rec.Code != http.StatusBadRequest {
		t.Fatalf("pending impersonate = %d, want 400", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+suspendedID+"/impersonate", map[string]any{}, adminCookie); rec.Code != http.StatusBadRequest {
		t.Fatalf("suspended impersonate = %d, want 400", rec.Code)
	}

	// Stopping impersonation when not impersonating fails.
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/stop-impersonation", map[string]any{}, adminCookie); rec.Code != http.StatusBadRequest {
		t.Fatalf("stop without impersonation = %d, want 400", rec.Code)
	}

	// Start valid impersonation.
	impRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+activeID+"/impersonate", map[string]any{}, adminCookie)
	if impRec.Code != http.StatusOK {
		t.Fatalf("impersonate client01 = %d (%s), want 200", impRec.Code, impRec.Body.String())
	}
	impCookie := findCookie(impRec, "hp_session")
	if impCookie == nil {
		t.Fatal("missing impersonation session cookie")
	}
	if impCookie.MaxAge != 3600 {
		t.Fatalf("impersonation cookie MaxAge = %d, want 3600", impCookie.MaxAge)
	}

	// /api/auth/me reflects target user and impersonated_by metadata.
	meRec := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, impCookie)
	if meRec.Code != http.StatusOK {
		t.Fatalf("GET /api/auth/me (impersonated) = %d (%s)", meRec.Code, meRec.Body.String())
	}
	var mePayload struct {
		Data struct {
			User           store.User `json:"user"`
			ImpersonatedBy *struct {
				ID       int64  `json:"id"`
				Username string `json:"username"`
			} `json:"impersonated_by"`
		} `json:"data"`
	}
	if err := json.Unmarshal(meRec.Body.Bytes(), &mePayload); err != nil {
		t.Fatalf("unmarshal impersonated me: %v", err)
	}
	if mePayload.Data.User.Username != activeUser.Username {
		t.Fatalf("impersonated user = %q, want %s", mePayload.Data.User.Username, activeUser.Username)
	}
	if mePayload.Data.ImpersonatedBy == nil || mePayload.Data.ImpersonatedBy.ID != adminUser.ID || mePayload.Data.ImpersonatedBy.Username != "admin" {
		t.Fatalf("unexpected impersonated_by: %+v", mePayload.Data.ImpersonatedBy)
	}

	// Sensitive actions blocked during impersonation.
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/change-password", map[string]string{
		"current_password": "Password123!",
		"new_password":     "AnotherPass123!",
	}, impCookie); rec.Code != http.StatusForbidden {
		t.Fatalf("change-password during impersonation = %d, want 403", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/logout-all", map[string]any{}, impCookie); rec.Code != http.StatusForbidden {
		t.Fatalf("logout-all during impersonation = %d, want 403", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/overview", nil, impCookie); rec.Code != http.StatusForbidden {
		t.Fatalf("admin overview during impersonation = %d, want 403", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/overview", nil, impCookie); rec.Code != http.StatusOK {
		t.Fatalf("panel overview during impersonation = %d (%s), want 200", rec.Code, rec.Body.String())
	}
	if rec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/overview", nil, adminCookie); rec.Code != http.StatusForbidden || decodeErrorCode(t, rec) != "FORBIDDEN" {
		t.Fatalf("direct admin panel overview = %d (%s), want 403 FORBIDDEN", rec.Code, rec.Body.String())
	}
	if _, err := env.store.ActivatePendingUser(context.Background(), activeUser.ID); !errors.Is(err, store.ErrInvalidState) {
		t.Fatalf("ActivatePendingUser on active user = %v, want ErrInvalidState", err)
	}

	// Stop impersonation restores admin session.
	stopRec := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/stop-impersonation", map[string]any{}, impCookie)
	if stopRec.Code != http.StatusOK {
		t.Fatalf("stop impersonation = %d (%s), want 200", stopRec.Code, stopRec.Body.String())
	}
	restoredCookie := findCookie(stopRec, "hp_session")
	if restoredCookie == nil {
		t.Fatal("missing restored admin session cookie")
	}
	adminMeRec := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, restoredCookie)
	if adminMeRec.Code != http.StatusOK {
		t.Fatalf("GET /api/auth/me after stop = %d (%s)", adminMeRec.Code, adminMeRec.Body.String())
	}
	mePayload.Data.ImpersonatedBy = nil
	if err := json.Unmarshal(adminMeRec.Body.Bytes(), &mePayload); err != nil {
		t.Fatalf("unmarshal restored me: %v", err)
	}
	if mePayload.Data.User.Username != "admin" || mePayload.Data.ImpersonatedBy != nil {
		t.Fatalf("expected restored admin without impersonated_by, got user=%q imp=%+v", mePayload.Data.User.Username, mePayload.Data.ImpersonatedBy)
	}

	// Verify audit log entries recorded.
	logs, _, err := env.store.ListAuditLogs(ctx, 20, 0)
	if err != nil {
		t.Fatalf("list audit logs: %v", err)
	}
	var sawStart, sawStop bool
	for _, entry := range logs {
		if entry.Action == "admin.impersonate_start" {
			sawStart = true
		}
		if entry.Action == "admin.impersonate_stop" {
			sawStop = true
		}
	}
	if !sawStart || !sawStop {
		t.Fatalf("missing audit logs: sawStart=%v sawStop=%v", sawStart, sawStop)
	}

	// Verify bumping admin token_version immediately revokes an active impersonation cookie.
	impRec2 := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+activeID+"/impersonate", map[string]any{}, restoredCookie)
	if impRec2.Code != http.StatusOK {
		t.Fatalf("second impersonate = %d (%s)", impRec2.Code, impRec2.Body.String())
	}
	impCookie2 := findCookie(impRec2, "hp_session")
	if impCookie2 == nil {
		t.Fatal("missing second impersonation cookie")
	}
	if _, err := env.store.BumpTokenVersion(ctx, adminUser.ID); err != nil {
		t.Fatalf("bump admin token_version: %v", err)
	}
	if rec := doAPIRequest(t, env.server, http.MethodGet, "/api/auth/me", nil, impCookie2); rec.Code != http.StatusUnauthorized {
		t.Fatalf("impersonated /me after admin token bump = %d, want 401", rec.Code)
	}
	if rec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/overview", nil, impCookie2); rec.Code != http.StatusUnauthorized {
		t.Fatalf("impersonated /panel/overview after admin token bump = %d, want 401", rec.Code)
	}
}

func TestAdminAuditLogFiltersAndWildcardEscaping(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))

	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")
	adminUser, err := env.store.GetUserByEmail(ctx, "admin@example.my.id")
	if err != nil {
		t.Fatalf("get admin user: %v", err)
	}

	// Insert targeted audit rows including LIKE wildcard characters and old timestamps.
	if err := env.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID: &adminUser.ID,
		Action:      "domain.create",
		TargetType:  "domain",
		TargetID:    "10",
		Details:     "subdomain=toko_batik_100%",
		IPAddress:   "203.0.113.10",
	}); err != nil {
		t.Fatalf("insert domain audit: %v", err)
	}
	if err := env.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID: &adminUser.ID,
		Action:      "database.create",
		TargetType:  "database",
		TargetID:    "11",
		Details:     "db_name=kantin_db",
		IPAddress:   "203.0.113.20",
	}); err != nil {
		t.Fatalf("insert db audit: %v", err)
	}
	if _, err := env.store.DB().ExecContext(ctx, `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, details, ip_address, created_at) VALUES (?, 'plan.create', 'plan', '99', 'name=Legacy', '198.51.100.9', datetime('now', '-10 days'))`, adminUser.ID); err != nil {
		t.Fatalf("insert old plan audit: %v", err)
	}

	// Wildcard '%' must match literally, not every row.
	pctRec := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/audit-logs?q=100%25", nil, adminCookie)
	if pctRec.Code != http.StatusOK {
		t.Fatalf("GET /api/admin/audit-logs?q=100%% = %d (%s)", pctRec.Code, pctRec.Body.String())
	}
	var pagePayload struct {
		Data service.AuditLogPage `json:"data"`
	}
	if err := json.Unmarshal(pctRec.Body.Bytes(), &pagePayload); err != nil {
		t.Fatalf("unmarshal pct page: %v", err)
	}
	if pagePayload.Data.Total != 1 || len(pagePayload.Data.Items) != 1 || pagePayload.Data.Items[0].Action != "domain.create" {
		t.Fatalf("expected 1 literal %% match, got %+v", pagePayload.Data)
	}

	// Category filter: database.
	dbRec := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/audit-logs?category=database", nil, adminCookie)
	if dbRec.Code != http.StatusOK {
		t.Fatalf("category=database = %d", dbRec.Code)
	}
	if err := json.Unmarshal(dbRec.Body.Bytes(), &pagePayload); err != nil {
		t.Fatalf("unmarshal db page: %v", err)
	}
	if pagePayload.Data.Total != 1 || pagePayload.Data.Items[0].Action != "database.create" {
		t.Fatalf("expected 1 database audit, got %+v", pagePayload.Data)
	}

	// Range filter: 24h excludes the 10-day-old plan.create row; 30d includes it.
	r24 := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/audit-logs?category=admin&range=24h", nil, adminCookie)
	if err := json.Unmarshal(r24.Body.Bytes(), &pagePayload); err != nil {
		t.Fatalf("unmarshal 24h page: %v", err)
	}
	if pagePayload.Data.Total != 0 {
		t.Fatalf("expected 0 admin rows in 24h, got %d", pagePayload.Data.Total)
	}

	r30 := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/audit-logs?category=admin&range=30d&page=1&limit=10", nil, adminCookie)
	if err := json.Unmarshal(r30.Body.Bytes(), &pagePayload); err != nil {
		t.Fatalf("unmarshal 30d page: %v", err)
	}
	if pagePayload.Data.Total != 1 || pagePayload.Data.Page != 1 {
		t.Fatalf("expected 1 admin row in 30d on page 1, got %+v", pagePayload.Data)
	}
}

func TestAdminSystemHealthCacheCooldownAndAudit(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	spy := newSpyExecutor(t)
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(100, 100, time.Minute))
	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	healthCallCount := 0
	spy.onGetContainerHealth = func() (executor.ContainerHealth, error) {
		healthCallCount++
		return executor.ContainerHealth{
			Name:  "hosting-server",
			State: "running",
			Disk:  executor.ContainerDisk{Available: true, TotalBytes: 2000, UsedBytes: 500, AvailBytes: 1500, Percent: 25.0},
			Services: []executor.SystemServiceInfo{
				{Name: "apache2", Label: "Apache2", ActiveState: "active", SubState: "running", UptimeSeconds: 60, Controllable: true},
				{Name: "mariadb", Label: "MariaDB", ActiveState: "active", SubState: "running", UptimeSeconds: 60, Controllable: false},
			},
		}, nil
	}

	// 1. First two GET /api/admin/system/health calls hit 5s cache (1 executor call total).
	r1 := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/system/health", nil, adminCookie)
	r2 := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/system/health", nil, adminCookie)
	if r1.Code != http.StatusOK || r2.Code != http.StatusOK {
		t.Fatalf("health GETs = %d, %d", r1.Code, r2.Code)
	}
	if healthCallCount != 1 {
		t.Fatalf("expected 5s cache to serve second request, got %d executor calls", healthCallCount)
	}

	// 2. Read-only services rejected with 403 SERVICE_READ_ONLY; invalid service/action rejected with 400.
	rRO := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/system/services/control", map[string]string{
		"service": "mariadb",
		"action":  "restart",
	}, adminCookie)
	if rRO.Code != http.StatusForbidden || decodeErrorCode(t, rRO) != "SERVICE_READ_ONLY" {
		t.Fatalf("read-only mariadb = %d (%s), want 403 SERVICE_READ_ONLY", rRO.Code, rRO.Body.String())
	}

	for _, bad := range []map[string]string{
		{"service": "apache2;id", "action": "reload"},
		{"service": "apache2", "action": "stop"},
		{"service": "apache2", "action": "reload", "extra": "unknown"},
		{"service": "apache2", "action": strings.Repeat("a", 1<<20)},
	} {
		rBad := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/system/services/control", bad, adminCookie)
		if rBad.Code != http.StatusBadRequest || decodeErrorCode(t, rBad) != "VALIDATION_ERROR" {
			t.Fatalf("bad control = %d (%s), want 400 VALIDATION_ERROR", rBad.Code, rBad.Body.String())
		}
	}

	// Query-param binding with empty POST body must be rejected cleanly.
	rQuery := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/system/services/control?service=apache2&action=reload", nil, adminCookie)
	if rQuery.Code != http.StatusBadRequest || decodeErrorCode(t, rQuery) != "VALIDATION_ERROR" {
		t.Fatalf("query-param control = %d (%s), want 400 VALIDATION_ERROR", rQuery.Code, rQuery.Body.String())
	}

	// 3. Successful reload invalidates 5s cache, triggers 10s cooldown on repeat, and logs audit entry.
	rOK := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/system/services/control", map[string]string{
		"service": "apache2",
		"action":  "reload",
	}, adminCookie)
	if rOK.Code != http.StatusOK {
		t.Fatalf("reload apache2 = %d (%s)", rOK.Code, rOK.Body.String())
	}

	rAfter := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/system/health", nil, adminCookie)
	if rAfter.Code != http.StatusOK || healthCallCount != 2 {
		t.Fatalf("expected cache invalidation after control, status=%d calls=%d", rAfter.Code, healthCallCount)
	}

	rCool := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/system/services/control", map[string]string{
		"service": "apache2",
		"action":  "restart",
	}, adminCookie)
	if rCool.Code != http.StatusTooManyRequests || decodeErrorCode(t, rCool) != "COOLDOWN_ACTIVE" {
		t.Fatalf("cooldown check = %d (%s), want 429 COOLDOWN_ACTIVE", rCool.Code, rCool.Body.String())
	}

	// 4. Failed service control on another allowed service records failed audit entry.
	spy.onControlService = func(_, _ string) (string, error) {
		return "", errors.New("AH00526: Syntax error")
	}
	rFail := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/system/services/control", map[string]string{
		"service": "php8.3-fpm",
		"action":  "reload",
	}, adminCookie)
	if rFail.Code != http.StatusUnprocessableEntity || decodeErrorCode(t, rFail) != "SERVICE_CONTROL_FAILED" {
		t.Fatalf("failed control = %d (%s), want 422 SERVICE_CONTROL_FAILED", rFail.Code, rFail.Body.String())
	}

	logs, _, err := env.store.ListAuditLogs(ctx, 20, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	var sawOK, sawFailed bool
	for _, entry := range logs {
		if entry.Action == "service.reload" && entry.TargetID == "apache2" && strings.Contains(entry.Details, "outcome=ok") {
			sawOK = true
		}
		if entry.Action == "service.reload" && entry.TargetID == "php8.3-fpm" && strings.Contains(entry.Details, "outcome=failed") {
			sawFailed = true
		}
	}
	if !sawOK || !sawFailed {
		t.Fatalf("missing service control audit logs: sawOK=%v sawFailed=%v", sawOK, sawFailed)
	}
}

func TestAdminApproveUserBlockedByUnpaidRegistrationInvoice(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	spy := newSpyExecutor(t)
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	user := registerUser(t, env.server, "Billing Guard User", "guard01@example.test", planID)
	if _, err := env.store.MarkEmailVerified(ctx, user.ID); err != nil {
		t.Fatalf("mark email verified: %v", err)
	}

	invoices, err := env.store.ListUserInvoices(ctx, user.ID)
	if err != nil {
		t.Fatalf("list user invoices: %v", err)
	}
	if len(invoices) != 1 {
		t.Fatalf("expected 1 registration invoice, got %d", len(invoices))
	}
	regInv := invoices[0]

	listRec := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/users?status=pending", nil, adminCookie)
	if listRec.Code != http.StatusOK {
		t.Fatalf("list pending users = %d (%s)", listRec.Code, listRec.Body.String())
	}
	var listResp struct {
		Data []store.User `json:"data"`
	}
	if err := json.Unmarshal(listRec.Body.Bytes(), &listResp); err != nil {
		t.Fatalf("unmarshal users: %v", err)
	}
	if len(listResp.Data) != 1 || listResp.Data[0].UnpaidRegistrationInvoiceNumber != regInv.InvoiceNumber {
		t.Fatalf("expected unpaid_registration_invoice_number=%q, got %+v", regInv.InvoiceNumber, listResp.Data)
	}

	userIDStr := strconv.FormatInt(user.ID, 10)
	blocked := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+userIDStr+"/approve", map[string]any{}, adminCookie)
	if blocked.Code != http.StatusConflict || decodeErrorCode(t, blocked) != "BILLING_APPROVAL_REQUIRED" {
		t.Fatalf("approve blocked = %d (%s), want 409 BILLING_APPROVAL_REQUIRED", blocked.Code, blocked.Body.String())
	}
	if len(spy.provisionCalls) != 0 {
		t.Fatalf("expected 0 provision calls while blocked, got %v", spy.provisionCalls)
	}
	stillPending, err := env.store.GetUserByID(ctx, user.ID)
	if err != nil {
		t.Fatalf("reload user: %v", err)
	}
	if stillPending.Status != store.UserStatusPending {
		t.Fatalf("expected user status pending, got %q", stillPending.Status)
	}

	cancelRegistrationInvoiceForUser(t, env.server, env.store, user.ID, adminCookie)

	listAfterCancel := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/users?status=pending", nil, adminCookie)
	if listAfterCancel.Code != http.StatusOK {
		t.Fatalf("list pending users after cancel = %d (%s)", listAfterCancel.Code, listAfterCancel.Body.String())
	}
	var listAfterResp struct {
		Data []store.User `json:"data"`
	}
	if err := json.Unmarshal(listAfterCancel.Body.Bytes(), &listAfterResp); err != nil {
		t.Fatalf("unmarshal users after cancel: %v", err)
	}
	if len(listAfterResp.Data) != 1 || listAfterResp.Data[0].UnpaidRegistrationInvoiceNumber != "" {
		t.Fatalf("expected empty unpaid_registration_invoice_number after cancel, got %+v", listAfterResp.Data)
	}

	approved := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+userIDStr+"/approve", map[string]any{}, adminCookie)
	if approved.Code != http.StatusOK {
		t.Fatalf("approve after cancel = %d (%s), want 200", approved.Code, approved.Body.String())
	}
	if len(spy.provisionCalls) != 1 {
		t.Fatalf("expected 1 provision call after cancel, got %v", spy.provisionCalls)
	}
	activated, err := env.store.GetUserByID(ctx, user.ID)
	if err != nil {
		t.Fatalf("reload activated user: %v", err)
	}
	if activated.Status != store.UserStatusActive {
		t.Fatalf("expected user status active, got %q", activated.Status)
	}
}

func TestDatabaseSizeVisibilityAndGracefulDegradation(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	spy := newSpyExecutor(t)
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))
	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	plans, err := env.store.ListActivePlans(ctx)
	if err != nil || len(plans) == 0 {
		t.Fatalf("ListActivePlans: %v (len=%d)", err, len(plans))
	}
	user, userCookie := createActivePanelUser(t, env, "dbsize01", "dbsize01@example.test", plans[0].ID)

	// 1. User with 0 databases must NOT call GetDatabaseSizes.
	ovZero := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/overview", nil, userCookie)
	if ovZero.Code != http.StatusOK {
		t.Fatalf("overview (0 db) = %d (%s)", ovZero.Code, ovZero.Body.String())
	}
	var ovZeroResp struct {
		Data service.PanelOverview `json:"data"`
	}
	if err := json.Unmarshal(ovZero.Body.Bytes(), &ovZeroResp); err != nil {
		t.Fatalf("unmarshal ovZero: %v", err)
	}
	if ovZeroResp.Data.DatabaseUsedBytes == nil || *ovZeroResp.Data.DatabaseUsedBytes != 0 ||
		ovZeroResp.Data.DatabaseUsedMB == nil || *ovZeroResp.Data.DatabaseUsedMB != 0 {
		t.Fatalf("expected 0 database usage for 0 DBs, got %+v", ovZeroResp.Data)
	}

	dbListZero := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/databases", nil, userCookie)
	if dbListZero.Code != http.StatusOK {
		t.Fatalf("list databases (0 db) = %d (%s)", dbListZero.Code, dbListZero.Body.String())
	}
	var dbZeroResp struct {
		Data service.PanelDatabasesResponse `json:"data"`
	}
	if err := json.Unmarshal(dbListZero.Body.Bytes(), &dbZeroResp); err != nil {
		t.Fatalf("unmarshal dbZero: %v", err)
	}
	if dbZeroResp.Data.TotalSizeBytes == nil || *dbZeroResp.Data.TotalSizeBytes != 0 {
		t.Fatalf("expected total_size_bytes=0, got %+v", dbZeroResp.Data.TotalSizeBytes)
	}
	for _, call := range spy.calls {
		if call == "get_db_sizes" {
			t.Fatalf("GetDatabaseSizes should not be called when user has 0 databases")
		}
	}

	// 2. Create 2 databases (one empty 0 B, one 2 MiB) and keep filesystem disk separate.
	if _, err := env.store.CreateDatabase(ctx, user.ID, "dbsize01_empty", "dbsize01_empty"); err != nil {
		t.Fatalf("CreateDatabase empty: %v", err)
	}
	if _, err := env.store.CreateDatabase(ctx, user.ID, "dbsize01_app", "dbsize01_app"); err != nil {
		t.Fatalf("CreateDatabase app: %v", err)
	}

	const twoMiB int64 = 2 * 1024 * 1024
	var capturedNames []string
	spy.onGetDatabaseSizes = func(dbNames []string) (map[string]int64, error) {
		capturedNames = append([]string(nil), dbNames...)
		return map[string]int64{
			"dbsize01_empty": 0,
			"dbsize01_app":   twoMiB,
		}, nil
	}

	dbListRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/databases", nil, userCookie)
	if dbListRec.Code != http.StatusOK {
		t.Fatalf("list databases = %d (%s)", dbListRec.Code, dbListRec.Body.String())
	}
	var dbListResp struct {
		Data service.PanelDatabasesResponse `json:"data"`
	}
	if err := json.Unmarshal(dbListRec.Body.Bytes(), &dbListResp); err != nil {
		t.Fatalf("unmarshal dbList: %v", err)
	}
	if dbListResp.Data.TotalSizeBytes == nil || *dbListResp.Data.TotalSizeBytes != twoMiB {
		t.Fatalf("total_size_bytes = %v, want %d", dbListResp.Data.TotalSizeBytes, twoMiB)
	}
	for _, db := range dbListResp.Data.Databases {
		if db.SizeBytes == nil {
			t.Fatalf("expected non-nil size_bytes for %s", db.DBName)
		}
		if db.DBName == "dbsize01_app" && *db.SizeBytes != twoMiB {
			t.Fatalf("dbsize01_app size_bytes = %d, want %d", *db.SizeBytes, twoMiB)
		}
		if db.DBName == "dbsize01_empty" && *db.SizeBytes != 0 {
			t.Fatalf("dbsize01_empty size_bytes = %d, want 0", *db.SizeBytes)
		}
	}

	ovRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/overview", nil, userCookie)
	if ovRec.Code != http.StatusOK {
		t.Fatalf("overview = %d (%s)", ovRec.Code, ovRec.Body.String())
	}
	var ovResp struct {
		Data service.PanelOverview `json:"data"`
	}
	if err := json.Unmarshal(ovRec.Body.Bytes(), &ovResp); err != nil {
		t.Fatalf("unmarshal overview: %v", err)
	}
	if ovResp.Data.DatabaseUsedBytes == nil || *ovResp.Data.DatabaseUsedBytes != twoMiB ||
		ovResp.Data.DatabaseUsedMB == nil || *ovResp.Data.DatabaseUsedMB != 2 {
		t.Fatalf("unexpected overview DB usage: bytes=%v mb=%v", ovResp.Data.DatabaseUsedBytes, ovResp.Data.DatabaseUsedMB)
	}
	if ovResp.Data.DiskUsedBytes != 0 {
		t.Fatalf("disk_used_bytes should stay filesystem-only (0), got %d", ovResp.Data.DiskUsedBytes)
	}

	// Admin resources performs one batch call.
	spy.calls = nil
	resRec := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/resources", nil, adminCookie)
	if resRec.Code != http.StatusOK {
		t.Fatalf("admin resources = %d (%s)", resRec.Code, resRec.Body.String())
	}
	var resResp struct {
		Data service.AdminResources `json:"data"`
	}
	if err := json.Unmarshal(resRec.Body.Bytes(), &resResp); err != nil {
		t.Fatalf("unmarshal admin resources: %v", err)
	}
	if resResp.Data.TotalDatabaseBytes == nil || *resResp.Data.TotalDatabaseBytes != twoMiB {
		t.Fatalf("total_database_bytes = %v, want %d", resResp.Data.TotalDatabaseBytes, twoMiB)
	}
	if len(capturedNames) != 2 {
		t.Fatalf("expected 2 db names in batch query, got %v", capturedNames)
	}
	batchCalls := 0
	for _, call := range spy.calls {
		if call == "get_db_sizes" {
			batchCalls++
		}
	}
	if batchCalls != 1 {
		t.Fatalf("expected exactly 1 batch GetDatabaseSizes call, got %d", batchCalls)
	}

	// 3. Graceful degradation when executor returns error: all 3 endpoints stay 200 OK with null sizes.
	spy.onGetDatabaseSizes = func(_ []string) (map[string]int64, error) {
		return nil, errors.New("mariadb temporarily unreachable")
	}

	dbErrRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/databases", nil, userCookie)
	if dbErrRec.Code != http.StatusOK {
		t.Fatalf("list databases on error = %d (%s), want 200", dbErrRec.Code, dbErrRec.Body.String())
	}
	var dbErrResp struct {
		Data service.PanelDatabasesResponse `json:"data"`
	}
	if err := json.Unmarshal(dbErrRec.Body.Bytes(), &dbErrResp); err != nil {
		t.Fatalf("unmarshal dbErrResp: %v", err)
	}
	if dbErrResp.Data.TotalSizeBytes != nil {
		t.Fatalf("expected nil total_size_bytes on error, got %v", *dbErrResp.Data.TotalSizeBytes)
	}
	for _, db := range dbErrResp.Data.Databases {
		if db.SizeBytes != nil {
			t.Fatalf("expected nil size_bytes on error for %s, got %v", db.DBName, *db.SizeBytes)
		}
	}

	ovErrRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/overview", nil, userCookie)
	if ovErrRec.Code != http.StatusOK {
		t.Fatalf("overview on error = %d (%s), want 200", ovErrRec.Code, ovErrRec.Body.String())
	}
	var ovErrResp struct {
		Data service.PanelOverview `json:"data"`
	}
	if err := json.Unmarshal(ovErrRec.Body.Bytes(), &ovErrResp); err != nil {
		t.Fatalf("unmarshal ovErrResp: %v", err)
	}
	if ovErrResp.Data.DatabaseUsedBytes != nil || ovErrResp.Data.DatabaseUsedMB != nil {
		t.Fatalf("expected nil overview db sizes on error, got bytes=%v mb=%v", ovErrResp.Data.DatabaseUsedBytes, ovErrResp.Data.DatabaseUsedMB)
	}

	resErrRec := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/resources", nil, adminCookie)
	if resErrRec.Code != http.StatusOK {
		t.Fatalf("admin resources on error = %d (%s), want 200", resErrRec.Code, resErrRec.Body.String())
	}
	var resErrResp struct {
		Data service.AdminResources `json:"data"`
	}
	if err := json.Unmarshal(resErrRec.Body.Bytes(), &resErrResp); err != nil {
		t.Fatalf("unmarshal resErrResp: %v", err)
	}
	if resErrResp.Data.TotalDatabaseBytes != nil {
		t.Fatalf("expected nil total_database_bytes on error, got %v", *resErrResp.Data.TotalDatabaseBytes)
	}
	for _, db := range resErrResp.Data.Databases {
		if db.SizeBytes != nil {
			t.Fatalf("expected nil size_bytes on error for %s, got %v", db.DBName, *db.SizeBytes)
		}
	}
}

func TestUploadLimitSyncOnApproveAndPlanChange(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	spy := newSpyExecutor(t)
	env := newTestEnvWithExecutor(t, false, spy, WithRateLimits(50, 50, time.Minute))
	adminCookie := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	plans, err := env.store.ListActivePlans(ctx)
	if err != nil || len(plans) < 2 {
		t.Fatalf("expected at least 2 active plans, len=%d err=%v", len(plans), err)
	}
	plan1 := plans[0]
	plan2 := plans[1]
	// Ensure plan2 has a distinct max_upload_mb so sync is unmistakably verified.
	targetUpload := 45
	if plan1.MaxUploadMB == targetUpload {
		targetUpload = 55
	}
	if _, err := env.store.UpdatePlan(ctx, plan2.ID, store.PlanWrite{
		Name:         plan2.Name,
		PriceIDR:     plan2.PriceIDR,
		MaxDomains:   plan2.MaxDomains,
		MaxDatabases: plan2.MaxDatabases,
		DiskQuotaMB:  plan2.DiskQuotaMB,
		MaxUploadMB:  targetUpload,
		IsActive:     true,
	}); err != nil {
		t.Fatalf("update plan2: %v", err)
	}

	user := registerUser(t, env.server, "Sync User", "syncuser@example.test", plan1.ID)
	if _, err := env.store.MarkEmailVerified(ctx, user.ID); err != nil {
		t.Fatalf("MarkEmailVerified: %v", err)
	}
	invNum, err := env.store.GetUnpaidRegistrationInvoiceNumber(ctx, user.ID)
	if err != nil {
		t.Fatalf("GetUnpaidRegistrationInvoiceNumber: %v", err)
	}
	if invNum != "" {
		invs, listErr := env.store.ListUserInvoices(ctx, user.ID)
		if listErr != nil || len(invs) == 0 {
			t.Fatalf("ListUserInvoices err=%v len=%d", listErr, len(invs))
		}
		cancelRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/billing/invoices/"+strconv.FormatInt(invs[0].ID, 10)+"/cancel", map[string]string{}, adminCookie)
		if cancelRec.Code != http.StatusOK {
			t.Fatalf("cancel invoice = %d (%s)", cancelRec.Code, cancelRec.Body.String())
		}
	}

	spy.phpConfigCalls = nil
	appRec := doAPIRequest(t, env.server, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(user.ID, 10)+"/approve", map[string]string{}, adminCookie)
	if appRec.Code != http.StatusOK {
		t.Fatalf("approve user = %d (%s)", appRec.Code, appRec.Body.String())
	}
	wantApprove := "update_php:" + user.Username + ":off:128:30:" + strconv.Itoa(service.EffectiveMaxUploadMB(&plan1))
	if len(spy.phpConfigCalls) != 1 || spy.phpConfigCalls[0] != wantApprove {
		t.Fatalf("after approve phpConfigCalls = %v, want [%s]", spy.phpConfigCalls, wantApprove)
	}

	spy.phpConfigCalls = nil
	planRec := doAPIRequest(t, env.server, http.MethodPatch, "/api/admin/users/"+strconv.FormatInt(user.ID, 10)+"/plan", map[string]int64{"plan_id": plan2.ID}, adminCookie)
	if planRec.Code != http.StatusOK {
		t.Fatalf("update user plan = %d (%s)", planRec.Code, planRec.Body.String())
	}
	wantPlan := "update_php:" + user.Username + ":off:128:30:" + strconv.Itoa(targetUpload)
	if len(spy.phpConfigCalls) != 1 || spy.phpConfigCalls[0] != wantPlan {
		t.Fatalf("after plan change phpConfigCalls = %v, want [%s]", spy.phpConfigCalls, wantPlan)
	}
}
