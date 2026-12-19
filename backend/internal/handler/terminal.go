package handler

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"time"

	"github.com/labstack/echo/v4"
)

const terminalCSP = "base-uri 'self'; object-src 'none'; form-action 'self'; frame-ancestors 'self'"

type TerminalProxyHandler struct {
	proxy     *httputil.ReverseProxy
	appOrigin string
}

func NewTerminalProxyHandler(upstreamRaw, appOrigin string) (*TerminalProxyHandler, error) {
	trimmed := strings.TrimSpace(upstreamRaw)
	if trimmed == "" {
		return nil, errors.New("terminal upstream URL is empty")
	}
	target, err := url.Parse(trimmed)
	if err != nil {
		return nil, fmt.Errorf("parse terminal upstream URL: %w", err)
	}
	scheme := strings.ToLower(target.Scheme)
	if (scheme != "http" && scheme != "https") || target.Host == "" {
		return nil, errors.New("terminal upstream URL must use http or https with a valid host")
	}

	proxy := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.Out.URL.Path = stripTerminalPrefix(pr.Out.URL.Path)
			if pr.Out.URL.RawPath != "" {
				pr.Out.URL.RawPath = stripTerminalPrefix(pr.Out.URL.RawPath)
			}
			pr.SetURL(target)
			pr.SetXForwarded()
			pr.Out.Host = target.Host
			pr.Out.Header.Del("Cookie")
		},
		FlushInterval: -1,
		ModifyResponse: func(resp *http.Response) error {
			resp.Header.Del("X-Frame-Options")
			resp.Header.Del("Content-Security-Policy")
			resp.Header.Del("Cache-Control")
			resp.Header.Del("X-Content-Type-Options")
			resp.Header.Del("Referrer-Policy")
			resp.Header.Del("Permissions-Policy")
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			if errors.Is(err, context.Canceled) {
				return
			}
			slog.Error("terminal reverse proxy upstream error", "path", r.URL.Path, "error", err)
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(http.StatusBadGateway)
			if _, writeErr := w.Write([]byte(`{"error":{"code":"BAD_GATEWAY","message":"Web Terminal service is temporarily unavailable"}}`)); writeErr != nil {
				slog.Warn("write terminal bad gateway response", "error", writeErr)
			}
		},
	}

	if base, ok := http.DefaultTransport.(*http.Transport); ok {
		tr := base.Clone()
		tr.ResponseHeaderTimeout = 15 * time.Second
		proxy.Transport = tr
	}

	return &TerminalProxyHandler{
		proxy:     proxy,
		appOrigin: strings.TrimSpace(appOrigin),
	}, nil
}

func (h *TerminalProxyHandler) RedirectToSlash(c echo.Context) error {
	applyTerminalHeaders(c)
	if !validateTerminalOrigin(c.Request(), h.appOrigin) {
		return WriteError(c, http.StatusForbidden, "CSRF_FAILED", "Invalid or missing Origin header")
	}
	target := "/terminal/"
	if rawQuery := c.Request().URL.RawQuery; rawQuery != "" {
		target += "?" + rawQuery
	}
	return c.Redirect(http.StatusFound, target)
}

func (h *TerminalProxyHandler) Proxy(c echo.Context) error {
	applyTerminalHeaders(c)
	if !validateTerminalOrigin(c.Request(), h.appOrigin) {
		return WriteError(c, http.StatusForbidden, "CSRF_FAILED", "Invalid or missing Origin header")
	}

	rc := http.NewResponseController(c.Response())
	if err := rc.SetReadDeadline(time.Time{}); err != nil && !errors.Is(err, http.ErrNotSupported) {
		slog.Warn("clear terminal proxy read deadline", "error", err)
	}
	if err := rc.SetWriteDeadline(time.Time{}); err != nil && !errors.Is(err, http.ErrNotSupported) {
		slog.Warn("clear terminal proxy write deadline", "error", err)
	}

	h.proxy.ServeHTTP(c.Response(), c.Request())
	return nil
}

func applyTerminalHeaders(c echo.Context) {
	hdr := c.Response().Header()
	hdr.Del("X-Frame-Options")
	hdr.Set("Cache-Control", "no-store")
	hdr.Set("Content-Security-Policy", terminalCSP)
}

func stripTerminalPrefix(p string) string {
	stripped := strings.TrimPrefix(p, "/terminal")
	if stripped == "" {
		return "/"
	}
	if !strings.HasPrefix(stripped, "/") {
		return "/" + stripped
	}
	return stripped
}

func isWebSocketUpgrade(r *http.Request) bool {
	for _, v := range r.Header.Values("Upgrade") {
		for _, token := range strings.Split(v, ",") {
			if strings.EqualFold(strings.TrimSpace(token), "websocket") {
				return true
			}
		}
	}
	return false
}

func isTerminalHTMLNavigation(r *http.Request) bool {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		return false
	}
	if r.URL.Path != "/terminal" && r.URL.Path != "/terminal/" {
		return false
	}
	if isWebSocketUpgrade(r) {
		return false
	}
	accept := strings.ToLower(r.Header.Get("Accept"))
	secFetchMode := r.Header.Get("Sec-Fetch-Mode")
	return strings.Contains(accept, "text/html") || strings.EqualFold(secFetchMode, "navigate")
}

func validateTerminalOrigin(r *http.Request, appOrigin string) bool {
	origins := r.Header.Values("Origin")
	if isWebSocketUpgrade(r) {
		return len(origins) == 1 && origins[0] == appOrigin
	}
	if len(origins) > 0 {
		return len(origins) == 1 && origins[0] == appOrigin
	}
	return true
}
