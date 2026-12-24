package oauth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"hostpanel/internal/config"

	"github.com/golang-jwt/jwt/v5"
)

func writeTestRSAKey(t *testing.T, pkcs8 bool) (string, *rsa.PrivateKey) {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	var block *pem.Block
	if pkcs8 {
		der, err := x509.MarshalPKCS8PrivateKey(key)
		if err != nil {
			t.Fatalf("MarshalPKCS8PrivateKey: %v", err)
		}
		block = &pem.Block{Type: "PRIVATE KEY", Bytes: der}
	} else {
		block = &pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)}
	}
	path := filepath.Join(t.TempDir(), "app.pem")
	if err := os.WriteFile(path, pem.EncodeToMemory(block), 0o600); err != nil {
		t.Fatalf("WriteFile key: %v", err)
	}
	return path, key
}

func TestGitHubAppClientJWTAndEndpoints(t *testing.T) {
	t.Parallel()

	pkcs1Path, pubKeySource := writeTestRSAKey(t, false)
	pkcs8Path, _ := writeTestRSAKey(t, true)

	// Verify PKCS#8 loads cleanly too.
	pkcs8Client, err := NewGitHubAppClient(config.Config{
		GitHubAppID:             "12345",
		GitHubAppSlug:           "hostpanel-deploy",
		GitHubAppPrivateKeyPath: pkcs8Path,
	})
	if err != nil || !pkcs8Client.Enabled() {
		t.Fatalf("NewGitHubAppClient(pkcs8) = %v, enabled=%v", err, pkcs8Client.Enabled())
	}

	apiSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/app/installations/777":
			auth := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
			tok, err := jwt.ParseWithClaims(auth, &jwt.RegisteredClaims{}, func(_ *jwt.Token) (any, error) {
				return &pubKeySource.PublicKey, nil
			}, jwt.WithValidMethods([]string{jwt.SigningMethodRS256.Alg()}))
			if err != nil || !tok.Valid {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			if _, err := w.Write([]byte(`{"id":777,"account":{"login":"octocat","id":42}}`)); err != nil {
				t.Errorf("write installation: %v", err)
			}
		case r.Method == http.MethodPost && r.URL.Path == "/app/installations/777/access_tokens":
			w.WriteHeader(http.StatusCreated)
			if _, err := w.Write([]byte(`{"token":"ghs_short_lived_123"}`)); err != nil {
				t.Errorf("write access token: %v", err)
			}
		case r.Method == http.MethodGet && r.URL.Path == "/installation/repositories":
			if r.Header.Get("Authorization") != "Bearer ghs_short_lived_123" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			if _, err := w.Write([]byte(`{"repositories":[{"full_name":"octocat/granted","private":true,"default_branch":"main","updated_at":"2026-12-24T00:00:00Z","html_url":"https://github.com/octocat/granted"}]}`)); err != nil {
				t.Errorf("write installation repos: %v", err)
			}
		case r.Method == http.MethodGet && r.URL.Path == "/repos/octocat/granted/branches":
			if r.Header.Get("Authorization") != "Bearer ghs_short_lived_123" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			if _, err := w.Write([]byte(`[{"name":"main"},{"name":"release"}]`)); err != nil {
				t.Errorf("write branches: %v", err)
			}
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer apiSrv.Close()

	client, err := NewGitHubAppClientWithEndpoints(config.Config{
		GitHubAppID:             "12345",
		GitHubAppSlug:           "hostpanel-deploy",
		GitHubAppPrivateKeyPath: pkcs1Path,
	}, GitHubAppEndpoints{
		AppBaseURL: "https://github.example.test",
		APIBaseURL: apiSrv.URL,
	})
	if err != nil {
		t.Fatalf("NewGitHubAppClientWithEndpoints: %v", err)
	}

	installURL := client.InstallURL("state-xyz")
	if installURL != "https://github.example.test/apps/hostpanel-deploy/installations/new?state=state-xyz" {
		t.Fatalf("unexpected InstallURL: %s", installURL)
	}

	now := time.Now().UTC()
	signedJWT, err := client.SignAppJWT(now)
	if err != nil {
		t.Fatalf("SignAppJWT: %v", err)
	}
	var claims jwt.RegisteredClaims
	if _, err := jwt.ParseWithClaims(signedJWT, &claims, func(_ *jwt.Token) (any, error) {
		return &pubKeySource.PublicKey, nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodRS256.Alg()})); err != nil {
		t.Fatalf("verify app jwt: %v", err)
	}
	if claims.Issuer != "12345" {
		t.Fatalf("jwt iss = %q, want 12345", claims.Issuer)
	}

	ctx := context.Background()
	inst, err := client.GetInstallation(ctx, 777)
	if err != nil {
		t.Fatalf("GetInstallation: %v", err)
	}
	if inst.ID != 777 || inst.AccountLogin != "octocat" || inst.AccountID != 42 {
		t.Fatalf("unexpected installation: %+v", inst)
	}

	tok, err := client.CreateInstallationToken(ctx, 777)
	if err != nil || tok != "ghs_short_lived_123" {
		t.Fatalf("CreateInstallationToken = %q, err = %v", tok, err)
	}

	repos, err := client.ListInstallationRepos(ctx, tok)
	if err != nil || len(repos) != 1 || repos[0].FullName != "octocat/granted" {
		t.Fatalf("ListInstallationRepos = %+v, err = %v", repos, err)
	}

	branches, err := client.ListBranches(ctx, tok, "octocat", "granted")
	if err != nil || len(branches) != 2 || branches[0] != "main" {
		t.Fatalf("ListBranches = %+v, err = %v", branches, err)
	}

	if _, err := client.GetInstallation(ctx, 999); !errors.Is(err, ErrGitHubUnauthorized) {
		t.Fatalf("missing installation err = %v, want ErrGitHubUnauthorized", err)
	}
	if _, err := client.ListInstallationRepos(ctx, "bad-token"); !errors.Is(err, ErrGitHubUnauthorized) {
		t.Fatalf("unauthorized repos err = %v, want ErrGitHubUnauthorized", err)
	}
}

func TestGitHubAppResponseSizeLimit(t *testing.T) {
	t.Parallel()

	keyPath, _ := writeTestRSAKey(t, false)
	huge := `{"repositories":[{"full_name":"octo/big","pad":"` + strings.Repeat("x", maxGitHubAPIResponseBytes+1024) + `"}]}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if _, err := w.Write([]byte(huge)); err != nil {
			t.Errorf("write huge payload: %v", err)
		}
	}))
	defer srv.Close()

	client, err := NewGitHubAppClientWithEndpoints(config.Config{
		GitHubAppID:             "12345",
		GitHubAppSlug:           "hostpanel-deploy",
		GitHubAppPrivateKeyPath: keyPath,
	}, GitHubAppEndpoints{APIBaseURL: srv.URL})
	if err != nil {
		t.Fatalf("NewGitHubAppClientWithEndpoints: %v", err)
	}
	if _, err := client.ListInstallationRepos(context.Background(), "tok"); err == nil {
		t.Fatal("expected error for oversized GitHub App API response")
	}
}
