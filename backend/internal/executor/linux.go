package executor

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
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

const mariaDBUserResourceLimits = "WITH MAX_USER_CONNECTIONS 15 MAX_QUERIES_PER_HOUR 5000 MAX_UPDATES_PER_HOUR 1000 MAX_CONNECTIONS_PER_HOUR 500"

type sqlClient interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	PingContext(ctx context.Context) error
	Close() error
}

type LinuxExecutor struct {
	scriptsDir         string
	baseDomain         string
	containerName      string
	enabledPHPVersions []string
	sftpEnabled        bool
	webTerminalEnabled bool
	run                commandRunner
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
		webTerminalEnabled: strings.TrimSpace(cfg.WebTerminalURL) != "",
		run:                defaultCommandRunner,
		db:                 db,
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

func (l *LinuxExecutor) CheckServices(ctx context.Context) (ServiceStatus, error) {
	status := ServiceStatus{
		Container:   "unknown",
		Apache:      "unknown",
		MariaDB:     "unknown",
		SSH:         "unknown",
		WebTerminal: "unknown",
		Cloudflared: "unknown",
	}

	containerOut, err := l.run(ctx, "", "lxc", "list", l.containerName, "--format", "csv", "-c", "s")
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
