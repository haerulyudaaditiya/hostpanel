package executor

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"hostpanel/internal/config"
)

type recordedCmd struct {
	stdin string
	name  string
	args  []string
}

type recordedSQL struct {
	query string
	args  []any
}

type fakeSQLRow struct {
	schema string
	size   int64
}

type fakeSQLRows struct {
	rows []fakeSQLRow
	idx  int
	err  error
}

func (r *fakeSQLRows) Next() bool {
	if r.idx >= len(r.rows) {
		return false
	}
	r.idx++
	return true
}

func (r *fakeSQLRows) Scan(dest ...any) error {
	row := r.rows[r.idx-1]
	s, ok := dest[0].(*string)
	if !ok {
		return errors.New("dest[0] is not *string")
	}
	n, ok := dest[1].(*int64)
	if !ok {
		return errors.New("dest[1] is not *int64")
	}
	*s = row.schema
	*n = row.size
	return nil
}

func (r *fakeSQLRows) Err() error {
	return r.err
}

func (r *fakeSQLRows) Close() error {
	return nil
}

type fakeSQLClient struct {
	execs     []recordedSQL
	queries   []recordedSQL
	queryRows []fakeSQLRow
	queryErr  error
	failAt    int
	failErr   error
	pingErr   error
}

func (f *fakeSQLClient) ExecContext(_ context.Context, query string, args ...any) (sql.Result, error) {
	idx := len(f.execs) + 1
	f.execs = append(f.execs, recordedSQL{
		query: query,
		args:  slices.Clone(args),
	})
	if f.failAt > 0 && idx == f.failAt {
		return nil, f.failErr
	}
	return nil, nil
}

func (f *fakeSQLClient) QueryContext(_ context.Context, query string, args ...any) (sqlRows, error) {
	f.queries = append(f.queries, recordedSQL{
		query: query,
		args:  slices.Clone(args),
	})
	if f.queryErr != nil {
		return nil, f.queryErr
	}
	return &fakeSQLRows{rows: slices.Clone(f.queryRows)}, nil
}

func (f *fakeSQLClient) PingContext(_ context.Context) error {
	return f.pingErr
}

func (f *fakeSQLClient) Close() error {
	return nil
}

func testDevConfig(dataDir string, sftpEnabled bool) config.Config {
	return config.Config{
		AppEnv:             config.EnvDev,
		BaseDomain:         "example.my.id",
		EnabledPHPVersions: []string{"8.2", "8.3"},
		DefaultPHPVersion:  "8.3",
		DataDir:            dataDir,
		SFTPEnabled:        sftpEnabled,
	}
}

func newTestLinuxExecutor(t *testing.T, sftpEnabled bool) (*LinuxExecutor, *[]recordedCmd, *fakeSQLClient) {
	t.Helper()
	var cmds []recordedCmd
	sqlFake := &fakeSQLClient{}
	exec := &LinuxExecutor{
		scriptsDir:         "/usr/local/sbin/panel-scripts",
		baseDomain:         "example.my.id",
		containerName:      "hosting-server",
		enabledPHPVersions: []string{"8.2", "8.3", "8.4"},
		sftpEnabled:        sftpEnabled,
		run: func(_ context.Context, stdin string, name string, args ...string) ([]byte, error) {
			cmds = append(cmds, recordedCmd{
				stdin: stdin,
				name:  name,
				args:  slices.Clone(args),
			})
			return nil, nil
		},
		db: sqlFake,
	}
	return exec, &cmds, sqlFake
}

func TestValidateRejectsUnsafeInputsBeforeExecution(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	mockExec, err := NewMockExecutor(testDevConfig(t.TempDir(), true))
	if err != nil {
		t.Fatalf("NewMockExecutor() error = %v", err)
	}
	linuxExec, cmds, sqlFake := newTestLinuxExecutor(t, true)

	badUsernames := []string{
		"alice;rm -rf /",
		"alice$(id)",
		"alice`id`",
		"../root",
		"alice\nroot",
		"Alice",
		"ab",
		"a1234567890123456",
		"1alice",
		"root",
		"admin",
		"www-data",
		"hostpanel",
	}

	for _, uname := range badUsernames {
		for _, ex := range []Executor{mockExec, linuxExec} {
			if err := ex.ProvisionUser(ctx, uname, "ValidPass123!"); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("ProvisionUser(%q) err = %v, want ErrInvalidInput", uname, err)
			}
			if err := ex.SuspendUser(ctx, uname); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("SuspendUser(%q) err = %v, want ErrInvalidInput", uname, err)
			}
			if err := ex.UnsuspendUser(ctx, uname); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("UnsuspendUser(%q) err = %v, want ErrInvalidInput", uname, err)
			}
			if err := ex.DeleteUser(ctx, uname); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("DeleteUser(%q) err = %v, want ErrInvalidInput", uname, err)
			}
			if err := ex.AddVhost(ctx, uname, "app", "8.3"); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("AddVhost(%q) err = %v, want ErrInvalidInput", uname, err)
			}
			if err := ex.SwitchVhostPHP(ctx, uname, "app", "8.3"); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("SwitchVhostPHP(%q) err = %v, want ErrInvalidInput", uname, err)
			}
			if err := ex.DeleteVhost(ctx, uname, "app", true); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("DeleteVhost(%q) err = %v, want ErrInvalidInput", uname, err)
			}
			if err := ex.ResetSFTPPassword(ctx, uname, "ValidPass123!"); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("ResetSFTPPassword(%q) err = %v, want ErrInvalidInput", uname, err)
			}
		}
	}

	badSubdomains := []string{
		"sub.domain",
		"-bad",
		"bad-",
		"sub;id",
		"www",
		"pma",
		"admin",
		"api",
		"terminal",
		"Sub",
	}
	for _, sub := range badSubdomains {
		for _, ex := range []Executor{mockExec, linuxExec} {
			if err := ex.AddVhost(ctx, "alice01", sub, "8.3"); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("AddVhost(sub=%q) err = %v, want ErrInvalidInput", sub, err)
			}
			if err := ex.SwitchVhostPHP(ctx, "alice01", sub, "8.3"); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("SwitchVhostPHP(sub=%q) err = %v, want ErrInvalidInput", sub, err)
			}
			if err := ex.DeleteVhost(ctx, "alice01", sub, false); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("DeleteVhost(sub=%q) err = %v, want ErrInvalidInput", sub, err)
			}
		}
	}

	badPHPs := []string{"7.4", "8.1", "8.3;id", "8.5"}
	for _, php := range badPHPs {
		if err := mockExec.AddVhost(ctx, "alice01", "app", php); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("mock AddVhost(php=%q) err = %v, want ErrInvalidInput", php, err)
		}
		if err := linuxExec.AddVhost(ctx, "alice01", "app", php); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("linux AddVhost(php=%q) err = %v, want ErrInvalidInput", php, err)
		}
	}
	// Disabled PHP version (8.4 not in mockExec.enabledPHPVersions).
	if err := mockExec.AddVhost(ctx, "alice01", "app", "8.4"); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("disabled php 8.4 err = %v, want ErrInvalidInput", err)
	}

	badDBIdents := []string{
		"../db",
		"db;DROP",
		"db-name",
		"DBName",
		"mysql",
		"information_schema",
		"a12345678901234567890123456789012",
	}
	for _, ident := range badDBIdents {
		for _, ex := range []Executor{mockExec, linuxExec} {
			if err := ex.CreateDatabase(ctx, ident, "alice_db", "ValidPass123!"); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("CreateDatabase(dbName=%q) err = %v, want ErrInvalidInput", ident, err)
			}
			if err := ex.CreateDatabase(ctx, "alice_db", ident, "ValidPass123!"); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("CreateDatabase(dbUser=%q) err = %v, want ErrInvalidInput", ident, err)
			}
			if err := ex.ResetDatabasePassword(ctx, ident, "ValidPass123!"); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("ResetDatabasePassword(dbUser=%q) err = %v, want ErrInvalidInput", ident, err)
			}
			if err := ex.DeleteDatabase(ctx, ident, "alice_db"); !errors.Is(err, ErrInvalidInput) {
				t.Fatalf("DeleteDatabase(dbName=%q) err = %v, want ErrInvalidInput", ident, err)
			}
		}
	}

	badSecrets := []string{"short", "pass\nroot:x", "pass\rroot", "pass\x00word", strings.Repeat("a", 129)}
	for _, sec := range badSecrets {
		if err := linuxExec.ProvisionUser(ctx, "alice01", sec); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("ProvisionUser(bad secret) err = %v, want ErrInvalidInput", err)
		}
		if err := linuxExec.ResetSFTPPassword(ctx, "alice01", sec); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("ResetSFTPPassword(bad secret) err = %v, want ErrInvalidInput", err)
		}
		if err := linuxExec.CreateDatabase(ctx, "alice_db", "alice_db", sec); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("CreateDatabase(bad secret) err = %v, want ErrInvalidInput", err)
		}
	}

	if len(*cmds) != 0 {
		t.Fatalf("expected 0 commands executed on invalid inputs, got %d: %+v", len(*cmds), *cmds)
	}
	if len(sqlFake.execs) != 0 {
		t.Fatalf("expected 0 SQL statements executed on invalid inputs, got %d", len(sqlFake.execs))
	}
}

func TestMockExecutorLifecycle(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	dataDir := t.TempDir()

	ex, err := New(testDevConfig(dataDir, false))
	if err != nil {
		t.Fatalf("New(dev) error = %v", err)
	}
	defer func() {
		if closeErr := ex.Close(); closeErr != nil {
			t.Errorf("Close() error = %v", closeErr)
		}
	}()

	if err := ex.ProvisionUser(ctx, "alice01", "InitialPass123!"); err != nil {
		t.Fatalf("ProvisionUser() error = %v", err)
	}

	errLog := filepath.Join(dataDir, "alice01", ".logs", "error.log")
	if err := os.WriteFile(errLog, []byte("existing log\n"), 0o600); err != nil {
		t.Fatalf("write error.log: %v", err)
	}
	// Re-running ProvisionUser is idempotent and does not truncate error.log.
	if err := ex.ProvisionUser(ctx, "alice01", "InitialPass123!"); err != nil {
		t.Fatalf("second ProvisionUser() error = %v", err)
	}
	gotLog, err := os.ReadFile(errLog)
	if err != nil || string(gotLog) != "existing log\n" {
		t.Fatalf("error.log content = %q (err=%v), want preserved", string(gotLog), err)
	}

	// ResetSFTPPassword respects SFTP_ENABLED=false.
	if err := ex.ResetSFTPPassword(ctx, "alice01", "NewPass123!"); !errors.Is(err, ErrFeatureDisabled) {
		t.Fatalf("ResetSFTPPassword(disabled) err = %v, want ErrFeatureDisabled", err)
	}

	// SwitchVhostPHP preserves custom edits and does not recreate deleted starter index.html.
	if err := ex.AddVhost(ctx, "alice01", "blog", "8.2"); err != nil {
		t.Fatalf("AddVhost() error = %v", err)
	}
	indexPath := filepath.Join(dataDir, "alice01", "blog", "public_html", "index.html")
	if err := os.WriteFile(indexPath, []byte("custom"), 0o600); err != nil {
		t.Fatalf("write custom index.html: %v", err)
	}
	if err := ex.SwitchVhostPHP(ctx, "alice01", "blog", "8.3"); err != nil {
		t.Fatalf("SwitchVhostPHP() error = %v", err)
	}
	gotIndex, err := os.ReadFile(indexPath)
	if err != nil || string(gotIndex) != "custom" {
		t.Fatalf("index.html overwritten on PHP switch: %q (err=%v)", string(gotIndex), err)
	}

	// DeleteVhost with deleteFiles=false keeps directory; deleteFiles=true removes it.
	if err := ex.DeleteVhost(ctx, "alice01", "blog", false); err != nil {
		t.Fatalf("DeleteVhost(false) error = %v", err)
	}
	if _, err := os.Stat(indexPath); err != nil {
		t.Fatalf("expected index.html preserved when deleteFiles=false: %v", err)
	}
	if err := ex.DeleteVhost(ctx, "alice01", "blog", true); err != nil {
		t.Fatalf("DeleteVhost(true) error = %v", err)
	}
	if _, err := os.Stat(filepath.Join(dataDir, "alice01", "blog")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected blog dir removed when deleteFiles=true, err=%v", err)
	}

	// Database CRUD.
	if err := ex.CreateDatabase(ctx, "alice01_app", "alice01_app", "DBPass123!"); err != nil {
		t.Fatalf("CreateDatabase() error = %v", err)
	}
	if err := ex.CreateDatabase(ctx, "alice01_app", "alice01_app", "DBPass123!"); !errors.Is(err, ErrAlreadyExists) {
		t.Fatalf("duplicate CreateDatabase() err = %v, want ErrAlreadyExists", err)
	}
	if err := ex.ResetDatabasePassword(ctx, "alice01_app", "DBPass456!"); err != nil {
		t.Fatalf("ResetDatabasePassword() error = %v", err)
	}
	if err := ex.DeleteDatabase(ctx, "alice01_app", "alice01_app"); err != nil {
		t.Fatalf("DeleteDatabase() error = %v", err)
	}

	st, err := ex.CheckServices(ctx)
	if err != nil || st.Container != "running" || st.Apache != "active" || st.MariaDB != "active" || st.SSH != "disabled" || st.WebTerminal != "disabled" || st.Cloudflared != "active" {
		t.Fatalf("CheckServices() = %+v (err=%v)", st, err)
	}

	if err := ex.DeleteUser(ctx, "alice01"); err != nil {
		t.Fatalf("DeleteUser() error = %v", err)
	}
	if _, err := os.Stat(filepath.Join(dataDir, "alice01")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected alice01 dir removed, err=%v", err)
	}
}

func TestLinuxExecutorScriptArgsAndStdin(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	// SFTP_ENABLED=false must block ResetSFTPPassword before running any command.
	disabledExec, disabledCmds, _ := newTestLinuxExecutor(t, false)
	if err := disabledExec.ResetSFTPPassword(ctx, "alice01", "SecretPass123!"); !errors.Is(err, ErrFeatureDisabled) {
		t.Fatalf("ResetSFTPPassword(disabled) err = %v, want ErrFeatureDisabled", err)
	}
	if len(*disabledCmds) != 0 {
		t.Fatalf("expected 0 commands when SFTP_ENABLED=false, got %d", len(*disabledCmds))
	}

	exec, cmds, _ := newTestLinuxExecutor(t, true)
	const sftpSecret = "SuperSecretSFTP!99"

	if err := exec.ProvisionUser(ctx, "alice01", sftpSecret); err != nil {
		t.Fatalf("ProvisionUser() error = %v", err)
	}
	if err := exec.SuspendUser(ctx, "alice01"); err != nil {
		t.Fatalf("SuspendUser() error = %v", err)
	}
	if err := exec.UnsuspendUser(ctx, "alice01"); err != nil {
		t.Fatalf("UnsuspendUser() error = %v", err)
	}
	if err := exec.AddVhost(ctx, "alice01", "shop", "8.3"); err != nil {
		t.Fatalf("AddVhost() error = %v", err)
	}
	if err := exec.SwitchVhostPHP(ctx, "alice01", "shop", "8.4"); err != nil {
		t.Fatalf("SwitchVhostPHP() error = %v", err)
	}
	if err := exec.DeleteVhost(ctx, "alice01", "shop", true); err != nil {
		t.Fatalf("DeleteVhost() error = %v", err)
	}
	if err := exec.ResetSFTPPassword(ctx, "alice01", sftpSecret); err != nil {
		t.Fatalf("ResetSFTPPassword() error = %v", err)
	}
	if err := exec.DeleteUser(ctx, "alice01"); err != nil {
		t.Fatalf("DeleteUser() error = %v", err)
	}

	want := []recordedCmd{
		{stdin: sftpSecret + "\n", name: "sudo", args: []string{"/usr/local/sbin/panel-scripts/provision-user.sh", "alice01"}},
		{stdin: "", name: "sudo", args: []string{"/usr/local/sbin/panel-scripts/suspend-user.sh", "alice01", "suspend"}},
		{stdin: "", name: "sudo", args: []string{"/usr/local/sbin/panel-scripts/suspend-user.sh", "alice01", "unsuspend"}},
		{stdin: "", name: "sudo", args: []string{"/usr/local/sbin/panel-scripts/add-vhost.sh", "alice01", "shop", "example.my.id", "8.3"}},
		{stdin: "", name: "sudo", args: []string{"/usr/local/sbin/panel-scripts/add-vhost.sh", "alice01", "shop", "example.my.id", "8.4", "--php-only"}},
		{stdin: "", name: "sudo", args: []string{"/usr/local/sbin/panel-scripts/delete-vhost.sh", "alice01", "shop", "true"}},
		{stdin: sftpSecret + "\n", name: "sudo", args: []string{"/usr/local/sbin/panel-scripts/reset-sftp-pass.sh", "alice01"}},
		{stdin: "", name: "sudo", args: []string{"/usr/local/sbin/panel-scripts/delete-user.sh", "alice01"}},
	}

	if len(*cmds) != len(want) {
		t.Fatalf("got %d commands, want %d: %+v", len(*cmds), len(want), *cmds)
	}
	for i := range want {
		got := (*cmds)[i]
		if got.name != want[i].name || got.stdin != want[i].stdin || !slices.Equal(got.args, want[i].args) {
			t.Fatalf("cmd[%d] = %+v, want %+v", i, got, want[i])
		}
		for _, arg := range got.args {
			if strings.Contains(arg, sftpSecret) {
				t.Fatalf("secret leaked in CLI args: %+v", got.args)
			}
		}
	}
}

func TestLinuxExecutorMariaDBDDLAndRollback(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	exec, _, sqlFake := newTestLinuxExecutor(t, false)
	if err := exec.CreateDatabase(ctx, "alice01_app", "alice01_app", "DBSecret123!"); err != nil {
		t.Fatalf("CreateDatabase() error = %v", err)
	}

	wantQueries := []string{
		"CREATE DATABASE `alice01_app` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci",
		"CREATE USER 'alice01_app'@'localhost' IDENTIFIED BY ? WITH MAX_USER_CONNECTIONS 15 MAX_QUERIES_PER_HOUR 5000 MAX_UPDATES_PER_HOUR 1000 MAX_CONNECTIONS_PER_HOUR 500",
		"GRANT ALL PRIVILEGES ON `alice01\\_app`.* TO 'alice01_app'@'localhost'",
		"CREATE USER 'alice01_app'@'127.0.0.1' IDENTIFIED BY ? WITH MAX_USER_CONNECTIONS 15 MAX_QUERIES_PER_HOUR 5000 MAX_UPDATES_PER_HOUR 1000 MAX_CONNECTIONS_PER_HOUR 500",
		"GRANT ALL PRIVILEGES ON `alice01\\_app`.* TO 'alice01_app'@'127.0.0.1'",
		"FLUSH PRIVILEGES",
	}
	if len(sqlFake.execs) != len(wantQueries) {
		t.Fatalf("got %d SQL execs, want %d", len(sqlFake.execs), len(wantQueries))
	}
	for i, q := range wantQueries {
		if sqlFake.execs[i].query != q {
			t.Fatalf("sql[%d] = %q, want %q", i, sqlFake.execs[i].query, q)
		}
	}

	// Rollback when 127.0.0.1 CREATE USER fails.
	rbExec, _, rbSQL := newTestLinuxExecutor(t, false)
	rbSQL.failAt = 4
	rbSQL.failErr = errors.New("boom")
	if err := rbExec.CreateDatabase(ctx, "alice01_app", "alice01_app", "DBSecret123!"); err == nil {
		t.Fatal("expected error on partial CreateDatabase failure")
	}
	if len(rbSQL.execs) != 8 {
		t.Fatalf("expected 4 forward + 4 rollback SQL execs, got %d", len(rbSQL.execs))
	}
	if rbSQL.execs[6].query != "DROP DATABASE IF EXISTS `alice01_app`" {
		t.Fatalf("unexpected rollback query: %q", rbSQL.execs[6].query)
	}

	// ResetDatabasePassword & DeleteDatabase hit both localhost and 127.0.0.1.
	sqlFake.execs = nil
	if err := exec.ResetDatabasePassword(ctx, "alice01_app", "NewDBPass123!"); err != nil {
		t.Fatalf("ResetDatabasePassword() error = %v", err)
	}
	if len(sqlFake.execs) != 3 ||
		sqlFake.execs[0].query != "ALTER USER 'alice01_app'@'localhost' IDENTIFIED BY ? WITH MAX_USER_CONNECTIONS 15 MAX_QUERIES_PER_HOUR 5000 MAX_UPDATES_PER_HOUR 1000 MAX_CONNECTIONS_PER_HOUR 500" ||
		sqlFake.execs[1].query != "ALTER USER 'alice01_app'@'127.0.0.1' IDENTIFIED BY ? WITH MAX_USER_CONNECTIONS 15 MAX_QUERIES_PER_HOUR 5000 MAX_UPDATES_PER_HOUR 1000 MAX_CONNECTIONS_PER_HOUR 500" {
		t.Fatalf("unexpected ResetDatabasePassword queries: %+v", sqlFake.execs)
	}

	sqlFake.execs = nil
	if err := exec.DeleteDatabase(ctx, "alice01_app", "alice01_app"); err != nil {
		t.Fatalf("DeleteDatabase() error = %v", err)
	}
	if len(sqlFake.execs) != 4 ||
		sqlFake.execs[0].query != "DROP USER IF EXISTS 'alice01_app'@'localhost'" ||
		sqlFake.execs[1].query != "DROP USER IF EXISTS 'alice01_app'@'127.0.0.1'" ||
		sqlFake.execs[2].query != "DROP DATABASE IF EXISTS `alice01_app`" {
		t.Fatalf("unexpected DeleteDatabase queries: %+v", sqlFake.execs)
	}

	// Multi-underscore DB names escape every '_' in GRANT while keeping CREATE/DROP DATABASE raw.
	sqlFake.execs = nil
	if err := exec.CreateDatabase(ctx, "hae_ul_app", "hae_ul_app", "DBSecret123!"); err != nil {
		t.Fatalf("CreateDatabase(hae_ul_app) error = %v", err)
	}
	if sqlFake.execs[0].query != "CREATE DATABASE `hae_ul_app` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci" {
		t.Fatalf("unexpected CREATE DATABASE query: %q", sqlFake.execs[0].query)
	}
	if sqlFake.execs[2].query != "GRANT ALL PRIVILEGES ON `hae\\_ul\\_app`.* TO 'hae_ul_app'@'localhost'" ||
		sqlFake.execs[4].query != "GRANT ALL PRIVILEGES ON `hae\\_ul\\_app`.* TO 'hae_ul_app'@'127.0.0.1'" {
		t.Fatalf("expected escaped underscores in GRANT queries, got %q and %q", sqlFake.execs[2].query, sqlFake.execs[4].query)
	}
}

func TestLinuxExecutorCheckServices(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	sqlFake := &fakeSQLClient{pingErr: errors.New("db unreachable")}
	exec := &LinuxExecutor{
		scriptsDir:    "/usr/local/sbin/panel-scripts",
		baseDomain:    "example.my.id",
		containerName: "hosting-server",
		db:            sqlFake,
		run: func(_ context.Context, _ string, name string, args ...string) ([]byte, error) {
			joined := strings.Join(args, " ")
			switch {
			case name == "lxc" && len(args) > 0 && args[0] == "list":
				wantArgs := []string{"list", "^hosting-server$", "--format", "csv", "-c", "s"}
				if !slices.Equal(args, wantArgs) {
					t.Errorf("lxc list args = %v, want %v", args, wantArgs)
				}
				return []byte("RUNNING\n"), nil
			case strings.Contains(joined, "apache2"):
				return []byte("active\n"), nil
			case strings.Contains(joined, "mariadb"):
				return []byte("inactive\n"), errors.New("exit status 3")
			case name == "systemctl" && strings.Contains(joined, "cloudflared"):
				return []byte("active\n"), nil
			default:
				return nil, nil
			}
		},
	}

	status, err := exec.CheckServices(ctx)
	if err != nil {
		t.Fatalf("CheckServices() error = %v", err)
	}
	if status.Container != "running" || status.Apache != "active" || status.MariaDB != "inactive" ||
		status.SSH != "disabled" || status.WebTerminal != "disabled" || status.Cloudflared != "active" {
		t.Fatalf("unexpected ServiceStatus (optional disabled): %+v", status)
	}

	exec.sftpEnabled = true
	exec.webTerminalEnabled = true
	exec.run = func(_ context.Context, _ string, name string, args ...string) ([]byte, error) {
		joined := strings.Join(args, " ")
		switch {
		case name == "lxc" && len(args) > 0 && args[0] == "list":
			wantArgs := []string{"list", "^hosting-server$", "--format", "csv", "-c", "s"}
			if !slices.Equal(args, wantArgs) {
				t.Errorf("lxc list args = %v, want %v", args, wantArgs)
			}
			return []byte("RUNNING\n"), nil
		case strings.Contains(joined, "apache2"):
			return []byte("active\n"), nil
		case strings.Contains(joined, "mariadb"):
			return []byte("active\n"), nil
		case strings.Contains(joined, "ssh"):
			return []byte("active\n"), nil
		case name == "lxc" && strings.Contains(joined, "ttyd"):
			return nil, errors.New("not installed in container")
		case name == "systemctl" && strings.Contains(joined, "ttyd"):
			return []byte("active\n"), nil
		case name == "systemctl" && strings.Contains(joined, "cloudflared"):
			return []byte("inactive\n"), errors.New("exit status 3")
		default:
			return nil, nil
		}
	}

	status, err = exec.CheckServices(ctx)
	if err != nil {
		t.Fatalf("CheckServices(enabled) error = %v", err)
	}
	if status.Container != "running" || status.Apache != "active" || status.MariaDB != "active" ||
		status.SSH != "active" || status.WebTerminal != "active" || status.Cloudflared != "inactive" {
		t.Fatalf("unexpected ServiceStatus (optional enabled): %+v", status)
	}
}

func TestSystemHealthAndServiceControlExecutor(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	for _, svc := range []string{"apache2", "php8.2-fpm", "php8.3-fpm", "php8.4-fpm"} {
		if err := ValidateControllableService(svc); err != nil {
			t.Fatalf("ValidateControllableService(%q) = %v, want nil", svc, err)
		}
	}
	for _, badSvc := range []string{"mariadb", "mysql", "ssh", "ttyd", "apache2;rm -rf /", "../php8.3-fpm"} {
		if err := ValidateControllableService(badSvc); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("ValidateControllableService(%q) = %v, want ErrInvalidInput", badSvc, err)
		}
	}
	if !IsReadOnlySystemService("mariadb") || !IsReadOnlySystemService("ssh") || IsReadOnlySystemService("apache2") {
		t.Fatalf("unexpected IsReadOnlySystemService results")
	}
	for _, badAct := range []string{"stop", "disable", "reload;id", ""} {
		if err := ValidateServiceAction(badAct); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("ValidateServiceAction(%q) = %v, want ErrInvalidInput", badAct, err)
		}
	}

	rawOut := strings.Join([]string{
		"container=running",
		"disk_root=1000 250 750",
		"service|apache2|active|running|3600",
		"service|php8.3-fpm|active|running|120",
		"service|mariadb|active|running|7200",
		"service|ssh|inactive|dead|0",
	}, "\n")
	parsed := ParseSystemHealthOutput("hosting-server", rawOut)
	if parsed.State != "running" || !parsed.Disk.Available || parsed.Disk.Percent != 25.0 || len(parsed.Services) != 4 {
		t.Fatalf("unexpected ParseSystemHealthOutput: %+v", parsed)
	}
	if !parsed.Services[0].Controllable || parsed.Services[2].Controllable || parsed.Services[3].Controllable {
		t.Fatalf("unexpected Controllable flags: %+v", parsed.Services)
	}

	var called [][]string
	exec := &LinuxExecutor{
		scriptsDir:    "/usr/local/sbin/panel-scripts",
		baseDomain:    "example.my.id",
		containerName: "hosting-server",
		run: func(_ context.Context, _ string, name string, args ...string) ([]byte, error) {
			called = append(called, append([]string{name}, args...))
			return []byte("active\n"), nil
		},
	}
	state, err := exec.ControlService(ctx, "apache2", "reload")
	if err != nil || state != "active" {
		t.Fatalf("ControlService(apache2, reload) = %q, %v", state, err)
	}
	if len(called) != 1 || called[0][0] != "sudo" || !strings.HasSuffix(called[0][1], "service-control.sh") || called[0][2] != "apache2" || called[0][3] != "reload" {
		t.Fatalf("unexpected ControlService command: %+v", called)
	}
	if _, err := exec.ControlService(ctx, "mariadb", "restart"); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("ControlService(mariadb, restart) err = %v, want ErrInvalidInput", err)
	}
}

func TestGetDatabaseSizes(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	// LinuxExecutor tests.
	linuxExec, _, sqlFake := newTestLinuxExecutor(t, false)
	empty, err := linuxExec.GetDatabaseSizes(ctx, nil)
	if err != nil || len(empty) != 0 {
		t.Fatalf("empty GetDatabaseSizes = %v (err=%v), want empty map", empty, err)
	}
	if len(sqlFake.queries) != 0 {
		t.Fatalf("expected 0 SQL queries for empty db list, got %d", len(sqlFake.queries))
	}

	if _, err := linuxExec.GetDatabaseSizes(ctx, []string{"alice_ok", "bad;DROP"}); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("invalid identifier err = %v, want ErrInvalidInput", err)
	}
	if len(sqlFake.queries) != 0 {
		t.Fatalf("expected 0 SQL queries for invalid identifier, got %d", len(sqlFake.queries))
	}

	sqlFake.queryRows = []fakeSQLRow{
		{schema: "alice_app", size: 2048},
	}
	sizes, err := linuxExec.GetDatabaseSizes(ctx, []string{"alice_app", "alice_empty", "alice_app"})
	if err != nil {
		t.Fatalf("GetDatabaseSizes() error = %v", err)
	}
	if sizes["alice_app"] != 2048 || sizes["alice_empty"] != 0 || len(sizes) != 2 {
		t.Fatalf("unexpected sizes map: %+v", sizes)
	}
	if len(sqlFake.queries) != 1 {
		t.Fatalf("expected 1 batched query, got %d", len(sqlFake.queries))
	}
	if !strings.Contains(sqlFake.queries[0].query, "WHERE TABLE_SCHEMA IN (?, ?)") {
		t.Fatalf("unexpected query: %s", sqlFake.queries[0].query)
	}
	if len(sqlFake.queries[0].args) != 2 || sqlFake.queries[0].args[0] != "alice_app" || sqlFake.queries[0].args[1] != "alice_empty" {
		t.Fatalf("unexpected query args: %+v", sqlFake.queries[0].args)
	}

	sqlFake.queryErr = errors.New("mariadb offline")
	if _, err := linuxExec.GetDatabaseSizes(ctx, []string{"alice_app"}); err == nil {
		t.Fatal("expected error when SQL query fails")
	}

	// MockExecutor tests.
	mockExec, err := NewMockExecutor(testDevConfig(t.TempDir(), false))
	if err != nil {
		t.Fatalf("NewMockExecutor() error = %v", err)
	}
	mockEmpty, err := mockExec.GetDatabaseSizes(ctx, []string{})
	if err != nil || len(mockEmpty) != 0 {
		t.Fatalf("mock empty GetDatabaseSizes = %v (err=%v)", mockEmpty, err)
	}
	if _, err := mockExec.GetDatabaseSizes(ctx, []string{"bad-name"}); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("mock invalid identifier err = %v, want ErrInvalidInput", err)
	}
	mockExec.SetDatabaseSize("alice_app", 4096)
	mockSizes, err := mockExec.GetDatabaseSizes(ctx, []string{"alice_app", "alice_empty", "alice_app"})
	if err != nil {
		t.Fatalf("mock GetDatabaseSizes() error = %v", err)
	}
	if mockSizes["alice_app"] != 4096 || mockSizes["alice_empty"] != 0 || len(mockSizes) != 2 {
		t.Fatalf("unexpected mock sizes: %+v", mockSizes)
	}
}

func TestValidateDocrootAndPHPConfig(t *testing.T) {
	t.Parallel()

	for _, ok := range []string{"", "public", "app/public", "v1.2/public", "dist-2"} {
		if err := ValidateDocrootSubpath(ok); err != nil {
			t.Fatalf("ValidateDocrootSubpath(%q) unexpected error = %v", ok, err)
		}
	}
	for _, bad := range []string{"../etc", "/public", "public/", "a//b", "a\\b", ".logs", "public/.git", "pub lic", "a\x00b"} {
		if err := ValidateDocrootSubpath(bad); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("ValidateDocrootSubpath(%q) err = %v, want ErrInvalidInput", bad, err)
		}
	}

	if err := ValidatePHPConfig(PHPConfig{DisplayErrors: true, MemoryLimitMB: 256, MaxExecutionTime: 60, UploadMaxMB: 30}); err != nil {
		t.Fatalf("valid PHPConfig rejected: %v", err)
	}
	for _, badCfg := range []PHPConfig{
		{MemoryLimitMB: 32, MaxExecutionTime: 30, UploadMaxMB: 30},
		{MemoryLimitMB: 512, MaxExecutionTime: 30, UploadMaxMB: 30},
		{MemoryLimitMB: 128, MaxExecutionTime: 15, UploadMaxMB: 30},
		{MemoryLimitMB: 128, MaxExecutionTime: 300, UploadMaxMB: 30},
		{MemoryLimitMB: 128, MaxExecutionTime: 30, UploadMaxMB: 0},
		{MemoryLimitMB: 128, MaxExecutionTime: 30, UploadMaxMB: 96},
	} {
		if err := ValidatePHPConfig(badCfg); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("ValidatePHPConfig(%+v) err = %v, want ErrInvalidInput", badCfg, err)
		}
	}
}

func TestLinuxExecutorVhostPHPAndExtensionsArgs(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	linuxExec, cmds, _ := newTestLinuxExecutor(t, true)
	linuxExec.run = func(_ context.Context, stdin string, name string, args ...string) ([]byte, error) {
		*cmds = append(*cmds, recordedCmd{
			stdin: stdin,
			name:  name,
			args:  slices.Clone(args),
		})
		if len(args) >= 2 && args[1] == "--php-extensions" {
			return []byte("[PHP Modules]\nzip\ncurl\nmbstring\nCURL\n\n[Zend Modules]\nZend OPcache\n"), nil
		}
		return nil, nil
	}

	if err := linuxExec.UpdateVhostConfig(ctx, "alice01", "app", "8.4", VhostOptions{DocrootSubpath: "public", MaintenanceMode: true}); err != nil {
		t.Fatalf("UpdateVhostConfig() error = %v", err)
	}
	wantVhost := []string{"/usr/local/sbin/panel-scripts/add-vhost.sh", "alice01", "app", "example.my.id", "8.4", "--php-only", "--docroot", "public", "--maintenance", "on"}
	if len(*cmds) != 1 || (*cmds)[0].name != "sudo" || !slices.Equal((*cmds)[0].args, wantVhost) {
		t.Fatalf("unexpected UpdateVhostConfig cmd: %+v", *cmds)
	}

	if err := linuxExec.UpdateUserPHPConfig(ctx, "alice01", PHPConfig{DisplayErrors: true, MemoryLimitMB: 256, MaxExecutionTime: 60, UploadMaxMB: 30}); err != nil {
		t.Fatalf("UpdateUserPHPConfig() error = %v", err)
	}
	wantPHP := []string{"/usr/local/sbin/panel-scripts/provision-user.sh", "--update-php-config", "alice01", "on", "256", "60", "30"}
	if len(*cmds) != 2 || (*cmds)[1].name != "sudo" || !slices.Equal((*cmds)[1].args, wantPHP) {
		t.Fatalf("unexpected UpdateUserPHPConfig cmd: %+v", (*cmds)[1])
	}

	exts, err := linuxExec.ListPHPExtensions(ctx, "8.4")
	if err != nil {
		t.Fatalf("ListPHPExtensions() error = %v", err)
	}
	wantExtCmd := []string{"/usr/local/sbin/panel-scripts/system-health.sh", "--php-extensions", "8.4"}
	if len(*cmds) != 3 || (*cmds)[2].name != "sudo" || !slices.Equal((*cmds)[2].args, wantExtCmd) {
		t.Fatalf("unexpected ListPHPExtensions cmd: %+v", (*cmds)[2])
	}
	wantExts := []string{"curl", "mbstring", "Zend OPcache", "zip"}
	if !slices.Equal(exts, wantExts) {
		t.Fatalf("ListPHPExtensions() = %v, want %v", exts, wantExts)
	}

	if _, err := linuxExec.ListPHPExtensions(ctx, "7.4"); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("ListPHPExtensions(7.4) err = %v, want ErrInvalidInput", err)
	}
}

func TestLinuxAndMockExecutorDumpRestoreDatabase(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	linuxExec, cmds, _ := newTestLinuxExecutor(t, true)
	linuxExec.runStream = func(_ context.Context, stdin io.Reader, stdout io.Writer, name string, args ...string) ([]byte, error) {
		var inStr string
		if stdin != nil {
			b, readErr := io.ReadAll(stdin)
			if readErr != nil {
				return nil, readErr
			}
			inStr = string(b)
		}
		*cmds = append(*cmds, recordedCmd{stdin: inStr, name: name, args: slices.Clone(args)})
		if len(args) >= 2 && args[1] == "--dump-db" {
			_, err := io.WriteString(stdout, "CREATE TABLE t (id INT);\n")
			return nil, err
		}
		return nil, nil
	}

	// Reject invalid/reserved identifiers before calling script.
	for _, bad := range []string{"bad-name", "mysql", "information_schema", "a;id", ""} {
		var buf bytes.Buffer
		if err := linuxExec.DumpDatabase(ctx, bad, &buf, 1024); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("DumpDatabase(%q) err = %v, want ErrInvalidInput", bad, err)
		}
		if err := linuxExec.RestoreDatabase(ctx, bad, strings.NewReader("SELECT 1;")); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("RestoreDatabase(%q) err = %v, want ErrInvalidInput", bad, err)
		}
	}
	if len(*cmds) != 0 {
		t.Fatalf("expected 0 commands for invalid db identifiers, got %+v", *cmds)
	}

	var dumpBuf bytes.Buffer
	if err := linuxExec.DumpDatabase(ctx, "alice_app", &dumpBuf, 1024); err != nil {
		t.Fatalf("DumpDatabase() error = %v", err)
	}
	wantDumpArgs := []string{"/usr/local/sbin/panel-scripts/provision-user.sh", "--dump-db", "alice_app"}
	if len(*cmds) != 1 || (*cmds)[0].name != "sudo" || !slices.Equal((*cmds)[0].args, wantDumpArgs) {
		t.Fatalf("unexpected dump cmd: %+v", *cmds)
	}
	if !strings.Contains(dumpBuf.String(), "CREATE TABLE t") {
		t.Fatalf("unexpected dump output: %q", dumpBuf.String())
	}

	// Enforce maxBytes cap on dump output.
	var tinyBuf bytes.Buffer
	if err := linuxExec.DumpDatabase(ctx, "alice_app", &tinyBuf, 5); !errors.Is(err, ErrDumpTooLarge) {
		t.Fatalf("capped DumpDatabase err = %v, want ErrDumpTooLarge", err)
	}

	if err := linuxExec.RestoreDatabase(ctx, "alice_app", strings.NewReader("INSERT INTO t VALUES (1);")); err != nil {
		t.Fatalf("RestoreDatabase() error = %v", err)
	}
	wantRestoreArgs := []string{"/usr/local/sbin/panel-scripts/provision-user.sh", "--restore-db", "alice_app"}
	if len(*cmds) != 3 || (*cmds)[2].name != "sudo" || !slices.Equal((*cmds)[2].args, wantRestoreArgs) || (*cmds)[2].stdin != "INSERT INTO t VALUES (1);" {
		t.Fatalf("unexpected restore cmd: %+v", (*cmds)[2])
	}

	// MockExecutor dump & restore round-trip.
	mockExec, err := NewMockExecutor(testDevConfig(t.TempDir(), false))
	if err != nil {
		t.Fatalf("NewMockExecutor() error = %v", err)
	}
	if err := mockExec.CreateDatabase(ctx, "alice_app", "alice_app", "StrongPass123!"); err != nil {
		t.Fatalf("CreateDatabase() error = %v", err)
	}
	mockExec.SetDatabaseDump("alice_app", []byte("SELECT 42;\n"))
	var mockOut bytes.Buffer
	if err := mockExec.DumpDatabase(ctx, "alice_app", &mockOut, 1024); err != nil {
		t.Fatalf("mock DumpDatabase() error = %v", err)
	}
	if mockOut.String() != "SELECT 42;\n" {
		t.Fatalf("mock dump = %q, want SELECT 42;\\n", mockOut.String())
	}
	if err := mockExec.RestoreDatabase(ctx, "alice_app", strings.NewReader("SELECT 99;\n")); err != nil {
		t.Fatalf("mock RestoreDatabase() error = %v", err)
	}
	got, ok := mockExec.GetDatabaseDump("alice_app")
	if !ok || string(got) != "SELECT 99;\n" {
		t.Fatalf("mock restored dump = %q (ok=%v), want SELECT 99;\\n", string(got), ok)
	}
}

func TestGitDeployValidationAndRedaction(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	// Valid repo & branch names.
	for _, repo := range []string{"octocat/hello-world", "my_org/my.repo-1"} {
		if err := ValidateGitRepoFullName(repo); err != nil {
			t.Fatalf("expected valid repo %q, got %v", repo, err)
		}
	}
	for _, branch := range []string{"main", "release/v1.0", "feature_auth-2"} {
		if err := ValidateGitBranch(branch); err != nil {
			t.Fatalf("expected valid branch %q, got %v", branch, err)
		}
	}

	// Unsafe repo names.
	for _, bad := range []string{"", "noslash", "../evil", "a/../b", "-owner/repo", "owner/-repo", "owner/repo;rm", "a/b/c", "owner/repo$x"} {
		if err := ValidateGitRepoFullName(bad); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("expected ErrInvalidInput for repo %q, got %v", bad, err)
		}
	}
	// Unsafe branch names.
	for _, bad := range []string{"", "-main", "a..b", "a//b", "main@{0}", "feat/.hidden", "main/", "main.", "main.lock", "main;id", "main\nid"} {
		if err := ValidateGitBranch(bad); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("expected ErrInvalidInput for branch %q, got %v", bad, err)
		}
	}

	// LinuxExecutor passes token via stdin only and redacts token from output and errors.
	secretToken := "gho_super_secret_token_999"
	linuxExec, cmds, _ := newTestLinuxExecutor(t, false)
	linuxExec.run = func(_ context.Context, stdin string, name string, args ...string) ([]byte, error) {
		*cmds = append(*cmds, recordedCmd{stdin: stdin, name: name, args: args})
		return []byte("Cloning with " + secretToken + "\nHP_COMMIT_SHA=deadbee\nHP_COMMIT_MSG=fix auth\n"), nil
	}
	res, err := linuxExec.GitDeploy(ctx, GitDeployRequest{
		Username:     "alice",
		Subdomain:    "blog",
		RepoFullName: "octocat/blog",
		Branch:       "main",
		AccessToken:  secretToken,
	})
	if err != nil {
		t.Fatalf("LinuxExecutor.GitDeploy error = %v", err)
	}
	wantArgs := []string{"/usr/local/sbin/panel-scripts/provision-user.sh", "--git-deploy", "alice", "blog", "octocat/blog", "main", "8.3", "none"}
	if len(*cmds) != 1 || (*cmds)[0].name != "sudo" || !slices.Equal((*cmds)[0].args, wantArgs) {
		t.Fatalf("unexpected git deploy cmd: %+v", *cmds)
	}
	if (*cmds)[0].stdin != secretToken+"\n" {
		t.Fatalf("expected token via stdin, got %q", (*cmds)[0].stdin)
	}
	if res.CommitSHA != "deadbee" || res.CommitMessage != "fix auth" {
		t.Fatalf("unexpected markers parsed: %+v", res)
	}
	if strings.Contains(res.Output, secretToken) || !strings.Contains(res.Output, "[REDACTED]") {
		t.Fatalf("expected redacted token in output, got %q", res.Output)
	}

	// Error redaction check.
	linuxFail, _, _ := newTestLinuxExecutor(t, false)
	linuxFail.run = func(_ context.Context, _ string, _ string, _ ...string) ([]byte, error) {
		return []byte("fatal: auth failed for " + secretToken), errors.New("exit 128: " + secretToken)
	}
	_, failErr := linuxFail.GitDeploy(ctx, GitDeployRequest{
		Username:     "alice",
		Subdomain:    "blog",
		RepoFullName: "octocat/blog",
		Branch:       "main",
		AccessToken:  secretToken,
	})
	if failErr == nil || strings.Contains(failErr.Error(), secretToken) {
		t.Fatalf("expected redacted error, got %v", failErr)
	}

	// Preset validation & forwarding.
	for _, okPreset := range []string{"", "none", "composer_install"} {
		if err := ValidateGitPostDeployPreset(okPreset); err != nil {
			t.Fatalf("expected valid preset %q, got %v", okPreset, err)
		}
	}
	for _, badPreset := range []string{"rm -rf", "artisan", "composer_update", "composer_install;id"} {
		if err := ValidateGitPostDeployPreset(badPreset); !errors.Is(err, ErrInvalidInput) {
			t.Fatalf("expected ErrInvalidInput for preset %q, got %v", badPreset, err)
		}
	}
	*cmds = nil
	if _, err := linuxExec.GitDeploy(ctx, GitDeployRequest{
		Username:         "alice",
		Subdomain:        "blog",
		RepoFullName:     "octocat/blog",
		Branch:           "main",
		PHPVersion:       "8.4",
		PostDeployPreset: "composer_install",
		AccessToken:      secretToken,
	}); err != nil {
		t.Fatalf("LinuxExecutor.GitDeploy(composer_install) error = %v", err)
	}
	wantComposerArgs := []string{"/usr/local/sbin/panel-scripts/provision-user.sh", "--git-deploy", "alice", "blog", "octocat/blog", "main", "8.4", "composer_install"}
	if len(*cmds) != 1 || !slices.Equal((*cmds)[0].args, wantComposerArgs) {
		t.Fatalf("unexpected composer git deploy cmd: %+v", *cmds)
	}
	*cmds = nil
	if _, err := linuxExec.GitDeploy(ctx, GitDeployRequest{
		Username:         "alice",
		Subdomain:        "blog",
		RepoFullName:     "octocat/blog",
		Branch:           "main",
		PHPVersion:       "8.4",
		PostDeployPreset: "artisan",
		AccessToken:      secretToken,
	}); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for invalid preset, got %v", err)
	}
	if _, err := linuxExec.GitDeploy(ctx, GitDeployRequest{
		Username:         "alice",
		Subdomain:        "blog",
		RepoFullName:     "octocat/blog",
		Branch:           "main",
		PHPVersion:       "7.4",
		PostDeployPreset: "composer_install",
		AccessToken:      secretToken,
	}); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for invalid php version, got %v", err)
	}
	if len(*cmds) != 0 {
		t.Fatalf("expected 0 commands executed for invalid preset/php, got %+v", *cmds)
	}

	// MockExecutor writes marker file inside public_html.
	tmpDir := t.TempDir()
	mockExec, err := NewMockExecutor(testDevConfig(tmpDir, false))
	if err != nil {
		t.Fatalf("NewMockExecutor: %v", err)
	}
	mockRes, err := mockExec.GitDeploy(ctx, GitDeployRequest{
		Username:     "alice",
		Subdomain:    "blog",
		RepoFullName: "octocat/blog",
		Branch:       "main",
		AccessToken:  secretToken,
	})
	if err != nil {
		t.Fatalf("MockExecutor.GitDeploy: %v", err)
	}
	if mockRes.CommitSHA != "mock123" || strings.Contains(mockRes.Output, secretToken) {
		t.Fatalf("unexpected mock git deploy result: %+v", mockRes)
	}
}

func TestValidateCronCommandAndMockRun(t *testing.T) {
	t.Parallel()

	valid := [][2]string{
		{"laravel_schedule", ""},
		{"ci4_spark", "cache:clear"},
		{"ci4_spark", "mail:send_batch-1"},
		{"php_script", "cron.php"},
		{"php_script", "scripts/cleanup_daily.php"},
	}
	for _, tc := range valid {
		if err := ValidateCronCommand(tc[0], tc[1]); err != nil {
			t.Errorf("ValidateCronCommand(%q, %q) unexpected error: %v", tc[0], tc[1], err)
		}
	}

	invalid := [][2]string{
		{"laravel_schedule", "extra"},
		{"ci4_spark", ""},
		{"ci4_spark", "cache:clear;id"},
		{"ci4_spark", "-flag"},
		{"php_script", ""},
		{"php_script", "/etc/passwd.php"},
		{"php_script", "../secret.php"},
		{"php_script", "a/../b.php"},
		{"php_script", ".hidden/run.php"},
		{"php_script", "a//b.php"},
		{"php_script", "script.sh"},
		{"php_script", "-r.php"},
		{"bash", "id"},
	}
	for _, tc := range invalid {
		if err := ValidateCronCommand(tc[0], tc[1]); !errors.Is(err, ErrInvalidInput) {
			t.Errorf("ValidateCronCommand(%q, %q) err = %v, want ErrInvalidInput", tc[0], tc[1], err)
		}
	}

	mockExec, err := NewMockExecutor(testDevConfig(t.TempDir(), false))
	if err != nil {
		t.Fatalf("NewMockExecutor: %v", err)
	}
	mockExec.SetRunCronJobHook(func(_ context.Context, _ RunCronJobInput) (RunCronJobResult, error) {
		return RunCronJobResult{
			Output:     strings.Repeat("x", 5000),
			ExitCode:   0,
			DurationMS: 25,
		}, nil
	})
	res, err := mockExec.RunCronJob(context.Background(), RunCronJobInput{
		Username:      "alice",
		Subdomain:     "app",
		PHPVersion:    "8.3",
		CommandType:   "php_script",
		CommandTarget: "cron/job.php",
	})
	if err != nil {
		t.Fatalf("MockExecutor.RunCronJob: %v", err)
	}
	if len(res.Output) != maxCronOutputBytes {
		t.Fatalf("output length = %d, want %d", len(res.Output), maxCronOutputBytes)
	}
}

func TestValidateFrameworkActionAndMockRun(t *testing.T) {
	t.Parallel()

	valid := []string{
		"laravel_storage_link",
		"laravel_optimize_clear",
		"laravel_migrate",
		"ci4_cache_clear",
		"ci4_migrate",
	}
	for _, action := range valid {
		if err := ValidateFrameworkAction(action); err != nil {
			t.Errorf("ValidateFrameworkAction(%q) unexpected error: %v", action, err)
		}
	}

	invalid := []string{
		"",
		"laravel_migrate;id",
		"laravel_tinker",
		"ci4_spark",
		"storage:link",
		"../migrate",
		"laravel_optimize_clear --env=prod",
	}
	for _, action := range invalid {
		if err := ValidateFrameworkAction(action); !errors.Is(err, ErrInvalidInput) {
			t.Errorf("ValidateFrameworkAction(%q) err = %v, want ErrInvalidInput", action, err)
		}
	}

	mockExec, err := NewMockExecutor(testDevConfig(t.TempDir(), false))
	if err != nil {
		t.Fatalf("NewMockExecutor: %v", err)
	}
	mockExec.SetRunFrameworkActionHook(func(_ context.Context, _ RunFrameworkActionInput) (RunFrameworkActionResult, error) {
		return RunFrameworkActionResult{
			Output:     strings.Repeat("a", 5000),
			ExitCode:   0,
			DurationMS: 42,
		}, nil
	})
	res, err := mockExec.RunFrameworkAction(context.Background(), RunFrameworkActionInput{
		Username:   "alice",
		Subdomain:  "app",
		PHPVersion: "8.3",
		Action:     "laravel_optimize_clear",
	})
	if err != nil {
		t.Fatalf("MockExecutor.RunFrameworkAction: %v", err)
	}
	if len(res.Output) != maxCronOutputBytes {
		t.Fatalf("output length = %d, want %d", len(res.Output), maxCronOutputBytes)
	}
}
