package executor

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"hostpanel/internal/config"

	"github.com/go-sql-driver/mysql"
)

type commandRunner func(ctx context.Context, stdin string, name string, args ...string) ([]byte, error)
type streamCommandRunner func(ctx context.Context, stdin io.Reader, stdout io.Writer, name string, args ...string) ([]byte, error)

const (
	mariaDBUserResourceLimits = "WITH MAX_USER_CONNECTIONS 15 MAX_QUERIES_PER_HOUR 5000 MAX_UPDATES_PER_HOUR 1000 MAX_CONNECTIONS_PER_HOUR 500"
	defaultMaxDumpBytes       = 200 * 1024 * 1024
	maxStreamStderrBytes      = 64 * 1024
)

type sqlRows interface {
	Next() bool
	Scan(dest ...any) error
	Err() error
	Close() error
}

type sqlClient interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryContext(ctx context.Context, query string, args ...any) (sqlRows, error)
	PingContext(ctx context.Context) error
	Close() error
}

type stdSQLClient struct {
	db *sql.DB
}

func (c stdSQLClient) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	return c.db.ExecContext(ctx, query, args...)
}

func (c stdSQLClient) QueryContext(ctx context.Context, query string, args ...any) (sqlRows, error) {
	return c.db.QueryContext(ctx, query, args...)
}

func (c stdSQLClient) PingContext(ctx context.Context) error {
	return c.db.PingContext(ctx)
}

func (c stdSQLClient) Close() error {
	return c.db.Close()
}

type LinuxExecutor struct {
	scriptsDir         string
	baseDomain         string
	containerName      string
	enabledPHPVersions []string
	sftpEnabled        bool
	webTerminalEnabled bool
	run                commandRunner
	runStream          streamCommandRunner
	db                 sqlClient
}

func NewLinuxExecutor(cfg config.Config) (*LinuxExecutor, error) {
	scriptsDir := filepath.Clean(strings.TrimSpace(cfg.ScriptsDir))
	if !filepath.IsAbs(scriptsDir) {
		return nil, fmt.Errorf("%w: SCRIPTS_DIR must be an absolute path", ErrInvalidInput)
	}
	if err := ValidateBaseDomain(cfg.BaseDomain); err != nil {
		return nil, err
	}
	if err := ValidateContainerName(cfg.LXDContainerName); err != nil {
		return nil, err
	}

	mysqlCfg := mysql.NewConfig()
	mysqlCfg.User = cfg.MariaDBAdminUser
	mysqlCfg.Passwd = cfg.MariaDBAdminPassword
	mysqlCfg.Net = "tcp"
	mysqlCfg.Addr = net.JoinHostPort(cfg.MariaDBHost, strconv.Itoa(cfg.MariaDBPort))
	mysqlCfg.InterpolateParams = true
	mysqlCfg.Timeout = 5 * time.Second
	mysqlCfg.ReadTimeout = 10 * time.Second
	mysqlCfg.WriteTimeout = 10 * time.Second

	db, err := sql.Open("mysql", mysqlCfg.FormatDSN())
	if err != nil {
		return nil, fmt.Errorf("open mariadb client: %w", err)
	}
	db.SetMaxOpenConns(5)
	db.SetMaxIdleConns(2)
	db.SetConnMaxLifetime(5 * time.Minute)

	return &LinuxExecutor{
		scriptsDir:         scriptsDir,
		baseDomain:         cfg.BaseDomain,
		containerName:      cfg.LXDContainerName,
		enabledPHPVersions: slices.Clone(cfg.EnabledPHPVersions),
		sftpEnabled:        cfg.SFTPEnabled,
		webTerminalEnabled: cfg.EffectiveWebTerminalURL() != "",
		run:                defaultCommandRunner,
		runStream:          defaultStreamCommandRunner,
		db:                 stdSQLClient{db: db},
	}, nil
}

func defaultCommandRunner(ctx context.Context, stdin string, name string, args ...string) ([]byte, error) {
	// #nosec G204 -- executes static script/LXD paths with regex-validated argument slices (never sh -c)
	cmd := exec.CommandContext(ctx, name, args...)
	if stdin != "" {
		cmd.Stdin = strings.NewReader(stdin)
	}
	return cmd.CombinedOutput()
}

type limitedBuffer struct {
	buf bytes.Buffer
	max int
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	rem := b.max - b.buf.Len()
	if rem > 0 {
		if len(p) > rem {
			b.buf.Write(p[:rem])
		} else {
			b.buf.Write(p)
		}
	}
	return len(p), nil
}

func defaultStreamCommandRunner(ctx context.Context, stdin io.Reader, stdout io.Writer, name string, args ...string) ([]byte, error) {
	// #nosec G204 -- executes static script paths with regex-validated argument slices (never sh -c)
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Stdin = stdin
	cmd.Stdout = stdout
	stderr := &limitedBuffer{max: maxStreamStderrBytes}
	cmd.Stderr = stderr
	err := cmd.Run()
	return stderr.buf.Bytes(), err
}

type cappedWriter struct {
	dst     io.Writer
	max     int64
	written int64
	cancel  context.CancelFunc
	exceed  bool
}

func (w *cappedWriter) Write(p []byte) (int, error) {
	if w.written+int64(len(p)) > w.max {
		w.exceed = true
		if w.cancel != nil {
			w.cancel()
		}
		return 0, ErrDumpTooLarge
	}
	n, err := w.dst.Write(p)
	w.written += int64(n)
	return n, err
}

func (l *LinuxExecutor) DumpDatabase(ctx context.Context, dbName string, dst io.Writer, maxBytes int64) error {
	if err := ValidateDBIdentifier(dbName); err != nil {
		return err
	}
	if dst == nil {
		return fmt.Errorf("%w: dump destination writer is required", ErrInvalidInput)
	}
	if maxBytes <= 0 {
		maxBytes = defaultMaxDumpBytes
	}
	dumpCtx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()

	cw := &cappedWriter{
		dst:    dst,
		max:    maxBytes,
		cancel: cancel,
	}
	script := filepath.Join(l.scriptsDir, "provision-user.sh")
	stderr, err := l.runStream(dumpCtx, nil, cw, "sudo", script, "--dump-db", dbName)
	if cw.exceed {
		return ErrDumpTooLarge
	}
	if err != nil {
		return fmt.Errorf("provision-user.sh --dump-db %s failed: %w (%s)", dbName, err, strings.TrimSpace(string(stderr)))
	}
	return nil
}

func (l *LinuxExecutor) RestoreDatabase(ctx context.Context, dbName string, sqlData io.Reader) error {
	if err := ValidateDBIdentifier(dbName); err != nil {
		return err
	}
	if sqlData == nil {
		return fmt.Errorf("%w: restore SQL reader is required", ErrInvalidInput)
	}
	restoreCtx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()

	script := filepath.Join(l.scriptsDir, "provision-user.sh")
	stderr, err := l.runStream(restoreCtx, sqlData, io.Discard, "sudo", script, "--restore-db", dbName)
	if err != nil {
		return fmt.Errorf("provision-user.sh --restore-db %s failed: %w (%s)", dbName, err, strings.TrimSpace(string(stderr)))
	}
	return nil
}

func (l *LinuxExecutor) GitDeploy(ctx context.Context, req GitDeployRequest) (GitDeployResult, error) {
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
	if phpVersion == "" {
		phpVersion = "8.3"
	}
	if err := ValidatePHPVersion(phpVersion, l.enabledPHPVersions); err != nil {
		return GitDeployResult{}, err
	}
	preset := strings.TrimSpace(req.PostDeployPreset)
	if preset == "" {
		preset = "none"
	}
	if err := ValidateGitPostDeployPreset(preset); err != nil {
		return GitDeployResult{}, err
	}

	timeout := 130 * time.Second
	if preset == "composer_install" {
		timeout = 240 * time.Second
	}
	deployCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	script := filepath.Join(l.scriptsDir, "provision-user.sh")
	out, err := l.run(deployCtx, req.AccessToken+"\n", "sudo", script, "--git-deploy", req.Username, req.Subdomain, req.RepoFullName, req.Branch, phpVersion, preset)
	sanitized := sanitizeGitOutput(string(out), req.AccessToken)
	sha, msg, cleaned := parseGitDeployMarkers(sanitized)
	res := GitDeployResult{
		CommitSHA:     sha,
		CommitMessage: msg,
		Output:        cleaned,
	}
	if err != nil {
		errMsg := strings.ReplaceAll(err.Error(), req.AccessToken, "[REDACTED]")
		return res, fmt.Errorf("provision-user.sh --git-deploy for %s/%s failed: %s (%s)", req.Username, req.Subdomain, errMsg, cleaned)
	}
	return res, nil
}

func (l *LinuxExecutor) RunCronJob(ctx context.Context, req RunCronJobInput) (RunCronJobResult, error) {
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
	if err := ValidatePHPVersion(phpVersion, l.enabledPHPVersions); err != nil {
		return RunCronJobResult{}, err
	}
	if err := ValidateCronCommand(req.CommandType, req.CommandTarget); err != nil {
		return RunCronJobResult{}, err
	}

	runCtx, cancel := context.WithTimeout(ctx, 70*time.Second)
	defer cancel()

	script := filepath.Join(l.scriptsDir, "provision-user.sh")
	args := []string{script, "--run-cron", req.Username, req.Subdomain, phpVersion, req.CommandType}
	if req.CommandTarget != "" {
		args = append(args, req.CommandTarget)
	}

	start := time.Now()
	out := &limitedBuffer{max: maxStreamStderrBytes}
	cmd := exec.CommandContext(runCtx, "sudo", args...) // #nosec G204 -- args strictly allowlisted above
	cmd.Stdout = out
	cmd.Stderr = out
	err := cmd.Run()
	durationMS := time.Since(start).Milliseconds()
	output := truncateCronOutput(out.buf.String())

	if errors.Is(runCtx.Err(), context.DeadlineExceeded) {
		return RunCronJobResult{
			Output:     output,
			ExitCode:   124,
			DurationMS: durationMS,
			TimedOut:   true,
		}, nil
	}
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			code := exitErr.ExitCode()
			return RunCronJobResult{
				Output:     output,
				ExitCode:   code,
				DurationMS: durationMS,
				TimedOut:   code == 124,
			}, nil
		}
		return RunCronJobResult{
			Output:     output,
			ExitCode:   -1,
			DurationMS: durationMS,
		}, fmt.Errorf("provision-user.sh --run-cron for %s/%s failed: %w", req.Username, req.Subdomain, err)
	}
	return RunCronJobResult{
		Output:     output,
		ExitCode:   0,
		DurationMS: durationMS,
	}, nil
}

func (l *LinuxExecutor) RunFrameworkAction(ctx context.Context, req RunFrameworkActionInput) (RunFrameworkActionResult, error) {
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
	if err := ValidatePHPVersion(phpVersion, l.enabledPHPVersions); err != nil {
		return RunFrameworkActionResult{}, err
	}
	if err := ValidateFrameworkAction(req.Action); err != nil {
		return RunFrameworkActionResult{}, err
	}

	runCtx, cancel := context.WithTimeout(ctx, 70*time.Second)
	defer cancel()

	script := filepath.Join(l.scriptsDir, "provision-user.sh")
	args := []string{script, "--framework-action", req.Username, req.Subdomain, phpVersion, req.Action}

	start := time.Now()
	out := &limitedBuffer{max: maxStreamStderrBytes}
	cmd := exec.CommandContext(runCtx, "sudo", args...) // #nosec G204 -- args strictly allowlisted above
	cmd.Stdout = out
	cmd.Stderr = out
	err := cmd.Run()
	durationMS := time.Since(start).Milliseconds()
	output := truncateCronOutput(out.buf.String())

	if errors.Is(runCtx.Err(), context.DeadlineExceeded) {
		return RunFrameworkActionResult{
			Output:     output,
			ExitCode:   124,
			DurationMS: durationMS,
			TimedOut:   true,
		}, nil
	}
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			code := exitErr.ExitCode()
			return RunFrameworkActionResult{
				Output:     output,
				ExitCode:   code,
				DurationMS: durationMS,
				TimedOut:   code == 124,
			}, nil
		}
		return RunFrameworkActionResult{
			Output:     output,
			ExitCode:   -1,
			DurationMS: durationMS,
		}, fmt.Errorf("provision-user.sh --framework-action for %s/%s failed: %w", req.Username, req.Subdomain, err)
	}
	return RunFrameworkActionResult{
		Output:     output,
		ExitCode:   0,
		DurationMS: durationMS,
	}, nil
}

func (l *LinuxExecutor) ProvisionUser(ctx context.Context, username, sftpPassword string) error {
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidateSecret(sftpPassword); err != nil {
		return err
	}
	script := filepath.Join(l.scriptsDir, "provision-user.sh")
	out, err := l.run(ctx, sftpPassword+"\n", "sudo", script, username)
	if err != nil {
		return fmt.Errorf("provision-user.sh for %s failed: %w (%s)", username, err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (l *LinuxExecutor) SuspendUser(ctx context.Context, username string) error {
	if err := ValidateUsername(username); err != nil {
		return err
	}
	script := filepath.Join(l.scriptsDir, "suspend-user.sh")
	out, err := l.run(ctx, "", "sudo", script, username, "suspend")
	if err != nil {
		return fmt.Errorf("suspend-user.sh suspend for %s failed: %w (%s)", username, err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (l *LinuxExecutor) UnsuspendUser(ctx context.Context, username string) error {
	if err := ValidateUsername(username); err != nil {
		return err
	}
	script := filepath.Join(l.scriptsDir, "suspend-user.sh")
	out, err := l.run(ctx, "", "sudo", script, username, "unsuspend")
	if err != nil {
		return fmt.Errorf("suspend-user.sh unsuspend for %s failed: %w (%s)", username, err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (l *LinuxExecutor) DeleteUser(ctx context.Context, username string) error {
	if err := ValidateUsername(username); err != nil {
		return err
	}
	script := filepath.Join(l.scriptsDir, "delete-user.sh")
	out, err := l.run(ctx, "", "sudo", script, username)
	if err != nil {
		return fmt.Errorf("delete-user.sh for %s failed: %w (%s)", username, err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (l *LinuxExecutor) AddVhost(ctx context.Context, username, subdomain, phpVersion string) error {
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidateSubdomain(subdomain); err != nil {
		return err
	}
	if err := ValidatePHPVersion(phpVersion, l.enabledPHPVersions); err != nil {
		return err
	}
	script := filepath.Join(l.scriptsDir, "add-vhost.sh")
	out, err := l.run(ctx, "", "sudo", script, username, subdomain, l.baseDomain, phpVersion)
	if err != nil {
		return fmt.Errorf("add-vhost.sh for %s/%s failed: %w (%s)", username, subdomain, err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (l *LinuxExecutor) SwitchVhostPHP(ctx context.Context, username, subdomain, phpVersion string) error {
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidateSubdomain(subdomain); err != nil {
		return err
	}
	if err := ValidatePHPVersion(phpVersion, l.enabledPHPVersions); err != nil {
		return err
	}
	script := filepath.Join(l.scriptsDir, "add-vhost.sh")
	out, err := l.run(ctx, "", "sudo", script, username, subdomain, l.baseDomain, phpVersion, "--php-only")
	if err != nil {
		return fmt.Errorf("add-vhost.sh --php-only for %s/%s failed: %w (%s)", username, subdomain, err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (l *LinuxExecutor) UpdateVhostConfig(ctx context.Context, username, subdomain, phpVersion string, opts VhostOptions) error {
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidateSubdomain(subdomain); err != nil {
		return err
	}
	if err := ValidatePHPVersion(phpVersion, l.enabledPHPVersions); err != nil {
		return err
	}
	if err := ValidateDocrootSubpath(opts.DocrootSubpath); err != nil {
		return err
	}
	maintenance := "off"
	if opts.MaintenanceMode {
		maintenance = "on"
	}
	script := filepath.Join(l.scriptsDir, "add-vhost.sh")
	out, err := l.run(
		ctx,
		"",
		"sudo",
		script,
		username,
		subdomain,
		l.baseDomain,
		phpVersion,
		"--php-only",
		"--docroot",
		opts.DocrootSubpath,
		"--maintenance",
		maintenance,
	)
	if err != nil {
		return fmt.Errorf("add-vhost.sh config update for %s/%s failed: %w (%s)", username, subdomain, err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (l *LinuxExecutor) UpdateUserPHPConfig(ctx context.Context, username string, cfg PHPConfig) error {
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidatePHPConfig(cfg); err != nil {
		return err
	}
	displayErrors := "off"
	if cfg.DisplayErrors {
		displayErrors = "on"
	}
	script := filepath.Join(l.scriptsDir, "provision-user.sh")
	out, err := l.run(
		ctx,
		"",
		"sudo",
		script,
		"--update-php-config",
		username,
		displayErrors,
		strconv.Itoa(cfg.MemoryLimitMB),
		strconv.Itoa(cfg.MaxExecutionTime),
		strconv.Itoa(cfg.UploadMaxMB),
	)
	if err != nil {
		return fmt.Errorf("provision-user.sh --update-php-config for %s failed: %w (%s)", username, err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (l *LinuxExecutor) ListPHPExtensions(ctx context.Context, phpVersion string) ([]string, error) {
	if err := ValidatePHPVersion(phpVersion, l.enabledPHPVersions); err != nil {
		return nil, err
	}
	qCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	script := filepath.Join(l.scriptsDir, "system-health.sh")
	out, err := l.run(qCtx, "", "sudo", script, "--php-extensions", phpVersion)
	if err != nil {
		return nil, fmt.Errorf("system-health.sh --php-extensions %s failed: %w (%s)", phpVersion, err, strings.TrimSpace(string(out)))
	}
	return parsePHPExtensionsOutput(string(out)), nil
}

func parsePHPExtensionsOutput(output string) []string {
	seen := make(map[string]struct{})
	exts := make([]string, 0)
	for _, rawLine := range strings.Split(output, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "[") {
			continue
		}
		key := strings.ToLower(line)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		exts = append(exts, line)
	}
	slices.SortFunc(exts, func(a, b string) int {
		return strings.Compare(strings.ToLower(a), strings.ToLower(b))
	})
	return exts
}

func (l *LinuxExecutor) DeleteVhost(ctx context.Context, username, subdomain string, deleteFiles bool) error {
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidateSubdomain(subdomain); err != nil {
		return err
	}
	script := filepath.Join(l.scriptsDir, "delete-vhost.sh")
	out, err := l.run(ctx, "", "sudo", script, username, subdomain, strconv.FormatBool(deleteFiles))
	if err != nil {
		return fmt.Errorf("delete-vhost.sh for %s/%s failed: %w (%s)", username, subdomain, err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (l *LinuxExecutor) ResetSFTPPassword(ctx context.Context, username, newPassword string) error {
	if !l.sftpEnabled {
		return ErrFeatureDisabled
	}
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if err := ValidateSecret(newPassword); err != nil {
		return err
	}
	script := filepath.Join(l.scriptsDir, "reset-sftp-pass.sh")
	out, err := l.run(ctx, newPassword+"\n", "sudo", script, username)
	if err != nil {
		return fmt.Errorf("reset-sftp-pass.sh for %s failed: %w (%s)", username, err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (l *LinuxExecutor) CreateDatabase(ctx context.Context, dbName, dbUser, password string) error {
	if err := ValidateDBIdentifier(dbName); err != nil {
		return err
	}
	if err := ValidateDBIdentifier(dbUser); err != nil {
		return err
	}
	if err := ValidateSecret(password); err != nil {
		return err
	}

	// #nosec G201 -- dbName validated against ^[a-z0-9_]{1,32}$ and reserved list
	createDBQuery := fmt.Sprintf("CREATE DATABASE `%s` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci", dbName)
	if _, err := l.db.ExecContext(ctx, createDBQuery); err != nil {
		if isMySQLErrorNumber(err, 1007) {
			return fmt.Errorf("%w: database %q", ErrAlreadyExists, dbName)
		}
		return fmt.Errorf("create mariadb database %q: %w", dbName, err)
	}

	cleanup := func(cause error) error {
		rollbackCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if rbErr := l.dropDatabaseResources(rollbackCtx, dbName, dbUser); rbErr != nil {
			return fmt.Errorf("%w (rollback failed: %v)", cause, rbErr)
		}
		return cause
	}

	for _, host := range []string{"localhost", "127.0.0.1"} {
		// #nosec G201 -- dbUser validated against ^[a-z0-9_]{1,32}$ and host/limits are static
		createUserQuery := fmt.Sprintf("CREATE USER '%s'@'%s' IDENTIFIED BY ? %s", dbUser, host, mariaDBUserResourceLimits)
		if _, err := l.db.ExecContext(ctx, createUserQuery, password); err != nil {
			if isMySQLErrorNumber(err, 1396) {
				return cleanup(fmt.Errorf("%w: database user %q", ErrAlreadyExists, dbUser))
			}
			return cleanup(fmt.Errorf("create mariadb user %q@%s: %w", dbUser, host, err))
		}

		escapedDBName := strings.ReplaceAll(dbName, "_", `\_`)
		// #nosec G201 -- dbName and dbUser validated against ^[a-z0-9_]{1,32}$
		grantQuery := fmt.Sprintf("GRANT ALL PRIVILEGES ON `%s`.* TO '%s'@'%s'", escapedDBName, dbUser, host)
		if _, err := l.db.ExecContext(ctx, grantQuery); err != nil {
			return cleanup(fmt.Errorf("grant privileges on %q to %q@%s: %w", dbName, dbUser, host, err))
		}
	}

	if _, err := l.db.ExecContext(ctx, "FLUSH PRIVILEGES"); err != nil {
		return cleanup(fmt.Errorf("flush privileges: %w", err))
	}
	return nil
}

func (l *LinuxExecutor) ResetDatabasePassword(ctx context.Context, dbUser, newPassword string) error {
	if err := ValidateDBIdentifier(dbUser); err != nil {
		return err
	}
	if err := ValidateSecret(newPassword); err != nil {
		return err
	}

	for _, host := range []string{"localhost", "127.0.0.1"} {
		// #nosec G201 -- dbUser validated against ^[a-z0-9_]{1,32}$ and host/limits are static
		alterQuery := fmt.Sprintf("ALTER USER '%s'@'%s' IDENTIFIED BY ? %s", dbUser, host, mariaDBUserResourceLimits)
		if _, err := l.db.ExecContext(ctx, alterQuery, newPassword); err != nil {
			if isMySQLErrorNumber(err, 1396) {
				return fmt.Errorf("%w: database user %q", ErrNotFound, dbUser)
			}
			return fmt.Errorf("alter mariadb user %q@%s: %w", dbUser, host, err)
		}
	}

	if _, err := l.db.ExecContext(ctx, "FLUSH PRIVILEGES"); err != nil {
		return fmt.Errorf("flush privileges: %w", err)
	}
	return nil
}

func (l *LinuxExecutor) DeleteDatabase(ctx context.Context, dbName, dbUser string) error {
	if err := ValidateDBIdentifier(dbName); err != nil {
		return err
	}
	if err := ValidateDBIdentifier(dbUser); err != nil {
		return err
	}
	return l.dropDatabaseResources(ctx, dbName, dbUser)
}

func (l *LinuxExecutor) dropDatabaseResources(ctx context.Context, dbName, dbUser string) error {
	for _, host := range []string{"localhost", "127.0.0.1"} {
		// #nosec G201 -- dbUser validated against ^[a-z0-9_]{1,32}$ and host is static
		dropUserQuery := fmt.Sprintf("DROP USER IF EXISTS '%s'@'%s'", dbUser, host)
		if _, err := l.db.ExecContext(ctx, dropUserQuery); err != nil {
			return fmt.Errorf("drop mariadb user %q@%s: %w", dbUser, host, err)
		}
	}

	// #nosec G201 -- dbName validated against ^[a-z0-9_]{1,32}$
	dropDBQuery := fmt.Sprintf("DROP DATABASE IF EXISTS `%s`", dbName)
	if _, err := l.db.ExecContext(ctx, dropDBQuery); err != nil {
		return fmt.Errorf("drop mariadb database %q: %w", dbName, err)
	}

	if _, err := l.db.ExecContext(ctx, "FLUSH PRIVILEGES"); err != nil {
		return fmt.Errorf("flush privileges: %w", err)
	}
	return nil
}

func (l *LinuxExecutor) GetDatabaseSizes(ctx context.Context, dbNames []string) (sizes map[string]int64, retErr error) {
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

	sizes = make(map[string]int64, len(unique))
	args := make([]any, 0, len(unique))
	var qb strings.Builder
	qb.WriteString("SELECT TABLE_SCHEMA, COALESCE(SUM(DATA_LENGTH + INDEX_LENGTH), 0) AS size_bytes FROM information_schema.TABLES WHERE TABLE_SCHEMA IN (")
	for i, name := range unique {
		sizes[name] = 0
		args = append(args, name)
		if i > 0 {
			qb.WriteString(", ")
		}
		qb.WriteByte('?')
	}
	qb.WriteString(") GROUP BY TABLE_SCHEMA")

	qCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	rows, err := l.db.QueryContext(qCtx, qb.String(), args...)
	if err != nil {
		return nil, fmt.Errorf("query mariadb database sizes: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close mariadb database size rows: %w", closeErr)
		}
	}()

	for rows.Next() {
		var schemaName string
		var sizeBytes int64
		if scanErr := rows.Scan(&schemaName, &sizeBytes); scanErr != nil {
			return nil, fmt.Errorf("scan mariadb database size row: %w", scanErr)
		}
		if sizeBytes < 0 {
			sizeBytes = 0
		}
		sizes[schemaName] = sizeBytes
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate mariadb database size rows: %w", err)
	}
	return sizes, nil
}

func (l *LinuxExecutor) CheckServices(ctx context.Context) (ServiceStatus, error) {
	status := ServiceStatus{
		Container:   "unknown",
		Apache:      "unknown",
		MariaDB:     "unknown",
		SSH:         "unknown",
		WebTerminal: "unknown",
		Cloudflared: "unknown",
	}

	containerOut, err := l.run(ctx, "", "lxc", "list", "^"+l.containerName+"$", "--format", "csv", "-c", "s")
	if err == nil {
		switch strings.ToUpper(strings.TrimSpace(string(containerOut))) {
		case "RUNNING":
			status.Container = "running"
		case "STOPPED":
			status.Container = "stopped"
		}
	}

	apacheOut, err := l.run(ctx, "", "lxc", "exec", l.containerName, "--", "systemctl", "is-active", "apache2")
	status.Apache = parseSystemctlState(string(apacheOut), err)

	pingCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	if pingErr := l.db.PingContext(pingCtx); pingErr == nil {
		status.MariaDB = "active"
	} else {
		mariaOut, mariaErr := l.run(ctx, "", "lxc", "exec", l.containerName, "--", "systemctl", "is-active", "mariadb")
		status.MariaDB = parseSystemctlState(string(mariaOut), mariaErr)
	}

	if !l.sftpEnabled {
		status.SSH = "disabled"
	} else {
		sshOut, sshErr := l.run(ctx, "", "lxc", "exec", l.containerName, "--", "systemctl", "is-active", "ssh")
		status.SSH = parseSystemctlState(string(sshOut), sshErr)
	}

	if !l.webTerminalEnabled {
		status.WebTerminal = "disabled"
	} else {
		ttydOut, ttydErr := l.run(ctx, "", "lxc", "exec", l.containerName, "--", "systemctl", "is-active", "ttyd")
		status.WebTerminal = parseSystemctlState(string(ttydOut), ttydErr)
		if status.WebTerminal == "unknown" {
			hostOut, hostErr := l.run(ctx, "", "systemctl", "is-active", "ttyd")
			status.WebTerminal = parseSystemctlState(string(hostOut), hostErr)
		}
	}

	cfOut, cfErr := l.run(ctx, "", "systemctl", "is-active", "cloudflared")
	status.Cloudflared = parseSystemctlState(string(cfOut), cfErr)

	return status, nil
}

func (l *LinuxExecutor) GetContainerHealth(ctx context.Context) (ContainerHealth, error) {
	hCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	script := filepath.Join(l.scriptsDir, "system-health.sh")
	out, err := l.run(hCtx, "", "sudo", script)
	if err != nil {
		errMsg := strings.TrimSpace(string(out))
		if errMsg == "" {
			errMsg = err.Error()
		}
		return ContainerHealth{
			Name:     l.containerName,
			State:    "unreachable",
			Services: []SystemServiceInfo{},
			Error:    errMsg,
		}, nil
	}
	return ParseSystemHealthOutput(l.containerName, string(out)), nil
}

func (l *LinuxExecutor) ControlService(ctx context.Context, service, action string) (string, error) {
	if err := ValidateControllableService(service); err != nil {
		return "", err
	}
	if err := ValidateServiceAction(action); err != nil {
		return "", err
	}

	cCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	script := filepath.Join(l.scriptsDir, "service-control.sh")
	out, err := l.run(cCtx, "", "sudo", script, service, action)
	trimmed := strings.TrimSpace(string(out))
	if err != nil {
		if trimmed != "" {
			return "", fmt.Errorf("%s", trimmed)
		}
		return "", fmt.Errorf("service-control.sh %s %s failed: %w", service, action, err)
	}
	if trimmed == "" {
		return "active", nil
	}
	lines := strings.Split(trimmed, "\n")
	return strings.TrimSpace(lines[len(lines)-1]), nil
}

func ParseSystemHealthOutput(containerName, output string) ContainerHealth {
	res := ContainerHealth{
		Name:     containerName,
		State:    "unknown",
		Services: []SystemServiceInfo{},
	}

	for _, rawLine := range strings.Split(output, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		switch {
		case strings.HasPrefix(line, "container="):
			state := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(line, "container=")))
			if state != "" {
				res.State = state
			}
		case strings.HasPrefix(line, "disk_root="):
			fields := strings.Fields(strings.TrimPrefix(line, "disk_root="))
			if len(fields) == 3 {
				total, errT := strconv.ParseUint(fields[0], 10, 64)
				used, errU := strconv.ParseUint(fields[1], 10, 64)
				avail, errA := strconv.ParseUint(fields[2], 10, 64)
				if errT == nil && errU == nil && errA == nil {
					var pct float64
					if total > 0 {
						pct = math.Round((float64(used)/float64(total)*100)*10) / 10
					}
					res.Disk = ContainerDisk{
						Available:  true,
						TotalBytes: total,
						UsedBytes:  used,
						AvailBytes: avail,
						Percent:    pct,
					}
				}
			}
		case strings.HasPrefix(line, "service|"):
			parts := strings.Split(line, "|")
			if len(parts) != 5 {
				continue
			}
			name := strings.TrimSpace(parts[1])
			if name == "" {
				continue
			}
			activeState := strings.TrimSpace(parts[2])
			if activeState == "" {
				activeState = "unknown"
			}
			subState := strings.TrimSpace(parts[3])
			if subState == "" {
				subState = "unknown"
			}
			uptimeSec, errUp := strconv.ParseInt(strings.TrimSpace(parts[4]), 10, 64)
			if errUp != nil || uptimeSec < 0 {
				uptimeSec = 0
			}
			res.Services = append(res.Services, SystemServiceInfo{
				Name:          name,
				Label:         formatSystemServiceLabel(name),
				ActiveState:   activeState,
				SubState:      subState,
				UptimeSeconds: uptimeSec,
				Controllable:  ValidateControllableService(name) == nil,
			})
		}
	}

	return res
}

func formatSystemServiceLabel(name string) string {
	switch name {
	case "apache2":
		return "Apache2"
	case "php8.2-fpm":
		return "PHP 8.2 FPM"
	case "php8.3-fpm":
		return "PHP 8.3 FPM"
	case "php8.4-fpm":
		return "PHP 8.4 FPM"
	case "mariadb", "mysql":
		return "MariaDB"
	case "ssh":
		return "SSH (SFTP)"
	default:
		return name
	}
}

func (l *LinuxExecutor) Close() error {
	if l.db == nil {
		return nil
	}
	return l.db.Close()
}

func parseSystemctlState(output string, err error) string {
	trimmed := strings.ToLower(strings.TrimSpace(output))
	if err == nil && trimmed == "active" {
		return "active"
	}
	switch trimmed {
	case "inactive", "failed", "deactivating":
		return "inactive"
	default:
		return "unknown"
	}
}

func isMySQLErrorNumber(err error, code uint16) bool {
	var myErr *mysql.MySQLError
	return errors.As(err, &myErr) && myErr.Number == code
}
