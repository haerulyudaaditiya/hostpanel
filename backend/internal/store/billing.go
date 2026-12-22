package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

type Invoice struct {
	ID            int64   `json:"id"`
	InvoiceNumber string  `json:"invoice_number"`
	UserID        int64   `json:"user_id"`
	PlanID        int64   `json:"plan_id"`
	PlanName      string  `json:"plan_name"`
	Type          string  `json:"type"`
	Months        int     `json:"months"`
	AmountIDR     int     `json:"amount_idr"`
	BonusDays     int     `json:"bonus_days"`
	Status        string  `json:"status"`
	AdminNote     string  `json:"admin_note"`
	PaidAt        *string `json:"paid_at"`
	ApprovedBy    *int64  `json:"approved_by"`
	CreatedAt     string  `json:"created_at"`
	UpdatedAt     string  `json:"updated_at"`
}

type AdminInvoice struct {
	Invoice
	UserName          string  `json:"user_name"`
	UserEmail         string  `json:"user_email"`
	UserUsername      *string `json:"user_username"`
	UserStatus        string  `json:"user_status"`
	UserEmailVerified bool    `json:"user_email_verified"`
	UserSuspendReason *string `json:"user_suspend_reason"`
}

type InvoiceCreate struct {
	InvoiceNumber string
	UserID        int64
	PlanID        int64
	Type          string
	Months        int
	AmountIDR     int
	BonusDays     int
}

type AdminInvoiceFilter struct {
	Status string
	Type   string
	Query  string
}

type ApproveInvoiceParams struct {
	InvoiceID  int64
	UserID     int64
	NewPlanID  *int64
	BonusDays  *int
	ApprovedBy int64
	AdminNote  string
	PaidAt     string
	ExpiresAt  string
}

const invoiceSelectColumns = `
	SELECT i.id, i.invoice_number, i.user_id, i.plan_id, p.name, i.type, i.months,
	       i.amount_idr, i.bonus_days, i.status, i.admin_note, i.paid_at, i.approved_by,
	       i.created_at, i.updated_at
	FROM invoices i
	JOIN plans p ON p.id = i.plan_id`

func (s *Store) CompleteOnboardingWithInvoice(
	ctx context.Context,
	userID int64,
	username string,
	planID int64,
	invoiceNumber string,
	months, amountIDR int,
) (user User, inv Invoice, retErr error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return User{}, Invoice{}, fmt.Errorf("begin onboarding with invoice tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback onboarding with invoice tx: %w", rbErr)
		}
	}()

	var planActive int
	err = tx.QueryRowContext(ctx, `SELECT is_active FROM plans WHERE id = ?`, planID).Scan(&planActive)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && planActive != 1) {
		return User{}, Invoice{}, ErrPlanNotFound
	}
	if err != nil {
		return User{}, Invoice{}, fmt.Errorf("check plan %d: %w", planID, err)
	}

	res, err := tx.ExecContext(ctx, `
		UPDATE users
		SET username = ?, plan_id = ?, status = 'pending', updated_at = datetime('now')
		WHERE id = ? AND status = 'onboarding'`,
		username, planID, userID,
	)
	if err != nil {
		return User{}, Invoice{}, mapInvoiceOrUserWriteError(err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, Invoice{}, fmt.Errorf("rows affected completing onboarding for user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, Invoice{}, ErrInvalidState
	}

	invRes, err := tx.ExecContext(ctx, `
		INSERT INTO invoices (invoice_number, user_id, plan_id, type, months, amount_idr, bonus_days, status)
		VALUES (?, ?, ?, 'registration', ?, ?, 0, 'unpaid')`,
		invoiceNumber, userID, planID, months, amountIDR,
	)
	if err != nil {
		return User{}, Invoice{}, mapInvoiceOrUserWriteError(err)
	}
	invID, err := invRes.LastInsertId()
	if err != nil {
		return User{}, Invoice{}, fmt.Errorf("last insert id for onboarding invoice: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return User{}, Invoice{}, fmt.Errorf("commit onboarding with invoice tx: %w", err)
	}

	user, err = s.GetUserByID(ctx, userID)
	if err != nil {
		return User{}, Invoice{}, err
	}
	inv, err = s.GetInvoiceByID(ctx, invID)
	if err != nil {
		return User{}, Invoice{}, err
	}
	return user, inv, nil
}

func (s *Store) CreateInvoice(ctx context.Context, in InvoiceCreate) (inv Invoice, retErr error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Invoice{}, fmt.Errorf("begin create invoice tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback create invoice tx: %w", rbErr)
		}
	}()

	var unpaidCount int
	if err := tx.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM invoices WHERE user_id = ? AND status = 'unpaid'`, in.UserID,
	).Scan(&unpaidCount); err != nil {
		return Invoice{}, fmt.Errorf("check unpaid invoices for user %d: %w", in.UserID, err)
	}
	if unpaidCount > 0 {
		return Invoice{}, ErrUnpaidInvoiceExists
	}

	res, err := tx.ExecContext(ctx, `
		INSERT INTO invoices (invoice_number, user_id, plan_id, type, months, amount_idr, bonus_days, status)
		VALUES (?, ?, ?, ?, ?, ?, ?, 'unpaid')`,
		in.InvoiceNumber, in.UserID, in.PlanID, in.Type, in.Months, in.AmountIDR, in.BonusDays,
	)
	if err != nil {
		return Invoice{}, mapInvoiceOrUserWriteError(err)
	}
	invID, err := res.LastInsertId()
	if err != nil {
		return Invoice{}, fmt.Errorf("last insert id for invoice: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return Invoice{}, fmt.Errorf("commit create invoice tx: %w", err)
	}
	return s.GetInvoiceByID(ctx, invID)
}

func (s *Store) GetInvoiceByID(ctx context.Context, id int64) (Invoice, error) {
	return scanInvoiceRow(s.db.QueryRowContext(ctx, invoiceSelectColumns+` WHERE i.id = ?`, id))
}

func (s *Store) ListUserInvoices(ctx context.Context, userID int64) (invoices []Invoice, retErr error) {
	rows, err := s.db.QueryContext(ctx,
		invoiceSelectColumns+` WHERE i.user_id = ? ORDER BY i.created_at DESC, i.id DESC`,
		userID,
	)
	if err != nil {
		return nil, fmt.Errorf("query invoices for user %d: %w", userID, err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close user invoices rows: %w", closeErr)
		}
	}()

	invoices = make([]Invoice, 0)
	for rows.Next() {
		inv, scanErr := scanInvoiceRow(rows)
		if scanErr != nil {
			return nil, scanErr
		}
		invoices = append(invoices, inv)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate user invoices: %w", err)
	}
	return invoices, nil
}

func (s *Store) CancelUserInvoice(ctx context.Context, invoiceID, userID int64) (Invoice, error) {
	existing, err := s.GetInvoiceByID(ctx, invoiceID)
	if err != nil {
		return Invoice{}, err
	}
	if existing.UserID != userID {
		return Invoice{}, ErrNotFound
	}
	if existing.Status != InvoiceStatusUnpaid {
		return Invoice{}, ErrInvalidState
	}

	res, err := s.db.ExecContext(ctx, `
		UPDATE invoices
		SET status = 'cancelled', updated_at = datetime('now')
		WHERE id = ? AND user_id = ? AND status = 'unpaid'`,
		invoiceID, userID,
	)
	if err != nil {
		return Invoice{}, fmt.Errorf("cancel user invoice %d: %w", invoiceID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return Invoice{}, fmt.Errorf("rows affected cancelling user invoice %d: %w", invoiceID, err)
	}
	if affected == 0 {
		return Invoice{}, ErrInvalidState
	}
	return s.GetInvoiceByID(ctx, invoiceID)
}

func (s *Store) ListAdminInvoices(ctx context.Context, filter AdminInvoiceFilter) (items []AdminInvoice, retErr error) {
	var conditions []string
	var args []any

	if status := strings.TrimSpace(filter.Status); status != "" && status != "all" {
		conditions = append(conditions, `i.status = ?`)
		args = append(args, status)
	}
	if invType := strings.TrimSpace(filter.Type); invType != "" && invType != "all" {
		conditions = append(conditions, `i.type = ?`)
		args = append(args, invType)
	}
	if q := strings.TrimSpace(filter.Query); q != "" {
		pattern := "%" + escapeLikePattern(strings.ToLower(q)) + "%"
		conditions = append(conditions, `(
			LOWER(i.invoice_number) LIKE ? ESCAPE '\' OR
			LOWER(u.name) LIKE ? ESCAPE '\' OR
			LOWER(u.email) LIKE ? ESCAPE '\' OR
			LOWER(COALESCE(u.username, '')) LIKE ? ESCAPE '\' OR
			LOWER(p.name) LIKE ? ESCAPE '\'
		)`)
		for range 5 {
			args = append(args, pattern)
		}
	}

	var qb strings.Builder
	qb.WriteString(`
		SELECT i.id, i.invoice_number, i.user_id, i.plan_id, p.name, i.type, i.months,
		       i.amount_idr, i.bonus_days, i.status, i.admin_note, i.paid_at, i.approved_by,
		       i.created_at, i.updated_at,
		       u.name, u.email, u.username, u.status, u.email_verified_at, u.suspend_reason
		FROM invoices i
		JOIN plans p ON p.id = i.plan_id
		JOIN users u ON u.id = i.user_id`)
	if len(conditions) > 0 {
		qb.WriteString(" WHERE ")
		qb.WriteString(strings.Join(conditions, " AND "))
	}
	qb.WriteString(` ORDER BY CASE WHEN i.status = 'unpaid' THEN 0 ELSE 1 END, i.created_at DESC, i.id DESC`)

	// #nosec G202 -- where clauses are built solely from hardcoded predicates and parameterized ? arguments
	rows, err := s.db.QueryContext(ctx, qb.String(), args...)
	if err != nil {
		return nil, fmt.Errorf("query admin invoices: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close admin invoices rows: %w", closeErr)
		}
	}()

	items = make([]AdminInvoice, 0)
	for rows.Next() {
		var (
			item            AdminInvoice
			paidAt          sql.NullString
			approvedBy      sql.NullInt64
			userUsername    sql.NullString
			emailVerifiedAt sql.NullString
			suspendReason   sql.NullString
		)
		if err := rows.Scan(
			&item.ID, &item.InvoiceNumber, &item.UserID, &item.PlanID, &item.PlanName,
			&item.Type, &item.Months, &item.AmountIDR, &item.BonusDays, &item.Status,
			&item.AdminNote, &paidAt, &approvedBy, &item.CreatedAt, &item.UpdatedAt,
			&item.UserName, &item.UserEmail, &userUsername, &item.UserStatus,
			&emailVerifiedAt, &suspendReason,
		); err != nil {
			return nil, fmt.Errorf("scan admin invoice: %w", err)
		}
		if paidAt.Valid && paidAt.String != "" {
			v := paidAt.String
			item.PaidAt = &v
		}
		if approvedBy.Valid {
			v := approvedBy.Int64
			item.ApprovedBy = &v
		}
		if userUsername.Valid && userUsername.String != "" {
			v := userUsername.String
			item.UserUsername = &v
		}
		item.UserEmailVerified = emailVerifiedAt.Valid && emailVerifiedAt.String != ""
		if suspendReason.Valid && suspendReason.String != "" {
			v := suspendReason.String
			item.UserSuspendReason = &v
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate admin invoices: %w", err)
	}
	return items, nil
}

func (s *Store) CancelAdminInvoice(ctx context.Context, invoiceID int64, adminNote string) (Invoice, error) {
	existing, err := s.GetInvoiceByID(ctx, invoiceID)
	if err != nil {
		return Invoice{}, err
	}
	if existing.Status != InvoiceStatusUnpaid {
		return Invoice{}, ErrInvalidState
	}

	res, err := s.db.ExecContext(ctx, `
		UPDATE invoices
		SET status = 'cancelled', admin_note = ?, updated_at = datetime('now')
		WHERE id = ? AND status = 'unpaid'`,
		adminNote, invoiceID,
	)
	if err != nil {
		return Invoice{}, fmt.Errorf("cancel admin invoice %d: %w", invoiceID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return Invoice{}, fmt.Errorf("rows affected cancelling admin invoice %d: %w", invoiceID, err)
	}
	if affected == 0 {
		return Invoice{}, ErrInvalidState
	}
	return s.GetInvoiceByID(ctx, invoiceID)
}

func (s *Store) ApproveInvoiceTx(ctx context.Context, params ApproveInvoiceParams) (inv Invoice, user User, retErr error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Invoice{}, User{}, fmt.Errorf("begin approve invoice tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback approve invoice tx: %w", rbErr)
		}
	}()

	var (
		res sql.Result
	)
	if params.BonusDays != nil {
		res, err = tx.ExecContext(ctx, `
			UPDATE invoices
			SET status = 'paid', bonus_days = ?, paid_at = ?, approved_by = ?, admin_note = ?, updated_at = datetime('now')
			WHERE id = ? AND status = 'unpaid'`,
			*params.BonusDays, params.PaidAt, params.ApprovedBy, params.AdminNote, params.InvoiceID,
		)
	} else {
		res, err = tx.ExecContext(ctx, `
			UPDATE invoices
			SET status = 'paid', paid_at = ?, approved_by = ?, admin_note = ?, updated_at = datetime('now')
			WHERE id = ? AND status = 'unpaid'`,
			params.PaidAt, params.ApprovedBy, params.AdminNote, params.InvoiceID,
		)
	}
	if err != nil {
		return Invoice{}, User{}, fmt.Errorf("mark invoice %d paid: %w", params.InvoiceID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return Invoice{}, User{}, fmt.Errorf("rows affected marking invoice %d paid: %w", params.InvoiceID, err)
	}
	if affected == 0 {
		return Invoice{}, User{}, ErrInvalidState
	}

	var (
		userRes sql.Result
		userErr error
	)
	if params.NewPlanID != nil {
		userRes, userErr = tx.ExecContext(ctx, `
			UPDATE users
			SET status = 'active', suspend_reason = NULL, plan_id = ?, expires_at = ?, expiry_reminded_at = NULL, updated_at = datetime('now')
			WHERE id = ?`,
			*params.NewPlanID, params.ExpiresAt, params.UserID,
		)
	} else {
		userRes, userErr = tx.ExecContext(ctx, `
			UPDATE users
			SET status = 'active', suspend_reason = NULL, expires_at = ?, expiry_reminded_at = NULL, updated_at = datetime('now')
			WHERE id = ?`,
			params.ExpiresAt, params.UserID,
		)
	}
	if userErr != nil {
		return Invoice{}, User{}, fmt.Errorf("activate user %d for invoice %d: %w", params.UserID, params.InvoiceID, userErr)
	}
	userAffected, err := userRes.RowsAffected()
	if err != nil {
		return Invoice{}, User{}, fmt.Errorf("rows affected activating user %d: %w", params.UserID, err)
	}
	if userAffected == 0 {
		return Invoice{}, User{}, ErrNotFound
	}

	if err := tx.Commit(); err != nil {
		return Invoice{}, User{}, fmt.Errorf("commit approve invoice tx: %w", err)
	}

	inv, err = s.GetInvoiceByID(ctx, params.InvoiceID)
	if err != nil {
		return Invoice{}, User{}, err
	}
	user, err = s.GetUserByID(ctx, params.UserID)
	if err != nil {
		return Invoice{}, User{}, err
	}
	return inv, user, nil
}

func (s *Store) ListUsersNeedingExpiryReminder(ctx context.Context, nowUTC, windowEndUTC string) (users []User, retErr error) {
	const query = userSelectColumns + `
		WHERE u.role = 'user'
		  AND u.status = 'active'
		  AND u.expires_at IS NOT NULL
		  AND TRIM(u.expires_at) != ''
		  AND datetime(u.expires_at) > datetime(?)
		  AND datetime(u.expires_at) <= datetime(?)
		  AND (u.expiry_reminded_at IS NULL OR TRIM(u.expiry_reminded_at) = '')
		ORDER BY datetime(u.expires_at) ASC, u.id ASC`

	rows, err := s.db.QueryContext(ctx, query, nowUTC, windowEndUTC)
	if err != nil {
		return nil, fmt.Errorf("query users needing expiry reminder: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close expiry reminder rows: %w", closeErr)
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
		return nil, fmt.Errorf("iterate expiry reminder users: %w", err)
	}
	return users, nil
}

func (s *Store) MarkUserExpiryReminded(ctx context.Context, userID int64, remindedAt string) error {
	res, err := s.db.ExecContext(ctx, `
		UPDATE users
		SET expiry_reminded_at = ?, updated_at = datetime('now')
		WHERE id = ? AND role = 'user'`,
		remindedAt, userID,
	)
	if err != nil {
		return fmt.Errorf("mark expiry reminded for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected marking expiry reminded for user %d: %w", userID, err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) ListExpiredActiveUsers(ctx context.Context, nowUTC string) (users []User, retErr error) {
	const query = userSelectColumns + `
		WHERE u.role = 'user'
		  AND u.status = 'active'
		  AND u.expires_at IS NOT NULL
		  AND TRIM(u.expires_at) != ''
		  AND datetime(u.expires_at) <= datetime(?)
		ORDER BY datetime(u.expires_at) ASC, u.id ASC`

	rows, err := s.db.QueryContext(ctx, query, nowUTC)
	if err != nil {
		return nil, fmt.Errorf("query expired active users: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close expired active users rows: %w", closeErr)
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
		return nil, fmt.Errorf("iterate expired active users: %w", err)
	}
	return users, nil
}

func (s *Store) AutoSuspendUserForBilling(ctx context.Context, userID int64) (User, error) {
	res, err := s.db.ExecContext(ctx, `
		UPDATE users
		SET status = 'suspended',
		    suspend_reason = 'billing',
		    token_version = token_version + 1,
		    updated_at = datetime('now')
		WHERE id = ? AND role = 'user' AND status = 'active'`,
		userID,
	)
	if err != nil {
		return User{}, fmt.Errorf("auto suspend user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return User{}, fmt.Errorf("rows affected auto suspending user %d: %w", userID, err)
	}
	if affected == 0 {
		return User{}, ErrInvalidState
	}
	return s.GetUserByID(ctx, userID)
}

func scanInvoiceRow(row rowScanner) (Invoice, error) {
	var (
		inv        Invoice
		paidAt     sql.NullString
		approvedBy sql.NullInt64
	)
	err := row.Scan(
		&inv.ID, &inv.InvoiceNumber, &inv.UserID, &inv.PlanID, &inv.PlanName,
		&inv.Type, &inv.Months, &inv.AmountIDR, &inv.BonusDays, &inv.Status,
		&inv.AdminNote, &paidAt, &approvedBy, &inv.CreatedAt, &inv.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return Invoice{}, ErrNotFound
	}
	if err != nil {
		return Invoice{}, fmt.Errorf("scan invoice row: %w", err)
	}
	if paidAt.Valid && paidAt.String != "" {
		v := paidAt.String
		inv.PaidAt = &v
	}
	if approvedBy.Valid {
		v := approvedBy.Int64
		inv.ApprovedBy = &v
	}
	return inv, nil
}

func (s *Store) GetUnpaidRegistrationInvoiceNumber(ctx context.Context, userID int64) (string, error) {
	var invNum string
	err := s.db.QueryRowContext(ctx, `
		SELECT invoice_number
		FROM invoices
		WHERE user_id = ? AND type = 'registration' AND status = 'unpaid'
		ORDER BY created_at DESC, id DESC
		LIMIT 1`,
		userID,
	).Scan(&invNum)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("check unpaid registration invoice for user %d: %w", userID, err)
	}
	return invNum, nil
}

func mapInvoiceOrUserWriteError(err error) error {
	msg := err.Error()
	if strings.Contains(msg, "UNIQUE constraint failed: invoices.invoice_number") {
		return ErrInvoiceNumberTaken
	}
	return mapUserWriteError(err)
}
