package executor

import (
	"context"
	"errors"

	"hostpanel/internal/config"
)

var (
	ErrInvalidInput    = errors.New("invalid executor input")
	ErrFeatureDisabled = errors.New("feature disabled")
	ErrAlreadyExists   = errors.New("resource already exists")
	ErrNotFound        = errors.New("resource not found")
)

type ServiceStatus struct {
	Container   string `json:"container"`
	Apache      string `json:"apache"`
	MariaDB     string `json:"mariadb"`
	SSH         string `json:"ssh"`
	WebTerminal string `json:"web_terminal"`
	Cloudflared string `json:"cloudflared"`
}

type Executor interface {
	ProvisionUser(ctx context.Context, username, sftpPassword string) error
	SuspendUser(ctx context.Context, username string) error
	UnsuspendUser(ctx context.Context, username string) error
	DeleteUser(ctx context.Context, username string) error
	AddVhost(ctx context.Context, username, subdomain, phpVersion string) error
	SwitchVhostPHP(ctx context.Context, username, subdomain, phpVersion string) error
	DeleteVhost(ctx context.Context, username, subdomain string, deleteFiles bool) error
	ResetSFTPPassword(ctx context.Context, username, newPassword string) error
	CreateDatabase(ctx context.Context, dbName, dbUser, password string) error
	ResetDatabasePassword(ctx context.Context, dbUser, newPassword string) error
	DeleteDatabase(ctx context.Context, dbName, dbUser string) error
	CheckServices(ctx context.Context) (ServiceStatus, error)
	Close() error
}

func New(cfg config.Config) (Executor, error) {
	if cfg.IsProd() {
		return NewLinuxExecutor(cfg)
	}
	return NewMockExecutor(cfg)
}
