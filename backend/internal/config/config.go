package config

import (
	"bufio"
	"errors"
	"fmt"
	"net/mail"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const (
	EnvDev  = "dev"
	EnvProd = "prod"

	// #nosec G101 -- dev-only fallback rejected in prod by Validate()
	defaultDevJWTSecret     = "dev-only-jwt-secret-change-in-production-32chars"
	defaultDevAdminPassword = "ChangeMeAdmin123!"
	placeholderMariaDBPass  = "change-me-mariadb-password"
)

var (
	adminUsernameRe    = regexp.MustCompile(`^[a-z][a-z0-9]{2,15}$`)
	lxdContainerNameRe = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$`)
	githubAppSlugRe    = regexp.MustCompile(`^[A-Za-z0-9-]+$`)
	supportedPHPSet    = map[string]struct{}{
		"8.2": {},
		"8.3": {},
		"8.4": {},
	}
)

type Config struct {
	AppEnv               string
	AppPort              int
	AppBrandName         string
	AppOrigin            string
	BaseDomain           string
	PMAURL               string
	WebTerminalURL       string
	WebTerminalUpstream  string
	SFTPEnabled          bool
	SFTPHost             string
	SFTPPort             int
	EnabledPHPVersions   []string
	DefaultPHPVersion    string
	JWTSecret            string
	CookieSecure         bool
	AdminName            string
	AdminUsername        string
	AdminEmail           string
	AdminPassword        string
	GoogleClientID       string
	GoogleClientSecret   string
	GoogleRedirectURL    string
	GitHubClientID          string
	GitHubClientSecret      string
	GitHubRedirectURL       string
	GitHubAppID             string
	GitHubAppSlug           string
	GitHubAppPrivateKeyPath string
	GitHubAppWebhookSecret  string
	TurnstileSiteKey        string
	TurnstileSecretKey   string
	ResendAPIKey         string
	MailFrom             string
	SupportWhatsAppURL   string
	SupportEmail         string
	SQLitePath           string
	BackupDirPath        string
	AuditRetentionDays   int
	DataDir              string
	ScriptsDir           string
	LXDContainerName     string
	MariaDBHost          string
	MariaDBPort          int
	MariaDBAdminUser     string
	MariaDBAdminPassword string
}

func Load(paths ...string) (Config, error) {
	fileEnv := make(map[string]string)

	if len(paths) == 0 {
		for _, candidate := range []string{".env", filepath.Join("..", ".env")} {
			if _, err := os.Stat(candidate); err == nil {
				if err := parseEnvFile(candidate, fileEnv); err != nil {
					return Config{}, err
				}
				break
			} else if !errors.Is(err, os.ErrNotExist) {
				return Config{}, fmt.Errorf("stat %s: %w", candidate, err)
			}
		}
	} else {
		for _, p := range paths {
			if err := parseEnvFile(p, fileEnv); err != nil {
				return Config{}, err
			}
		}
	}

	lookup := func(key string) (string, bool) {
		if v, ok := os.LookupEnv(key); ok {
			return v, true
		}
		v, ok := fileEnv[key]
		return v, ok
	}

	strOr := func(key, fallback string) string {
		if v, ok := lookup(key); ok {
			trimmed := strings.TrimSpace(v)
			if trimmed != "" {
				return trimmed
			}
		}
		return fallback
	}

	intOr := func(key string, fallback int) (int, error) {
		v, ok := lookup(key)
		if !ok || strings.TrimSpace(v) == "" {
			return fallback, nil
		}
		n, err := strconv.Atoi(strings.TrimSpace(v))
		if err != nil {
			return 0, fmt.Errorf("%s must be an integer: %w", key, err)
		}
		return n, nil
	}

	boolOr := func(key string, fallback bool) (bool, error) {
		v, ok := lookup(key)
		if !ok || strings.TrimSpace(v) == "" {
			return fallback, nil
		}
		b, err := strconv.ParseBool(strings.TrimSpace(v))
		if err != nil {
			return false, fmt.Errorf("%s must be a boolean: %w", key, err)
		}
		return b, nil
	}

	appEnv := strings.ToLower(strOr("APP_ENV", EnvDev))

	appPort, err := intOr("APP_PORT", 8080)
	if err != nil {
		return Config{}, err
	}
	sftpPort, err := intOr("SFTP_PORT", 2222)
	if err != nil {
		return Config{}, err
	}
	mariaDBPort, err := intOr("MARIADB_PORT", 3306)
	if err != nil {
		return Config{}, err
	}
	auditRetentionDays, err := intOr("AUDIT_RETENTION_DAYS", 90)
	if err != nil {
		return Config{}, err
	}

	sftpEnabled, err := boolOr("SFTP_ENABLED", false)
	if err != nil {
		return Config{}, err
	}
	cookieSecure, err := boolOr("COOKIE_SECURE", appEnv == EnvProd)
	if err != nil {
		return Config{}, err
	}

	baseDomain := strOr("BASE_DOMAIN", "example.my.id")
	defaultOrigin := ""
	if appEnv == EnvDev {
		defaultOrigin = "http://localhost:5173"
	}

	defaultJWT := ""
	defaultAdminPass := ""
	if appEnv == EnvDev {
		defaultJWT = defaultDevJWTSecret
		defaultAdminPass = defaultDevAdminPassword
	}

	phpVersionsRaw := strOr("ENABLED_PHP_VERSIONS", "8.2,8.3,8.4")
	var phpVersions []string
	for _, part := range strings.Split(phpVersionsRaw, ",") {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			phpVersions = append(phpVersions, trimmed)
		}
	}

	appOrigin := strOr("APP_ORIGIN", defaultOrigin)
	defaultGoogleRedirect := ""
	defaultGitHubRedirect := ""
	if appOrigin != "" {
		defaultGoogleRedirect = appOrigin + "/api/auth/google/callback"
		defaultGitHubRedirect = appOrigin + "/api/auth/github/callback"
	}

	cfg := Config{
		AppEnv:               appEnv,
		AppPort:              appPort,
		AppBrandName:         strOr("APP_BRAND_NAME", "HostPanel"),
		AppOrigin:            appOrigin,
		BaseDomain:           baseDomain,
		PMAURL:               strOr("PMA_URL", "https://pma."+baseDomain),
		WebTerminalURL:       strOr("WEB_TERMINAL_URL", ""),
		WebTerminalUpstream:  strOr("WEB_TERMINAL_UPSTREAM", ""),
		SFTPEnabled:          sftpEnabled,
		SFTPHost:             strOr("SFTP_HOST", "sftp."+baseDomain),
		SFTPPort:             sftpPort,
		EnabledPHPVersions:   phpVersions,
		DefaultPHPVersion:    strOr("DEFAULT_PHP_VERSION", "8.3"),
		JWTSecret:            strOr("JWT_SECRET", defaultJWT),
		CookieSecure:         cookieSecure,
		AdminName:            strOr("ADMIN_NAME", "Administrator"),
		AdminUsername:        strOr("ADMIN_USERNAME", "admin"),
		AdminEmail:           strOr("ADMIN_EMAIL", "admin@"+baseDomain),
		AdminPassword:        strOr("ADMIN_PASSWORD", defaultAdminPass),
		GoogleClientID:       strOr("GOOGLE_CLIENT_ID", ""),
		GoogleClientSecret:   strOr("GOOGLE_CLIENT_SECRET", ""),
		GoogleRedirectURL:    strOr("GOOGLE_REDIRECT_URL", defaultGoogleRedirect),
		GitHubClientID:          strOr("GITHUB_CLIENT_ID", ""),
		GitHubClientSecret:      strOr("GITHUB_CLIENT_SECRET", ""),
		GitHubRedirectURL:       strOr("GITHUB_REDIRECT_URL", defaultGitHubRedirect),
		GitHubAppID:             strOr("GITHUB_APP_ID", ""),
		GitHubAppSlug:           strOr("GITHUB_APP_SLUG", ""),
		GitHubAppPrivateKeyPath: strOr("GITHUB_APP_PRIVATE_KEY_PATH", ""),
		GitHubAppWebhookSecret:  strOr("GITHUB_APP_WEBHOOK_SECRET", ""),
		TurnstileSiteKey:        strOr("TURNSTILE_SITE_KEY", ""),
		TurnstileSecretKey:   strOr("TURNSTILE_SECRET_KEY", ""),
		ResendAPIKey:         strOr("RESEND_API_KEY", ""),
		MailFrom:             strOr("MAIL_FROM", "HostPanel <no-reply@hostpanel.local>"),
		SupportWhatsAppURL:   strOr("SUPPORT_WHATSAPP_URL", ""),
		SupportEmail:         strOr("SUPPORT_EMAIL", ""),
		SQLitePath:           strOr("SQLITE_PATH", "./data/hostpanel.db"),
		BackupDirPath:        strOr("BACKUP_DIR", ""),
		AuditRetentionDays:   auditRetentionDays,
		DataDir:              strOr("DATA_DIR", ""),
		ScriptsDir:           strOr("SCRIPTS_DIR", "/usr/local/sbin/panel-scripts"),
		LXDContainerName:     strOr("LXD_CONTAINER_NAME", "hosting-server"),
		MariaDBHost:          strOr("MARIADB_HOST", "127.0.0.1"),
		MariaDBPort:          mariaDBPort,
		MariaDBAdminUser:     strOr("MARIADB_ADMIN_USER", "panel_admin"),
		MariaDBAdminPassword: strOr("MARIADB_ADMIN_PASSWORD", ""),
	}
	cfg.DataDir = cfg.HostingDataDir()

	if err := cfg.Validate(); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

func parseEnvFile(path string, dst map[string]string) (retErr error) {
	cleaned := filepath.Clean(path)
	f, err := os.Open(cleaned)
	if err != nil {
		return fmt.Errorf("open env file %s: %w", cleaned, err)
	}
	defer func() {
		if closeErr := f.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close env file %s: %w", cleaned, closeErr)
		}
	}()

	scanner := bufio.NewScanner(f)
	lineNo := 0
	for scanner.Scan() {
		lineNo++
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		line = strings.TrimPrefix(line, "export ")
		line = strings.TrimSpace(line)

		key, val, ok := strings.Cut(line, "=")
		if !ok {
			return fmt.Errorf("%s:%d: invalid env line", cleaned, lineNo)
		}
		key = strings.TrimSpace(key)
		if key == "" {
			return fmt.Errorf("%s:%d: empty env key", cleaned, lineNo)
		}
		val = strings.TrimSpace(val)
		if len(val) >= 2 {
			if (val[0] == '"' && val[len(val)-1] == '"') || (val[0] == '\'' && val[len(val)-1] == '\'') {
				val = val[1 : len(val)-1]
			}
		}
		dst[key] = val
	}
	if err := scanner.Err(); err != nil {
		return fmt.Errorf("read env file %s: %w", cleaned, err)
	}
	return nil
}

func (c Config) IsProd() bool {
	return c.AppEnv == EnvProd
}

func (c Config) IsDev() bool {
	return c.AppEnv == EnvDev
}

func (c Config) HostingDataDir() string {
	if strings.TrimSpace(c.DataDir) != "" {
		return filepath.Clean(c.DataDir)
	}
	if c.IsProd() {
		return "/srv/hostpanel/clients"
	}
	return "./data/mock-hosting"
}

func (c Config) BackupDir() string {
	if strings.TrimSpace(c.BackupDirPath) != "" {
		return filepath.Clean(c.BackupDirPath)
	}
	sqlitePath := strings.TrimSpace(c.SQLitePath)
	if sqlitePath == "" || sqlitePath == ":memory:" || strings.HasPrefix(sqlitePath, "file::memory:") {
		return filepath.Join(".", "data", "backups")
	}
	return filepath.Join(filepath.Dir(filepath.Clean(sqlitePath)), "backups")
}

func (c Config) SessionCookieName() string {
	if c.CookieSecure {
		return "__Host-hp_session"
	}
	return "hp_session"
}

func (c Config) HasPHPVersion(version string) bool {
	return slices.Contains(c.EnabledPHPVersions, version)
}

func (c Config) GoogleOAuthEnabled() bool {
	return strings.TrimSpace(c.GoogleClientID) != "" && strings.TrimSpace(c.GoogleClientSecret) != ""
}

func (c Config) GitHubOAuthEnabled() bool {
	return strings.TrimSpace(c.GitHubClientID) != "" &&
		strings.TrimSpace(c.GitHubClientSecret) != "" &&
		strings.TrimSpace(c.GitHubRedirectURL) != ""
}

func (c Config) GitHubAppEnabled() bool {
	return strings.TrimSpace(c.GitHubAppID) != "" &&
		strings.TrimSpace(c.GitHubAppSlug) != "" &&
		strings.TrimSpace(c.GitHubAppPrivateKeyPath) != ""
}

func (c Config) TurnstileEnabled() bool {
	return strings.TrimSpace(c.TurnstileSiteKey) != "" && strings.TrimSpace(c.TurnstileSecretKey) != ""
}

func (c Config) ResendEnabled() bool {
	return strings.TrimSpace(c.ResendAPIKey) != ""
}

func (c Config) EffectiveWebTerminalURL() string {
	trimmedURL := strings.TrimSpace(c.WebTerminalURL)
	if strings.TrimSpace(c.WebTerminalUpstream) != "" && (trimmedURL == "" || trimmedURL == "/terminal" || trimmedURL == "/terminal/") {
		return "/terminal/"
	}
	return trimmedURL
}

func (c Config) Validate() error {
	if c.AppEnv != EnvDev && c.AppEnv != EnvProd {
		return fmt.Errorf("APP_ENV must be %q or %q, got %q", EnvDev, EnvProd, c.AppEnv)
	}
	if c.AppPort < 1 || c.AppPort > 65535 {
		return fmt.Errorf("APP_PORT must be between 1 and 65535, got %d", c.AppPort)
	}
	if c.SFTPPort < 1 || c.SFTPPort > 65535 {
		return fmt.Errorf("SFTP_PORT must be between 1 and 65535, got %d", c.SFTPPort)
	}
	if c.MariaDBPort < 1 || c.MariaDBPort > 65535 {
		return fmt.Errorf("MARIADB_PORT must be between 1 and 65535, got %d", c.MariaDBPort)
	}
	if strings.TrimSpace(c.AppBrandName) == "" {
		return errors.New("APP_BRAND_NAME must not be empty")
	}
	if err := validateOriginURL("APP_ORIGIN", c.AppOrigin); err != nil {
		return err
	}
	if err := validateBaseDomain(c.BaseDomain); err != nil {
		return err
	}
	if err := validateHTTPURL("PMA_URL", c.PMAURL); err != nil {
		return err
	}
	if c.WebTerminalUpstream != "" {
		if err := validateHTTPURL("WEB_TERMINAL_UPSTREAM", c.WebTerminalUpstream); err != nil {
			return err
		}
	}
	if c.WebTerminalURL != "" {
		if c.WebTerminalURL == "/terminal" || c.WebTerminalURL == "/terminal/" {
			if strings.TrimSpace(c.WebTerminalUpstream) == "" {
				return errors.New("WEB_TERMINAL_UPSTREAM must be set when WEB_TERMINAL_URL uses /terminal/")
			}
		} else if err := validateHTTPURL("WEB_TERMINAL_URL", c.WebTerminalURL); err != nil {
			return err
		}
	}
	if c.SFTPEnabled && strings.TrimSpace(c.SFTPHost) == "" {
		return errors.New("SFTP_HOST must not be empty when SFTP_ENABLED=true")
	}
	if len(c.EnabledPHPVersions) == 0 {
		return errors.New("ENABLED_PHP_VERSIONS must not be empty")
	}

	seenPHP := make(map[string]struct{}, len(c.EnabledPHPVersions))
	for _, v := range c.EnabledPHPVersions {
		if _, ok := supportedPHPSet[v]; !ok {
			return fmt.Errorf("unsupported PHP version %q in ENABLED_PHP_VERSIONS", v)
		}
		if _, dup := seenPHP[v]; dup {
			return fmt.Errorf("duplicate PHP version %q in ENABLED_PHP_VERSIONS", v)
		}
		seenPHP[v] = struct{}{}
	}
	if !c.HasPHPVersion(c.DefaultPHPVersion) {
		return fmt.Errorf("DEFAULT_PHP_VERSION %q must be in ENABLED_PHP_VERSIONS", c.DefaultPHPVersion)
	}

	if len(c.JWTSecret) < 32 {
		return errors.New("JWT_SECRET must be at least 32 characters")
	}
	if c.IsProd() && (c.JWTSecret == defaultDevJWTSecret || strings.Contains(strings.ToLower(c.JWTSecret), "change-me")) {
		return errors.New("JWT_SECRET must not use a default or placeholder value in prod")
	}

	if strings.TrimSpace(c.AdminName) == "" {
		return errors.New("ADMIN_NAME must not be empty")
	}
	if !adminUsernameRe.MatchString(c.AdminUsername) {
		return fmt.Errorf("ADMIN_USERNAME %q must match ^[a-z][a-z0-9]{2,15}$", c.AdminUsername)
	}
	addr, err := mail.ParseAddress(c.AdminEmail)
	if err != nil || addr.Address != c.AdminEmail {
		return fmt.Errorf("ADMIN_EMAIL %q is not a valid email address", c.AdminEmail)
	}
	if len(c.AdminPassword) < 8 {
		return errors.New("ADMIN_PASSWORD must be at least 8 characters")
	}
	if c.IsProd() && c.AdminPassword == defaultDevAdminPassword {
		return errors.New("ADMIN_PASSWORD must not use the default password in prod")
	}

	hasGoogleID := strings.TrimSpace(c.GoogleClientID) != ""
	hasGoogleSecret := strings.TrimSpace(c.GoogleClientSecret) != ""
	if hasGoogleID != hasGoogleSecret {
		return errors.New("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must both be set when enabling Google OAuth")
	}
	if c.GoogleOAuthEnabled() {
		if err := validateHTTPURL("GOOGLE_REDIRECT_URL", c.GoogleRedirectURL); err != nil {
			return err
		}
	}

	hasGitHubID := strings.TrimSpace(c.GitHubClientID) != ""
	hasGitHubSecret := strings.TrimSpace(c.GitHubClientSecret) != ""
	if hasGitHubID != hasGitHubSecret {
		return errors.New("GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must both be set when enabling GitHub OAuth")
	}
	if hasGitHubID && hasGitHubSecret {
		if err := validateHTTPURL("GITHUB_REDIRECT_URL", c.GitHubRedirectURL); err != nil {
			return err
		}
	}

	hasGitHubAppID := strings.TrimSpace(c.GitHubAppID) != ""
	hasGitHubAppSlug := strings.TrimSpace(c.GitHubAppSlug) != ""
	hasGitHubAppKey := strings.TrimSpace(c.GitHubAppPrivateKeyPath) != ""
	if hasGitHubAppID || hasGitHubAppSlug || hasGitHubAppKey {
		if !hasGitHubAppID || !hasGitHubAppSlug || !hasGitHubAppKey {
			return errors.New("GITHUB_APP_ID, GITHUB_APP_SLUG, and GITHUB_APP_PRIVATE_KEY_PATH must all be set when enabling GitHub App")
		}
		appID, err := strconv.ParseInt(strings.TrimSpace(c.GitHubAppID), 10, 64)
		if err != nil || appID <= 0 {
			return fmt.Errorf("GITHUB_APP_ID %q must be a positive integer", c.GitHubAppID)
		}
		if !githubAppSlugRe.MatchString(strings.TrimSpace(c.GitHubAppSlug)) {
			return fmt.Errorf("GITHUB_APP_SLUG %q must contain only letters, numbers, and hyphens", c.GitHubAppSlug)
		}
	}

	hasTurnstileSite := strings.TrimSpace(c.TurnstileSiteKey) != ""
	hasTurnstileSecret := strings.TrimSpace(c.TurnstileSecretKey) != ""
	if hasTurnstileSite != hasTurnstileSecret {
		return errors.New("TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must both be set when enabling Turnstile")
	}

	if c.ResendEnabled() {
		if _, err := mail.ParseAddress(strings.TrimSpace(c.MailFrom)); err != nil {
			return fmt.Errorf("MAIL_FROM %q is not a valid email address", c.MailFrom)
		}
	}
	if c.SupportWhatsAppURL != "" {
		if err := validateHTTPSURL("SUPPORT_WHATSAPP_URL", c.SupportWhatsAppURL); err != nil {
			return err
		}
	}
	if c.SupportEmail != "" {
		addr, err := mail.ParseAddress(c.SupportEmail)
		if err != nil || addr.Address != c.SupportEmail {
			return fmt.Errorf("SUPPORT_EMAIL %q is not a valid email address", c.SupportEmail)
		}
	}

	if strings.TrimSpace(c.SQLitePath) == "" {
		return errors.New("SQLITE_PATH must not be empty")
	}
	if c.AuditRetentionDays < 7 {
		return fmt.Errorf("AUDIT_RETENTION_DAYS must be at least 7, got %d", c.AuditRetentionDays)
	}
	dataDir := c.HostingDataDir()
	if strings.TrimSpace(dataDir) == "" {
		return errors.New("DATA_DIR must not be empty")
	}
	if c.IsProd() && !filepath.IsAbs(dataDir) {
		return fmt.Errorf("DATA_DIR %q must be an absolute path in prod", dataDir)
	}
	if strings.TrimSpace(c.ScriptsDir) == "" {
		return errors.New("SCRIPTS_DIR must not be empty")
	}
	if c.IsProd() && !filepath.IsAbs(c.ScriptsDir) {
		return fmt.Errorf("SCRIPTS_DIR %q must be an absolute path in prod", c.ScriptsDir)
	}
	if !lxdContainerNameRe.MatchString(c.LXDContainerName) {
		return fmt.Errorf("LXD_CONTAINER_NAME %q is invalid", c.LXDContainerName)
	}
	if strings.TrimSpace(c.MariaDBHost) == "" {
		return errors.New("MARIADB_HOST must not be empty")
	}
	if strings.TrimSpace(c.MariaDBAdminUser) == "" {
		return errors.New("MARIADB_ADMIN_USER must not be empty")
	}
	if c.IsProd() && (strings.TrimSpace(c.MariaDBAdminPassword) == "" || c.MariaDBAdminPassword == placeholderMariaDBPass) {
		return errors.New("MARIADB_ADMIN_PASSWORD must be set to a non-placeholder value in prod")
	}

	return nil
}

func validateOriginURL(name, raw string) error {
	if strings.TrimSpace(raw) == "" {
		return fmt.Errorf("%s must not be empty", name)
	}
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("%s is invalid: %w", name, err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return fmt.Errorf("%s must use http or https scheme", name)
	}
	if u.Host == "" {
		return fmt.Errorf("%s must include a host", name)
	}
	if (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return fmt.Errorf("%s must be an origin without path, query, or fragment", name)
	}
	if strings.HasSuffix(raw, "/") {
		return fmt.Errorf("%s must not have a trailing slash", name)
	}
	return nil
}

func validateHTTPURL(name, raw string) error {
	if strings.TrimSpace(raw) == "" {
		return fmt.Errorf("%s must not be empty", name)
	}
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("%s is invalid: %w", name, err)
	}
	if (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("%s must be an http or https URL with a host", name)
	}
	return nil
}

func validateHTTPSURL(name, raw string) error {
	if strings.TrimSpace(raw) == "" {
		return fmt.Errorf("%s must not be empty", name)
	}
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("%s is invalid: %w", name, err)
	}
	if !strings.EqualFold(u.Scheme, "https") || u.Host == "" {
		return fmt.Errorf("%s must be an https URL with a host", name)
	}
	return nil
}

func validateBaseDomain(domain string) error {
	if strings.TrimSpace(domain) == "" {
		return errors.New("BASE_DOMAIN must not be empty")
	}
	if strings.ContainsAny(domain, " \t\r\n/") || strings.Contains(domain, "://") {
		return fmt.Errorf("BASE_DOMAIN %q must be a bare hostname", domain)
	}
	return nil
}
