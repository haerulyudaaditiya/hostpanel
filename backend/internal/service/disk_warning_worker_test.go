package service

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/store"
)

type diskWarnCall struct {
	email   string
	usedPct int
}

type gitFailCall struct {
	email      string
	fullDomain string
	excerpt    string
	deployURL  string
}

type spyProactiveMailer struct {
	spyLifecycleMailer
	diskCalls    []diskWarnCall
	gitFailCalls []gitFailCall
	failEmails   map[string]error
}

func (m *spyProactiveMailer) SendDiskQuotaWarning(_ context.Context, toEmail, _ string, _ float64, _ int, usedPct int, _ string) error {
	if m.failEmails != nil {
		if err := m.failEmails[toEmail]; err != nil {
			return err
		}
	}
	m.diskCalls = append(m.diskCalls, diskWarnCall{email: toEmail, usedPct: usedPct})
	return nil
}

func (m *spyProactiveMailer) SendGitDeployFailed(_ context.Context, toEmail, _, fullDomain, _, _, errorExcerpt, deployURL string) error {
	if m.failEmails != nil {
		if err := m.failEmails[toEmail]; err != nil {
			return err
		}
	}
	m.gitFailCalls = append(m.gitFailCalls, gitFailCall{
		email:      toEmail,
		fullDomain: fullDomain,
		excerpt:    errorExcerpt,
		deployURL:  deployURL,
	})
	return nil
}

func writeUserDiskFile(t *testing.T, dataDir, username string, sizeBytes int64) {
	t.Helper()
	dir := filepath.Join(dataDir, username, "public_html")
	if err := os.MkdirAll(dir, 0o750); err != nil {
		t.Fatalf("mkdir %s: %v", dir, err)
	}
	f, err := os.Create(filepath.Join(dir, "blob.bin"))
	if err != nil {
		t.Fatalf("create blob: %v", err)
	}
	if sizeBytes > 0 {
		if err := f.Truncate(sizeBytes); err != nil {
			if closeErr := f.Close(); closeErr != nil {
				t.Errorf("close blob after truncate failure: %v", closeErr)
			}
			t.Fatalf("truncate blob: %v", err)
		}
	}
	if err := f.Close(); err != nil {
		t.Fatalf("close blob: %v", err)
	}
}

func TestRunDiskWarningSweepHysteresisAndCooldown(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "diskwarn.db"))
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("Close: %v", closeErr)
		}
	}()
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate: %v", err)
	}

	plan, err := st.CreatePlan(ctx, store.PlanWrite{
		Name:         "Tiny10MB",
		PriceIDR:     0,
		MaxDomains:   2,
		MaxDatabases: 2,
		DiskQuotaMB:  10,
		MaxUploadMB:  5,
		IsActive:     true,
	})
	if err != nil {
		t.Fatalf("CreatePlan: %v", err)
	}

	createActive := func(name, username, email string) store.User {
		u, err := st.CreateOnboardingUser(ctx, name, email, "hash")
		if err != nil {
			t.Fatalf("CreateOnboardingUser %s: %v", username, err)
		}
		if _, err := st.MarkEmailVerified(ctx, u.ID); err != nil {
			t.Fatalf("MarkEmailVerified %s: %v", username, err)
		}
		if _, err := st.CompleteOnboarding(ctx, u.ID, username, plan.ID); err != nil {
			t.Fatalf("CompleteOnboarding %s: %v", username, err)
		}
		u, err = st.UpdateUserStatus(ctx, u.ID, store.UserStatusActive)
		if err != nil {
			t.Fatalf("UpdateUserStatus %s: %v", username, err)
		}
		return u
	}

	alice := createActive("Alice", "alice01", "alice@example.test")
	bob := createActive("Bob", "bob01", "bob@example.test")

	dataDir := t.TempDir()
	cfg := config.Config{
		AppEnv:     config.EnvDev,
		AppOrigin:  "https://panel.example.test",
		BaseDomain: "example.test",
		DataDir:    dataDir,
	}
	mockExec, err := executor.NewMockExecutor(cfg)
	if err != nil {
		t.Fatalf("NewMockExecutor: %v", err)
	}
	mail := &spyProactiveMailer{
		failEmails: map[string]error{},
	}

	now := time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC)
	svc := NewPanelService(st, mockExec, cfg)
	svc.SetMailer(mail)
	svc.SetNow(func() time.Time { return now })

	const mb = int64(1024 * 1024)

	// 1. Below 85% -> no email.
	writeUserDiskFile(t, dataDir, alice.Username, 8*mb)
	writeUserDiskFile(t, dataDir, bob.Username, 8*mb)
	res, err := svc.RunDiskWarningSweep(ctx)
	if err != nil || res.WarningsSent != 0 || len(mail.diskCalls) != 0 {
		t.Fatalf("sweep <85%% = %+v calls=%+v err=%v", res, mail.diskCalls, err)
	}

	// 2. Alice hits 86%, Bob hits 90% but Bob's email fails -> Alice stamped, Bob skipped cleanly.
	writeUserDiskFile(t, dataDir, alice.Username, 86*mb/10)
	writeUserDiskFile(t, dataDir, bob.Username, 9*mb)
	mail.failEmails[bob.Email] = errors.New("resend 500")

	res, err = svc.RunDiskWarningSweep(ctx)
	if err != nil || res.WarningsSent != 1 || len(mail.diskCalls) != 1 || mail.diskCalls[0].email != alice.Email {
		t.Fatalf("sweep >=85%% = %+v calls=%+v err=%v", res, mail.diskCalls, err)
	}

	auditLogs, _, err := st.ListAuditLogsFiltered(ctx, store.AuditLogFilter{Query: "notification.disk_quota_warning", Limit: 10})
	if err != nil || len(auditLogs) != 1 {
		t.Fatalf("expected 1 notification.disk_quota_warning audit log, got %+v err=%v", auditLogs, err)
	}

	// 3. Second sweep within 7 days -> Alice suppressed; Bob retried now that mail recovers.
	delete(mail.failEmails, bob.Email)
	now = now.Add(24 * time.Hour)
	res, err = svc.RunDiskWarningSweep(ctx)
	if err != nil || res.WarningsSent != 1 || len(mail.diskCalls) != 2 || mail.diskCalls[1].email != bob.Email {
		t.Fatalf("sweep cooldown = %+v calls=%+v err=%v", res, mail.diskCalls, err)
	}

	// 4. Alice drops into 80%-84% band -> stamp NOT cleared.
	writeUserDiskFile(t, dataDir, alice.Username, 82*mb/10)
	res, err = svc.RunDiskWarningSweep(ctx)
	if err != nil || res.FlagsCleared != 0 {
		t.Fatalf("sweep 82%% cleared=%d err=%v, want 0", res.FlagsCleared, err)
	}

	// 5. Alice drops below 80% -> stamp cleared; subsequent spike >=85% sends again immediately.
	writeUserDiskFile(t, dataDir, alice.Username, 75*mb/10)
	res, err = svc.RunDiskWarningSweep(ctx)
	if err != nil || res.FlagsCleared != 1 {
		t.Fatalf("sweep 75%% cleared=%d err=%v, want 1", res.FlagsCleared, err)
	}

	writeUserDiskFile(t, dataDir, alice.Username, 9*mb)
	res, err = svc.RunDiskWarningSweep(ctx)
	if err != nil || res.WarningsSent != 1 || len(mail.diskCalls) != 3 || mail.diskCalls[2].email != alice.Email {
		t.Fatalf("sweep after hysteresis reset = %+v calls=%+v err=%v", res, mail.diskCalls, err)
	}

	// 6. After 7 full days, Alice receives reminder again even without dropping <80%.
	now = now.Add(7*24*time.Hour + time.Minute)
	res, err = svc.RunDiskWarningSweep(ctx)
	if err != nil || res.WarningsSent != 2 {
		t.Fatalf("sweep after 7d cooldown = %+v err=%v, want 2", res, err)
	}
}
