package middleware

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"hostpanel/internal/store"

	"github.com/labstack/echo/v4"
)

func TestStrictCSRF(t *testing.T) {
	t.Parallel()

	const appOrigin = "https://panel.example.my.id"
	e := echo.New()
	e.Use(StrictCSRF(appOrigin))
	e.GET("/api/health", func(c echo.Context) error {
		return c.NoContent(http.StatusOK)
	})
	e.POST("/api/auth/login", func(c echo.Context) error {
		return c.NoContent(http.StatusOK)
	})
	e.POST("/api/panel/files/upload", func(c echo.Context) error {
		return c.NoContent(http.StatusOK)
	})

	t.Run("GET skips CSRF checks", func(t *testing.T) {
		t.Parallel()
		req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/health", nil)
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET status = %d, want 200", rec.Code)
		}
	})

	cases := []struct {
		name        string
		path        string
		origin      string
		customHdr   string
		contentType string
		body        string
		wantCode    int
	}{
		{
			name:        "missing origin",
			path:        "/api/auth/login",
			customHdr:   "XMLHttpRequest",
			contentType: "application/json",
			body:        `{}`,
			wantCode:    http.StatusForbidden,
		},
		{
			name:        "subdomain origin rejected",
			path:        "/api/auth/login",
			origin:      "https://sub.example.my.id",
			customHdr:   "XMLHttpRequest",
			contentType: "application/json",
			body:        `{}`,
			wantCode:    http.StatusForbidden,
		},
		{
			name:        "missing custom header rejected",
			path:        "/api/auth/login",
			origin:      appOrigin,
			contentType: "application/json",
			body:        `{}`,
			wantCode:    http.StatusForbidden,
		},
		{
			name:        "form urlencoded rejected",
			path:        "/api/auth/login",
			origin:      appOrigin,
			customHdr:   "XMLHttpRequest",
			contentType: "application/x-www-form-urlencoded",
			body:        "a=1",
			wantCode:    http.StatusForbidden,
		},
		{
			name:        "text plain rejected",
			path:        "/api/auth/login",
			origin:      appOrigin,
			customHdr:   "XMLHttpRequest",
			contentType: "text/plain",
			body:        "{}",
			wantCode:    http.StatusForbidden,
		},
		{
			name:        "multipart allowed only on upload endpoint",
			path:        "/api/auth/login",
			origin:      appOrigin,
			customHdr:   "XMLHttpRequest",
			contentType: "multipart/form-data; boundary=abc",
			body:        "--abc--",
			wantCode:    http.StatusForbidden,
		},
		{
			name:        "multipart allowed on upload endpoint",
			path:        "/api/panel/files/upload",
			origin:      appOrigin,
			customHdr:   "XMLHttpRequest",
			contentType: "multipart/form-data; boundary=abc",
			body:        "--abc--",
			wantCode:    http.StatusOK,
		},
		{
			name:        "valid JSON CSRF headers accepted",
			path:        "/api/auth/login",
			origin:      appOrigin,
			customHdr:   "XMLHttpRequest",
			contentType: "application/json; charset=utf-8",
			body:        `{}`,
			wantCode:    http.StatusOK,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			req := httptest.NewRequestWithContext(context.Background(), http.MethodPost, tc.path, strings.NewReader(tc.body))
			if tc.origin != "" {
				req.Header.Set("Origin", tc.origin)
			}
			if tc.customHdr != "" {
				req.Header.Set("X-Requested-With", tc.customHdr)
			}
			if tc.contentType != "" {
				req.Header.Set("Content-Type", tc.contentType)
			}
			rec := httptest.NewRecorder()
			e.ServeHTTP(rec, req)
			if rec.Code != tc.wantCode {
				t.Fatalf("status = %d, want %d (body=%s)", rec.Code, tc.wantCode, rec.Body.String())
			}
		})
	}
}

func TestClientIPTrustsCFHeaderOnlyOnLoopback(t *testing.T) {
	t.Parallel()

	loopbackReq := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
	loopbackReq.RemoteAddr = "127.0.0.1:54321"
	loopbackReq.Header.Set("CF-Connecting-IP", "203.0.113.45")
	if got := ClientIP(loopbackReq); got != "203.0.113.45" {
		t.Fatalf("loopback IPv4 ClientIP = %q, want 203.0.113.45", got)
	}

	loopbackV6Req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
	loopbackV6Req.RemoteAddr = "[::1]:54321"
	loopbackV6Req.Header.Set("CF-Connecting-IP", "198.51.100.7")
	if got := ClientIP(loopbackV6Req); got != "198.51.100.7" {
		t.Fatalf("loopback IPv6 ClientIP = %q, want 198.51.100.7", got)
	}

	nonLoopbackReq := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/", nil)
	nonLoopbackReq.RemoteAddr = "198.51.100.99:54321"
	nonLoopbackReq.Header.Set("CF-Connecting-IP", "203.0.113.45")
	if got := ClientIP(nonLoopbackReq); got != "198.51.100.99" {
		t.Fatalf("non-loopback ClientIP = %q, want 198.51.100.99 (spoofed header must be ignored)", got)
	}
}

func TestIPRateLimiter(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	limiter := NewIPRateLimiterWithClock(2, time.Minute, func() time.Time { return now })

	if allowed, _ := limiter.Allow("203.0.113.1"); !allowed {
		t.Fatal("first request should be allowed")
	}
	if allowed, _ := limiter.Allow("203.0.113.1"); !allowed {
		t.Fatal("second request should be allowed")
	}
	if allowed, retry := limiter.Allow("203.0.113.1"); allowed || retry <= 0 {
		t.Fatalf("third request should be blocked with positive retry, got allowed=%v retry=%v", allowed, retry)
	}

	now = now.Add(time.Minute)
	if allowed, _ := limiter.Allow("203.0.113.1"); !allowed {
		t.Fatal("request after window reset should be allowed")
	}
}

func TestSecurityHeadersCSP(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name           string
		webTerminalURL string
		wantCSP        string
	}{
		{
			name:           "empty url uses base frame-src",
			webTerminalURL: "",
			wantCSP:        "base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'none'; frame-src 'self' https://challenges.cloudflare.com",
		},
		{
			name:           "relative /terminal/ path keeps base frame-src",
			webTerminalURL: "/terminal/",
			wantCSP:        "base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'none'; frame-src 'self' https://challenges.cloudflare.com",
		},
		{
			name:           "https url strips path and query to pure origin",
			webTerminalURL: "https://term.domainanda.my.id/shell?x=1",
			wantCSP:        "base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'none'; frame-src 'self' https://challenges.cloudflare.com https://term.domainanda.my.id",
		},
		{
			name:           "http url keeps port in origin",
			webTerminalURL: "http://localhost:7681/",
			wantCSP:        "base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'none'; frame-src 'self' https://challenges.cloudflare.com http://localhost:7681",
		},
		{
			name:           "javascript scheme ignored",
			webTerminalURL: "javascript:alert(1)",
			wantCSP:        "base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'none'; frame-src 'self' https://challenges.cloudflare.com",
		},
		{
			name:           "ftp scheme ignored",
			webTerminalURL: "ftp://term.example.test",
			wantCSP:        "base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'none'; frame-src 'self' https://challenges.cloudflare.com",
		},
		{
			name:           "host with whitespace ignored",
			webTerminalURL: "https://bad host/",
			wantCSP:        "base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'none'; frame-src 'self' https://challenges.cloudflare.com",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			e := echo.New()
			e.Use(SecurityHeaders(tc.webTerminalURL))
			e.GET("/ok", func(c echo.Context) error {
				return c.NoContent(http.StatusOK)
			})

			req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/ok", nil)
			rec := httptest.NewRecorder()
			e.ServeHTTP(rec, req)

			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200", rec.Code)
			}
			if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
				t.Errorf("X-Content-Type-Options = %q, want nosniff", got)
			}
			if got := rec.Header().Get("X-Frame-Options"); got != "DENY" {
				t.Errorf("X-Frame-Options = %q, want DENY", got)
			}
			if got := rec.Header().Get("Referrer-Policy"); got != "strict-origin-when-cross-origin" {
				t.Errorf("Referrer-Policy = %q, want strict-origin-when-cross-origin", got)
			}
			if got := rec.Header().Get("Permissions-Policy"); got != "camera=(), microphone=(), geolocation=()" {
				t.Errorf("Permissions-Policy = %q, want camera=(), microphone=(), geolocation=()", got)
			}
			if got := rec.Header().Get("Content-Security-Policy"); got != tc.wantCSP {
				t.Errorf("Content-Security-Policy = %q, want %q", got, tc.wantCSP)
			}
		})
	}
}

func TestUserRateLimiterMiddleware(t *testing.T) {
	t.Parallel()

	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	limiter := NewIPRateLimiterWithClock(2, time.Minute, func() time.Time { return now })

	e := echo.New()
	e.Use(func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			if rawID := c.Request().Header.Get("X-Test-User-ID"); rawID != "" {
				uid, err := strconv.ParseInt(rawID, 10, 64)
				if err == nil && uid > 0 {
					c.Set(authUserContextKey, store.User{ID: uid})
				}
			}
			return next(c)
		}
	})
	e.GET("/limited", func(c echo.Context) error {
		return c.NoContent(http.StatusOK)
	}, limiter.UserMiddleware())

	send := func(userID, remoteAddr string) *httptest.ResponseRecorder {
		req := httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/limited", nil)
		req.RemoteAddr = remoteAddr
		if userID != "" {
			req.Header.Set("X-Test-User-ID", userID)
		}
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, req)
		return rec
	}

	// User 10 gets 2 allowed requests, 3rd returns 429 RATE_LIMITED with Retry-After.
	for i := 0; i < 2; i++ {
		if rec := send("10", "198.51.100.10:1234"); rec.Code != http.StatusOK {
			t.Fatalf("user 10 req %d = %d, want 200", i+1, rec.Code)
		}
	}
	blocked := send("10", "198.51.100.10:1234")
	if blocked.Code != http.StatusTooManyRequests || !strings.Contains(blocked.Body.String(), `"RATE_LIMITED"`) {
		t.Fatalf("user 10 req 3 = %d (%s), want 429 RATE_LIMITED", blocked.Code, blocked.Body.String())
	}
	if blocked.Header().Get("Retry-After") == "" {
		t.Fatal("expected Retry-After header on 429 response")
	}

	// User 20 on the exact same IP is isolated and allowed.
	if rec := send("20", "198.51.100.10:1234"); rec.Code != http.StatusOK {
		t.Fatalf("user 20 on same IP = %d, want 200", rec.Code)
	}

	// Unauthenticated request falls back to IP key and is isolated from user keys.
	if rec := send("", "198.51.100.10:1234"); rec.Code != http.StatusOK {
		t.Fatalf("ip fallback req 1 = %d, want 200", rec.Code)
	}

	// Advancing past window resets user 10.
	now = now.Add(time.Minute)
	if rec := send("10", "198.51.100.10:1234"); rec.Code != http.StatusOK {
		t.Fatalf("user 10 after window reset = %d, want 200", rec.Code)
	}
}
