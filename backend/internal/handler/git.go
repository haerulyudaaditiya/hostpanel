package handler

import (
	"errors"
	"io"
	"log/slog"
	"net/http"
	"time"

	"hostpanel/internal/middleware"
	"hostpanel/internal/service"

	"github.com/labstack/echo/v4"
)

const (
	maxGitHubWebhookBytes = 1 << 20
	gitDeployWriteTimeout = 5 * time.Minute
)

func (h *PanelHandler) ListGitHubRepos(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	repos, err := h.panel.ListGitHubRepos(c.Request().Context(), user)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"repos": repos})
}

func (h *PanelHandler) ListGitHubBranches(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	branches, err := h.panel.ListGitHubBranches(c.Request().Context(), user, c.Param("owner"), c.Param("repo"))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"branches": branches})
}

func (h *PanelHandler) GetDomainGit(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	domainID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	res, err := h.panel.GetDomainGit(c.Request().Context(), user, domainID)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) UpsertDomainGit(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	domainID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	var input service.UpsertDomainGitInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	res, err := h.panel.UpsertDomainGit(c.Request().Context(), user, domainID, input)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) DeleteDomainGit(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	domainID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	if err := h.panel.DeleteDomainGit(c.Request().Context(), user, domainID); err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *PanelHandler) DeployDomainGit(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	domainID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	rc := http.NewResponseController(c.Response())
	if err := rc.SetWriteDeadline(time.Now().Add(gitDeployWriteTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		slog.Warn("extend git deploy write deadline failed", "error", err)
	}

	logEntry, err := h.panel.DeployDomainGit(c.Request().Context(), user, domainID, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"log": logEntry})
}

func (h *PanelHandler) GitHubWebhook(c echo.Context) error {
	domainID, ok := parseIDParam(c, "domain_id")
	if !ok {
		return nil
	}

	body, err := io.ReadAll(io.LimitReader(c.Request().Body, maxGitHubWebhookBytes+1))
	if err != nil {
		return WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "Unable to read webhook body")
	}
	if len(body) > maxGitHubWebhookBytes {
		return WriteError(c, http.StatusRequestEntityTooLarge, "VALIDATION_ERROR", "Webhook body exceeds 1 MB limit")
	}

	event := c.Request().Header.Get("X-GitHub-Event")
	sig := c.Request().Header.Get("X-Hub-Signature-256")
	status, res, err := h.panel.HandleGitHubWebhook(c.Request().Context(), domainID, event, sig, body, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, status, res)
}

func (h *PanelHandler) GitHubAppWebhook(c echo.Context) error {
	body, err := io.ReadAll(io.LimitReader(c.Request().Body, maxGitHubWebhookBytes+1))
	if err != nil {
		return WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "Unable to read webhook body")
	}
	if len(body) > maxGitHubWebhookBytes {
		return WriteError(c, http.StatusRequestEntityTooLarge, "VALIDATION_ERROR", "Webhook body exceeds 1 MB limit")
	}

	event := c.Request().Header.Get("X-GitHub-Event")
	sig := c.Request().Header.Get("X-Hub-Signature-256")
	status, res, err := h.panel.HandleGitHubAppWebhook(c.Request().Context(), event, sig, body, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, status, res)
}
