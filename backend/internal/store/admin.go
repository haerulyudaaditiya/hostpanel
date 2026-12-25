package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

type AdminCounts struct {
	UsersTotal      int `json:"users_total"`
	UsersOnboarding int `json:"users_onboarding"`
	UsersPending    int `json:"users_pending"`
	UsersActive     int `json:"users_active"`
	UsersSuspended  int `json:"users_suspended"`
	DomainsTotal    int `json:"domains_total"`
	DatabasesTotal  int `json:"databases_total"`
	PlansTotal      int `json:"plans_total"`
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
	SizeBytes *int64 `json:"size_bytes"`
	CreatedAt string `json:"created_at"`
}

type AuditLog struct {
	ID             int64   `json:"id"`
	ActorUserID    *int64  `json:"actor_user_id"`
	ActorUsername  *string `json:"actor_username"`
	TargetUserID   *int64  `json:"target_user_id"`
	TargetUsername *string `json:"target_username"`
	Category       string  `json:"category"`
	Action         string  `json:"action"`
	TargetType     string  `json:"target_type"`
	TargetID       string  `json:"target_id"`
	Details        string  `json:"details"`
	IPAddress      string  `json:"ip_address"`
	CreatedAt      string  `json:"created_at"`
}

type AuditLogFilter struct {
	Query    string
	Category string
	Range    string
	Limit    int
	Offset   int
}

type ClientActivityFilter struct {
	UserID   int64
	Category string
	Limit    int
	Offset   int
}

type ClientActivityRow struct {
	ID           int64
	ActorUserID  *int64
	ActorRole    *string
	TargetUserID *int64
	Category     string
	Action       string
	TargetType   string
	TargetID     string
	Details      string
	IPAddress    string
	CreatedAt    string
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
	ActorUserID  *int64
	TargetUserID *int64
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
			(SELECT COUNT(*) FROM users WHERE status = 'onboarding'),
			(SELECT COUNT(*) FROM users WHERE status = 'pending'),
			(SELECT COUNT(*) FROM users WHERE status = 'active'),
			(SELECT COUNT(*) FROM users WHERE status = 'suspended'),
			(SELECT COUNT(*) FROM domains),
			(SELECT COUNT(*) FROM client_databases),
			(SELECT COUNT(*) FROM plans)`

	var c AdminCounts
	if err := s.db.QueryRowContext(ctx, query).Scan(
		&c.UsersTotal,
		&c.UsersOnboarding,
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
	const listUsersSelect = `
		SELECT ` + userSelectFields + `,
		       (
		           SELECT i.invoice_number
		           FROM invoices i
		           WHERE i.user_id = u.id AND i.type = 'registration' AND i.status = 'unpaid'
		           ORDER BY i.created_at DESC, i.id DESC
		           LIMIT 1
		       )
		FROM users u
		LEFT JOIN plans p ON p.id = u.plan_id`

	var (
		rows *sql.Rows
		err  error
	)
	if status != "" {
		rows, err = s.db.QueryContext(ctx, listUsersSelect+` WHERE u.status = ? ORDER BY u.created_at DESC, u.id DESC`, status)
	} else {
		rows, err = s.db.QueryContext(ctx, listUsersSelect+` ORDER BY u.created_at DESC, u.id DESC`)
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
		var unpaidRegInvoice sql.NullString
		u, scanErr := s.scanUserRowWithExtra(rows, &unpaidRegInvoice)
		if scanErr != nil {
			return nil, scanErr
		}
		if unpaidRegInvoice.Valid && unpaidRegInvoice.String != "" {
			u.UnpaidRegistrationInvoiceNumber = unpaidRegInvoice.String
		}
		users = append(users, u)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate users: %w", err)
	}
	return users, nil
}

func (s *Store) UpdateUserStatus(ctx context.Context, userID int64, status string) (User, error) {
	return s.UpdateUserStatusAndReason(ctx, userID, status, nil)
}

func (s *Store) ActivatePendingUser(ctx context.Context, userID int64) (User, error) {
	const query = `
		UPDATE users
		SET status = 'active', suspend_reason = NULL, updated_at = datetime('now')
		WHERE id = ? AND status = 'pending'`

	res, err := s.db.ExecContext(ctx, query, userID)
	if err != nil {
		return User{}, fmt.Errorf("activate pending user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected activating pending user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrInvalidState
	}
	return s.GetUserByID(ctx, userID)
}

func (s *Store) UpdateUserStatusAndReason(ctx context.Context, userID int64, status string, suspendReason *string) (User, error) {
	var reasonArg any
	if status == UserStatusSuspended && suspendReason != nil && strings.TrimSpace(*suspendReason) != "" {
		reasonArg = strings.TrimSpace(*suspendReason)
	}

	const query = `
		UPDATE users
		SET status = ?, suspend_reason = ?, updated_at = datetime('now')
		WHERE id = ?`

	res, err := s.db.ExecContext(ctx, query, status, reasonArg, userID)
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

func AuditCategory(action string) string {
	switch {
	case strings.HasPrefix(action, "admin.impersonate"):
		return "impersonation"
	case strings.HasPrefix(action, "auth."), action == "sftp.reset_password":
		return "auth"
	case strings.HasPrefix(action, "domain."), strings.HasPrefix(action, "php."):
		return "domain"
	case strings.HasPrefix(action, "database."):
		return "database"
	case strings.HasPrefix(action, "backup."):
		return "backup"
	case strings.HasPrefix(action, "user."), strings.HasPrefix(action, "plan."), strings.HasPrefix(action, "announcement."), strings.HasPrefix(action, "service."), strings.HasPrefix(action, "billing."):
		return "admin"
	default:
		return "other"
	}
}

func (s *Store) InsertAuditLog(ctx context.Context, entry AuditLogWrite) error {
	const query = `
		INSERT INTO audit_logs (actor_user_id, target_user_id, action, target_type, target_id, details, ip_address)
		VALUES (?, ?, ?, ?, ?, ?, ?)`

	if _, err := s.db.ExecContext(ctx, query,
		entry.ActorUserID, entry.TargetUserID, entry.Action, entry.TargetType, entry.TargetID, entry.Details, entry.IPAddress,
	); err != nil {
		return fmt.Errorf("insert audit log: %w", err)
	}
	return nil
}

func (s *Store) ListAuditLogs(ctx context.Context, limit, offset int) ([]AuditLog, int, error) {
	return s.ListAuditLogsFiltered(ctx, AuditLogFilter{
		Limit:  limit,
		Offset: offset,
	})
}

func (s *Store) ListAuditLogsFiltered(ctx context.Context, filter AuditLogFilter) (logs []AuditLog, total int, retErr error) {
	whereClause, args := buildAdminAuditWhere(filter)

	var countBuilder strings.Builder
	countBuilder.WriteString(`
		SELECT COUNT(*)
		FROM audit_logs a
		LEFT JOIN users au ON au.id = a.actor_user_id
		LEFT JOIN users tu ON tu.id = a.target_user_id`)
	countBuilder.WriteString(whereClause)
	if err := s.db.QueryRowContext(ctx, countBuilder.String(), args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count audit logs: %w", err)
	}

	var queryBuilder strings.Builder
	queryBuilder.WriteString(`
		SELECT a.id, a.actor_user_id, au.username, a.target_user_id, tu.username, a.action, a.target_type, a.target_id, a.details, a.ip_address, a.created_at
		FROM audit_logs a
		LEFT JOIN users au ON au.id = a.actor_user_id
		LEFT JOIN users tu ON tu.id = a.target_user_id`)
	queryBuilder.WriteString(whereClause)
	queryBuilder.WriteString(`
		ORDER BY a.created_at DESC, a.id DESC
		LIMIT ? OFFSET ?`)

	queryArgs := append(append([]any{}, args...), filter.Limit, filter.Offset)
	rows, err := s.db.QueryContext(ctx, queryBuilder.String(), queryArgs...)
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
			l              AuditLog
			actorID        sql.NullInt64
			actorUsername  sql.NullString
			targetUserID   sql.NullInt64
			targetUsername sql.NullString
		)
		if err := rows.Scan(
			&l.ID, &actorID, &actorUsername, &targetUserID, &targetUsername,
			&l.Action, &l.TargetType, &l.TargetID, &l.Details, &l.IPAddress, &l.CreatedAt,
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
		if targetUserID.Valid {
			v := targetUserID.Int64
			l.TargetUserID = &v
		}
		if targetUsername.Valid {
			v := targetUsername.String
			l.TargetUsername = &v
		}
		l.Category = AuditCategory(l.Action)
		logs = append(logs, l)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("iterate audit logs: %w", err)
	}
	return logs, total, nil
}

func (s *Store) ListClientActivity(ctx context.Context, filter ClientActivityFilter) (items []ClientActivityRow, total int, retErr error) {
	conditions := []string{
		`(a.target_user_id = ? OR (a.actor_user_id = ? AND a.target_user_id IS NULL))`,
		`(a.action LIKE 'auth.%' OR a.action = 'sftp.reset_password' OR a.action LIKE 'domain.%' OR a.action LIKE 'php.%' OR a.action LIKE 'database.%' OR a.action LIKE 'backup.%' OR a.action LIKE 'user.%' OR a.action = 'admin.user_reset_2fa' OR a.action LIKE 'admin.impersonate%' OR a.action LIKE 'billing.invoice_%' OR a.action = 'billing.auto_suspend')`,
	}
	args := []any{filter.UserID, filter.UserID}
	if clause := categorySQLClause(filter.Category); clause != "" {
		conditions = append(conditions, clause)
	}
	whereClause := " WHERE " + strings.Join(conditions, " AND ")

	var countBuilder strings.Builder
	countBuilder.WriteString(`SELECT COUNT(*) FROM audit_logs a`)
	countBuilder.WriteString(whereClause)
	if err := s.db.QueryRowContext(ctx, countBuilder.String(), args...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count client activity: %w", err)
	}

	var queryBuilder strings.Builder
	queryBuilder.WriteString(`
		SELECT a.id, a.actor_user_id, au.role, a.target_user_id, a.action, a.target_type, a.target_id, a.details, a.ip_address, a.created_at
		FROM audit_logs a
		LEFT JOIN users au ON au.id = a.actor_user_id`)
	queryBuilder.WriteString(whereClause)
	queryBuilder.WriteString(`
		ORDER BY a.created_at DESC, a.id DESC
		LIMIT ? OFFSET ?`)

	queryArgs := append(append([]any{}, args...), filter.Limit, filter.Offset)
	rows, err := s.db.QueryContext(ctx, queryBuilder.String(), queryArgs...)
	if err != nil {
		return nil, 0, fmt.Errorf("query client activity: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close client activity rows: %w", closeErr)
		}
	}()

	items = make([]ClientActivityRow, 0)
	for rows.Next() {
		var (
			row          ClientActivityRow
			actorID      sql.NullInt64
			actorRole    sql.NullString
			targetUserID sql.NullInt64
		)
		if err := rows.Scan(
			&row.ID, &actorID, &actorRole, &targetUserID,
			&row.Action, &row.TargetType, &row.TargetID, &row.Details, &row.IPAddress, &row.CreatedAt,
		); err != nil {
			return nil, 0, fmt.Errorf("scan client activity: %w", err)
		}
		if actorID.Valid {
			v := actorID.Int64
			row.ActorUserID = &v
		}
		if actorRole.Valid {
			v := actorRole.String
			row.ActorRole = &v
		}
		if targetUserID.Valid {
			v := targetUserID.Int64
			row.TargetUserID = &v
		}
		row.Category = AuditCategory(row.Action)
		items = append(items, row)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("iterate client activity: %w", err)
	}
	return items, total, nil
}

func (s *Store) PruneAuditLogs(ctx context.Context, retentionDays int) (int64, error) {
	if retentionDays < 7 {
		return 0, fmt.Errorf("audit retention days must be at least 7, got %d", retentionDays)
	}
	res, err := s.db.ExecContext(ctx, `DELETE FROM audit_logs WHERE created_at < datetime('now', ?)`, fmt.Sprintf("-%d days", retentionDays))
	if err != nil {
		return 0, fmt.Errorf("prune audit logs: %w", err)
	}
	deleted, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("audit prune rows affected: %w", err)
	}
	return deleted, nil
}

func buildAdminAuditWhere(filter AuditLogFilter) (string, []any) {
	var conditions []string
	var args []any

	if trimmed := strings.TrimSpace(filter.Query); trimmed != "" {
		pattern := "%" + escapeLikePattern(strings.ToLower(trimmed)) + "%"
		conditions = append(conditions, `(
			LOWER(COALESCE(au.username, '')) LIKE ? ESCAPE '\' OR
			LOWER(COALESCE(au.email, '')) LIKE ? ESCAPE '\' OR
			LOWER(COALESCE(tu.username, '')) LIKE ? ESCAPE '\' OR
			LOWER(COALESCE(tu.email, '')) LIKE ? ESCAPE '\' OR
			LOWER(a.ip_address) LIKE ? ESCAPE '\' OR
			LOWER(a.action) LIKE ? ESCAPE '\' OR
			LOWER(a.target_type) LIKE ? ESCAPE '\' OR
			LOWER(a.target_id) LIKE ? ESCAPE '\' OR
			LOWER(a.details) LIKE ? ESCAPE '\'
		)`)
		for range 9 {
			args = append(args, pattern)
		}
	}

	if clause := categorySQLClause(filter.Category); clause != "" {
		conditions = append(conditions, clause)
	}

	switch strings.ToLower(strings.TrimSpace(filter.Range)) {
	case "24h":
		conditions = append(conditions, `a.created_at >= datetime('now', '-24 hours')`)
	case "7d":
		conditions = append(conditions, `a.created_at >= datetime('now', '-7 days')`)
	case "30d":
		conditions = append(conditions, `a.created_at >= datetime('now', '-30 days')`)
	}

	if len(conditions) == 0 {
		return "", nil
	}
	return " WHERE " + strings.Join(conditions, " AND "), args
}

func categorySQLClause(category string) string {
	switch strings.ToLower(strings.TrimSpace(category)) {
	case "auth":
		return `(a.action LIKE 'auth.%' OR a.action = 'sftp.reset_password')`
	case "domain":
		return `(a.action LIKE 'domain.%' OR a.action LIKE 'php.%')`
	case "database":
		return `a.action LIKE 'database.%'`
	case "backup":
		return `a.action LIKE 'backup.%'`
	case "admin":
		return `(a.action LIKE 'user.%' OR a.action = 'admin.user_reset_2fa' OR a.action LIKE 'plan.%' OR a.action LIKE 'announcement.%' OR a.action LIKE 'service.%' OR a.action LIKE 'billing.%')`
	case "impersonation":
		return `a.action LIKE 'admin.impersonate%'`
	default:
		return ""
	}
}

func escapeLikePattern(raw string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(raw)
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
