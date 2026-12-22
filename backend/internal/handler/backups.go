package handler

import (
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"hostpanel/internal/middleware"
	"hostpanel/internal/service"

	"github.com/labstack/echo/v4"
)

func (h *PanelHandler) ListBackups(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	res, err := h.panel.ListBackups(c.Request().Context(), user)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) CreateBackup(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.CreateBackupInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	rc := http.NewResponseController(c.Response())
	if err := rc.SetWriteDeadline(time.Now().Add(fileTransferTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		return HandleServiceError(c, err)
	}

	backup, err := h.panel.CreateBackup(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusCreated, map[string]any{"backup": backup})
}

func (h *PanelHandler) DownloadBackup(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	backupID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	handle, err := h.panel.OpenBackupDownload(c.Request().Context(), user, backupID)
	if err != nil {
		return HandleServiceError(c, err)
	}
	defer func() {
		if closeErr := handle.Close(); closeErr != nil {
			slog.Warn("close backup download handle failed", "error", closeErr)
		}
	}()

	rc := http.NewResponseController(c.Response())
	if err := rc.SetWriteDeadline(time.Now().Add(fileTransferTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		return HandleServiceError(c, err)
	}

	c.Response().Header().Set("Content-Disposition", `attachment; filename="`+handle.Filename+`"`)
	c.Response().Header().Set("X-Content-Type-Options", "nosniff")
	c.Response().Header().Set("Content-Length", strconv.FormatInt(handle.SizeBytes, 10))
	return c.Stream(http.StatusOK, "application/zip", handle.File)
}

func (h *PanelHandler) RestoreBackup(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	backupID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	var input service.RestoreBackupInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	rc := http.NewResponseController(c.Response())
	if err := rc.SetWriteDeadline(time.Now().Add(fileTransferTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		return HandleServiceError(c, err)
	}

	res, err := h.panel.RestoreBackup(c.Request().Context(), user, backupID, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) DeleteBackup(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	backupID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	if err := h.panel.DeleteBackup(c.Request().Context(), user, backupID, middleware.ClientIP(c.Request())); err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]string{"status": "deleted"})
}
