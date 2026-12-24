package oauth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"hostpanel/internal/config"
)

const (
	defaultGoogleAuthURL = "https://accounts.google.com/o/oauth2/v2/auth"
	// #nosec G101 -- public Google OAuth token endpoint URL, not a credential
	defaultGoogleTokenURL    = "https://oauth2.googleapis.com/token"
	defaultGoogleUserInfoURL = "https://openidconnect.googleapis.com/v1/userinfo"
	maxGoogleAPIResponseBytes = 2 << 20
)

type GoogleUser struct {
	Sub           string
	Email         string
	Name          string
	EmailVerified bool
}

type GoogleProvider interface {
	Enabled() bool
	AuthURL(state, codeChallenge string) string
	ExchangeAndFetchUser(ctx context.Context, code, codeVerifier string) (GoogleUser, error)
}

type Endpoints struct {
	AuthURL     string
	TokenURL    string
	UserInfoURL string
}

type GoogleClient struct {
	enabled      bool
	clientID     string
	clientSecret string
	redirectURL  string
	endpoints    Endpoints
	client       *http.Client
}

func NewGoogleClient(cfg config.Config) *GoogleClient {
	return NewGoogleClientWithEndpoints(cfg, Endpoints{
		AuthURL:     defaultGoogleAuthURL,
		TokenURL:    defaultGoogleTokenURL,
		UserInfoURL: defaultGoogleUserInfoURL,
	})
}

func NewGoogleClientWithEndpoints(cfg config.Config, ep Endpoints) *GoogleClient {
	if ep.AuthURL == "" {
		ep.AuthURL = defaultGoogleAuthURL
	}
	if ep.TokenURL == "" {
		ep.TokenURL = defaultGoogleTokenURL
	}
	if ep.UserInfoURL == "" {
		ep.UserInfoURL = defaultGoogleUserInfoURL
	}
	return &GoogleClient{
		enabled:      cfg.GoogleOAuthEnabled(),
		clientID:     strings.TrimSpace(cfg.GoogleClientID),
		clientSecret: strings.TrimSpace(cfg.GoogleClientSecret),
		redirectURL:  strings.TrimSpace(cfg.GoogleRedirectURL),
		endpoints:    ep,
		client:       &http.Client{Timeout: 10 * time.Second},
	}
}

func (c *GoogleClient) Enabled() bool {
	return c != nil && c.enabled
}

func (c *GoogleClient) AuthURL(state, codeChallenge string) string {
	q := url.Values{}
	q.Set("client_id", c.clientID)
	q.Set("redirect_uri", c.redirectURL)
	q.Set("response_type", "code")
	q.Set("scope", "openid email profile")
	q.Set("state", state)
	q.Set("code_challenge", codeChallenge)
	q.Set("code_challenge_method", "S256")
	return c.endpoints.AuthURL + "?" + q.Encode()
}

type tokenResponse struct {
	AccessToken string `json:"access_token"`
	TokenType   string `json:"token_type"`
}

type userInfoResponse struct {
	Sub           string `json:"sub"`
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
	Name          string `json:"name"`
}

func (c *GoogleClient) ExchangeAndFetchUser(ctx context.Context, code, codeVerifier string) (GoogleUser, error) {
	accessToken, err := c.exchangeCode(ctx, code, codeVerifier)
	if err != nil {
		return GoogleUser{}, err
	}
	return c.fetchUserInfo(ctx, accessToken)
}

func (c *GoogleClient) exchangeCode(ctx context.Context, code, codeVerifier string) (accessToken string, retErr error) {
	form := url.Values{}
	form.Set("code", code)
	form.Set("client_id", c.clientID)
	form.Set("client_secret", c.clientSecret)
	form.Set("redirect_uri", c.redirectURL)
	form.Set("grant_type", "authorization_code")
	form.Set("code_verifier", codeVerifier)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoints.TokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return "", fmt.Errorf("create google token request: %w", err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := c.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("exchange google token: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close google token response body: %w", closeErr)
		}
	}()

	if resp.StatusCode != http.StatusOK {
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 1024))
		if readErr != nil {
			return "", fmt.Errorf("google token endpoint status %d (read failed: %w)", resp.StatusCode, readErr)
		}
		return "", fmt.Errorf("google token endpoint status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var parsed tokenResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxGoogleAPIResponseBytes)).Decode(&parsed); err != nil {
		return "", fmt.Errorf("decode google token response: %w", err)
	}
	if parsed.AccessToken == "" {
		return "", fmt.Errorf("google token response missing access_token")
	}
	return parsed.AccessToken, nil
}

func (c *GoogleClient) fetchUserInfo(ctx context.Context, accessToken string) (user GoogleUser, retErr error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.endpoints.UserInfoURL, nil)
	if err != nil {
		return GoogleUser{}, fmt.Errorf("create google userinfo request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)

	resp, err := c.client.Do(req)
	if err != nil {
		return GoogleUser{}, fmt.Errorf("fetch google userinfo: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close google userinfo response body: %w", closeErr)
		}
	}()

	if resp.StatusCode != http.StatusOK {
		return GoogleUser{}, fmt.Errorf("google userinfo endpoint status %d", resp.StatusCode)
	}

	var parsed userInfoResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxGoogleAPIResponseBytes)).Decode(&parsed); err != nil {
		return GoogleUser{}, fmt.Errorf("decode google userinfo response: %w", err)
	}
	if strings.TrimSpace(parsed.Sub) == "" || strings.TrimSpace(parsed.Email) == "" {
		return GoogleUser{}, fmt.Errorf("google userinfo missing sub or email")
	}
	return GoogleUser{
		Sub:           strings.TrimSpace(parsed.Sub),
		Email:         strings.ToLower(strings.TrimSpace(parsed.Email)),
		Name:          strings.TrimSpace(parsed.Name),
		EmailVerified: parsed.EmailVerified,
	}, nil
}

func GenerateRandomToken(numBytes int) (string, error) {
	if numBytes <= 0 {
		numBytes = 32
	}
	buf := make([]byte, numBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", fmt.Errorf("generate random token: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

func PKCEChallengeS256(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}
