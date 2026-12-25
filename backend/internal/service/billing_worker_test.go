package service

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/store"
)

type spyLifecycleMailer struct {
	reminders []string
	suspended []string
}

func (m *spyLifecycleMailer) SendVerifyEmail(context.Context, string, string, string) error {
	return nil
}
func (m *spyLifecycleMailer) SendPasswordReset(context.Context, string, string, string) error {
	return nil
}
func (m *spyLifecycleMailer) SendAccountApproved(context.Context, string, string, string, string, string) error {
	return nil
}
func (m *spyLifecycleMailer) SendAccountSuspended(context.Context, string, string) error {
	return nil
}
func (m *spyLifecycleMailer) SendAccountReactivated(context.Context, string, string, string) error {
	return nil
}
func (m *spyLifecycleMailer) SendPaymentConfirmed(context.Context, string, string, string, string, int, int, string, string) error {
	return nil
}
func (m *spyLifecycleMailer) SendExpiryReminder(_ context.Context, toEmail, _, _, _ string, _ int, _ string) error {
	m.reminders = append(m.reminders, toEmail)
	return nil
}
func (m *spyLifecycleMailer) SendAccountBillingSuspended(_ context.Context, toEmail, _, _, _ string) error {
	m.suspended = append(m.suspended, toEmail)
	return nil
}
func (m *spyLifecycleMailer) SendDiskQuotaWarning(context.Context, string, string, float64, int, int, string) error {
	return nil
}
func (m *spyLifecycleMailer) SendGitDeployFailed(context.Context, string, string, string, string, string, string, string) error {
	return nil
}

type failingSuspendExecutor struct {
	*executor.MockExecutor
	failUser string
	calls    []string
}

func (e *failingSuspendExecutor) SuspendUser(ctx context.Context, username string) error {
	e.calls = append(e.calls, username)
	if username == e.failUser {
		return errors.New("simulated lxc suspend failure")
	}
	return e.MockExecutor.SuspendUser(ctx, username)
}

func TestCalculateUpgradeBonusDays(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	exp15 := now.Add(15*24*time.Hour + 3*time.Hour).Format(time.RFC3339)
	rem, bonus := calculateUpgradeBonusDays(&exp15, now, 20000, 40000)
	if rem != 15 || bonus != 7 {
		t.Fatalf("got remaining=%d bonus=%d, want 15 and 7", rem, bonus)
	}

	expPast := now.Add(-2 * time.Hour).Format(time.RFC3339)
	remPast, bonusPast := calculateUpgradeBonusDays(&expPast, now, 20000, 40000)
	if remPast != 0 || bonusPast != 0 {
		t.Fatalf("past expiry got remaining=%d bonus=%d, want 0 and 0", remPast, bonusPast)
	}

	remNil, bonusNil := calculateUpgradeBonusDays(nil, now, 20000, 40000)
	if remNil != 0 || bonusNil != 0 {
		t.Fatalf("nil expiry got remaining=%d bonus=%d, want 0 and 0", remNil, bonusNil)
	}
}

func TestBillingServiceRunLifecycleSweep(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("store.Open() error = %v", err)
	}
	t.Cleanup(func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("close store: %v", closeErr)
		}
	})
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("st.Migrate() error = %v", err)
	}

	cfg := config.Config{
		AppBrandName:  "HostPanel",
		AppOrigin:     "http://localhost:5173",
		BaseDomain:    "example.my.id",
		DataDir:       t.TempDir(),
		AdminName:     "Administrator",
		AdminEmail:    "admin@example.test",
		AdminUsername: "admin",
		AdminPassword: "AdminPassword123!",
	}
	if err := st.Seed(ctx, cfg); err != nil {
		t.Fatalf("st.Seed() error = %v", err)
	}

	plans, err := st.ListActivePlans(ctx)
	if err != nil || len(plans) == 0 {
		t.Fatalf("ListActivePlans() err=%v len=%d", err, len(plans))
	}
	planID := plans[0].ID

	// Create 3 users:
	// 1) expiring in 5 days -> should get H-7 reminder once
	// 2) expired 1 hour ago -> should be auto-suspended
	// 3) active with expires_at IS NULL -> should be skipped
	createActiveUser := func(email, username string) store.User {
		u, err := st.CreateOnboardingUser(ctx, username, email, "hash")
		if err != nil {
			t.Fatalf("CreateOnboardingUser(%s) error = %v", email, err)
		}
		if _, err := st.MarkEmailVerified(ctx, u.ID); err != nil {
			t.Fatalf("MarkEmailVerified(%s) error = %v", email, err)
		}
		if _, err := st.CompleteOnboarding(ctx, u.ID, username, planID); err != nil {
			t.Fatalf("CompleteOnboarding(%s) error = %v", email, err)
		}
		if _, err := st.UpdateUserStatus(ctx, u.ID, store.UserStatusActive); err != nil {
			t.Fatalf("UpdateUserStatus(%s) error = %v", email, err)
		}
		return u
	}

	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	remExp := now.Add(5 * 24 * time.Hour).Format(time.RFC3339)
	pastExp := now.Add(-1 * time.Hour).Format(time.RFC3339)

	uRemind := createActiveUser("remind@example.test", "hp10001")
	uExpired := createActiveUser("expired@example.test", "hp10002")
	uNullExp := createActiveUser("nullexp@example.test", "hp10003")

	// Set expires_at directly via registration invoices for uRemind and uExpired.
	for _, item := range []struct {
		u   store.User
		inv string
		exp string
	}{
		{uRemind, "INV-2612-10001", remExp},
		{uExpired, "INV-2612-10002", pastExp},
	} {
		inv, err := st.CreateInvoice(ctx, store.InvoiceCreate{
			InvoiceNumber: item.inv,
			UserID:        item.u.ID,
			PlanID:        planID,
			Type:          store.InvoiceTypeRegistration,
			Months:        1,
			AmountIDR:     20000,
		})
		if err != nil {
			t.Fatalf("CreateInvoice(%s) error = %v", item.inv, err)
		}
		if _, _, err := st.ApproveInvoiceTx(ctx, store.ApproveInvoiceParams{
			InvoiceID:  inv.ID,
			UserID:     item.u.ID,
			ApprovedBy: 1,
			PaidAt:     now.Add(-30 * 24 * time.Hour).Format(time.RFC3339),
			ExpiresAt:  item.exp,
		}); err != nil {
			t.Fatalf("ApproveInvoiceTx(%s) error = %v", item.inv, err)
		}
	}

	mockExec, err := executor.NewMockExecutor(cfg)
	if err != nil {
		t.Fatalf("NewMockExecutor() error = %v", err)
	}
	mailSpy := &spyLifecycleMailer{}
	execSpy := &failingSuspendExecutor{MockExecutor: mockExec}
	svc := NewBillingService(st, execSpy, cfg, mailSpy, nil)
	svc.now = func() time.Time { return now }

	// If executor fails on hp10002, DB must NOT be marked suspended.
	execSpy.failUser = "hp10002"
	res1, err := svc.RunLifecycleSweep(ctx)
	if err != nil {
		t.Fatalf("RunLifecycleSweep(1) error = %v", err)
	}
	if res1.RemindersSent != 1 || res1.UsersSuspended != 0 {
		t.Fatalf("sweep 1 got %+v, want reminders=1 suspended=0", res1)
	}
	stillActive, err := st.GetUserByID(ctx, uExpired.ID)
	if err != nil || stillActive.Status != store.UserStatusActive {
		t.Fatalf("expected uExpired to stay active after executor failure, got %+v err=%v", stillActive, err)
	}

	// Second sweep with executor working: reminder must NOT re-send, expired user gets suspended.
	execSpy.failUser = ""
	res2, err := svc.RunLifecycleSweep(ctx)
	if err != nil {
		t.Fatalf("RunLifecycleSweep(2) error = %v", err)
	}
	if res2.RemindersSent != 0 || res2.UsersSuspended != 1 {
		t.Fatalf("sweep 2 got %+v, want reminders=0 suspended=1", res2)
	}
	if len(mailSpy.reminders) != 1 || mailSpy.reminders[0] != "remind@example.test" {
		t.Fatalf("unexpected reminders sent: %v", mailSpy.reminders)
	}
	if len(mailSpy.suspended) != 1 || mailSpy.suspended[0] != "expired@example.test" {
		t.Fatalf("unexpected suspension emails sent: %v", mailSpy.suspended)
	}

	suspendedUser, err := st.GetUserByID(ctx, uExpired.ID)
	if err != nil {
		t.Fatalf("GetUserByID(uExpired) error = %v", err)
	}
	if suspendedUser.Status != store.UserStatusSuspended || !suspendedUser.IsBillingSuspended() {
		t.Fatalf("expected billing suspension, got status=%s reason=%v", suspendedUser.Status, suspendedUser.SuspendReason)
	}
	if suspendedUser.TokenVersion != uExpired.TokenVersion+1 {
		t.Fatalf("expected token_version bumped from %d to %d, got %d", uExpired.TokenVersion, uExpired.TokenVersion+1, suspendedUser.TokenVersion)
	}

	// Audit log billing.auto_suspend recorded.
	logs, _, err := st.ListAuditLogsFiltered(ctx, store.AuditLogFilter{
		Query:    "billing.auto_suspend",
		Category: "admin",
		Limit:    10,
	})
	if err != nil || len(logs) != 1 {
		t.Fatalf("expected 1 billing.auto_suspend audit log, got %+v err=%v", logs, err)
	}

	// User with expires_at IS NULL and admin remain untouched & active.
	untouched, err := st.GetUserByID(ctx, uNullExp.ID)
	if err != nil || untouched.Status != store.UserStatusActive {
		t.Fatalf("expected uNullExp active, got %+v err=%v", untouched, err)
	}
	adminUser, err := st.GetUserByEmail(ctx, "admin@example.test")
	if err != nil || adminUser.Status != store.UserStatusActive {
		t.Fatalf("expected admin active, got %+v err=%v", adminUser, err)
	}
}
