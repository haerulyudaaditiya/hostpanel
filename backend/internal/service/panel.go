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
	"sync"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/mailer"
	"hostpanel/internal/oauth"
	"hostpanel/internal/store"
)

type PanelOverview struct {
	Plan               store.Plan `json:"plan"`
	DiskUsedBytes      int64      `json:"disk_used_bytes"`
	DiskUsedMB         float64    `json:"disk_used_mb"`
	DatabaseUsedBytes  *int64     `json:"database_used_bytes"`
	DatabaseUsedMB     *float64   `json:"database_used_mb"`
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

type UpdateDomainSettingsInput struct {
	DocrootSubpath  string `json:"docroot_subpath"`
	MaintenanceMode bool   `json:"maintenance_mode"`
}

type PHPOptionsResponse struct {
	DisplayErrors      bool     `json:"display_errors"`
	MemoryLimitMB      int      `json:"memory_limit_mb"`
	MaxExecutionTime   int      `json:"max_execution_time"`
	UploadMaxMB        int      `json:"upload_max_mb"`
	PostMaxMB          int      `json:"post_max_mb"`
	EnabledPHPVersions []string `json:"enabled_php_versions"`
	DefaultPHPVersion  string   `json:"default_php_version"`
}

type UpdatePHPOptionsInput struct {
	DisplayErrors    bool `json:"display_errors"`
	MemoryLimitMB    int  `json:"memory_limit_mb"`
	MaxExecutionTime int  `json:"max_execution_time"`
}

type PHPExtensionsResponse struct {
	Version    string   `json:"version"`
	Extensions []string `json:"extensions"`
}

const phpExtCacheTTL = 5 * time.Minute

type phpExtCacheEntry struct {
	extensions []string
	expiresAt  time.Time
}

type CreateDatabaseInput struct {
	DBSuffix string `json:"db_suffix"`
}

type PanelDatabasesResponse struct {
	Databases      []store.ClientDatabase `json:"databases"`
	TotalSizeBytes *int64                 `json:"total_size_bytes"`
	PMAURL         string                 `json:"pma_url"`
	DBHost         string                 `json:"db_host"`
}

type PanelActivityItem struct {
	ID          int64  `json:"id"`
	Category    string `json:"category"`
	Action      string `json:"action"`
	Description string `json:"description"`
	ActorLabel  string `json:"actor_label"`
	ByAdmin     bool   `json:"by_admin"`
	IPAddress   string `json:"ip_address"`
	CreatedAt   string `json:"created_at"`
}

type PanelActivityPage struct {
	Items  []PanelActivityItem `json:"items"`
	Total  int                 `json:"total"`
	Page   int                 `json:"page"`
	Limit  int                 `json:"limit"`
	Offset int                 `json:"offset"`
}

type PanelActivityQuery struct {
	Category string
	Page     int
	Limit    int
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
	store     *store.Store
	exec      executor.Executor
	cfg       config.Config
	mailer    mailer.Mailer
	github    oauth.GitHubProvider
	githubApp oauth.GitHubAppProvider
	now       func() time.Time

	phpExtMu    sync.Mutex
	phpExtCache map[string]phpExtCacheEntry

	backupOpMu        sync.Mutex
	activeBackupUsers map[int64]bool
	maxDBDumpBytes    int64

	fileWriteMu      sync.Mutex
	activeFileWrites map[int64]bool

	provisionMu        sync.Mutex
	userProvisionLocks map[int64]*sync.Mutex

	gitDeployMu      sync.Mutex
	activeGitDeploys map[int64]bool
	gitDeployWG      sync.WaitGroup

	cronMu          sync.Mutex
	runningCronJobs map[int64]bool
	lastCronMin     map[int64]string
	cronSem         chan struct{}
	cronWG          sync.WaitGroup
	cronNow         func() time.Time

	frameworkActionMu      sync.Mutex
	activeFrameworkActions map[int64]bool
}

func NewPanelService(st *store.Store, exec executor.Executor, cfg config.Config, github ...oauth.GitHubProvider) *PanelService {
	var gh oauth.GitHubProvider
	if len(github) > 0 && github[0] != nil {
		gh = github[0]
	} else {
		gh = oauth.NewGitHubClient(cfg)
	}
	return &PanelService{
		store:              st,
		exec:               exec,
		cfg:                cfg,
		github:             gh,
		now:                time.Now,
		phpExtCache:        make(map[string]phpExtCacheEntry),
		activeBackupUsers:  make(map[int64]bool),
		activeFileWrites:   make(map[int64]bool),
		userProvisionLocks: make(map[int64]*sync.Mutex),
		activeGitDeploys:   make(map[int64]bool),
		runningCronJobs:        make(map[int64]bool),
		lastCronMin:            make(map[int64]string),
		cronSem:                make(chan struct{}, cronMaxConcurrentRuns),
		cronNow:                time.Now,
		activeFrameworkActions: make(map[int64]bool),
	}
}

func (s *PanelService) acquireFileWriteLock(userID int64) (func(), error) {
	s.fileWriteMu.Lock()
	if s.activeFileWrites == nil {
		s.activeFileWrites = make(map[int64]bool)
	}
	if s.activeFileWrites[userID] {
		s.fileWriteMu.Unlock()
		return nil, newAppError(http.StatusConflict, "FILE_OP_IN_PROGRESS", "Another file operation is already in progress")
	}
	s.activeFileWrites[userID] = true
	s.fileWriteMu.Unlock()
	return func() {
		s.fileWriteMu.Lock()
		delete(s.activeFileWrites, userID)
		s.fileWriteMu.Unlock()
	}, nil
}

func (s *PanelService) lockUserProvision(userID int64) func() {
	s.provisionMu.Lock()
	if s.userProvisionLocks == nil {
		s.userProvisionLocks = make(map[int64]*sync.Mutex)
	}
	mu := s.userProvisionLocks[userID]
	if mu == nil {
		mu = &sync.Mutex{}
		s.userProvisionLocks[userID] = mu
	}
	s.provisionMu.Unlock()
	mu.Lock()
	return mu.Unlock
}

func (s *PanelService) SetGitHubApp(app oauth.GitHubAppProvider) {
	s.githubApp = app
}

func (s *PanelService) SetMailer(m mailer.Mailer) {
	s.mailer = m
}

func (s *PanelService) SetNow(fn func() time.Time) {
	if fn != nil {
		s.now = fn
	}
}

func (s *PanelService) panelNow() time.Time {
	if s.now != nil {
		return s.now()
	}
	return time.Now()
}

func buildUserPHPConfig(user store.User, planOverride *store.Plan) executor.PHPConfig {
	plan := user.Plan
	if planOverride != nil {
		plan = planOverride
	}
	uploadMax := EffectiveMaxUploadMB(plan)
	if uploadMax <= 0 {
		uploadMax = 64
	}
	memLimit := user.PHPMemoryLimitMB
	if memLimit == 0 {
		memLimit = 128
	}
	maxExec := user.PHPMaxExecutionTime
	if maxExec == 0 {
		maxExec = 30
	}
	return executor.PHPConfig{
		DisplayErrors:    user.PHPDisplayErrors,
		MemoryLimitMB:    memLimit,
		MaxExecutionTime: maxExec,
		UploadMaxMB:      uploadMax,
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
	var dbUsedBytes *int64
	var dbUsedMB *float64
	if counts.DatabasesCount == 0 {
		zeroBytes := int64(0)
		zeroMB := 0.0
		dbUsedBytes = &zeroBytes
		dbUsedMB = &zeroMB
	} else {
		dbs, dbErr := s.store.ListUserDatabases(ctx, user.ID)
		if dbErr != nil {
			return PanelOverview{}, dbErr
		}
		dbNames := make([]string, len(dbs))
		for i := range dbs {
			dbNames[i] = dbs[i].DBName
		}
		sizes, sizeErr := s.exec.GetDatabaseSizes(ctx, dbNames)
		if sizeErr != nil {
			slog.Warn("fetch overview database sizes failed", "user_id", user.ID, "error", sizeErr)
		} else {
			var total int64
			for i := range dbs {
				total += sizes[dbs[i].DBName]
			}
			roundedMB := math.Round((float64(total)/(1024*1024))*100) / 100
			dbUsedBytes = &total
			dbUsedMB = &roundedMB
		}
	}

	ov := PanelOverview{
		Plan:               *user.Plan,
		DiskUsedBytes:      diskBytes,
		DiskUsedMB:         diskMB,
		DatabaseUsedBytes:  dbUsedBytes,
		DatabaseUsedMB:     dbUsedMB,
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
		domains[i].HasIndex = s.domainHasIndex(user.Username, domains[i].Subdomain, domains[i].DocrootSubpath)
		domains[i].DetectedStack = s.detectDomainStack(user.Username, domains[i].Subdomain)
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

	unlockProvision := s.lockUserProvision(user.ID)
	defer unlockProvision()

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
		if rbErr := s.exec.DeleteVhost(ctx, user.Username, subdomain, true); rbErr != nil {
			slog.Error("rollback vhost after domain insert failure failed", "username", user.Username, "subdomain", subdomain, "error", rbErr)
		}
		if errors.Is(err, store.ErrSubdomainTaken) {
			return store.Domain{}, newAppError(http.StatusConflict, "CONFLICT", "Subdomain is already taken")
		}
		return store.Domain{}, err
	}

	domain.FullDomain = domain.Subdomain + "." + s.cfg.BaseDomain
	domain.HasIndex = s.domainHasIndex(user.Username, domain.Subdomain, domain.DocrootSubpath)
	domain.DetectedStack = s.detectDomainStack(user.Username, domain.Subdomain)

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

	if err := s.exec.UpdateVhostConfig(ctx, user.Username, domain.Subdomain, trimmedPHP, executor.VhostOptions{
		DocrootSubpath:  domain.DocrootSubpath,
		MaintenanceMode: domain.MaintenanceMode,
	}); err != nil {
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
	updated.HasIndex = s.domainHasIndex(user.Username, updated.Subdomain, updated.DocrootSubpath)
	updated.DetectedStack = s.detectDomainStack(user.Username, updated.Subdomain)

	details := fmt.Sprintf("subdomain=%s php=%s", updated.Subdomain, updated.PHPVersion)
	if err := s.recordAudit(ctx, user.ID, "domain.switch_php", "domain", updated.ID, details, ip); err != nil {
		return store.Domain{}, err
	}
	return updated, nil
}

func (s *PanelService) UpdateDomainSettings(ctx context.Context, user store.User, domainID int64, input UpdateDomainSettingsInput, ip string) (store.Domain, error) {
	if domainID <= 0 {
		return store.Domain{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid domain id")
	}
	if err := executor.ValidateDocrootSubpath(input.DocrootSubpath); err != nil {
		return store.Domain{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", strings.TrimPrefix(err.Error(), executor.ErrInvalidInput.Error()+": "))
	}

	domain, err := s.store.GetUserDomainByID(ctx, user.ID, domainID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.Domain{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain not found")
		}
		return store.Domain{}, err
	}

	if err := s.exec.UpdateVhostConfig(ctx, user.Username, domain.Subdomain, domain.PHPVersion, executor.VhostOptions{
		DocrootSubpath:  input.DocrootSubpath,
		MaintenanceMode: input.MaintenanceMode,
	}); err != nil {
		if errors.Is(err, executor.ErrInvalidInput) {
			return store.Domain{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", strings.TrimPrefix(err.Error(), executor.ErrInvalidInput.Error()+": "))
		}
		return store.Domain{}, fmt.Errorf("update vhost settings for %s/%s: %w", user.Username, domain.Subdomain, err)
	}

	updated, err := s.store.UpdateDomainSettings(ctx, user.ID, domain.ID, input.DocrootSubpath, input.MaintenanceMode)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.Domain{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain not found")
		}
		return store.Domain{}, err
	}

	updated.FullDomain = updated.Subdomain + "." + s.cfg.BaseDomain
	updated.HasIndex = s.domainHasIndex(user.Username, updated.Subdomain, updated.DocrootSubpath)
	updated.DetectedStack = s.detectDomainStack(user.Username, updated.Subdomain)

	docrootRel := "public_html"
	if updated.DocrootSubpath != "" {
		docrootRel = "public_html/" + updated.DocrootSubpath
	}
	maintVal := "off"
	if updated.MaintenanceMode {
		maintVal = "on"
	}
	details := fmt.Sprintf("subdomain=%s docroot=%s maintenance=%s", updated.Subdomain, docrootRel, maintVal)
	if err := s.recordAudit(ctx, user.ID, "domain.update_settings", "domain", updated.ID, details, ip); err != nil {
		return store.Domain{}, err
	}
	return updated, nil
}

func (s *PanelService) GetPHPOptions(_ context.Context, user store.User) (PHPOptionsResponse, error) {
	cfg := buildUserPHPConfig(user, nil)
	return PHPOptionsResponse{
		DisplayErrors:      cfg.DisplayErrors,
		MemoryLimitMB:      cfg.MemoryLimitMB,
		MaxExecutionTime:   cfg.MaxExecutionTime,
		UploadMaxMB:        cfg.UploadMaxMB,
		PostMaxMB:          cfg.UploadMaxMB + 2,
		EnabledPHPVersions: slices.Clone(s.cfg.EnabledPHPVersions),
		DefaultPHPVersion:  s.cfg.DefaultPHPVersion,
	}, nil
}

func (s *PanelService) UpdatePHPOptions(ctx context.Context, user store.User, input UpdatePHPOptionsInput, ip string) (PHPOptionsResponse, error) {
	baseCfg := buildUserPHPConfig(user, nil)
	nextCfg := executor.PHPConfig{
		DisplayErrors:    input.DisplayErrors,
		MemoryLimitMB:    input.MemoryLimitMB,
		MaxExecutionTime: input.MaxExecutionTime,
		UploadMaxMB:      baseCfg.UploadMaxMB,
	}
	if err := executor.ValidatePHPConfig(nextCfg); err != nil {
		return PHPOptionsResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", strings.TrimPrefix(err.Error(), executor.ErrInvalidInput.Error()+": "))
	}

	if err := s.exec.UpdateUserPHPConfig(ctx, user.Username, nextCfg); err != nil {
		return PHPOptionsResponse{}, fmt.Errorf("update php config for %s: %w", user.Username, err)
	}

	if _, err := s.store.UpdateUserPHPOptions(ctx, user.ID, nextCfg.DisplayErrors, nextCfg.MemoryLimitMB, nextCfg.MaxExecutionTime); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return PHPOptionsResponse{}, newAppError(http.StatusNotFound, "NOT_FOUND", "User not found")
		}
		return PHPOptionsResponse{}, err
	}

	dispVal := "off"
	if nextCfg.DisplayErrors {
		dispVal = "on"
	}
	details := fmt.Sprintf("display_errors=%s memory_limit_mb=%d max_execution_time=%d upload_max_mb=%d", dispVal, nextCfg.MemoryLimitMB, nextCfg.MaxExecutionTime, nextCfg.UploadMaxMB)
	if err := s.recordAudit(ctx, user.ID, "php.update_options", "user", user.ID, details, ip); err != nil {
		return PHPOptionsResponse{}, err
	}

	return PHPOptionsResponse{
		DisplayErrors:      nextCfg.DisplayErrors,
		MemoryLimitMB:      nextCfg.MemoryLimitMB,
		MaxExecutionTime:   nextCfg.MaxExecutionTime,
		UploadMaxMB:        nextCfg.UploadMaxMB,
		PostMaxMB:          nextCfg.UploadMaxMB + 2,
		EnabledPHPVersions: slices.Clone(s.cfg.EnabledPHPVersions),
		DefaultPHPVersion:  s.cfg.DefaultPHPVersion,
	}, nil
}

func (s *PanelService) GetPHPExtensions(ctx context.Context, version string) (PHPExtensionsResponse, error) {
	trimmed := strings.TrimSpace(version)
	if trimmed == "" {
		trimmed = s.cfg.DefaultPHPVersion
	}
	if err := executor.ValidatePHPVersion(trimmed, s.cfg.EnabledPHPVersions); err != nil {
		return PHPExtensionsResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", strings.TrimPrefix(err.Error(), executor.ErrInvalidInput.Error()+": "))
	}

	now := time.Now()
	s.phpExtMu.Lock()
	if entry, ok := s.phpExtCache[trimmed]; ok && now.Before(entry.expiresAt) {
		cached := slices.Clone(entry.extensions)
		s.phpExtMu.Unlock()
		return PHPExtensionsResponse{
			Version:    trimmed,
			Extensions: cached,
		}, nil
	}
	s.phpExtMu.Unlock()

	exts, err := s.exec.ListPHPExtensions(ctx, trimmed)
	if err != nil {
		return PHPExtensionsResponse{}, fmt.Errorf("list php %s extensions: %w", trimmed, err)
	}
	cloned := slices.Clone(exts)
	if cloned == nil {
		cloned = make([]string, 0)
	}

	s.phpExtMu.Lock()
	s.phpExtCache[trimmed] = phpExtCacheEntry{
		extensions: cloned,
		expiresAt:  time.Now().Add(phpExtCacheTTL),
	}
	s.phpExtMu.Unlock()

	return PHPExtensionsResponse{
		Version:    trimmed,
		Extensions: slices.Clone(cloned),
	}, nil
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

	var totalSize *int64
	if len(dbs) == 0 {
		zero := int64(0)
		totalSize = &zero
	} else {
		dbNames := make([]string, len(dbs))
		for i := range dbs {
			dbNames[i] = dbs[i].DBName
		}
		sizes, sizeErr := s.exec.GetDatabaseSizes(ctx, dbNames)
		if sizeErr != nil {
			slog.Warn("fetch user database sizes failed", "user_id", user.ID, "error", sizeErr)
		} else {
			var total int64
			for i := range dbs {
				sz := sizes[dbs[i].DBName]
				dbs[i].SizeBytes = &sz
				total += sz
			}
			totalSize = &total
		}
	}

	return PanelDatabasesResponse{
		Databases:      dbs,
		TotalSizeBytes: totalSize,
		PMAURL:         s.cfg.PMAURL,
		DBHost:         "localhost",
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

	unlockProvision := s.lockUserProvision(user.ID)
	defer unlockProvision()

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
			if errors.Is(err, os.ErrPermission) || errors.Is(err, os.ErrNotExist) {
				slog.Warn("skip unreadable or missing entry during disk calculation", "username", username, "path", path, "error", err)
				if d != nil && d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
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
			if errors.Is(infoErr, os.ErrNotExist) || errors.Is(infoErr, os.ErrPermission) {
				slog.Warn("skip entry with unavailable metadata during disk calculation", "username", username, "path", path, "error", infoErr)
				return nil
			}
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

func (s *PanelService) domainHasIndex(username, subdomain, docrootSubpath string) bool {
	if err := executor.ValidateUsername(username); err != nil {
		return false
	}
	if err := executor.ValidateSubdomain(subdomain); err != nil {
		return false
	}
	if err := executor.ValidateDocrootSubpath(docrootSubpath); err != nil {
		return false
	}
	baseDir, err := filepath.Abs(filepath.Clean(s.cfg.HostingDataDir()))
	if err != nil {
		return false
	}
	pubParts := []string{baseDir, username, subdomain, "public_html"}
	if docrootSubpath != "" {
		pubParts = append(pubParts, strings.Split(docrootSubpath, "/")...)
	}
	pubDir := filepath.Clean(filepath.Join(pubParts...))
	if !strings.HasPrefix(pubDir, baseDir+string(os.PathSeparator)) {
		return false
	}
	cur := filepath.Join(baseDir, username, subdomain, "public_html")
	if info, statErr := os.Lstat(cur); statErr != nil || info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
		return false
	}
	if docrootSubpath != "" {
		for _, seg := range strings.Split(docrootSubpath, "/") {
			cur = filepath.Join(cur, seg)
			info, statErr := os.Lstat(cur)
			if statErr != nil || info.Mode()&os.ModeSymlink != 0 || !info.IsDir() {
				return false
			}
		}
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

func isRegularNonSymlinkInRoot(root *os.Root, rel string) bool {
	info, err := root.Lstat(rel)
	return err == nil && info.Mode()&os.ModeSymlink == 0 && info.Mode().IsRegular()
}

func (s *PanelService) detectDomainStack(username, subdomain string) string {
	if err := executor.ValidateUsername(username); err != nil {
		return store.DomainStackPHP
	}
	if err := executor.ValidateSubdomain(subdomain); err != nil {
		return store.DomainStackPHP
	}
	baseDir, err := filepath.Abs(filepath.Clean(s.cfg.HostingDataDir()))
	if err != nil {
		return store.DomainStackPHP
	}
	userDir := filepath.Clean(filepath.Join(baseDir, username))
	if !strings.HasPrefix(userDir, baseDir+string(os.PathSeparator)) {
		return store.DomainStackPHP
	}
	userInfo, err := os.Lstat(userDir)
	if err != nil || userInfo.Mode()&os.ModeSymlink != 0 || !userInfo.IsDir() {
		return store.DomainStackPHP
	}

	root, err := os.OpenRoot(userDir)
	if err != nil {
		return store.DomainStackPHP
	}
	defer func() {
		if closeErr := root.Close(); closeErr != nil {
			slog.Warn("close user root after stack detection", "username", username, "error", closeErr)
		}
	}()

	pubRel := subdomain + "/public_html"
	exists, err := verifyDomainPublicDirInRoot(root, subdomain, pubRel)
	if err != nil || !exists {
		return store.DomainStackPHP
	}
	if isRegularNonSymlinkInRoot(root, pubRel+"/artisan") {
		return store.DomainStackLaravel
	}
	if isRegularNonSymlinkInRoot(root, pubRel+"/spark") {
		return store.DomainStackCI4
	}
	return store.DomainStackPHP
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

func (s *PanelService) recordAuditWithType(ctx context.Context, userID int64, action, targetType, targetID, details, ip string) error {
	actorID := userID
	if imp, ok := ImpersonatorFromContext(ctx); ok && imp != nil && imp.ID > 0 {
		actorID = imp.ID
	}
	targetUserID := userID
	return s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID:  &actorID,
		TargetUserID: &targetUserID,
		Action:       action,
		TargetType:   targetType,
		TargetID:     targetID,
		Details:      details,
		IPAddress:    ip,
	})
}

type FrameworkActionInput struct {
	Action string `json:"action"`
}

type FrameworkActionResponse struct {
	Action     string `json:"action"`
	ExitCode   int    `json:"exit_code"`
	TimedOut   bool   `json:"timed_out"`
	DurationMS int64  `json:"duration_ms"`
	Output     string `json:"output"`
}

func (s *PanelService) acquireFrameworkActionLock(domainID int64) (func(), error) {
	s.frameworkActionMu.Lock()
	if s.activeFrameworkActions == nil {
		s.activeFrameworkActions = make(map[int64]bool)
	}
	if s.activeFrameworkActions[domainID] {
		s.frameworkActionMu.Unlock()
		return nil, newAppError(http.StatusConflict, "FRAMEWORK_ACTION_IN_PROGRESS", "Aksi framework sedang berjalan untuk domain ini. Tunggu hingga selesai.")
	}
	s.activeFrameworkActions[domainID] = true
	s.frameworkActionMu.Unlock()
	return func() {
		s.frameworkActionMu.Lock()
		delete(s.activeFrameworkActions, domainID)
		s.frameworkActionMu.Unlock()
	}, nil
}

func (s *PanelService) RunDomainFrameworkAction(ctx context.Context, user store.User, domainID int64, rawAction, ip string) (FrameworkActionResponse, error) {
	action := strings.TrimSpace(rawAction)
	if err := executor.ValidateFrameworkAction(action); err != nil {
		return FrameworkActionResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Aksi framework tidak valid.")
	}

	domain, err := s.store.GetUserDomainByID(ctx, user.ID, domainID)
	if errors.Is(err, store.ErrNotFound) {
		return FrameworkActionResponse{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain tidak ditemukan.")
	}
	if err != nil {
		return FrameworkActionResponse{}, err
	}

	release, err := s.acquireFrameworkActionLock(domain.ID)
	if err != nil {
		return FrameworkActionResponse{}, err
	}
	defer release()

	runCtx, cancel := context.WithTimeout(ctx, 75*time.Second)
	defer cancel()

	start := time.Now()
	res, execErr := s.exec.RunFrameworkAction(runCtx, executor.RunFrameworkActionInput{
		Username:   user.Username,
		Subdomain:  domain.Subdomain,
		PHPVersion: domain.PHPVersion,
		Action:     action,
	})
	durMS := res.DurationMS
	if durMS <= 0 {
		durMS = time.Since(start).Milliseconds()
	}

	exitCode := res.ExitCode
	timedOut := res.TimedOut || errors.Is(runCtx.Err(), context.DeadlineExceeded)
	output := res.Output
	if timedOut {
		if exitCode == 0 {
			exitCode = 124
		}
		if output == "" {
			output = "Eksekusi melewati batas waktu 60 detik."
		}
	} else if execErr != nil {
		if exitCode == 0 {
			exitCode = -1
		}
		if output == "" {
			output = execErr.Error()
		}
	}
	if len(output) > 4096 {
		output = output[:4096]
	}

	if auditErr := s.recordAudit(ctx, user.ID, "domain.framework_action", "domain", domain.ID,
		fmt.Sprintf("domain=%s action=%s exit=%d", domain.Subdomain, action, exitCode), ip); auditErr != nil {
		slog.Warn("failed to write domain.framework_action audit log", "domain_id", domain.ID, "error", auditErr)
	}

	return FrameworkActionResponse{
		Action:     action,
		ExitCode:   exitCode,
		TimedOut:   timedOut,
		DurationMS: durMS,
		Output:     output,
	}, nil
}

func (s *PanelService) ListActivity(ctx context.Context, user store.User, query PanelActivityQuery) (PanelActivityPage, error) {
	limit := query.Limit
	if limit <= 0 {
		limit = 15
	}
	if limit > 50 {
		return PanelActivityPage{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "limit must be between 1 and 50")
	}
	page := query.Page
	if page <= 0 {
		page = 1
	}
	category := strings.ToLower(strings.TrimSpace(query.Category))
	switch category {
	case "", "all", "auth", "domain", "database", "backup", "admin", "impersonation":
	default:
		return PanelActivityPage{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "invalid category filter")
	}

	offset := (page - 1) * limit
	rows, total, err := s.store.ListClientActivity(ctx, store.ClientActivityFilter{
		UserID:   user.ID,
		Category: category,
		Limit:    limit,
		Offset:   offset,
	})
	if err != nil {
		return PanelActivityPage{}, err
	}

	items := make([]PanelActivityItem, 0, len(rows))
	for _, row := range rows {
		byAdmin := isAdminInitiatedActivity(row, user.ID)
		actorLabel := "Anda"
		ipAddress := row.IPAddress
		switch {
		case byAdmin:
			actorLabel = "Admin HostPanel"
			ipAddress = ""
		case row.Action == "billing.auto_suspend", row.Action == "notification.disk_quota_warning":
			actorLabel = "Sistem"
			ipAddress = ""
		case row.Action == "auth.login_failed" && row.ActorUserID == nil:
			actorLabel = "Tidak dikenal"
		}
		items = append(items, PanelActivityItem{
			ID:          row.ID,
			Category:    row.Category,
			Action:      row.Action,
			Description: formatClientActivityDescription(row.Action, row.Details),
			ActorLabel:  actorLabel,
			ByAdmin:     byAdmin,
			IPAddress:   ipAddress,
			CreatedAt:   row.CreatedAt,
		})
	}

	return PanelActivityPage{
		Items:  items,
		Total:  total,
		Page:   page,
		Limit:  limit,
		Offset: offset,
	}, nil
}

func isAdminInitiatedActivity(row store.ClientActivityRow, userID int64) bool {
	if strings.HasPrefix(row.Action, "user.") || row.Action == "admin.user_reset_2fa" || strings.HasPrefix(row.Action, "admin.impersonate") {
		return true
	}
	if row.ActorRole != nil && *row.ActorRole == store.UserRoleAdmin {
		return true
	}
	if row.ActorUserID != nil && *row.ActorUserID != userID {
		return true
	}
	return false
}

func formatClientActivityDescription(action, details string) string {
	meta := parseAuditDetails(details)
	switch action {
	case "auth.register":
		switch meta["method"] {
		case "google":
			return "Akun didaftarkan melalui Google"
		case "github":
			return "Akun didaftarkan melalui GitHub"
		default:
			return "Akun didaftarkan"
		}
	case "auth.onboarding_completed":
		return "Penyiapan akun selesai"
	case "auth.email_verified":
		return "Email berhasil diverifikasi"
	case "auth.login":
		switch meta["method"] {
		case "google":
			return "Berhasil masuk melalui Google"
		case "github":
			return "Berhasil masuk melalui GitHub"
		default:
			return "Berhasil masuk ke panel"
		}
	case "auth.login_failed":
		return "Percobaan masuk gagal"
	case "auth.password_change":
		return "Password panel diperbarui"
	case "auth.2fa_enable":
		return "Autentikasi dua faktor (2FA) diaktifkan"
	case "auth.2fa_disable":
		return "Autentikasi dua faktor (2FA) dinonaktifkan"
	case "admin.user_reset_2fa":
		return "Autentikasi dua faktor (2FA) direset oleh admin"
	case "auth.password_reset":
		return "Password panel direset melalui tautan pemulihan"
	case "auth.google_linked":
		return "Akun Google ditautkan"
	case "auth.google_connected":
		return "Akun Google dihubungkan"
	case "auth.google_disconnected":
		return "Koneksi akun Google diputuskan"
	case "auth.github_connected":
		return "Akun GitHub dihubungkan"
	case "auth.github_disconnected":
		return "Koneksi akun GitHub diputuskan"
	case "auth.logout_all":
		return "Keluar dari semua perangkat"
	case "sftp.reset_password":
		return "Password SFTP direset"
	case "domain.create":
		if sub := meta["subdomain"]; sub != "" {
			return "Menambahkan subdomain " + sub
		}
		return "Menambahkan subdomain"
	case "domain.switch_php":
		sub := meta["subdomain"]
		php := meta["php_version"]
		if sub != "" && php != "" {
			return fmt.Sprintf("Mengubah versi PHP %s ke %s", sub, php)
		}
		return "Mengubah versi PHP domain"
	case "domain.delete":
		if sub := meta["subdomain"]; sub != "" {
			return "Menghapus subdomain " + sub
		}
		return "Menghapus subdomain"
	case "domain.update_settings":
		if sub := meta["subdomain"]; sub != "" {
			return "Memperbarui pengaturan domain " + sub
		}
		return "Memperbarui pengaturan domain"
	case "domain.git_deploy":
		if sub := meta["subdomain"]; sub != "" {
			return "Menjalankan Git Deploy pada " + sub
		}
		return "Menjalankan Git Deploy"
	case "notification.disk_quota_warning":
		if pct := meta["used_pct"]; pct != "" {
			return fmt.Sprintf("Peringatan kuota disk (%s%%) dikirim melalui email", pct)
		}
		return "Peringatan kuota disk dikirim melalui email"
	case "domain.env_updated":
		if sub := meta["subdomain"]; sub != "" {
			return "Memperbarui file .env pada " + sub
		}
		return "Memperbarui file .env"
	case "domain.framework_action":
		action := meta["action"]
		dom := meta["domain"]
		if dom != "" && action != "" {
			return fmt.Sprintf("Menjalankan aksi %s pada %s", action, dom)
		}
		if dom != "" {
			return "Menjalankan aksi framework pada " + dom
		}
		return "Menjalankan aksi framework"
	case "php.update_options":
		return "Memperbarui pengaturan PHP akun"
	case "database.create":
		if db := meta["db_name"]; db != "" {
			return "Membuat database " + db
		}
		return "Membuat database"
	case "database.reset_password":
		if db := meta["db_name"]; db != "" {
			return "Mereset password database " + db
		}
		return "Mereset password database"
	case "database.delete":
		if db := meta["db_name"]; db != "" {
			return "Menghapus database " + db
		}
		return "Menghapus database"
	case "backup.create":
		return "Membuat cadangan akun"
	case "backup.restore":
		return "Memulihkan cadangan akun"
	case "backup.delete":
		return "Menghapus cadangan akun"
	case "billing.invoice_create":
		if inv := meta["invoice"]; inv != "" {
			return "Membuat tagihan " + inv
		}
		return "Membuat tagihan"
	case "billing.invoice_approve":
		if inv := meta["invoice"]; inv != "" {
			return "Pembayaran tagihan " + inv + " dikonfirmasi"
		}
		return "Pembayaran tagihan dikonfirmasi"
	case "billing.invoice_cancel":
		if inv := meta["invoice"]; inv != "" {
			return "Membatalkan tagihan " + inv
		}
		return "Membatalkan tagihan"
	case "billing.auto_suspend":
		return "Layanan ditangguhkan otomatis karena masa aktif berakhir"
	case "user.approve":
		return "Akun diaktifkan"
	case "user.suspend":
		return "Akun ditangguhkan"
	case "user.unsuspend":
		return "Akun diaktifkan kembali"
	case "user.update_plan":
		return "Paket hosting diperbarui"
	case "user.reset_password":
		return "Password panel direset oleh admin"
	case "admin.impersonate_start":
		return "Sesi Mode Bantuan Admin dimulai"
	case "admin.impersonate_stop":
		return "Sesi Mode Bantuan Admin berakhir"
	default:
		return "Aktivitas akun tercatat"
	}
}

func parseAuditDetails(details string) map[string]string {
	out := make(map[string]string)
	for _, token := range strings.Fields(details) {
		k, v, ok := strings.Cut(token, "=")
		if !ok || k == "" || v == "" {
			continue
		}
		out[k] = v
	}
	return out
}
