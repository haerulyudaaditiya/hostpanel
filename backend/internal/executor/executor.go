package executor

import (
	"context"
	"errors"
	"io"
	"strings"

	"hostpanel/internal/config"
)

const (
	maxGitOutputBytes  = 4096
	maxCronOutputBytes = 4096
)

var (
	ErrInvalidInput    = errors.New("invalid executor input")
	ErrFeatureDisabled = errors.New("feature disabled")
	ErrAlreadyExists   = errors.New("resource already exists")
	ErrNotFound        = errors.New("resource not found")
	ErrDumpTooLarge    = errors.New("database dump exceeds maximum allowed size")
)

type ServiceStatus struct {
	Container   string `json:"container"`
	Apache      string `json:"apache"`
	MariaDB     string `json:"mariadb"`
	SSH         string `json:"ssh"`
	WebTerminal string `json:"web_terminal"`
	Cloudflared string `json:"cloudflared"`
}

type ContainerDisk struct {
	Available  bool    `json:"available"`
	TotalBytes uint64  `json:"total_bytes"`
	UsedBytes  uint64  `json:"used_bytes"`
	AvailBytes uint64  `json:"avail_bytes"`
	Percent    float64 `json:"percent"`
}

type SystemServiceInfo struct {
	Name          string `json:"name"`
	Label         string `json:"label"`
	ActiveState   string `json:"active_state"`
	SubState      string `json:"sub_state"`
	UptimeSeconds int64  `json:"uptime_seconds"`
	Controllable  bool   `json:"controllable"`
}

type ContainerHealth struct {
	Name     string              `json:"name"`
	State    string              `json:"state"`
	Disk     ContainerDisk       `json:"disk"`
	Services []SystemServiceInfo `json:"services"`
	Error    string              `json:"error,omitempty"`
}

type PHPConfig struct {
	DisplayErrors    bool `json:"display_errors"`
	MemoryLimitMB    int  `json:"memory_limit_mb"`
	MaxExecutionTime int  `json:"max_execution_time"`
	UploadMaxMB      int  `json:"upload_max_mb"`
}

type VhostOptions struct {
	DocrootSubpath  string `json:"docroot_subpath"`
	MaintenanceMode bool   `json:"maintenance_mode"`
}

type GitDeployRequest struct {
	Username         string
	Subdomain        string
	RepoFullName     string
	Branch           string
	PHPVersion       string
	PostDeployPreset string
	AccessToken      string
}

type GitDeployResult struct {
	CommitSHA     string
	CommitMessage string
	Output        string
}

type RunCronJobInput struct {
	Username      string
	Subdomain     string
	PHPVersion    string
	CommandType   string
	CommandTarget string
}

type RunCronJobResult struct {
	Output     string
	ExitCode   int
	DurationMS int64
	TimedOut   bool
}

type RunFrameworkActionInput struct {
	Username   string
	Subdomain  string
	PHPVersion string
	Action     string
}

type RunFrameworkActionResult struct {
	Output     string
	ExitCode   int
	DurationMS int64
	TimedOut   bool
}

func truncateCronOutput(raw string) string {
	out := strings.TrimSpace(raw)
	if len(out) > maxCronOutputBytes {
		return out[:maxCronOutputBytes]
	}
	return out
}

func sanitizeGitOutput(raw, token string) string {
	out := raw
	if token != "" {
		out = strings.ReplaceAll(out, token, "[REDACTED]")
	}
	out = strings.TrimSpace(out)
	if len(out) > maxGitOutputBytes {
		out = out[:maxGitOutputBytes] + "\n...[truncated]"
	}
	return out
}

func parseGitDeployMarkers(output string) (sha, msg, cleaned string) {
	lines := strings.Split(output, "\n")
	kept := make([]string, 0, len(lines))
	for _, line := range lines {
		switch {
		case strings.HasPrefix(line, "HP_COMMIT_SHA="):
			sha = strings.TrimSpace(strings.TrimPrefix(line, "HP_COMMIT_SHA="))
		case strings.HasPrefix(line, "HP_COMMIT_MSG="):
			msg = strings.TrimSpace(strings.TrimPrefix(line, "HP_COMMIT_MSG="))
		default:
			kept = append(kept, line)
		}
	}
	return sha, msg, strings.TrimSpace(strings.Join(kept, "\n"))
}

type Executor interface {
	ProvisionUser(ctx context.Context, username, sftpPassword string) error
	SuspendUser(ctx context.Context, username string) error
	UnsuspendUser(ctx context.Context, username string) error
	DeleteUser(ctx context.Context, username string) error
	AddVhost(ctx context.Context, username, subdomain, phpVersion string) error
	SwitchVhostPHP(ctx context.Context, username, subdomain, phpVersion string) error
	UpdateVhostConfig(ctx context.Context, username, subdomain, phpVersion string, opts VhostOptions) error
	UpdateUserPHPConfig(ctx context.Context, username string, cfg PHPConfig) error
	ListPHPExtensions(ctx context.Context, phpVersion string) ([]string, error)
	DeleteVhost(ctx context.Context, username, subdomain string, deleteFiles bool) error
	ResetSFTPPassword(ctx context.Context, username, newPassword string) error
	CreateDatabase(ctx context.Context, dbName, dbUser, password string) error
	ResetDatabasePassword(ctx context.Context, dbUser, newPassword string) error
	DeleteDatabase(ctx context.Context, dbName, dbUser string) error
	GetDatabaseSizes(ctx context.Context, dbNames []string) (map[string]int64, error)
	DumpDatabase(ctx context.Context, dbName string, dst io.Writer, maxBytes int64) error
	RestoreDatabase(ctx context.Context, dbName string, sqlData io.Reader) error
	GitDeploy(ctx context.Context, req GitDeployRequest) (GitDeployResult, error)
	RunCronJob(ctx context.Context, req RunCronJobInput) (RunCronJobResult, error)
	RunFrameworkAction(ctx context.Context, req RunFrameworkActionInput) (RunFrameworkActionResult, error)
	CheckServices(ctx context.Context) (ServiceStatus, error)
	GetContainerHealth(ctx context.Context) (ContainerHealth, error)
	ControlService(ctx context.Context, service, action string) (string, error)
	Close() error
}

func New(cfg config.Config) (Executor, error) {
	if cfg.IsProd() {
		return NewLinuxExecutor(cfg)
	}
	return NewMockExecutor(cfg)
}
