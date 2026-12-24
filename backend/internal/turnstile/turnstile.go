package turnstile

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"hostpanel/internal/config"
)

const defaultVerifyURL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"

var ErrVerificationFailed = errors.New("turnstile verification failed")

type Verifier interface {
	Verify(ctx context.Context, token, remoteIP string) error
}

func New(cfg config.Config) Verifier {
	if !cfg.TurnstileEnabled() {
		return NoopVerifier{}
	}
	return NewCloudflareVerifier(cfg.TurnstileSecretKey, defaultVerifyURL)
}

type NoopVerifier struct{}

func (NoopVerifier) Verify(context.Context, string, string) error {
	return nil
}

type CloudflareVerifier struct {
	secretKey string
	verifyURL string
	client    *http.Client
}

func NewCloudflareVerifier(secretKey, verifyURL string) *CloudflareVerifier {
	if strings.TrimSpace(verifyURL) == "" {
		verifyURL = defaultVerifyURL
	}
	return &CloudflareVerifier{
		secretKey: strings.TrimSpace(secretKey),
		verifyURL: strings.TrimSpace(verifyURL),
		client:    &http.Client{Timeout: 10 * time.Second},
	}
}

type siteVerifyResponse struct {
	Success    bool     `json:"success"`
	ErrorCodes []string `json:"error-codes"`
}

func (v *CloudflareVerifier) Verify(ctx context.Context, token, remoteIP string) (retErr error) {
	trimmedToken := strings.TrimSpace(token)
	if trimmedToken == "" {
		return fmt.Errorf("%w: missing token", ErrVerificationFailed)
	}

	form := url.Values{}
	form.Set("secret", v.secretKey)
	form.Set("response", trimmedToken)
	if ip := strings.TrimSpace(remoteIP); ip != "" {
		form.Set("remoteip", ip)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, v.verifyURL, strings.NewReader(form.Encode()))
	if err != nil {
		return fmt.Errorf("create turnstile request: %w", err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := v.client.Do(req)
	if err != nil {
		return fmt.Errorf("send turnstile request: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close turnstile response body: %w", closeErr)
		}
	}()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%w: status %d", ErrVerificationFailed, resp.StatusCode)
	}

	var parsed siteVerifyResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&parsed); err != nil {
		return fmt.Errorf("decode turnstile response: %w", err)
	}
	if !parsed.Success {
		return fmt.Errorf("%w: codes=%v", ErrVerificationFailed, parsed.ErrorCodes)
	}
	return nil
}
