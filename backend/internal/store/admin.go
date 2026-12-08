package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

type AdminCounts struct {
	UsersTotal     int `json:"users_total"`
	UsersPending   int `json:"users_pending"`
	UsersActive    int `json:"users_active"`
	UsersSuspended int `json:"users_suspended"`
	DomainsTotal   int `json:"domains_total"`
	DatabasesTotal int `json:"databases_total"`
	PlansTotal     int `json:"plans_total"`
}

type AdminDomain struct {
	ID         int64  `json:"id"`
	UserID     int64  `json:"user_id"`
	Username   string `json:"username"`
	Subdomain  string `json:"subdomain"`
	FullDomain string `json:"full_domain"`
	PHPVersion string `json:"php_version"`
	CreatedAt  string `json:"created_at"`
	UpdatedAt  string `json:"updated_at"`
}

type ClientDatabase struct {
	ID        int64  `json:"id"`
	UserID    int64  `json:"user_id"`
	Username  string `json:"username,omitempty"`
	DBName    string `json:"db_name"`
	DBUser    string `json:"db_user"`
	CreatedAt string `json:"created_at"`
}

type AuditLog struct {
	ID            int64   `json:"id"`
	ActorUserID   *int64  `json:"actor_user_id"`
	ActorUsername *string `json:"actor_username"`
	Action        string  `json:"action"`
	TargetType    string  `json:"target_type"`
	TargetID      string  `json:"target_id"`
	Details       string  `json:"details"`
	IPAddress     string  `json:"ip_address"`
	CreatedAt     string  `json:"created_at"`
}

type PlanWrite struct {
	Name         string
	PriceIDR     int
	MaxDomains   int
	MaxDatabases int
	DiskQuotaMB  int
	MaxUploadMB  int
	IsActive     bool
}

type AuditLogWrite struct {
	ActorUserID *int64
	Action      string
	TargetType  string
	TargetID    string
	Details     string
	IPAddress   string
}

func (s *Store) GetAdminCounts(ctx context.Context) (AdminCounts, error) {
	const query = `
		SELECT
			(SELECT COUNT(*) FROM users),
			(SELECT COUNT(*) FROM users WHERE status = 'pending'),
			(SELECT COUNT(*) FROM users WHERE status = 'active'),
			(SELECT COUNT(*) FROM users WHERE status = 'suspended'),
			(SELECT COUNT(*) FROM domains),
			(SELECT COUNT(*) FROM client_databases),
			(SELECT COUNT(*) FROM plans)`

	var c AdminCounts
	if err := s.db.QueryRowContext(ctx, query).Scan(
		&c.UsersTotal,
		&c.UsersPending,
		&c.UsersActive,
		&c.UsersSuspended,
		&c.DomainsTotal,
		&c.DatabasesTotal,
		&c.PlansTotal,
	); err != nil {
		return AdminCounts{}, fmt.Errorf("query admin counts: %w", err)
	}
	return c, nil
}

func (s *Store) ListUsers(ctx context.Context, status string) (users []User, retErr error) {
	const baseSelect = `
		SELECT u.id, u.name, u.username, u.email, u.password_hash, u.role, u.status, u.plan_id, u.token_version, u.created_at, u.updated_at,
		       p.id, p.name, p.price_idr, p.max_domains, p.max_databases, p.disk_quota_mb, p.max_upload_mb, p.is_active, p.created_at, p.updated_at
		FROM users u
		LEFT JOIN plans p ON p.id = u.plan_id`

	var (
		rows *sql.Rows
		err  error
	)
	if status != "" {
		rows, err = s.db.QueryContext(ctx, baseSelect+` WHERE u.status = ? ORDER BY u.created_at DESC, u.id DESC`, status)
	} else {
		rows, err = s.db.QueryContext(ctx, baseSelect+` ORDER BY u.created_at DESC, u.id DESC`)
	}
	if err != nil {
		return nil, fmt.Errorf("query users: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close users rows: %w", closeErr)
		}
	}()

	users = make([]User, 0)
	for rows.Next() {
		u, scanErr := s.scanUserRow(rows)
		if scanErr != nil {
			return nil, scanErr
		}
		users = append(users, u)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate users: %w", err)
	}
	return users, nil
}

func (s *Store) UpdateUserStatus(ctx context.Context, userID int64, status string) (User, error) {
	const query = `
		UPDATE users
		SET status = ?, updated_at = datetime('now')
		WHERE id = ?`

	res, err := s.db.ExecContext(ctx, query, status, userID)
	if err != nil {
		return User{}, fmt.Errorf("update status for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected updating status for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrNotFound
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) UpdateUserPlan(ctx context.Context, userID, planID int64) (User, error) {
	if _, err := s.GetActivePlanByID(ctx, planID); err != nil {
		if errors.Is(err, ErrNotFound) {
			return User{}, ErrPlanNotFound
		}
		return User{}, err
	}

	const query = `
		UPDATE users
		SET plan_id = ?, updated_at = datetime('now')
		WHERE id = ?`

	res, err := s.db.ExecContext(ctx, query, planID, userID)
	if err != nil {
		return User{}, fmt.Errorf("update plan for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected updating plan for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrNotFound
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) ListUserDatabases(ctx context.Context, userID int64) (dbs []ClientDatabase, retErr error) {
	const query = `
		SELECT id, user_id, db_name, db_user, created_at
		FROM client_databases
		WHERE user_id = ?
		ORDER BY id ASC`

	rows, err := s.db.QueryContext(ctx, query, userID)
	if err != nil {
		return nil, fmt.Errorf("query databases for user %d: %w", userID, err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close user databases rows: %w", closeErr)
		}
	}()

	dbs = make([]ClientDatabase, 0)
	for rows.Next() {
		var d ClientDatabase
		if err := rows.Scan(&d.ID, &d.UserID, &d.DBName, &d.DBUser, &d.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan user database: %w", err)
		}
		dbs = append(dbs, d)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate user databases: %w", err)
	}
	return dbs, nil
}

func (s *Store) DeleteUser(ctx context.Context, userID int64) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM users WHERE id = ?`, userID)
	if err != nil {
		return fmt.Errorf("delete user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected deleting user %d: %w", userID, err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) ListAllPlans(ctx context.Context) (plans []Plan, retErr error) {
	const query = `
		SELECT id, name, price_idr, max_domains, max_databases, disk_quota_mb, max_upload_mb, is_active, created_at, updated_at
		FROM plans
		ORDER BY price_idr ASC, id ASC`

	rows, err := s.db.QueryContext(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("query all plans: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close all plans rows: %w", closeErr)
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
			return nil, fmt.Errorf("scan plan: %w", err)
		}
		p.IsActive = isActive == 1
		plans = append(plans, p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate all plans: %w", err)
	}
	return plans, nil
}

func (s *Store) GetPlanByID(ctx context.Context, id int64) (Plan, error) {
	const query = `
		SELECT id, name, price_idr, max_domains, max_databases, disk_quota_mb, max_upload_mb, is_active, created_at, updated_at
		FROM plans
		WHERE id = ?`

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
		return Plan{}, fmt.Errorf("query plan %d: %w", id, err)
	}
	p.IsActive = isActive == 1
	return p, nil
}

func (s *Store) CreatePlan(ctx context.Context, p PlanWrite) (Plan, error) {
	const query = `
		INSERT INTO plans (name, price_idr, max_domains, max_databases, disk_quota_mb, max_upload_mb, is_active)
		VALUES (?, ?, ?, ?, ?, ?, ?)`

	res, err := s.db.ExecContext(ctx, query,
		p.Name, p.PriceIDR, p.MaxDomains, p.MaxDatabases, p.DiskQuotaMB, p.MaxUploadMB, boolToInt(p.IsActive),
	)
	if err != nil {
		return Plan{}, mapPlanWriteError("insert plan", err)
	}

	id, err := res.LastInsertId()
	if err != nil {
		return Plan{}, fmt.Errorf("last insert id for plan: %w", err)
	}
	return s.GetPlanByID(ctx, id)
}

func (s *Store) UpdatePlan(ctx context.Context, id int64, p PlanWrite) (Plan, error) {
	const query = `
		UPDATE plans
		SET name = ?, price_idr = ?, max_domains = ?, max_databases = ?, disk_quota_mb = ?, max_upload_mb = ?, is_active = ?, updated_at = datetime('now')
		WHERE id = ?`

	res, err := s.db.ExecContext(ctx, query,
		p.Name, p.PriceIDR, p.MaxDomains, p.MaxDatabases, p.DiskQuotaMB, p.MaxUploadMB, boolToInt(p.IsActive), id,
	)
	if err != nil {
		return Plan{}, mapPlanWriteError("update plan", err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return Plan{}, fmt.Errorf("rows affected updating plan %d: %w", id, err)
	}
	if affected == 0 {
		return Plan{}, ErrNotFound
	}
	return s.GetPlanByID(ctx, id)
}

func (s *Store) ListAllDomains(ctx context.Context) (domains []AdminDomain, retErr error) {
	const query = `
		SELECT d.id, d.user_id, u.username, d.subdomain, d.php_version, d.created_at, d.updated_at
		FROM domains d
		JOIN users u ON u.id = d.user_id
		ORDER BY d.created_at DESC, d.id DESC`

	rows, err := s.db.QueryContext(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("query all domains: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close all domains rows: %w", closeErr)
		}
	}()

	domains = make([]AdminDomain, 0)
	for rows.Next() {
		var d AdminDomain
		if err := rows.Scan(&d.ID, &d.UserID, &d.Username, &d.Subdomain, &d.PHPVersion, &d.CreatedAt, &d.UpdatedAt); err != nil {
			return nil, fmt.Errorf("scan domain: %w", err)
		}
		domains = append(domains, d)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate all domains: %w", err)
	}
	return domains, nil
}

func (s *Store) ListAllClientDatabases(ctx context.Context) (dbs []ClientDatabase, retErr error) {
	const query = `
		SELECT c.id, c.user_id, u.username, c.db_name, c.db_user, c.created_at
		FROM client_databases c
		JOIN users u ON u.id = c.user_id
		ORDER BY c.created_at DESC, c.id DESC`

	rows, err := s.db.QueryContext(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("query all client databases: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close all client databases rows: %w", closeErr)
		}
	}()

	dbs = make([]ClientDatabase, 0)
	for rows.Next() {
		var d ClientDatabase
		if err := rows.Scan(&d.ID, &d.UserID, &d.Username, &d.DBName, &d.DBUser, &d.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan client database: %w", err)
		}
		dbs = append(dbs, d)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate all client databases: %w", err)
	}
	return dbs, nil
}

func (s *Store) GetSetting(ctx context.Context, key string) (string, error) {
	var val string
	err := s.db.QueryRowContext(ctx, `SELECT value FROM settings WHERE key = ?`, key).Scan(&val)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("query setting %q: %w", key, err)
	}
	return val, nil
}

func (s *Store) SetSetting(ctx context.Context, key, value string) error {
	const query = `
		INSERT INTO settings (key, value, updated_at)
		VALUES (?, ?, datetime('now'))
		ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`

	if _, err := s.db.ExecContext(ctx, query, key, value); err != nil {
		return fmt.Errorf("upsert setting %q: %w", key, err)
	}
	return nil
}

func (s *Store) InsertAuditLog(ctx context.Context, entry AuditLogWrite) error {
	const query = `
		INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, details, ip_address)
		VALUES (?, ?, ?, ?, ?, ?)`

	if _, err := s.db.ExecContext(ctx, query,
		entry.ActorUserID, entry.Action, entry.TargetType, entry.TargetID, entry.Details, entry.IPAddress,
	); err != nil {
		return fmt.Errorf("insert audit log: %w", err)
	}
	return nil
}

func (s *Store) ListAuditLogs(ctx context.Context, limit, offset int) (logs []AuditLog, total int, retErr error) {
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM audit_logs`).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count audit logs: %w", err)
	}

	const query = `
		SELECT a.id, a.actor_user_id, u.username, a.action, a.target_type, a.target_id, a.details, a.ip_address, a.created_at
		FROM audit_logs a
		LEFT JOIN users u ON u.id = a.actor_user_id
		ORDER BY a.created_at DESC, a.id DESC
		LIMIT ? OFFSET ?`

	rows, err := s.db.QueryContext(ctx, query, limit, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("query audit logs: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close audit logs rows: %w", closeErr)
		}
	}()

	logs = make([]AuditLog, 0)
	for rows.Next() {
		var (
			l             AuditLog
			actorID       sql.NullInt64
			actorUsername sql.NullString
		)
		if err := rows.Scan(
			&l.ID, &actorID, &actorUsername, &l.Action, &l.TargetType, &l.TargetID, &l.Details, &l.IPAddress, &l.CreatedAt,
		); err != nil {
			return nil, 0, fmt.Errorf("scan audit log: %w", err)
		}
		if actorID.Valid {
			v := actorID.Int64
			l.ActorUserID = &v
		}
		if actorUsername.Valid {
			v := actorUsername.String
			l.ActorUsername = &v
		}
		logs = append(logs, l)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("iterate audit logs: %w", err)
	}
	return logs, total, nil
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func mapPlanWriteError(op string, err error) error {
	if strings.Contains(err.Error(), "UNIQUE constraint failed: plans.name") {
		return ErrPlanNameTaken
	}
	return fmt.Errorf("%s: %w", op, err)
}
