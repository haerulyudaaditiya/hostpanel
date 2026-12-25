package mailer

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestResendMailerSuccessAndEscape(t *testing.T) {
	t.Parallel()

	var gotAuth string
	var gotPayload resendPayload
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/emails" || r.Method != http.MethodPost {
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
		}
		gotAuth = r.Header.Get("Authorization")
		if err := json.NewDecoder(r.Body).Decode(&gotPayload); err != nil {
			t.Errorf("decode payload: %v", err)
		}
		w.WriteHeader(http.StatusOK)
		if _, err := w.Write([]byte(`{"id":"email_123"}`)); err != nil {
			t.Errorf("write resend response: %v", err)
		}
	}))
	defer srv.Close()

	m := NewResendMailer("re_test_key", "HostPanel <no-reply@example.test>", "HostPanel", srv.URL)
	err := m.SendVerifyEmail(context.Background(), "alice@example.test", `<script>Alice</script>`, "https://panel.example.test/verify-email?token=abc")
	if err != nil {
		t.Fatalf("SendVerifyEmail() error = %v", err)
	}
	if gotAuth != "Bearer re_test_key" {
		t.Fatalf("Authorization = %q, want Bearer re_test_key", gotAuth)
	}
	if len(gotPayload.To) != 1 || gotPayload.To[0] != "alice@example.test" {
		t.Fatalf("unexpected recipients: %v", gotPayload.To)
	}
	if strings.Contains(gotPayload.HTML, "<script>") {
		t.Fatalf("HTML must escape user name, got %s", gotPayload.HTML)
	}
	if !strings.Contains(gotPayload.Text, "https://panel.example.test/verify-email?token=abc") {
		t.Fatalf("text body missing verify URL: %s", gotPayload.Text)
	}
}

func TestResendMailerNon2xx(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnprocessableEntity)
		if _, err := w.Write([]byte(`{"message":"bad from address"}`)); err != nil {
			t.Errorf("write resend error: %v", err)
		}
	}))
	defer srv.Close()

	m := NewResendMailer("re_test_key", "bad", "HostPanel", srv.URL)
	if err := m.SendPasswordReset(context.Background(), "bob@example.test", "Bob", "https://panel.example.test/reset?token=xyz"); err == nil {
		t.Fatal("expected error on 422 response")
	}
}

func TestDevLogMailerNoError(t *testing.T) {
	t.Parallel()
	m := NewDevLogMailer("HostPanel")
	if err := m.SendVerifyEmail(context.Background(), "a@example.test", "Alice", "https://example.test/v"); err != nil {
		t.Fatalf("SendVerifyEmail() error = %v", err)
	}
	if err := m.SendPasswordReset(context.Background(), "a@example.test", "Alice", "https://example.test/r"); err != nil {
		t.Fatalf("SendPasswordReset() error = %v", err)
	}
	if err := m.SendAccountApproved(context.Background(), "a@example.test", "Alice", "alice01", "Starter", "https://example.test/login"); err != nil {
		t.Fatalf("SendAccountApproved() error = %v", err)
	}
	if err := m.SendAccountSuspended(context.Background(), "a@example.test", "Alice"); err != nil {
		t.Fatalf("SendAccountSuspended() error = %v", err)
	}
	if err := m.SendAccountReactivated(context.Background(), "a@example.test", "Alice", "https://example.test/login"); err != nil {
		t.Fatalf("SendAccountReactivated() error = %v", err)
	}
	if err := m.SendPaymentConfirmed(context.Background(), "a@example.test", "Alice", "INV-2612-12345", "Starter Mahasiswa", 3, 60000, "2027-03-20T00:00:00Z", "https://example.test/panel/billing"); err != nil {
		t.Fatalf("SendPaymentConfirmed() error = %v", err)
	}
	if err := m.SendExpiryReminder(context.Background(), "a@example.test", "Alice", "Starter Mahasiswa", "2027-03-20T00:00:00Z", 5, "https://example.test/panel/billing"); err != nil {
		t.Fatalf("SendExpiryReminder() error = %v", err)
	}
	if err := m.SendAccountBillingSuspended(context.Background(), "a@example.test", "Alice", "Starter Mahasiswa", "https://example.test/panel/billing"); err != nil {
		t.Fatalf("SendAccountBillingSuspended() error = %v", err)
	}
	if err := m.SendDiskQuotaWarning(context.Background(), "a@example.test", "Alice", 88.5, 100, 89, "https://example.test/panel/files"); err != nil {
		t.Fatalf("SendDiskQuotaWarning() error = %v", err)
	}
	if err := m.SendGitDeployFailed(context.Background(), "a@example.test", "Alice", "app.example.test", "octocat/app", "main", "fatal: remote error", "https://example.test/panel/domains/1?tab=git"); err != nil {
		t.Fatalf("SendGitDeployFailed() error = %v", err)
	}
}

func TestResendMailerAdminStatusTemplatesEscape(t *testing.T) {
	t.Parallel()

	var payloads []resendPayload
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var p resendPayload
		if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
			t.Errorf("decode payload: %v", err)
		}
		payloads = append(payloads, p)
		w.WriteHeader(http.StatusOK)
		if _, err := w.Write([]byte(`{"id":"ok"}`)); err != nil {
			t.Errorf("write response: %v", err)
		}
	}))
	defer srv.Close()

	m := NewResendMailer("re_test", "HostPanel <no-reply@example.test>", "HostPanel", srv.URL)
	ctx := context.Background()
	if err := m.SendAccountApproved(ctx, "u@example.test", "<b>Bob</b>", "bob01", "Starter", "https://panel.example.test/login"); err != nil {
		t.Fatalf("SendAccountApproved() error = %v", err)
	}
	if err := m.SendAccountSuspended(ctx, "u@example.test", "<b>Bob</b>"); err != nil {
		t.Fatalf("SendAccountSuspended() error = %v", err)
	}
	if err := m.SendAccountReactivated(ctx, "u@example.test", "<b>Bob</b>", "https://panel.example.test/login"); err != nil {
		t.Fatalf("SendAccountReactivated() error = %v", err)
	}

	if len(payloads) != 3 {
		t.Fatalf("got %d payloads, want 3", len(payloads))
	}
	for i, p := range payloads {
		if strings.Contains(p.HTML, "<b>Bob</b>") {
			t.Fatalf("payload %d HTML did not escape name: %s", i, p.HTML)
		}
	}
	if !strings.Contains(payloads[0].Text, "bob01") || !strings.Contains(payloads[0].Text, "Starter") || !strings.Contains(payloads[0].Text, "Pengaturan") {
		t.Fatalf("approved text missing username, plan, or Pengaturan SFTP hint: %s", payloads[0].Text)
	}
	if !strings.Contains(payloads[2].Text, "https://panel.example.test/login") {
		t.Fatalf("reactivated text missing login URL: %s", payloads[2].Text)
	}
}

func TestResendMailerAllTemplatesFormatAndInvariants(t *testing.T) {
	t.Parallel()

	var payloads []resendPayload
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var p resendPayload
		if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
			t.Errorf("decode payload: %v", err)
		}
		payloads = append(payloads, p)
		w.WriteHeader(http.StatusOK)
		if _, err := w.Write([]byte(`{"id":"ok"}`)); err != nil {
			t.Errorf("write response: %v", err)
		}
	}))
	defer srv.Close()

	m := NewResendMailer("re_test", "HostPanel <no-reply@example.test>", `<HostPanel>`, srv.URL)
	ctx := context.Background()

	if err := m.SendVerifyEmail(ctx, "u@example.test", `" onclick="alert(1)`, "https://hostp.my.id/verify-email?token=v123"); err != nil {
		t.Fatalf("SendVerifyEmail() error = %v", err)
	}
	if err := m.SendPasswordReset(ctx, "u@example.test", "Siti", "https://hostp.my.id/reset-password?token=r456"); err != nil {
		t.Fatalf("SendPasswordReset() error = %v", err)
	}
	if err := m.SendAccountApproved(ctx, "u@example.test", "Siti", "<siti01>", "Starter & Pro", "https://hostp.my.id/login"); err != nil {
		t.Fatalf("SendAccountApproved() error = %v", err)
	}
	if err := m.SendAccountSuspended(ctx, "u@example.test", "Siti"); err != nil {
		t.Fatalf("SendAccountSuspended() error = %v", err)
	}
	if err := m.SendAccountReactivated(ctx, "u@example.test", "Siti", "https://hostp.my.id/login"); err != nil {
		t.Fatalf("SendAccountReactivated() error = %v", err)
	}
	if err := m.SendPaymentConfirmed(ctx, "u@example.test", "<Siti>", "INV-2612-54321", "Starter & Pro", 3, 60000, "2027-03-20T00:00:00Z", "https://hostp.my.id/panel/billing"); err != nil {
		t.Fatalf("SendPaymentConfirmed() error = %v", err)
	}
	if err := m.SendExpiryReminder(ctx, "u@example.test", "<Siti>", "Starter & Pro", "2027-03-20T00:00:00Z", 6, "https://hostp.my.id/panel/billing"); err != nil {
		t.Fatalf("SendExpiryReminder() error = %v", err)
	}
	if err := m.SendAccountBillingSuspended(ctx, "u@example.test", "<Siti>", "Starter & Pro", "https://hostp.my.id/panel/billing"); err != nil {
		t.Fatalf("SendAccountBillingSuspended() error = %v", err)
	}

	if len(payloads) != 8 {
		t.Fatalf("got %d payloads, want 8", len(payloads))
	}

	for i, p := range payloads {
		lowerHTML := strings.ToLower(p.HTML)
		if strings.Contains(lowerHTML, "<img") {
			t.Fatalf("payload %d HTML must not contain <img> tags", i)
		}
		if strings.Contains(p.HTML, "ZgotmplZ") {
			t.Fatalf("payload %d HTML contains ZgotmplZ", i)
		}
		if strings.Contains(p.HTML, "—") || strings.Contains(p.Text, "—") {
			t.Fatalf("payload %d contains forbidden em dash", i)
		}
		if strings.Contains(p.HTML, "<HostPanel>") {
			t.Fatalf("payload %d HTML did not escape brand name", i)
		}
	}

	if !strings.Contains(payloads[0].HTML, "24 jam") || !strings.Contains(payloads[0].Text, "24 jam") {
		t.Fatalf("verify email missing 24 jam expiry note")
	}
	if strings.Contains(payloads[0].HTML, `" onclick="alert(1)`) {
		t.Fatalf("verify email HTML did not escape attribute quote in name")
	}
	if !strings.Contains(payloads[1].HTML, "30 menit") || !strings.Contains(payloads[1].Text, "30 menit") {
		t.Fatalf("password reset missing 30 menit expiry note")
	}
	if strings.Contains(payloads[2].HTML, "<siti01>") || !strings.Contains(payloads[2].HTML, "Starter &amp; Pro") {
		t.Fatalf("account approved HTML escaping check failed: %s", payloads[2].HTML)
	}
	if !strings.Contains(payloads[2].Text, "<siti01>") || !strings.Contains(payloads[2].Text, "Starter & Pro") {
		t.Fatalf("account approved text missing fields: %s", payloads[2].Text)
	}
	if !strings.Contains(payloads[3].HTML, "Ditangguhkan sementara") || !strings.Contains(payloads[3].Text, "Ditangguhkan sementara") {
		t.Fatalf("account suspended missing status callout")
	}
	if !strings.Contains(payloads[4].HTML, "Aktif kembali") || !strings.Contains(payloads[4].Text, "https://hostp.my.id/login") {
		t.Fatalf("account reactivated missing expected content")
	}
}

func TestResendMailerProactiveNotifications(t *testing.T) {
	t.Parallel()

	var payloads []resendPayload
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var p resendPayload
		if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
			t.Errorf("decode payload: %v", err)
		}
		payloads = append(payloads, p)
		w.WriteHeader(http.StatusOK)
		if _, err := w.Write([]byte(`{"id":"ok"}`)); err != nil {
			t.Errorf("write response: %v", err)
		}
	}))
	defer srv.Close()

	m := NewResendMailer("re_test", "HostPanel <no-reply@example.test>", "HostPanel", srv.URL)
	ctx := context.Background()

	if err := m.SendDiskQuotaWarning(ctx, "u@example.test", "Budi", 87.5, 100, 88, "https://hostp.my.id/panel/files"); err != nil {
		t.Fatalf("SendDiskQuotaWarning() error = %v", err)
	}
	rawExcerpt := `error: <script>alert("xss")</script> 'bad'`
	if err := m.SendGitDeployFailed(ctx, "u@example.test", "Budi", "app.hostp.my.id", "octocat/app", "main", rawExcerpt, "https://hostp.my.id/panel/domains/7?tab=git"); err != nil {
		t.Fatalf("SendGitDeployFailed() error = %v", err)
	}
	if len(payloads) != 2 {
		t.Fatalf("got %d payloads, want 2", len(payloads))
	}

	disk := payloads[0]
	if !strings.Contains(disk.HTML, "87.5 MB / 100 MB (88%)") || !strings.Contains(disk.HTML, "https://hostp.my.id/panel/files") {
		t.Fatalf("disk warning HTML missing expected usage or URL: %s", disk.HTML)
	}
	if !strings.Contains(disk.Text, "87.5 MB / 100 MB (88%)") || !strings.Contains(disk.Text, "https://hostp.my.id/panel/files") {
		t.Fatalf("disk warning text missing expected usage or URL: %s", disk.Text)
	}

	git := payloads[1]
	if strings.Contains(git.HTML, "<script>") {
		t.Fatalf("git deploy failed HTML did not escape script tag: %s", git.HTML)
	}
	if !strings.Contains(git.HTML, "app.hostp.my.id") || !strings.Contains(git.HTML, "octocat/app") || !strings.Contains(git.HTML, "https://hostp.my.id/panel/domains/7?tab=git") {
		t.Fatalf("git deploy failed HTML missing expected fields: %s", git.HTML)
	}
	if !strings.Contains(git.Text, "app.hostp.my.id") || !strings.Contains(git.Text, "octocat/app") || !strings.Contains(git.Text, "main") {
		t.Fatalf("git deploy failed text missing expected fields: %s", git.Text)
	}
	for i, p := range payloads {
		if strings.Contains(p.HTML, "ZgotmplZ") || strings.Contains(p.HTML, "—") || strings.Contains(p.Text, "—") {
			t.Fatalf("payload %d violated template invariants", i)
		}
	}
}
