package turnstile

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCloudflareVerifierSuccessAndFailure(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			t.Errorf("parse form: %v", err)
		}
		if r.PostForm.Get("secret") != "sec-key" {
			t.Errorf("secret = %q, want sec-key", r.PostForm.Get("secret"))
		}
		if r.PostForm.Get("response") == "good-token" {
			if _, err := w.Write([]byte(`{"success":true}`)); err != nil {
				t.Errorf("write turnstile ok: %v", err)
			}
			return
		}
		if _, err := w.Write([]byte(`{"success":false,"error-codes":["invalid-input-response"]}`)); err != nil {
			t.Errorf("write turnstile fail: %v", err)
		}
	}))
	defer srv.Close()

	v := NewCloudflareVerifier("sec-key", srv.URL)
	if err := v.Verify(context.Background(), "good-token", "203.0.113.1"); err != nil {
		t.Fatalf("Verify(good-token) error = %v", err)
	}
	if err := v.Verify(context.Background(), "bad-token", "203.0.113.1"); !errors.Is(err, ErrVerificationFailed) {
		t.Fatalf("Verify(bad-token) = %v, want ErrVerificationFailed", err)
	}
	if err := v.Verify(context.Background(), "", "203.0.113.1"); !errors.Is(err, ErrVerificationFailed) {
		t.Fatalf("Verify(empty) = %v, want ErrVerificationFailed", err)
	}
}

func TestNoopVerifier(t *testing.T) {
	t.Parallel()
	var v NoopVerifier
	if err := v.Verify(context.Background(), "", ""); err != nil {
		t.Fatalf("NoopVerifier.Verify() error = %v", err)
	}
}
