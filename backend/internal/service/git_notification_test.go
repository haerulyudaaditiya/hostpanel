package service

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/store"
)

func TestSanitizeGitDeployErrorExcerpt(t *testing.T) {
	t.Parallel()

	raw := "fatal: unable to access 'https://x-access-token:ghs_secret12345@github.com/octocat/app.git/'\n" +
		"Authorization: Bearer abc.def.ghi\n" +
		"token=ghp_supersecret999 github_pat_11ABCDEF\n" +
		"x-access-token=plainsecret\n" +
		"ctrl:\x00\x07end"

	got := sanitizeGitDeployErrorExcerpt(raw)
	for _, leaked := range []string{"ghs_secret12345", "abc.def.ghi", "ghp_supersecret999", "github_pat_11ABCDEF", "plainsecret", "\x00", "\x07"} {
		if strings.Contains(got, leaked) {
			t.Fatalf("excerpt leaked secret/control %q: %q", leaked, got)
		}
	}
	if !strings.Contains(got, "https://[redacted]@github.com/octocat/app.git/") {
		t.Fatalf("expected redacted URL cred, got %q", got)
	}

	if empty := sanitizeGitDeployErrorExcerpt("   \r\n\t "); empty != "Deploy gagal tanpa rincian output." {
		t.Fatalf("empty excerpt = %q", empty)
	}

	long := strings.Repeat("a", 500)
	trunc := sanitizeGitDeployErrorExcerpt(long)
	if utf8.RuneCountInString(trunc) > gitErrorExcerptMaxChars || !strings.HasSuffix(trunc, "...") {
		t.Fatalf("long excerpt not truncated properly: len=%d suffix=%q", utf8.RuneCountInString(trunc), trunc[len(trunc)-5:])
	}
}

func TestGitDeployFailureEmailWebhookCooldownAndManualSuppression(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "gitmail.db"))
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
		Name:         "Starter",
		PriceIDR:     0,
		MaxDomains:   2,
		MaxDatabases: 2,
		DiskQuotaMB:  100,
		MaxUploadMB:  10,
		IsActive:     true,
	})
	if err != nil {
		t.Fatalf("CreatePlan: %v", err)
	}
	user, err := st.CreateOnboardingUser(ctx, "Alice", "alice@example.test", "hash")
	if err != nil {
		t.Fatalf("CreateOnboardingUser: %v", err)
	}
	if _, err := st.MarkEmailVerified(ctx, user.ID); err != nil {
		t.Fatalf("MarkEmailVerified: %v", err)
	}
	if _, err := st.CompleteOnboarding(ctx, user.ID, "alice01", plan.ID); err != nil {
		t.Fatalf("CompleteOnboarding: %v", err)
	}
	user, err = st.UpdateUserStatus(ctx, user.ID, store.UserStatusActive)
	if err != nil {
		t.Fatalf("UpdateUserStatus: %v", err)
	}
	domain, err := st.CreateDomain(ctx, user.ID, "app", "8.3")
	if err != nil {
		t.Fatalf("CreateDomain: %v", err)
	}
	gitCfg, err := st.UpsertDomainGitConfig(ctx, domain.ID, "octocat/app", "main", true, store.GitPostDeployNone, "")
	if err != nil {
		t.Fatalf("UpsertDomainGitConfig: %v", err)
	}

	cfg := config.Config{
		AppEnv:     config.EnvDev,
		AppOrigin:  "https://panel.example.test",
		BaseDomain: "example.test",
		DataDir:    t.TempDir(),
	}
	mockExec, err := executor.NewMockExecutor(cfg)
	if err != nil {
		t.Fatalf("NewMockExecutor: %v", err)
	}
	mockExec.SetGitDeployHook(func(_ context.Context, _ executor.GitDeployRequest) (executor.GitDeployResult, error) {
		return executor.GitDeployResult{
			Output: "fatal: could not read https://x-access-token:ghs_leak123@github.com/octocat/app.git",
		}, errors.New("exit status 128")
	})

	mail := &spyProactiveMailer{failEmails: map[string]error{}}
	now := time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)
	svc := NewPanelService(st, mockExec, cfg)
	svc.SetMailer(mail)
	svc.SetNow(func() time.Time { return now })

	// 1. Manual deploy failure -> NO email.
	if _, depErr := svc.runAndRecordGitDeploy(ctx, user, domain, gitCfg, "tok", store.GitDeployTriggerManual, "127.0.0.1"); depErr == nil {
		t.Fatal("expected deploy error")
	}
	if len(mail.gitFailCalls) != 0 {
		t.Fatalf("manual deploy must not send failure email, got %+v", mail.gitFailCalls)
	}

	// 2. Webhook deploy failure when mailer errors -> deploy log saved, last_fail_email_at stays empty.
	mail.failEmails[user.Email] = errors.New("smtp down")
	if _, depErr := svc.runAndRecordGitDeploy(ctx, user, domain, gitCfg, "tok", store.GitDeployTriggerWebhook, "127.0.0.1"); depErr == nil {
		t.Fatal("expected deploy error")
	}
	reloaded, err := st.GetDomainGitConfig(ctx, domain.ID)
	if err != nil || reloaded.LastFailEmailAt != "" {
		t.Fatalf("expected empty last_fail_email_at on mail error, got %+v err=%v", reloaded, err)
	}

	// 3. Webhook deploy failure succeeds sending email -> redacts secret, stamps last_fail_email_at.
	delete(mail.failEmails, user.Email)
	if _, depErr := svc.runAndRecordGitDeploy(ctx, user, domain, reloaded, "tok", store.GitDeployTriggerWebhook, "127.0.0.1"); depErr == nil {
		t.Fatal("expected deploy error")
	}
	if len(mail.gitFailCalls) != 1 {
		t.Fatalf("expected 1 git failure email, got %d", len(mail.gitFailCalls))
	}
	call := mail.gitFailCalls[0]
	if call.fullDomain != "app.example.test" || !strings.Contains(call.deployURL, "/panel/domains/") || strings.Contains(call.excerpt, "ghs_leak123") {
		t.Fatalf("unexpected git failure email payload: %+v", call)
	}

	// 4. Second webhook failure within 30 minutes -> suppressed.
	now = now.Add(15 * time.Minute)
	if _, depErr := svc.runAndRecordGitDeploy(ctx, user, domain, reloaded, "tok", store.GitDeployTriggerWebhook, "127.0.0.1"); depErr == nil {
		t.Fatal("expected deploy error")
	}
	if len(mail.gitFailCalls) != 1 {
		t.Fatalf("expected cooldown suppression within 30m, got %d emails", len(mail.gitFailCalls))
	}

	// 5. After 31 minutes -> sends again.
	now = now.Add(16 * time.Minute)
	if _, depErr := svc.runAndRecordGitDeploy(ctx, user, domain, reloaded, "tok", store.GitDeployTriggerWebhook, "127.0.0.1"); depErr == nil {
		t.Fatal("expected deploy error")
	}
	if len(mail.gitFailCalls) != 2 {
		t.Fatalf("expected re-send after 30m cooldown, got %d emails", len(mail.gitFailCalls))
	}
}
