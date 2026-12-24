package handler

import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/service"
	"hostpanel/internal/store"
)

const (
	testWSClientKey    = "dGhlIHNhbXBsZSBub25jZQ=="
	testWSServerAccept = "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
)

func newTerminalTestServer(t *testing.T, upstreamURL string, opts ...ServerOption) (*Server, *store.Store, config.Config) {
	t.Helper()
	ctx := context.Background()
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "terminal.db"))
	if err != nil {
		t.Fatalf("store.Open() error = %v", err)
	}
	t.Cleanup(func() {
		if closeErr := st.Close(); closeErr != nil {
			t.Errorf("store.Close() error = %v", closeErr)
		}
	})
	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("store.Migrate() error = %v", err)
	}

	cfg := config.Config{
		AppEnv:              config.EnvDev,
		AppBrandName:        "HostPanel",
		AppOrigin:           testOrigin,
		BaseDomain:          "example.my.id",
		PMAURL:              "https://pma.example.my.id",
		WebTerminalUpstream: upstreamURL,
		EnabledPHPVersions:  []string{"8.2", "8.3", "8.4"},
		DefaultPHPVersion:   "8.3",
		JWTSecret:           "test-jwt-secret-key-at-least-32-characters-long",
		AdminName:           "Administrator",
		AdminUsername:       "admin",
		AdminEmail:          "admin@example.my.id",
		AdminPassword:       "AdminPassword123!",
		DataDir:             t.TempDir(),
	}
	if err := st.Seed(ctx, cfg); err != nil {
		t.Fatalf("store.Seed() error = %v", err)
	}

	exec, err := executor.New(cfg)
	if err != nil {
		t.Fatalf("executor.New() error = %v", err)
	}
	t.Cleanup(func() {
		if closeErr := exec.Close(); closeErr != nil {
			t.Errorf("executor.Close() error = %v", closeErr)
		}
	})

	allOpts := append([]ServerOption{WithRateLimits(50, 50, time.Minute)}, opts...)
	srv := NewServer(cfg, st, exec, allOpts...)
	return srv, st, cfg
}

func startMockTerminalUpstream(t *testing.T) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		if r.Header.Get("Cookie") != "" {
			http.Error(w, "cookie leaked to upstream", http.StatusBadRequest)
			return
		}
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Cache-Control", "public, max-age=300")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		if _, err := io.WriteString(w, "<html><body>ttyd-mock</body></html>"); err != nil {
			t.Errorf("write mock root response: %v", err)
		}
	})
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if _, err := io.WriteString(w, `{"token":""}`); err != nil {
			t.Errorf("write mock token response: %v", err)
		}
	})
	mux.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		if !isWebSocketUpgrade(r) {
			http.Error(w, "upgrade required", http.StatusUpgradeRequired)
			return
		}
		hj, ok := w.(http.Hijacker)
		if !ok {
			http.Error(w, "hijack unsupported", http.StatusInternalServerError)
			return
		}
		conn, rw, err := hj.Hijack()
		if err != nil {
			t.Errorf("hijack upstream ws: %v", err)
			return
		}
		defer func() {
			if closeErr := conn.Close(); closeErr != nil {
				t.Logf("close upstream ws conn: %v", closeErr)
			}
		}()

		resp := "HTTP/1.1 101 Switching Protocols\r\n" +
			"Upgrade: websocket\r\n" +
			"Connection: Upgrade\r\n" +
			"Sec-WebSocket-Accept: " + testWSServerAccept + "\r\n\r\n"
		if _, err := rw.WriteString(resp); err != nil {
			return
		}
		if err := rw.Flush(); err != nil {
			return
		}

		payload, err := readMaskedWSTextFrame(rw.Reader)
		if err != nil {
			return
		}
		if err := writeUnmaskedWSTextFrame(rw.Writer, "echo:"+payload); err != nil {
			return
		}
		if flushErr := rw.Flush(); flushErr != nil {
			t.Logf("flush upstream ws frame: %v", flushErr)
		}
	})
	return httptest.NewServer(mux)
}

func readMaskedWSTextFrame(r *bufio.Reader) (string, error) {
	var hdr [2]byte
	if _, err := io.ReadFull(r, hdr[:]); err != nil {
		return "", err
	}
	length := int(hdr[1] & 0x7f)
	if length == 126 {
		var ext [2]byte
		if _, err := io.ReadFull(r, ext[:]); err != nil {
			return "", err
		}
		length = int(binary.BigEndian.Uint16(ext[:]))
	}
	var mask [4]byte
	if hdr[1]&0x80 != 0 {
		if _, err := io.ReadFull(r, mask[:]); err != nil {
			return "", err
		}
	}
	buf := make([]byte, length)
	if _, err := io.ReadFull(r, buf); err != nil {
		return "", err
	}
	if hdr[1]&0x80 != 0 {
		for i := range buf {
			buf[i] ^= mask[i%4]
		}
	}
	return string(buf), nil
}

func writeMaskedWSTextFrame(w io.Writer, msg string) error {
	payload := []byte(msg)
	mask := [4]byte{0x12, 0x34, 0x56, 0x78}
	frame := []byte{0x81, byte(0x80 | len(payload)), mask[0], mask[1], mask[2], mask[3]}
	for i, b := range payload {
		frame = append(frame, b^mask[i%4])
	}
	_, err := w.Write(frame)
	return err
}

func writeUnmaskedWSTextFrame(w io.Writer, msg string) error {
	payload := []byte(msg)
	frame := make([]byte, 0, 2+len(payload))
	frame = append(frame, 0x81, byte(len(payload)))
	frame = append(frame, payload...)
	_, err := w.Write(frame)
	return err
}

func readUnmaskedWSTextFrame(r *bufio.Reader) (string, error) {
	var hdr [2]byte
	if _, err := io.ReadFull(r, hdr[:]); err != nil {
		return "", err
	}
	length := int(hdr[1] & 0x7f)
	buf := make([]byte, length)
	if _, err := io.ReadFull(r, buf); err != nil {
		return "", err
	}
	return string(buf), nil
}

func doTerminalRequest(t *testing.T, srv *Server, method, path string, headers map[string]string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequestWithContext(context.Background(), method, path, nil)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	for _, ck := range cookies {
		if ck != nil {
			req.AddCookie(ck)
		}
	}
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	return rec
}

func TestTerminalProxyDisabledReturns404(t *testing.T) {
	t.Parallel()
	mockWebUI := fstest.MapFS{
		"index.html": {Data: []byte("<html>spa</html>")},
	}
	srv, _, _ := newTerminalTestServer(t, "", WithWebUIFS(mockWebUI))

	for _, p := range []string{"/terminal", "/terminal/", "/terminal/ws"} {
		rec := doTerminalRequest(t, srv, http.MethodGet, p, nil)
		if rec.Code != http.StatusNotFound {
			t.Fatalf("GET %s when unconfigured = %d, want 404", p, rec.Code)
		}
	}
}

func TestTerminalProxyAuthAndRBAC(t *testing.T) {
	t.Parallel()
	upstream := startMockTerminalUpstream(t)
	defer upstream.Close()

	srv, st, cfg := newTerminalTestServer(t, upstream.URL)
	planID := firstPlanID(t, st)

	pendUser := registerUser(t, srv, "Pending Term", "termpen@example.test", planID)
	pendCookie := loginCookie(t, srv, "termpen@example.test", "Password123!")

	suspUser := registerUser(t, srv, "Suspended Term", "termsus@example.test", planID)
	if _, err := st.UpdateUserStatus(context.Background(), suspUser.ID, store.UserStatusActive); err != nil {
		t.Fatalf("activate termsus: %v", err)
	}
	suspCookie := loginCookie(t, srv, "termsus@example.test", "Password123!")
	if _, err := st.UpdateUserStatus(context.Background(), suspUser.ID, store.UserStatusSuspended); err != nil {
		t.Fatalf("suspend termsus: %v", err)
	}
	_ = pendUser

	// Unauthenticated HTML navigation redirects to /login
	for _, p := range []string{"/terminal", "/terminal/"} {
		rec := doTerminalRequest(t, srv, http.MethodGet, p, map[string]string{
			"Accept": "text/html,application/xhtml+xml",
		})
		if rec.Code != http.StatusFound {
			t.Fatalf("unauth HTML %s = %d, want 302", p, rec.Code)
		}
		if loc := rec.Header().Get("Location"); loc != "/login" {
			t.Fatalf("unauth HTML %s Location = %q, want /login", p, loc)
		}
		if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
			t.Fatalf("unauth HTML %s Cache-Control = %q, want no-store", p, cc)
		}
	}

	// Unauthenticated non-HTML / WS returns 401
	unauthToken := doTerminalRequest(t, srv, http.MethodGet, "/terminal/token", map[string]string{"Accept": "application/json"})
	if unauthToken.Code != http.StatusUnauthorized {
		t.Fatalf("unauth /terminal/token = %d, want 401", unauthToken.Code)
	}
	unauthWS := doTerminalRequest(t, srv, http.MethodGet, "/terminal/ws", map[string]string{
		"Connection": "Upgrade",
		"Upgrade":    "websocket",
		"Origin":     cfg.AppOrigin,
	})
	if unauthWS.Code != http.StatusUnauthorized {
		t.Fatalf("unauth WS /terminal/ws = %d, want 401", unauthWS.Code)
	}

	// Pending and suspended users return 403
	for _, tc := range []struct {
		name   string
		cookie *http.Cookie
	}{
		{"pending", pendCookie},
		{"suspended", suspCookie},
	} {
		recHTML := doTerminalRequest(t, srv, http.MethodGet, "/terminal/", map[string]string{
			"Accept": "text/html",
		}, tc.cookie)
		if recHTML.Code != http.StatusForbidden {
			t.Fatalf("%s user /terminal/ = %d, want 403", tc.name, recHTML.Code)
		}
		recWS := doTerminalRequest(t, srv, http.MethodGet, "/terminal/ws", map[string]string{
			"Connection": "Upgrade",
			"Upgrade":    "websocket",
			"Origin":     cfg.AppOrigin,
		}, tc.cookie)
		if recWS.Code != http.StatusForbidden {
			t.Fatalf("%s user WS /terminal/ws = %d, want 403", tc.name, recWS.Code)
		}
	}
}

func TestTerminalProxyHTTPAndOverview(t *testing.T) {
	t.Parallel()
	upstream := startMockTerminalUpstream(t)
	defer upstream.Close()

	srv, st, _ := newTerminalTestServer(t, upstream.URL)
	planID := firstPlanID(t, st)
	actUser := registerUser(t, srv, "Active Term", "termact@example.test", planID)
	if _, err := st.UpdateUserStatus(context.Background(), actUser.ID, store.UserStatusActive); err != nil {
		t.Fatalf("activate termact: %v", err)
	}
	actCookie := loginCookie(t, srv, "termact@example.test", "Password123!")

	// /api/panel/overview exposes /terminal/
	ovRec := doAPIRequest(t, srv, http.MethodGet, "/api/panel/overview", nil, actCookie)
	if ovRec.Code != http.StatusOK {
		t.Fatalf("GET /api/panel/overview = %d", ovRec.Code)
	}
	var ovPayload struct {
		Data service.PanelOverview `json:"data"`
	}
	if err := json.Unmarshal(ovRec.Body.Bytes(), &ovPayload); err != nil {
		t.Fatalf("unmarshal overview: %v", err)
	}
	if ovPayload.Data.WebTerminalURL != "/terminal/" {
		t.Fatalf("web_terminal_url = %q, want /terminal/", ovPayload.Data.WebTerminalURL)
	}

	// GET /terminal redirects 302 to /terminal/
	redir := doTerminalRequest(t, srv, http.MethodGet, "/terminal", nil, actCookie)
	if redir.Code != http.StatusFound || redir.Header().Get("Location") != "/terminal/" {
		t.Fatalf("GET /terminal = %d (Location=%q), want 302 -> /terminal/", redir.Code, redir.Header().Get("Location"))
	}

	// GET /terminal/ proxies to /, strips Cookie, sets frame-ancestors 'self', clears X-Frame-Options, sets no-store
	rootRec := doTerminalRequest(t, srv, http.MethodGet, "/terminal/", nil, actCookie)
	if rootRec.Code != http.StatusOK {
		t.Fatalf("GET /terminal/ = %d (%s), want 200", rootRec.Code, rootRec.Body.String())
	}
	if !strings.Contains(rootRec.Body.String(), "ttyd-mock") {
		t.Fatalf("unexpected body: %q", rootRec.Body.String())
	}
	if xfo := rootRec.Header().Get("X-Frame-Options"); xfo != "" {
		t.Fatalf("X-Frame-Options = %q, want empty", xfo)
	}
	if cc := rootRec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", cc)
	}
	cspValues := rootRec.Header().Values("Content-Security-Policy")
	if len(cspValues) != 1 || !strings.Contains(cspValues[0], "frame-ancestors 'self'") || strings.Contains(cspValues[0], "frame-ancestors 'none'") {
		t.Fatalf("Content-Security-Policy = %v, want single header with frame-ancestors 'self'", cspValues)
	}

	// GET /terminal/token strips prefix to /token
	tokRec := doTerminalRequest(t, srv, http.MethodGet, "/terminal/token", nil, actCookie)
	if tokRec.Code != http.StatusOK || !strings.Contains(tokRec.Body.String(), `"token"`) {
		t.Fatalf("GET /terminal/token = %d (%s)", tokRec.Code, tokRec.Body.String())
	}

	// Non-WS request with wrong Origin rejected with 403
	badOrigRec := doTerminalRequest(t, srv, http.MethodGet, "/terminal/token", map[string]string{
		"Origin": "https://evil.example",
	}, actCookie)
	if badOrigRec.Code != http.StatusForbidden {
		t.Fatalf("wrong Origin /terminal/token = %d, want 403", badOrigRec.Code)
	}
}

func TestTerminalProxyWebSocketAndAntiCSWSH(t *testing.T) {
	t.Parallel()
	upstream := startMockTerminalUpstream(t)
	defer upstream.Close()

	srv, st, cfg := newTerminalTestServer(t, upstream.URL)
	planID := firstPlanID(t, st)
	actUser := registerUser(t, srv, "WS Term", "termws@example.test", planID)
	if _, err := st.UpdateUserStatus(context.Background(), actUser.ID, store.UserStatusActive); err != nil {
		t.Fatalf("activate termws: %v", err)
	}
	actCookie := loginCookie(t, srv, "termws@example.test", "Password123!")

	// Missing Origin on WS upgrade -> 403
	noOrigin := doTerminalRequest(t, srv, http.MethodGet, "/terminal/ws", map[string]string{
		"Connection": "Upgrade",
		"Upgrade":    "websocket",
	}, actCookie)
	if noOrigin.Code != http.StatusForbidden {
		t.Fatalf("WS without Origin = %d, want 403", noOrigin.Code)
	}

	// Wrong Origin on WS upgrade -> 403
	badOrigin := doTerminalRequest(t, srv, http.MethodGet, "/terminal/ws", map[string]string{
		"Connection": "Upgrade",
		"Upgrade":    "websocket",
		"Origin":     "https://evil.example",
	}, actCookie)
	if badOrigin.Code != http.StatusForbidden {
		t.Fatalf("WS with evil Origin = %d, want 403", badOrigin.Code)
	}

	// Real TCP WebSocket handshake & bidirectional message relay with Origin == APP_ORIGIN
	panelServer := httptest.NewServer(srv.Echo)
	defer panelServer.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	addr := strings.TrimPrefix(panelServer.URL, "http://")
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", addr)
	if err != nil {
		t.Fatalf("dial panel server: %v", err)
	}
	defer func() {
		if closeErr := conn.Close(); closeErr != nil {
			t.Logf("close client ws conn: %v", closeErr)
		}
	}()

	reqText := "GET /terminal/ws HTTP/1.1\r\n" +
		"Host: " + addr + "\r\n" +
		"Connection: Upgrade\r\n" +
		"Upgrade: websocket\r\n" +
		"Sec-WebSocket-Version: 13\r\n" +
		"Sec-WebSocket-Key: " + testWSClientKey + "\r\n" +
		"Origin: " + cfg.AppOrigin + "\r\n" +
		"Cookie: " + actCookie.Name + "=" + actCookie.Value + "\r\n\r\n"
	if _, err := io.WriteString(conn, reqText); err != nil {
		t.Fatalf("write WS upgrade request: %v", err)
	}

	br := bufio.NewReader(conn)
	resp, err := http.ReadResponse(br, &http.Request{Method: http.MethodGet})
	if err != nil {
		t.Fatalf("read WS upgrade response: %v", err)
	}
	defer func() {
		if closeErr := resp.Body.Close(); closeErr != nil {
			t.Logf("close WS response body: %v", closeErr)
		}
	}()
	if resp.StatusCode != http.StatusSwitchingProtocols {
		t.Fatalf("WS upgrade status = %d, want 101", resp.StatusCode)
	}

	if err := writeMaskedWSTextFrame(conn, "hello-ttyd"); err != nil {
		t.Fatalf("write WS frame: %v", err)
	}
	echoed, err := readUnmaskedWSTextFrame(br)
	if err != nil {
		t.Fatalf("read echoed WS frame: %v", err)
	}
	if echoed != "echo:hello-ttyd" {
		t.Fatalf("echoed WS payload = %q, want echo:hello-ttyd", echoed)
	}
}

func TestTerminalProxyUpstreamUnavailableReturnsGeneric502(t *testing.T) {
	t.Parallel()
	upstream := startMockTerminalUpstream(t)
	upstreamURL := upstream.URL
	upstream.Close()

	srv, st, _ := newTerminalTestServer(t, upstreamURL)
	planID := firstPlanID(t, st)
	actUser := registerUser(t, srv, "Down Term", "termdwn@example.test", planID)
	if _, err := st.UpdateUserStatus(context.Background(), actUser.ID, store.UserStatusActive); err != nil {
		t.Fatalf("activate termdwn: %v", err)
	}
	actCookie := loginCookie(t, srv, "termdwn@example.test", "Password123!")

	rec := doTerminalRequest(t, srv, http.MethodGet, "/terminal/", nil, actCookie)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("GET /terminal/ with closed upstream = %d, want 502", rec.Code)
	}
	body := rec.Body.String()
	if strings.Contains(body, "127.0.0.1") || strings.Contains(body, "connection refused") {
		t.Fatalf("502 response leaked internal network details: %q", body)
	}
	if !strings.Contains(body, "BAD_GATEWAY") {
		t.Fatalf("502 response = %q, want BAD_GATEWAY", body)
	}
}

func TestTerminalProxyImpersonationAndMethodGuards(t *testing.T) {
	t.Parallel()
	upstream := startMockTerminalUpstream(t)
	defer upstream.Close()

	srv, st, cfg := newTerminalTestServer(t, upstream.URL)
	planID := firstPlanID(t, st)
	actUser := registerUser(t, srv, "Term Guard", "termgrd@example.test", planID)
	if _, err := st.UpdateUserStatus(context.Background(), actUser.ID, store.UserStatusActive); err != nil {
		t.Fatalf("activate termgrd: %v", err)
	}
	actCookie := loginCookie(t, srv, "termgrd@example.test", "Password123!")
	adminCookie := loginCookie(t, srv, "admin@example.my.id", "AdminPassword123!")

	// Non-GET/HEAD rejected on /terminal/ and /terminal/* (Echo returns 404 or 405 for unregistered method).
	postRec := doTerminalRequest(t, srv, http.MethodPost, "/terminal/ws", map[string]string{
		"Origin": cfg.AppOrigin,
	}, actCookie)
	if postRec.Code != http.StatusMethodNotAllowed && postRec.Code != http.StatusNotFound {
		t.Fatalf("POST /terminal/ws = %d, want 404 or 405", postRec.Code)
	}

	// Impersonated session blocked with 403
	impRec := doAPIRequest(t, srv, http.MethodPost, "/api/admin/users/"+strconv.FormatInt(actUser.ID, 10)+"/impersonate", map[string]any{}, adminCookie)
	if impRec.Code != http.StatusOK {
		t.Fatalf("impersonate = %d (%s)", impRec.Code, impRec.Body.String())
	}
	impCookie := findCookie(impRec, "hp_session")
	impTerm := doTerminalRequest(t, srv, http.MethodGet, "/terminal/", nil, impCookie)
	if impTerm.Code != http.StatusForbidden {
		t.Fatalf("impersonated GET /terminal/ = %d, want 403", impTerm.Code)
	}
}

func TestTerminalProxyWSSlotLimit(t *testing.T) {
	t.Parallel()
	h, err := NewTerminalProxyHandler("http://127.0.0.1:7681", testOrigin)
	if err != nil {
		t.Fatalf("NewTerminalProxyHandler: %v", err)
	}
	h.maxWSPerUser = 2
	h.maxWSGlobal = 3

	if !h.acquireWSSlot(1) {
		t.Fatal("expected 1st slot for user 1 to succeed")
	}
	if !h.acquireWSSlot(1) {
		t.Fatal("expected 2nd slot for user 1 to succeed")
	}
	if h.acquireWSSlot(1) {
		t.Fatal("expected 3rd slot for user 1 to be rejected")
	}
	if !h.acquireWSSlot(2) {
		t.Fatal("expected slot for user 2 to succeed")
	}
	if h.acquireWSSlot(3) {
		t.Fatal("expected global limit to reject 4th concurrent slot")
	}
	h.releaseWSSlot(1)
	if !h.acquireWSSlot(3) {
		t.Fatal("expected slot after release to succeed")
	}
}
