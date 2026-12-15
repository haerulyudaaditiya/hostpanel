package mailer

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"hostpanel/internal/config"
)

const defaultResendBaseURL = "https://api.resend.com"

type Mailer interface {
	SendVerifyEmail(ctx context.Context, toEmail, name, verifyURL string) error
	SendPasswordReset(ctx context.Context, toEmail, name, resetURL string) error
	SendAccountApproved(ctx context.Context, toEmail, name, username, planName, loginURL string) error
	SendAccountSuspended(ctx context.Context, toEmail, name string) error
	SendAccountReactivated(ctx context.Context, toEmail, name, loginURL string) error
}

func New(cfg config.Config) Mailer {
	if cfg.ResendEnabled() {
		return NewResendMailer(cfg.ResendAPIKey, cfg.MailFrom, cfg.AppBrandName, defaultResendBaseURL)
	}
	return NewDevLogMailer(cfg.AppBrandName)
}

type ResendMailer struct {
	apiKey    string
	from      string
	brandName string
	baseURL   string
	client    *http.Client
}

func NewResendMailer(apiKey, from, brandName, baseURL string) *ResendMailer {
	if strings.TrimSpace(baseURL) == "" {
		baseURL = defaultResendBaseURL
	}
	return &ResendMailer{
		apiKey:    strings.TrimSpace(apiKey),
		from:      strings.TrimSpace(from),
		brandName: strings.TrimSpace(brandName),
		baseURL:   strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		client:    &http.Client{Timeout: 10 * time.Second},
	}
}

type resendPayload struct {
	From    string   `json:"from"`
	To      []string `json:"to"`
	Subject string   `json:"subject"`
	HTML    string   `json:"html"`
	Text    string   `json:"text"`
}

func (m *ResendMailer) SendVerifyEmail(ctx context.Context, toEmail, name, verifyURL string) error {
	subject := fmt.Sprintf("Verifikasi Email %s", m.brandName)
	safeName := html.EscapeString(displayName(name))
	safeURL := html.EscapeString(verifyURL)
	safeBrand := html.EscapeString(m.brandName)

	htmlBody := fmt.Sprintf(
		`<p>Halo %s,</p><p>Silakan verifikasi alamat email Anda untuk menyelesaikan pendaftaran di <strong>%s</strong>:</p><p><a href="%s">Verifikasi Email</a></p><p>Atau salin tautan berikut ke browser:</p><p>%s</p><p>Tautan berlaku selama 24 jam. Abaikan email ini jika Anda tidak merasa mendaftar.</p>`,
		safeName, safeBrand, safeURL, safeURL,
	)
	textBody := fmt.Sprintf(
		"Halo %s,\n\nSilakan verifikasi alamat email Anda di %s melalui tautan berikut:\n%s\n\nTautan berlaku selama 24 jam. Abaikan email ini jika Anda tidak merasa mendaftar.\n",
		displayName(name), m.brandName, verifyURL,
	)
	return m.send(ctx, toEmail, subject, htmlBody, textBody)
}

func (m *ResendMailer) SendPasswordReset(ctx context.Context, toEmail, name, resetURL string) error {
	subject := fmt.Sprintf("Atur Ulang Password %s", m.brandName)
	safeName := html.EscapeString(displayName(name))
	safeURL := html.EscapeString(resetURL)
	safeBrand := html.EscapeString(m.brandName)

	htmlBody := fmt.Sprintf(
		`<p>Halo %s,</p><p>Kami menerima permintaan untuk mengatur ulang password akun <strong>%s</strong> Anda:</p><p><a href="%s">Atur Ulang Password</a></p><p>Atau salin tautan berikut ke browser:</p><p>%s</p><p>Tautan berlaku selama 30 menit. Abaikan email ini jika Anda tidak meminta perubahan password.</p>`,
		safeName, safeBrand, safeURL, safeURL,
	)
	textBody := fmt.Sprintf(
		"Halo %s,\n\nAtur ulang password akun %s Anda melalui tautan berikut:\n%s\n\nTautan berlaku selama 30 menit. Abaikan email ini jika Anda tidak meminta perubahan password.\n",
		displayName(name), m.brandName, resetURL,
	)
	return m.send(ctx, toEmail, subject, htmlBody, textBody)
}

func (m *ResendMailer) SendAccountApproved(ctx context.Context, toEmail, name, username, planName, loginURL string) error {
	subject := fmt.Sprintf("Akun %s Anda Telah Disetujui", m.brandName)
	safeName := html.EscapeString(displayName(name))
	safeUsername := html.EscapeString(username)
	safePlan := html.EscapeString(planName)
	safeURL := html.EscapeString(loginURL)
	safeBrand := html.EscapeString(m.brandName)

	htmlBody := fmt.Sprintf(
		`<p>Halo %s,</p><p>Akun hosting Anda di <strong>%s</strong> telah disetujui dan siap digunakan.</p><p>Username: <code>%s</code><br/>Paket: <strong>%s</strong></p><p><a href="%s">Masuk ke Konsol</a></p><p>Atau salin tautan berikut ke browser:</p><p>%s</p>`,
		safeName, safeBrand, safeUsername, safePlan, safeURL, safeURL,
	)
	textBody := fmt.Sprintf(
		"Halo %s,\n\nAkun hosting Anda di %s telah disetujui dan siap digunakan.\nUsername: %s\nPaket: %s\n\nMasuk ke konsol:\n%s\n",
		displayName(name), m.brandName, username, planName, loginURL,
	)
	return m.send(ctx, toEmail, subject, htmlBody, textBody)
}

func (m *ResendMailer) SendAccountSuspended(ctx context.Context, toEmail, name string) error {
	subject := fmt.Sprintf("Akun %s Anda Ditangguhkan", m.brandName)
	safeName := html.EscapeString(displayName(name))
	safeBrand := html.EscapeString(m.brandName)

	htmlBody := fmt.Sprintf(
		`<p>Halo %s,</p><p>Akun hosting Anda di <strong>%s</strong> sedang ditangguhkan sementara oleh administrator.</p><p>Akses panel, situs web, dan SFTP dihentikan sementara hingga akun diaktifkan kembali. Hubungi pengelola jika Anda memerlukan informasi lebih lanjut.</p>`,
		safeName, safeBrand,
	)
	textBody := fmt.Sprintf(
		"Halo %s,\n\nAkun hosting Anda di %s sedang ditangguhkan sementara oleh administrator.\nAkses panel, situs web, dan SFTP dihentikan sementara hingga akun diaktifkan kembali. Hubungi pengelola jika Anda memerlukan informasi lebih lanjut.\n",
		displayName(name), m.brandName,
	)
	return m.send(ctx, toEmail, subject, htmlBody, textBody)
}

func (m *ResendMailer) SendAccountReactivated(ctx context.Context, toEmail, name, loginURL string) error {
	subject := fmt.Sprintf("Akun %s Anda Diaktifkan Kembali", m.brandName)
	safeName := html.EscapeString(displayName(name))
	safeURL := html.EscapeString(loginURL)
	safeBrand := html.EscapeString(m.brandName)

	htmlBody := fmt.Sprintf(
		`<p>Halo %s,</p><p>Akun hosting Anda di <strong>%s</strong> telah diaktifkan kembali. Akses panel, situs web, dan SFTP Anda sudah pulih.</p><p><a href="%s">Masuk ke Konsol</a></p><p>Atau salin tautan berikut ke browser:</p><p>%s</p>`,
		safeName, safeBrand, safeURL, safeURL,
	)
	textBody := fmt.Sprintf(
		"Halo %s,\n\nAkun hosting Anda di %s telah diaktifkan kembali. Akses panel, situs web, dan SFTP Anda sudah pulih.\n\nMasuk ke konsol:\n%s\n",
		displayName(name), m.brandName, loginURL,
	)
	return m.send(ctx, toEmail, subject, htmlBody, textBody)
}

func (m *ResendMailer) send(ctx context.Context, toEmail, subject, htmlBody, textBody string) (retErr error) {
	body, err := json.Marshal(resendPayload{
		From:    m.from,
		To:      []string{toEmail},
		Subject: subject,
		HTML:    htmlBody,
		Text:    textBody,
	})
	if err != nil {
		return fmt.Errorf("marshal resend payload: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, m.baseURL+"/emails", bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("create resend request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+m.apiKey)
	req.Header.Set("Content-Type", "application/json")

	resp, err := m.client.Do(req)
	if err != nil {
		return fmt.Errorf("send resend request: %w", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close resend response body: %w", closeErr)
		}
	}()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		respBody, readErr := io.ReadAll(io.LimitReader(resp.Body, 2048))
		if readErr != nil {
			return fmt.Errorf("resend returned status %d (read body failed: %w)", resp.StatusCode, readErr)
		}
		return fmt.Errorf("resend returned status %d: %s", resp.StatusCode, strings.TrimSpace(string(respBody)))
	}
	return nil
}

type DevLogMailer struct {
	brandName string
}

func NewDevLogMailer(brandName string) *DevLogMailer {
	return &DevLogMailer{brandName: brandName}
}

func (m *DevLogMailer) SendVerifyEmail(_ context.Context, toEmail, name, verifyURL string) error {
	slog.Info("dev mailer: verify email link",
		"brand", m.brandName,
		"to", toEmail,
		"name", displayName(name),
		"url", verifyURL,
	)
	return nil
}

func (m *DevLogMailer) SendPasswordReset(_ context.Context, toEmail, name, resetURL string) error {
	slog.Info("dev mailer: password reset link",
		"brand", m.brandName,
		"to", toEmail,
		"name", displayName(name),
		"url", resetURL,
	)
	return nil
}

func (m *DevLogMailer) SendAccountApproved(_ context.Context, toEmail, name, username, planName, loginURL string) error {
	slog.Info("dev mailer: account approved",
		"brand", m.brandName,
		"to", toEmail,
		"name", displayName(name),
		"username", username,
		"plan", planName,
		"url", loginURL,
	)
	return nil
}

func (m *DevLogMailer) SendAccountSuspended(_ context.Context, toEmail, name string) error {
	slog.Info("dev mailer: account suspended",
		"brand", m.brandName,
		"to", toEmail,
		"name", displayName(name),
	)
	return nil
}

func (m *DevLogMailer) SendAccountReactivated(_ context.Context, toEmail, name, loginURL string) error {
	slog.Info("dev mailer: account reactivated",
		"brand", m.brandName,
		"to", toEmail,
		"name", displayName(name),
		"url", loginURL,
	)
	return nil
}

func displayName(name string) string {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return "Pengguna"
	}
	return trimmed
}
