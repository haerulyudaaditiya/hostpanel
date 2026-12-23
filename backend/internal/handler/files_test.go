package handler

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/service"
	"hostpanel/internal/store"
)

func doMultipartUploadParts(t *testing.T, srv *Server, dirPath string, parts []struct {
	name    string
	content []byte
}, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	if dirPath != "" {
		if err := writer.WriteField("path", dirPath); err != nil {
			t.Fatalf("write path field: %v", err)
		}
	}
	for _, item := range parts {
		part, err := writer.CreateFormFile("files", item.name)
		if err != nil {
			t.Fatalf("create form file %s: %v", item.name, err)
		}
		if _, err := part.Write(item.content); err != nil {
			t.Fatalf("write form file %s: %v", item.name, err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("close multipart writer: %v", err)
	}

	req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/panel/files/upload", &body)
	req.RemoteAddr = "198.51.100.10:12345"
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("Origin", testOrigin)
	req.Header.Set("X-Requested-With", "XMLHttpRequest")
	for _, ck := range cookies {
		req.AddCookie(ck)
	}

	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	return rec
}

func doMultipartUpload(t *testing.T, srv *Server, dirPath string, files map[string][]byte, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	parts := make([]struct {
		name    string
		content []byte
	}, 0, len(files))
	for name, content := range files {
		parts = append(parts, struct {
			name    string
			content []byte
		}{name: name, content: content})
	}
	return doMultipartUploadParts(t, srv, dirPath, parts, cookies...)
}

func buildZipBytes(t *testing.T, entries []struct {
	name    string
	content []byte
	mode    os.FileMode
}) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		hdr := &zip.FileHeader{
			Name:   e.name,
			Method: zip.Deflate,
		}
		if e.mode != 0 {
			hdr.SetMode(e.mode)
		} else {
			hdr.SetMode(0o644)
		}
		w, err := zw.CreateHeader(hdr)
		if err != nil {
			t.Fatalf("zip CreateHeader(%q): %v", e.name, err)
		}
		if _, err := w.Write(e.content); err != nil {
			t.Fatalf("zip Write(%q): %v", e.name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip Close: %v", err)
	}
	return buf.Bytes()
}

func TestPhase7AuthAndStatusGuards(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)

	registerUser(t, env.server, "Pending User", "pendf1@example.test", planID)
	pendCookie := loginCookie(t, env.server, "pendf1@example.test", "Password123!")

	suspUser, suspCookie := createActivePanelUser(t, env, "suspf1", "suspf1@example.test", planID)
	if _, err := env.store.UpdateUserStatus(context.Background(), suspUser.ID, store.UserStatusSuspended); err != nil {
		t.Fatalf("suspend user: %v", err)
	}

	routes := []struct {
		method string
		path   string
		body   any
	}{
		{http.MethodGet, "/api/panel/files", nil},
		{http.MethodGet, "/api/panel/files/content?path=/a.txt", nil},
		{http.MethodPut, "/api/panel/files/content", map[string]string{"path": "/a.txt", "content": "hi"}},
		{http.MethodPost, "/api/panel/files/mkdir", map[string]string{"path": "/", "name": "dir"}},
		{http.MethodPost, "/api/panel/files/rename", map[string]string{"from": "/a.txt", "to": "/b.txt"}},
		{http.MethodPost, "/api/panel/files/bulk-move", map[string]any{"paths": []string{"/a.txt"}, "dest_dir": "/dir"}},
		{http.MethodPost, "/api/panel/files/bulk-delete", map[string]any{"paths": []string{"/a.txt"}}},
		{http.MethodDelete, "/api/panel/files?path=/a.txt", nil},
		{http.MethodPost, "/api/panel/files/extract", map[string]string{"zip_path": "/a.zip", "dest_dir": "/"}},
		{http.MethodGet, "/api/panel/files/download?path=/a.txt", nil},
		{http.MethodGet, "/api/panel/logs", nil},
		{http.MethodGet, "/api/panel/logs/error", nil},
		{http.MethodDelete, "/api/panel/logs", nil},
		{http.MethodPost, "/api/panel/sftp/reset-password", map[string]string{}},
	}

	for _, r := range routes {
		unauth := doAPIRequest(t, env.server, r.method, r.path, r.body)
		if unauth.Code != http.StatusUnauthorized {
			t.Fatalf("unauth %s %s = %d, want 401", r.method, r.path, unauth.Code)
		}
		pend := doAPIRequest(t, env.server, r.method, r.path, r.body, pendCookie)
		if pend.Code != http.StatusForbidden || decodeErrorCode(t, pend) != "ACCOUNT_PENDING" {
			t.Fatalf("pending %s %s = %d (%s), want 403 ACCOUNT_PENDING", r.method, r.path, pend.Code, pend.Body.String())
		}
		susp := doAPIRequest(t, env.server, r.method, r.path, r.body, suspCookie)
		if susp.Code != http.StatusForbidden || decodeErrorCode(t, susp) != "ACCOUNT_SUSPENDED" {
			t.Fatalf("suspended %s %s = %d (%s), want 403 ACCOUNT_SUSPENDED", r.method, r.path, susp.Code, susp.Body.String())
		}
	}
}

func TestFileManagerCRUDAndMoveIntoSelf(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	aliceUser, aliceCookie := createActivePanelUser(t, env, "alicef1", "alicef1@example.test", planID)

	// Prepare .logs and .tmp at alice's root; both must be hidden from directory listing.
	aliceRoot := filepath.Join(env.cfg.DataDir, aliceUser.Username)
	if err := os.MkdirAll(filepath.Join(aliceRoot, ".logs"), 0o750); err != nil {
		t.Fatalf("mkdir .logs: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(aliceRoot, ".tmp"), 0o750); err != nil {
		t.Fatalf("mkdir .tmp: %v", err)
	}

	// mkdir /site and /site/sub
	mk1 := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/mkdir", map[string]string{"path": "/", "name": "site"}, aliceCookie)
	if mk1.Code != http.StatusCreated {
		t.Fatalf("mkdir /site = %d (%s)", mk1.Code, mk1.Body.String())
	}
	mk2 := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/mkdir", map[string]string{"path": "/site", "name": "sub"}, aliceCookie)
	if mk2.Code != http.StatusCreated {
		t.Fatalf("mkdir /site/sub = %d (%s)", mk2.Code, mk2.Body.String())
	}

	// Upload + edit + read content
	up := doMultipartUpload(t, env.server, "/site", map[string][]byte{"hello.txt": []byte("hello world")}, aliceCookie)
	if up.Code != http.StatusCreated {
		t.Fatalf("upload hello.txt = %d (%s)", up.Code, up.Body.String())
	}
	getRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files/content?path="+url.QueryEscape("/site/hello.txt"), nil, aliceCookie)
	if getRec.Code != http.StatusOK {
		t.Fatalf("GET content = %d (%s)", getRec.Code, getRec.Body.String())
	}
	var contentPayload struct {
		Data service.FileContentResponse `json:"data"`
	}
	if err := json.Unmarshal(getRec.Body.Bytes(), &contentPayload); err != nil {
		t.Fatalf("unmarshal content: %v", err)
	}
	if contentPayload.Data.Content != "hello world" {
		t.Fatalf("content = %q, want %q", contentPayload.Data.Content, "hello world")
	}

	putRec := doAPIRequest(t, env.server, http.MethodPut, "/api/panel/files/content", map[string]string{
		"path":    "/site/hello.txt",
		"content": "updated body",
	}, aliceCookie)
	if putRec.Code != http.StatusOK {
		t.Fatalf("PUT content = %d (%s)", putRec.Code, putRec.Body.String())
	}

	// Download checks Attachment + X-Content-Type-Options: nosniff
	dlRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files/download?path="+url.QueryEscape("/site/hello.txt"), nil, aliceCookie)
	if dlRec.Code != http.StatusOK {
		t.Fatalf("download = %d (%s)", dlRec.Code, dlRec.Body.String())
	}
	if !strings.HasPrefix(dlRec.Header().Get("Content-Disposition"), "attachment") {
		t.Fatalf("missing attachment Content-Disposition: %q", dlRec.Header().Get("Content-Disposition"))
	}
	if dlRec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing nosniff header: %q", dlRec.Header().Get("X-Content-Type-Options"))
	}
	if dlRec.Body.String() != "updated body" {
		t.Fatalf("download body = %q, want %q", dlRec.Body.String(), "updated body")
	}

	// Binary rejection on content read/write
	if err := os.WriteFile(filepath.Join(aliceRoot, "site", "bin.dat"), []byte{0x00, 0xff, 0xfe}, 0o600); err != nil {
		t.Fatalf("write binary file: %v", err)
	}
	binRead := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files/content?path=/site/bin.dat", nil, aliceCookie)
	if binRead.Code != http.StatusUnprocessableEntity {
		t.Fatalf("binary read = %d (%s), want 422", binRead.Code, binRead.Body.String())
	}

	// Rename & move-into-self rejection
	renRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/rename", map[string]string{
		"from": "/site/hello.txt",
		"to":   "/site/renamed.txt",
	}, aliceCookie)
	if renRec.Code != http.StatusOK {
		t.Fatalf("rename = %d (%s)", renRec.Code, renRec.Body.String())
	}
	selfRename := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/rename", map[string]string{
		"from": "/site",
		"to":   "/site/sub/moved",
	}, aliceCookie)
	if selfRename.Code != http.StatusBadRequest {
		t.Fatalf("move into self via rename = %d, want 400", selfRename.Code)
	}
	selfBulkMove := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/bulk-move", map[string]any{
		"paths":    []string{"/site"},
		"dest_dir": "/site/sub",
	}, aliceCookie)
	if selfBulkMove.Code != http.StatusBadRequest {
		t.Fatalf("move into self via bulk-move = %d, want 400", selfBulkMove.Code)
	}

	// List root hides .logs and .tmp
	listRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files?path=/", nil, aliceCookie)
	if listRec.Code != http.StatusOK {
		t.Fatalf("list root = %d (%s)", listRec.Code, listRec.Body.String())
	}
	var listPayload struct {
		Data service.FileListResponse `json:"data"`
	}
	if err := json.Unmarshal(listRec.Body.Bytes(), &listPayload); err != nil {
		t.Fatalf("unmarshal list: %v", err)
	}
	for _, entry := range listPayload.Data.Entries {
		if entry.Name == ".logs" || entry.Name == ".tmp" {
			t.Fatalf("internal directory %q leaked in root listing", entry.Name)
		}
	}

	// Delete file via DELETE /api/panel/files
	delRec := doAPIRequest(t, env.server, http.MethodDelete, "/api/panel/files?path="+url.QueryEscape("/site/renamed.txt"), nil, aliceCookie)
	if delRec.Code != http.StatusOK {
		t.Fatalf("delete file = %d (%s)", delRec.Code, delRec.Body.String())
	}
}

func TestFileManagerTraversalSymlinkAndInternalDirSecurity(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	aliceUser, aliceCookie := createActivePanelUser(t, env, "alicef2", "alicef2@example.test", planID)

	outsideDir := t.TempDir()
	outsideFile := filepath.Join(outsideDir, "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("top-secret"), 0o600); err != nil {
		t.Fatalf("write outside file: %v", err)
	}

	aliceRoot := filepath.Join(env.cfg.DataDir, aliceUser.Username)
	pubDir := filepath.Join(aliceRoot, "app", "public_html")
	logsDir := filepath.Join(aliceRoot, ".logs")
	tmpDir := filepath.Join(aliceRoot, ".tmp")
	for _, d := range []string{pubDir, logsDir, tmpDir} {
		if err := os.MkdirAll(d, 0o750); err != nil {
			t.Fatalf("mkdir %s: %v", d, err)
		}
	}
	if err := os.WriteFile(filepath.Join(logsDir, "error.log"), []byte("log-line"), 0o600); err != nil {
		t.Fatalf("write error.log: %v", err)
	}
	if err := os.WriteFile(filepath.Join(tmpDir, "sess"), []byte("php-sess"), 0o600); err != nil {
		t.Fatalf("write tmp sess: %v", err)
	}

	// Create symlinks escaping aliceRoot.
	symFile := filepath.Join(pubDir, "sym_secret.txt")
	symDir := filepath.Join(pubDir, "sym_dir")
	if err := os.Symlink(outsideFile, symFile); err != nil {
		t.Fatalf("symlink file: %v", err)
	}
	if err := os.Symlink(outsideDir, symDir); err != nil {
		t.Fatalf("symlink dir: %v", err)
	}

	// Listing /app/public_html must NOT expose symlinks.
	listRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files?path=/app/public_html", nil, aliceCookie)
	if listRec.Code != http.StatusOK {
		t.Fatalf("list public_html = %d (%s)", listRec.Code, listRec.Body.String())
	}
	var listPayload struct {
		Data service.FileListResponse `json:"data"`
	}
	if err := json.Unmarshal(listRec.Body.Bytes(), &listPayload); err != nil {
		t.Fatalf("unmarshal list: %v", err)
	}
	if len(listPayload.Data.Entries) != 0 {
		t.Fatalf("expected symlinks to be hidden from listing, got %+v", listPayload.Data.Entries)
	}

	traversalPaths := []string{
		"../../etc/passwd",
		"/../../etc/passwd",
		"/app/../../../etc/passwd",
		"app\\..\\..\\etc\\passwd",
		"/app/\x00evil",
	}
	for _, p := range traversalPaths {
		q := url.QueryEscape(p)
		if r := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files?path="+q, nil, aliceCookie); r.Code != http.StatusBadRequest {
			t.Fatalf("traversal list %q = %d, want 400", p, r.Code)
		}
		if r := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files/content?path="+q, nil, aliceCookie); r.Code != http.StatusBadRequest {
			t.Fatalf("traversal content %q = %d, want 400", p, r.Code)
		}
		if r := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files/download?path="+q, nil, aliceCookie); r.Code != http.StatusBadRequest {
			t.Fatalf("traversal download %q = %d, want 400", p, r.Code)
		}
		if r := doAPIRequest(t, env.server, http.MethodDelete, "/api/panel/files?path="+q, nil, aliceCookie); r.Code != http.StatusBadRequest {
			t.Fatalf("traversal delete %q = %d, want 400", p, r.Code)
		}
	}

	// Symlink escape attempts across read, write, download, delete, mkdir, upload.
	symlinkTargets := []string{
		"/app/public_html/sym_secret.txt",
		"/app/public_html/sym_dir/secret.txt",
	}
	for _, target := range symlinkTargets {
		q := url.QueryEscape(target)
		if r := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files/content?path="+q, nil, aliceCookie); r.Code != http.StatusForbidden {
			t.Fatalf("symlink content %q = %d (%s), want 403", target, r.Code, r.Body.String())
		}
		if r := doAPIRequest(t, env.server, http.MethodPut, "/api/panel/files/content", map[string]string{"path": target, "content": "pwn"}, aliceCookie); r.Code != http.StatusForbidden {
			t.Fatalf("symlink write %q = %d, want 403", target, r.Code)
		}
		if r := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files/download?path="+q, nil, aliceCookie); r.Code != http.StatusForbidden {
			t.Fatalf("symlink download %q = %d, want 403", target, r.Code)
		}
		if r := doAPIRequest(t, env.server, http.MethodDelete, "/api/panel/files?path="+q, nil, aliceCookie); r.Code != http.StatusForbidden {
			t.Fatalf("symlink delete %q = %d, want 403", target, r.Code)
		}
	}
	if r := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/mkdir", map[string]string{"path": "/app/public_html/sym_dir", "name": "pwn"}, aliceCookie); r.Code != http.StatusForbidden {
		t.Fatalf("symlink mkdir = %d, want 403", r.Code)
	}
	if r := doMultipartUpload(t, env.server, "/app/public_html/sym_dir", map[string][]byte{"pwn.txt": []byte("x")}, aliceCookie); r.Code != http.StatusForbidden {
		t.Fatalf("symlink upload = %d, want 403", r.Code)
	}
	// Verify outside file untouched.
	raw, err := os.ReadFile(outsideFile)
	if err != nil || string(raw) != "top-secret" {
		t.Fatalf("outside file was modified! content=%q err=%v", string(raw), err)
	}

	// Internal .logs and .tmp blocked across all file endpoints.
	for _, internal := range []string{"/.logs", "/.logs/error.log", "/.tmp", "/.tmp/sess"} {
		q := url.QueryEscape(internal)
		if r := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files?path="+q, nil, aliceCookie); r.Code != http.StatusForbidden {
			t.Fatalf("internal list %q = %d, want 403", internal, r.Code)
		}
		if r := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files/content?path="+q, nil, aliceCookie); r.Code != http.StatusForbidden {
			t.Fatalf("internal content %q = %d, want 403", internal, r.Code)
		}
		if r := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files/download?path="+q, nil, aliceCookie); r.Code != http.StatusForbidden {
			t.Fatalf("internal download %q = %d, want 403", internal, r.Code)
		}
		if r := doAPIRequest(t, env.server, http.MethodDelete, "/api/panel/files?path="+q, nil, aliceCookie); r.Code != http.StatusForbidden {
			t.Fatalf("internal delete %q = %d, want 403", internal, r.Code)
		}
	}
	// Root delete blocked.
	if r := doAPIRequest(t, env.server, http.MethodDelete, "/api/panel/files?path=/", nil, aliceCookie); r.Code != http.StatusBadRequest {
		t.Fatalf("root delete = %d, want 400", r.Code)
	}
}

func TestUploadAndZipSecurityLimits(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))

	// Create tight plan obeying schema CHECK (disk_quota_mb >= 10): 1 MB upload max, 10 MB disk quota.
	tightPlan, err := env.store.CreatePlan(ctx, store.PlanWrite{
		Name:         "Tight",
		PriceIDR:     10000,
		MaxDomains:   1,
		MaxDatabases: 1,
		DiskQuotaMB:  10,
		MaxUploadMB:  1,
		IsActive:     true,
	})
	if err != nil {
		t.Fatalf("CreatePlan: %v", err)
	}
	if capPlan := service.EffectiveMaxUploadMB(&store.Plan{MaxUploadMB: 120}); capPlan != 95 {
		t.Fatalf("EffectiveMaxUploadMB(120) = %d, want 95", capPlan)
	}

	aliceUser, aliceCookie := createActivePanelUser(t, env, "alicef3", "alicef3@example.test", tightPlan.ID)

	// Pre-populate 8 MiB file so remaining disk quota is 2 MiB.
	aliceRoot := filepath.Join(env.cfg.DataDir, aliceUser.Username)
	if err := os.MkdirAll(aliceRoot, 0o750); err != nil {
		t.Fatalf("mkdir aliceRoot: %v", err)
	}
	if err := os.WriteFile(filepath.Join(aliceRoot, "seed.bin"), bytes.Repeat([]byte("S"), 8*1024*1024), 0o600); err != nil {
		t.Fatalf("write seed.bin: %v", err)
	}

	// Upload exceeding max_upload_mb (1 MiB) -> 413.
	tooBig := bytes.Repeat([]byte("A"), 1024*1024+512*1024)
	rBig := doMultipartUpload(t, env.server, "/", map[string][]byte{"big.bin": tooBig}, aliceCookie)
	if rBig.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("upload > max_upload_mb = %d (%s), want 413", rBig.Code, rBig.Body.String())
	}

	// Two 900 KiB uploads fit within 1 MiB/upload & 2 MiB remaining quota; third 400 KiB exceeds 10 MiB disk_quota_mb.
	chunk900 := bytes.Repeat([]byte("B"), 900*1024)
	if r1 := doMultipartUpload(t, env.server, "/", map[string][]byte{"p1.bin": chunk900}, aliceCookie); r1.Code != http.StatusCreated {
		t.Fatalf("upload p1.bin = %d (%s)", r1.Code, r1.Body.String())
	}
	if r2 := doMultipartUpload(t, env.server, "/", map[string][]byte{"p2.bin": chunk900}, aliceCookie); r2.Code != http.StatusCreated {
		t.Fatalf("upload p2.bin = %d (%s)", r2.Code, r2.Body.String())
	}
	chunk400 := bytes.Repeat([]byte("C"), 400*1024)
	rQuota := doMultipartUpload(t, env.server, "/", map[string][]byte{"p3.bin": chunk400}, aliceCookie)
	if rQuota.Code != http.StatusForbidden || decodeErrorCode(t, rQuota) != "QUOTA_EXCEEDED" {
		t.Fatalf("upload exceeding disk_quota_mb = %d (%s), want 403 QUOTA_EXCEEDED", rQuota.Code, rQuota.Body.String())
	}

	// Duplicate filename in a single multipart batch must be rejected (prevents double-counting existingReclaimed).
	rDup := doMultipartUploadParts(t, env.server, "/", []struct {
		name    string
		content []byte
	}{
		{name: "seed.bin", content: []byte("x")},
		{name: "seed.bin", content: []byte("y")},
		{name: "bypass.bin", content: chunk400},
	}, aliceCookie)
	if rDup.Code != http.StatusBadRequest || decodeErrorCode(t, rDup) != "VALIDATION_ERROR" {
		t.Fatalf("duplicate upload filename = %d (%s), want 400 VALIDATION_ERROR", rDup.Code, rDup.Body.String())
	}
	if _, err := os.Lstat(filepath.Join(aliceRoot, "bypass.bin")); !os.IsNotExist(err) {
		t.Fatalf("duplicate filename upload wrote bypass.bin despite rejection")
	}

	// Clear uploads for ZIP extraction tests (~2 MiB quota remaining).
	if rDel := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/bulk-delete", map[string]any{
		"paths": []string{"/p1.bin", "/p2.bin"},
	}, aliceCookie); rDel.Code != http.StatusOK {
		t.Fatalf("cleanup uploads = %d (%s)", rDel.Code, rDel.Body.String())
	}
	if rMk := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/mkdir", map[string]string{"path": "/", "name": "extract_dest"}, aliceCookie); rMk.Code != http.StatusCreated {
		t.Fatalf("mkdir extract_dest = %d (%s)", rMk.Code, rMk.Body.String())
	}

	// 1) Zip Slip entry (../evil.txt)
	zipSlipBytes := buildZipBytes(t, []struct {
		name    string
		content []byte
		mode    os.FileMode
	}{
		{name: "../evil.txt", content: []byte("owned")},
	})
	if err := os.WriteFile(filepath.Join(aliceRoot, "slip.zip"), zipSlipBytes, 0o600); err != nil {
		t.Fatalf("write slip.zip: %v", err)
	}
	rSlip := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/extract", map[string]string{
		"zip_path": "/slip.zip",
		"dest_dir": "/extract_dest",
	}, aliceCookie)
	if rSlip.Code != http.StatusBadRequest || decodeErrorCode(t, rSlip) != "ZIP_SLIP" {
		t.Fatalf("zip slip = %d (%s), want 400 ZIP_SLIP", rSlip.Code, rSlip.Body.String())
	}
	if _, err := os.Lstat(filepath.Join(aliceRoot, "evil.txt")); !os.IsNotExist(err) {
		t.Fatalf("zip slip created evil.txt outside destination")
	}

	// 2) ZIP containing symlink entry
	zipSymBytes := buildZipBytes(t, []struct {
		name    string
		content []byte
		mode    os.FileMode
	}{
		{name: "badlink", content: []byte("/etc/passwd"), mode: os.ModeSymlink | 0o777},
	})
	if err := os.WriteFile(filepath.Join(aliceRoot, "sym.zip"), zipSymBytes, 0o600); err != nil {
		t.Fatalf("write sym.zip: %v", err)
	}
	rSym := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/extract", map[string]string{
		"zip_path": "/sym.zip",
		"dest_dir": "/extract_dest",
	}, aliceCookie)
	if rSym.Code != http.StatusBadRequest || decodeErrorCode(t, rSym) != "ZIP_SYMLINK_FORBIDDEN" {
		t.Fatalf("zip symlink = %d (%s), want 400 ZIP_SYMLINK_FORBIDDEN", rSym.Code, rSym.Body.String())
	}

	// 3) Zip Bomb: tiny compressed file (~5 KB) expanding to 3 MiB > 2 MiB disk_quota_mb
	bombBytes := buildZipBytes(t, []struct {
		name    string
		content []byte
		mode    os.FileMode
	}{
		{name: "ok.txt", content: []byte("small")},
		{name: "bomb.bin", content: bytes.Repeat([]byte{0}, 3*1024*1024)},
	})
	if err := os.WriteFile(filepath.Join(aliceRoot, "bomb.zip"), bombBytes, 0o600); err != nil {
		t.Fatalf("write bomb.zip: %v", err)
	}
	rBomb := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/extract", map[string]string{
		"zip_path": "/bomb.zip",
		"dest_dir": "/extract_dest",
	}, aliceCookie)
	if rBomb.Code != http.StatusForbidden || decodeErrorCode(t, rBomb) != "QUOTA_EXCEEDED" {
		t.Fatalf("zip bomb = %d (%s), want 403 QUOTA_EXCEEDED", rBomb.Code, rBomb.Body.String())
	}

	// 4) Valid ZIP extracts cleanly
	validZip := buildZipBytes(t, []struct {
		name    string
		content []byte
		mode    os.FileMode
	}{
		{name: "public/index.php", content: []byte("<?php echo 'ok';")},
	})
	if err := os.WriteFile(filepath.Join(aliceRoot, "ok.zip"), validZip, 0o600); err != nil {
		t.Fatalf("write ok.zip: %v", err)
	}
	rOk := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/extract", map[string]string{
		"zip_path": "/ok.zip",
		"dest_dir": "/extract_dest",
	}, aliceCookie)
	if rOk.Code != http.StatusOK {
		t.Fatalf("valid zip extract = %d (%s)", rOk.Code, rOk.Body.String())
	}
	extracted, err := os.ReadFile(filepath.Join(aliceRoot, "extract_dest", "public", "index.php"))
	if err != nil || string(extracted) != "<?php echo 'ok';" {
		t.Fatalf("unexpected extracted content: %q err=%v", string(extracted), err)
	}
}

func TestErrorLogTailClearAndSFTPResetGating(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	// Part A: SFTP_ENABLED=false + error log tailing/clearing.
	spyOff := &spyExecutor{}
	envOff := newTestEnvWithExecutor(t, false, spyOff, WithRateLimits(50, 50, time.Minute))
	aliceUser, aliceCookie := createActivePanelUser(t, envOff, "alicef4", "alicef4@example.test", firstPlanID(t, envOff.store))

	// Missing error.log returns empty cleanly.
	rMissing := doAPIRequest(t, envOff.server, http.MethodGet, "/api/panel/logs/error", nil, aliceCookie)
	if rMissing.Code != http.StatusOK {
		t.Fatalf("missing error.log = %d (%s)", rMissing.Code, rMissing.Body.String())
	}
	var missingPayload struct {
		Data service.ErrorLogResponse `json:"data"`
	}
	if err := json.Unmarshal(rMissing.Body.Bytes(), &missingPayload); err != nil {
		t.Fatalf("unmarshal missing log: %v", err)
	}
	if missingPayload.Data.Exists || len(missingPayload.Data.Lines) != 0 {
		t.Fatalf("expected empty nonexistent log, got %+v", missingPayload.Data)
	}

	// Write > 80 KiB error.log (larger than 64 KiB tail cap) and verify bounded tail.
	logsDir := filepath.Join(envOff.cfg.DataDir, aliceUser.Username, ".logs")
	if err := os.MkdirAll(logsDir, 0o750); err != nil {
		t.Fatalf("mkdir .logs: %v", err)
	}
	var logBuf bytes.Buffer
	for i := 1; i <= 1500; i++ {
		fmt.Fprintf(&logBuf, "[2026-12-09 10:00:%02d] [php:error] line number %04d padding padding padding padding\n", i%60, i)
	}
	logPath := filepath.Join(logsDir, "error.log")
	if err := os.WriteFile(logPath, logBuf.Bytes(), 0o600); err != nil {
		t.Fatalf("write error.log: %v", err)
	}

	rTail := doAPIRequest(t, envOff.server, http.MethodGet, "/api/panel/logs/error?lines=10", nil, aliceCookie)
	if rTail.Code != http.StatusOK {
		t.Fatalf("GET error log = %d (%s)", rTail.Code, rTail.Body.String())
	}
	var tailPayload struct {
		Data service.ErrorLogResponse `json:"data"`
	}
	if err := json.Unmarshal(rTail.Body.Bytes(), &tailPayload); err != nil {
		t.Fatalf("unmarshal tail log: %v", err)
	}
	if !tailPayload.Data.Exists || !tailPayload.Data.Truncated || len(tailPayload.Data.Lines) != 10 {
		t.Fatalf("expected 10 truncated lines, got exists=%v truncated=%v len=%d", tailPayload.Data.Exists, tailPayload.Data.Truncated, len(tailPayload.Data.Lines))
	}
	if !strings.Contains(tailPayload.Data.Lines[9], "line number 1500") {
		t.Fatalf("expected last line to be 1500, got %q", tailPayload.Data.Lines[9])
	}

	// Clear log truncates error.log.
	rClear := doAPIRequest(t, envOff.server, http.MethodDelete, "/api/panel/logs", nil, aliceCookie)
	if rClear.Code != http.StatusOK {
		t.Fatalf("DELETE /api/panel/logs = %d (%s)", rClear.Code, rClear.Body.String())
	}
	clearedBytes, err := os.ReadFile(logPath)
	if err != nil || len(clearedBytes) != 0 {
		t.Fatalf("expected truncated error.log, got len=%d err=%v", len(clearedBytes), err)
	}

	// SFTP reset blocked when SFTP_ENABLED=false.
	rSFTPOff := doAPIRequest(t, envOff.server, http.MethodPost, "/api/panel/sftp/reset-password", map[string]string{}, aliceCookie)
	if rSFTPOff.Code != http.StatusForbidden || decodeErrorCode(t, rSFTPOff) != "FEATURE_DISABLED" {
		t.Fatalf("SFTP reset when disabled = %d (%s), want 403 FEATURE_DISABLED", rSFTPOff.Code, rSFTPOff.Body.String())
	}
	if len(spyOff.calls) != 0 {
		t.Fatalf("expected 0 executor calls when SFTP disabled, got %v", spyOff.calls)
	}

	// Part B: SFTP_ENABLED=true resets SFTP password cleanly without logging password.
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "sftp_reset.db"))
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("close store: %v", closeErr)
		}
	})
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	cfg := config.Config{
		AppEnv:             config.EnvDev,
		AppBrandName:       "HostPanel",
		AppOrigin:          testOrigin,
		BaseDomain:         "example.my.id",
		PMAURL:             "https://pma.example.my.id",
		SFTPEnabled:        true,
		SFTPHost:           "sftp.example.my.id",
		SFTPPort:           2222,
		EnabledPHPVersions: []string{"8.2", "8.3", "8.4"},
		DefaultPHPVersion:  "8.3",
		JWTSecret:          "test-jwt-secret-key-at-least-32-characters-long",
		AdminName:          "Administrator",
		AdminUsername:      "admin",
		AdminEmail:         "admin@example.my.id",
		AdminPassword:      "AdminPassword123!",
		DataDir:            t.TempDir(),
	}
	if err := st.Seed(ctx, cfg); err != nil {
		t.Fatalf("seed: %v", err)
	}
	exec, err := executor.New(cfg)
	if err != nil {
		t.Fatalf("executor.New: %v", err)
	}
	t.Cleanup(func() {
		if closeErr := exec.Close(); closeErr != nil {
			t.Errorf("close exec: %v", closeErr)
		}
	})
	srv := NewServer(cfg, st, exec, WithRateLimits(50, 50, time.Minute))
	bob := registerUser(t, srv, "Bob", "bobf4@example.test", firstPlanID(t, st))
	if _, err := st.UpdateUserStatus(ctx, bob.ID, store.UserStatusActive); err != nil {
		t.Fatalf("activate bob: %v", err)
	}
	bobCookie := loginCookie(t, srv, "bobf4@example.test", "Password123!")

	rSFTPOn := doAPIRequest(t, srv, http.MethodPost, "/api/panel/sftp/reset-password", map[string]string{}, bobCookie)
	if rSFTPOn.Code != http.StatusOK {
		t.Fatalf("SFTP reset when enabled = %d (%s)", rSFTPOn.Code, rSFTPOn.Body.String())
	}
	var sftpPayload struct {
		Data service.SFTPResetResult `json:"data"`
	}
	if err := json.Unmarshal(rSFTPOn.Body.Bytes(), &sftpPayload); err != nil {
		t.Fatalf("unmarshal sftp result: %v", err)
	}
	if sftpPayload.Data.Username != bob.Username || len(sftpPayload.Data.Password) < 12 || sftpPayload.Data.Host != "sftp.example.my.id" || sftpPayload.Data.Port != 2222 {
		t.Fatalf("unexpected sftp reset response: %+v", sftpPayload.Data)
	}

	logs, _, err := st.ListAuditLogs(ctx, 10, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	if len(logs) == 0 || logs[0].Action != "sftp.reset_password" {
		t.Fatalf("expected sftp.reset_password audit log, got %+v", logs)
	}
	if strings.Contains(logs[0].Details, sftpPayload.Data.Password) {
		t.Fatalf("audit log leaked SFTP password")
	}
}

func TestLiveErrorAndAccessLogsSecurityAndFilters(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	env := newTestEnv(t, false, WithRateLimits(100, 100, time.Minute))
	planID := firstPlanID(t, env.store)
	aliceUser, aliceCookie := createActivePanelUser(t, env, "alicelog1", "alicelog1@example.test", planID)
	bobUser, _ := createActivePanelUser(t, env, "boblog1", "boblog1@example.test", planID)

	if _, err := env.store.CreateDomain(ctx, aliceUser.ID, "app1", "8.3"); err != nil {
		t.Fatalf("create alice domain: %v", err)
	}
	if _, err := env.store.CreateDomain(ctx, bobUser.ID, "bobsite", "8.3"); err != nil {
		t.Fatalf("create bob domain: %v", err)
	}

	// 1. Legacy subdomain without access.log returns 200 OK empty state (not 500).
	rLegacy := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/logs?type=access&subdomain=app1", nil, aliceCookie)
	if rLegacy.Code != http.StatusOK {
		t.Fatalf("legacy missing access.log = %d (%s)", rLegacy.Code, rLegacy.Body.String())
	}
	var legacyPayload struct {
		Data service.ErrorLogResponse `json:"data"`
	}
	if err := json.Unmarshal(rLegacy.Body.Bytes(), &legacyPayload); err != nil {
		t.Fatalf("unmarshal legacy access log: %v", err)
	}
	if legacyPayload.Data.Available || legacyPayload.Data.Exists || len(legacyPayload.Data.Lines) != 0 {
		t.Fatalf("expected unavailable empty access log, got %+v", legacyPayload.Data)
	}

	// 2. Anti-IDOR: Alice cannot query Bob's subdomain for access or error logs.
	for _, path := range []string{
		"/api/panel/logs?type=access&subdomain=bobsite",
		"/api/panel/logs?type=error&subdomain=bobsite",
	} {
		rIDOR := doAPIRequest(t, env.server, http.MethodGet, path, nil, aliceCookie)
		if rIDOR.Code != http.StatusNotFound || decodeErrorCode(t, rIDOR) != "NOT_FOUND" {
			t.Fatalf("IDOR %s = %d (%s), want 404 NOT_FOUND", path, rIDOR.Code, rIDOR.Body.String())
		}
	}

	// 3. Invalid subdomain or type/level/status rejected with 400 VALIDATION_ERROR.
	for _, badPath := range []string{
		"/api/panel/logs?type=access&subdomain=../etc",
		"/api/panel/logs?type=access&subdomain=a.b",
		"/api/panel/logs?type=system",
		"/api/panel/logs?type=error&level=panic",
		"/api/panel/logs?type=access&status=9xx",
	} {
		rBad := doAPIRequest(t, env.server, http.MethodGet, badPath, nil, aliceCookie)
		if rBad.Code != http.StatusBadRequest || decodeErrorCode(t, rBad) != "VALIDATION_ERROR" {
			t.Fatalf("bad query %s = %d (%s), want 400 VALIDATION_ERROR", badPath, rBad.Code, rBad.Body.String())
		}
	}

	// 4. Write > 600 KiB error.log + ANSI/control chars and verify 512 KiB cap, line clamp, sanitization & filters.
	logsDir := filepath.Join(env.cfg.DataDir, aliceUser.Username, ".logs")
	if err := os.MkdirAll(logsDir, 0o750); err != nil {
		t.Fatalf("mkdir .logs: %v", err)
	}
	var errBuf bytes.Buffer
	for i := 1; i <= 7000; i++ {
		fmt.Fprintf(&errBuf, "[2026-12-20 09:00:%02d] [php:notice] filler line %05d padding padding padding padding padding\n", i%60, i)
	}
	errBuf.WriteString("[2026-12-20 09:01:01] [php:error] \x1b[31mFatal\x1b[0m\tuncaught\x00\x07\u202e issue in /index.php\n")
	errBuf.WriteString("[2026-12-20 09:01:02] [php:warn] Deprecated\tcall in helper.php\n")
	errBuf.WriteString("[2026-12-20 09:01:03] [php:notice] Notice\tsoft check ok\n")
	if err := os.WriteFile(filepath.Join(logsDir, "error.log"), errBuf.Bytes(), 0o600); err != nil {
		t.Fatalf("write large error.log: %v", err)
	}

	rErrCap := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/logs?type=error&lines=999", nil, aliceCookie)
	if rErrCap.Code != http.StatusOK {
		t.Fatalf("GET large error.log = %d (%s)", rErrCap.Code, rErrCap.Body.String())
	}
	var errCapPayload struct {
		Data service.ErrorLogResponse `json:"data"`
	}
	if err := json.Unmarshal(rErrCap.Body.Bytes(), &errCapPayload); err != nil {
		t.Fatalf("unmarshal large error.log: %v", err)
	}
	if !errCapPayload.Data.Available || !errCapPayload.Data.Truncated || len(errCapPayload.Data.Lines) != 500 || errCapPayload.Data.MaxReadBytes != 512*1024 {
		t.Fatalf("unexpected large error.log metadata: available=%v truncated=%v len=%d max=%d", errCapPayload.Data.Available, errCapPayload.Data.Truncated, len(errCapPayload.Data.Lines), errCapPayload.Data.MaxReadBytes)
	}
	fatalLine := errCapPayload.Data.Lines[len(errCapPayload.Data.Lines)-3]
	if strings.Contains(fatalLine, "\x1b") || strings.ContainsRune(fatalLine, '\x00') || strings.ContainsRune(fatalLine, '\x07') || strings.ContainsRune(fatalLine, '\u202e') {
		t.Fatalf("control/ANSI characters were not stripped: %q", fatalLine)
	}
	if !strings.Contains(fatalLine, "Fatal\tuncaught issue in /index.php") {
		t.Fatalf("expected tab & printable text preserved, got %q", fatalLine)
	}

	rErrLevel := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/logs?type=error&level=error&q=index.php&lines=100", nil, aliceCookie)
	if rErrLevel.Code != http.StatusOK {
		t.Fatalf("GET filtered error.log = %d (%s)", rErrLevel.Code, rErrLevel.Body.String())
	}
	var errLevelPayload struct {
		Data service.ErrorLogResponse `json:"data"`
	}
	if err := json.Unmarshal(rErrLevel.Body.Bytes(), &errLevelPayload); err != nil {
		t.Fatalf("unmarshal filtered error.log: %v", err)
	}
	if len(errLevelPayload.Data.Lines) != 1 || !strings.Contains(errLevelPayload.Data.Lines[0], "Fatal") {
		t.Fatalf("expected 1 fatal error line, got %+v", errLevelPayload.Data.Lines)
	}

	// 5. Access log Combined format filtering by status group and q.
	accessContent := strings.Join([]string{
		`127.0.0.1 - - [20/Dec/2026:09:05:01 +0700] "GET / HTTP/1.1" 200 1024 "-" "curl/8.5"`,
		`127.0.0.1 - - [20/Dec/2026:09:05:02 +0700] "GET /login HTTP/1.1" 302 0 "-" "Mozilla/5.0"`,
		`127.0.0.1 - - [20/Dec/2026:09:05:03 +0700] "GET /missing HTTP/1.1" 404 512 "-" "Mozilla/5.0"`,
		`127.0.0.1 - - [20/Dec/2026:09:05:04 +0700] "POST /submit HTTP/1.1" 500 256 "-" "Mozilla/5.0"`,
	}, "\n") + "\n"
	accessPath := filepath.Join(logsDir, "app1-access.log")
	if err := os.WriteFile(accessPath, []byte(accessContent), 0o600); err != nil {
		t.Fatalf("write access.log: %v", err)
	}

	for _, tc := range []struct {
		query string
		want  int
	}{
		{"type=access&subdomain=app1&status=2xx3xx", 2},
		{"type=access&subdomain=app1&status=4xx", 1},
		{"type=access&subdomain=app1&status=5xx", 1},
		{"type=access&subdomain=app1&q=missing", 1},
	} {
		rec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/logs?"+tc.query, nil, aliceCookie)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET /api/panel/logs?%s = %d (%s)", tc.query, rec.Code, rec.Body.String())
		}
		var payload struct {
			Data service.ErrorLogResponse `json:"data"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
			t.Fatalf("unmarshal %s: %v", tc.query, err)
		}
		if !payload.Data.Available || len(payload.Data.Lines) != tc.want {
			t.Fatalf("%s: expected %d lines, got available=%v len=%d (%+v)", tc.query, tc.want, payload.Data.Available, len(payload.Data.Lines), payload.Data.Lines)
		}
	}

	// 6. Symlink escaping .logs is rejected with 403 SYMLINK_FORBIDDEN.
	outsideFile := filepath.Join(t.TempDir(), "secret.log")
	if err := os.WriteFile(outsideFile, []byte("secret"), 0o600); err != nil {
		t.Fatalf("write outside file: %v", err)
	}
	if err := os.Remove(accessPath); err != nil {
		t.Fatalf("remove access.log: %v", err)
	}
	if err := os.Symlink(outsideFile, accessPath); err != nil {
		t.Fatalf("symlink access.log: %v", err)
	}
	rSymlink := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/logs?type=access&subdomain=app1", nil, aliceCookie)
	if rSymlink.Code != http.StatusForbidden || decodeErrorCode(t, rSymlink) != "SYMLINK_FORBIDDEN" {
		t.Fatalf("symlink access.log = %d (%s), want 403 SYMLINK_FORBIDDEN", rSymlink.Code, rSymlink.Body.String())
	}
}

func TestSFTPResetSecurityGuards(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	spy := newSpyExecutor(t)
	cfg := config.Config{
		AppEnv:             config.EnvDev,
		AppBrandName:       "HostPanel",
		AppOrigin:          testOrigin,
		BaseDomain:         "example.my.id",
		PMAURL:             "https://pma.example.my.id",
		SFTPEnabled:        true,
		SFTPHost:           "sftp.example.my.id",
		SFTPPort:           2222,
		EnabledPHPVersions: []string{"8.2", "8.3", "8.4"},
		DefaultPHPVersion:  "8.3",
		JWTSecret:          "test-jwt-secret-key-at-least-32-characters-long",
		AdminName:          "Administrator",
		AdminUsername:      "admin",
		AdminEmail:         "admin@example.my.id",
		AdminPassword:      "AdminPassword123!",
		DataDir:            t.TempDir(),
	}
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "sftp_guards.db"))
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("close store: %v", closeErr)
		}
	})
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	if err := st.Seed(ctx, cfg); err != nil {
		t.Fatalf("seed: %v", err)
	}

	srv := NewServer(cfg, st, spy, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, st)
	adminCookie := loginCookie(t, srv, "admin@example.my.id", "AdminPassword123!")

	activeUser := registerUser(t, srv, "Active SFTP", "sftpactive@example.test", planID)
	if _, err := st.MarkEmailVerified(ctx, activeUser.ID); err != nil {
		t.Fatalf("verify active: %v", err)
	}
	if _, err := st.UpdateUserStatus(ctx, activeUser.ID, store.UserStatusActive); err != nil {
		t.Fatalf("activate activeUser: %v", err)
	}
	activeCookie := loginCookie(t, srv, "sftpactive@example.test", "Password123!")

	pendingUser := registerUser(t, srv, "Pending SFTP", "sftppending@example.test", planID)
	pendingCookie := loginCookie(t, srv, pendingUser.Email, "Password123!")

	suspendedUser := registerUser(t, srv, "Suspended SFTP", "sftpsuspended@example.test", planID)
	billingReason := store.SuspendReasonBilling
	if _, err := st.UpdateUserStatusAndReason(ctx, suspendedUser.ID, store.UserStatusSuspended, &billingReason); err != nil {
		t.Fatalf("suspend user: %v", err)
	}
	suspendedCookie := loginCookie(t, srv, suspendedUser.Email, "Password123!")

	// 1. Active client resets SFTP password cleanly and receives it once.
	okRec := doAPIRequest(t, srv, http.MethodPost, "/api/panel/sftp/reset-password", map[string]string{}, activeCookie)
	if okRec.Code != http.StatusOK {
		t.Fatalf("active SFTP reset = %d (%s), want 200", okRec.Code, okRec.Body.String())
	}
	var okPayload struct {
		Data service.SFTPResetResult `json:"data"`
	}
	if err := json.Unmarshal(okRec.Body.Bytes(), &okPayload); err != nil {
		t.Fatalf("unmarshal sftp reset: %v", err)
	}
	if okPayload.Data.Username != activeUser.Username || len(okPayload.Data.Password) < 12 {
		t.Fatalf("unexpected SFTP reset result: %+v", okPayload.Data)
	}
	if len(spy.resetSFTPCalls) != 1 || spy.resetSFTPCalls[0] != activeUser.Username+":"+okPayload.Data.Password {
		t.Fatalf("unexpected executor ResetSFTPPassword calls: %v", spy.resetSFTPCalls)
	}
	logs, _, err := st.ListAuditLogs(ctx, 10, 0)
	if err != nil {
		t.Fatalf("ListAuditLogs: %v", err)
	}
	if len(logs) == 0 || logs[0].Action != "sftp.reset_password" || strings.Contains(logs[0].Details, okPayload.Data.Password) {
		t.Fatalf("unexpected audit log for SFTP reset: %+v", logs)
	}

	// 2. Admin impersonation is blocked by BlockDuringImpersonation.
	impRec := doAPIRequest(t, srv, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(activeUser.ID, 10)+"/impersonate", map[string]any{}, adminCookie)
	if impRec.Code != http.StatusOK {
		t.Fatalf("impersonate activeUser = %d (%s)", impRec.Code, impRec.Body.String())
	}
	impCookie := findCookie(impRec, "hp_session")
	if impCookie == nil {
		t.Fatal("missing impersonation cookie")
	}
	impBlocked := doAPIRequest(t, srv, http.MethodPost, "/api/panel/sftp/reset-password", map[string]string{}, impCookie)
	if impBlocked.Code != http.StatusForbidden || decodeErrorCode(t, impBlocked) != "FORBIDDEN" || !strings.Contains(impBlocked.Body.String(), "impersonation") {
		t.Fatalf("impersonated SFTP reset = %d (%s), want 403 FORBIDDEN (impersonation)", impBlocked.Code, impBlocked.Body.String())
	}

	// 3. Admin role calling client SFTP reset directly is rejected.
	adminBlocked := doAPIRequest(t, srv, http.MethodPost, "/api/panel/sftp/reset-password", map[string]string{}, adminCookie)
	if adminBlocked.Code != http.StatusForbidden || decodeErrorCode(t, adminBlocked) != "FORBIDDEN" {
		t.Fatalf("admin SFTP reset = %d (%s), want 403 FORBIDDEN", adminBlocked.Code, adminBlocked.Body.String())
	}

	// 4. Pending and suspended clients are blocked.
	pendBlocked := doAPIRequest(t, srv, http.MethodPost, "/api/panel/sftp/reset-password", map[string]string{}, pendingCookie)
	if pendBlocked.Code != http.StatusForbidden || decodeErrorCode(t, pendBlocked) != "ACCOUNT_PENDING" {
		t.Fatalf("pending SFTP reset = %d (%s), want 403 ACCOUNT_PENDING", pendBlocked.Code, pendBlocked.Body.String())
	}
	suspBlocked := doAPIRequest(t, srv, http.MethodPost, "/api/panel/sftp/reset-password", map[string]string{}, suspendedCookie)
	if suspBlocked.Code != http.StatusForbidden || decodeErrorCode(t, suspBlocked) != "ACCOUNT_SUSPENDED" {
		t.Fatalf("suspended SFTP reset = %d (%s), want 403 ACCOUNT_SUSPENDED", suspBlocked.Code, suspBlocked.Body.String())
	}
	if len(spy.resetSFTPCalls) != 1 {
		t.Fatalf("expected no additional ResetSFTPPassword calls on blocked requests, got %v", spy.resetSFTPCalls)
	}

	// 5. Rate limiter blocks after 5 calls per window (1 already used above, 4 more succeed, 6th returns 429).
	for i := range 4 {
		rec := doAPIRequest(t, srv, http.MethodPost, "/api/panel/sftp/reset-password", map[string]string{}, activeCookie)
		if rec.Code != http.StatusOK {
			t.Fatalf("SFTP reset #%d = %d (%s), want 200", i+2, rec.Code, rec.Body.String())
		}
	}
	rateBlocked := doAPIRequest(t, srv, http.MethodPost, "/api/panel/sftp/reset-password", map[string]string{}, activeCookie)
	if rateBlocked.Code != http.StatusTooManyRequests || decodeErrorCode(t, rateBlocked) != "RATE_LIMITED" {
		t.Fatalf("6th SFTP reset = %d (%s), want 429 RATE_LIMITED", rateBlocked.Code, rateBlocked.Body.String())
	}
}

func assertNoAtomicTempFiles(t *testing.T, dir string) {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("ReadDir(%s): %v", dir, err)
	}
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".hostpanel-tmp-") {
			t.Fatalf("leftover temp file %q found in %s", entry.Name(), dir)
		}
	}
}

func TestFileManagerAtomicOverwriteReadOnlyAndSymlinkRejection(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	aliceUser, aliceCookie := createActivePanelUser(t, env, "aliceatom", "aliceatom@example.test", planID)

	aliceRoot := filepath.Join(env.cfg.DataDir, aliceUser.Username)
	siteDir := filepath.Join(aliceRoot, "site")
	if err := os.MkdirAll(siteDir, 0o770); err != nil {
		t.Fatalf("mkdir siteDir: %v", err)
	}

	// 1. PUT /api/panel/files/content overwrites a read-only (0444) file atomically.
	editPath := filepath.Join(siteDir, "sftp-edit.php")
	if err := os.WriteFile(editPath, []byte("<?php echo 'old';"), 0o444); err != nil {
		t.Fatalf("write sftp-edit.php: %v", err)
	}
	putRec := doAPIRequest(t, env.server, http.MethodPut, "/api/panel/files/content", map[string]string{
		"path":    "/site/sftp-edit.php",
		"content": "<?php echo 'updated';",
	}, aliceCookie)
	if putRec.Code != http.StatusOK {
		t.Fatalf("PUT read-only file = %d (%s), want 200", putRec.Code, putRec.Body.String())
	}
	gotEdit, err := os.ReadFile(editPath)
	if err != nil {
		t.Fatalf("read sftp-edit.php: %v", err)
	}
	if string(gotEdit) != "<?php echo 'updated';" {
		t.Fatalf("sftp-edit.php content = %q, want updated PHP", string(gotEdit))
	}
	editInfo, err := os.Lstat(editPath)
	if err != nil {
		t.Fatalf("lstat sftp-edit.php: %v", err)
	}
	if editInfo.Mode().Perm()&0o200 == 0 || editInfo.Mode().Perm()&0o007 != 0 {
		t.Fatalf("unexpected replaced file mode %04o", editInfo.Mode().Perm())
	}
	assertNoAtomicTempFiles(t, siteDir)

	// 2. POST /api/panel/files/upload overwrites a read-only (0444) file atomically.
	uploadPath := filepath.Join(siteDir, "sftp-upload.txt")
	if err := os.WriteFile(uploadPath, []byte("old-upload"), 0o444); err != nil {
		t.Fatalf("write sftp-upload.txt: %v", err)
	}
	upRec := doMultipartUpload(t, env.server, "/site", map[string][]byte{
		"sftp-upload.txt": []byte("new-upload"),
	}, aliceCookie)
	if upRec.Code != http.StatusCreated {
		t.Fatalf("upload overwrite read-only file = %d (%s), want 201", upRec.Code, upRec.Body.String())
	}
	gotUpload, err := os.ReadFile(uploadPath)
	if err != nil {
		t.Fatalf("read sftp-upload.txt: %v", err)
	}
	if string(gotUpload) != "new-upload" {
		t.Fatalf("sftp-upload.txt content = %q, want new-upload", string(gotUpload))
	}
	assertNoAtomicTempFiles(t, siteDir)

	// 3. POST /api/panel/files/extract overwrites a read-only (0444) file atomically.
	zipTargetPath := filepath.Join(siteDir, "sftp-zip.txt")
	if err := os.WriteFile(zipTargetPath, []byte("old-zip"), 0o444); err != nil {
		t.Fatalf("write sftp-zip.txt: %v", err)
	}
	overwriteZip := buildZipBytes(t, []struct {
		name    string
		content []byte
		mode    os.FileMode
	}{
		{name: "sftp-zip.txt", content: []byte("new-zip")},
	})
	if err := os.WriteFile(filepath.Join(aliceRoot, "overwrite.zip"), overwriteZip, 0o660); err != nil {
		t.Fatalf("write overwrite.zip: %v", err)
	}
	extRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/extract", map[string]string{
		"zip_path": "/overwrite.zip",
		"dest_dir": "/site",
	}, aliceCookie)
	if extRec.Code != http.StatusOK {
		t.Fatalf("extract overwrite read-only file = %d (%s), want 200", extRec.Code, extRec.Body.String())
	}
	gotZip, err := os.ReadFile(zipTargetPath)
	if err != nil {
		t.Fatalf("read sftp-zip.txt: %v", err)
	}
	if string(gotZip) != "new-zip" {
		t.Fatalf("sftp-zip.txt content = %q, want new-zip", string(gotZip))
	}
	assertNoAtomicTempFiles(t, siteDir)

	// 4. Symlink targets are strictly rejected and never overwritten or followed.
	outsideDir := t.TempDir()
	outsideFile := filepath.Join(outsideDir, "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("outside-secret"), 0o600); err != nil {
		t.Fatalf("write outsideFile: %v", err)
	}
	linkPath := filepath.Join(siteDir, "link.txt")
	if err := os.Symlink(outsideFile, linkPath); err != nil {
		t.Fatalf("create symlink: %v", err)
	}

	symEdit := doAPIRequest(t, env.server, http.MethodPut, "/api/panel/files/content", map[string]string{
		"path":    "/site/link.txt",
		"content": "pwned",
	}, aliceCookie)
	if symEdit.Code != http.StatusForbidden || decodeErrorCode(t, symEdit) != "SYMLINK_FORBIDDEN" {
		t.Fatalf("PUT symlink = %d (%s), want 403 SYMLINK_FORBIDDEN", symEdit.Code, symEdit.Body.String())
	}

	symUp := doMultipartUpload(t, env.server, "/site", map[string][]byte{
		"link.txt": []byte("pwned"),
	}, aliceCookie)
	if symUp.Code != http.StatusForbidden || decodeErrorCode(t, symUp) != "SYMLINK_FORBIDDEN" {
		t.Fatalf("upload symlink = %d (%s), want 403 SYMLINK_FORBIDDEN", symUp.Code, symUp.Body.String())
	}

	symZip := buildZipBytes(t, []struct {
		name    string
		content []byte
		mode    os.FileMode
	}{
		{name: "link.txt", content: []byte("pwned")},
	})
	if err := os.WriteFile(filepath.Join(aliceRoot, "sym-overwrite.zip"), symZip, 0o660); err != nil {
		t.Fatalf("write sym-overwrite.zip: %v", err)
	}
	symExt := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/extract", map[string]string{
		"zip_path": "/sym-overwrite.zip",
		"dest_dir": "/site",
	}, aliceCookie)
	if symExt.Code != http.StatusForbidden || decodeErrorCode(t, symExt) != "SYMLINK_FORBIDDEN" {
		t.Fatalf("extract symlink = %d (%s), want 403 SYMLINK_FORBIDDEN", symExt.Code, symExt.Body.String())
	}

	gotOutside, err := os.ReadFile(outsideFile)
	if err != nil {
		t.Fatalf("read outsideFile: %v", err)
	}
	if string(gotOutside) != "outside-secret" {
		t.Fatalf("outsideFile was modified: %q", string(gotOutside))
	}
	linkInfo, err := os.Lstat(linkPath)
	if err != nil {
		t.Fatalf("lstat linkPath: %v", err)
	}
	if linkInfo.Mode()&os.ModeSymlink == 0 {
		t.Fatalf("link.txt is no longer a symlink")
	}
	assertNoAtomicTempFiles(t, siteDir)
}

type deadlineRecorder struct {
	*httptest.ResponseRecorder
	readDeadline  time.Time
	writeDeadline time.Time
}

func (r *deadlineRecorder) SetReadDeadline(t time.Time) error {
	r.readDeadline = t
	return nil
}

func (r *deadlineRecorder) SetWriteDeadline(t time.Time) error {
	r.writeDeadline = t
	return nil
}

func TestUploadAndDownloadExtendHTTPDeadlines(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	_, aliceCookie := createActivePanelUser(t, env, "alicedl", "alicedl@example.test", planID)

	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	if err := mw.WriteField("path", "/"); err != nil {
		t.Fatalf("WriteField: %v", err)
	}
	part, err := mw.CreateFormFile("files", "deadline.txt")
	if err != nil {
		t.Fatalf("CreateFormFile: %v", err)
	}
	wantContent := []byte("deadline-test-payload")
	if _, err := part.Write(wantContent); err != nil {
		t.Fatalf("write part: %v", err)
	}
	if err := mw.Close(); err != nil {
		t.Fatalf("close multipart writer: %v", err)
	}

	uploadReq := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/panel/files/upload", &body)
	uploadReq.Header.Set("Content-Type", mw.FormDataContentType())
	uploadReq.Header.Set("Origin", env.cfg.AppOrigin)
	uploadReq.Header.Set("X-Requested-With", "XMLHttpRequest")
	uploadReq.AddCookie(aliceCookie)

	uploadRec := &deadlineRecorder{ResponseRecorder: httptest.NewRecorder()}
	beforeUpload := time.Now()
	env.server.Echo.ServeHTTP(uploadRec, uploadReq)
	if uploadRec.Code != http.StatusCreated {
		t.Fatalf("upload status = %d (%s), want 201", uploadRec.Code, uploadRec.Body.String())
	}
	if uploadRec.readDeadline.Before(beforeUpload.Add(4 * time.Minute)) {
		t.Fatalf("upload readDeadline = %v, want >= %v", uploadRec.readDeadline, beforeUpload.Add(4*time.Minute))
	}
	if uploadRec.writeDeadline.Before(beforeUpload.Add(4 * time.Minute)) {
		t.Fatalf("upload writeDeadline = %v, want >= %v", uploadRec.writeDeadline, beforeUpload.Add(4*time.Minute))
	}

	dlReq := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/panel/files/download?path="+url.QueryEscape("/deadline.txt"), nil)
	dlReq.AddCookie(aliceCookie)

	dlRec := &deadlineRecorder{ResponseRecorder: httptest.NewRecorder()}
	beforeDownload := time.Now()
	env.server.Echo.ServeHTTP(dlRec, dlReq)
	if dlRec.Code != http.StatusOK {
		t.Fatalf("download status = %d (%s), want 200", dlRec.Code, dlRec.Body.String())
	}
	if !bytes.Equal(dlRec.Body.Bytes(), wantContent) {
		t.Fatalf("download body = %q, want %q", dlRec.Body.String(), string(wantContent))
	}
	if dlRec.writeDeadline.Before(beforeDownload.Add(4 * time.Minute)) {
		t.Fatalf("download writeDeadline = %v, want >= %v", dlRec.writeDeadline, beforeDownload.Add(4*time.Minute))
	}
}

func readZipMap(t *testing.T, raw []byte) map[string]string {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		t.Fatalf("zip.NewReader: %v", err)
	}
	out := make(map[string]string, len(zr.File))
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			out[f.Name] = "<DIR>"
			continue
		}
		rc, err := f.Open()
		if err != nil {
			t.Fatalf("open zip entry %s: %v", f.Name, err)
		}
		var buf bytes.Buffer
		if _, err := buf.ReadFrom(rc); err != nil {
			if closeErr := rc.Close(); closeErr != nil {
				t.Errorf("close zip entry %s after read error: %v", f.Name, closeErr)
			}
			t.Fatalf("read zip entry %s: %v", f.Name, err)
		}
		if err := rc.Close(); err != nil {
			t.Fatalf("close zip entry %s: %v", f.Name, err)
		}
		out[f.Name] = buf.String()
	}
	return out
}

func TestCompressFilesAndSecurity(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	tightPlan, err := env.store.CreatePlan(ctx, store.PlanWrite{
		Name:         "ZipPlan",
		PriceIDR:     10000,
		MaxDomains:   1,
		MaxDatabases: 1,
		DiskQuotaMB:  10,
		MaxUploadMB:  1,
		IsActive:     true,
	})
	if err != nil {
		t.Fatalf("CreatePlan: %v", err)
	}
	aliceUser, aliceCookie := createActivePanelUser(t, env, "alicezip", "alicezip@example.test", tightPlan.ID)
	aliceRoot := filepath.Join(env.cfg.DataDir, aliceUser.Username)
	if err := os.MkdirAll(filepath.Join(aliceRoot, "site", "empty"), 0o770); err != nil {
		t.Fatalf("mkdir site/empty: %v", err)
	}
	if err := os.WriteFile(filepath.Join(aliceRoot, "site", "index.php"), []byte("<?php echo 'hi';"), 0o660); err != nil {
		t.Fatalf("write index.php: %v", err)
	}
	if err := os.WriteFile(filepath.Join(aliceRoot, "note.txt"), []byte("hello note"), 0o660); err != nil {
		t.Fatalf("write note.txt: %v", err)
	}

	// Bulk compress folder + file with auto .zip suffix and deadline extension.
	payload, err := json.Marshal(map[string]any{
		"paths":        []string{"/site", "/note.txt"},
		"dest_dir":     "/",
		"archive_name": "bundle",
	})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, "/api/panel/files/compress", bytes.NewReader(payload))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", env.cfg.AppOrigin)
	req.Header.Set("X-Requested-With", "XMLHttpRequest")
	req.AddCookie(aliceCookie)

	rec := &deadlineRecorder{ResponseRecorder: httptest.NewRecorder()}
	beforeCompress := time.Now()
	env.server.Echo.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("compress status = %d (%s), want 201", rec.Code, rec.Body.String())
	}
	if rec.writeDeadline.Before(beforeCompress.Add(4 * time.Minute)) {
		t.Fatalf("compress writeDeadline = %v, want >= %v", rec.writeDeadline, beforeCompress.Add(4*time.Minute))
	}
	var compResp struct {
		Data service.CompressResult `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &compResp); err != nil {
		t.Fatalf("unmarshal compress resp: %v", err)
	}
	if compResp.Data.Name != "bundle.zip" || compResp.Data.Path != "/bundle.zip" || compResp.Data.FilesArchived != 2 {
		t.Fatalf("unexpected compress result: %+v", compResp.Data)
	}

	rawZip, err := os.ReadFile(filepath.Join(aliceRoot, "bundle.zip"))
	if err != nil {
		t.Fatalf("read bundle.zip: %v", err)
	}
	contents := readZipMap(t, rawZip)
	if contents["site/index.php"] != "<?php echo 'hi';" || contents["note.txt"] != "hello note" || contents["site/empty/"] != "<DIR>" {
		t.Fatalf("unexpected zip contents: %+v", contents)
	}
	assertNoAtomicTempFiles(t, aliceRoot)

	// 409 CONFLICT when archive already exists.
	dupRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/compress", map[string]any{
		"paths":        []string{"/note.txt"},
		"dest_dir":     "/",
		"archive_name": "bundle.zip",
	}, aliceCookie)
	if dupRec.Code != http.StatusConflict || decodeErrorCode(t, dupRec) != "CONFLICT" {
		t.Fatalf("duplicate archive = %d (%s), want 409 CONFLICT", dupRec.Code, dupRec.Body.String())
	}

	// 403 SYMLINK_FORBIDDEN when folder contains a symlink.
	outsideFile := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("secret"), 0o600); err != nil {
		t.Fatalf("write outside: %v", err)
	}
	symPath := filepath.Join(aliceRoot, "site", "evil-link")
	if err := os.Symlink(outsideFile, symPath); err != nil {
		t.Fatalf("symlink: %v", err)
	}
	symRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/compress", map[string]any{
		"paths":        []string{"/site"},
		"dest_dir":     "/",
		"archive_name": "bad.zip",
	}, aliceCookie)
	if symRec.Code != http.StatusForbidden || decodeErrorCode(t, symRec) != "SYMLINK_FORBIDDEN" {
		t.Fatalf("compress symlink = %d (%s), want 403 SYMLINK_FORBIDDEN", symRec.Code, symRec.Body.String())
	}
	if _, err := os.Lstat(filepath.Join(aliceRoot, "bad.zip")); !os.IsNotExist(err) {
		t.Fatalf("bad.zip should not exist after symlink rejection")
	}
	if err := os.Remove(symPath); err != nil {
		t.Fatalf("remove symlink: %v", err)
	}
	assertNoAtomicTempFiles(t, aliceRoot)

	// 403 QUOTA_EXCEEDED when compressed archive exceeds remaining disk quota.
	// Fill ~9.9 MiB with pseudo-random bytes that do not compress well.
	incompressible := make([]byte, 9*1024*1024+900*1024)
	for i := range incompressible {
		incompressible[i] = byte((i*1103515245 + 12345) >> 16)
	}
	// Mix stronger entropy via XOR with bit-shifts so deflate output stays > 200 KiB.
	var x uint64 = 0x9e3779b97f4a7c15
	for i := range incompressible {
		x ^= x << 13
		x ^= x >> 7
		x ^= x << 17
		incompressible[i] = byte(x)
	}
	if err := os.WriteFile(filepath.Join(aliceRoot, "big.bin"), incompressible, 0o660); err != nil {
		t.Fatalf("write big.bin: %v", err)
	}
	quotaRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/compress", map[string]any{
		"paths":        []string{"/big.bin"},
		"dest_dir":     "/",
		"archive_name": "big.zip",
	}, aliceCookie)
	if quotaRec.Code != http.StatusForbidden || decodeErrorCode(t, quotaRec) != "QUOTA_EXCEEDED" {
		t.Fatalf("compress over quota = %d (%s), want 403 QUOTA_EXCEEDED", quotaRec.Code, quotaRec.Body.String())
	}
	if _, err := os.Lstat(filepath.Join(aliceRoot, "big.zip")); !os.IsNotExist(err) {
		t.Fatalf("big.zip should not exist after quota rejection")
	}
	assertNoAtomicTempFiles(t, aliceRoot)
}

func TestDownloadFolderAsZipAndSecurity(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	aliceUser, aliceCookie := createActivePanelUser(t, env, "alicedz", "alicedz@example.test", planID)
	aliceRoot := filepath.Join(env.cfg.DataDir, aliceUser.Username)
	if err := os.MkdirAll(filepath.Join(aliceRoot, "site", "assets"), 0o770); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(aliceRoot, "site", "index.html"), []byte("<h1>Hi</h1>"), 0o660); err != nil {
		t.Fatalf("write index.html: %v", err)
	}

	req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/panel/files/download?path="+url.QueryEscape("/site"), nil)
	req.AddCookie(aliceCookie)
	rec := &deadlineRecorder{ResponseRecorder: httptest.NewRecorder()}
	beforeDL := time.Now()
	env.server.Echo.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("download dir = %d (%s), want 200", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Content-Type") != "application/zip" {
		t.Fatalf("Content-Type = %q, want application/zip", rec.Header().Get("Content-Type"))
	}
	if !strings.Contains(rec.Header().Get("Content-Disposition"), "site.zip") {
		t.Fatalf("Content-Disposition = %q, want filename site.zip", rec.Header().Get("Content-Disposition"))
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing nosniff header: %q", rec.Header().Get("X-Content-Type-Options"))
	}
	if rec.writeDeadline.Before(beforeDL.Add(4 * time.Minute)) {
		t.Fatalf("download dir writeDeadline = %v, want >= %v", rec.writeDeadline, beforeDL.Add(4*time.Minute))
	}
	contents := readZipMap(t, rec.Body.Bytes())
	if contents["site/index.html"] != "<h1>Hi</h1>" || contents["site/assets/"] != "<DIR>" {
		t.Fatalf("unexpected folder zip contents: %+v", contents)
	}

	// Symlink inside folder must return 403 JSON error BEFORE HTTP 200.
	outsideFile := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("secret"), 0o600); err != nil {
		t.Fatalf("write outside: %v", err)
	}
	if err := os.Symlink(outsideFile, filepath.Join(aliceRoot, "site", "leak.txt")); err != nil {
		t.Fatalf("symlink: %v", err)
	}
	symRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files/download?path="+url.QueryEscape("/site"), nil, aliceCookie)
	if symRec.Code != http.StatusForbidden || decodeErrorCode(t, symRec) != "SYMLINK_FORBIDDEN" {
		t.Fatalf("download dir with symlink = %d (%s), want 403 SYMLINK_FORBIDDEN", symRec.Code, symRec.Body.String())
	}
}

func TestBulkCopyAndDuplicateSecurity(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	tightPlan, err := env.store.CreatePlan(ctx, store.PlanWrite{
		Name:         "CopyPlan",
		PriceIDR:     10000,
		MaxDomains:   1,
		MaxDatabases: 1,
		DiskQuotaMB:  10,
		MaxUploadMB:  1,
		IsActive:     true,
	})
	if err != nil {
		t.Fatalf("CreatePlan: %v", err)
	}
	aliceUser, aliceCookie := createActivePanelUser(t, env, "alicecp", "alicecp@example.test", tightPlan.ID)
	aliceRoot := filepath.Join(env.cfg.DataDir, aliceUser.Username)
	for _, d := range []string{"site/sub", "dest"} {
		if err := os.MkdirAll(filepath.Join(aliceRoot, d), 0o770); err != nil {
			t.Fatalf("mkdir %s: %v", d, err)
		}
	}
	if err := os.WriteFile(filepath.Join(aliceRoot, "hello.txt"), []byte("hello"), 0o660); err != nil {
		t.Fatalf("write hello.txt: %v", err)
	}
	if err := os.WriteFile(filepath.Join(aliceRoot, "site", "sub", "app.php"), []byte("<?php"), 0o660); err != nil {
		t.Fatalf("write app.php: %v", err)
	}

	// Cross-folder copy of file and nested directory.
	cpRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/bulk-copy", map[string]any{
		"paths":    []string{"/hello.txt", "/site"},
		"dest_dir": "/dest",
	}, aliceCookie)
	if cpRec.Code != http.StatusOK {
		t.Fatalf("cross-folder copy = %d (%s), want 200", cpRec.Code, cpRec.Body.String())
	}
	gotApp, err := os.ReadFile(filepath.Join(aliceRoot, "dest", "site", "sub", "app.php"))
	if err != nil || string(gotApp) != "<?php" {
		t.Fatalf("copied app.php = %q (err=%v), want <?php", string(gotApp), err)
	}
	if _, err := os.Stat(filepath.Join(aliceRoot, "hello.txt")); err != nil {
		t.Fatalf("source hello.txt missing after copy: %v", err)
	}

	// Repeating cross-folder copy conflicts with 409 CONFLICT.
	conflictRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/bulk-copy", map[string]any{
		"paths":    []string{"/hello.txt"},
		"dest_dir": "/dest",
	}, aliceCookie)
	if conflictRec.Code != http.StatusConflict || decodeErrorCode(t, conflictRec) != "CONFLICT" {
		t.Fatalf("conflict copy = %d (%s), want 409 CONFLICT", conflictRec.Code, conflictRec.Body.String())
	}

	// Same-folder duplicate auto-suffixes (salinan) and (salinan 2).
	for _, wantName := range []string{"/hello (salinan).txt", "/hello (salinan 2).txt"} {
		dupRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/bulk-copy", map[string]any{
			"paths":    []string{"/hello.txt"},
			"dest_dir": "/",
		}, aliceCookie)
		if dupRec.Code != http.StatusOK {
			t.Fatalf("dup file = %d (%s), want 200", dupRec.Code, dupRec.Body.String())
		}
		var dupPayload struct {
			Data service.BulkCopyResult `json:"data"`
		}
		if err := json.Unmarshal(dupRec.Body.Bytes(), &dupPayload); err != nil {
			t.Fatalf("unmarshal dup: %v", err)
		}
		if dupPayload.Data.Copied != 1 || len(dupPayload.Data.Paths) != 1 || dupPayload.Data.Paths[0] != wantName {
			t.Fatalf("dup paths = %+v, want [%s]", dupPayload.Data.Paths, wantName)
		}
	}
	for _, wantDir := range []string{"/site (salinan)", "/site (salinan 2)"} {
		dupDirRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/bulk-copy", map[string]any{
			"paths":    []string{"/site"},
			"dest_dir": "/",
		}, aliceCookie)
		if dupDirRec.Code != http.StatusOK {
			t.Fatalf("dup dir = %d (%s), want 200", dupDirRec.Code, dupDirRec.Body.String())
		}
		var dupPayload struct {
			Data service.BulkCopyResult `json:"data"`
		}
		if err := json.Unmarshal(dupDirRec.Body.Bytes(), &dupPayload); err != nil {
			t.Fatalf("unmarshal dup dir: %v", err)
		}
		if dupPayload.Data.Copied != 1 || len(dupPayload.Data.Paths) != 1 || dupPayload.Data.Paths[0] != wantDir {
			t.Fatalf("dup dir paths = %+v, want [%s]", dupPayload.Data.Paths, wantDir)
		}
	}

	// Copy directory into itself or subfolder is rejected with 400 VALIDATION_ERROR.
	for _, selfDest := range []string{"/site", "/site/sub"} {
		selfRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/bulk-copy", map[string]any{
			"paths":    []string{"/site"},
			"dest_dir": selfDest,
		}, aliceCookie)
		if selfRec.Code != http.StatusBadRequest || decodeErrorCode(t, selfRec) != "VALIDATION_ERROR" {
			t.Fatalf("copy /site -> %s = %d (%s), want 400 VALIDATION_ERROR", selfDest, selfRec.Code, selfRec.Body.String())
		}
	}

	// Symlink inside copied folder rejected with 403 SYMLINK_FORBIDDEN.
	outsideFile := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("secret"), 0o600); err != nil {
		t.Fatalf("write outside: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(aliceRoot, "symdir"), 0o770); err != nil {
		t.Fatalf("mkdir symdir: %v", err)
	}
	if err := os.Symlink(outsideFile, filepath.Join(aliceRoot, "symdir", "link")); err != nil {
		t.Fatalf("symlink: %v", err)
	}
	symRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/bulk-copy", map[string]any{
		"paths":    []string{"/symdir"},
		"dest_dir": "/dest",
	}, aliceCookie)
	if symRec.Code != http.StatusForbidden || decodeErrorCode(t, symRec) != "SYMLINK_FORBIDDEN" {
		t.Fatalf("copy symdir = %d (%s), want 403 SYMLINK_FORBIDDEN", symRec.Code, symRec.Body.String())
	}
	if _, err := os.Lstat(filepath.Join(aliceRoot, "dest", "symdir")); !os.IsNotExist(err) {
		t.Fatalf("dest/symdir should not exist after symlink rejection")
	}

	// Quota exceeded rejected with 403 QUOTA_EXCEEDED.
	if err := os.WriteFile(filepath.Join(aliceRoot, "huge.bin"), make([]byte, 6*1024*1024), 0o660); err != nil {
		t.Fatalf("write huge.bin: %v", err)
	}
	quotaRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/bulk-copy", map[string]any{
		"paths":    []string{"/huge.bin"},
		"dest_dir": "/dest",
	}, aliceCookie)
	if quotaRec.Code != http.StatusForbidden || decodeErrorCode(t, quotaRec) != "QUOTA_EXCEEDED" {
		t.Fatalf("copy over quota = %d (%s), want 403 QUOTA_EXCEEDED", quotaRec.Code, quotaRec.Body.String())
	}
	if _, err := os.Lstat(filepath.Join(aliceRoot, "dest", "huge.bin")); !os.IsNotExist(err) {
		t.Fatalf("dest/huge.bin should not exist after quota rejection")
	}
	assertNoAtomicTempFiles(t, filepath.Join(aliceRoot, "dest"))
}

func TestFileManagerRejectsFIFO(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	aliceUser, aliceCookie := createActivePanelUser(t, env, "alicefifo", "alicefifo@example.test", planID)

	siteDir := filepath.Join(env.cfg.DataDir, aliceUser.Username, "site")
	if err := os.MkdirAll(siteDir, 0o770); err != nil {
		t.Fatalf("mkdir siteDir: %v", err)
	}
	fifoPath := filepath.Join(siteDir, "pipe")
	if err := syscall.Mkfifo(fifoPath, 0o600); err != nil {
		t.Fatalf("mkfifo: %v", err)
	}

	dlRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files/download?path="+url.QueryEscape("/site/pipe"), nil, aliceCookie)
	if dlRec.Code != http.StatusBadRequest || decodeErrorCode(t, dlRec) != "VALIDATION_ERROR" {
		t.Fatalf("download FIFO = %d (%s), want 400 VALIDATION_ERROR", dlRec.Code, dlRec.Body.String())
	}

	contentRec := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files/content?path="+url.QueryEscape("/site/pipe"), nil, aliceCookie)
	if contentRec.Code != http.StatusBadRequest || decodeErrorCode(t, contentRec) != "VALIDATION_ERROR" {
		t.Fatalf("content FIFO = %d (%s), want 400 VALIDATION_ERROR", contentRec.Code, contentRec.Body.String())
	}

	extractRec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/files/extract", map[string]string{
		"zip_path": "/site/pipe",
		"dest_dir": "/site",
	}, aliceCookie)
	if extractRec.Code != http.StatusBadRequest || decodeErrorCode(t, extractRec) != "VALIDATION_ERROR" {
		t.Fatalf("extract FIFO = %d (%s), want 400 VALIDATION_ERROR", extractRec.Code, extractRec.Body.String())
	}
}
