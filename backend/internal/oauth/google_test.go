package oauth

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"hostpanel/internal/config"
)

func TestGoogleClientAuthURLAndExchange(t *testing.T) {
	t.Parallel()

	tokenSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			t.Errorf("parse form: %v", err)
		}
		if r.PostForm.Get("code") != "auth-code-123" || r.PostForm.Get("code_verifier") != "verifier-abc" {
			t.Errorf("unexpected token form: %v", r.PostForm)
		}
		if _, err := w.Write([]byte(`{"access_token":"tok-xyz","token_type":"Bearer"}`)); err != nil {
			t.Errorf("write token response: %v", err)
		}
	}))
	defer tokenSrv.Close()

	userInfoSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok-xyz" {
			t.Errorf("unexpected auth header: %q", r.Header.Get("Authorization"))
		}
		if _, err := w.Write([]byte(`{"sub":"google-sub-1","email":"Alice@Example.Test","email_verified":true,"name":"Alice"}`)); err != nil {
			t.Errorf("write userinfo response: %v", err)
		}
	}))
	defer userInfoSrv.Close()

	cfg := config.Config{
		GoogleClientID:     "client-id",
		GoogleClientSecret: "client-secret",
		GoogleRedirectURL:  "http://localhost:5173/api/auth/google/callback",
	}
	client := NewGoogleClientWithEndpoints(cfg, Endpoints{
		AuthURL:     "https://accounts.example.test/auth",
		TokenURL:    tokenSrv.URL,
		UserInfoURL: userInfoSrv.URL,
	})
	if !client.Enabled() {
		t.Fatal("expected GoogleClient enabled")
	}

	authURL := client.AuthURL("state-1", PKCEChallengeS256("verifier-abc"))
	if !strings.Contains(authURL, "code_challenge_method=S256") || !strings.Contains(authURL, "state=state-1") {
		t.Fatalf("unexpected AuthURL: %s", authURL)
	}

	u, err := client.ExchangeAndFetchUser(context.Background(), "auth-code-123", "verifier-abc")
	if err != nil {
		t.Fatalf("ExchangeAndFetchUser() error = %v", err)
	}
	if u.Sub != "google-sub-1" || u.Email != "alice@example.test" || !u.EmailVerified || u.Name != "Alice" {
		t.Fatalf("unexpected GoogleUser: %+v", u)
	}
}
