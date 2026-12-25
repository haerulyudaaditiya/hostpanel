package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

const (
	CronCommandLaravelSchedule = "laravel_schedule"
	CronCommandCI4Spark        = "ci4_spark"
	CronCommandPHPScript       = "php_script"

	CronStatusOK      = "ok"
	CronStatusError   = "error"
	CronStatusTimeout = "timeout"
)

var ErrCronQuotaExceeded = errors.New("cron job quota exceeded")

type CronJob struct {
	ID             int64   `json:"id"`
	UserID         int64   `json:"user_id"`
	DomainID       int64   `json:"domain_id"`
	Subdomain      string  `json:"subdomain,omitempty"`
	PHPVersion     string  `json:"php_version,omitempty"`
	Name           string  `json:"name"`
	Schedule       string  `json:"schedule"`
	CommandType    string  `json:"command_type"`
	CommandTarget  string  `json:"command_target"`
	Enabled        bool    `json:"enabled"`
	LastRunAt      *string `json:"last_run_at"`
	LastStatus     string  `json:"last_status"`
	LastExitCode   *int    `json:"last_exit_code"`
	LastDurationMS *int64  `json:"last_duration_ms"`
	LastOutput     string  `json:"last_output"`
	CreatedAt      string  `json:"created_at"`
	UpdatedAt      string  `json:"updated_at"`
}

type ActiveCronJob struct {
	CronJob
	Username string
}

type cronJobScanner interface {
	Scan(dest ...any) error
}

func scanCronJob(s cronJobScanner, job *CronJob, extra ...any) error {
	var (
		enabledInt   int
		lastRunAt    sql.NullString
		lastExitCode sql.NullInt64
		lastDurMS    sql.NullInt64
	)
	dest := []any{
		&job.ID,
		&job.UserID,
		&job.DomainID,
		&job.Subdomain,
		&job.PHPVersion,
		&job.Name,
		&job.Schedule,
		&job.CommandType,
		&job.CommandTarget,
		&enabledInt,
		&lastRunAt,
		&job.LastStatus,
		&lastExitCode,
		&lastDurMS,
		&job.LastOutput,
		&job.CreatedAt,
		&job.UpdatedAt,
	}
	dest = append(dest, extra...)
	if err := s.Scan(dest...); err != nil {
		return err
	}
	job.Enabled = enabledInt == 1
	if lastRunAt.Valid && lastRunAt.String != "" {
		v := lastRunAt.String
		job.LastRunAt = &v
	}
	if lastExitCode.Valid {
		v := int(lastExitCode.Int64)
		job.LastExitCode = &v
	}
	if lastDurMS.Valid {
		v := lastDurMS.Int64
		job.LastDurationMS = &v
	}
	return nil
}

const cronJobSelectColumns = `
	c.id, c.user_id, c.domain_id, d.subdomain, d.php_version,
	c.name, c.schedule, c.command_type, c.command_target, c.enabled,
	c.last_run_at, c.last_status, c.last_exit_code, c.last_duration_ms,
	c.last_output, c.created_at, c.updated_at`

func (s *Store) ListCronJobsByUser(ctx context.Context, userID int64) (jobs []CronJob, retErr error) {
	query := `
		SELECT ` + cronJobSelectColumns + `
		FROM cron_jobs c
		INNER JOIN domains d ON d.id = c.domain_id
		WHERE c.user_id = ?
		ORDER BY c.id ASC`

	rows, err := s.db.QueryContext(ctx, query, userID)
	if err != nil {
		return nil, fmt.Errorf("list cron jobs for user %d: %w", userID, err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close cron job rows: %w", closeErr)
		}
	}()

	jobs = make([]CronJob, 0)
	for rows.Next() {
		var job CronJob
		if err := scanCronJob(rows, &job); err != nil {
			return nil, fmt.Errorf("scan cron job: %w", err)
		}
		jobs = append(jobs, job)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate cron jobs: %w", err)
	}
	return jobs, nil
}

func (s *Store) GetCronJobByID(ctx context.Context, id int64) (CronJob, error) {
	query := `
		SELECT ` + cronJobSelectColumns + `
		FROM cron_jobs c
		INNER JOIN domains d ON d.id = c.domain_id
		WHERE c.id = ?`

	var job CronJob
	err := scanCronJob(s.db.QueryRowContext(ctx, query, id), &job)
	if errors.Is(err, sql.ErrNoRows) {
		return CronJob{}, ErrNotFound
	}
	if err != nil {
		return CronJob{}, fmt.Errorf("get cron job %d: %w", id, err)
	}
	return job, nil
}

func (s *Store) CreateCronJobWithLimit(ctx context.Context, job CronJob, maxPerUser int) (created CronJob, retErr error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return CronJob{}, fmt.Errorf("begin create cron job tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback create cron job tx: %w", rbErr)
		}
	}()

	if maxPerUser > 0 {
		var count int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM cron_jobs WHERE user_id = ?`, job.UserID).Scan(&count); err != nil {
			return CronJob{}, fmt.Errorf("count cron jobs for user %d: %w", job.UserID, err)
		}
		if count >= maxPerUser {
			return CronJob{}, ErrCronQuotaExceeded
		}
	}

	res, err := tx.ExecContext(ctx, `
		INSERT INTO cron_jobs (user_id, domain_id, name, schedule, command_type, command_target, enabled)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		job.UserID, job.DomainID, job.Name, job.Schedule, job.CommandType, job.CommandTarget, boolToInt(job.Enabled),
	)
	if err != nil {
		return CronJob{}, fmt.Errorf("insert cron job: %w", err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return CronJob{}, fmt.Errorf("cron job last insert id: %w", err)
	}

	query := `
		SELECT ` + cronJobSelectColumns + `
		FROM cron_jobs c
		INNER JOIN domains d ON d.id = c.domain_id
		WHERE c.id = ?`
	if err := scanCronJob(tx.QueryRowContext(ctx, query, id), &created); err != nil {
		return CronJob{}, fmt.Errorf("load created cron job %d: %w", id, err)
	}
	if err := tx.Commit(); err != nil {
		return CronJob{}, fmt.Errorf("commit create cron job tx: %w", err)
	}
	return created, nil
}

func (s *Store) UpdateCronJob(ctx context.Context, job CronJob) (CronJob, error) {
	res, err := s.db.ExecContext(ctx, `
		UPDATE cron_jobs
		SET domain_id = ?,
		    name = ?,
		    schedule = ?,
		    command_type = ?,
		    command_target = ?,
		    enabled = ?,
		    updated_at = datetime('now')
		WHERE id = ? AND user_id = ?`,
		job.DomainID, job.Name, job.Schedule, job.CommandType, job.CommandTarget, boolToInt(job.Enabled),
		job.ID, job.UserID,
	)
	if err != nil {
		return CronJob{}, fmt.Errorf("update cron job %d: %w", job.ID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return CronJob{}, fmt.Errorf("rows affected updating cron job %d: %w", job.ID, err)
	}
	if affected == 0 {
		return CronJob{}, ErrNotFound
	}
	return s.GetCronJobByID(ctx, job.ID)
}

func (s *Store) DeleteCronJob(ctx context.Context, id, userID int64) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM cron_jobs WHERE id = ? AND user_id = ?`, id, userID)
	if err != nil {
		return fmt.Errorf("delete cron job %d: %w", id, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected deleting cron job %d: %w", id, err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) ListEnabledActiveCronJobs(ctx context.Context) (jobs []ActiveCronJob, retErr error) {
	query := `
		SELECT ` + cronJobSelectColumns + `, u.username
		FROM cron_jobs c
		INNER JOIN users u ON u.id = c.user_id
		INNER JOIN domains d ON d.id = c.domain_id
		WHERE c.enabled = 1
		  AND u.status = 'active'
		  AND u.role = 'user'
		  AND u.username IS NOT NULL
		  AND u.username != ''
		ORDER BY c.id ASC`

	rows, err := s.db.QueryContext(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("list enabled active cron jobs: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close active cron job rows: %w", closeErr)
		}
	}()

	jobs = make([]ActiveCronJob, 0)
	for rows.Next() {
		var item ActiveCronJob
		if err := scanCronJob(rows, &item.CronJob, &item.Username); err != nil {
			return nil, fmt.Errorf("scan active cron job: %w", err)
		}
		jobs = append(jobs, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate active cron jobs: %w", err)
	}
	return jobs, nil
}

func (s *Store) RecordCronJobRun(ctx context.Context, id int64, runAt, status string, exitCode int, durationMS int64, output string) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE cron_jobs
		SET last_run_at = ?,
		    last_status = ?,
		    last_exit_code = ?,
		    last_duration_ms = ?,
		    last_output = ?,
		    updated_at = datetime('now')
		WHERE id = ?`,
		runAt, status, exitCode, durationMS, output, id,
	)
	if err != nil {
		return fmt.Errorf("record cron job run %d: %w", id, err)
	}
	return nil
}
