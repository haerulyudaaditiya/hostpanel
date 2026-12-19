package middleware

import (
	"net/url"
	"slices"
	"strings"

	"github.com/labstack/echo/v4"
)

func SecurityHeaders(webTerminalURL string) echo.MiddlewareFunc {
	frameSources := []string{"'self'", "https://challenges.cloudflare.com"}
	if origin := extractFrameOrigin(webTerminalURL); origin != "" && !slices.Contains(frameSources, origin) {
		frameSources = append(frameSources, origin)
	}
	csp := "base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'none'; frame-src " + strings.Join(frameSources, " ")

	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			h := c.Response().Header()
			h.Set("X-Content-Type-Options", "nosniff")
			h.Set("X-Frame-Options", "DENY")
			h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
			h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
			h.Set("Content-Security-Policy", csp)
			return next(c)
		}
	}
}

func extractFrameOrigin(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.HasPrefix(trimmed, "/") {
		return ""
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return ""
	}
	scheme := strings.ToLower(u.Scheme)
	if (scheme != "http" && scheme != "https") || u.Host == "" {
		return ""
	}
	if strings.ContainsAny(u.Host, " \t\r\n;") {
		return ""
	}
	return scheme + "://" + u.Host
}
