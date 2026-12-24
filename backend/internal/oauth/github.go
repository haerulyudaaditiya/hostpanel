package oauth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"hostpanel/internal/config"
)

const (
	defaultGitHubAuthURL = "https://github.com/login/oauth/authorize"
	// #nosec G101 -- public GitHub OAuth token endpoint URL, not a credential
	defaultGitHubTokenURL  = "https://github.com/login/oauth/access_token"
	defaultGitHubUserURL    = "https://api.github.com/user"
	defaultGitHubEmailsURL  = "https://api.github.com/user/emails"
	defaultGitHubAPIBaseURL  = "https://api.github.com"
	githubOAuthScope         = "read:user user:email"
	maxGitHubAPIResponseBytes = 2 << 20
)

var (
	githubSlugPartRe      = regexp.MustCompile(`^[A-Za-z0-9._-]{1,100}$`)
	ErrGitHubUnauthorized = errors.New("github unauthorized")
)

type GitHubRepo struct {
	FullName      string `json:"full_name"`
	Private       bool   `json:"private"`
	DefaultBranch string `json:"default_branch"`
	UpdatedAt     string `json:"updated_at"`
	HTMLURL       string `json:"html_url"`
}

type GitHubUser struct {
	ID            string
	Username      string
	Name          string
	Email         string
	EmailVerified bool
	AccessToken   string
	Scope         string
}

type GitHubProvider interface {
	Enabled() bool
	AuthURL(state string) string
	ExchangeAndFetchUser(ctx context.Context, code string) (GitHubUser, error)
	ListRepos(ctx context.Context, accessToken string) ([]GitHubRepo, error)
	ListBranches(ctx context.Context, accessToken, owner, repo string) ([]string, error)
}

type GitHubEndpoints struct {
	AuthURL    string
	TokenURL   string
	UserURL    string
	EmailsURL  string
	APIBaseURL string
}

type GitHubClient struct {
	enabled      bool
	clientID     string
	clientSecret string
	redirectURL  string
	endpoints    GitHubEndpoints
	client       *http.Client
}

func NewGitHubClient(cfg config.Config) *GitHubClient {
	return NewGitHubClientWithEndpoints(cfg, GitHubEndpoints{
		AuthURL:   defaultGitHubAuthURL,
		TokenURL:  defaultGitHubTokenURL,
		UserURL:   defaultGitHubUserURL,
		EmailsURL: defaultGitHubEmailsURL,
	})
}

func NewGitHubClientWithEndpoints(cfg config.Config, ep GitHubEndpoints) *GitHubClient {
	if ep.AuthURL == "" {
		ep.AuthURL = defaultGitHubAuthURL
	}
	if ep.TokenURL == "" {
		ep.TokenURL = defaultGitHubTokenURL
	}
	if ep.UserURL == "" {
		ep.UserURL = defaultGitHubUserURL
	}
	if ep.EmailsURL == "" {
		ep.EmailsURL = defaultGitHubEmailsURL
	}
	if ep.APIBaseURL == "" {
		ep.APIBaseURL = defaultGitHubAPIBaseURL
	}
	ep.APIBaseURL = strings.TrimRight(strings.TrimSpace(ep.APIBaseURL), "/")
	return &GitHubClient{
		enabled:      cfg.GitHubOAuthEnabled(),
		clientID:     strings.TrimSpace(cfg.GitHubClientID),
		clientSecret: strings.TrimSpace(cfg.GitHubClientSecret),
		redirectURL:  strings.TrimSpace(cfg.GitHubRedirectURL),
		endpoints:    ep,
		client:       &http.Client{Timeout: 10 * time.Second},
	}
}

func (c *GitHubClient) Enabled() bool {
	return c != nil && c.enabled
}

func (c *GitHubClient) AuthURL(state string) string {
	q := url.Values{}
	q.Set("client_id", c.clientID)
	q.Set("redirect_uri", c.redirectURL)
	q.Set("scope", githubOAuthScope)
	q.Set("state", state)
	return c.endpoints.AuthURL + "?" + q.Encode()
}

type githubTokenResponse struct {
	AccessToken      string `json:"access_token"`
	Scope            string `json:"scope"`
	TokenType        string `json:"token_type"`
	Error            string `json:"error"`
	ErrorDescription string `json:"error_description"`
}

type githubUserResponse struct {
	ID    int64  `json:"id"`
	Login string `json:"login"`
	Name  string `json:"name"`
}

type githubEmailResponse struct {
	Email    string `json:"email"`
	Primary  bool   `json:"primary"`
	Verified bool   `json:"verified"`
}

func (c *GitHubClient) ExchangeAndFetchUser(ctx context.Context, code string) (GitHubUser, error) {
	accessToken, scope, err := c.exchangeCode(ctx, code)
	if err != nil {
		return GitHubUser{}, err
	}
	user, err := c.fetchUser(ctx, accessToken)
	if err != nil {
		return GitHubUser{}, err
	}
	email, verified, err := c.fetchVerifiedEmail(ctx, accessToken)
	if err != nil {
		return GitHubUser{}, err
	}
	user.Email = email
	user.EmailVerified = verified
	user.AccessToken = accessToken
	user.Scope = scope
	return user, nil
}

func (c *GitHubClient) exchangeCode(ctx context.Context, code string) (accessToken, scope string, retErr error) {
	form := url.Values{}
	form.Set("client_id", c.clientID)
	form.Set("client_secret", c.clientSecret)
	form.Set("code", code)
	form.Set("redirect_uri", c.redirectURL)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoints.TokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return "", "", fmt.Errorf("create github token request: %w", err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")

	resp, err := c.client.Do(req)
	if err != nil {
		return "", "", fmt.Errorf("exchange github token: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close github token response body: %w", closeErr)
		}
	}()

	if resp.StatusCode != http.StatusOK {
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 1024))
		if readErr != nil {
			return "", "", fmt.Errorf("github token endpoint status %d (read failed: %w)", resp.StatusCode, readErr)
		}
		return "", "", fmt.Errorf("github token endpoint status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var parsed githubTokenResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxGitHubAPIResponseBytes)).Decode(&parsed); err != nil {
		return "", "", fmt.Errorf("decode github token response: %w", err)
	}
	if parsed.Error != "" {
		return "", "", fmt.Errorf("github oauth error: %s", parsed.Error)
	}
	if strings.TrimSpace(parsed.AccessToken) == "" {
		return "", "", fmt.Errorf("github token response missing access_token")
	}
	return strings.TrimSpace(parsed.AccessToken), strings.TrimSpace(parsed.Scope), nil
}

func (c *GitHubClient) fetchUser(ctx context.Context, accessToken string) (user GitHubUser, retErr error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.endpoints.UserURL, nil)
	if err != nil {
		return GitHubUser{}, fmt.Errorf("create github user request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "HostPanel")

	resp, err := c.client.Do(req)
	if err != nil {
		return GitHubUser{}, fmt.Errorf("fetch github user: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close github user response body: %w", closeErr)
		}
	}()

	if resp.StatusCode != http.StatusOK {
		return GitHubUser{}, fmt.Errorf("github user endpoint status %d", resp.StatusCode)
	}

	var parsed githubUserResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxGitHubAPIResponseBytes)).Decode(&parsed); err != nil {
		return GitHubUser{}, fmt.Errorf("decode github user response: %w", err)
	}
	if parsed.ID <= 0 || strings.TrimSpace(parsed.Login) == "" {
		return GitHubUser{}, fmt.Errorf("github user response missing id or login")
	}
	return GitHubUser{
		ID:       strconv.FormatInt(parsed.ID, 10),
		Username: strings.TrimSpace(parsed.Login),
		Name:     strings.TrimSpace(parsed.Name),
	}, nil
}

func (c *GitHubClient) fetchVerifiedEmail(ctx context.Context, accessToken string) (email string, verified bool, retErr error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.endpoints.EmailsURL, nil)
	if err != nil {
		return "", false, fmt.Errorf("create github emails request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "HostPanel")

	resp, err := c.client.Do(req)
	if err != nil {
		return "", false, fmt.Errorf("fetch github emails: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close github emails response body: %w", closeErr)
		}
	}()

	if resp.StatusCode != http.StatusOK {
		return "", false, fmt.Errorf("github emails endpoint status %d", resp.StatusCode)
	}

	var emails []githubEmailResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxGitHubAPIResponseBytes)).Decode(&emails); err != nil {
		return "", false, fmt.Errorf("decode github emails response: %w", err)
	}

	var fallback string
	for _, entry := range emails {
		normalized := strings.ToLower(strings.TrimSpace(entry.Email))
		if normalized == "" || !entry.Verified {
			continue
		}
		if entry.Primary {
			return normalized, true, nil
		}
		if fallback == "" {
			fallback = normalized
		}
	}
	if fallback != "" {
		return fallback, true, nil
	}
	return "", false, nil
}

func validateGitHubSlugPart(name, val string) error {
	if !githubSlugPartRe.MatchString(val) || val == "." || val == ".." || strings.Contains(val, "..") {
		return fmt.Errorf("invalid github %s", name)
	}
	return nil
}

func (c *GitHubClient) ListRepos(ctx context.Context, accessToken string) (repos []GitHubRepo, retErr error) {
	if strings.TrimSpace(accessToken) == "" {
		return nil, fmt.Errorf("github access token is required")
	}
	endpoint := c.endpoints.APIBaseURL + "/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, fmt.Errorf("create github repos request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "HostPanel")

	resp, err := c.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("list github repos: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close github repos response body: %w", closeErr)
		}
	}()

	if resp.StatusCode == http.StatusUnauthorized {
		return nil, fmt.Errorf("%w: github repos endpoint status 401", ErrGitHubUnauthorized)
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("github repos endpoint status %d", resp.StatusCode)
	}

	var raw []GitHubRepo
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxGitHubAPIResponseBytes)).Decode(&raw); err != nil {
		return nil, fmt.Errorf("decode github repos response: %w", err)
	}
	repos = make([]GitHubRepo, 0, len(raw))
	for _, r := range raw {
		if strings.TrimSpace(r.FullName) == "" {
			continue
		}
		repos = append(repos, r)
	}
	return repos, nil
}

func (c *GitHubClient) ListBranches(ctx context.Context, accessToken, owner, repo string) (branches []string, retErr error) {
	if strings.TrimSpace(accessToken) == "" {
		return nil, fmt.Errorf("github access token is required")
	}
	if err := validateGitHubSlugPart("owner", owner); err != nil {
		return nil, err
	}
	if err := validateGitHubSlugPart("repo", repo); err != nil {
		return nil, err
	}

	endpoint := c.endpoints.APIBaseURL + "/repos/" + url.PathEscape(owner) + "/" + url.PathEscape(repo) + "/branches?per_page=100"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, fmt.Errorf("create github branches request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "HostPanel")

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
