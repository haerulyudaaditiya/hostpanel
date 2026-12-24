package middleware

import (
	"mime"
	"net/http"
	"strings"

	"github.com/labstack/echo/v4"
)

const (
	uploadPath           = "/api/panel/files/upload"
	githubWebhookPrefix = "/api/webhooks/github/"
	// #nosec G101 -- webhook route path constant, not a credential
	githubAppWebhookPath = "/api/webhooks/github-app"
)

func StrictCSRF(appOrigin string) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			req := c.Request()
			if !isMutatingMethod(req.Method) {
				return next(c)
			}
			// GitHub webhooks authenticate via HMAC-SHA256 signature, not browser cookies.
			if req.URL.Path == githubAppWebhookPath || strings.HasPrefix(req.URL.Path, githubWebhookPrefix) {
				return next(c)
			}

			origin := req.Header.Get("Origin")
			if origin == "" || origin != appOrigin {
				return writeError(c, http.StatusForbidden, "CSRF_FAILED", "Invalid or missing Origin header")
			}

			if req.Header.Get("X-Requested-With") == "" && req.Header.Get("X-CSRF-Token") == "" {
				return writeError(c, http.StatusForbidden, "CSRF_FAILED", "Missing required CSRF header")
			}

			ct := req.Header.Get("Content-Type")
			if ct == "" {
				if req.ContentLength > 0 {
					return writeError(c, http.StatusForbidden, "CSRF_FAILED", "Content-Type header is required")
				}
				return next(c)
			}

			mediaType, _, err := mime.ParseMediaType(ct)
			if err != nil {
				return writeError(c, http.StatusForbidden, "CSRF_FAILED", "Invalid Content-Type header")
			}

			if mediaType == "application/x-www-form-urlencoded" || mediaType == "text/plain" {
				return writeError(c, http.StatusForbidden, "CSRF_FAILED", "Form-encoded content type is not allowed")
			}

			if req.URL.Path != uploadPath && mediaType != "application/json" {
				return writeError(c, http.StatusForbidden, "CSRF_FAILED", "Content-Type must be application/json")
			}

			return next(c)
		}
	}
}

func isMutatingMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}
