package mailer

import (
	"bytes"
	"context"
	"embed"
	"encoding/json"
	"fmt"
	htmltmpl "html/template"
	"io"
	"log/slog"
	"net/http"
	"strings"
	texttmpl "text/template"
	"time"

	"hostpanel/internal/config"
)

const defaultResendBaseURL = "https://api.resend.com"

//go:embed templates/*.tmpl
var templateFS embed.FS

var (
	emailHTMLTemplate = htmltmpl.Must(htmltmpl.ParseFS(templateFS, "templates/email.html.tmpl"))
	emailTextTemplate = texttmpl.Must(texttmpl.ParseFS(templateFS, "templates/email.txt.tmpl"))
)

type Mailer interface {
	SendVerifyEmail(ctx context.Context, toEmail, name, verifyURL string) error
	SendPasswordReset(ctx context.Context, toEmail, name, resetURL string) error
	SendAccountApproved(ctx context.Context, toEmail, name, username, planName, loginURL string) error
	SendAccountSuspended(ctx context.Context, toEmail, name string) error
	SendAccountReactivated(ctx context.Context, toEmail, name, loginURL string) error
	SendPaymentConfirmed(ctx context.Context, toEmail, name, invoiceNumber, planName string, months, amountIDR int, expiresAt, billingURL string) error
	SendExpiryReminder(ctx context.Context, toEmail, name, planName, expiresAt string, daysLeft int, billingURL string) error
	SendAccountBillingSuspended(ctx context.Context, toEmail, name, planName, billingURL string) error
	SendDiskQuotaWarning(ctx context.Context, toEmail, name string, usedMB float64, quotaMB int, usedPct int, filesURL string) error
	SendGitDeployFailed(ctx context.Context, toEmail, name, fullDomain, repoFullName, branch, errorExcerpt, deployURL string) error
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

type emailData struct {
	Subject       string
	Preheader     string
	BrandName     string
	Category      string
	Title         string
	GreetingName  string
	Intro         string
	Body          string
	StatusTone    string
	StatusLabel   string
	Username      string
	PlanName      string
	InvoiceNumber string
	AmountLabel   string
	DurationLabel  string
	ExpiresAt      string
	DiskUsageLabel string
	DeployDomain   string
	DeployRepo     string
	DeployBranch   string
	ErrorExcerpt   string
	ActionLabel    string
	ActionURL      string
	ExpiryNote     string
}

func (m *ResendMailer) SendVerifyEmail(ctx context.Context, toEmail, name, verifyURL string) error {
	subject := fmt.Sprintf("Verifikasi Email %s", m.brandName)
	return m.renderAndSend(ctx, toEmail, emailData{
		Subject:      subject,
		Preheader:    fmt.Sprintf("Verifikasi alamat email Anda untuk menyelesaikan pendaftaran di %s.", m.brandName),
		BrandName:    m.brandName,
		Category:     "Verifikasi Email",
		Title:        "Verifikasi alamat email Anda",
		GreetingName: displayName(name),
		Intro:        fmt.Sprintf("Silakan verifikasi alamat email Anda untuk menyelesaikan pendaftaran akun di %s.", m.brandName),
		ActionLabel:  "Verifikasi Email",
		ActionURL:    verifyURL,
		ExpiryNote:   "Tautan ini berlaku selama 24 jam. Abaikan email ini jika Anda tidak merasa mendaftar.",
	})
}

func (m *ResendMailer) SendPasswordReset(ctx context.Context, toEmail, name, resetURL string) error {
	subject := fmt.Sprintf("Reset Password %s", m.brandName)
	return m.renderAndSend(ctx, toEmail, emailData{
		Subject:      subject,
		Preheader:    fmt.Sprintf("Permintaan reset password untuk akun %s Anda.", m.brandName),
		BrandName:    m.brandName,
		Category:     "Reset Password",
		Title:        "Reset password akun Anda",
		GreetingName: displayName(name),
		Intro:        fmt.Sprintf("Kami menerima permintaan untuk mereset password akun %s Anda.", m.brandName),
		ActionLabel:  "Reset Password",
		ActionURL:    resetURL,
		ExpiryNote:   "Tautan ini berlaku selama 30 menit. Abaikan email ini jika Anda tidak meminta perubahan password.",
	})
}

func (m *ResendMailer) SendAccountApproved(ctx context.Context, toEmail, name, username, planName, loginURL string) error {
	subject := fmt.Sprintf("Akun %s Anda Sudah Aktif", m.brandName)
	return m.renderAndSend(ctx, toEmail, emailData{
		Subject:      subject,
		Preheader:    fmt.Sprintf("Akun hosting Anda (%s) sudah aktif dan siap digunakan.", username),
		BrandName:    m.brandName,
		Category:     "Status Akun",
		Title:        "Akun hosting Anda sudah aktif",
		GreetingName: displayName(name),
		Intro:        fmt.Sprintf("Akun hosting Anda di %s sudah aktif dan siap digunakan.", m.brandName),
		Body:         "Anda dapat langsung mengelola situs web, database, dan file di panel. Jika membutuhkan akses SFTP, buat atau reset password SFTP Anda langsung dari menu Pengaturan di Panel.",
		StatusTone:   "active",
		StatusLabel:  "Aktif",
		Username:     username,
		PlanName:     planName,
		ActionLabel:  "Masuk ke Panel",
		ActionURL:    loginURL,
	})
}

func (m *ResendMailer) SendAccountSuspended(ctx context.Context, toEmail, name string) error {
	subject := fmt.Sprintf("Akun %s Anda Ditangguhkan", m.brandName)
	return m.renderAndSend(ctx, toEmail, emailData{
		Subject:      subject,
		Preheader:    fmt.Sprintf("Akun hosting Anda di %s sedang ditangguhkan sementara.", m.brandName),
		BrandName:    m.brandName,
		Category:     "Status Akun",
		Title:        "Akun hosting Anda ditangguhkan sementara",
		GreetingName: displayName(name),
		Intro:        fmt.Sprintf("Akun hosting Anda di %s sedang ditangguhkan sementara oleh admin.", m.brandName),
		Body:         "Akses panel, situs web, dan SFTP dihentikan sementara hingga akun diaktifkan kembali. Hubungi admin jika Anda memerlukan informasi lebih lanjut.",
		StatusTone:   "warning",
		StatusLabel:  "Ditangguhkan sementara",
	})
}

func (m *ResendMailer) SendAccountReactivated(ctx context.Context, toEmail, name, loginURL string) error {
	subject := fmt.Sprintf("Akun %s Anda Diaktifkan Kembali", m.brandName)
	return m.renderAndSend(ctx, toEmail, emailData{
		Subject:      subject,
		Preheader:    fmt.Sprintf("Akun hosting Anda di %s telah diaktifkan kembali.", m.brandName),
		BrandName:    m.brandName,
		Category:     "Status Akun",
		Title:        "Akun hosting Anda aktif kembali",
		GreetingName: displayName(name),
		Intro:        fmt.Sprintf("Akun hosting Anda di %s telah diaktifkan kembali. Akses panel, situs web, dan SFTP Anda sudah pulih.", m.brandName),
		StatusTone:   "active",
		StatusLabel:  "Aktif kembali",
		ActionLabel:  "Masuk ke Panel",
		ActionURL:    loginURL,
	})
}

func (m *ResendMailer) SendPaymentConfirmed(ctx context.Context, toEmail, name, invoiceNumber, planName string, months, amountIDR int, expiresAt, billingURL string) error {
	subject := fmt.Sprintf("Pembayaran %s Dikonfirmasi (%s)", invoiceNumber, m.brandName)
	amountLabel := formatIDREmail(amountIDR)
	durationLabel := fmt.Sprintf("%d bulan (%d hari)", months, months*30)
	return m.renderAndSend(ctx, toEmail, emailData{
		Subject:       subject,
		Preheader:     fmt.Sprintf("Tagihan %s sebesar %s telah dikonfirmasi.", invoiceNumber, amountLabel),
		BrandName:     m.brandName,
		Category:      "Tagihan",
		Title:         "Pembayaran Anda telah dikonfirmasi",
		GreetingName:  displayName(name),
		Intro:         fmt.Sprintf("Terima kasih. Pembayaran tagihan %s di %s telah kami terima dan verifikasi.", invoiceNumber, m.brandName),
		StatusTone:    "active",
		StatusLabel:   "Pembayaran Dikonfirmasi",
		PlanName:      planName,
		InvoiceNumber: invoiceNumber,
		AmountLabel:   amountLabel,
		DurationLabel: durationLabel,
		ExpiresAt:     expiresAt,
		ActionLabel:   "Lihat Tagihan",
		ActionURL:     billingURL,
	})
}

func (m *ResendMailer) SendExpiryReminder(ctx context.Context, toEmail, name, planName, expiresAt string, daysLeft int, billingURL string) error {
	if daysLeft < 1 {
		daysLeft = 1
	}
	subject := fmt.Sprintf("Pengingat Masa Aktif Paket %s (%d Hari Lagi)", m.brandName, daysLeft)
	return m.renderAndSend(ctx, toEmail, emailData{
		Subject:      subject,
		Preheader:    fmt.Sprintf("Masa aktif paket %s Anda akan berakhir dalam %d hari.", planName, daysLeft),
		BrandName:    m.brandName,
		Category:     "Tagihan",
		Title:        "Masa aktif hosting Anda segera berakhir",
		GreetingName: displayName(name),
		Intro:        fmt.Sprintf("Masa aktif paket %s Anda di %s akan berakhir dalam %d hari, pada %s.", planName, m.brandName, daysLeft, expiresAt),
		Body:         "Silakan perpanjang langganan melalui halaman Tagihan agar layanan web, database, dan SFTP tetap berjalan.",
		StatusTone:   "warning",
		StatusLabel:  fmt.Sprintf("Berakhir dalam %d hari", daysLeft),
		PlanName:     planName,
		ExpiresAt:    expiresAt,
		ActionLabel:  "Perpanjang Sekarang",
		ActionURL:    billingURL,
	})
}

func (m *ResendMailer) SendAccountBillingSuspended(ctx context.Context, toEmail, name, planName, billingURL string) error {
	subject := fmt.Sprintf("Layanan %s Ditangguhkan Sementara (Masa Aktif Berakhir)", m.brandName)
	return m.renderAndSend(ctx, toEmail, emailData{
		Subject:      subject,
		Preheader:    fmt.Sprintf("Masa aktif paket %s Anda telah berakhir.", planName),
		BrandName:    m.brandName,
		Category:     "Tagihan",
		Title:        "Layanan hosting Anda ditangguhkan sementara",
		GreetingName: displayName(name),
		Intro:        fmt.Sprintf("Masa aktif paket %s Anda di %s telah berakhir sehingga layanan hosting ditangguhkan sementara.", planName, m.brandName),
		Body:         "Data akun Anda tetap aman. Anda masih dapat masuk ke panel untuk memperpanjang langganan melalui halaman Tagihan.",
		StatusTone:   "warning",
		StatusLabel:  "Ditangguhkan (Tagihan)",
		PlanName:     planName,
		ActionLabel:  "Buka Halaman Tagihan",
		ActionURL:    billingURL,
	})
}

func (m *ResendMailer) SendDiskQuotaWarning(ctx context.Context, toEmail, name string, usedMB float64, quotaMB int, usedPct int, filesURL string) error {
	subject := fmt.Sprintf("Peringatan Kuota Disk %s (%d%% Terpakai)", m.brandName, usedPct)
	return m.renderAndSend(ctx, toEmail, emailData{
		Subject:        subject,
		Preheader:      fmt.Sprintf("Penggunaan disk akun hosting Anda telah mencapai %d%% (%.1f MB dari %d MB).", usedPct, usedMB, quotaMB),
		BrandName:      m.brandName,
		Category:       "Kuota Disk",
		Title:          "Penggunaan disk akun Anda sudah tinggi",
		GreetingName:   displayName(name),
		Intro:          fmt.Sprintf("Penggunaan disk akun hosting Anda di %s saat ini mencapai %d%% (%.1f MB dari %d MB).", m.brandName, usedPct, usedMB, quotaMB),
		Body:           "Jika kuota mencapai 100%, unggah file, pembuatan cadangan, dan Git Deploy akan gagal. Silakan hapus file yang tidak diperlukan atau tingkatkan paket melalui panel.",
		StatusTone:     "warning",
		StatusLabel:    fmt.Sprintf("Terpakai %d%%", usedPct),
		DiskUsageLabel: fmt.Sprintf("%.1f MB / %d MB (%d%%)", usedMB, quotaMB, usedPct),
		ActionLabel:    "Buka File Manager",
		ActionURL:      filesURL,
	})
}

func (m *ResendMailer) SendGitDeployFailed(ctx context.Context, toEmail, name, fullDomain, repoFullName, branch, errorExcerpt, deployURL string) error {
	subject := fmt.Sprintf("Git Deploy Gagal untuk %s (%s)", fullDomain, m.brandName)
	return m.renderAndSend(ctx, toEmail, emailData{
		Subject:      subject,
		Preheader:    fmt.Sprintf("Auto-deploy dari %s (%s) untuk %s gagal dijalankan.", repoFullName, branch, fullDomain),
		BrandName:    m.brandName,
		Category:     "Git Deploy",
		Title:        "Auto-deploy Git gagal dijalankan",
		GreetingName: displayName(name),
		Intro:        fmt.Sprintf("Deploy otomatis untuk domain %s dari repositori %s (branch %s) gagal dijalankan.", fullDomain, repoFullName, branch),
		Body:         "Periksa ringkasan error di bawah ini dan buka halaman Git Deploy di panel untuk melihat log lengkap.",
		StatusTone:   "warning",
		StatusLabel:  "Deploy Gagal",
		DeployDomain: fullDomain,
		DeployRepo:   repoFullName,
		DeployBranch: branch,
		ErrorExcerpt: errorExcerpt,
		ActionLabel:  "Lihat Log Deploy",
		ActionURL:    deployURL,
	})
}

func (m *ResendMailer) renderAndSend(ctx context.Context, toEmail string, data emailData) error {
	var htmlBuf bytes.Buffer
	if err := emailHTMLTemplate.Execute(&htmlBuf, data); err != nil {
		return fmt.Errorf("render html email template: %w", err)
	}

	var textBuf bytes.Buffer
	if err := emailTextTemplate.Execute(&textBuf, data); err != nil {
		return fmt.Errorf("render text email template: %w", err)
	}

	return m.send(ctx, toEmail, data.Subject, htmlBuf.String(), textBuf.String())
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

func (m *DevLogMailer) SendPaymentConfirmed(_ context.Context, toEmail, name, invoiceNumber, planName string, months, amountIDR int, expiresAt, billingURL string) error {
	slog.Info("dev mailer: payment confirmed",
		"brand", m.brandName,
		"to", toEmail,
		"name", displayName(name),
		"invoice", invoiceNumber,
		"plan", planName,
		"months", months,
		"amount_idr", amountIDR,
		"expires_at", expiresAt,
		"url", billingURL,
	)
	return nil
}

func (m *DevLogMailer) SendExpiryReminder(_ context.Context, toEmail, name, planName, expiresAt string, daysLeft int, billingURL string) error {
	slog.Info("dev mailer: expiry reminder",
		"brand", m.brandName,
		"to", toEmail,
		"name", displayName(name),
		"plan", planName,
		"expires_at", expiresAt,
		"days_left", daysLeft,
		"url", billingURL,
	)
	return nil
}

func (m *DevLogMailer) SendAccountBillingSuspended(_ context.Context, toEmail, name, planName, billingURL string) error {
	slog.Info("dev mailer: account billing suspended",
		"brand", m.brandName,
		"to", toEmail,
		"name", displayName(name),
		"plan", planName,
		"url", billingURL,
	)
	return nil
}

func (m *DevLogMailer) SendDiskQuotaWarning(_ context.Context, toEmail, name string, usedMB float64, quotaMB int, usedPct int, filesURL string) error {
	slog.Info("dev mailer: disk quota warning",
		"brand", m.brandName,
		"to", toEmail,
		"name", displayName(name),
		"used_mb", fmt.Sprintf("%.1f", usedMB),
		"quota_mb", quotaMB,
		"used_pct", usedPct,
		"url", filesURL,
	)
	return nil
}

func (m *DevLogMailer) SendGitDeployFailed(_ context.Context, toEmail, name, fullDomain, repoFullName, branch, errorExcerpt, deployURL string) error {
	slog.Info("dev mailer: git deploy failed",
		"brand", m.brandName,
		"to", toEmail,
		"name", displayName(name),
		"domain", fullDomain,
		"repo", repoFullName,
		"branch", branch,
		"excerpt_len", len(errorExcerpt),
		"url", deployURL,
	)
	return nil
}

func formatIDREmail(amount int) string {
	neg := amount < 0
	if neg {
		amount = -amount
	}
	raw := fmt.Sprintf("%d", amount)
	if len(raw) <= 3 {
		if neg {
			return "-Rp " + raw
		}
		return "Rp " + raw
	}
	var out []byte
	rem := len(raw) % 3
	if rem > 0 {
		out = append(out, raw[:rem]...)
	}
	for i := rem; i < len(raw); i += 3 {
		if len(out) > 0 {
			out = append(out, '.')
		}
		out = append(out, raw[i:i+3]...)
	}
	if neg {
		return "-Rp " + string(out)
	}
	return "Rp " + string(out)
}

func displayName(name string) string {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return "Pengguna"
	}
	return trimmed
}
