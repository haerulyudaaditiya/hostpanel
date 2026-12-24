package oauth

import (
	"context"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"hostpanel/internal/config"

	"github.com/golang-jwt/jwt/v5"
)

const (
	defaultGitHubAppBaseURL = "https://github.com"
	githubAPIVersion        = "2022-11-28"
)

type GitHubInstallation struct {
	ID           int64  `json:"id"`
	AccountLogin string `json:"account_login"`
	AccountID    int64  `json:"account_id"`
	AccountType  string `json:"account_type"`
}

type GitHubAppProvider interface {
	Enabled() bool
	InstallURL(state string) string
	GetInstallation(ctx context.Context, installationID int64) (GitHubInstallation, error)
	CreateInstallationToken(ctx context.Context, installationID int64) (string, error)
	ListInstallationRepos(ctx context.Context, installationToken string) ([]GitHubRepo, error)
	ListBranches(ctx context.Context, installationToken, owner, repo string) ([]string, error)
}

type GitHubAppEndpoints struct {
	AppBaseURL string
	APIBaseURL string
}

type GitHubAppClient struct {
	enabled    bool
	appID      string
	slug       string
	privateKey *rsa.PrivateKey
	endpoints  GitHubAppEndpoints
	client     *http.Client
	now        func() time.Time
}

func NewGitHubAppClient(cfg config.Config) (*GitHubAppClient, error) {
	return NewGitHubAppClientWithEndpoints(cfg, GitHubAppEndpoints{})
}

func NewGitHubAppClientWithEndpoints(cfg config.Config, ep GitHubAppEndpoints) (*GitHubAppClient, error) {
	if !cfg.GitHubAppEnabled() {
		return &GitHubAppClient{enabled: false}, nil
	}
	if ep.AppBaseURL == "" {
		ep.AppBaseURL = defaultGitHubAppBaseURL
	}
	if ep.APIBaseURL == "" {
		ep.APIBaseURL = defaultGitHubAPIBaseURL
	}
	ep.AppBaseURL = strings.TrimRight(strings.TrimSpace(ep.AppBaseURL), "/")
	ep.APIBaseURL = strings.TrimRight(strings.TrimSpace(ep.APIBaseURL), "/")

	appID := strings.TrimSpace(cfg.GitHubAppID)
	parsedID, err := strconv.ParseInt(appID, 10, 64)
	if err != nil || parsedID <= 0 {
		return nil, fmt.Errorf("invalid GITHUB_APP_ID %q", cfg.GitHubAppID)
	}
	keyPath := filepath.Clean(strings.TrimSpace(cfg.GitHubAppPrivateKeyPath))
	pemBytes, err := os.ReadFile(keyPath)
	if err != nil {
		return nil, fmt.Errorf("read github app private key %s: %w", keyPath, err)
	}
	privKey, err := parseRSAPrivateKey(pemBytes)
	if err != nil {
		return nil, fmt.Errorf("parse github app private key: %w", err)
	}

	return &GitHubAppClient{
		enabled:    true,
		appID:      strconv.FormatInt(parsedID, 10),
		slug:       strings.TrimSpace(cfg.GitHubAppSlug),
		privateKey: privKey,
		endpoints:  ep,
		client:     &http.Client{Timeout: 10 * time.Second},
		now:        time.Now,
	}, nil
}

func parseRSAPrivateKey(pemBytes []byte) (*rsa.PrivateKey, error) {
	block, _ := pem.Decode(pemBytes)
	if block == nil {
		return nil, errors.New("no PEM block found")
	}
	if key, err := x509.ParsePKCS1PrivateKey(block.Bytes); err == nil {
		return key, nil
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, fmt.Errorf("unsupported private key format: %w", err)
	}
	rsaKey, ok := parsed.(*rsa.PrivateKey)
	if !ok {
		return nil, errors.New("private key is not RSA")
	}
	return rsaKey, nil
}

func (c *GitHubAppClient) Enabled() bool {
	return c != nil && c.enabled
}

func (c *GitHubAppClient) InstallURL(state string) string {
	return fmt.Sprintf(
		"%s/apps/%s/installations/new?state=%s",
		c.endpoints.AppBaseURL,
		url.PathEscape(c.slug),
		url.QueryEscape(state),
	)
}

func (c *GitHubAppClient) SignAppJWT(now time.Time) (string, error) {
	if !c.Enabled() || c.privateKey == nil {
		return "", errors.New("github app client is not enabled")
	}
	utcNow := now.UTC()
	claims := jwt.RegisteredClaims{
		Issuer:    c.appID,
		IssuedAt:  jwt.NewNumericDate(utcNow.Add(-60 * time.Second)),
		ExpiresAt: jwt.NewNumericDate(utcNow.Add(9 * time.Minute)),
	}
	token := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	signed, err := token.SignedString(c.privateKey)
	if err != nil {
		return "", fmt.Errorf("sign github app jwt: %w", err)
	}
	return signed, nil
}

func (c *GitHubAppClient) newAPIRequest(ctx context.Context, method, endpoint, bearer string) (*http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, method, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+bearer)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "HostPanel")
	req.Header.Set("X-GitHub-Api-Version", githubAPIVersion)
	return req, nil
}

func (c *GitHubAppClient) GetInstallation(ctx context.Context, installationID int64) (inst GitHubInstallation, retErr error) {
	if installationID <= 0 {
		return GitHubInstallation{}, fmt.Errorf("invalid github installation id: %d", installationID)
	}
	appJWT, err := c.SignAppJWT(c.now())
	if err != nil {
		return GitHubInstallation{}, err
	}
	endpoint := fmt.Sprintf("%s/app/installations/%d", c.endpoints.APIBaseURL, installationID)
	req, err := c.newAPIRequest(ctx, http.MethodGet, endpoint, appJWT)
	if err != nil {
		return GitHubInstallation{}, fmt.Errorf("create github installation request: %w", err)
	}

	resp, err := c.client.Do(req)
	if err != nil {
		return GitHubInstallation{}, fmt.Errorf("get github installation: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close github installation response body: %w", closeErr)
		}
	}()

	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusNotFound {
		return GitHubInstallation{}, fmt.Errorf("%w: github installation endpoint status %d", ErrGitHubUnauthorized, resp.StatusCode)
	}
	if resp.StatusCode != http.StatusOK {
		return GitHubInstallation{}, fmt.Errorf("github installation endpoint status %d", resp.StatusCode)
	}

	var parsed struct {
		ID      int64 `json:"id"`
		Account struct {
			Login string `json:"login"`
			ID    int64  `json:"id"`
			Type  string `json:"type"`
		} `json:"account"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxGitHubAPIResponseBytes)).Decode(&parsed); err != nil {
		return GitHubInstallation{}, fmt.Errorf("decode github installation response: %w", err)
	}
	if parsed.ID <= 0 {
		return GitHubInstallation{}, errors.New("github installation response missing id")
	}
	return GitHubInstallation{
		ID:           parsed.ID,
		AccountLogin: strings.TrimSpace(parsed.Account.Login),
		AccountID:    parsed.Account.ID,
		AccountType:  strings.TrimSpace(parsed.Account.Type),
	}, nil
}

func (c *GitHubAppClient) CreateInstallationToken(ctx context.Context, installationID int64) (token string, retErr error) {
	if installationID <= 0 {
		return "", fmt.Errorf("invalid github installation id: %d", installationID)
	}
	appJWT, err := c.SignAppJWT(c.now())
	if err != nil {
		return "", err
	}
	endpoint := fmt.Sprintf("%s/app/installations/%d/access_tokens", c.endpoints.APIBaseURL, installationID)
	req, err := c.newAPIRequest(ctx, http.MethodPost, endpoint, appJWT)
	if err != nil {
		return "", fmt.Errorf("create github installation token request: %w", err)
	}

	resp, err := c.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("create github installation token: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close github installation token response body: %w", closeErr)
		}
	}()

	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusNotFound {
		return "", fmt.Errorf("%w: github installation token status %d", ErrGitHubUnauthorized, resp.StatusCode)
	}
	if resp.StatusCode != http.StatusCreated && resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("github installation token status %d", resp.StatusCode)
	}

	var parsed struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxGitHubAPIResponseBytes)).Decode(&parsed); err != nil {
		return "", fmt.Errorf("decode github installation token response: %w", err)
	}
	token = strings.TrimSpace(parsed.Token)
	if token == "" {
		return "", errors.New("github installation token response missing token")
	}
	return token, nil
}

func (c *GitHubAppClient) ListInstallationRepos(ctx context.Context, installationToken string) (repos []GitHubRepo, retErr error) {
	if strings.TrimSpace(installationToken) == "" {
		return nil, errors.New("github installation token is required")
	}
	endpoint := c.endpoints.APIBaseURL + "/installation/repositories?per_page=100"
	req, err := c.newAPIRequest(ctx, http.MethodGet, endpoint, installationToken)
	if err != nil {
		return nil, fmt.Errorf("create github installation repos request: %w", err)
	}

	resp, err := c.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("list github installation repos: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close github installation repos response body: %w", closeErr)
		}
	}()

	if resp.StatusCode == http.StatusUnauthorized {
		return nil, fmt.Errorf("%w: github installation repos status 401", ErrGitHubUnauthorized)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("github installation repos status %d", resp.StatusCode)
	}

	var parsed struct {
		Repositories []GitHubRepo `json:"repositories"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxGitHubAPIResponseBytes)).Decode(&parsed); err != nil {
		return nil, fmt.Errorf("decode github installation repos response: %w", err)
	}
	repos = make([]GitHubRepo, 0, len(parsed.Repositories))
	for _, r := range parsed.Repositories {
		if strings.TrimSpace(r.FullName) == "" {
			continue
		}
		repos = append(repos, r)
	}
	return repos, nil
}

func (c *GitHubAppClient) ListBranches(ctx context.Context, installationToken, owner, repo string) (branches []string, retErr error) {
	if strings.TrimSpace(installationToken) == "" {
		return nil, errors.New("github installation token is required")
	}
	if err := validateGitHubSlugPart("owner", owner); err != nil {
		return nil, err
	}
	if err := validateGitHubSlugPart("repo", repo); err != nil {
		return nil, err
	}

	endpoint := c.endpoints.APIBaseURL + "/repos/" + url.PathEscape(owner) + "/" + url.PathEscape(repo) + "/branches?per_page=100"
	req, err := c.newAPIRequest(ctx, http.MethodGet, endpoint, installationToken)
	if err != nil {
		return nil, fmt.Errorf("create github branches request: %w", err)
	}

	resp, err := c.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("list github branches: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close github branches response body: %w", closeErr)
		}
	}()

	if resp.StatusCode == http.StatusUnauthorized {
		return nil, fmt.Errorf("%w: github branches endpoint status 401", ErrGitHubUnauthorized)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("github branches endpoint status %d", resp.StatusCode)
	}

	var raw []struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxGitHubAPIResponseBytes)).Decode(&raw); err != nil {
		return nil, fmt.Errorf("decode github branches response: %w", err)
	}
	branches = make([]string, 0, len(raw))
	for _, b := range raw {
		if strings.TrimSpace(b.Name) != "" {
			branches = append(branches, b.Name)
		}
	}
	return branches, nil
}
