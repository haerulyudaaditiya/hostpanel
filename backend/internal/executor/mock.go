package executor

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"hostpanel/internal/config"
)

type MockExecutor struct {
	dataDir            string
	baseDomain         string
	enabledPHPVersions []string
	sftpEnabled        bool
	webTerminalEnabled bool

	mu             sync.Mutex
	suspended      map[string]bool
	vhosts         map[string]string
	vhostOptions   map[string]VhostOptions
	phpConfigs     map[string]PHPConfig
	databases      map[string]string
	dbPasswords    map[string]string
	dbSizes        map[string]int64
	dbDumps        map[string][]byte
	sftpPasswords  map[string]string
	serviceStarted map[string]time.Time
	gitDeployHook       func(ctx context.Context, req GitDeployRequest) (GitDeployResult, error)
	cronHook            func(ctx context.Context, req RunCronJobInput) (RunCronJobResult, error)
	frameworkActionHook func(ctx context.Context, req RunFrameworkActionInput) (RunFrameworkActionResult, error)
}

func NewMockExecutor(cfg config.Config) (*MockExecutor, error) {
	rawDir := cfg.HostingDataDir()
	if strings.TrimSpace(rawDir) == "" {
		return nil, fmt.Errorf("%w: DATA_DIR must not be empty", ErrInvalidInput)
	}
	if err := ValidateBaseDomain(cfg.BaseDomain); err != nil {
		return nil, err
	}
	absDir, err := filepath.Abs(filepath.Clean(rawDir))
	if err != nil {
		return nil, fmt.Errorf("resolve mock data dir: %w", err)
	}

	now := time.Now()
	return &MockExecutor{
		dataDir:            absDir,
		baseDomain:         cfg.BaseDomain,
		enabledPHPVersions: slices.Clone(cfg.EnabledPHPVersions),
		sftpEnabled:        cfg.SFTPEnabled,
		webTerminalEnabled: cfg.EffectiveWebTerminalURL() != "",
		suspended:          make(map[string]bool),
		vhosts:             make(map[string]string),
		vhostOptions:       make(map[string]VhostOptions),
		phpConfigs:         make(map[string]PHPConfig),
		databases:          make(map[string]string),
		dbPasswords:        make(map[string]string),
		dbSizes:            make(map[string]int64),
		dbDumps:            make(map[string][]byte),
		sftpPasswords:      make(map[string]string),
		serviceStarted: map[string]time.Time{
			"apache2":    now.Add(-4*24*time.Hour - 3*time.Hour),
			"php8.2-fpm": now.Add(-4*24*time.Hour - 3*time.Hour),
			"php8.3-fpm": now.Add(-4*24*time.Hour - 3*time.Hour),
			"php8.4-fpm": now.Add(-4*24*time.Hour - 3*time.Hour),
			"mariadb":    now.Add(-4*24*time.Hour - 3*time.Hour),
			"ssh":        now.Add(-4*24*time.Hour - 3*time.Hour),
		},
	}, nil
}

func (m *MockExecutor) ProvisionUser(ctx context.Context, username, sftpPassword string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidateSecret(sftpPassword); err != nil {
		return err
	}

	userDir, err := m.safeJoin(username)
	if err != nil {
		return err
	}
	logsDir, err := m.safeJoin(username, ".logs")
	if err != nil {
		return err
	}
	tmpDir, err := m.safeJoin(username, ".tmp")
	if err != nil {
		return err
	}
	errorLogPath, err := m.safeJoin(username, ".logs", "error.log")
	if err != nil {
		return err
	}

	if err := os.MkdirAll(userDir, 0o750); err != nil {
		return fmt.Errorf("create mock user dir: %w", err)
	}
	if err := os.MkdirAll(logsDir, 0o750); err != nil {
		return fmt.Errorf("create mock logs dir: %w", err)
	}
	if err := os.MkdirAll(tmpDir, 0o700); err != nil {
		return fmt.Errorf("create mock tmp dir: %w", err)
	}

	// #nosec G304 -- errorLogPath is validated via safeJoin inside m.dataDir
	f, err := os.OpenFile(errorLogPath, os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("create mock error.log: %w", err)
	}
	if closeErr := f.Close(); closeErr != nil {
		return fmt.Errorf("close mock error.log: %w", closeErr)
	}

	m.mu.Lock()
	m.sftpPasswords[username] = sftpPassword
	m.suspended[username] = false
	m.mu.Unlock()
	return nil
}

func (m *MockExecutor) SuspendUser(ctx context.Context, username string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateUsername(username); err != nil {
		return err
	}
	m.mu.Lock()
	m.suspended[username] = true
	m.mu.Unlock()
	return nil
}

func (m *MockExecutor) UnsuspendUser(ctx context.Context, username string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateUsername(username); err != nil {
		return err
	}
	m.mu.Lock()
	m.suspended[username] = false
	m.mu.Unlock()
	return nil
}

func (m *MockExecutor) DeleteUser(ctx context.Context, username string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateUsername(username); err != nil {
		return err
	}
	userDir, err := m.safeJoin(username)
	if err != nil {
		return err
	}
	if err := os.RemoveAll(userDir); err != nil {
		return fmt.Errorf("remove mock user dir: %w", err)
	}

	m.mu.Lock()
	delete(m.suspended, username)
	delete(m.sftpPasswords, username)
	delete(m.phpConfigs, username)
	prefix := username + ":"
	for key := range m.vhosts {
		if strings.HasPrefix(key, prefix) {
			delete(m.vhosts, key)
			delete(m.vhostOptions, key)
		}
	}
	m.mu.Unlock()
	return nil
}

func (m *MockExecutor) AddVhost(ctx context.Context, username, subdomain, phpVersion string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidateSubdomain(subdomain); err != nil {
		return err
	}
	if err := ValidatePHPVersion(phpVersion, m.enabledPHPVersions); err != nil {
		return err
	}

	publicHTML, err := m.safeJoin(username, subdomain, "public_html")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(publicHTML, 0o750); err != nil {
		return fmt.Errorf("create mock public_html: %w", err)
	}

	indexHTML, err := m.safeJoin(username, subdomain, "public_html", "index.html")
	if err != nil {
		return err
	}
	indexPHP, err := m.safeJoin(username, subdomain, "public_html", "index.php")
	if err != nil {
		return err
	}

	_, errHTML := os.Stat(indexHTML)
	_, errPHP := os.Stat(indexPHP)
	if errors.Is(errHTML, os.ErrNotExist) && errors.Is(errPHP, os.ErrNotExist) {
		starter := fmt.Sprintf("<!doctype html><html><body><h1>%s.%s</h1></body></html>\n", subdomain, m.baseDomain)
		if err := os.WriteFile(indexHTML, []byte(starter), 0o600); err != nil {
			return fmt.Errorf("write starter index.html: %w", err)
		}
	}

	m.mu.Lock()
	m.vhosts[username+":"+subdomain] = phpVersion
	m.mu.Unlock()
	return nil
}

func (m *MockExecutor) SwitchVhostPHP(ctx context.Context, username, subdomain, phpVersion string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidateSubdomain(subdomain); err != nil {
		return err
	}
	if err := ValidatePHPVersion(phpVersion, m.enabledPHPVersions); err != nil {
		return err
	}

	m.mu.Lock()
	m.vhosts[username+":"+subdomain] = phpVersion
	m.mu.Unlock()
	return nil
}

func (m *MockExecutor) UpdateVhostConfig(ctx context.Context, username, subdomain, phpVersion string, opts VhostOptions) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidateSubdomain(subdomain); err != nil {
		return err
	}
	if err := ValidatePHPVersion(phpVersion, m.enabledPHPVersions); err != nil {
		return err
	}
	if err := ValidateDocrootSubpath(opts.DocrootSubpath); err != nil {
		return err
	}

	parts := []string{username, subdomain, "public_html"}
	if opts.DocrootSubpath != "" {
		parts = append(parts, strings.Split(opts.DocrootSubpath, "/")...)
	}
	curParts := []string{}
	for _, seg := range parts {
		curParts = append(curParts, seg)
		target, err := m.safeJoin(curParts...)
		if err != nil {
			return err
		}
		info, statErr := os.Lstat(target)
		if errors.Is(statErr, os.ErrNotExist) {
			break
		}
		if statErr != nil {
			return fmt.Errorf("lstat docroot path: %w", statErr)
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("%w: symlink detected in docroot path", ErrInvalidInput)
		}
		if !info.IsDir() {
			return fmt.Errorf("%w: docroot path is not a directory", ErrInvalidInput)
		}
	}

	m.mu.Lock()
	key := username + ":" + subdomain
	m.vhosts[key] = phpVersion
	m.vhostOptions[key] = opts
	m.mu.Unlock()
	return nil
}

func (m *MockExecutor) UpdateUserPHPConfig(ctx context.Context, username string, cfg PHPConfig) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidatePHPConfig(cfg); err != nil {
		return err
	}

	m.mu.Lock()
	m.phpConfigs[username] = cfg
	m.mu.Unlock()
	return nil
}

func (m *MockExecutor) GetUserPHPConfig(username string) (PHPConfig, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	cfg, ok := m.phpConfigs[username]
	return cfg, ok
}

func (m *MockExecutor) ListPHPExtensions(ctx context.Context, phpVersion string) ([]string, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if err := ValidatePHPVersion(phpVersion, m.enabledPHPVersions); err != nil {
		return nil, err
	}
	return []string{
		"bcmath",
		"ctype",
		"curl",
		"dom",
		"exif",
		"fileinfo",
		"gd",
		"iconv",
		"intl",
		"json",
		"mbstring",
		"mysqli",
		"mysqlnd",
		"openssl",
		"pdo_mysql",
		"pdo_sqlite",
		"session",
		"simplexml",
		"sodium",
		"sqlite3",
		"xml",
		"xmlreader",
		"xmlwriter",
		"Zend OPcache",
		"zip",
		"zlib",
	}, nil
}

func (m *MockExecutor) DeleteVhost(ctx context.Context, username, subdomain string, deleteFiles bool) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidateSubdomain(subdomain); err != nil {
		return err
	}

	m.mu.Lock()
	key := username + ":" + subdomain
	delete(m.vhosts, key)
	delete(m.vhostOptions, key)
	m.mu.Unlock()

	if deleteFiles {
		vhostDir, err := m.safeJoin(username, subdomain)
		if err != nil {
			return err
		}
		if err := os.RemoveAll(vhostDir); err != nil {
			return fmt.Errorf("remove mock vhost dir: %w", err)
		}
	}
	return nil
}

func (m *MockExecutor) ResetSFTPPassword(ctx context.Context, username, newPassword string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if !m.sftpEnabled {
		return ErrFeatureDisabled
	}
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidateSecret(newPassword); err != nil {
		return err
	}

	m.mu.Lock()
	m.sftpPasswords[username] = newPassword
	m.mu.Unlock()
	return nil
}

func (m *MockExecutor) CreateDatabase(ctx context.Context, dbName, dbUser, password string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateDBIdentifier(dbName); err != nil {
		return err
	}
	if err := ValidateDBIdentifier(dbUser); err != nil {
		return err
	}
	if err := ValidateSecret(password); err != nil {
		return err
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	if _, exists := m.databases[dbName]; exists {
		return fmt.Errorf("%w: database %q", ErrAlreadyExists, dbName)
	}
	m.databases[dbName] = dbUser
	m.dbPasswords[dbUser] = password
	return nil
}

func (m *MockExecutor) ResetDatabasePassword(ctx context.Context, dbUser, newPassword string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateDBIdentifier(dbUser); err != nil {
		return err
	}
	if err := ValidateSecret(newPassword); err != nil {
		return err
	}

	m.mu.Lock()
	m.dbPasswords[dbUser] = newPassword
	m.mu.Unlock()
	return nil
}

func (m *MockExecutor) DeleteDatabase(ctx context.Context, dbName, dbUser string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateDBIdentifier(dbName); err != nil {
		return err
	}
	if err := ValidateDBIdentifier(dbUser); err != nil {
		return err
	}

	m.mu.Lock()
	delete(m.databases, dbName)
	delete(m.dbPasswords, dbUser)
	delete(m.dbSizes, dbName)
	delete(m.dbDumps, dbName)
	m.mu.Unlock()
	return nil
}

func (m *MockExecutor) SetDatabaseDump(dbName string, sqlBytes []byte) {
	m.mu.Lock()
	if m.dbDumps == nil {
		m.dbDumps = make(map[string][]byte)
	}
	m.dbDumps[dbName] = slices.Clone(sqlBytes)
	m.mu.Unlock()
}

func (m *MockExecutor) GetDatabaseDump(dbName string) ([]byte, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.dbDumps[dbName]
	return slices.Clone(b), ok
}

func (m *MockExecutor) DumpDatabase(ctx context.Context, dbName string, dst io.Writer, maxBytes int64) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateDBIdentifier(dbName); err != nil {
		return err
	}
	if dst == nil {
		return fmt.Errorf("%w: dump destination writer is required", ErrInvalidInput)
	}
	if maxBytes <= 0 {
		maxBytes = defaultMaxDumpBytes
	}

	m.mu.Lock()
	_, exists := m.databases[dbName]
	raw, hasDump := m.dbDumps[dbName]
	var data []byte
	if hasDump {
		data = slices.Clone(raw)
	} else {
		data = []byte(fmt.Sprintf("-- HostPanel mock dump for %s\nSELECT 1;\n", dbName))
	}
	m.mu.Unlock()

	if !exists {
		return fmt.Errorf("%w: database %q", ErrNotFound, dbName)
	}
	if int64(len(data)) > maxBytes {
		return ErrDumpTooLarge
	}
	_, err := dst.Write(data)
	return err
}

func (m *MockExecutor) RestoreDatabase(ctx context.Context, dbName string, sqlData io.Reader) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateDBIdentifier(dbName); err != nil {
		return err
	}
	if sqlData == nil {
		return fmt.Errorf("%w: restore SQL reader is required", ErrInvalidInput)
	}

	data, err := io.ReadAll(io.LimitReader(sqlData, defaultMaxDumpBytes+1))
	if err != nil {
		return fmt.Errorf("read restore sql: %w", err)
	}
	if int64(len(data)) > defaultMaxDumpBytes {
		return ErrDumpTooLarge
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	if _, exists := m.databases[dbName]; !exists {
		return fmt.Errorf("%w: database %q", ErrNotFound, dbName)
	}
	m.dbDumps[dbName] = data
	return nil
}

func (m *MockExecutor) SetGitDeployHook(fn func(ctx context.Context, req GitDeployRequest) (GitDeployResult, error)) {
	m.mu.Lock()
	m.gitDeployHook = fn
	m.mu.Unlock()
}

func (m *MockExecutor) GitDeploy(ctx context.Context, req GitDeployRequest) (GitDeployResult, error) {
	if err := ctx.Err(); err != nil {
		return GitDeployResult{}, err
	}
	if err := ValidateUsername(req.Username); err != nil {
		return GitDeployResult{}, err
	}
	if err := ValidateSubdomain(req.Subdomain); err != nil {
		return GitDeployResult{}, err
	}
	if err := ValidateGitRepoFullName(req.RepoFullName); err != nil {
		return GitDeployResult{}, err
	}
	if err := ValidateGitBranch(req.Branch); err != nil {
		return GitDeployResult{}, err
	}
	if err := ValidateGitHubToken(req.AccessToken); err != nil {
		return GitDeployResult{}, err
	}
	phpVersion := strings.TrimSpace(req.PHPVersion)
	if phpVersion != "" {
		if err := ValidatePHPVersion(phpVersion, m.enabledPHPVersions); err != nil {
			return GitDeployResult{}, err
		}
	}
	preset := strings.TrimSpace(req.PostDeployPreset)
	if preset == "" {
		preset = "none"
	}
	if err := ValidateGitPostDeployPreset(preset); err != nil {
		return GitDeployResult{}, err
	}

	m.mu.Lock()
	hook := m.gitDeployHook
	m.mu.Unlock()
	if hook != nil {
		res, err := hook(ctx, req)
		res.Output = sanitizeGitOutput(res.Output, req.AccessToken)
		if err != nil {
			return res, errors.New(strings.ReplaceAll(err.Error(), req.AccessToken, "[REDACTED]"))
		}
		return res, nil
	}

	publicHTML, err := m.safeJoin(req.Username, req.Subdomain, "public_html")
	if err != nil {
		return GitDeployResult{}, err
	}
	if err := os.MkdirAll(publicHTML, 0o750); err != nil {
		return GitDeployResult{}, fmt.Errorf("create mock public_html: %w", err)
	}
	markerPath, err := m.safeJoin(req.Username, req.Subdomain, "public_html", ".hostpanel-git-deploy")
	if err != nil {
		return GitDeployResult{}, err
	}
	content := fmt.Sprintf("repo=%s\nbranch=%s\nphp_version=%s\npost_deploy_preset=%s\n", req.RepoFullName, req.Branch, phpVersion, preset)
	if err := os.WriteFile(markerPath, []byte(content), 0o600); err != nil {
		return GitDeployResult{}, fmt.Errorf("write mock git deploy marker: %w", err)
	}

	rawOut := fmt.Sprintf("Deployed %s (%s) to %s/public_html", req.RepoFullName, req.Branch, req.Subdomain)
	return GitDeployResult{
		CommitSHA:     "mock123",
		CommitMessage: fmt.Sprintf("deploy %s@%s", req.RepoFullName, req.Branch),
		Output:        sanitizeGitOutput(rawOut, req.AccessToken),
	}, nil
}

func (m *MockExecutor) SetRunCronJobHook(fn func(ctx context.Context, req RunCronJobInput) (RunCronJobResult, error)) {
	m.mu.Lock()
	m.cronHook = fn
	m.mu.Unlock()
}

func (m *MockExecutor) RunCronJob(ctx context.Context, req RunCronJobInput) (RunCronJobResult, error) {
	if err := ctx.Err(); err != nil {
		return RunCronJobResult{}, err
	}
	if err := ValidateUsername(req.Username); err != nil {
		return RunCronJobResult{}, err
	}
	if err := ValidateSubdomain(req.Subdomain); err != nil {
		return RunCronJobResult{}, err
	}
	phpVersion := strings.TrimSpace(req.PHPVersion)
	if phpVersion == "" {
		phpVersion = "8.3"
	}
	if err := ValidatePHPVersion(phpVersion, m.enabledPHPVersions); err != nil {
		return RunCronJobResult{}, err
	}
	if err := ValidateCronCommand(req.CommandType, req.CommandTarget); err != nil {
		return RunCronJobResult{}, err
	}

	m.mu.Lock()
	hook := m.cronHook
	m.mu.Unlock()
	if hook != nil {
		res, err := hook(ctx, req)
		res.Output = truncateCronOutput(res.Output)
		return res, err
	}

	label := req.CommandType
	if req.CommandTarget != "" {
		label = req.CommandType + " " + req.CommandTarget
	}
	return RunCronJobResult{
		Output:     truncateCronOutput(fmt.Sprintf("[mock] ran %s on %s (php %s)", label, req.Subdomain, phpVersion)),
		ExitCode:   0,
		DurationMS: 12,
	}, nil
}

func (m *MockExecutor) SetRunFrameworkActionHook(fn func(ctx context.Context, req RunFrameworkActionInput) (RunFrameworkActionResult, error)) {
	m.mu.Lock()
	m.frameworkActionHook = fn
	m.mu.Unlock()
}

func (m *MockExecutor) RunFrameworkAction(ctx context.Context, req RunFrameworkActionInput) (RunFrameworkActionResult, error) {
	if err := ctx.Err(); err != nil {
		return RunFrameworkActionResult{}, err
	}
	if err := ValidateUsername(req.Username); err != nil {
		return RunFrameworkActionResult{}, err
	}
	if err := ValidateSubdomain(req.Subdomain); err != nil {
		return RunFrameworkActionResult{}, err
	}
	phpVersion := strings.TrimSpace(req.PHPVersion)
	if phpVersion == "" {
		phpVersion = "8.3"
	}
	if err := ValidatePHPVersion(phpVersion, m.enabledPHPVersions); err != nil {
		return RunFrameworkActionResult{}, err
	}
	if err := ValidateFrameworkAction(req.Action); err != nil {
		return RunFrameworkActionResult{}, err
	}

	m.mu.Lock()
	hook := m.frameworkActionHook
	m.mu.Unlock()
	if hook != nil {
		res, err := hook(ctx, req)
		res.Output = truncateCronOutput(res.Output)
		return res, err
	}

	return RunFrameworkActionResult{
		Output:     truncateCronOutput(fmt.Sprintf("[mock] framework action %s on %s (php %s)", req.Action, req.Subdomain, phpVersion)),
		ExitCode:   0,
		DurationMS: 18,
	}, nil
}

func (m *MockExecutor) SetDatabaseSize(dbName string, bytes int64) {
	m.mu.Lock()
	if m.dbSizes == nil {
		m.dbSizes = make(map[string]int64)
	}
	m.dbSizes[dbName] = bytes
	m.mu.Unlock()
}

func (m *MockExecutor) GetDatabaseSizes(ctx context.Context, dbNames []string) (map[string]int64, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if len(dbNames) == 0 {
		return map[string]int64{}, nil
	}

	seen := make(map[string]struct{}, len(dbNames))
	unique := make([]string, 0, len(dbNames))
	for _, name := range dbNames {
		if err := ValidateDBIdentifier(name); err != nil {
			return nil, err
		}
		if _, exists := seen[name]; exists {
			continue
		}
		seen[name] = struct{}{}
		unique = append(unique, name)
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	sizes := make(map[string]int64, len(unique))
	for _, name := range unique {
		sizes[name] = m.dbSizes[name]
	}
	return sizes, nil
}

func (m *MockExecutor) CheckServices(ctx context.Context) (ServiceStatus, error) {
	if err := ctx.Err(); err != nil {
		return ServiceStatus{}, err
	}
	sshStatus := "disabled"
	if m.sftpEnabled {
		sshStatus = "active"
	}
	terminalStatus := "disabled"
	if m.webTerminalEnabled {
		terminalStatus = "active"
	}
	return ServiceStatus{
		Container:   "running",
		Apache:      "active",
		MariaDB:     "active",
		SSH:         sshStatus,
		WebTerminal: terminalStatus,
		Cloudflared: "active",
	}, nil
}

func (m *MockExecutor) GetContainerHealth(ctx context.Context) (ContainerHealth, error) {
	if err := ctx.Err(); err != nil {
		return ContainerHealth{}, err
	}

	m.mu.Lock()
	now := time.Now()
	uptimeFor := func(name string) int64 {
		started, ok := m.serviceStarted[name]
		if !ok {
			return 0
		}
		sec := int64(now.Sub(started).Seconds())
		if sec < 0 {
			return 0
		}
		return sec
	}
	sshState := "inactive"
	sshSub := "dead"
	sshUptime := int64(0)
	if m.sftpEnabled {
		sshState = "active"
		sshSub = "running"
		sshUptime = uptimeFor("ssh")
	}
	services := []SystemServiceInfo{
		{Name: "apache2", Label: "Apache2", ActiveState: "active", SubState: "running", UptimeSeconds: uptimeFor("apache2"), Controllable: true},
		{Name: "php8.2-fpm", Label: "PHP 8.2 FPM", ActiveState: "active", SubState: "running", UptimeSeconds: uptimeFor("php8.2-fpm"), Controllable: true},
		{Name: "php8.3-fpm", Label: "PHP 8.3 FPM", ActiveState: "active", SubState: "running", UptimeSeconds: uptimeFor("php8.3-fpm"), Controllable: true},
		{Name: "php8.4-fpm", Label: "PHP 8.4 FPM", ActiveState: "active", SubState: "running", UptimeSeconds: uptimeFor("php8.4-fpm"), Controllable: true},
		{Name: "mariadb", Label: "MariaDB", ActiveState: "active", SubState: "running", UptimeSeconds: uptimeFor("mariadb"), Controllable: false},
		{Name: "ssh", Label: "SSH (SFTP)", ActiveState: sshState, SubState: sshSub, UptimeSeconds: sshUptime, Controllable: false},
	}
	m.mu.Unlock()

	const totalBytes uint64 = 50 * 1024 * 1024 * 1024
	const usedBytes uint64 = 12400 * 1024 * 1024
	return ContainerHealth{
		Name:  "hosting-server",
		State: "running",
		Disk: ContainerDisk{
			Available:  true,
			TotalBytes: totalBytes,
			UsedBytes:  usedBytes,
			AvailBytes: totalBytes - usedBytes,
			Percent:    24.2,
		},
		Services: services,
	}, nil
}

func (m *MockExecutor) ControlService(ctx context.Context, service, action string) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if err := ValidateControllableService(service); err != nil {
		return "", err
	}
	if err := ValidateServiceAction(action); err != nil {
		return "", err
	}
	if action == "restart" {
		m.mu.Lock()
		m.serviceStarted[service] = time.Now()
		m.mu.Unlock()
	}
	return "active", nil
}

func (m *MockExecutor) Close() error {
	return nil
}

func (m *MockExecutor) safeJoin(parts ...string) (string, error) {
	allParts := append([]string{m.dataDir}, parts...)
	joined := filepath.Clean(filepath.Join(allParts...))
	if joined == m.dataDir || !strings.HasPrefix(joined, m.dataDir+string(os.PathSeparator)) {
		return "", fmt.Errorf("%w: path escapes data directory", ErrInvalidInput)
	}
	return joined, nil
}
