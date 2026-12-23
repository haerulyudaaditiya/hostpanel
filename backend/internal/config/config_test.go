package config

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeTempEnv(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), ".env")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("write temp env: %v", err)
	}
	return path
}

func TestLoadDevDefaults(t *testing.T) {
	emptyEnv := writeTempEnv(t, "")
	cfg, err := Load(emptyEnv)
	if err != nil {
		t.Fatalf("Load() error = %v", err)
	}

	if cfg.AppEnv != EnvDev {
		t.Errorf("AppEnv = %q, want %q", cfg.AppEnv, EnvDev)
	}
	if cfg.AppOrigin != "http://localhost:5173" {
		t.Errorf("AppOrigin = %q, want %q", cfg.AppOrigin, "http://localhost:5173")
	}
	if cfg.SFTPEnabled {
		t.Errorf("SFTPEnabled = true, want false")
	}
	if cfg.WebTerminalURL != "" {
		t.Errorf("WebTerminalURL = %q, want empty", cfg.WebTerminalURL)
	}
	if cfg.SupportWhatsAppURL != "" {
		t.Errorf("SupportWhatsAppURL = %q, want empty", cfg.SupportWhatsAppURL)
	}
	if cfg.SupportEmail != "" {
		t.Errorf("SupportEmail = %q, want empty", cfg.SupportEmail)
	}
	if cfg.CookieSecure {
		t.Errorf("CookieSecure = true, want false")
	}
	if cfg.SessionCookieName() != "hp_session" {
		t.Errorf("SessionCookieName() = %q, want hp_session", cfg.SessionCookieName())
	}
	if cfg.HostingDataDir() != filepath.Clean("./data/mock-hosting") {
		t.Errorf("HostingDataDir() = %q, want %q", cfg.HostingDataDir(), filepath.Clean("./data/mock-hosting"))
	}
	if cfg.GoogleOAuthEnabled() || cfg.GitHubOAuthEnabled() || cfg.TurnstileEnabled() || cfg.ResendEnabled() {
		t.Errorf("expected optional auth integrations disabled by default")
	}
	if cfg.GoogleRedirectURL != "http://localhost:5173/api/auth/google/callback" {
		t.Errorf("GoogleRedirectURL = %q, want http://localhost:5173/api/auth/google/callback", cfg.GoogleRedirectURL)
	}
	if cfg.GitHubRedirectURL != "http://localhost:5173/api/auth/github/callback" {
		t.Errorf("GitHubRedirectURL = %q, want http://localhost:5173/api/auth/github/callback", cfg.GitHubRedirectURL)
	}
	if cfg.MailFrom != "HostPanel <no-reply@hostpanel.local>" {
		t.Errorf("MailFrom = %q, want HostPanel <no-reply@hostpanel.local>", cfg.MailFrom)
	}
}

func TestGitHubOAuthConfigValidation(t *testing.T) {
	full := writeTempEnv(t, `
GITHUB_CLIENT_ID=gh-id
GITHUB_CLIENT_SECRET=gh-secret
GITHUB_REDIRECT_URL=https://panel.example.test/api/auth/github/callback
`)
	cfg, err := Load(full)
	if err != nil {
		t.Fatalf("Load() valid github oauth error = %v", err)
	}
	if !cfg.GitHubOAuthEnabled() {
		t.Fatal("expected GitHubOAuthEnabled() = true when all 3 values are set")
	}

	missingRedirect := cfg
	missingRedirect.GitHubRedirectURL = "   "
	if missingRedirect.GitHubOAuthEnabled() {
		t.Fatal("expected GitHubOAuthEnabled() = false when redirect URL is blank")
	}

	partial := writeTempEnv(t, `GITHUB_CLIENT_ID=gh-id`)
	if _, err := Load(partial); err == nil {
		t.Fatal("expected error when only GITHUB_CLIENT_ID is set")
	}

	badRedirect := writeTempEnv(t, `
GITHUB_CLIENT_ID=gh-id
GITHUB_CLIENT_SECRET=gh-secret
GITHUB_REDIRECT_URL=ftp://panel.example.test/callback
`)
	if _, err := Load(badRedirect); err == nil {
		t.Fatal("expected error for invalid GITHUB_REDIRECT_URL")
	}
}

func TestLoadFromEnvFileAndOSOverride(t *testing.T) {
	envPath := writeTempEnv(t, `
# Comment line
APP_ENV=dev
APP_ORIGIN="https://panel.example.test"
SFTP_ENABLED='true'
SFTP_HOST=files.example.test
WEB_TERMINAL_URL=https://term.example.test
SUPPORT_WHATSAPP_URL=https://wa.me/6281234567890
SUPPORT_EMAIL=support@example.test
export BASE_DOMAIN=example.test
ADMIN_USERNAME=admin
`)
	t.Setenv("APP_BRAND_NAME", "CustomPanel")
	t.Setenv("SFTP_ENABLED", "false")

	cfg, err := Load(envPath)
	if err != nil {
		t.Fatalf("Load() error = %v", err)
	}

	if cfg.AppOrigin != "https://panel.example.test" {
		t.Errorf("AppOrigin = %q, want https://panel.example.test", cfg.AppOrigin)
	}
	if cfg.AppBrandName != "CustomPanel" {
		t.Errorf("AppBrandName = %q, want CustomPanel", cfg.AppBrandName)
	}
	if cfg.SFTPEnabled {
		t.Errorf("SFTPEnabled = true, want false (OS env should override file)")
	}
	if cfg.BaseDomain != "example.test" {
		t.Errorf("BaseDomain = %q, want example.test", cfg.BaseDomain)
	}
	if cfg.WebTerminalURL != "https://term.example.test" {
		t.Errorf("WebTerminalURL = %q, want https://term.example.test", cfg.WebTerminalURL)
	}
	if cfg.SupportWhatsAppURL != "https://wa.me/6281234567890" {
		t.Errorf("SupportWhatsAppURL = %q, want https://wa.me/6281234567890", cfg.SupportWhatsAppURL)
	}
	if cfg.SupportEmail != "support@example.test" {
		t.Errorf("SupportEmail = %q, want support@example.test", cfg.SupportEmail)
	}
}

func TestHostingDataDirAndProdDefaults(t *testing.T) {
	envPath := writeTempEnv(t, `
APP_ENV=prod
APP_ORIGIN=https://hostpanel.example.id
BASE_DOMAIN=hostpanel.example.id
JWT_SECRET=super-secure-production-secret-key-at-least-32-chars
ADMIN_PASSWORD=ProdAdminStrongPassword!99
MARIADB_ADMIN_PASSWORD=ProdMariaDBStrongPassword!99
`)

	cfg, err := Load(envPath)
	if err != nil {
		t.Fatalf("Load() prod error = %v", err)
	}

	if !cfg.IsProd() {
		t.Errorf("IsProd() = false, want true")
	}
	if !cfg.CookieSecure {
		t.Errorf("CookieSecure = false, want true in prod")
	}
	if cfg.SessionCookieName() != "__Host-hp_session" {
		t.Errorf("SessionCookieName() = %q, want __Host-hp_session", cfg.SessionCookieName())
	}
	if cfg.HostingDataDir() != "/srv/hostpanel/clients" {
		t.Errorf("HostingDataDir() = %q, want /srv/hostpanel/clients", cfg.HostingDataDir())
	}

	custom := cfg
	custom.DataDir = "/mnt/ssd/clients/"
	if custom.HostingDataDir() != "/mnt/ssd/clients" {
		t.Errorf("custom HostingDataDir() = %q, want /mnt/ssd/clients", custom.HostingDataDir())
	}
}

func TestValidateRejections(t *testing.T) {
	validBase := func() Config {
		emptyEnv := writeTempEnv(t, "")
		cfg, err := Load(emptyEnv)
		if err != nil {
			t.Fatalf("Load() error = %v", err)
		}
		return cfg
	}

	cases := []struct {
		name    string
		mutate  func(*Config)
		wantErr string
	}{
		{
			name:    "invalid APP_ENV",
			mutate:  func(c *Config) { c.AppEnv = "staging" },
			wantErr: "APP_ENV",
		},
		{
			name:    "invalid APP_ORIGIN with path",
			mutate:  func(c *Config) { c.AppOrigin = "http://localhost:5173/panel" },
			wantErr: "APP_ORIGIN",
		},
		{
			name:    "PHP 7.4 rejected",
			mutate:  func(c *Config) { c.EnabledPHPVersions = []string{"7.4", "8.3"} },
			wantErr: "unsupported PHP version",
		},
		{
			name:    "DEFAULT_PHP_VERSION missing from enabled",
			mutate:  func(c *Config) { c.DefaultPHPVersion = "8.4"; c.EnabledPHPVersions = []string{"8.2", "8.3"} },
			wantErr: "DEFAULT_PHP_VERSION",
		},
		{
			name:    "short JWT_SECRET",
			mutate:  func(c *Config) { c.JWTSecret = "too-short" },
			wantErr: "JWT_SECRET",
		},
		{
			name: "placeholder JWT_SECRET in prod",
			mutate: func(c *Config) {
				c.AppEnv = EnvProd
				c.DataDir = "/srv/hostpanel/clients"
				c.AdminPassword = "ProdStrongPassword!1"
				c.MariaDBAdminPassword = "ProdMariaStrongPassword!1"
				c.JWTSecret = "change-me-to-a-long-random-secret-key-min-32-chars"
			},
			wantErr: "JWT_SECRET",
		},
		{
			name: "SFTP enabled without host",
			mutate: func(c *Config) {
				c.SFTPEnabled = true
				c.SFTPHost = ""
			},
			wantErr: "SFTP_HOST",
		},
		{
			name: "relative DATA_DIR in prod",
			mutate: func(c *Config) {
				c.AppEnv = EnvProd
				c.JWTSecret = "super-secure-production-secret-key-at-least-32-chars"
				c.AdminPassword = "ProdStrongPassword!1"
				c.MariaDBAdminPassword = "ProdMariaStrongPassword!1"
				c.DataDir = "relative/path"
			},
			wantErr: "DATA_DIR",
		},
		{
			name:    "invalid ADMIN_USERNAME",
			mutate:  func(c *Config) { c.AdminUsername = "Admin-1" },
			wantErr: "ADMIN_USERNAME",
		},
		{
			name:    "invalid WEB_TERMINAL_URL javascript scheme",
			mutate:  func(c *Config) { c.WebTerminalURL = "javascript:alert(1)" },
			wantErr: "WEB_TERMINAL_URL",
		},
		{
			name:    "invalid WEB_TERMINAL_URL bare text",
			mutate:  func(c *Config) { c.WebTerminalURL = "not-a-url" },
			wantErr: "WEB_TERMINAL_URL",
		},
		{
			name:    "WEB_TERMINAL_URL /terminal/ without upstream",
			mutate:  func(c *Config) { c.WebTerminalURL = "/terminal/" },
			wantErr: "WEB_TERMINAL_UPSTREAM",
		},
		{
			name:    "invalid WEB_TERMINAL_UPSTREAM ftp scheme",
			mutate:  func(c *Config) { c.WebTerminalUpstream = "ftp://127.0.0.1:7681" },
			wantErr: "WEB_TERMINAL_UPSTREAM",
		},
		{
			name:    "invalid WEB_TERMINAL_UPSTREAM bare text",
			mutate:  func(c *Config) { c.WebTerminalUpstream = "127.0.0.1:7681" },
			wantErr: "WEB_TERMINAL_UPSTREAM",
		},
		{
			name:    "invalid WEB_TERMINAL_UPSTREAM javascript scheme",
			mutate:  func(c *Config) { c.WebTerminalUpstream = "javascript:alert(1)" },
			wantErr: "WEB_TERMINAL_UPSTREAM",
		},
		{
			name:    "invalid SUPPORT_WHATSAPP_URL http scheme",
			mutate:  func(c *Config) { c.SupportWhatsAppURL = "http://wa.me/123" },
			wantErr: "SUPPORT_WHATSAPP_URL",
		},
		{
			name:    "invalid SUPPORT_WHATSAPP_URL javascript scheme",
			mutate:  func(c *Config) { c.SupportWhatsAppURL = "javascript:alert(1)" },
			wantErr: "SUPPORT_WHATSAPP_URL",
		},
		{
			name:    "invalid SUPPORT_EMAIL",
			mutate:  func(c *Config) { c.SupportEmail = "not-an-email" },
			wantErr: "SUPPORT_EMAIL",
		},
		{
			name:    "google client id without secret",
			mutate:  func(c *Config) { c.GoogleClientID = "gid" },
			wantErr: "GOOGLE_CLIENT_ID",
		},
		{
			name:    "google secret without client id",
			mutate:  func(c *Config) { c.GoogleClientSecret = "gsecret" },
			wantErr: "GOOGLE_CLIENT_ID",
		},
		{
			name: "google oauth with invalid redirect url",
			mutate: func(c *Config) {
				c.GoogleClientID = "gid"
				c.GoogleClientSecret = "gsecret"
				c.GoogleRedirectURL = "ftp://bad.example/cb"
			},
			wantErr: "GOOGLE_REDIRECT_URL",
		},
		{
			name:    "turnstile site key without secret",
			mutate:  func(c *Config) { c.TurnstileSiteKey = "site-key" },
			wantErr: "TURNSTILE_SITE_KEY",
		},
		{
			name:    "turnstile secret without site key",
			mutate:  func(c *Config) { c.TurnstileSecretKey = "secret-key" },
			wantErr: "TURNSTILE_SITE_KEY",
		},
		{
			name: "resend api key with invalid mail from",
			mutate: func(c *Config) {
				c.ResendAPIKey = "re_test_123"
				c.MailFrom = "not-an-email"
			},
			wantErr: "MAIL_FROM",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cfg := validBase()
			tc.mutate(&cfg)
			err := cfg.Validate()
			if err == nil {
				t.Fatalf("expected error containing %q, got nil", tc.wantErr)
			}
			if !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("error = %q, want substring %q", err.Error(), tc.wantErr)
			}
		})
	}
}

func TestEffectiveWebTerminalURL(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name     string
		upstream string
		url      string
		want     string
	}{
		{name: "both empty", upstream: "", url: "", want: ""},
		{name: "upstream only", upstream: "http://127.0.0.1:7681", url: "", want: "/terminal/"},
		{name: "upstream with /terminal", upstream: "http://127.0.0.1:7681", url: "/terminal", want: "/terminal/"},
		{name: "upstream with /terminal/", upstream: "http://127.0.0.1:7681", url: "/terminal/", want: "/terminal/"},
		{name: "explicit external url wins", upstream: "http://127.0.0.1:7681", url: "https://term.example.test", want: "https://term.example.test"},
		{name: "external url without upstream", upstream: "", url: "https://term.example.test", want: "https://term.example.test"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			cfg := Config{
				WebTerminalUpstream: tc.upstream,
				WebTerminalURL:      tc.url,
			}
			if got := cfg.EffectiveWebTerminalURL(); got != tc.want {
				t.Fatalf("EffectiveWebTerminalURL() = %q, want %q", got, tc.want)
			}
		})
	}
}
