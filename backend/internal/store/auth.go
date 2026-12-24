package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

const (
	UserRoleAdmin = "admin"
	UserRoleUser  = "user"

	UserStatusOnboarding = "onboarding"
	UserStatusPending    = "pending"
	UserStatusActive     = "active"
	UserStatusSuspended  = "suspended"

	SuspendReasonBilling = "billing"
	SuspendReasonAdmin   = "admin"

	TokenPurposeVerifyEmail   = "verify_email"
	TokenPurposeResetPassword = "reset_password"

	SettingAnnouncement           = "announcement"
	SettingBillingPaymentAccounts = "billing_payment_accounts"
	SettingBillingQRISConfig      = "billing_qris_config"

	InvoiceTypeRegistration = "registration"
	InvoiceTypeRenewal      = "renewal"
	InvoiceTypeUpgrade      = "upgrade"

	InvoiceStatusUnpaid    = "unpaid"
	InvoiceStatusPaid      = "paid"
	InvoiceStatusCancelled = "cancelled"
	InvoiceStatusExpired   = "expired"

	userSelectFields = `
		u.id, u.name, u.username, u.email, u.password_hash, u.google_sub,
		u.github_id, u.github_username, u.github_token_enc, u.github_scope, u.github_connected_at,
		u.github_installation_id, u.github_installation_account,
		u.email_verified_at,
		u.role, u.status, u.plan_id, u.token_version, u.expires_at, u.expiry_reminded_at, u.suspend_reason,
		u.php_display_errors, u.php_memory_limit_mb, u.php_max_execution_time,
		u.totp_secret_enc, u.totp_enabled, u.totp_recovery_hashes, u.totp_last_step,
		u.created_at, u.updated_at,
		p.id, p.name, p.price_idr, p.max_domains, p.max_databases, p.disk_quota_mb, p.max_upload_mb, p.is_active, p.created_at, p.updated_at`

	userSelectColumns = `
		SELECT ` + userSelectFields + `
		FROM users u
		LEFT JOIN plans p ON p.id = u.plan_id`
)

var (
	ErrNotFound            = errors.New("record not found")
	ErrUsernameTaken       = errors.New("username already taken")
	ErrEmailTaken          = errors.New("email already taken")
	ErrGoogleSubTaken          = errors.New("google account already linked")
	ErrGitHubIDTaken           = errors.New("github account already linked")
	ErrGitHubInstallationTaken = errors.New("github app installation already linked")
	ErrPlanNotFound            = errors.New("plan not found")
	ErrPlanNameTaken       = errors.New("plan name already taken")
	ErrInvalidState        = errors.New("invalid account state")
	ErrTokenNotFound       = errors.New("auth token not found")
	ErrTokenExpired        = errors.New("auth token expired")
	ErrTokenUsed           = errors.New("auth token already used")
	ErrInvoiceNumberTaken  = errors.New("invoice number already taken")
	ErrUnpaidInvoiceExists = errors.New("unpaid invoice already exists")
)

type Plan struct {
	ID           int64  `json:"id"`
	Name         string `json:"name"`
	PriceIDR     int    `json:"price_idr"`
	MaxDomains   int    `json:"max_domains"`
	MaxDatabases int    `json:"max_databases"`
	DiskQuotaMB  int    `json:"disk_quota_mb"`
	MaxUploadMB  int    `json:"max_upload_mb"`
	IsActive     bool   `json:"is_active"`
	CreatedAt    string `json:"created_at"`
	UpdatedAt    string `json:"updated_at"`
}

type User struct {
	ID              int64   `json:"id"`
	Name            string  `json:"name"`
	Username        string  `json:"username"`
	Email           string  `json:"email"`
	PasswordHash    string  `json:"-"`
	GoogleSub       string  `json:"-"`
	GitHubID        string  `json:"-"`
	GitHubConnected bool    `json:"github_connected"`
	GitHubUsername  string  `json:"github_username"`
	GitHubTokenEnc  string  `json:"-"`
	GitHubScope               string  `json:"-"`
	GitHubConnectedAt         *string `json:"-"`
	GitHubInstallationID      int64   `json:"-"`
	GitHubAppInstalled        bool    `json:"github_app_installed"`
	GitHubInstallationAccount string  `json:"github_installation_account"`
	HasPassword               bool    `json:"has_password"`
	GoogleLinked    bool    `json:"google_linked"`
	EmailVerified   bool    `json:"email_verified"`
	EmailVerifiedAt *string `json:"email_verified_at"`
	Role             string  `json:"role"`
	Status           string  `json:"status"`
	PlanID           *int64  `json:"plan_id"`
	TokenVersion     int     `json:"-"`
	ExpiresAt        *string `json:"expires_at"`
	ExpiryRemindedAt *string `json:"-"`
	SuspendReason                   *string `json:"suspend_reason"`
	PHPDisplayErrors                bool    `json:"php_display_errors"`
	PHPMemoryLimitMB                int     `json:"php_memory_limit_mb"`
	PHPMaxExecutionTime             int     `json:"php_max_execution_time"`
	TOTPSecretEnc                   string  `json:"-"`
	TOTPEnabled                     bool    `json:"totp_enabled"`
	TOTPRecoveryHashes              string  `json:"-"`
	TOTPLastStep                    int64   `json:"-"`
	CreatedAt                       string  `json:"created_at"`
	UpdatedAt                       string  `json:"updated_at"`
	Plan                            *Plan   `json:"plan,omitempty"`
	UnpaidRegistrationInvoiceNumber string  `json:"unpaid_registration_invoice_number,omitempty"`
}

func (u User) IsBillingSuspended() bool {
	return u.Status == UserStatusSuspended && u.SuspendReason != nil && *u.SuspendReason == SuspendReasonBilling
}

func (s *Store) ListActivePlans(ctx context.Context) (plans []Plan, retErr error) {
	const query = `
		SELECT id, name, price_idr, max_domains, max_databases, disk_quota_mb, max_upload_mb, is_active, created_at, updated_at
		FROM plans
		WHERE is_active = 1
		ORDER BY price_idr ASC, id ASC`

	rows, err := s.db.QueryContext(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("query active plans: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close active plans rows: %w", closeErr)
		}
	}()

	plans = make([]Plan, 0)
	for rows.Next() {
		var (
			p        Plan
			isActive int
		)
		if err := rows.Scan(
			&p.ID, &p.Name, &p.PriceIDR, &p.MaxDomains, &p.MaxDatabases,
			&p.DiskQuotaMB, &p.MaxUploadMB, &isActive, &p.CreatedAt, &p.UpdatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan active plan: %w", err)
		}
		p.IsActive = isActive == 1
		plans = append(plans, p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate active plans: %w", err)
	}
	return plans, nil
}

func (s *Store) GetActivePlanByID(ctx context.Context, id int64) (Plan, error) {
	const query = `
		SELECT id, name, price_idr, max_domains, max_databases, disk_quota_mb, max_upload_mb, is_active, created_at, updated_at
		FROM plans
		WHERE id = ? AND is_active = 1`

	var (
		p        Plan
		isActive int
	)
	err := s.db.QueryRowContext(ctx, query, id).Scan(
		&p.ID, &p.Name, &p.PriceIDR, &p.MaxDomains, &p.MaxDatabases,
		&p.DiskQuotaMB, &p.MaxUploadMB, &isActive, &p.CreatedAt, &p.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return Plan{}, ErrNotFound
	}
	if err != nil {
		return Plan{}, fmt.Errorf("query active plan %d: %w", id, err)
	}
	p.IsActive = isActive == 1
	return p, nil
}

func (s *Store) CreateOnboardingUser(ctx context.Context, name, email, passwordHash string) (User, error) {
	const query = `
		INSERT INTO users (name, username, email, password_hash, google_sub, email_verified_at, role, status, plan_id)
		VALUES (?, NULL, ?, ?, NULL, NULL, 'user', 'onboarding', NULL)`

	res, err := s.db.ExecContext(ctx, query, name, email, passwordHash)
	if err != nil {
		return User{}, mapUserWriteError(err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return User{}, fmt.Errorf("last insert id for onboarding user: %w", err)
	}
	return s.GetUserByID(ctx, id)
}

func (s *Store) CreateGoogleUser(ctx context.Context, name, email, googleSub string) (User, error) {
	const query = `
		INSERT INTO users (name, username, email, password_hash, google_sub, email_verified_at, role, status, plan_id)
		VALUES (?, NULL, ?, NULL, ?, datetime('now'), 'user', 'onboarding', NULL)`

	res, err := s.db.ExecContext(ctx, query, name, email, googleSub)
	if err != nil {
		return User{}, mapUserWriteError(err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return User{}, fmt.Errorf("last insert id for google user: %w", err)
	}
	return s.GetUserByID(ctx, id)
}

func (s *Store) CompleteOnboarding(ctx context.Context, userID int64, username string, planID int64) (User, error) {
	if _, err := s.GetActivePlanByID(ctx, planID); err != nil {
		if errors.Is(err, ErrNotFound) {
			return User{}, ErrPlanNotFound
		}
		return User{}, err
	}

	const query = `
		UPDATE users
		SET username = ?, plan_id = ?, status = 'pending', updated_at = datetime('now')
		WHERE id = ? AND status = 'onboarding'`

	res, err := s.db.ExecContext(ctx, query, username, planID, userID)
	if err != nil {
		return User{}, mapUserWriteError(err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected completing onboarding for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrInvalidState
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) GetUserByID(ctx context.Context, id int64) (User, error) {
	return s.scanUserRow(s.db.QueryRowContext(ctx, userSelectColumns+` WHERE u.id = ?`, id))
}

func (s *Store) GetUserByEmail(ctx context.Context, email string) (User, error) {
	trimmed := strings.ToLower(strings.TrimSpace(email))
	if trimmed == "" {
		return User{}, ErrNotFound
	}
	return s.scanUserRow(s.db.QueryRowContext(ctx, userSelectColumns+` WHERE LOWER(u.email) = LOWER(?)`, trimmed))
}

func (s *Store) GetUserByGoogleSub(ctx context.Context, googleSub string) (User, error) {
	trimmed := strings.TrimSpace(googleSub)
	if trimmed == "" {
		return User{}, ErrNotFound
	}
	return s.scanUserRow(s.db.QueryRowContext(ctx, userSelectColumns+` WHERE u.google_sub = ?`, trimmed))
}

func (s *Store) GetUserByGitHubID(ctx context.Context, githubID string) (User, error) {
	trimmed := strings.TrimSpace(githubID)
	if trimmed == "" {
		return User{}, ErrNotFound
	}
	return s.scanUserRow(s.db.QueryRowContext(ctx, userSelectColumns+` WHERE u.github_id = ?`, trimmed))
}

func (s *Store) GetUserByGitHubInstallationID(ctx context.Context, installationID int64) (User, error) {
	if installationID <= 0 {
		return User{}, ErrNotFound
	}
	return s.scanUserRow(s.db.QueryRowContext(ctx, userSelectColumns+` WHERE u.github_installation_id = ?`, installationID))
}

func (s *Store) UpdateUserGitHubInstallation(ctx context.Context, userID, installationID int64, account string) (User, error) {
	const query = `
		UPDATE users
		SET github_installation_id = ?,
		    github_installation_account = ?,
		    updated_at = datetime('now')
		WHERE id = ?`

	res, err := s.db.ExecContext(ctx, query, installationID, strings.TrimSpace(account), userID)
	if err != nil {
		return User{}, mapUserWriteError(err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected updating github installation for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrNotFound
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) ClearUserGitHubInstallation(ctx context.Context, userID int64) (User, error) {
	const query = `
		UPDATE users
		SET github_installation_id = NULL,
		    github_installation_account = '',
		    updated_at = datetime('now')
		WHERE id = ?`

	res, err := s.db.ExecContext(ctx, query, userID)
	if err != nil {
		return User{}, fmt.Errorf("clear github installation for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected clearing github installation for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrNotFound
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) ClearGitHubInstallationByID(ctx context.Context, installationID int64) error {
	if installationID <= 0 {
		return nil
	}
	const query = `
		UPDATE users
		SET github_installation_id = NULL,
		    github_installation_account = '',
		    updated_at = datetime('now')
		WHERE github_installation_id = ?`
	if _, err := s.db.ExecContext(ctx, query, installationID); err != nil {
		return fmt.Errorf("clear github installation %d: %w", installationID, err)
	}
	return nil
}

func (s *Store) CreateGitHubUser(ctx context.Context, name, email, githubID, githubUsername, tokenEnc, scope string) (User, error) {
	const query = `
		INSERT INTO users (
			name, username, email, password_hash, google_sub,
			github_id, github_username, github_token_enc, github_scope, github_connected_at,
			email_verified_at, role, status, plan_id
		)
		VALUES (?, NULL, ?, NULL, NULL, ?, ?, ?, ?, datetime('now'), datetime('now'), 'user', 'onboarding', NULL)`

	res, err := s.db.ExecContext(ctx, query, name, email, githubID, githubUsername, tokenEnc, scope)
	if err != nil {
		return User{}, mapUserWriteError(err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return User{}, fmt.Errorf("last insert id for github user: %w", err)
	}
	return s.GetUserByID(ctx, id)
}

func (s *Store) UpdateUserGitHubConnection(ctx context.Context, userID int64, githubID, username, tokenEnc, scope string) (User, error) {
	const query = `
		UPDATE users
		SET github_id = ?,
		    github_username = ?,
		    github_token_enc = ?,
		    github_scope = ?,
		    github_connected_at = datetime('now'),
		    email_verified_at = COALESCE(email_verified_at, datetime('now')),
		    updated_at = datetime('now')
		WHERE id = ?`

	res, err := s.db.ExecContext(ctx, query, githubID, username, tokenEnc, scope, userID)
	if err != nil {
		return User{}, mapUserWriteError(err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected updating github connection for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrNotFound
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) LinkGitHubAccountUnverified(ctx context.Context, userID int64, githubID, username, tokenEnc, scope string) (User, error) {
	const query = `
		UPDATE users
		SET github_id = ?,
		    github_username = ?,
		    github_token_enc = ?,
		    github_scope = ?,
		    github_connected_at = datetime('now'),
		    password_hash = NULL,
		    token_version = token_version + 1,
		    email_verified_at = datetime('now'),
		    updated_at = datetime('now')
		WHERE id = ? AND status = 'onboarding' AND email_verified_at IS NULL`

	res, err := s.db.ExecContext(ctx, query, githubID, username, tokenEnc, scope, userID)
	if err != nil {
		return User{}, mapUserWriteError(err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected linking unverified github account for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrInvalidState
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) ClearUserGitHubConnection(ctx context.Context, userID int64) (User, error) {
	const query = `
		UPDATE users
		SET github_id = NULL,
		    github_username = '',
		    github_token_enc = '',
		    github_scope = '',
		    github_connected_at = NULL,
		    updated_at = datetime('now')
		WHERE id = ?`

	res, err := s.db.ExecContext(ctx, query, userID)
	if err != nil {
		return User{}, fmt.Errorf("clear github connection for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected clearing github connection for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrNotFound
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) LinkGoogleAccount(ctx context.Context, userID int64, googleSub string) (User, error) {
	return s.UpdateUserGoogleConnection(ctx, userID, googleSub)
}

func (s *Store) UpdateUserGoogleConnection(ctx context.Context, userID int64, googleSub string) (User, error) {
	const query = `
		UPDATE users
		SET google_sub = ?, email_verified_at = COALESCE(email_verified_at, datetime('now')), updated_at = datetime('now')
		WHERE id = ?`

	res, err := s.db.ExecContext(ctx, query, googleSub, userID)
	if err != nil {
		return User{}, mapUserWriteError(err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected updating google connection for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrNotFound
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) ClearUserGoogleConnection(ctx context.Context, userID int64) (User, error) {
	const query = `
		UPDATE users
		SET google_sub = NULL, updated_at = datetime('now')
		WHERE id = ?`

	res, err := s.db.ExecContext(ctx, query, userID)
	if err != nil {
		return User{}, fmt.Errorf("clear google connection for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected clearing google connection for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrNotFound
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) LinkGoogleAccountUnverified(ctx context.Context, userID int64, googleSub string) (User, error) {
	const query = `
		UPDATE users
		SET google_sub = ?,
		    password_hash = NULL,
		    token_version = token_version + 1,
		    email_verified_at = datetime('now'),
		    updated_at = datetime('now')
		WHERE id = ? AND status = 'onboarding' AND email_verified_at IS NULL`

	res, err := s.db.ExecContext(ctx, query, googleSub, userID)
	if err != nil {
		return User{}, mapUserWriteError(err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected linking unverified google account for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrInvalidState
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) MarkEmailVerified(ctx context.Context, userID int64) (User, error) {
	const query = `
		UPDATE users
		SET email_verified_at = COALESCE(email_verified_at, datetime('now')), updated_at = datetime('now')
		WHERE id = ?`

	res, err := s.db.ExecContext(ctx, query, userID)
	if err != nil {
		return User{}, fmt.Errorf("mark email verified for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected marking email verified for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrNotFound
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) UpdateUserPassword(ctx context.Context, userID int64, passwordHash string) (int, error) {
	const query = `
		UPDATE users
		SET password_hash = ?, token_version = token_version + 1, updated_at = datetime('now')
		WHERE id = ?
		RETURNING token_version`

	var tokenVersion int
	err := s.db.QueryRowContext(ctx, query, passwordHash, userID).Scan(&tokenVersion)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, fmt.Errorf("update password for user %d: %w", userID, err)
	}
	return tokenVersion, nil
}

func (s *Store) BumpTokenVersion(ctx context.Context, userID int64) (int, error) {
	const query = `
		UPDATE users
		SET token_version = token_version + 1, updated_at = datetime('now')
		WHERE id = ?
		RETURNING token_version`

	var tokenVersion int
	err := s.db.QueryRowContext(ctx, query, userID).Scan(&tokenVersion)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, fmt.Errorf("bump token_version for user %d: %w", userID, err)
	}
	return tokenVersion, nil
}

func (s *Store) LatestAuthTokenCreatedAt(ctx context.Context, userID int64, purpose string) (time.Time, bool, error) {
	const query = `
		SELECT created_at
		FROM auth_tokens
		WHERE user_id = ? AND purpose = ?
		ORDER BY created_at DESC, id DESC
		LIMIT 1`

	var raw string
	err := s.db.QueryRowContext(ctx, query, userID, purpose).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return time.Time{}, false, nil
	}
	if err != nil {
		return time.Time{}, false, fmt.Errorf("query latest auth token for user %d: %w", userID, err)
	}
	parsed, err := time.ParseInLocation(time.DateTime, raw, time.UTC)
	if err != nil {
		return time.Time{}, false, fmt.Errorf("parse auth token created_at %q: %w", raw, err)
	}
	return parsed, true, nil
}

func (s *Store) ReplaceAuthToken(ctx context.Context, userID int64, purpose, tokenHash string, expiresAt time.Time) (retErr error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin replace auth token tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback replace auth token tx: %w", rbErr)
		}
	}()

	if _, err := tx.ExecContext(ctx,
		`UPDATE auth_tokens SET used_at = datetime('now') WHERE user_id = ? AND purpose = ? AND used_at IS NULL`,
		userID, purpose,
	); err != nil {
		return fmt.Errorf("invalidate old auth tokens: %w", err)
	}

	expStr := expiresAt.UTC().Format(time.DateTime)
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, ?)`,
		userID, purpose, tokenHash, expStr,
	); err != nil {
		return fmt.Errorf("insert auth token: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit replace auth token tx: %w", err)
	}
	return nil
}

func (s *Store) ConsumeAuthToken(ctx context.Context, purpose, tokenHash string, now time.Time) (userID int64, retErr error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin consume auth token tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback consume auth token tx: %w", rbErr)
		}
	}()

	var (
		tokenID   int64
		expiresAt string
		usedAt    sql.NullString
	)
	err = tx.QueryRowContext(ctx,
		`SELECT id, user_id, expires_at, used_at FROM auth_tokens WHERE purpose = ? AND token_hash = ?`,
		purpose, tokenHash,
	).Scan(&tokenID, &userID, &expiresAt, &usedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrTokenNotFound
	}
	if err != nil {
		return 0, fmt.Errorf("query auth token: %w", err)
	}
	if usedAt.Valid {
		return 0, ErrTokenUsed
	}
	expTime, err := time.ParseInLocation(time.DateTime, expiresAt, time.UTC)
	if err != nil {
		return 0, fmt.Errorf("parse auth token expires_at %q: %w", expiresAt, err)
	}
	if now.UTC().After(expTime) {
		return 0, ErrTokenExpired
	}

	res, err := tx.ExecContext(ctx,
		`UPDATE auth_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL`,
		now.UTC().Format(time.DateTime), tokenID,
	)
	if err != nil {
		return 0, fmt.Errorf("mark auth token used: %w", err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("rows affected consuming auth token: %w", err)
	}
	if affected == 0 {
		return 0, ErrTokenUsed
	}

	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit consume auth token tx: %w", err)
	}
	return userID, nil
}

type rowScanner interface {
	Scan(dest ...any) error
}

func (s *Store) scanUserRow(row rowScanner) (User, error) {
	return s.scanUserRowWithExtra(row)
}

func (s *Store) scanUserRowWithExtra(row rowScanner, extraDest ...any) (User, error) {
	var (
		u                User
		username         sql.NullString
		passwordHash     sql.NullString
		googleSub         sql.NullString
		githubID          sql.NullString
		githubConnectedAt sql.NullString
		githubInstallID   sql.NullInt64
		emailVerifiedAt   sql.NullString
		userPlanID       sql.NullInt64
		expiresAt        sql.NullString
		expiryRemindedAt sql.NullString
		suspendReason    sql.NullString
		phpDisplayErrors int
		totpEnabledInt   int
		pID              sql.NullInt64
		pName            sql.NullString
		pPriceIDR        sql.NullInt64
		pMaxDomains      sql.NullInt64
		pMaxDBs          sql.NullInt64
		pDiskQuotaMB     sql.NullInt64
		pMaxUploadMB     sql.NullInt64
		pIsActive        sql.NullInt64
		pCreatedAt       sql.NullString
		pUpdatedAt       sql.NullString
	)

	dest := []any{
		&u.ID, &u.Name, &username, &u.Email, &passwordHash, &googleSub,
		&githubID, &u.GitHubUsername, &u.GitHubTokenEnc, &u.GitHubScope, &githubConnectedAt,
		&githubInstallID, &u.GitHubInstallationAccount,
		&emailVerifiedAt,
		&u.Role, &u.Status, &userPlanID, &u.TokenVersion, &expiresAt, &expiryRemindedAt, &suspendReason,
		&phpDisplayErrors, &u.PHPMemoryLimitMB, &u.PHPMaxExecutionTime,
		&u.TOTPSecretEnc, &totpEnabledInt, &u.TOTPRecoveryHashes, &u.TOTPLastStep,
		&u.CreatedAt, &u.UpdatedAt,
		&pID, &pName, &pPriceIDR, &pMaxDomains, &pMaxDBs,
		&pDiskQuotaMB, &pMaxUploadMB, &pIsActive, &pCreatedAt, &pUpdatedAt,
	}
	dest = append(dest, extraDest...)

	err := row.Scan(dest...)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, ErrNotFound
	}
	if err != nil {
		return User{}, fmt.Errorf("scan user row: %w", err)
	}

	if username.Valid {
		u.Username = username.String
	}
	if passwordHash.Valid && passwordHash.String != "" {
		u.PasswordHash = passwordHash.String
		u.HasPassword = true
	}
	if googleSub.Valid && googleSub.String != "" {
		u.GoogleSub = googleSub.String
		u.GoogleLinked = true
	}
	if githubID.Valid && githubID.String != "" {
		u.GitHubID = githubID.String
		u.GitHubConnected = true
	}
	if githubConnectedAt.Valid && githubConnectedAt.String != "" {
		v := githubConnectedAt.String
		u.GitHubConnectedAt = &v
	}
	if githubInstallID.Valid && githubInstallID.Int64 > 0 {
		u.GitHubInstallationID = githubInstallID.Int64
		u.GitHubAppInstalled = true
	}
	if emailVerifiedAt.Valid && emailVerifiedAt.String != "" {
		v := emailVerifiedAt.String
		u.EmailVerifiedAt = &v
		u.EmailVerified = true
	}
	if userPlanID.Valid {
		v := userPlanID.Int64
		u.PlanID = &v
	}
	if expiresAt.Valid && expiresAt.String != "" {
		v := expiresAt.String
		u.ExpiresAt = &v
	}
	if expiryRemindedAt.Valid && expiryRemindedAt.String != "" {
		v := expiryRemindedAt.String
		u.ExpiryRemindedAt = &v
	}
	if suspendReason.Valid && suspendReason.String != "" {
		v := suspendReason.String
		u.SuspendReason = &v
	}
	u.PHPDisplayErrors = phpDisplayErrors == 1
	u.TOTPEnabled = totpEnabledInt == 1
	if pID.Valid {
		u.Plan = &Plan{
			ID:           pID.Int64,
			Name:         pName.String,
			PriceIDR:     int(pPriceIDR.Int64),
			MaxDomains:   int(pMaxDomains.Int64),
			MaxDatabases: int(pMaxDBs.Int64),
			DiskQuotaMB:  int(pDiskQuotaMB.Int64),
			MaxUploadMB:  int(pMaxUploadMB.Int64),
			IsActive:     pIsActive.Int64 == 1,
			CreatedAt:    pCreatedAt.String,
			UpdatedAt:    pUpdatedAt.String,
		}
	}
	return u, nil
}

func (s *Store) UpdateUserPHPOptions(ctx context.Context, userID int64, displayErrors bool, memoryLimitMB, maxExecutionTime int) (User, error) {
	const query = `
		UPDATE users
		SET php_display_errors = ?, php_memory_limit_mb = ?, php_max_execution_time = ?, updated_at = datetime('now')
		WHERE id = ?`

	res, err := s.db.ExecContext(ctx, query, boolToInt(displayErrors), memoryLimitMB, maxExecutionTime, userID)
	if err != nil {
		return User{}, fmt.Errorf("update php options for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected updating php options for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrNotFound
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) SetPendingTOTPSecret(ctx context.Context, userID int64, secretEnc string) error {
	const query = `
		UPDATE users
		SET totp_secret_enc = ?, updated_at = datetime('now')
		WHERE id = ? AND totp_enabled = 0`

	res, err := s.db.ExecContext(ctx, query, secretEnc, userID)
	if err != nil {
		return fmt.Errorf("set pending totp secret for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected setting pending totp secret for user %d: %w", userID, err)
	}
	if affected == 0 {
		return ErrInvalidState
	}
	return nil
}

func (s *Store) EnableTOTP(ctx context.Context, userID int64, secretEnc, recoveryHashesJSON string, lastStep int64) (User, error) {
	const query = `
		UPDATE users
		SET totp_secret_enc = ?, totp_enabled = 1, totp_recovery_hashes = ?, totp_last_step = ?, updated_at = datetime('now')
		WHERE id = ? AND totp_enabled = 0`

	res, err := s.db.ExecContext(ctx, query, secretEnc, recoveryHashesJSON, lastStep, userID)
	if err != nil {
		return User{}, fmt.Errorf("enable totp for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected enabling totp for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrInvalidState
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) AdvanceTOTPLastStep(ctx context.Context, userID, newStep int64) (bool, error) {
	const query = `
		UPDATE users
		SET totp_last_step = ?, updated_at = datetime('now')
		WHERE id = ? AND totp_enabled = 1 AND totp_last_step < ?`

	res, err := s.db.ExecContext(ctx, query, newStep, userID, newStep)
	if err != nil {
		return false, fmt.Errorf("advance totp last step for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("rows affected advancing totp last step for user %d: %w", userID, err)
	}
	return affected == 1, nil
}

func (s *Store) UpdateTOTPRecoveryHashes(ctx context.Context, userID int64, expectedJSON, nextJSON string) (bool, error) {
	const query = `
		UPDATE users
		SET totp_recovery_hashes = ?, updated_at = datetime('now')
		WHERE id = ? AND totp_enabled = 1 AND totp_recovery_hashes = ?`

	res, err := s.db.ExecContext(ctx, query, nextJSON, userID, expectedJSON)
	if err != nil {
		return false, fmt.Errorf("update totp recovery hashes for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("rows affected updating totp recovery hashes for user %d: %w", userID, err)
	}
	return affected == 1, nil
}

func (s *Store) DisableTOTP(ctx context.Context, userID int64) (User, error) {
	const query = `
		UPDATE users
		SET totp_secret_enc = '', totp_enabled = 0, totp_recovery_hashes = '[]', totp_last_step = 0, updated_at = datetime('now')
		WHERE id = ? AND totp_enabled = 1`

	res, err := s.db.ExecContext(ctx, query, userID)
	if err != nil {
		return User{}, fmt.Errorf("disable totp for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected disabling totp for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrInvalidState
	}
	return s.GetUserByID(ctx, userID)
}

func mapUserWriteError(err error) error {
	msg := err.Error()
	switch {
	case strings.Contains(msg, "UNIQUE constraint failed: users.username"):
		return ErrUsernameTaken
	case strings.Contains(msg, "UNIQUE constraint failed: users.email"):
		return ErrEmailTaken
	case strings.Contains(msg, "UNIQUE constraint failed: users.google_sub"):
		return ErrGoogleSubTaken
	case strings.Contains(msg, "UNIQUE constraint failed: users.github_id"):
		return ErrGitHubIDTaken
	case strings.Contains(msg, "UNIQUE constraint failed: users.github_installation_id"):
		return ErrGitHubInstallationTaken
	case strings.Contains(msg, "FOREIGN KEY constraint failed"):
		return ErrPlanNotFound
	default:
		return fmt.Errorf("write user: %w", err)
	}
}
