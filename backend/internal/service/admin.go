package service

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"math/big"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/mailer"
	"hostpanel/internal/store"

	"github.com/shirou/gopsutil/v4/cpu"
	"github.com/shirou/gopsutil/v4/disk"
	"github.com/shirou/gopsutil/v4/mem"
	"golang.org/x/crypto/bcrypt"
)

const (
	generatedPasswordLength = 16
	maxPlanNameLength       = 64
	maxPlanPriceIDR         = 100_000_000
	maxAnnouncementLength   = 500
	maxAuditLogLimit        = 200
	passwordCharset         = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_"
)

type HostMetrics struct {
	CPUPercent      float64 `json:"cpu_percent"`
	RAMUsedBytes    uint64  `json:"ram_used_bytes"`
	RAMTotalBytes   uint64  `json:"ram_total_bytes"`
	RAMUsedPercent  float64 `json:"ram_used_percent"`
	DiskUsedBytes   uint64  `json:"disk_used_bytes"`
	DiskTotalBytes  uint64  `json:"disk_total_bytes"`
	DiskUsedPercent float64 `json:"disk_used_percent"`
}

type AdminOverview struct {
	Host     HostMetrics            `json:"host"`
	Services executor.ServiceStatus `json:"services"`
	Counts   store.AdminCounts      `json:"counts"`
}

type ApproveUserResult struct {
	User        store.User `json:"user"`
	SFTPEnabled bool       `json:"sftp_enabled"`
}

type ResetPasswordResult struct {
	UserID            int64  `json:"user_id"`
	Username          string `json:"username"`
	TemporaryPassword string `json:"temporary_password"`
}

type UpdateUserPlanInput struct {
	PlanID int64 `json:"plan_id"`
}

type PlanInput struct {
	Name         string `json:"name"`
	PriceIDR     int    `json:"price_idr"`
	MaxDomains   int    `json:"max_domains"`
	MaxDatabases int    `json:"max_databases"`
	DiskQuotaMB  int    `json:"disk_quota_mb"`
	MaxUploadMB  int    `json:"max_upload_mb"`
	IsActive     *bool  `json:"is_active"`
}

type AdminResources struct {
	Domains            []store.AdminDomain    `json:"domains"`
	Databases          []store.ClientDatabase `json:"databases"`
	TotalDatabaseBytes *int64                 `json:"total_database_bytes"`
}

type UpdateAnnouncementInput struct {
	Message string `json:"message"`
}

type AuditLogPage struct {
	Items  []store.AuditLog `json:"items"`
	Total  int              `json:"total"`
	Page   int              `json:"page"`
	Limit  int              `json:"limit"`
	Offset int              `json:"offset"`
}

type AdminAuditLogQuery struct {
	Query    string
	Category string
	Range    string
	Limit    int
	Offset   int
}

type AdminService struct {
	store       *store.Store
	exec        executor.Executor
	cfg         config.Config
	mailer      mailer.Mailer
	health      *systemHealthState
	lifecycleMu *sync.Mutex
}

func NewAdminService(st *store.Store, exec executor.Executor, cfg config.Config, m mailer.Mailer, lifecycleMu *sync.Mutex) *AdminService {
	if lifecycleMu == nil {
		lifecycleMu = &sync.Mutex{}
	}
	return &AdminService{
		store:       st,
		exec:        exec,
		cfg:         cfg,
		mailer:      m,
		health:      newSystemHealthState(),
		lifecycleMu: lifecycleMu,
	}
}

func (s *AdminService) GetOverview(ctx context.Context) (AdminOverview, error) {
	host, err := s.collectHostMetrics(ctx)
	if err != nil {
		return AdminOverview{}, err
	}

	services, err := s.exec.CheckServices(ctx)
	if err != nil {
		return AdminOverview{}, fmt.Errorf("check services: %w", err)
	}

	counts, err := s.store.GetAdminCounts(ctx)
	if err != nil {
		return AdminOverview{}, err
	}

	return AdminOverview{
		Host:     host,
		Services: services,
		Counts:   counts,
	}, nil
}

func (s *AdminService) collectHostMetrics(ctx context.Context) (HostMetrics, error) {
	cpuPcts, err := cpu.PercentWithContext(ctx, 0, false)
	if err != nil {
		return HostMetrics{}, fmt.Errorf("read cpu usage: %w", err)
	}
	var cpuPct float64
	if len(cpuPcts) > 0 {
		cpuPct = roundOneDecimal(cpuPcts[0])
	}

	vm, err := mem.VirtualMemoryWithContext(ctx)
	if err != nil {
		return HostMetrics{}, fmt.Errorf("read memory usage: %w", err)
	}

	diskPath := s.cfg.HostingDataDir()
	if diskPath == "" {
		diskPath = "/"
	} else if _, statErr := os.Stat(diskPath); statErr != nil {
		diskPath = "/"
	}

	du, err := disk.UsageWithContext(ctx, diskPath)
	if err != nil {
		return HostMetrics{}, fmt.Errorf("read disk usage: %w", err)
	}

	return HostMetrics{
		CPUPercent:      cpuPct,
		RAMUsedBytes:    vm.Used,
		RAMTotalBytes:   vm.Total,
		RAMUsedPercent:  roundOneDecimal(vm.UsedPercent),
		DiskUsedBytes:   du.Used,
		DiskTotalBytes:  du.Total,
		DiskUsedPercent: roundOneDecimal(du.UsedPercent),
	}, nil
}

func (s *AdminService) ListUsers(ctx context.Context, statusFilter string) ([]store.User, error) {
	status := strings.TrimSpace(statusFilter)
	switch status {
	case "", store.UserStatusOnboarding, store.UserStatusPending, store.UserStatusActive, store.UserStatusSuspended:
	default:
		return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid status filter")
	}
	return s.store.ListUsers(ctx, status)
}

func (s *AdminService) ApproveUser(ctx context.Context, actor store.User, targetID int64, ip string) (ApproveUserResult, error) {
	s.lifecycleMu.Lock()
	defer s.lifecycleMu.Unlock()

	target, err := s.getTargetUser(ctx, targetID)
	if err != nil {
		return ApproveUserResult{}, err
	}
	if target.Role == store.UserRoleAdmin {
		return ApproveUserResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot approve an administrator account")
	}
	if target.Status != store.UserStatusPending {
		return ApproveUserResult{}, newAppError(http.StatusConflict, "INVALID_STATE", "Only pending users can be approved")
	}
	if target.EmailVerifiedAt == nil {
		return ApproveUserResult{}, newAppError(http.StatusConflict, "EMAIL_NOT_VERIFIED", "User email must be verified before approval")
	}
	if target.Username == "" || target.PlanID == nil {
		return ApproveUserResult{}, newAppError(http.StatusConflict, "INVALID_STATE", "User onboarding is incomplete")
	}

	unpaidInvoiceNumber, err := s.store.GetUnpaidRegistrationInvoiceNumber(ctx, target.ID)
	if err != nil {
		return ApproveUserResult{}, err
	}
	if unpaidInvoiceNumber != "" {
		return ApproveUserResult{}, newAppError(
			http.StatusConflict,
			"BILLING_APPROVAL_REQUIRED",
			"Pending user has an unpaid registration invoice; confirm payment in Billing instead.",
		)
	}

	sftpPass, err := generateRandomPassword(generatedPasswordLength)
	if err != nil {
		return ApproveUserResult{}, err
	}

	if err := s.exec.ProvisionUser(ctx, target.Username, sftpPass); err != nil {
		return ApproveUserResult{}, fmt.Errorf("provision user %s: %w", target.Username, err)
	}
	if err := s.exec.UpdateUserPHPConfig(ctx, target.Username, buildUserPHPConfig(target, nil)); err != nil {
		return ApproveUserResult{}, fmt.Errorf("sync php config for user %s: %w", target.Username, err)
	}

	updated, err := s.store.ActivatePendingUser(ctx, target.ID)
	if err != nil {
		if errors.Is(err, store.ErrInvalidState) {
			return ApproveUserResult{}, newAppError(http.StatusConflict, "INVALID_STATE", "Only pending users can be approved")
		}
		return ApproveUserResult{}, err
	}

	if err := s.recordAudit(ctx, actor, "user.approve", "user", target.ID, "username="+target.Username, ip); err != nil {
		return ApproveUserResult{}, err
	}

	if s.mailer != nil {
		planName := "Hosting"
		if updated.Plan != nil && strings.TrimSpace(updated.Plan.Name) != "" {
			planName = updated.Plan.Name
		}
		if err := s.mailer.SendAccountApproved(ctx, updated.Email, updated.Name, updated.Username, planName, s.loginURL()); err != nil {
			slog.Warn("failed to send account approved email", "user_id", updated.ID, "error", err)
		}
	}

	return ApproveUserResult{
		User:        updated,
		SFTPEnabled: s.cfg.SFTPEnabled,
	}, nil
}

func (s *AdminService) SuspendUser(ctx context.Context, actor store.User, targetID int64, ip string) (store.User, error) {
	if actor.ID == targetID {
		return store.User{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot suspend your own account")
	}
	target, err := s.getTargetUser(ctx, targetID)
	if err != nil {
		return store.User{}, err
	}
	if target.Role == store.UserRoleAdmin {
		return store.User{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot suspend an administrator account")
	}
	if target.Status != store.UserStatusActive {
		return store.User{}, newAppError(http.StatusConflict, "INVALID_STATE", "Only active users can be suspended")
	}

	if err := s.exec.SuspendUser(ctx, target.Username); err != nil {
		return store.User{}, fmt.Errorf("suspend user %s: %w", target.Username, err)
	}

	reasonAdmin := store.SuspendReasonAdmin
	updated, err := s.store.UpdateUserStatusAndReason(ctx, target.ID, store.UserStatusSuspended, &reasonAdmin)
	if err != nil {
		return store.User{}, err
	}
	newVersion, err := s.store.BumpTokenVersion(ctx, target.ID)
	if err != nil {
		return store.User{}, err
	}
	updated.TokenVersion = newVersion

	if err := s.recordAudit(ctx, actor, "user.suspend", "user", target.ID, "username="+target.Username, ip); err != nil {
		return store.User{}, err
	}
	if s.mailer != nil {
		if err := s.mailer.SendAccountSuspended(ctx, updated.Email, updated.Name); err != nil {
			slog.Warn("failed to send account suspended email", "user_id", updated.ID, "error", err)
		}
	}
	return updated, nil
}

func (s *AdminService) UnsuspendUser(ctx context.Context, actor store.User, targetID int64, ip string) (store.User, error) {
	target, err := s.getTargetUser(ctx, targetID)
	if err != nil {
		return store.User{}, err
	}
	if target.Role == store.UserRoleAdmin {
		return store.User{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot unsuspend an administrator account")
	}
	if target.Status != store.UserStatusSuspended {
		return store.User{}, newAppError(http.StatusConflict, "INVALID_STATE", "Only suspended users can be unsuspended")
	}

	if err := s.exec.UnsuspendUser(ctx, target.Username); err != nil {
		return store.User{}, fmt.Errorf("unsuspend user %s: %w", target.Username, err)
	}

	updated, err := s.store.UpdateUserStatusAndReason(ctx, target.ID, store.UserStatusActive, nil)
	if err != nil {
		return store.User{}, err
	}

	if err := s.recordAudit(ctx, actor, "user.unsuspend", "user", target.ID, "username="+target.Username, ip); err != nil {
		return store.User{}, err
	}
	if s.mailer != nil {
		if err := s.mailer.SendAccountReactivated(ctx, updated.Email, updated.Name, s.loginURL()); err != nil {
			slog.Warn("failed to send account reactivated email", "user_id", updated.ID, "error", err)
		}
	}
	return updated, nil
}

func (s *AdminService) UpdateUserPlan(ctx context.Context, actor store.User, targetID, planID int64, ip string) (store.User, error) {
	if planID <= 0 {
		return store.User{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Valid plan_id is required")
	}
	target, err := s.getTargetUser(ctx, targetID)
	if err != nil {
		return store.User{}, err
	}
	if target.Role == store.UserRoleAdmin {
		return store.User{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot assign a hosting plan to an administrator")
	}

	nextPlan, err := s.store.GetActivePlanByID(ctx, planID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.User{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Selected plan is invalid or inactive")
		}
		return store.User{}, err
	}

	if (target.Status == store.UserStatusActive || target.Status == store.UserStatusSuspended) && target.Username != "" {
		if err := s.exec.UpdateUserPHPConfig(ctx, target.Username, buildUserPHPConfig(target, &nextPlan)); err != nil {
			return store.User{}, fmt.Errorf("sync php upload limit for %s: %w", target.Username, err)
		}
	}

	updated, err := s.store.UpdateUserPlan(ctx, target.ID, planID)
	if err != nil {
		if errors.Is(err, store.ErrPlanNotFound) {
			return store.User{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Selected plan is invalid or inactive")
		}
		if errors.Is(err, store.ErrNotFound) {
			return store.User{}, newAppError(http.StatusNotFound, "NOT_FOUND", "User not found")
		}
		return store.User{}, err
	}

	details := fmt.Sprintf("username=%s plan_id=%d", target.Username, planID)
	if err := s.recordAudit(ctx, actor, "user.update_plan", "user", target.ID, details, ip); err != nil {
		return store.User{}, err
	}
	return updated, nil
}

func (s *AdminService) ResetUserPassword(ctx context.Context, actor store.User, targetID int64, ip string) (ResetPasswordResult, error) {
	if actor.ID == targetID {
		return ResetPasswordResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot reset your own password via admin reset")
	}
	target, err := s.getTargetUser(ctx, targetID)
	if err != nil {
		return ResetPasswordResult{}, err
	}
	if target.Role == store.UserRoleAdmin {
		return ResetPasswordResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot reset password for an administrator account")
	}
	if target.Status == store.UserStatusOnboarding || target.Username == "" {
		return ResetPasswordResult{}, newAppError(http.StatusConflict, "INVALID_STATE", "Cannot reset password for an incomplete onboarding account")
	}

	tempPass, err := generateRandomPassword(generatedPasswordLength)
	if err != nil {
		return ResetPasswordResult{}, err
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(tempPass), bcryptCost)
	if err != nil {
		return ResetPasswordResult{}, fmt.Errorf("hash temporary password: %w", err)
	}

	if _, err := s.store.UpdateUserPassword(ctx, target.ID, string(hash)); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return ResetPasswordResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "User not found")
		}
		return ResetPasswordResult{}, err
	}

	if err := s.recordAudit(ctx, actor, "user.reset_password", "user", target.ID, "username="+target.Username, ip); err != nil {
		return ResetPasswordResult{}, err
	}

	return ResetPasswordResult{
		UserID:            target.ID,
		Username:          target.Username,
		TemporaryPassword: tempPass,
	}, nil
}

func (s *AdminService) ResetUser2FA(ctx context.Context, actor store.User, targetID int64, ip string) (store.User, error) {
	target, err := s.getTargetUser(ctx, targetID)
	if err != nil {
		return store.User{}, err
	}
	if target.Role != store.UserRoleUser {
		return store.User{}, newAppError(http.StatusForbidden, "FORBIDDEN", "Cannot reset 2FA for an administrator account")
	}
	if !target.TOTPEnabled {
		return store.User{}, newAppError(http.StatusConflict, "INVALID_STATE", "2FA is not enabled for this user")
	}

	if _, err := s.store.DisableTOTP(ctx, target.ID); err != nil {
		if errors.Is(err, store.ErrInvalidState) {
			return store.User{}, newAppError(http.StatusConflict, "INVALID_STATE", "2FA is not enabled for this user")
		}
		return store.User{}, err
	}
	if _, err := s.store.BumpTokenVersion(ctx, target.ID); err != nil {
		return store.User{}, err
	}

	updated, err := s.store.GetUserByID(ctx, target.ID)
	if err != nil {
		return store.User{}, err
	}

	details := "username=" + target.Username
	if target.Username == "" {
		details = "email=" + target.Email
	}
	if err := s.recordAudit(ctx, actor, "admin.user_reset_2fa", "user", target.ID, details, ip); err != nil {
		return store.User{}, err
	}
	return updated, nil
}

func (s *AdminService) DeleteUser(ctx context.Context, actor store.User, targetID int64, ip string) error {
	if actor.ID == targetID {
		return newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot delete your own account")
	}
	target, err := s.getTargetUser(ctx, targetID)
	if err != nil {
		return err
	}
	if target.Role == store.UserRoleAdmin {
		return newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot delete an administrator account")
	}

	dbs, err := s.store.ListUserDatabases(ctx, target.ID)
	if err != nil {
		return err
	}
	for _, db := range dbs {
		if err := s.exec.DeleteDatabase(ctx, db.DBName, db.DBUser); err != nil {
			return fmt.Errorf("drop database %s for user %s: %w", db.DBName, target.Username, err)
		}
	}

	if target.Username != "" && target.Status != store.UserStatusOnboarding && target.Status != store.UserStatusPending {
		if err := s.exec.DeleteUser(ctx, target.Username); err != nil {
			return fmt.Errorf("delete OS user %s: %w", target.Username, err)
		}
	}

	if err := s.store.DeleteUser(ctx, target.ID); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return newAppError(http.StatusNotFound, "NOT_FOUND", "User not found")
		}
		return err
	}

	if target.Username != "" && executor.ValidateUsername(target.Username) == nil {
		clientsDir := filepath.Clean(filepath.Join(s.cfg.BackupDir(), "clients"))
		userBackupDir := filepath.Clean(filepath.Join(clientsDir, target.Username))
		if strings.HasPrefix(userBackupDir, clientsDir+string(os.PathSeparator)) {
			if rmErr := os.RemoveAll(userBackupDir); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
				slog.Warn("failed to remove user backup directory", "username", target.Username, "path", userBackupDir, "error", rmErr)
			}
		}
	}

	details := fmt.Sprintf("username=%s dropped_dbs=%d", target.Username, len(dbs))
	return s.recordAudit(ctx, actor, "user.delete", "user", target.ID, details, ip)
}

func (s *AdminService) ListPlans(ctx context.Context) ([]store.Plan, error) {
	return s.store.ListAllPlans(ctx)
}

func (s *AdminService) CreatePlan(ctx context.Context, actor store.User, input PlanInput, ip string) (store.Plan, error) {
	isActive := true
	if input.IsActive != nil {
		isActive = *input.IsActive
	}

	write, err := validatePlanInput(input, isActive)
	if err != nil {
		return store.Plan{}, err
	}

	created, err := s.store.CreatePlan(ctx, write)
	if err != nil {
		if errors.Is(err, store.ErrPlanNameTaken) {
			return store.Plan{}, newAppError(http.StatusConflict, "CONFLICT", "Plan name already exists")
		}
		return store.Plan{}, err
	}

	if err := s.recordAudit(ctx, actor, "plan.create", "plan", created.ID, "name="+created.Name, ip); err != nil {
		return store.Plan{}, err
	}
	return created, nil
}

func (s *AdminService) UpdatePlan(ctx context.Context, actor store.User, planID int64, input PlanInput, ip string) (store.Plan, error) {
	existing, err := s.store.GetPlanByID(ctx, planID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.Plan{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Plan not found")
		}
		return store.Plan{}, err
	}

	isActive := existing.IsActive
	if input.IsActive != nil {
		isActive = *input.IsActive
	}

	write, err := validatePlanInput(input, isActive)
	if err != nil {
		return store.Plan{}, err
	}

	updated, err := s.store.UpdatePlan(ctx, planID, write)
	if err != nil {
		if errors.Is(err, store.ErrPlanNameTaken) {
			return store.Plan{}, newAppError(http.StatusConflict, "CONFLICT", "Plan name already exists")
		}
		if errors.Is(err, store.ErrNotFound) {
			return store.Plan{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Plan not found")
		}
		return store.Plan{}, err
	}

	if err := s.recordAudit(ctx, actor, "plan.update", "plan", updated.ID, "name="+updated.Name, ip); err != nil {
		return store.Plan{}, err
	}
	return updated, nil
}

func (s *AdminService) ListResources(ctx context.Context) (AdminResources, error) {
	domains, err := s.store.ListAllDomains(ctx)
	if err != nil {
		return AdminResources{}, err
	}
	for i := range domains {
		domains[i].FullDomain = domains[i].Subdomain + "." + s.cfg.BaseDomain
	}

	dbs, err := s.store.ListAllClientDatabases(ctx)
	if err != nil {
		return AdminResources{}, err
	}

	var totalDBBytes *int64
	if len(dbs) == 0 {
		zero := int64(0)
		totalDBBytes = &zero
	} else {
		dbNames := make([]string, len(dbs))
		for i := range dbs {
			dbNames[i] = dbs[i].DBName
		}
		sizes, sizeErr := s.exec.GetDatabaseSizes(ctx, dbNames)
		if sizeErr != nil {
			slog.Warn("fetch admin database sizes failed", "error", sizeErr)
		} else {
			var total int64
			for i := range dbs {
				sz := sizes[dbs[i].DBName]
				dbs[i].SizeBytes = &sz
				total += sz
			}
			totalDBBytes = &total
		}
	}

	return AdminResources{
		Domains:            domains,
		Databases:          dbs,
		TotalDatabaseBytes: totalDBBytes,
	}, nil
}

func (s *AdminService) UpdateAnnouncement(ctx context.Context, actor store.User, message, ip string) (string, error) {
	trimmed := strings.TrimSpace(message)
	if len(trimmed) > maxAnnouncementLength {
		return "", newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Announcement must be 500 characters or fewer")
	}

	if err := s.store.SetSetting(ctx, store.SettingAnnouncement, trimmed); err != nil {
		return "", err
	}

	details := "cleared"
	if trimmed != "" {
		details = fmt.Sprintf("length=%d", len(trimmed))
	}
	if err := s.recordAuditStringTarget(ctx, actor, "announcement.update", "setting", store.SettingAnnouncement, details, ip); err != nil {
		return "", err
	}
	return trimmed, nil
}

func (s *AdminService) ListAuditLogs(ctx context.Context, query AdminAuditLogQuery) (AuditLogPage, error) {
	if query.Limit < 1 || query.Limit > maxAuditLogLimit {
		return AuditLogPage{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "limit must be between 1 and 200")
	}
	if query.Offset < 0 {
		return AuditLogPage{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "offset must be 0 or greater")
	}

	category := strings.ToLower(strings.TrimSpace(query.Category))
	switch category {
	case "", "all", "auth", "domain", "database", "backup", "admin", "impersonation":
	default:
		return AuditLogPage{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "invalid category filter")
	}

	rng := strings.ToLower(strings.TrimSpace(query.Range))
	switch rng {
	case "", "all", "24h", "7d", "30d":
	default:
		return AuditLogPage{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "invalid range filter")
	}

	items, total, err := s.store.ListAuditLogsFiltered(ctx, store.AuditLogFilter{
		Query:    strings.TrimSpace(query.Query),
		Category: category,
		Range:    rng,
		Limit:    query.Limit,
		Offset:   query.Offset,
	})
	if err != nil {
		return AuditLogPage{}, err
	}

	page := (query.Offset / query.Limit) + 1
	return AuditLogPage{
		Items:  items,
		Total:  total,
		Page:   page,
		Limit:  query.Limit,
		Offset: query.Offset,
	}, nil
}

func (s *AdminService) getTargetUser(ctx context.Context, targetID int64) (store.User, error) {
	if targetID <= 0 {
		return store.User{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid user id")
	}
	user, err := s.store.GetUserByID(ctx, targetID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.User{}, newAppError(http.StatusNotFound, "NOT_FOUND", "User not found")
		}
		return store.User{}, err
	}
	return user, nil
}

func (s *AdminService) loginURL() string {
	origin := strings.TrimRight(strings.TrimSpace(s.cfg.AppOrigin), "/")
	if origin == "" {
		return "http://localhost:5173/login"
	}
	return origin + "/login"
}

func (s *AdminService) recordAudit(ctx context.Context, actor store.User, action, targetType string, targetID int64, details, ip string) error {
	return s.recordAuditStringTarget(ctx, actor, action, targetType, strconv.FormatInt(targetID, 10), details, ip)
}

func (s *AdminService) recordAuditStringTarget(ctx context.Context, actor store.User, action, targetType, targetID, details, ip string) error {
	actorID := actor.ID
	var targetUserID *int64
	if targetType == "user" && action != "user.delete" {
		if parsed, err := strconv.ParseInt(targetID, 10, 64); err == nil && parsed > 0 {
			targetUserID = &parsed
		}
	}
	return s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID:  &actorID,
		TargetUserID: targetUserID,
		Action:       action,
		TargetType:   targetType,
		TargetID:     targetID,
		Details:      details,
		IPAddress:    ip,
	})
}

func validatePlanInput(input PlanInput, isActive bool) (store.PlanWrite, error) {
	name := strings.TrimSpace(input.Name)
	if name == "" || len(name) > maxPlanNameLength {
		return store.PlanWrite{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Plan name must be between 1 and 64 characters")
	}
	if input.PriceIDR < 0 || input.PriceIDR > maxPlanPriceIDR {
		return store.PlanWrite{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "price_idr must be between 0 and 100000000")
	}
	if input.MaxDomains < 1 {
		return store.PlanWrite{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "max_domains must be at least 1")
	}
	if input.MaxDatabases < 1 {
		return store.PlanWrite{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "max_databases must be at least 1")
	}
	if input.DiskQuotaMB < 10 {
		return store.PlanWrite{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "disk_quota_mb must be at least 10")
	}
	if input.MaxUploadMB < 1 || input.MaxUploadMB > 95 {
		return store.PlanWrite{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "max_upload_mb must be between 1 and 95")
	}
	return store.PlanWrite{
		Name:         name,
		PriceIDR:     input.PriceIDR,
		MaxDomains:   input.MaxDomains,
		MaxDatabases: input.MaxDatabases,
		DiskQuotaMB:  input.DiskQuotaMB,
		MaxUploadMB:  input.MaxUploadMB,
		IsActive:     isActive,
	}, nil
}

func generateRandomPassword(length int) (string, error) {
	max := big.NewInt(int64(len(passwordCharset)))
	buf := make([]byte, length)
	for i := range buf {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", fmt.Errorf("generate random password: %w", err)
		}
		buf[i] = passwordCharset[n.Int64()]
	}
	return string(buf), nil
}

func roundOneDecimal(v float64) float64 {
	return math.Round(v*10) / 10
}
