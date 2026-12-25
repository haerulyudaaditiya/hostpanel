package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

var (
	ErrSubdomainTaken = errors.New("subdomain already taken")
	ErrDatabaseTaken  = errors.New("database already taken")
)

const (
	DomainStackLaravel = "laravel"
	DomainStackCI4     = "ci4"
	DomainStackPHP     = "php"
)

type Domain struct {
	ID              int64  `json:"id"`
	UserID          int64  `json:"user_id"`
	Subdomain       string `json:"subdomain"`
	FullDomain      string `json:"full_domain"`
	PHPVersion      string `json:"php_version"`
	DocrootSubpath  string `json:"docroot_subpath"`
	MaintenanceMode bool   `json:"maintenance_mode"`
	HasIndex        bool   `json:"has_index"`
	DetectedStack   string `json:"detected_stack"`
	CreatedAt       string `json:"created_at"`
	UpdatedAt       string `json:"updated_at"`
}

type UserResourceCounts struct {
	DomainsCount   int `json:"domains_count"`
	DatabasesCount int `json:"databases_count"`
}

type ActiveDiskQuotaUser struct {
	ID                int64
	Name              string
	Username          string
	Email             string
	DiskQuotaMB       int
	DiskWarningSentAt string
}

func (s *Store) ListActiveUsersForDiskWarning(ctx context.Context) (users []ActiveDiskQuotaUser, retErr error) {
	const query = `
		SELECT u.id, u.name, u.username, u.email, p.disk_quota_mb, u.disk_warning_sent_at
		FROM users u
		INNER JOIN plans p ON p.id = u.plan_id
		WHERE u.role = 'user'
		  AND u.status = 'active'
		  AND u.username IS NOT NULL
		  AND TRIM(u.username) != ''
		  AND p.disk_quota_mb > 0
		ORDER BY u.id ASC`

	rows, err := s.db.QueryContext(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("query active users for disk warning: %w", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("close disk warning users rows: %w", closeErr)
		}
	}()

	users = make([]ActiveDiskQuotaUser, 0)
	for rows.Next() {
		var u ActiveDiskQuotaUser
		if err := rows.Scan(&u.ID, &u.Name, &u.Username, &u.Email, &u.DiskQuotaMB, &u.DiskWarningSentAt); err != nil {
			return nil, fmt.Errorf("scan disk warning user: %w", err)
		}
		users = append(users, u)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate disk warning users: %w", err)
	}
	return users, nil
}

func (s *Store) UpdateUserDiskWarningSentAt(ctx context.Context, userID int64, sentAt string) error {
	res, err := s.db.ExecContext(ctx, `
		UPDATE users
		SET disk_warning_sent_at = ?, updated_at = datetime('now')
		WHERE id = ? AND role = 'user'`,
		sentAt, userID,
	)
	if err != nil {
		return fmt.Errorf("update disk_warning_sent_at for user %d: %w", userID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected updating disk_warning_sent_at for user %d: %w", userID, err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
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
		SELECT id, user_id, subdomain, php_version, docroot_subpath, maintenance_mode, created_at, updated_at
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
		var (
			d              Domain
			maintenanceInt int
		)
		if err := rows.Scan(&d.ID, &d.UserID, &d.Subdomain, &d.PHPVersion, &d.DocrootSubpath, &maintenanceInt, &d.CreatedAt, &d.UpdatedAt); err != nil {
			return nil, fmt.Errorf("scan user domain: %w", err)
		}
		d.MaintenanceMode = maintenanceInt == 1
		domains = append(domains, d)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate user domains: %w", err)
	}
	return domains, nil
}

func (s *Store) GetDomainByID(ctx context.Context, domainID int64) (Domain, error) {
	const query = `
		SELECT id, user_id, subdomain, php_version, docroot_subpath, maintenance_mode, created_at, updated_at
		FROM domains
		WHERE id = ?`

	var (
		d              Domain
		maintenanceInt int
	)
	err := s.db.QueryRowContext(ctx, query, domainID).Scan(
		&d.ID, &d.UserID, &d.Subdomain, &d.PHPVersion, &d.DocrootSubpath, &maintenanceInt, &d.CreatedAt, &d.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return Domain{}, ErrNotFound
	}
	if err != nil {
		return Domain{}, fmt.Errorf("query domain %d: %w", domainID, err)
	}
	d.MaintenanceMode = maintenanceInt == 1
	return d, nil
}

func (s *Store) GetUserDomainByID(ctx context.Context, userID, domainID int64) (Domain, error) {
	const query = `
		SELECT id, user_id, subdomain, php_version, docroot_subpath, maintenance_mode, created_at, updated_at
		FROM domains
		WHERE id = ? AND user_id = ?`

	var (
		d              Domain
		maintenanceInt int
	)
	err := s.db.QueryRowContext(ctx, query, domainID, userID).Scan(
		&d.ID, &d.UserID, &d.Subdomain, &d.PHPVersion, &d.DocrootSubpath, &maintenanceInt, &d.CreatedAt, &d.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return Domain{}, ErrNotFound
	}
	if err != nil {
		return Domain{}, fmt.Errorf("query domain %d for user %d: %w", domainID, userID, err)
	}
	d.MaintenanceMode = maintenanceInt == 1
	return d, nil
}

func (s *Store) GetUserDomainBySubdomain(ctx context.Context, userID int64, subdomain string) (Domain, error) {
	const query = `
		SELECT id, user_id, subdomain, php_version, docroot_subpath, maintenance_mode, created_at, updated_at
		FROM domains
		WHERE user_id = ? AND subdomain = ?`

	var (
		d              Domain
		maintenanceInt int
	)
	err := s.db.QueryRowContext(ctx, query, userID, subdomain).Scan(
		&d.ID, &d.UserID, &d.Subdomain, &d.PHPVersion, &d.DocrootSubpath, &maintenanceInt, &d.CreatedAt, &d.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return Domain{}, ErrNotFound
	}
	if err != nil {
		return Domain{}, fmt.Errorf("query domain %q for user %d: %w", subdomain, userID, err)
	}
	d.MaintenanceMode = maintenanceInt == 1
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

func (s *Store) UpdateDomainSettings(ctx context.Context, userID, domainID int64, docrootSubpath string, maintenanceMode bool) (Domain, error) {
	const query = `
		UPDATE domains
		SET docroot_subpath = ?, maintenance_mode = ?, updated_at = datetime('now')
		WHERE id = ? AND user_id = ?`

	res, err := s.db.ExecContext(ctx, query, docrootSubpath, boolToInt(maintenanceMode), domainID, userID)
	if err != nil {
		return Domain{}, fmt.Errorf("update settings for domain %d: %w", domainID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return Domain{}, fmt.Errorf("rows affected updating settings for domain %d: %w", domainID, err)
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

func (s *Store) GetUserDatabaseByID(ctx context.Context, userID, dbID int64) (ClientDatabase, error) {
	const query = `
		SELECT id, user_id, db_name, db_user, created_at
		FROM client_databases
		WHERE id = ? AND user_id = ?`

	var d ClientDatabase
	err := s.db.QueryRowContext(ctx, query, dbID, userID).Scan(
		&d.ID, &d.UserID, &d.DBName, &d.DBUser, &d.CreatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return ClientDatabase{}, ErrNotFound
	}
	if err != nil {
		return ClientDatabase{}, fmt.Errorf("query database %d for user %d: %w", dbID, userID, err)
	}
	return d, nil
}

func (s *Store) DatabaseExists(ctx context.Context, dbName string) (bool, error) {
	var exists int
	if err := s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM client_databases WHERE db_name = ? OR db_user = ?)`, dbName, dbName).Scan(&exists); err != nil {
		return false, fmt.Errorf("check database existence %q: %w", dbName, err)
	}
	return exists == 1, nil
}

func (s *Store) CreateDatabase(ctx context.Context, userID int64, dbName, dbUser string) (ClientDatabase, error) {
	const query = `
		INSERT INTO client_databases (user_id, db_name, db_user)
		VALUES (?, ?, ?)`

	res, err := s.db.ExecContext(ctx, query, userID, dbName, dbUser)
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed: client_databases.") {
			return ClientDatabase{}, ErrDatabaseTaken
		}
		return ClientDatabase{}, fmt.Errorf("insert database %q: %w", dbName, err)
	}

	id, err := res.LastInsertId()
	if err != nil {
		return ClientDatabase{}, fmt.Errorf("last insert id for database: %w", err)
	}
	return s.GetUserDatabaseByID(ctx, userID, id)
}

func (s *Store) DeleteDatabase(ctx context.Context, userID, dbID int64) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM client_databases WHERE id = ? AND user_id = ?`, dbID, userID)
	if err != nil {
		return fmt.Errorf("delete database %d: %w", dbID, err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("rows affected deleting database %d: %w", dbID, err)
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}
