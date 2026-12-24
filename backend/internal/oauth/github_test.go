package oauth

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"hostpanel/internal/config"
)

func TestGitHubClientAuthURLAndPrimaryEmail(t *testing.T) {
	t.Parallel()

	tokenSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Accept") != "application/json" {
			t.Errorf("unexpected Accept header: %q", r.Header.Get("Accept"))
		}
		if err := r.ParseForm(); err != nil {
			t.Errorf("parse form: %v", err)
		}
		if r.PostForm.Get("code") != "gh-code-1" || r.PostForm.Get("client_id") != "gh-id" {
			t.Errorf("unexpected form values: %v", r.PostForm)
		}
		if _, err := w.Write([]byte(`{"access_token":"gho_secret_token","scope":"read:user,user:email,repo","token_type":"bearer"}`)); err != nil {
			t.Errorf("write token response: %v", err)
		}
	}))
	defer tokenSrv.Close()

	userSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer gho_secret_token" {
			t.Errorf("unexpected Authorization header: %q", r.Header.Get("Authorization"))
		}
		if r.Header.Get("User-Agent") != "HostPanel" {
			t.Errorf("unexpected User-Agent header: %q", r.Header.Get("User-Agent"))
		}
		if _, err := w.Write([]byte(`{"id":987654321,"login":"octocat","name":"The Octocat"}`)); err != nil {
			t.Errorf("write user response: %v", err)
		}
	}))
	defer userSrv.Close()

	emailsSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, err := w.Write([]byte(`[
			{"email":"secondary@example.test","primary":false,"verified":true},
			{"email":"Primary@Example.Test","primary":true,"verified":true}
		]`)); err != nil {
			t.Errorf("write emails response: %v", err)
		}
	}))
	defer emailsSrv.Close()

	cfg := config.Config{
		GitHubClientID:     "gh-id",
		GitHubClientSecret: "gh-secret",
		GitHubRedirectURL:  "http://localhost:5173/api/auth/github/callback",
	}
	client := NewGitHubClientWithEndpoints(cfg, GitHubEndpoints{
		AuthURL:   "https://github.example.test/login/oauth/authorize",
		TokenURL:  tokenSrv.URL,
		UserURL:   userSrv.URL,
		EmailsURL: emailsSrv.URL,
	})
	if !client.Enabled() {
		t.Fatal("expected GitHubClient enabled")
	}

	authURL := client.AuthURL("state-abc")
	if !strings.Contains(authURL, "scope=read%3Auser+user%3Aemail") || strings.Contains(authURL, "+repo") || !strings.Contains(authURL, "state=state-abc") {
		t.Fatalf("unexpected AuthURL: %s", authURL)
	}

	u, err := client.ExchangeAndFetchUser(context.Background(), "gh-code-1")
	if err != nil {
		t.Fatalf("ExchangeAndFetchUser() error = %v", err)
	}
	if u.ID != "987654321" || u.Username != "octocat" || u.Name != "The Octocat" {
		t.Fatalf("unexpected GitHubUser identity: %+v", u)
	}
	if u.Email != "primary@example.test" || !u.EmailVerified {
		t.Fatalf("unexpected GitHubUser email: %+v", u)
	}
	if u.AccessToken != "gho_secret_token" || u.Scope != "read:user,user:email,repo" {
		t.Fatalf("unexpected GitHubUser token/scope: %+v", u)
	}
}

func TestGitHubClientEmailSelectionAndErrors(t *testing.T) {
	t.Parallel()

	t.Run("fallback to verified non-primary email", func(t *testing.T) {
		t.Parallel()
		tokenSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if _, err := w.Write([]byte(`{"access_token":"tok-1","scope":"read:user user:email"}`)); err != nil {
				t.Errorf("write token: %v", err)
			}
		}))
		defer tokenSrv.Close()
		userSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if _, err := w.Write([]byte(`{"id":42,"login":"dev"}`)); err != nil {
				t.Errorf("write user: %v", err)
			}
		}))
		defer userSrv.Close()
		emailsSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if _, err := w.Write([]byte(`[
				{"email":"unverified@example.test","primary":true,"verified":false},
				{"email":"Backup@Example.Test","primary":false,"verified":true}
			]`)); err != nil {
				t.Errorf("write emails: %v", err)
			}
		}))
		defer emailsSrv.Close()

		c := NewGitHubClientWithEndpoints(config.Config{
			GitHubClientID:     "id",
			GitHubClientSecret: "sec",
			GitHubRedirectURL:  "http://localhost/cb",
		}, GitHubEndpoints{TokenURL: tokenSrv.URL, UserURL: userSrv.URL, EmailsURL: emailsSrv.URL})

		u, err := c.ExchangeAndFetchUser(context.Background(), "code")
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if u.Email != "backup@example.test" || !u.EmailVerified {
			t.Fatalf("expected backup verified email, got %+v", u)
		}
	})

	t.Run("only unverified emails returns unverified", func(t *testing.T) {
		t.Parallel()
		tokenSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if _, err := w.Write([]byte(`{"access_token":"tok-2","scope":"read:user user:email"}`)); err != nil {
				t.Errorf("write token: %v", err)
			}
		}))
		defer tokenSrv.Close()
		userSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if _, err := w.Write([]byte(`{"id":43,"login":"dev2"}`)); err != nil {
				t.Errorf("write user: %v", err)
			}
		}))
		defer userSrv.Close()
		emailsSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if _, err := w.Write([]byte(`[{"email":"bad@example.test","primary":true,"verified":false}]`)); err != nil {
				t.Errorf("write emails: %v", err)
			}
		}))
		defer emailsSrv.Close()

		c := NewGitHubClientWithEndpoints(config.Config{
			GitHubClientID:     "id",
			GitHubClientSecret: "sec",
			GitHubRedirectURL:  "http://localhost/cb",
		}, GitHubEndpoints{TokenURL: tokenSrv.URL, UserURL: userSrv.URL, EmailsURL: emailsSrv.URL})

		u, err := c.ExchangeAndFetchUser(context.Background(), "code")
		if err != nil {
			t.Fatalf("unexpected err: %v", err)
		}
		if u.Email != "" || u.EmailVerified {
			t.Fatalf("expected empty unverified email, got %+v", u)
		}
	})

	t.Run("http 200 oauth error payload rejected", func(t *testing.T) {
		t.Parallel()
		tokenSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if _, err := w.Write([]byte(`{"error":"bad_verification_code","error_description":"expired"}`)); err != nil {
				t.Errorf("write token: %v", err)
			}
		}))
		defer tokenSrv.Close()

		c := NewGitHubClientWithEndpoints(config.Config{
			GitHubClientID:     "id",
			GitHubClientSecret: "sec",
			GitHubRedirectURL:  "http://localhost/cb",
		}, GitHubEndpoints{TokenURL: tokenSrv.URL})

		if _, err := c.ExchangeAndFetchUser(context.Background(), "bad"); err == nil || !strings.Contains(err.Error(), "bad_verification_code") {
			t.Fatalf("expected bad_verification_code error, got %v", err)
		}
	})

	t.Run("non-200 status errors", func(t *testing.T) {
		t.Parallel()
		badSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusInternalServerError)
		}))
		defer badSrv.Close()
		okTokenSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if _, err := w.Write([]byte(`{"access_token":"tok-3"}`)); err != nil {
				t.Errorf("write token: %v", err)
			}
		}))
		defer okTokenSrv.Close()
		okUserSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if _, err := w.Write([]byte(`{"id":44,"login":"dev3"}`)); err != nil {
				t.Errorf("write user: %v", err)
			}
		}))
		defer okUserSrv.Close()

		cfg := config.Config{
			GitHubClientID:     "id",
			GitHubClientSecret: "sec",
			GitHubRedirectURL:  "http://localhost/cb",
		}
		if _, err := NewGitHubClientWithEndpoints(cfg, GitHubEndpoints{TokenURL: badSrv.URL}).ExchangeAndFetchUser(context.Background(), "c"); err == nil {
			t.Fatal("expected token 500 error")
		}
		if _, err := NewGitHubClientWithEndpoints(cfg, GitHubEndpoints{TokenURL: okTokenSrv.URL, UserURL: badSrv.URL}).ExchangeAndFetchUser(context.Background(), "c"); err == nil {
			t.Fatal("expected user 500 error")
		}
		if _, err := NewGitHubClientWithEndpoints(cfg, GitHubEndpoints{TokenURL: okTokenSrv.URL, UserURL: okUserSrv.URL, EmailsURL: badSrv.URL}).ExchangeAndFetchUser(context.Background(), "c"); err == nil {
			t.Fatal("expected emails 500 error")
		}
	})
}

func TestGitHubClientListReposAndBranches(t *testing.T) {
	t.Parallel()

	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tok-gh" {
			t.Errorf("unexpected auth header: %q", r.Header.Get("Authorization"))
		}
		switch r.URL.Path {
		case "/user/repos":
			if r.URL.Query().Get("per_page") != "100" || r.URL.Query().Get("sort") != "updated" {
				t.Errorf("unexpected repos query: %s", r.URL.RawQuery)
			}
			if _, err := w.Write([]byte(`[
				{"full_name":"octocat/site","private":true,"default_branch":"main","updated_at":"2026-12-24T00:00:00Z","html_url":"https://github.com/octocat/site"},
				{"full_name":"octocat/docs","private":false,"default_branch":"master","updated_at":"2026-12-23T00:00:00Z","html_url":"https://github.com/octocat/docs"}
			]`)); err != nil {
				t.Errorf("write repos: %v", err)
			}
		case "/repos/octocat/site/branches":
			if _, err := w.Write([]byte(`[{"name":"main"},{"name":"staging"}]`)); err != nil {
				t.Errorf("write branches: %v", err)
			}
		default:
			w.WriteHeader(http.StatusInternalServerError)
		}
	}))
	defer apiSrv.Close()

	client := NewGitHubClientWithEndpoints(config.Config{
		GitHubClientID:     "id",
		GitHubClientSecret: "sec",
		GitHubRedirectURL:  "http://localhost/cb",
	}, GitHubEndpoints{APIBaseURL: apiSrv.URL})

	repos, err := client.ListRepos(context.Background(), "tok-gh")
	if err != nil {
		t.Fatalf("ListRepos() error = %v", err)
	}
	if len(repos) != 2 || repos[0].FullName != "octocat/site" || !repos[0].Private || repos[0].DefaultBranch != "main" {
		t.Fatalf("unexpected repos: %+v", repos)
	}

	branches, err := client.ListBranches(context.Background(), "tok-gh", "octocat", "site")
	if err != nil {
		t.Fatalf("ListBranches() error = %v", err)
	}
	if len(branches) != 2 || branches[0] != "main" || branches[1] != "staging" {
		t.Fatalf("unexpected branches: %+v", branches)
	}

	for _, bad := range [][2]string{{"..", "repo"}, {"owner", ".."}, {"a/b", "repo"}, {"owner", "a;b"}} {
		if _, err := client.ListBranches(context.Background(), "tok-gh", bad[0], bad[1]); err == nil {
			t.Fatalf("expected invalid slug error for %v", bad)
		}
	}

	if _, err := client.ListBranches(context.Background(), "tok-gh", "octocat", "missing"); err == nil {
		t.Fatal("expected non-200 error for missing repo")
	}

	unauthSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer unauthSrv.Close()
	unauthClient := NewGitHubClientWithEndpoints(config.Config{
		GitHubClientID:     "id",
		GitHubClientSecret: "sec",
		GitHubRedirectURL:  "http://localhost/cb",
	}, GitHubEndpoints{APIBaseURL: unauthSrv.URL})
	if _, err := unauthClient.ListRepos(context.Background(), "revoked"); !errors.Is(err, ErrGitHubUnauthorized) {
		t.Fatalf("ListRepos 401 err = %v, want ErrGitHubUnauthorized", err)
	}
	if _, err := unauthClient.ListBranches(context.Background(), "revoked", "octocat", "site"); !errors.Is(err, ErrGitHubUnauthorized) {
		t.Fatalf("ListBranches 401 err = %v, want ErrGitHubUnauthorized", err)
	}
}

func TestGitHubClientResponseSizeLimit(t *testing.T) {
	t.Parallel()

	huge := `[{"name":"main","pad":"` + strings.Repeat("a", maxGitHubAPIResponseBytes+1024) + `"}]`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if _, err := w.Write([]byte(huge)); err != nil {
			t.Errorf("write huge payload: %v", err)
		}
	}))
	defer srv.Close()

	client := NewGitHubClientWithEndpoints(config.Config{
		GitHubClientID:     "id",
		GitHubClientSecret: "sec",
		GitHubRedirectURL:  "http://localhost/cb",
	}, GitHubEndpoints{APIBaseURL: srv.URL})

	if _, err := client.ListBranches(context.Background(), "tok", "octocat", "site"); err == nil {
		t.Fatal("expected error for oversized GitHub API response")
	}
}
