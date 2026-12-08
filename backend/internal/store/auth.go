package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

const (
	UserRoleAdmin = "admin"
	UserRoleUser  = "user"

	UserStatusPending   = "pending"
	UserStatusActive    = "active"
	UserStatusSuspended = "suspended"

	SettingAnnouncement = "announcement"
)

var (
	ErrNotFound      = errors.New("record not found")
	ErrUsernameTaken = errors.New("username already taken")
	ErrEmailTaken    = errors.New("email already taken")
	ErrPlanNotFound  = errors.New("plan not found")
	ErrPlanNameTaken = errors.New("plan name already taken")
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
	ID           int64  `json:"id"`
	Name         string `json:"name"`
	Username     string `json:"username"`
	Email        string `json:"email"`
	PasswordHash string `json:"-"`
	Role         string `json:"role"`
	Status       string `json:"status"`
	PlanID       *int64 `json:"plan_id"`
	TokenVersion int    `json:"-"`
	CreatedAt    string `json:"created_at"`
	UpdatedAt    string `json:"updated_at"`
	Plan         *Plan  `json:"plan,omitempty"`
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

func (s *Store) CreateUser(ctx context.Context, name, username, email, passwordHash string, planID int64) (User, error) {
	if _, err := s.GetActivePlanByID(ctx, planID); err != nil {
		if errors.Is(err, ErrNotFound) {
			return User{}, ErrPlanNotFound
		}
		return User{}, err
	}

	const query = `
		INSERT INTO users (name, username, email, password_hash, role, status, plan_id)
		VALUES (?, ?, ?, ?, 'user', 'pending', ?)`

	res, err := s.db.ExecContext(ctx, query, name, username, email, passwordHash, planID)
	if err != nil {
		return User{}, mapUserWriteError(err)
	}

	id, err := res.LastInsertId()
	if err != nil {
		return User{}, fmt.Errorf("last insert id for user: %w", err)
	}
	return s.GetUserByID(ctx, id)
}

func (s *Store) GetUserByID(ctx context.Context, id int64) (User, error) {
	const query = `
		SELECT u.id, u.name, u.username, u.email, u.password_hash, u.role, u.status, u.plan_id, u.token_version, u.created_at, u.updated_at,
		       p.id, p.name, p.price_idr, p.max_domains, p.max_databases, p.disk_quota_mb, p.max_upload_mb, p.is_active, p.created_at, p.updated_at
		FROM users u
		LEFT JOIN plans p ON p.id = u.plan_id
		WHERE u.id = ?`

	return s.scanUserRow(s.db.QueryRowContext(ctx, query, id))
}

func (s *Store) GetUserByIdentifier(ctx context.Context, identifier string) (User, error) {
	const query = `
		SELECT u.id, u.name, u.username, u.email, u.password_hash, u.role, u.status, u.plan_id, u.token_version, u.created_at, u.updated_at,
		       p.id, p.name, p.price_idr, p.max_domains, p.max_databases, p.disk_quota_mb, p.max_upload_mb, p.is_active, p.created_at, p.updated_at
		FROM users u
		LEFT JOIN plans p ON p.id = u.plan_id
		WHERE LOWER(u.username) = LOWER(?) OR LOWER(u.email) = LOWER(?)`

	return s.scanUserRow(s.db.QueryRowContext(ctx, query, identifier, identifier))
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

type rowScanner interface {
	Scan(dest ...any) error
}

func (s *Store) scanUserRow(row rowScanner) (User, error) {
	var (
		u            User
		userPlanID   sql.NullInt64
		pID          sql.NullInt64
		pName        sql.NullString
		pPriceIDR    sql.NullInt64
		pMaxDomains  sql.NullInt64
		pMaxDBs      sql.NullInt64
		pDiskQuotaMB sql.NullInt64
		pMaxUploadMB sql.NullInt64
		pIsActive    sql.NullInt64
		pCreatedAt   sql.NullString
		pUpdatedAt   sql.NullString
	)

	err := row.Scan(
		&u.ID, &u.Name, &u.Username, &u.Email, &u.PasswordHash, &u.Role, &u.Status,
		&userPlanID, &u.TokenVersion, &u.CreatedAt, &u.UpdatedAt,
		&pID, &pName, &pPriceIDR, &pMaxDomains, &pMaxDBs,
		&pDiskQuotaMB, &pMaxUploadMB, &pIsActive, &pCreatedAt, &pUpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, ErrNotFound
	}
	if err != nil {
		return User{}, fmt.Errorf("scan user row: %w", err)
	}

	if userPlanID.Valid {
		v := userPlanID.Int64
		u.PlanID = &v
	}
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

func mapUserWriteError(err error) error {
	msg := err.Error()
	switch {
	case strings.Contains(msg, "UNIQUE constraint failed: users.username"):
		return ErrUsernameTaken
	case strings.Contains(msg, "UNIQUE constraint failed: users.email"):
		return ErrEmailTaken
	case strings.Contains(msg, "FOREIGN KEY constraint failed"):
		return ErrPlanNotFound
	default:
		return fmt.Errorf("insert user: %w", err)
	}
}
