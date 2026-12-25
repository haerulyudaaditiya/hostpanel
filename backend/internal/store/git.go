package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

const (
	GitDeployTriggerManual  = "manual"
	GitDeployTriggerWebhook = "webhook"

	GitDeployStatusSuccess = "success"
	GitDeployStatusFailed  = "failed"

	GitPostDeployNone            = "none"
	GitPostDeployComposerInstall = "composer_install"

	maxGitDeployLogsPerDomain = 10
)

type DomainGitConfig struct {
	DomainID          int64   `json:"domain_id"`
	RepoFullName      string  `json:"repo_full_name"`
	Branch            string  `json:"branch"`
	AutoDeploy        bool    `json:"auto_deploy"`
	PostDeployPreset  string  `json:"post_deploy_preset"`
	WebhookSecretEnc  string  `json:"-"`
	HasWebhookSecret  bool    `json:"has_webhook_secret"`
	LastCommitSHA     string  `json:"last_commit_sha"`
	LastCommitMessage string  `json:"last_commit_message"`
	LastDeployStatus  string  `json:"last_deploy_status"`
	LastDeployedAt    *string `json:"last_deployed_at"`
	LastFailEmailAt   string  `json:"-"`
	CreatedAt         string  `json:"created_at"`
	UpdatedAt         string  `json:"updated_at"`
}

type GitDeployLog struct {
	ID            int64  `json:"id"`
	DomainID      int64  `json:"domain_id"`
	Trigger       string `json:"trigger"`
	CommitSHA     string `json:"commit_sha"`
	CommitMessage string `json:"commit_message"`
	Status        string `json:"status"`
	Output        string `json:"output"`
	DurationMS    int64  `json:"duration_ms"`
	CreatedAt     string `json:"created_at"`
}

type AutoDeployTarget struct {
	Domain Domain
	Config DomainGitConfig
}

func (s *Store) ListAutoDeployTargetsByRepo(ctx context.Context, userID int64, repoFullName, branch string) (targets []AutoDeployTarget, retErr error) {
	const query = `
		SELECT d.id, d.user_id, d.subdomain, d.php_version, d.docroot_subpath, d.maintenance_mode, d.created_at, d.updated_at,
		       c.domain_id, c.repo_full_name, c.branch, c.auto_deploy, c.post_deploy_preset, c.webhook_secret_enc,
		       c.last_commit_sha, c.last_commit_message, c.last_deploy_status, c.last_deployed_at, c.last_fail_email_at,
		       c.created_at, c.updated_at
		FROM domains d
		INNER JOIN domain_git_configs c ON c.domain_id = d.id
		WHERE d.user_id = ?
		  AND LOWER(c.repo_full_name) = LOWER(?)
		  AND c.branch = ?
		  AND c.auto_deploy = 1
		ORDER BY d.id ASC`

	rows, err := s.db.QueryContext(ctx, query, userID, repoFullName, branch)
	if err != nil {
		return nil, fmt.Errorf("list auto deploy targets for user %d repo %s: %w", userID, repoFullName, err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close auto deploy target rows: %w", closeErr)
		}
	}()

	targets = make([]AutoDeployTarget, 0)
	for rows.Next() {
		var (
			t              AutoDeployTarget
			maintInt       int
			autoDeployInt  int
			lastDeployedAt sql.NullString
		)
		if err := rows.Scan(
			&t.Domain.ID, &t.Domain.UserID, &t.Domain.Subdomain, &t.Domain.PHPVersion,
			&t.Domain.DocrootSubpath, &maintInt, &t.Domain.CreatedAt, &t.Domain.UpdatedAt,
			&t.Config.DomainID, &t.Config.RepoFullName, &t.Config.Branch, &autoDeployInt,
			&t.Config.PostDeployPreset, &t.Config.WebhookSecretEnc, &t.Config.LastCommitSHA, &t.Config.LastCommitMessage,
			&t.Config.LastDeployStatus, &lastDeployedAt, &t.Config.LastFailEmailAt, &t.Config.CreatedAt, &t.Config.UpdatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan auto deploy target: %w", err)
		}
		t.Domain.MaintenanceMode = maintInt == 1
		t.Config.AutoDeploy = autoDeployInt == 1
		t.Config.HasWebhookSecret = t.Config.WebhookSecretEnc != ""
		if lastDeployedAt.Valid && lastDeployedAt.String != "" {
			v := lastDeployedAt.String
			t.Config.LastDeployedAt = &v
		}
		targets = append(targets, t)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate auto deploy targets: %w", err)
	}
	return targets, nil
}

func (s *Store) GetDomainGitConfig(ctx context.Context, domainID int64) (DomainGitConfig, error) {
	const query = `
		SELECT domain_id, repo_full_name, branch, auto_deploy, post_deploy_preset, webhook_secret_enc,
		       last_commit_sha, last_commit_message, last_deploy_status, last_deployed_at, last_fail_email_at,
		       created_at, updated_at
		FROM domain_git_configs
		WHERE domain_id = ?`

	var (
		cfg            DomainGitConfig
		autoDeployInt  int
		lastDeployedAt sql.NullString
	)
	err := s.db.QueryRowContext(ctx, query, domainID).Scan(
		&cfg.DomainID,
		&cfg.RepoFullName,
		&cfg.Branch,
		&autoDeployInt,
		&cfg.PostDeployPreset,
		&cfg.WebhookSecretEnc,
		&cfg.LastCommitSHA,
		&cfg.LastCommitMessage,
		&cfg.LastDeployStatus,
		&lastDeployedAt,
		&cfg.LastFailEmailAt,
		&cfg.CreatedAt,
		&cfg.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return DomainGitConfig{}, ErrNotFound
	}
	if err != nil {
		return DomainGitConfig{}, fmt.Errorf("query domain git config %d: %w", domainID, err)
	}
	cfg.AutoDeploy = autoDeployInt == 1
	cfg.HasWebhookSecret = cfg.WebhookSecretEnc != ""
	if lastDeployedAt.Valid && lastDeployedAt.String != "" {
		v := lastDeployedAt.String
		cfg.LastDeployedAt = &v
	}
	return cfg, nil
}

func (s *Store) UpsertDomainGitConfig(ctx context.Context, domainID int64, repoFullName, branch string, autoDeploy bool, postDeployPreset, webhookSecretEnc string) (DomainGitConfig, error) {
	if postDeployPreset == "" {
		postDeployPreset = GitPostDeployNone
	}
	const query = `
		INSERT INTO domain_git_configs (domain_id, repo_full_name, branch, auto_deploy, post_deploy_preset, webhook_secret_enc)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(domain_id) DO UPDATE SET
			repo_full_name = excluded.repo_full_name,
			branch = excluded.branch,
			auto_deploy = excluded.auto_deploy,
			post_deploy_preset = excluded.post_deploy_preset,
			webhook_secret_enc = CASE
				WHEN excluded.webhook_secret_enc != '' THEN excluded.webhook_secret_enc
				ELSE domain_git_configs.webhook_secret_enc
			END,
			updated_at = CURRENT_TIMESTAMP`

	if _, err := s.db.ExecContext(ctx, query, domainID, repoFullName, branch, boolToInt(autoDeploy), postDeployPreset, webhookSecretEnc); err != nil {
		return DomainGitConfig{}, fmt.Errorf("upsert domain git config %d: %w", domainID, err)
	}
	return s.GetDomainGitConfig(ctx, domainID)
}

func (s *Store) DeleteDomainGitConfig(ctx context.Context, domainID int64) error {
	const query = `DELETE FROM domain_git_configs WHERE domain_id = ?`
	res, err := s.db.ExecContext(ctx, query, domainID)
	if err != nil {
		return fmt.Errorf("delete domain git config %d: %w", domainID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected deleting domain git config %d: %w", domainID, err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) UpdateDomainGitDeployResult(ctx context.Context, domainID int64, commitSHA, commitMessage, status string) error {
	const query = `
		UPDATE domain_git_configs
		SET last_commit_sha = CASE WHEN ? != '' THEN ? ELSE last_commit_sha END,
		    last_commit_message = CASE WHEN ? != '' THEN ? ELSE last_commit_message END,
		    last_deploy_status = ?,
		    last_deployed_at = CURRENT_TIMESTAMP,
		    updated_at = CURRENT_TIMESTAMP
		WHERE domain_id = ?`

	res, err := s.db.ExecContext(ctx, query, commitSHA, commitSHA, commitMessage, commitMessage, status, domainID)
	if err != nil {
		return fmt.Errorf("update domain git deploy result %d: %w", domainID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected updating git deploy result %d: %w", domainID, err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) UpdateDomainGitLastFailEmailAt(ctx context.Context, domainID int64, sentAt string) error {
	const query = `
		UPDATE domain_git_configs
		SET last_fail_email_at = ?,
		    updated_at = CURRENT_TIMESTAMP
		WHERE domain_id = ?`

	res, err := s.db.ExecContext(ctx, query, sentAt, domainID)
	if err != nil {
		return fmt.Errorf("update domain git last_fail_email_at %d: %w", domainID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected updating git last_fail_email_at %d: %w", domainID, err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) InsertGitDeployLog(ctx context.Context, entry GitDeployLog) (created GitDeployLog, retErr error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return GitDeployLog{}, fmt.Errorf("begin insert git deploy log tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback insert git deploy log tx: %w", rbErr)
		}
	}()

	const insertQuery = `
		INSERT INTO git_deploy_logs (domain_id, trigger, commit_sha, commit_message, status, output, duration_ms)
		VALUES (?, ?, ?, ?, ?, ?, ?)`

	res, err := tx.ExecContext(
		ctx,
		insertQuery,
		entry.DomainID,
		entry.Trigger,
		entry.CommitSHA,
		entry.CommitMessage,
		entry.Status,
		entry.Output,
		entry.DurationMS,
	)
	if err != nil {
		return GitDeployLog{}, fmt.Errorf("insert git deploy log for domain %d: %w", entry.DomainID, err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return GitDeployLog{}, fmt.Errorf("last insert id for git deploy log: %w", err)
	}

	const pruneQuery = `
		DELETE FROM git_deploy_logs
		WHERE domain_id = ?
		  AND id NOT IN (
			SELECT id FROM git_deploy_logs
			WHERE domain_id = ?
			ORDER BY id DESC
			LIMIT ?
		  )`
	if _, err := tx.ExecContext(ctx, pruneQuery, entry.DomainID, entry.DomainID, maxGitDeployLogsPerDomain); err != nil {
		return GitDeployLog{}, fmt.Errorf("prune git deploy logs for domain %d: %w", entry.DomainID, err)
	}

	var createdAt string
	if err := tx.QueryRowContext(ctx, `SELECT created_at FROM git_deploy_logs WHERE id = ?`, id).Scan(&createdAt); err != nil {
		return GitDeployLog{}, fmt.Errorf("query git deploy log %d: %w", id, err)
	}

	if err := tx.Commit(); err != nil {
		return GitDeployLog{}, fmt.Errorf("commit insert git deploy log tx: %w", err)
	}

	entry.ID = id
	entry.CreatedAt = createdAt
	return entry, nil
}

func (s *Store) ListGitDeployLogs(ctx context.Context, domainID int64, limit int) (logs []GitDeployLog, retErr error) {
	if limit <= 0 || limit > maxGitDeployLogsPerDomain {
		limit = maxGitDeployLogsPerDomain
	}

	const query = `
		SELECT id, domain_id, trigger, commit_sha, commit_message, status, output, duration_ms, created_at
		FROM git_deploy_logs
		WHERE domain_id = ?
		ORDER BY id DESC
		LIMIT ?`

	rows, err := s.db.QueryContext(ctx, query, domainID, limit)
	if err != nil {
		return nil, fmt.Errorf("list git deploy logs for domain %d: %w", domainID, err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close git deploy logs rows: %w", closeErr)
		}
	}()

	logs = make([]GitDeployLog, 0)
	for rows.Next() {
		var l GitDeployLog
		if err := rows.Scan(
			&l.ID, &l.DomainID, &l.Trigger, &l.CommitSHA, &l.CommitMessage,
			&l.Status, &l.Output, &l.DurationMS, &l.CreatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan git deploy log: %w", err)
		}
		logs = append(logs, l)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate git deploy logs: %w", err)
	}
	return logs, nil
}
