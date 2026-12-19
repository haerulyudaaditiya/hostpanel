package service

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/store"
)

type PanelOverview struct {
	Plan               store.Plan `json:"plan"`
	DiskUsedBytes      int64      `json:"disk_used_bytes"`
	DiskUsedMB         float64    `json:"disk_used_mb"`
	DomainsCount       int        `json:"domains_count"`
	DatabasesCount     int        `json:"databases_count"`
	SFTPEnabled        bool       `json:"sftp_enabled"`
	SFTPHost           string     `json:"sftp_host,omitempty"`
	SFTPPort           int        `json:"sftp_port,omitempty"`
	SFTPUsername       string     `json:"sftp_username,omitempty"`
	PMAURL             string     `json:"pma_url"`
	WebTerminalURL     string     `json:"web_terminal_url"`
	BaseDomain         string     `json:"base_domain"`
	EnabledPHPVersions []string   `json:"enabled_php_versions"`
	DefaultPHPVersion  string     `json:"default_php_version"`
	Announcement       string     `json:"announcement"`
}

type CreateDomainInput struct {
	Subdomain  string `json:"subdomain"`
	PHPVersion string `json:"php_version"`
}

type SwitchDomainPHPInput struct {
	PHPVersion string `json:"php_version"`
}

type CreateDatabaseInput struct {
	DBSuffix string `json:"db_suffix"`
}

type PanelDatabasesResponse struct {
	Databases []store.ClientDatabase `json:"databases"`
	PMAURL    string                 `json:"pma_url"`
	DBHost    string                 `json:"db_host"`
}

type CreateDatabaseResult struct {
	Database store.ClientDatabase `json:"database"`
	Password string               `json:"password"`
	DBHost   string               `json:"db_host"`
	PMAURL   string               `json:"pma_url"`
}

type ResetDatabasePasswordResult struct {
	Database store.ClientDatabase `json:"database"`
	Password string               `json:"password"`
	DBHost   string               `json:"db_host"`
}

type PanelService struct {
	store *store.Store
	exec  executor.Executor
	cfg   config.Config
}

func NewPanelService(st *store.Store, exec executor.Executor, cfg config.Config) *PanelService {
	return &PanelService{
		store: st,
		exec:  exec,
		cfg:   cfg,
	}
}

func (s *PanelService) GetOverview(ctx context.Context, user store.User) (PanelOverview, error) {
	if user.Plan == nil {
		return PanelOverview{}, newAppError(http.StatusForbidden, "FORBIDDEN", "No hosting plan assigned to account")
	}

	diskBytes, err := s.calculateUserDiskBytes(user.Username)
	if err != nil {
		return PanelOverview{}, err
	}

	counts, err := s.store.GetUserResourceCounts(ctx, user.ID)
	if err != nil {
		return PanelOverview{}, err
	}

	announcement, err := s.store.GetSetting(ctx, store.SettingAnnouncement)
	if err != nil {
		return PanelOverview{}, err
	}

	diskMB := math.Round((float64(diskBytes)/(1024*1024))*100) / 100
	ov := PanelOverview{
		Plan:               *user.Plan,
		DiskUsedBytes:      diskBytes,
		DiskUsedMB:         diskMB,
		DomainsCount:       counts.DomainsCount,
		DatabasesCount:     counts.DatabasesCount,
		SFTPEnabled:        s.cfg.SFTPEnabled,
		PMAURL:             s.cfg.PMAURL,
		WebTerminalURL:     s.cfg.EffectiveWebTerminalURL(),
		BaseDomain:         s.cfg.BaseDomain,
		EnabledPHPVersions: slices.Clone(s.cfg.EnabledPHPVersions),
		DefaultPHPVersion:  s.cfg.DefaultPHPVersion,
		Announcement:       announcement,
	}
	if s.cfg.SFTPEnabled {
		ov.SFTPHost = s.cfg.SFTPHost
		ov.SFTPPort = s.cfg.SFTPPort
		ov.SFTPUsername = user.Username
	}
	return ov, nil
}

func (s *PanelService) ListDomains(ctx context.Context, user store.User) ([]store.Domain, error) {
	domains, err := s.store.ListUserDomains(ctx, user.ID)
	if err != nil {
		return nil, err
	}
	for i := range domains {
		domains[i].FullDomain = domains[i].Subdomain + "." + s.cfg.BaseDomain
		domains[i].HasIndex = s.domainHasIndex(user.Username, domains[i].Subdomain)
	}
	return domains, nil
}

func (s *PanelService) CreateDomain(ctx context.Context, user store.User, input CreateDomainInput, ip string) (store.Domain, error) {
	if user.Plan == nil {
		return store.Domain{}, newAppError(http.StatusForbidden, "FORBIDDEN", "No hosting plan assigned to account")
	}

	subdomain := strings.TrimSpace(input.Subdomain)
	if err := executor.ValidateSubdomain(subdomain); err != nil {
		return store.Domain{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", strings.TrimPrefix(err.Error(), executor.ErrInvalidInput.Error()+": "))
	}
	if s.isReservedServiceSubdomain(subdomain) {
		return store.Domain{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("subdomain %q is reserved", subdomain))
	}

	phpVersion := strings.TrimSpace(input.PHPVersion)
	if phpVersion == "" {
		phpVersion = s.cfg.DefaultPHPVersion
	}
	if err := executor.ValidatePHPVersion(phpVersion, s.cfg.EnabledPHPVersions); err != nil {
		return store.Domain{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", strings.TrimPrefix(err.Error(), executor.ErrInvalidInput.Error()+": "))
	}

	counts, err := s.store.GetUserResourceCounts(ctx, user.ID)
	if err != nil {
		return store.Domain{}, err
	}
	if counts.DomainsCount >= user.Plan.MaxDomains {
		return store.Domain{}, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Domain quota reached (%d/%d)", counts.DomainsCount, user.Plan.MaxDomains))
	}

	exists, err := s.store.SubdomainExists(ctx, subdomain)
	if err != nil {
		return store.Domain{}, err
	}
	if exists {
		return store.Domain{}, newAppError(http.StatusConflict, "CONFLICT", "Subdomain is already taken")
	}

	if err := s.exec.AddVhost(ctx, user.Username, subdomain, phpVersion); err != nil {
		return store.Domain{}, fmt.Errorf("create vhost %s for %s: %w", subdomain, user.Username, err)
	}

	domain, err := s.store.CreateDomain(ctx, user.ID, subdomain, phpVersion)
	if err != nil {
		if errors.Is(err, store.ErrSubdomainTaken) {
			if rbErr := s.exec.DeleteVhost(ctx, user.Username, subdomain, true); rbErr != nil {
				slog.Error("rollback vhost after subdomain conflict failed", "username", user.Username, "subdomain", subdomain, "error", rbErr)
			}
			return store.Domain{}, newAppError(http.StatusConflict, "CONFLICT", "Subdomain is already taken")
		}
		return store.Domain{}, err
	}

	domain.FullDomain = domain.Subdomain + "." + s.cfg.BaseDomain
	domain.HasIndex = s.domainHasIndex(user.Username, domain.Subdomain)

	details := fmt.Sprintf("subdomain=%s php=%s", domain.Subdomain, domain.PHPVersion)
	if err := s.recordAudit(ctx, user.ID, "domain.create", "domain", domain.ID, details, ip); err != nil {
		return store.Domain{}, err
	}
	return domain, nil
}

func (s *PanelService) SwitchDomainPHP(ctx context.Context, user store.User, domainID int64, phpVersion, ip string) (store.Domain, error) {
	if domainID <= 0 {
		return store.Domain{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid domain id")
	}
	trimmedPHP := strings.TrimSpace(phpVersion)
	if err := executor.ValidatePHPVersion(trimmedPHP, s.cfg.EnabledPHPVersions); err != nil {
		return store.Domain{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", strings.TrimPrefix(err.Error(), executor.ErrInvalidInput.Error()+": "))
	}

	domain, err := s.store.GetUserDomainByID(ctx, user.ID, domainID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.Domain{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain not found")
		}
		return store.Domain{}, err
	}

	if err := s.exec.SwitchVhostPHP(ctx, user.Username, domain.Subdomain, trimmedPHP); err != nil {
		return store.Domain{}, fmt.Errorf("switch php for %s/%s: %w", user.Username, domain.Subdomain, err)
	}

	updated, err := s.store.UpdateDomainPHPVersion(ctx, user.ID, domain.ID, trimmedPHP)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.Domain{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain not found")
		}
		return store.Domain{}, err
	}

	updated.FullDomain = updated.Subdomain + "." + s.cfg.BaseDomain
	updated.HasIndex = s.domainHasIndex(user.Username, updated.Subdomain)

	details := fmt.Sprintf("subdomain=%s php=%s", updated.Subdomain, updated.PHPVersion)
	if err := s.recordAudit(ctx, user.ID, "domain.switch_php", "domain", updated.ID, details, ip); err != nil {
		return store.Domain{}, err
	}
	return updated, nil
}

func (s *PanelService) DeleteDomain(ctx context.Context, user store.User, domainID int64, deleteFiles bool, ip string) error {
	if domainID <= 0 {
		return newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid domain id")
	}

	domain, err := s.store.GetUserDomainByID(ctx, user.ID, domainID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return newAppError(http.StatusNotFound, "NOT_FOUND", "Domain not found")
		}
		return err
	}

	if err := s.exec.DeleteVhost(ctx, user.Username, domain.Subdomain, deleteFiles); err != nil {
		return fmt.Errorf("delete vhost %s/%s: %w", user.Username, domain.Subdomain, err)
	}

	if err := s.store.DeleteDomain(ctx, user.ID, domain.ID); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return newAppError(http.StatusNotFound, "NOT_FOUND", "Domain not found")
		}
		return err
	}

	details := fmt.Sprintf("subdomain=%s delete_files=%t", domain.Subdomain, deleteFiles)
	return s.recordAudit(ctx, user.ID, "domain.delete", "domain", domain.ID, details, ip)
}

func (s *PanelService) ListDatabases(ctx context.Context, user store.User) (PanelDatabasesResponse, error) {
	dbs, err := s.store.ListUserDatabases(ctx, user.ID)
	if err != nil {
		return PanelDatabasesResponse{}, err
	}
	return PanelDatabasesResponse{
		Databases: dbs,
		PMAURL:    s.cfg.PMAURL,
		DBHost:    "localhost",
	}, nil
}

func (s *PanelService) CreateDatabase(ctx context.Context, user store.User, input CreateDatabaseInput, ip string) (CreateDatabaseResult, error) {
	if user.Plan == nil {
		return CreateDatabaseResult{}, newAppError(http.StatusForbidden, "FORBIDDEN", "No hosting plan assigned to account")
	}

	suffix := strings.TrimSpace(input.DBSuffix)
	if err := executor.ValidateDBSuffix(suffix); err != nil {
		return CreateDatabaseResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", strings.TrimPrefix(err.Error(), executor.ErrInvalidInput.Error()+": "))
	}

	dbName := user.Username + "_" + suffix
	dbUser := dbName
	if err := executor.ValidateDBIdentifier(dbName); err != nil {
		return CreateDatabaseResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", strings.TrimPrefix(err.Error(), executor.ErrInvalidInput.Error()+": "))
	}

	counts, err := s.store.GetUserResourceCounts(ctx, user.ID)
	if err != nil {
		return CreateDatabaseResult{}, err
	}
	if counts.DatabasesCount >= user.Plan.MaxDatabases {
		return CreateDatabaseResult{}, newAppError(http.StatusForbidden, "QUOTA_EXCEEDED", fmt.Sprintf("Database quota reached (%d/%d)", counts.DatabasesCount, user.Plan.MaxDatabases))
	}

	exists, err := s.store.DatabaseExists(ctx, dbName)
	if err != nil {
		return CreateDatabaseResult{}, err
	}
	if exists {
		return CreateDatabaseResult{}, newAppError(http.StatusConflict, "CONFLICT", "Database name already exists")
	}

	password, err := generateRandomPassword(generatedPasswordLength)
	if err != nil {
		return CreateDatabaseResult{}, err
	}

	if err := s.exec.CreateDatabase(ctx, dbName, dbUser, password); err != nil {
		if errors.Is(err, executor.ErrAlreadyExists) {
			return CreateDatabaseResult{}, newAppError(http.StatusConflict, "CONFLICT", "Database name already exists")
		}
		return CreateDatabaseResult{}, fmt.Errorf("create database %s for %s: %w", dbName, user.Username, err)
	}

	db, err := s.store.CreateDatabase(ctx, user.ID, dbName, dbUser)
	if err != nil {
		if rbErr := s.exec.DeleteDatabase(ctx, dbName, dbUser); rbErr != nil {
			slog.Error("rollback database after sqlite insert failure failed", "db_name", dbName, "error", rbErr)
		}
		if errors.Is(err, store.ErrDatabaseTaken) {
			return CreateDatabaseResult{}, newAppError(http.StatusConflict, "CONFLICT", "Database name already exists")
		}
		return CreateDatabaseResult{}, err
	}

	if err := s.recordAudit(ctx, user.ID, "database.create", "database", db.ID, fmt.Sprintf("db_name=%s", db.DBName), ip); err != nil {
		return CreateDatabaseResult{}, err
	}
	return CreateDatabaseResult{
		Database: db,
		Password: password,
		DBHost:   "localhost",
		PMAURL:   s.cfg.PMAURL,
	}, nil
}

func (s *PanelService) ResetDatabasePassword(ctx context.Context, user store.User, dbID int64, ip string) (ResetDatabasePasswordResult, error) {
	if dbID <= 0 {
		return ResetDatabasePasswordResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid database id")
	}

	db, err := s.store.GetUserDatabaseByID(ctx, user.ID, dbID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return ResetDatabasePasswordResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Database not found")
		}
		return ResetDatabasePasswordResult{}, err
	}

	password, err := generateRandomPassword(generatedPasswordLength)
	if err != nil {
		return ResetDatabasePasswordResult{}, err
	}

	if err := s.exec.ResetDatabasePassword(ctx, db.DBUser, password); err != nil {
		return ResetDatabasePasswordResult{}, fmt.Errorf("reset password for database %s: %w", db.DBName, err)
	}

	if err := s.recordAudit(ctx, user.ID, "database.reset_password", "database", db.ID, fmt.Sprintf("db_name=%s", db.DBName), ip); err != nil {
		return ResetDatabasePasswordResult{}, err
	}
	return ResetDatabasePasswordResult{
		Database: db,
		Password: password,
		DBHost:   "localhost",
	}, nil
}

func (s *PanelService) DeleteDatabase(ctx context.Context, user store.User, dbID int64, ip string) error {
	if dbID <= 0 {
		return newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid database id")
	}

	db, err := s.store.GetUserDatabaseByID(ctx, user.ID, dbID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return newAppError(http.StatusNotFound, "NOT_FOUND", "Database not found")
		}
		return err
	}

	if err := s.exec.DeleteDatabase(ctx, db.DBName, db.DBUser); err != nil {
		return fmt.Errorf("delete database %s: %w", db.DBName, err)
	}

	if err := s.store.DeleteDatabase(ctx, user.ID, db.ID); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return newAppError(http.StatusNotFound, "NOT_FOUND", "Database not found")
		}
		return err
	}

	return s.recordAudit(ctx, user.ID, "database.delete", "database", db.ID, fmt.Sprintf("db_name=%s", db.DBName), ip)
}

func (s *PanelService) calculateUserDiskBytes(username string) (int64, error) {
	if err := executor.ValidateUsername(username); err != nil {
		return 0, err
	}
	baseDir, err := filepath.Abs(filepath.Clean(s.cfg.HostingDataDir()))
	if err != nil {
		return 0, fmt.Errorf("resolve data dir: %w", err)
	}
	userRoot := filepath.Clean(filepath.Join(baseDir, username))
	if !strings.HasPrefix(userRoot, baseDir+string(os.PathSeparator)) {
		return 0, fmt.Errorf("%w: user root escapes data directory", executor.ErrInvalidInput)
	}

	if _, err := os.Stat(userRoot); errors.Is(err, os.ErrNotExist) {
		return 0, nil
	} else if err != nil {
		return 0, fmt.Errorf("stat user root: %w", err)
	}

	var total int64
	walkErr := filepath.WalkDir(userRoot, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			if filepath.Dir(path) == userRoot && (d.Name() == ".logs" || d.Name() == ".tmp") {
				return filepath.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() {
			return nil
		}
		info, infoErr := d.Info()
		if infoErr != nil {
			return infoErr
		}
		total += info.Size()
		return nil
	})
	if walkErr != nil {
		return 0, fmt.Errorf("walk user directory: %w", walkErr)
	}
	return total, nil
}

func (s *PanelService) domainHasIndex(username, subdomain string) bool {
	if err := executor.ValidateUsername(username); err != nil {
		return false
	}
	if err := executor.ValidateSubdomain(subdomain); err != nil {
		return false
	}
	baseDir, err := filepath.Abs(filepath.Clean(s.cfg.HostingDataDir()))
	if err != nil {
		return false
	}
	pubDir := filepath.Clean(filepath.Join(baseDir, username, subdomain, "public_html"))
	if !strings.HasPrefix(pubDir, baseDir+string(os.PathSeparator)) {
		return false
	}
	for _, name := range []string{"index.html", "index.php"} {
		candidate := filepath.Join(pubDir, name)
		info, statErr := os.Lstat(candidate)
		if statErr == nil && info.Mode().IsRegular() {
			return true
		}
	}
	return false
}

func (s *PanelService) isReservedServiceSubdomain(subdomain string) bool {
	baseDomain := strings.ToLower(strings.TrimSpace(s.cfg.BaseDomain))
	if baseDomain == "" {
		return false
	}
	suffix := "." + baseDomain
	for _, rawURL := range []string{s.cfg.EffectiveWebTerminalURL(), s.cfg.PMAURL} {
		trimmed := strings.TrimSpace(rawURL)
		if trimmed == "" {
			continue
		}
		u, err := url.Parse(trimmed)
		if err != nil {
			continue
		}
		host := strings.ToLower(strings.TrimSpace(u.Hostname()))
		if !strings.HasSuffix(host, suffix) {
			continue
		}
		sub := strings.TrimSuffix(host, suffix)
		if sub == strings.ToLower(subdomain) {
			return true
		}
	}
	return false
}

func (s *PanelService) recordAudit(ctx context.Context, actorID int64, action, targetType string, targetID int64, details, ip string) error {
	return s.recordAuditWithType(ctx, actorID, action, targetType, strconv.FormatInt(targetID, 10), details, ip)
}

func (s *PanelService) recordAuditWithType(ctx context.Context, actorID int64, action, targetType, targetID, details, ip string) error {
	return s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID: &actorID,
		Action:      action,
		TargetType:  targetType,
		TargetID:    targetID,
		Details:     details,
		IPAddress:   ip,
	})
}
