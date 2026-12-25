package store

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"hostpanel/internal/config"

	"golang.org/x/crypto/bcrypt"
)

func openTestStore(t *testing.T) *Store {
	t.Helper()
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "test.db")
	st, err := Open(ctx, dbPath)
	if err != nil {
		t.Fatalf("Open() error = %v", err)
	}
	t.Cleanup(func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("Close() error = %v", closeErr)
		}
	})
	return st
}

func testConfig() config.Config {
	return config.Config{
		AppEnv:        config.EnvDev,
		AdminName:     "Administrator",
		AdminUsername: "admin",
		AdminEmail:    "admin@example.my.id",
		AdminPassword: "ChangeMeAdmin123!",
	}
}

func TestOpenPragmas(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)

	var fk int
	if err := st.DB().QueryRowContext(ctx, `PRAGMA foreign_keys;`).Scan(&fk); err != nil {
		t.Fatalf("PRAGMA foreign_keys error = %v", err)
	}
	if fk != 1 {
		t.Errorf("foreign_keys = %d, want 1", fk)
	}

	var journal string
	if err := st.DB().QueryRowContext(ctx, `PRAGMA journal_mode;`).Scan(&journal); err != nil {
		t.Fatalf("PRAGMA journal_mode error = %v", err)
	}
	if strings.ToLower(journal) != "wal" {
		t.Errorf("journal_mode = %q, want wal", journal)
	}
}

func TestMigrateAndIdempotency(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("first Migrate() error = %v", err)
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}

	tables := []string{"plans", "users", "auth_tokens", "domains", "client_databases", "audit_logs", "settings", "invoices"}
	for _, table := range tables {
		var name string
		err := st.DB().QueryRowContext(ctx,
			`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, table,
		).Scan(&name)
		if err != nil {
			t.Fatalf("table %q not found: %v", table, err)
		}
	}

	var uv int
	if err := st.DB().QueryRowContext(ctx, `PRAGMA user_version;`).Scan(&uv); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if uv != 13 {
		t.Fatalf("user_version = %d, want 13", uv)
	}
}

func TestMigrateV1ToV2PreservesDataAndConstraints(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)

	// Bootstrap a v1 schema with existing admin, active, and pending users.
	v1Schema := `
		CREATE TABLE plans (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			price_idr INTEGER NOT NULL DEFAULT 0,
			max_domains INTEGER NOT NULL DEFAULT 2,
			max_databases INTEGER NOT NULL DEFAULT 2,
			disk_quota_mb INTEGER NOT NULL DEFAULT 150,
			max_upload_mb INTEGER NOT NULL DEFAULT 30,
			is_active INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		);
		CREATE TABLE users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			username TEXT NOT NULL UNIQUE,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT NOT NULL,
			role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
			status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended')),
			plan_id INTEGER REFERENCES plans(id) ON DELETE RESTRICT,
			token_version INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		);
		INSERT INTO plans (name) VALUES ('Starter');
		INSERT INTO users (name, username, email, password_hash, role, status, plan_id) VALUES
			('Admin', 'admin', 'admin@example.test', 'hash-a', 'admin', 'active', NULL),
			('Active User', 'active1', 'active@example.test', 'hash-b', 'user', 'active', 1),
			('Pending User', 'pending1', 'pending@example.test', 'hash-c', 'user', 'pending', 1);
		PRAGMA user_version = 1;
	`
	if _, err := st.DB().ExecContext(ctx, v1Schema); err != nil {
		t.Fatalf("seed v1 schema: %v", err)
	}

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() v1->v2 error = %v", err)
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}

	adminUser, err := st.GetUserByEmail(ctx, "admin@example.test")
	if err != nil || !adminUser.EmailVerified || !adminUser.HasPassword {
		t.Fatalf("unexpected migrated admin: %+v err=%v", adminUser, err)
	}
	activeUser, err := st.GetUserByEmail(ctx, "active@example.test")
	if err != nil || !activeUser.EmailVerified || activeUser.Username != "active1" {
		t.Fatalf("unexpected migrated active user: %+v err=%v", activeUser, err)
	}
	pendingUser, err := st.GetUserByEmail(ctx, "pending@example.test")
	if err != nil || pendingUser.EmailVerified || pendingUser.Status != UserStatusPending {
		t.Fatalf("unexpected migrated pending user: %+v err=%v", pendingUser, err)
	}

	// Google-only onboarding user with NULL username and NULL password_hash is allowed.
	gUser, err := st.CreateGoogleUser(ctx, "Google User", "google@example.test", "sub-123")
	if err != nil {
		t.Fatalf("CreateGoogleUser() error = %v", err)
	}
	if gUser.Status != UserStatusOnboarding || gUser.Username != "" || gUser.HasPassword || !gUser.GoogleLinked || !gUser.EmailVerified {
		t.Fatalf("unexpected google user: %+v", gUser)
	}

	// Empty email must not match NULL username rows.
	if _, err := st.GetUserByEmail(ctx, ""); err == nil {
		t.Fatalf("expected ErrNotFound for empty email")
	}
}

func TestSeedAndIdempotency(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() error = %v", err)
	}

	cfg := testConfig()
	if err := st.Seed(ctx, cfg); err != nil {
		t.Fatalf("first Seed() error = %v", err)
	}

	var planCount int
	if err := st.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM plans`).Scan(&planCount); err != nil {
		t.Fatalf("count plans error = %v", err)
	}
	if planCount != 2 {
		t.Fatalf("planCount = %d, want 2", planCount)
	}

	rows, err := st.DB().QueryContext(ctx, `SELECT name, price_idr, max_domains, max_databases, disk_quota_mb, max_upload_mb FROM plans ORDER BY id`)
	if err != nil {
		t.Fatalf("query plans error = %v", err)
	}
	defer func() {
		if closeErr := rows.Close(); closeErr != nil {
			t.Errorf("rows.Close() error = %v", closeErr)
		}
	}()

	type seededPlan struct {
		name         string
		priceIDR     int
		maxDomains   int
		maxDatabases int
		diskQuotaMB  int
		maxUploadMB  int
	}
	var gotPlans []seededPlan
	var gotNames []string
	for rows.Next() {
		var p seededPlan
		if err := rows.Scan(&p.name, &p.priceIDR, &p.maxDomains, &p.maxDatabases, &p.diskQuotaMB, &p.maxUploadMB); err != nil {
			t.Fatalf("scan plan error = %v", err)
		}
		if p.maxUploadMB < 1 || p.maxUploadMB > 95 {
			t.Errorf("plan %q max_upload_mb = %d, want 1..95", p.name, p.maxUploadMB)
		}
		gotPlans = append(gotPlans, p)
		gotNames = append(gotNames, p.name)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("rows.Err() = %v", err)
	}
	if strings.Join(gotNames, ",") != "Starter Mahasiswa,Bisnis UMKM" {
		t.Errorf("plan names = %v, want [Starter Mahasiswa Bisnis UMKM]", gotNames)
	}
	wantPlans := []seededPlan{
		{name: "Starter Mahasiswa", priceIDR: 20000, maxDomains: 1, maxDatabases: 2, diskQuotaMB: 1024, maxUploadMB: 64},
		{name: "Bisnis UMKM", priceIDR: 45000, maxDomains: 3, maxDatabases: 5, diskQuotaMB: 5120, maxUploadMB: 64},
	}
	for i, want := range wantPlans {
		if gotPlans[i] != want {
			t.Errorf("plan[%d] = %+v, want %+v", i, gotPlans[i], want)
		}
	}

	var (
		adminID         int64
		username        string
		role            string
		status          string
		tokenVersion    int
		planID          sql.NullInt64
		passwordHash    string
		emailVerifiedAt sql.NullString
	)
	err = st.DB().QueryRowContext(ctx,
		`SELECT id, username, role, status, token_version, plan_id, password_hash, email_verified_at FROM users WHERE role = 'admin'`,
	).Scan(&adminID, &username, &role, &status, &tokenVersion, &planID, &passwordHash, &emailVerifiedAt)
	if err != nil {
		t.Fatalf("query admin error = %v", err)
	}
	if username != "admin" || role != "admin" || status != "active" || tokenVersion != 1 || planID.Valid || !emailVerifiedAt.Valid {
		t.Errorf("unexpected admin row: username=%q role=%q status=%q tokenVersion=%d planID=%v emailVerifiedAt=%v",
			username, role, status, tokenVersion, planID, emailVerifiedAt)
	}
	if err := bcrypt.CompareHashAndPassword([]byte(passwordHash), []byte(cfg.AdminPassword)); err != nil {
		t.Errorf("bcrypt.CompareHashAndPassword() error = %v", err)
	}
	cost, err := bcrypt.Cost([]byte(passwordHash))
	if err != nil || cost != 12 {
		t.Errorf("bcrypt cost = %d (err=%v), want 12", cost, err)
	}

	// Second Seed() must be a no-op.
	if err := st.Seed(ctx, cfg); err != nil {
		t.Fatalf("second Seed() error = %v", err)
	}
	var adminCount int
	if err := st.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM users WHERE role = 'admin'`).Scan(&adminCount); err != nil {
		t.Fatalf("count admins error = %v", err)
	}
	if adminCount != 1 {
		t.Errorf("adminCount = %d, want 1", adminCount)
	}
	var adminID2 int64
	var hash2 string
	if err := st.DB().QueryRowContext(ctx, `SELECT id, password_hash FROM users WHERE role = 'admin'`).Scan(&adminID2, &hash2); err != nil {
		t.Fatalf("re-query admin error = %v", err)
	}
	if adminID2 != adminID || hash2 != passwordHash {
		t.Errorf("admin modified on second seed")
	}
}

func TestSeedPreservesExistingPlansAndAdmin(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() error = %v", err)
	}

	if _, err := st.DB().ExecContext(ctx,
		`INSERT INTO plans (name, price_idr, max_domains, max_databases, disk_quota_mb, max_upload_mb, is_active) VALUES ('Custom', 1000, 1, 1, 50, 10, 1)`,
	); err != nil {
		t.Fatalf("insert custom plan error = %v", err)
	}
	if _, err := st.DB().ExecContext(ctx,
		`INSERT INTO users (name, username, email, password_hash, role, status) VALUES ('Other Admin', 'bossadmin', 'boss@example.test', 'hash', 'admin', 'active')`,
	); err != nil {
		t.Fatalf("insert custom admin error = %v", err)
	}

	if err := st.Seed(ctx, testConfig()); err != nil {
		t.Fatalf("Seed() error = %v", err)
	}

	var planCount, adminCount int
	if err := st.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM plans`).Scan(&planCount); err != nil {
		t.Fatalf("count plans error = %v", err)
	}
	if err := st.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM users WHERE role = 'admin'`).Scan(&adminCount); err != nil {
		t.Fatalf("count admins error = %v", err)
	}
	if planCount != 1 || adminCount != 1 {
		t.Errorf("got planCount=%d adminCount=%d, want 1 and 1", planCount, adminCount)
	}
}

func TestSQLiteConstraints(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() error = %v", err)
	}

	// max_upload_mb boundaries: 0 and 96 fail; 1 and 95 succeed.
	if _, err := st.DB().ExecContext(ctx,
		`INSERT INTO plans (name, max_upload_mb) VALUES ('TooSmall', 0)`,
	); err == nil {
		t.Errorf("expected CHECK failure for max_upload_mb = 0")
	}
	if _, err := st.DB().ExecContext(ctx,
		`INSERT INTO plans (name, max_upload_mb) VALUES ('TooBig', 96)`,
	); err == nil {
		t.Errorf("expected CHECK failure for max_upload_mb = 96")
	}
	if _, err := st.DB().ExecContext(ctx,
		`INSERT INTO plans (name, max_upload_mb) VALUES ('MinOK', 1), ('MaxOK', 95)`,
	); err != nil {
		t.Fatalf("expected boundary max_upload_mb 1 and 95 to succeed: %v", err)
	}

	invalidPlans := []string{
		`INSERT INTO plans (name, price_idr) VALUES ('NegPrice', -1)`,
		`INSERT INTO plans (name, max_domains) VALUES ('ZeroDomains', 0)`,
		`INSERT INTO plans (name, max_databases) VALUES ('ZeroDB', 0)`,
		`INSERT INTO plans (name, disk_quota_mb) VALUES ('TinyDisk', 9)`,
		`INSERT INTO plans (name, is_active) VALUES ('BadActive', 2)`,
	}
	for _, q := range invalidPlans {
		if _, err := st.DB().ExecContext(ctx, q); err == nil {
			t.Errorf("expected CHECK constraint failure for %s", q)
		}
	}

	// User constraints & token_version default.
	var planID int64
	if err := st.DB().QueryRowContext(ctx, `SELECT id FROM plans WHERE name = 'MinOK'`).Scan(&planID); err != nil {
		t.Fatalf("select plan id error = %v", err)
	}

	if _, err := st.DB().ExecContext(ctx,
		`INSERT INTO users (name, username, email, password_hash, role, status, plan_id) VALUES ('Alice', 'alice', 'alice@example.test', 'hash', 'user', 'active', ?)`,
		planID,
	); err != nil {
		t.Fatalf("insert user error = %v", err)
	}

	var aliceID int64
	var tokenVersion int
	if err := st.DB().QueryRowContext(ctx,
		`SELECT id, token_version FROM users WHERE username = 'alice'`,
	).Scan(&aliceID, &tokenVersion); err != nil {
		t.Fatalf("select alice error = %v", err)
	}
	if tokenVersion != 1 {
		t.Errorf("default token_version = %d, want 1", tokenVersion)
	}

	invalidUsers := []string{
		`INSERT INTO users (name, username, email, password_hash, role) VALUES ('BadRole', 'badrole', 'badrole@example.test', 'h', 'superadmin')`,
		`INSERT INTO users (name, username, email, password_hash, status) VALUES ('BadStatus', 'badstatus', 'badstatus@example.test', 'h', 'deleted')`,
		`INSERT INTO users (name, username, email, password_hash) VALUES ('DupUser', 'alice', 'unique@example.test', 'h')`,
		`INSERT INTO users (name, username, email, password_hash) VALUES ('DupEmail', 'uniqueuser', 'alice@example.test', 'h')`,
	}
	for _, q := range invalidUsers {
		if _, err := st.DB().ExecContext(ctx, q); err == nil {
			t.Errorf("expected constraint failure for %s", q)
		}
	}

	// ON DELETE RESTRICT on plans referenced by users.
	if _, err := st.DB().ExecContext(ctx, `DELETE FROM plans WHERE id = ?`, planID); err == nil {
		t.Errorf("expected ON DELETE RESTRICT error when deleting referenced plan")
	}

	// ON DELETE CASCADE on domains & client_databases, ON DELETE SET NULL on audit_logs.
	if _, err := st.DB().ExecContext(ctx,
		`INSERT INTO domains (user_id, subdomain, php_version) VALUES (?, 'aliceapp', '8.3')`, aliceID,
	); err != nil {
		t.Fatalf("insert domain error = %v", err)
	}
	if _, err := st.DB().ExecContext(ctx,
		`INSERT INTO client_databases (user_id, db_name, db_user) VALUES (?, 'alice_app', 'alice_app')`, aliceID,
	); err != nil {
		t.Fatalf("insert client_database error = %v", err)
	}
	if _, err := st.DB().ExecContext(ctx,
		`INSERT INTO audit_logs (actor_user_id, action, target_type, target_id) VALUES (?, 'CREATE_DOMAIN', 'domain', 'aliceapp')`, aliceID,
	); err != nil {
		t.Fatalf("insert audit_log error = %v", err)
	}

	if _, err := st.DB().ExecContext(ctx, `DELETE FROM users WHERE id = ?`, aliceID); err != nil {
		t.Fatalf("delete user error = %v", err)
	}

	var domainCount, dbCount int
	if err := st.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM domains WHERE user_id = ?`, aliceID).Scan(&domainCount); err != nil {
		t.Fatalf("count domains error = %v", err)
	}
	if err := st.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM client_databases WHERE user_id = ?`, aliceID).Scan(&dbCount); err != nil {
		t.Fatalf("count client_databases error = %v", err)
	}
	if domainCount != 0 || dbCount != 0 {
		t.Errorf("expected cascade delete, got domains=%d client_databases=%d", domainCount, dbCount)
	}

	var actorID sql.NullInt64
	if err := st.DB().QueryRowContext(ctx, `SELECT actor_user_id FROM audit_logs WHERE target_id = 'aliceapp'`).Scan(&actorID); err != nil {
		t.Fatalf("select audit_log error = %v", err)
	}
	if actorID.Valid {
		t.Errorf("expected actor_user_id to be NULL after user delete, got %d", actorID.Int64)
	}
}

func TestMigrateV2ToV3AuditLogsAndIndexes(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dbPath := filepath.Join(t.TempDir(), "v2.db")

	st, err := Open(ctx, dbPath)
	if err != nil {
		t.Fatalf("Open() error = %v", err)
	}
	defer func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("Close() error = %v", closeErr)
		}
	}()

	v2Schema := []string{
		`CREATE TABLE plans (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, price_idr INTEGER NOT NULL DEFAULT 0, max_domains INTEGER NOT NULL, max_databases INTEGER NOT NULL, disk_quota_mb INTEGER NOT NULL, max_upload_mb INTEGER NOT NULL, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
		`CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, username TEXT UNIQUE, email TEXT NOT NULL UNIQUE, password_hash TEXT, google_sub TEXT UNIQUE, email_verified_at TEXT, role TEXT NOT NULL DEFAULT 'user', status TEXT NOT NULL DEFAULT 'active', plan_id INTEGER REFERENCES plans(id), token_version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
		`CREATE TABLE audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, action TEXT NOT NULL, target_type TEXT NOT NULL, target_id TEXT NOT NULL, details TEXT NOT NULL DEFAULT '', ip_address TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
		`INSERT INTO plans (name, max_domains, max_databases, disk_quota_mb, max_upload_mb) VALUES ('Starter', 2, 2, 512, 64)`,
		`INSERT INTO users (name, username, email, role, status, plan_id) VALUES ('Admin', 'admin', 'admin@example.test', 'admin', 'active', 1)`,
		`INSERT INTO users (name, username, email, role, status, plan_id) VALUES ('Alice', 'alice01', 'alice@example.test', 'user', 'active', 1)`,
		`INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, details, ip_address) VALUES (1, 'user.approve', 'user', '2', 'username=alice01', '203.0.113.5')`,
		`PRAGMA user_version = 2`,
	}
	for _, stmt := range v2Schema {
		if _, err := st.DB().ExecContext(ctx, stmt); err != nil {
			t.Fatalf("seed v2 stmt error = %v", err)
		}
	}

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() v2->v3 error = %v", err)
	}

	var version int
	if err := st.DB().QueryRowContext(ctx, `PRAGMA user_version`).Scan(&version); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if version != 13 {
		t.Fatalf("user_version = %d, want 13", version)
	}

	var targetUserID sql.NullInt64
	var details string
	if err := st.DB().QueryRowContext(ctx, `SELECT target_user_id, details FROM audit_logs WHERE action = 'user.approve'`).Scan(&targetUserID, &details); err != nil {
		t.Fatalf("select migrated audit_log: %v", err)
	}
	if !targetUserID.Valid || targetUserID.Int64 != 2 || details != "username=alice01" {
		t.Fatalf("expected backfilled target_user_id=2 and preserved details, got %+v %q", targetUserID, details)
	}

	for _, idx := range []string{
		"idx_audit_logs_created_at",
		"idx_audit_logs_target_user_created",
		"idx_audit_logs_actor_user_created",
		"idx_audit_logs_action_created",
	} {
		var name string
		if err := st.DB().QueryRowContext(ctx, `SELECT name FROM sqlite_master WHERE type='index' AND name=?`, idx).Scan(&name); err != nil {
			t.Fatalf("expected index %s to exist: %v", idx, err)
		}
	}
}

func TestPruneAuditLogsRetention(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() error = %v", err)
	}

	if _, err := st.PruneAuditLogs(ctx, 6); err == nil {
		t.Fatal("expected error for retentionDays < 7")
	}

	if _, err := st.DB().ExecContext(ctx, `INSERT INTO audit_logs (action, target_type, target_id, created_at) VALUES ('auth.login', 'user', '1', datetime('now', '-95 days'))`); err != nil {
		t.Fatalf("insert old audit log: %v", err)
	}
	if _, err := st.DB().ExecContext(ctx, `INSERT INTO audit_logs (action, target_type, target_id, created_at) VALUES ('auth.login', 'user', '1', datetime('now', '-5 days'))`); err != nil {
		t.Fatalf("insert recent audit log: %v", err)
	}

	deleted, err := st.PruneAuditLogs(ctx, 90)
	if err != nil {
		t.Fatalf("PruneAuditLogs() error = %v", err)
	}
	if deleted != 1 {
		t.Fatalf("deleted = %d, want 1", deleted)
	}

	var remaining int
	if err := st.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM audit_logs`).Scan(&remaining); err != nil {
		t.Fatalf("count remaining audit logs: %v", err)
	}
	if remaining != 1 {
		t.Fatalf("remaining = %d, want 1", remaining)
	}
}

func TestListAuditLogsFilteredAdminIncludesServiceActions(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() error = %v", err)
	}

	if err := st.InsertAuditLog(ctx, AuditLogWrite{
		Action:     "service.reload",
		TargetType: "service",
		TargetID:   "apache2",
		Details:    "outcome=ok state=active",
	}); err != nil {
		t.Fatalf("insert service.reload: %v", err)
	}
	if err := st.InsertAuditLog(ctx, AuditLogWrite{
		Action:     "service.restart",
		TargetType: "service",
		TargetID:   "php8.3-fpm",
		Details:    "outcome=ok state=active",
	}); err != nil {
		t.Fatalf("insert service.restart: %v", err)
	}
	if err := st.InsertAuditLog(ctx, AuditLogWrite{
		Action:     "domain.create",
		TargetType: "domain",
		TargetID:   "app1",
	}); err != nil {
		t.Fatalf("insert domain.create: %v", err)
	}

	logs, total, err := st.ListAuditLogsFiltered(ctx, AuditLogFilter{
		Category: "admin",
		Limit:    20,
	})
	if err != nil {
		t.Fatalf("ListAuditLogsFiltered(admin) error = %v", err)
	}
	if total != 2 || len(logs) != 2 {
		t.Fatalf("expected 2 admin audit logs, got total=%d len=%d", total, len(logs))
	}
	for _, entry := range logs {
		if entry.Category != "admin" {
			t.Fatalf("expected category admin for %q, got %q", entry.Action, entry.Category)
		}
	}
}

func TestMigrateV3ToV4PreservesDataAndIdempotency(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)

	v3Schema := []string{
		`CREATE TABLE plans (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			price_idr INTEGER NOT NULL DEFAULT 20000,
			max_domains INTEGER NOT NULL DEFAULT 2,
			max_databases INTEGER NOT NULL DEFAULT 2,
			disk_quota_mb INTEGER NOT NULL DEFAULT 150,
			max_upload_mb INTEGER NOT NULL DEFAULT 30,
			is_active INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE TABLE users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			username TEXT UNIQUE,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT,
			google_sub TEXT UNIQUE,
			email_verified_at TEXT,
			role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
			status TEXT NOT NULL DEFAULT 'onboarding' CHECK (status IN ('onboarding', 'pending', 'active', 'suspended')),
			plan_id INTEGER REFERENCES plans(id) ON DELETE RESTRICT,
			token_version INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE TABLE audit_logs (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
			target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
			action TEXT NOT NULL,
			target_type TEXT NOT NULL,
			target_id TEXT NOT NULL,
			details TEXT NOT NULL DEFAULT '',
			ip_address TEXT NOT NULL DEFAULT '',
			created_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`INSERT INTO plans (name, price_idr) VALUES ('Starter', 20000)`,
		`INSERT INTO users (name, username, email, role, status, plan_id) VALUES ('Alice', 'hp12345', 'alice@example.test', 'user', 'active', 1)`,
		`PRAGMA user_version = 3`,
	}
	for _, stmt := range v3Schema {
		if _, err := st.DB().ExecContext(ctx, stmt); err != nil {
			t.Fatalf("seed v3 stmt error = %v", err)
		}
	}

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() v3->v4 error = %v", err)
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}

	var version int
	if err := st.DB().QueryRowContext(ctx, `PRAGMA user_version`).Scan(&version); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if version != 13 {
		t.Fatalf("user_version = %d, want 13", version)
	}

	u, err := st.GetUserByEmail(ctx, "alice@example.test")
	if err != nil {
		t.Fatalf("GetUserByEmail() after v4 migration error = %v", err)
	}
	if u.Username != "hp12345" || u.ExpiresAt != nil || u.SuspendReason != nil {
		t.Fatalf("unexpected migrated user: %+v", u)
	}

	for _, idx := range []string{"idx_invoices_user_created", "idx_invoices_status_created"} {
		var name string
		if err := st.DB().QueryRowContext(ctx, `SELECT name FROM sqlite_master WHERE type='index' AND name=?`, idx).Scan(&name); err != nil {
			t.Fatalf("expected index %s to exist: %v", idx, err)
		}
	}
}

func TestInvoicesConstraintsAndSuspendReasonCheck(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() error = %v", err)
	}
	if err := st.Seed(ctx, testConfig()); err != nil {
		t.Fatalf("Seed() error = %v", err)
	}

	plans, err := st.ListActivePlans(ctx)
	if err != nil || len(plans) == 0 {
		t.Fatalf("ListActivePlans() len=%d err=%v", len(plans), err)
	}
	planID := plans[0].ID

	user, err := st.CreateOnboardingUser(ctx, "Budi", "budi@example.test", "hash")
	if err != nil {
		t.Fatalf("CreateOnboardingUser() error = %v", err)
	}

	// Invalid suspend_reason must be rejected by CHECK constraint.
	if _, err := st.DB().ExecContext(ctx,
		`UPDATE users SET status = 'suspended', suspend_reason = 'other' WHERE id = ?`, user.ID,
	); err == nil {
		t.Fatal("expected CHECK failure for invalid suspend_reason")
	}

	// Invalid months, amount_idr <= 0, type, status must be rejected.
	invalidInserts := []string{
		`INSERT INTO invoices (invoice_number, user_id, plan_id, type, months, amount_idr) VALUES ('INV-2612-10001', 2, 1, 'registration', 2, 20000)`,
		`INSERT INTO invoices (invoice_number, user_id, plan_id, type, months, amount_idr) VALUES ('INV-2612-10002', 2, 1, 'registration', 1, 0)`,
		`INSERT INTO invoices (invoice_number, user_id, plan_id, type, months, amount_idr) VALUES ('INV-2612-10003', 2, 1, 'invalid', 1, 20000)`,
		`INSERT INTO invoices (invoice_number, user_id, plan_id, type, months, amount_idr, status) VALUES ('INV-2612-10004', 2, 1, 'registration', 1, 20000, 'invalid')`,
	}
	for i, q := range invalidInserts {
		if _, execErr := st.DB().ExecContext(ctx, q); execErr == nil {
			t.Fatalf("invalid insert #%d unexpectedly succeeded", i)
		}
	}

	// Valid invoice + duplicate invoice_number check.
	inv, err := st.CreateInvoice(ctx, InvoiceCreate{
		InvoiceNumber: "INV-2612-10001",
		UserID:        user.ID,
		PlanID:        planID,
		Type:          InvoiceTypeRegistration,
		Months:        3,
		AmountIDR:     60000,
	})
	if err != nil {
		t.Fatalf("CreateInvoice() error = %v", err)
	}
	if inv.Status != InvoiceStatusUnpaid || inv.Months != 3 {
		t.Fatalf("unexpected invoice: %+v", inv)
	}

	if _, err := st.DB().ExecContext(ctx,
		`INSERT INTO invoices (invoice_number, user_id, plan_id, type, months, amount_idr) VALUES (?, ?, ?, 'renewal', 1, 20000)`,
		inv.InvoiceNumber, user.ID, planID,
	); err == nil {
		t.Fatal("expected UNIQUE constraint error for duplicate invoice_number")
	}
}

func TestMigrateV4ToV5PreservesDataAndConstraints(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)

	v4Schema := []string{
		`CREATE TABLE plans (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			price_idr INTEGER NOT NULL DEFAULT 20000,
			max_domains INTEGER NOT NULL DEFAULT 2,
			max_databases INTEGER NOT NULL DEFAULT 2,
			disk_quota_mb INTEGER NOT NULL DEFAULT 150,
			max_upload_mb INTEGER NOT NULL DEFAULT 30,
			is_active INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE TABLE users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			username TEXT UNIQUE,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT,
			google_sub TEXT UNIQUE,
			email_verified_at TEXT,
			role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
			status TEXT NOT NULL DEFAULT 'onboarding' CHECK (status IN ('onboarding', 'pending', 'active', 'suspended')),
			plan_id INTEGER REFERENCES plans(id) ON DELETE RESTRICT,
			token_version INTEGER NOT NULL DEFAULT 1,
			expires_at TEXT,
			expiry_reminded_at TEXT,
			suspend_reason TEXT CHECK (suspend_reason IN ('billing', 'admin')),
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE TABLE domains (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			subdomain TEXT NOT NULL UNIQUE,
			php_version TEXT NOT NULL DEFAULT '8.3',
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`INSERT INTO plans (name, price_idr) VALUES ('Starter', 20000)`,
		`INSERT INTO users (name, username, email, role, status, plan_id) VALUES ('Alice', 'hp12345', 'alice@example.test', 'user', 'active', 1)`,
		`INSERT INTO domains (user_id, subdomain, php_version) VALUES (1, 'app1', '8.3')`,
		`PRAGMA user_version = 4`,
	}
	for _, stmt := range v4Schema {
		if _, err := st.DB().ExecContext(ctx, stmt); err != nil {
			t.Fatalf("seed v4 stmt error = %v", err)
		}
	}

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() v4->v5 error = %v", err)
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}

	var uv int
	if err := st.DB().QueryRowContext(ctx, `PRAGMA user_version`).Scan(&uv); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if uv != 13 {
		t.Fatalf("user_version = %d, want 13", uv)
	}

	u, err := st.GetUserByEmail(ctx, "alice@example.test")
	if err != nil {
		t.Fatalf("GetUserByEmail() error = %v", err)
	}
	if u.PHPDisplayErrors || u.PHPMemoryLimitMB != 128 || u.PHPMaxExecutionTime != 30 {
		t.Fatalf("unexpected default php options on migrated user: %+v", u)
	}

	dom, err := st.GetUserDomainByID(ctx, u.ID, 1)
	if err != nil {
		t.Fatalf("GetUserDomainByID() error = %v", err)
	}
	if dom.DocrootSubpath != "" || dom.MaintenanceMode {
		t.Fatalf("unexpected default domain settings on migrated domain: %+v", dom)
	}

	// CHECK constraints reject invalid values.
	invalidUpdates := []string{
		`UPDATE users SET php_memory_limit_mb = 512 WHERE id = 1`,
		`UPDATE users SET php_max_execution_time = 90 WHERE id = 1`,
		`UPDATE users SET php_display_errors = 2 WHERE id = 1`,
		`UPDATE domains SET maintenance_mode = 2 WHERE id = 1`,
	}
	for _, q := range invalidUpdates {
		if _, execErr := st.DB().ExecContext(ctx, q); execErr == nil {
			t.Fatalf("expected CHECK failure for %q", q)
		}
	}

	// Update helpers persist and enforce ownership.
	updatedUser, err := st.UpdateUserPHPOptions(ctx, u.ID, true, 256, 60)
	if err != nil {
		t.Fatalf("UpdateUserPHPOptions() error = %v", err)
	}
	if !updatedUser.PHPDisplayErrors || updatedUser.PHPMemoryLimitMB != 256 || updatedUser.PHPMaxExecutionTime != 60 {
		t.Fatalf("unexpected updated user php options: %+v", updatedUser)
	}

	if _, err := st.UpdateDomainSettings(ctx, u.ID+99, dom.ID, "public", true); err != ErrNotFound {
		t.Fatalf("cross-user UpdateDomainSettings err = %v, want ErrNotFound", err)
	}
	updatedDom, err := st.UpdateDomainSettings(ctx, u.ID, dom.ID, "public", true)
	if err != nil {
		t.Fatalf("UpdateDomainSettings() error = %v", err)
	}
	if updatedDom.DocrootSubpath != "public" || !updatedDom.MaintenanceMode {
		t.Fatalf("unexpected updated domain settings: %+v", updatedDom)
	}
}

func TestMigrateV5ToV6AndClientBackupsCRUD(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)

	v5Stmts := []string{
		`CREATE TABLE plans (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			price_idr INTEGER NOT NULL DEFAULT 20000,
			max_domains INTEGER NOT NULL DEFAULT 2,
			max_databases INTEGER NOT NULL DEFAULT 2,
			disk_quota_mb INTEGER NOT NULL DEFAULT 150,
			max_upload_mb INTEGER NOT NULL DEFAULT 30,
			is_active INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE TABLE users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			username TEXT UNIQUE,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT,
			google_sub TEXT UNIQUE,
			email_verified_at TEXT,
			role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
			status TEXT NOT NULL DEFAULT 'onboarding' CHECK (status IN ('onboarding', 'pending', 'active', 'suspended')),
			plan_id INTEGER REFERENCES plans(id) ON DELETE RESTRICT,
			token_version INTEGER NOT NULL DEFAULT 1,
			expires_at TEXT,
			expiry_reminded_at TEXT,
			suspend_reason TEXT CHECK (suspend_reason IN ('billing', 'admin')),
			php_display_errors INTEGER NOT NULL DEFAULT 0 CHECK (php_display_errors IN (0, 1)),
			php_memory_limit_mb INTEGER NOT NULL DEFAULT 128 CHECK (php_memory_limit_mb IN (64, 128, 256)),
			php_max_execution_time INTEGER NOT NULL DEFAULT 30 CHECK (php_max_execution_time IN (30, 60, 120)),
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`INSERT INTO plans (name, price_idr) VALUES ('Starter', 20000)`,
		`INSERT INTO users (name, username, email, role, status, plan_id) VALUES
			('Alice', 'hp10001', 'alice@example.test', 'user', 'active', 1),
			('Bob', 'hp10002', 'bob@example.test', 'user', 'active', 1)`,
		`PRAGMA user_version = 5`,
	}
	for _, stmt := range v5Stmts {
		if _, err := st.DB().ExecContext(ctx, stmt); err != nil {
			t.Fatalf("seed v5 stmt error = %v", err)
		}
	}

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() v5->v6 error = %v", err)
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}

	var uv int
	if err := st.DB().QueryRowContext(ctx, `PRAGMA user_version`).Scan(&uv); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if uv != 13 {
		t.Fatalf("user_version = %d, want 13", uv)
	}

	if _, err := st.DB().ExecContext(ctx,
		`INSERT INTO client_backups (user_id, filename, scope) VALUES (1, 'bad.zip', 'invalid')`,
	); err == nil {
		t.Fatal("expected CHECK constraint failure for invalid backup scope")
	}

	created, err := st.CreateClientBackup(ctx, ClientBackupCreate{
		UserID:        1,
		Filename:      "backup-hp10001-20261223-000000-abcdef.zip",
		Scope:         BackupScopeFull,
		SizeBytes:     2048,
		FilesCount:    5,
		DatabasesJSON: `["hp10001_app"]`,
		Note:          "before deploy",
	})
	if err != nil {
		t.Fatalf("CreateClientBackup() error = %v", err)
	}
	if len(created.Databases) != 1 || created.Databases[0] != "hp10001_app" {
		t.Fatalf("unexpected decoded databases: %+v", created.Databases)
	}

	if cnt, err := st.CountUserBackups(ctx, 1); err != nil || cnt != 1 {
		t.Fatalf("CountUserBackups(1) = %d (err=%v), want 1", cnt, err)
	}
	if _, err := st.GetUserBackupByID(ctx, 2, created.ID); err != ErrNotFound {
		t.Fatalf("cross-user GetUserBackupByID err = %v, want ErrNotFound", err)
	}
	if err := st.DeleteClientBackup(ctx, 2, created.ID); err != ErrNotFound {
		t.Fatalf("cross-user DeleteClientBackup err = %v, want ErrNotFound", err)
	}
	if err := st.DeleteClientBackup(ctx, 1, created.ID); err != nil {
		t.Fatalf("DeleteClientBackup() error = %v", err)
	}
	if cnt, err := st.CountUserBackups(ctx, 1); err != nil || cnt != 0 {
		t.Fatalf("CountUserBackups(1) after delete = %d (err=%v), want 0", cnt, err)
	}
}

func TestBackupToFileCreatesValidSQLiteCopy(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() error = %v", err)
	}
	if err := st.Seed(ctx, testConfig()); err != nil {
		t.Fatalf("Seed() error = %v", err)
	}

	dest := filepath.Join(t.TempDir(), "nested", "hostpanel-backup.db")
	if err := st.BackupToFile(ctx, dest); err != nil {
		t.Fatalf("BackupToFile() error = %v", err)
	}

	info, err := os.Stat(dest)
	if err != nil {
		t.Fatalf("stat backup file: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("backup file mode = %o, want 0600", info.Mode().Perm())
	}

	copyStore, err := Open(ctx, dest)
	if err != nil {
		t.Fatalf("open backup copy: %v", err)
	}
	defer func() {
		if closeErr := copyStore.Close(); closeErr != nil {
			t.Errorf("close copyStore: %v", closeErr)
		}
	}()
	plans, err := copyStore.ListActivePlans(ctx)
	if err != nil || len(plans) == 0 {
		t.Fatalf("expected seeded plans in backup copy, len=%d err=%v", len(plans), err)
	}

	if err := st.BackupToFile(ctx, dest); err == nil {
		t.Fatal("expected error when backup destination already exists")
	}
}

func TestMigrateV6ToV7AndTOTPLifecycle(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)

	v6Stmts := []string{
		`CREATE TABLE plans (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			price_idr INTEGER NOT NULL DEFAULT 20000,
			max_domains INTEGER NOT NULL DEFAULT 2,
			max_databases INTEGER NOT NULL DEFAULT 2,
			disk_quota_mb INTEGER NOT NULL DEFAULT 150,
			max_upload_mb INTEGER NOT NULL DEFAULT 30,
			is_active INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE TABLE users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			username TEXT UNIQUE,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT,
			google_sub TEXT UNIQUE,
			email_verified_at TEXT,
			role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
			status TEXT NOT NULL DEFAULT 'onboarding' CHECK (status IN ('onboarding', 'pending', 'active', 'suspended')),
			plan_id INTEGER REFERENCES plans(id) ON DELETE RESTRICT,
			token_version INTEGER NOT NULL DEFAULT 1,
			expires_at TEXT,
			expiry_reminded_at TEXT,
			suspend_reason TEXT CHECK (suspend_reason IN ('billing', 'admin')),
			php_display_errors INTEGER NOT NULL DEFAULT 0 CHECK (php_display_errors IN (0, 1)),
			php_memory_limit_mb INTEGER NOT NULL DEFAULT 128 CHECK (php_memory_limit_mb IN (64, 128, 256)),
			php_max_execution_time INTEGER NOT NULL DEFAULT 30 CHECK (php_max_execution_time IN (30, 60, 120)),
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`INSERT INTO users (name, username, email, role, status) VALUES ('Admin', 'admin', 'admin@example.test', 'admin', 'active')`,
		`PRAGMA user_version = 6`,
	}
	for _, stmt := range v6Stmts {
		if _, err := st.DB().ExecContext(ctx, stmt); err != nil {
			t.Fatalf("seed v6 stmt error = %v", err)
		}
	}

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() v6->v7 error = %v", err)
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}

	var uv int
	if err := st.DB().QueryRowContext(ctx, `PRAGMA user_version`).Scan(&uv); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if uv != 13 {
		t.Fatalf("user_version = %d, want 13", uv)
	}

	admin, err := st.GetUserByEmail(ctx, "admin@example.test")
	if err != nil {
		t.Fatalf("GetUserByEmail: %v", err)
	}
	if admin.TOTPEnabled || admin.TOTPSecretEnc != "" || admin.TOTPLastStep != 0 {
		t.Fatalf("unexpected default totp fields: %+v", admin)
	}

	if err := st.SetPendingTOTPSecret(ctx, admin.ID, "v1:pending"); err != nil {
		t.Fatalf("SetPendingTOTPSecret: %v", err)
	}
	enabled, err := st.EnableTOTP(ctx, admin.ID, "v1:pending", `["h1","h2"]`, 100)
	if err != nil {
		t.Fatalf("EnableTOTP: %v", err)
	}
	if !enabled.TOTPEnabled || enabled.TOTPLastStep != 100 {
		t.Fatalf("unexpected enabled user: %+v", enabled)
	}

	if ok, err := st.AdvanceTOTPLastStep(ctx, admin.ID, 100); err != nil || ok {
		t.Fatalf("replay AdvanceTOTPLastStep(100) = (%v, %v), want (false, nil)", ok, err)
	}
	if ok, err := st.AdvanceTOTPLastStep(ctx, admin.ID, 101); err != nil || !ok {
		t.Fatalf("AdvanceTOTPLastStep(101) = (%v, %v), want (true, nil)", ok, err)
	}

	if ok, err := st.UpdateTOTPRecoveryHashes(ctx, admin.ID, `["wrong"]`, `["h2"]`); err != nil || ok {
		t.Fatalf("mismatched UpdateTOTPRecoveryHashes = (%v, %v), want (false, nil)", ok, err)
	}
	if ok, err := st.UpdateTOTPRecoveryHashes(ctx, admin.ID, `["h1","h2"]`, `["h2"]`); err != nil || !ok {
		t.Fatalf("valid UpdateTOTPRecoveryHashes = (%v, %v), want (true, nil)", ok, err)
	}

	disabled, err := st.DisableTOTP(ctx, admin.ID)
	if err != nil {
		t.Fatalf("DisableTOTP: %v", err)
	}
	if disabled.TOTPEnabled || disabled.TOTPSecretEnc != "" || disabled.TOTPLastStep != 0 || disabled.TOTPRecoveryHashes != "[]" {
		t.Fatalf("unexpected disabled user: %+v", disabled)
	}
}

func TestMigrateV7ToV8AndGitHubConnection(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)

	v7Stmts := []string{
		`CREATE TABLE plans (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			price_idr INTEGER NOT NULL DEFAULT 20000,
			max_domains INTEGER NOT NULL DEFAULT 2,
			max_databases INTEGER NOT NULL DEFAULT 2,
			disk_quota_mb INTEGER NOT NULL DEFAULT 150,
			max_upload_mb INTEGER NOT NULL DEFAULT 30,
			is_active INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE TABLE users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			username TEXT UNIQUE,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT,
			google_sub TEXT UNIQUE,
			email_verified_at TEXT,
			role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
			status TEXT NOT NULL DEFAULT 'onboarding' CHECK (status IN ('onboarding', 'pending', 'active', 'suspended')),
			plan_id INTEGER REFERENCES plans(id) ON DELETE RESTRICT,
			token_version INTEGER NOT NULL DEFAULT 1,
			expires_at TEXT,
			expiry_reminded_at TEXT,
			suspend_reason TEXT CHECK (suspend_reason IN ('billing', 'admin')),
			php_display_errors INTEGER NOT NULL DEFAULT 0 CHECK (php_display_errors IN (0, 1)),
			php_memory_limit_mb INTEGER NOT NULL DEFAULT 128 CHECK (php_memory_limit_mb IN (64, 128, 256)),
			php_max_execution_time INTEGER NOT NULL DEFAULT 30 CHECK (php_max_execution_time IN (30, 60, 120)),
			totp_secret_enc TEXT NOT NULL DEFAULT '',
			totp_enabled INTEGER NOT NULL DEFAULT 0 CHECK (totp_enabled IN (0, 1)),
			totp_recovery_hashes TEXT NOT NULL DEFAULT '[]',
			totp_last_step INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`INSERT INTO users (name, username, email, role, status) VALUES
			('User One', 'userone', 'one@example.test', 'user', 'active'),
			('User Two', 'usertwo', 'two@example.test', 'user', 'active'),
			('User Three', 'userthree', 'three@example.test', 'user', 'active')`,
		`PRAGMA user_version = 7`,
	}
	for _, stmt := range v7Stmts {
		if _, err := st.DB().ExecContext(ctx, stmt); err != nil {
			t.Fatalf("seed v7 stmt error = %v", err)
		}
	}

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() v7->v8 error = %v", err)
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}

	var uv int
	if err := st.DB().QueryRowContext(ctx, `PRAGMA user_version`).Scan(&uv); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if uv != 13 {
		t.Fatalf("user_version = %d, want 13", uv)
	}

	u1, err := st.GetUserByEmail(ctx, "one@example.test")
	if err != nil {
		t.Fatalf("GetUserByEmail(one): %v", err)
	}
	u2, err := st.GetUserByEmail(ctx, "two@example.test")
	if err != nil {
		t.Fatalf("GetUserByEmail(two): %v", err)
	}

	// Empty string github_id values are permitted on multiple rows by partial unique index.
	if _, err := st.DB().ExecContext(ctx, `UPDATE users SET github_id = '' WHERE email IN ('two@example.test', 'three@example.test')`); err != nil {
		t.Fatalf("partial unique index rejected empty github_id values: %v", err)
	}

	updated, err := st.UpdateUserGitHubConnection(ctx, u1.ID, "123456", "octouser", "v1:enc", "read:user user:email repo")
	if err != nil {
		t.Fatalf("UpdateUserGitHubConnection: %v", err)
	}
	if !updated.GitHubConnected || updated.GitHubID != "123456" || updated.GitHubUsername != "octouser" || updated.GitHubTokenEnc != "v1:enc" || updated.GitHubConnectedAt == nil {
		t.Fatalf("unexpected updated github user: %+v", updated)
	}

	found, err := st.GetUserByGitHubID(ctx, "123456")
	if err != nil || found.ID != u1.ID {
		t.Fatalf("GetUserByGitHubID = (%+v, %v), want id=%d", found, err, u1.ID)
	}

	if _, err := st.UpdateUserGitHubConnection(ctx, u2.ID, "123456", "other", "v1:enc2", "repo"); err != ErrGitHubIDTaken {
		t.Fatalf("duplicate github_id err = %v, want ErrGitHubIDTaken", err)
	}

	cleared, err := st.ClearUserGitHubConnection(ctx, u1.ID)
	if err != nil {
		t.Fatalf("ClearUserGitHubConnection: %v", err)
	}
	if cleared.GitHubConnected || cleared.GitHubID != "" || cleared.GitHubUsername != "" || cleared.GitHubTokenEnc != "" || cleared.GitHubScope != "" || cleared.GitHubConnectedAt != nil {
		t.Fatalf("unexpected cleared github user: %+v", cleared)
	}
}

func TestUserGoogleConnectionLifecycle(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() error = %v", err)
	}

	u1, err := st.CreateOnboardingUser(ctx, "User One", "g1@example.test", "hash1")
	if err != nil {
		t.Fatalf("CreateOnboardingUser(u1): %v", err)
	}
	u2, err := st.CreateOnboardingUser(ctx, "User Two", "g2@example.test", "hash2")
	if err != nil {
		t.Fatalf("CreateOnboardingUser(u2): %v", err)
	}

	updated, err := st.UpdateUserGoogleConnection(ctx, u1.ID, "google-sub-1")
	if err != nil {
		t.Fatalf("UpdateUserGoogleConnection: %v", err)
	}
	if !updated.GoogleLinked || updated.GoogleSub != "google-sub-1" || !updated.EmailVerified {
		t.Fatalf("unexpected updated google user: %+v", updated)
	}

	if _, err := st.UpdateUserGoogleConnection(ctx, u2.ID, "google-sub-1"); err != ErrGoogleSubTaken {
		t.Fatalf("duplicate google_sub err = %v, want ErrGoogleSubTaken", err)
	}

	cleared, err := st.ClearUserGoogleConnection(ctx, u1.ID)
	if err != nil {
		t.Fatalf("ClearUserGoogleConnection: %v", err)
	}
	if cleared.GoogleLinked || cleared.GoogleSub != "" {
		t.Fatalf("unexpected cleared google user: %+v", cleared)
	}
}

func TestMigrateV8ToV9AndGitDeployLogsPruning(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st := openTestStore(t)

	// Seed a v8 database with one user and one domain.
	v8Stmts := []string{
		`CREATE TABLE plans (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			price_idr INTEGER NOT NULL DEFAULT 20000,
			max_domains INTEGER NOT NULL DEFAULT 2,
			max_databases INTEGER NOT NULL DEFAULT 2,
			disk_quota_mb INTEGER NOT NULL DEFAULT 150,
			max_upload_mb INTEGER NOT NULL DEFAULT 30,
			is_active INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE TABLE users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			username TEXT UNIQUE,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT,
			google_sub TEXT UNIQUE,
			github_id TEXT,
			github_username TEXT NOT NULL DEFAULT '',
			github_token_enc TEXT NOT NULL DEFAULT '',
			github_scope TEXT NOT NULL DEFAULT '',
			github_connected_at DATETIME,
			email_verified_at TEXT,
			role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
			status TEXT NOT NULL DEFAULT 'onboarding' CHECK (status IN ('onboarding', 'pending', 'active', 'suspended')),
			plan_id INTEGER REFERENCES plans(id) ON DELETE RESTRICT,
			token_version INTEGER NOT NULL DEFAULT 1,
			expires_at TEXT,
			expiry_reminded_at TEXT,
			suspend_reason TEXT CHECK (suspend_reason IN ('billing', 'admin')),
			php_display_errors INTEGER NOT NULL DEFAULT 0 CHECK (php_display_errors IN (0, 1)),
			php_memory_limit_mb INTEGER NOT NULL DEFAULT 128 CHECK (php_memory_limit_mb IN (64, 128, 256)),
			php_max_execution_time INTEGER NOT NULL DEFAULT 30 CHECK (php_max_execution_time IN (30, 60, 120)),
			totp_secret_enc TEXT NOT NULL DEFAULT '',
			totp_enabled INTEGER NOT NULL DEFAULT 0 CHECK (totp_enabled IN (0, 1)),
			totp_recovery_hashes TEXT NOT NULL DEFAULT '[]',
			totp_last_step INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE TABLE domains (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			subdomain TEXT NOT NULL UNIQUE,
			php_version TEXT NOT NULL DEFAULT '8.3',
			docroot_subpath TEXT NOT NULL DEFAULT '',
			maintenance_mode INTEGER NOT NULL DEFAULT 0 CHECK (maintenance_mode IN (0, 1)),
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`INSERT INTO users (name, username, email, role, status) VALUES ('Dev', 'devuser', 'dev@example.test', 'user', 'active')`,
		`INSERT INTO domains (user_id, subdomain, php_version) VALUES (1, 'myapp', '8.3')`,
		`PRAGMA user_version = 8`,
	}
	for _, stmt := range v8Stmts {
		if _, err := st.DB().ExecContext(ctx, stmt); err != nil {
			t.Fatalf("seed v8 stmt error = %v", err)
		}
	}

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() v8->v9 error = %v", err)
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}

	var uv int
	if err := st.DB().QueryRowContext(ctx, `PRAGMA user_version`).Scan(&uv); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if uv != 13 {
		t.Fatalf("user_version = %d, want 13", uv)
	}

	cfg, err := st.UpsertDomainGitConfig(ctx, 1, "octocat/myapp", "main", true, GitPostDeployNone, "v1:secret")
	if err != nil {
		t.Fatalf("UpsertDomainGitConfig: %v", err)
	}
	if !cfg.HasWebhookSecret || !cfg.AutoDeploy || cfg.RepoFullName != "octocat/myapp" || cfg.Branch != "main" {
		t.Fatalf("unexpected git config: %+v", cfg)
	}

	// Empty secret on subsequent upsert preserves existing encrypted secret.
	cfg2, err := st.UpsertDomainGitConfig(ctx, 1, "octocat/myapp", "develop", false, GitPostDeployComposerInstall, "")
	if err != nil {
		t.Fatalf("second UpsertDomainGitConfig: %v", err)
	}
	if cfg2.WebhookSecretEnc != "v1:secret" || !cfg2.HasWebhookSecret || cfg2.Branch != "develop" || cfg2.AutoDeploy || cfg2.PostDeployPreset != GitPostDeployComposerInstall {
		t.Fatalf("expected secret preserved and preset updated on upsert: %+v", cfg2)
	}

	if err := st.UpdateDomainGitDeployResult(ctx, 1, "abc1234", "initial deploy", GitDeployStatusSuccess); err != nil {
		t.Fatalf("UpdateDomainGitDeployResult: %v", err)
	}
	cfg3, err := st.GetDomainGitConfig(ctx, 1)
	if err != nil {
		t.Fatalf("GetDomainGitConfig: %v", err)
	}
	if cfg3.LastCommitSHA != "abc1234" || cfg3.LastDeployStatus != GitDeployStatusSuccess || cfg3.LastDeployedAt == nil {
		t.Fatalf("unexpected git config after deploy result: %+v", cfg3)
	}

	// Insert 12 logs; only latest 10 should remain in DESC order.
	for i := 1; i <= 12; i++ {
		if _, err := st.InsertGitDeployLog(ctx, GitDeployLog{
			DomainID:      1,
			Trigger:       GitDeployTriggerManual,
			CommitSHA:     "sha" + string(rune('a'+(i-1))),
			CommitMessage: "deploy",
			Status:        GitDeployStatusSuccess,
			Output:        "ok",
			DurationMS:    int64(i * 100),
		}); err != nil {
			t.Fatalf("InsertGitDeployLog(%d): %v", i, err)
		}
	}

	logs, err := st.ListGitDeployLogs(ctx, 1, 10)
	if err != nil {
		t.Fatalf("ListGitDeployLogs: %v", err)
	}
	if len(logs) != 10 {
		t.Fatalf("got %d logs, want 10", len(logs))
	}
	if logs[0].DurationMS != 1200 || logs[9].DurationMS != 300 {
		t.Fatalf("unexpected pruning/order: first=%d last=%d", logs[0].DurationMS, logs[9].DurationMS)
	}

	if err := st.DeleteDomainGitConfig(ctx, 1); err != nil {
		t.Fatalf("DeleteDomainGitConfig: %v", err)
	}
	if _, err := st.GetDomainGitConfig(ctx, 1); err != ErrNotFound {
		t.Fatalf("GetDomainGitConfig after delete err = %v, want ErrNotFound", err)
	}
}

func TestMigrateV9ToV10AndGitHubInstallation(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st, err := Open(ctx, filepath.Join(t.TempDir(), "v9.db"))
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer func() {
		if err := st.Close(); err != nil {
			t.Fatalf("Close: %v", err)
		}
	}()

	v9Stmts := []string{
		`CREATE TABLE plans (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			price_idr INTEGER NOT NULL DEFAULT 0,
			max_domains INTEGER NOT NULL DEFAULT 2,
			max_databases INTEGER NOT NULL DEFAULT 2,
			disk_quota_mb INTEGER NOT NULL DEFAULT 150,
			max_upload_mb INTEGER NOT NULL DEFAULT 30,
			is_active INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE TABLE users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			username TEXT UNIQUE,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT,
			google_sub TEXT UNIQUE,
			github_id TEXT,
			github_username TEXT NOT NULL DEFAULT '',
			github_token_enc TEXT NOT NULL DEFAULT '',
			github_scope TEXT NOT NULL DEFAULT '',
			github_connected_at DATETIME,
			email_verified_at TEXT,
			role TEXT NOT NULL DEFAULT 'user',
			status TEXT NOT NULL DEFAULT 'onboarding',
			plan_id INTEGER REFERENCES plans(id),
			token_version INTEGER NOT NULL DEFAULT 1,
			expires_at TEXT,
			expiry_reminded_at TEXT,
			suspend_reason TEXT,
			php_display_errors INTEGER NOT NULL DEFAULT 0,
			php_memory_limit_mb INTEGER NOT NULL DEFAULT 128,
			php_max_execution_time INTEGER NOT NULL DEFAULT 30,
			totp_secret_enc TEXT NOT NULL DEFAULT '',
			totp_enabled INTEGER NOT NULL DEFAULT 0,
			totp_recovery_hashes TEXT NOT NULL DEFAULT '[]',
			totp_last_step INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE TABLE domains (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			subdomain TEXT NOT NULL UNIQUE,
			php_version TEXT NOT NULL DEFAULT '8.3',
			docroot_subpath TEXT NOT NULL DEFAULT '',
			maintenance_mode INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE TABLE domain_git_configs (
			domain_id INTEGER PRIMARY KEY REFERENCES domains(id) ON DELETE CASCADE,
			repo_full_name TEXT NOT NULL,
			branch TEXT NOT NULL,
			auto_deploy INTEGER NOT NULL DEFAULT 0,
			webhook_secret_enc TEXT NOT NULL DEFAULT '',
			last_commit_sha TEXT NOT NULL DEFAULT '',
			last_commit_message TEXT NOT NULL DEFAULT '',
			last_deploy_status TEXT NOT NULL DEFAULT '',
			last_deployed_at DATETIME,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO users (name, username, email, role, status) VALUES ('A', 'usera', 'a@example.test', 'user', 'active')`,
		`INSERT INTO users (name, username, email, role, status) VALUES ('B', 'userb', 'b@example.test', 'user', 'active')`,
		`INSERT INTO domains (user_id, subdomain, php_version) VALUES (1, 'app1', '8.3')`,
		`INSERT INTO domains (user_id, subdomain, php_version) VALUES (1, 'app2', '8.3')`,
		`PRAGMA user_version = 9`,
	}
	for _, stmt := range v9Stmts {
		if _, err := st.DB().ExecContext(ctx, stmt); err != nil {
			t.Fatalf("seed v9 stmt error = %v", err)
		}
	}

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() v9->v10 error = %v", err)
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}

	var uv int
	if err := st.DB().QueryRowContext(ctx, `PRAGMA user_version`).Scan(&uv); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if uv != 13 {
		t.Fatalf("user_version = %d, want 13", uv)
	}

	uA, err := st.UpdateUserGitHubInstallation(ctx, 1, 9001, "octocat")
	if err != nil {
		t.Fatalf("UpdateUserGitHubInstallation: %v", err)
	}
	if !uA.GitHubAppInstalled || uA.GitHubInstallationID != 9001 || uA.GitHubInstallationAccount != "octocat" {
		t.Fatalf("unexpected user after install: %+v", uA)
	}
	if _, err := st.UpdateUserGitHubInstallation(ctx, 2, 9001, "octocat"); err != ErrGitHubInstallationTaken {
		t.Fatalf("duplicate installation err = %v, want ErrGitHubInstallationTaken", err)
	}
	found, err := st.GetUserByGitHubInstallationID(ctx, 9001)
	if err != nil || found.ID != 1 {
		t.Fatalf("GetUserByGitHubInstallationID = %+v, err = %v", found, err)
	}

	if _, err := st.UpsertDomainGitConfig(ctx, 1, "octocat/site", "main", true, GitPostDeployNone, ""); err != nil {
		t.Fatalf("upsert app1: %v", err)
	}
	if _, err := st.UpsertDomainGitConfig(ctx, 2, "octocat/site", "main", false, GitPostDeployNone, ""); err != nil {
		t.Fatalf("upsert app2: %v", err)
	}
	targets, err := st.ListAutoDeployTargetsByRepo(ctx, 1, "Octocat/Site", "main")
	if err != nil || len(targets) != 1 || targets[0].Domain.ID != 1 {
		t.Fatalf("ListAutoDeployTargetsByRepo = %+v, err = %v", targets, err)
	}

	if err := st.ClearGitHubInstallationByID(ctx, 9001); err != nil {
		t.Fatalf("ClearGitHubInstallationByID: %v", err)
	}
	if _, err := st.GetUserByGitHubInstallationID(ctx, 9001); err != ErrNotFound {
		t.Fatalf("expected ErrNotFound after clear, got %v", err)
	}
}

func TestMigrateV10ToV11AndPostDeployPreset(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st, err := Open(ctx, filepath.Join(t.TempDir(), "v10.db"))
	if err != nil {
		t.Fatalf("Open() error = %v", err)
	}
	defer func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("Close() error = %v", closeErr)
		}
	}()

	v10Stmts := []string{
		`CREATE TABLE users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			username TEXT UNIQUE,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT NOT NULL DEFAULT '',
			google_sub TEXT,
			github_id TEXT,
			github_username TEXT NOT NULL DEFAULT '',
			github_token_enc TEXT NOT NULL DEFAULT '',
			github_scope TEXT NOT NULL DEFAULT '',
			github_connected_at DATETIME,
			github_installation_id INTEGER,
			github_installation_account TEXT NOT NULL DEFAULT '',
			role TEXT NOT NULL,
			status TEXT NOT NULL,
			plan_id INTEGER,
			token_version INTEGER NOT NULL DEFAULT 1,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE domains (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			subdomain TEXT NOT NULL UNIQUE,
			php_version TEXT NOT NULL DEFAULT '8.3',
			docroot_subpath TEXT NOT NULL DEFAULT '',
			maintenance_mode INTEGER NOT NULL DEFAULT 0,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE domain_git_configs (
			domain_id INTEGER PRIMARY KEY REFERENCES domains(id) ON DELETE CASCADE,
			repo_full_name TEXT NOT NULL,
			branch TEXT NOT NULL,
			auto_deploy INTEGER NOT NULL DEFAULT 0,
			webhook_secret_enc TEXT NOT NULL DEFAULT '',
			last_commit_sha TEXT NOT NULL DEFAULT '',
			last_commit_message TEXT NOT NULL DEFAULT '',
			last_deploy_status TEXT NOT NULL DEFAULT '',
			last_deployed_at DATETIME,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO users (name, username, email, role, status) VALUES ('A', 'usera', 'a@example.test', 'user', 'active')`,
		`INSERT INTO domains (user_id, subdomain, php_version) VALUES (1, 'laravel', '8.4')`,
		`INSERT INTO domain_git_configs (domain_id, repo_full_name, branch, auto_deploy) VALUES (1, 'octocat/laravel', 'main', 1)`,
		`PRAGMA user_version = 10`,
	}
	for _, stmt := range v10Stmts {
		if _, err := st.DB().ExecContext(ctx, stmt); err != nil {
			t.Fatalf("seed v10 stmt error = %v", err)
		}
	}

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() v10->v11 error = %v", err)
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}

	var uv int
	if err := st.DB().QueryRowContext(ctx, `PRAGMA user_version`).Scan(&uv); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if uv != 13 {
		t.Fatalf("user_version = %d, want 13", uv)
	}

	existing, err := st.GetDomainGitConfig(ctx, 1)
	if err != nil {
		t.Fatalf("GetDomainGitConfig after v11 migration: %v", err)
	}
	if existing.PostDeployPreset != GitPostDeployNone || existing.RepoFullName != "octocat/laravel" {
		t.Fatalf("expected existing row preserved with default preset 'none', got %+v", existing)
	}

	updated, err := st.UpsertDomainGitConfig(ctx, 1, "octocat/laravel", "main", true, GitPostDeployComposerInstall, "")
	if err != nil {
		t.Fatalf("UpsertDomainGitConfig composer_install: %v", err)
	}
	if updated.PostDeployPreset != GitPostDeployComposerInstall {
		t.Fatalf("PostDeployPreset = %q, want %q", updated.PostDeployPreset, GitPostDeployComposerInstall)
	}
	targets, err := st.ListAutoDeployTargetsByRepo(ctx, 1, "octocat/laravel", "main")
	if err != nil || len(targets) != 1 || targets[0].Config.PostDeployPreset != GitPostDeployComposerInstall {
		t.Fatalf("ListAutoDeployTargetsByRepo = %+v, err = %v", targets, err)
	}
}

func TestMigrateV11ToV12CronJobs(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st, err := Open(ctx, filepath.Join(t.TempDir(), "v11.db"))
	if err != nil {
		t.Fatalf("Open() error = %v", err)
	}
	defer func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("Close() error = %v", closeErr)
		}
	}()

	v11Stmts := []string{
		`CREATE TABLE users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			username TEXT UNIQUE,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT NOT NULL DEFAULT '',
			google_sub TEXT,
			github_id TEXT,
			github_username TEXT NOT NULL DEFAULT '',
			github_token_enc TEXT NOT NULL DEFAULT '',
			github_scope TEXT NOT NULL DEFAULT '',
			github_connected_at DATETIME,
			github_installation_id INTEGER,
			github_installation_account TEXT NOT NULL DEFAULT '',
			role TEXT NOT NULL,
			status TEXT NOT NULL,
			plan_id INTEGER,
			token_version INTEGER NOT NULL DEFAULT 1,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE domains (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			subdomain TEXT NOT NULL UNIQUE,
			php_version TEXT NOT NULL DEFAULT '8.3',
			docroot_subpath TEXT NOT NULL DEFAULT '',
			maintenance_mode INTEGER NOT NULL DEFAULT 0,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO users (name, username, email, role, status) VALUES ('Active', 'activeu', 'active@example.test', 'user', 'active')`,
		`INSERT INTO users (name, username, email, role, status) VALUES ('Susp', 'suspu', 'susp@example.test', 'user', 'suspended')`,
		`INSERT INTO domains (user_id, subdomain, php_version) VALUES (1, 'app', '8.3')`,
		`INSERT INTO domains (user_id, subdomain, php_version) VALUES (2, 'suspapp', '8.3')`,
		`PRAGMA user_version = 11`,
	}
	for _, stmt := range v11Stmts {
		if _, err := st.DB().ExecContext(ctx, stmt); err != nil {
			t.Fatalf("seed v11 stmt error = %v", err)
		}
	}

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() v11->v12 error = %v", err)
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}

	var uv int
	if err := st.DB().QueryRowContext(ctx, `PRAGMA user_version`).Scan(&uv); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if uv != 13 {
		t.Fatalf("user_version = %d, want 13", uv)
	}

	j1, err := st.CreateCronJobWithLimit(ctx, CronJob{
		UserID:        1,
		DomainID:      1,
		Name:          "Laravel Tick",
		Schedule:      "* * * * *",
		CommandType:   CronCommandLaravelSchedule,
		CommandTarget: "",
		Enabled:       true,
	}, 2)
	if err != nil {
		t.Fatalf("CreateCronJobWithLimit j1: %v", err)
	}
	if _, err := st.CreateCronJobWithLimit(ctx, CronJob{
		UserID:        1,
		DomainID:      1,
		Name:          "Cleanup",
		Schedule:      "*/5 * * * *",
		CommandType:   CronCommandPHPScript,
		CommandTarget: "cron/cleanup.php",
		Enabled:       false,
	}, 2); err != nil {
		t.Fatalf("CreateCronJobWithLimit j2: %v", err)
	}
	if _, err := st.CreateCronJobWithLimit(ctx, CronJob{
		UserID:        1,
		DomainID:      1,
		Name:          "Third",
		Schedule:      "0 * * * *",
		CommandType:   CronCommandCI4Spark,
		CommandTarget: "cache:clear",
		Enabled:       true,
	}, 2); !errors.Is(err, ErrCronQuotaExceeded) {
		t.Fatalf("expected ErrCronQuotaExceeded, got %v", err)
	}
	if _, err := st.CreateCronJobWithLimit(ctx, CronJob{
		UserID:        2,
		DomainID:      2,
		Name:          "Suspended Job",
		Schedule:      "*/5 * * * *",
		CommandType:   CronCommandCI4Spark,
		CommandTarget: "cache:clear",
		Enabled:       true,
	}, 5); err != nil {
		t.Fatalf("CreateCronJobWithLimit suspended: %v", err)
	}

	active, err := st.ListEnabledActiveCronJobs(ctx)
	if err != nil {
		t.Fatalf("ListEnabledActiveCronJobs: %v", err)
	}
	if len(active) != 1 || active[0].ID != j1.ID || active[0].Username != "activeu" {
		t.Fatalf("unexpected active cron jobs: %+v", active)
	}

	if err := st.RecordCronJobRun(ctx, j1.ID, "2026-12-25T10:00:00Z", CronStatusOK, 0, 42, "done"); err != nil {
		t.Fatalf("RecordCronJobRun: %v", err)
	}
	reloaded, err := st.GetCronJobByID(ctx, j1.ID)
	if err != nil {
		t.Fatalf("GetCronJobByID: %v", err)
	}
	if reloaded.LastStatus != CronStatusOK || reloaded.LastExitCode == nil || *reloaded.LastExitCode != 0 || reloaded.LastOutput != "done" {
		t.Fatalf("unexpected recorded cron run: %+v", reloaded)
	}
}

func TestMigrateV12ToV13ProactiveEmails(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	st, err := Open(ctx, filepath.Join(t.TempDir(), "v12.db"))
	if err != nil {
		t.Fatalf("Open() error = %v", err)
	}
	defer func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("Close() error = %v", closeErr)
		}
	}()

	v12Stmts := []string{
		`CREATE TABLE plans (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			price_idr INTEGER NOT NULL DEFAULT 0,
			max_domains INTEGER NOT NULL DEFAULT 2,
			max_databases INTEGER NOT NULL DEFAULT 2,
			disk_quota_mb INTEGER NOT NULL DEFAULT 150,
			max_upload_mb INTEGER NOT NULL DEFAULT 30,
			is_active INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL DEFAULT (datetime('now')),
			updated_at TEXT NOT NULL DEFAULT (datetime('now'))
		)`,
		`CREATE TABLE users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			username TEXT UNIQUE,
			email TEXT NOT NULL UNIQUE,
			password_hash TEXT NOT NULL DEFAULT '',
			google_sub TEXT,
			github_id TEXT,
			github_username TEXT NOT NULL DEFAULT '',
			github_token_enc TEXT NOT NULL DEFAULT '',
			github_scope TEXT NOT NULL DEFAULT '',
			github_connected_at DATETIME,
			github_installation_id INTEGER,
			github_installation_account TEXT NOT NULL DEFAULT '',
			role TEXT NOT NULL,
			status TEXT NOT NULL,
			plan_id INTEGER REFERENCES plans(id),
			token_version INTEGER NOT NULL DEFAULT 1,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE domains (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			subdomain TEXT NOT NULL UNIQUE,
			php_version TEXT NOT NULL DEFAULT '8.3',
			docroot_subpath TEXT NOT NULL DEFAULT '',
			maintenance_mode INTEGER NOT NULL DEFAULT 0,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE domain_git_configs (
			domain_id INTEGER PRIMARY KEY REFERENCES domains(id) ON DELETE CASCADE,
			repo_full_name TEXT NOT NULL,
			branch TEXT NOT NULL,
			auto_deploy INTEGER NOT NULL DEFAULT 0,
			post_deploy_preset TEXT NOT NULL DEFAULT 'none',
			webhook_secret_enc TEXT NOT NULL DEFAULT '',
			last_commit_sha TEXT NOT NULL DEFAULT '',
			last_commit_message TEXT NOT NULL DEFAULT '',
			last_deploy_status TEXT NOT NULL DEFAULT '',
			last_deployed_at DATETIME,
			created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO plans (name, disk_quota_mb) VALUES ('Starter', 100)`,
		`INSERT INTO users (name, username, email, role, status, plan_id) VALUES ('Alice', 'alice01', 'alice@example.test', 'user', 'active', 1)`,
		`INSERT INTO users (name, username, email, role, status, plan_id) VALUES ('Bob', 'bob01', 'bob@example.test', 'user', 'suspended', 1)`,
		`INSERT INTO domains (user_id, subdomain, php_version) VALUES (1, 'app', '8.3')`,
		`INSERT INTO domain_git_configs (domain_id, repo_full_name, branch, auto_deploy) VALUES (1, 'octocat/app', 'main', 1)`,
		`PRAGMA user_version = 12`,
	}
	for _, stmt := range v12Stmts {
		if _, err := st.DB().ExecContext(ctx, stmt); err != nil {
			t.Fatalf("seed v12 stmt error = %v", err)
		}
	}

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("Migrate() v12->v13 error = %v", err)
	}
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("second Migrate() error = %v", err)
	}

	var uv int
	if err := st.DB().QueryRowContext(ctx, `PRAGMA user_version`).Scan(&uv); err != nil {
		t.Fatalf("read user_version: %v", err)
	}
	if uv != 13 {
		t.Fatalf("user_version = %d, want 13", uv)
	}

	users, err := st.ListActiveUsersForDiskWarning(ctx)
	if err != nil {
		t.Fatalf("ListActiveUsersForDiskWarning: %v", err)
	}
	if len(users) != 1 || users[0].Username != "alice01" || users[0].DiskQuotaMB != 100 || users[0].DiskWarningSentAt != "" {
		t.Fatalf("unexpected active disk warning users: %+v", users)
	}

	const ts = "2026-12-26T00:00:00Z"
	if err := st.UpdateUserDiskWarningSentAt(ctx, users[0].ID, ts); err != nil {
		t.Fatalf("UpdateUserDiskWarningSentAt set: %v", err)
	}
	users, err = st.ListActiveUsersForDiskWarning(ctx)
	if err != nil || users[0].DiskWarningSentAt != ts {
		t.Fatalf("expected disk_warning_sent_at=%q, got %+v err=%v", ts, users, err)
	}
	if err := st.UpdateUserDiskWarningSentAt(ctx, users[0].ID, ""); err != nil {
		t.Fatalf("UpdateUserDiskWarningSentAt clear: %v", err)
	}

	if err := st.UpdateDomainGitLastFailEmailAt(ctx, 1, ts); err != nil {
		t.Fatalf("UpdateDomainGitLastFailEmailAt: %v", err)
	}
	gitCfg, err := st.GetDomainGitConfig(ctx, 1)
	if err != nil || gitCfg.LastFailEmailAt != ts {
		t.Fatalf("expected last_fail_email_at=%q, got %+v err=%v", ts, gitCfg, err)
	}
	if err := st.UpdateDomainGitLastFailEmailAt(ctx, 999, ts); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound for missing domain, got %v", err)
	}
}
