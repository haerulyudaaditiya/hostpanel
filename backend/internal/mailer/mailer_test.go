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
	if !strings.Contains(payloads[0].Text, "bob01") || !strings.Contains(payloads[0].Text, "Starter") {
		t.Fatalf("approved text missing username or plan: %s", payloads[0].Text)
	}
	if !strings.Contains(payloads[2].Text, "https://panel.example.test/login") {
		t.Fatalf("reactivated text missing login URL: %s", payloads[2].Text)
	}
}
