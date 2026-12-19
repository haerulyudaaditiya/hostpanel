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
	"strings"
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

	registerUser(t, env.server, "Pending User", "pendf1", "pendf1@example.test", planID)
	pendCookie := loginCookie(t, env.server, "pendf1", "Password123!")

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
	_, aliceCookie := createActivePanelUser(t, env, "alicef1", "alicef1@example.test", planID)

	// Prepare .logs and .tmp at alice's root; both must be hidden from directory listing.
	aliceRoot := filepath.Join(env.cfg.DataDir, "alicef1")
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
	_, aliceCookie := createActivePanelUser(t, env, "alicef2", "alicef2@example.test", planID)

	outsideDir := t.TempDir()
	outsideFile := filepath.Join(outsideDir, "secret.txt")
	if err := os.WriteFile(outsideFile, []byte("top-secret"), 0o600); err != nil {
		t.Fatalf("write outside file: %v", err)
	}

	aliceRoot := filepath.Join(env.cfg.DataDir, "alicef2")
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
		PriceIDR:     0,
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

	_, aliceCookie := createActivePanelUser(t, env, "alicef3", "alicef3@example.test", tightPlan.ID)

	// Pre-populate 8 MiB file so remaining disk quota is 2 MiB.
	aliceRoot := filepath.Join(env.cfg.DataDir, "alicef3")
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
	_, aliceCookie := createActivePanelUser(t, envOff, "alicef4", "alicef4@example.test", firstPlanID(t, envOff.store))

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
	logsDir := filepath.Join(envOff.cfg.DataDir, "alicef4", ".logs")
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
	bob := registerUser(t, srv, "Bob", "bobf4", "bobf4@example.test", firstPlanID(t, st))
	if _, err := st.UpdateUserStatus(ctx, bob.ID, store.UserStatusActive); err != nil {
		t.Fatalf("activate bob: %v", err)
	}
	bobCookie := loginCookie(t, srv, "bobf4", "Password123!")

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
	if sftpPayload.Data.Username != "bobf4" || len(sftpPayload.Data.Password) < 12 || sftpPayload.Data.Host != "sftp.example.my.id" || sftpPayload.Data.Port != 2222 {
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
