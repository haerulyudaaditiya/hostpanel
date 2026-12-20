package middleware

import (
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/labstack/echo/v4"
)

type rateWindow struct {
	count   int
	resetAt time.Time
}

type IPRateLimiter struct {
	mu      sync.Mutex
	limit   int
	window  time.Duration
	now     func() time.Time
	clients map[string]rateWindow
}

func NewIPRateLimiter(limit int, window time.Duration) *IPRateLimiter {
	return NewIPRateLimiterWithClock(limit, window, time.Now)
}

func NewIPRateLimiterWithClock(limit int, window time.Duration, now func() time.Time) *IPRateLimiter {
	if limit <= 0 {
		limit = 1
	}
	if window <= 0 {
		window = time.Minute
	}
	if now == nil {
		now = time.Now
	}
	return &IPRateLimiter{
		limit:   limit,
		window:  window,
		now:     now,
		clients: make(map[string]rateWindow),
	}
}

func (l *IPRateLimiter) Allow(ip string) (bool, time.Duration) {
	now := l.now()

	l.mu.Lock()
	defer l.mu.Unlock()

	if len(l.clients) > 1024 {
		for k, entry := range l.clients {
			if !now.Before(entry.resetAt) {
				delete(l.clients, k)
			}
		}
	}

	entry, ok := l.clients[ip]
	if !ok || !now.Before(entry.resetAt) {
		l.clients[ip] = rateWindow{
			count:   1,
			resetAt: now.Add(l.window),
		}
		return true, 0
	}

	if entry.count >= l.limit {
		retryAfter := entry.resetAt.Sub(now)
		if retryAfter < time.Second {
			retryAfter = time.Second
		}
		return false, retryAfter
	}

	entry.count++
	l.clients[ip] = entry
	return true, 0
}

func (l *IPRateLimiter) Middleware() echo.MiddlewareFunc {
	return l.middlewareWithKey(func(c echo.Context) string {
		return ClientIP(c.Request())
	})
}

func (l *IPRateLimiter) UserMiddleware() echo.MiddlewareFunc {
	return l.middlewareWithKey(func(c echo.Context) string {
		if user, ok := CurrentUser(c); ok && user.ID > 0 {
			return "user:" + strconv.FormatInt(user.ID, 10)
		}
		return "ip:" + ClientIP(c.Request())
	})
}

func (l *IPRateLimiter) middlewareWithKey(keyFn func(echo.Context) string) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			allowed, retryAfter := l.Allow(keyFn(c))
			if !allowed {
				seconds := int(retryAfter.Seconds())
				if seconds < 1 {
					seconds = 1
				}
				c.Response().Header().Set("Retry-After", strconv.Itoa(seconds))
				return writeError(c, http.StatusTooManyRequests, "RATE_LIMITED", "Too many requests. Please try again later.")
			}
			return next(c)
		}
	}
}

func ClientIP(r *http.Request) string {
	host := extractHost(r.RemoteAddr)
	remoteIP := net.ParseIP(host)
	if remoteIP != nil && remoteIP.IsLoopback() {
		cfIP := strings.TrimSpace(r.Header.Get("CF-Connecting-IP"))
		if parsedCF := net.ParseIP(cfIP); parsedCF != nil {
			return parsedCF.String()
		}
	}
	if remoteIP != nil {
		return remoteIP.String()
	}
	if host != "" {
		return host
	}
	return "unknown"
}

func extractHost(remoteAddr string) string {
	trimmed := strings.TrimSpace(remoteAddr)
	if trimmed == "" {
		return ""
	}
	host, _, err := net.SplitHostPort(trimmed)
	if err == nil {
		return host
	}
	return strings.Trim(trimmed, "[]")
}
