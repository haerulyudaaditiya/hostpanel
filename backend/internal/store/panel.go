package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

var ErrSubdomainTaken = errors.New("subdomain already taken")

type Domain struct {
	ID         int64  `json:"id"`
	UserID     int64  `json:"user_id"`
	Subdomain  string `json:"subdomain"`
	FullDomain string `json:"full_domain"`
	PHPVersion string `json:"php_version"`
	HasIndex   bool   `json:"has_index"`
	CreatedAt  string `json:"created_at"`
	UpdatedAt  string `json:"updated_at"`
}

type UserResourceCounts struct {
	DomainsCount   int `json:"domains_count"`
	DatabasesCount int `json:"databases_count"`
}

func (s *Store) GetUserResourceCounts(ctx context.Context, userID int64) (UserResourceCounts, error) {
	const query = `
		SELECT
			(SELECT COUNT(*) FROM domains WHERE user_id = ?),
			(SELECT COUNT(*) FROM client_databases WHERE user_id = ?)`

	var c UserResourceCounts
	if err := s.db.QueryRowContext(ctx, query, userID, userID).Scan(&c.DomainsCount, &c.DatabasesCount); err != nil {
		return UserResourceCounts{}, fmt.Errorf("query resource counts for user %d: %w", userID, err)
	}
	return c, nil
}

func (s *Store) ListUserDomains(ctx context.Context, userID int64) (domains []Domain, retErr error) {
	const query = `
		SELECT id, user_id, subdomain, php_version, created_at, updated_at
		FROM domains
		WHERE user_id = ?
		ORDER BY created_at DESC, id DESC`

	rows, err := s.db.QueryContext(ctx, query, userID)
	if err != nil {
		return nil, fmt.Errorf("query domains for user %d: %w", userID, err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close user domains rows: %w", closeErr)
		}
	}()

	domains = make([]Domain, 0)
	for rows.Next() {
		var d Domain
		if err := rows.Scan(&d.ID, &d.UserID, &d.Subdomain, &d.PHPVersion, &d.CreatedAt, &d.UpdatedAt); err != nil {
			return nil, fmt.Errorf("scan user domain: %w", err)
		}
		domains = append(domains, d)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate user domains: %w", err)
	}
	return domains, nil
}

func (s *Store) GetUserDomainByID(ctx context.Context, userID, domainID int64) (Domain, error) {
	const query = `
		SELECT id, user_id, subdomain, php_version, created_at, updated_at
		FROM domains
		WHERE id = ? AND user_id = ?`

	var d Domain
	err := s.db.QueryRowContext(ctx, query, domainID, userID).Scan(
		&d.ID, &d.UserID, &d.Subdomain, &d.PHPVersion, &d.CreatedAt, &d.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return Domain{}, ErrNotFound
	}
	if err != nil {
		return Domain{}, fmt.Errorf("query domain %d for user %d: %w", domainID, userID, err)
	}
	return d, nil
}

func (s *Store) SubdomainExists(ctx context.Context, subdomain string) (bool, error) {
	var exists int
	if err := s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM domains WHERE subdomain = ?)`, subdomain).Scan(&exists); err != nil {
		return false, fmt.Errorf("check subdomain existence %q: %w", subdomain, err)
	}
	return exists == 1, nil
}

func (s *Store) CreateDomain(ctx context.Context, userID int64, subdomain, phpVersion string) (Domain, error) {
	const query = `
		INSERT INTO domains (user_id, subdomain, php_version)
		VALUES (?, ?, ?)`

	res, err := s.db.ExecContext(ctx, query, userID, subdomain, phpVersion)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed: domains.subdomain") {
			return Domain{}, ErrSubdomainTaken
		}
		return Domain{}, fmt.Errorf("insert domain %q: %w", subdomain, err)
	}

	id, err := res.LastInsertId()
	if err != nil {
		return Domain{}, fmt.Errorf("last insert id for domain: %w", err)
	}
	return s.GetUserDomainByID(ctx, userID, id)
}

func (s *Store) UpdateDomainPHPVersion(ctx context.Context, userID, domainID int64, phpVersion string) (Domain, error) {
	const query = `
		UPDATE domains
		SET php_version = ?, updated_at = datetime('now')
		WHERE id = ? AND user_id = ?`

	res, err := s.db.ExecContext(ctx, query, phpVersion, domainID, userID)
	if err != nil {
		return Domain{}, fmt.Errorf("update php version for domain %d: %w", domainID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return Domain{}, fmt.Errorf("rows affected updating domain %d: %w", domainID, err)
	}
	if affected == 0 {
		return Domain{}, ErrNotFound
	}
	return s.GetUserDomainByID(ctx, userID, domainID)
}

func (s *Store) DeleteDomain(ctx context.Context, userID, domainID int64) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM domains WHERE id = ? AND user_id = ?`, domainID, userID)
	if err != nil {
		return fmt.Errorf("delete domain %d: %w", domainID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected deleting domain %d: %w", domainID, err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}
