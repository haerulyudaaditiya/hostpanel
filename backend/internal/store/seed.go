package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"hostpanel/internal/config"

	"golang.org/x/crypto/bcrypt"
)

const bcryptCost = 12

var usernameFormatRe = regexp.MustCompile(`^[a-z][a-z0-9]{2,15}$`)

type planSeed struct {
	name         string
	priceIDR     int
	maxDomains   int
	maxDatabases int
	diskQuotaMB  int
	maxUploadMB  int
	isActive     int
}

var defaultPlans = []planSeed{
	{
		name:         "Starter",
		priceIDR:     0,
		maxDomains:   1,
		maxDatabases: 1,
		diskQuotaMB:  100,
		maxUploadMB:  25,
		isActive:     1,
	},
	{
		name:         "Standard",
		priceIDR:     15000,
		maxDomains:   3,
		maxDatabases: 3,
		diskQuotaMB:  300,
		maxUploadMB:  50,
		isActive:     1,
	},
	{
		name:         "Pro",
		priceIDR:     35000,
		maxDomains:   5,
		maxDatabases: 5,
		diskQuotaMB:  1024,
		maxUploadMB:  95,
		isActive:     1,
	},
}

func (s *Store) Seed(ctx context.Context, cfg config.Config) error {
	if err := s.seedPlans(ctx); err != nil {
		return err
	}
	if err := s.seedAdmin(ctx, cfg); err != nil {
		return err
	}
	return nil
}

func (s *Store) seedPlans(ctx context.Context) (retErr error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin seed plans tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback seed plans tx: %w", rbErr)
		}
	}()

	var count int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM plans`).Scan(&count); err != nil {
		return fmt.Errorf("count plans: %w", err)
	}
	if count > 0 {
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("commit seed plans noop tx: %w", err)
		}
		return nil
	}

	const insertPlan = `
		INSERT INTO plans (name, price_idr, max_domains, max_databases, disk_quota_mb, max_upload_mb, is_active)
		VALUES (?, ?, ?, ?, ?, ?, ?)`

	for _, p := range defaultPlans {
		if _, err := tx.ExecContext(ctx, insertPlan,
			p.name, p.priceIDR, p.maxDomains, p.maxDatabases, p.diskQuotaMB, p.maxUploadMB, p.isActive,
		); err != nil {
			return fmt.Errorf("insert plan %q: %w", p.name, err)
		}
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit seed plans tx: %w", err)
	}
	return nil
}

func (s *Store) seedAdmin(ctx context.Context, cfg config.Config) (retErr error) {
	var existing int
	if err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM users WHERE role = 'admin'`).Scan(&existing); err != nil {
		return fmt.Errorf("count admin users: %w", err)
	}
	if existing > 0 {
		return nil
	}

	if !usernameFormatRe.MatchString(cfg.AdminUsername) {
		return fmt.Errorf("invalid admin username %q", cfg.AdminUsername)
	}
	if strings.TrimSpace(cfg.AdminName) == "" {
		return errors.New("admin name must not be empty")
	}
	if strings.TrimSpace(cfg.AdminEmail) == "" {
		return errors.New("admin email must not be empty")
	}
	if len(cfg.AdminPassword) < 8 {
		return errors.New("admin password must be at least 8 characters")
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(cfg.AdminPassword), bcryptCost)
	if err != nil {
		return fmt.Errorf("hash admin password: %w", err)
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin seed admin tx: %w", err)
	}
	defer func() {
		if rbErr := tx.Rollback(); rbErr != nil && !errors.Is(rbErr, sql.ErrTxDone) && retErr == nil {
			retErr = fmt.Errorf("rollback seed admin tx: %w", rbErr)
		}
	}()

	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM users WHERE role = 'admin'`).Scan(&existing); err != nil {
		return fmt.Errorf("re-check admin users: %w", err)
	}
	if existing > 0 {
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("commit seed admin noop tx: %w", err)
		}
		return nil
	}

	const insertAdmin = `
		INSERT INTO users (name, username, email, password_hash, email_verified_at, role, status, plan_id)
		VALUES (?, ?, ?, ?, datetime('now'), 'admin', 'active', NULL)`

	if _, err := tx.ExecContext(ctx, insertAdmin,
		cfg.AdminName, cfg.AdminUsername, cfg.AdminEmail, string(hash),
	); err != nil {
		return fmt.Errorf("insert admin user: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit seed admin tx: %w", err)
	}
	return nil
}
