package handler

import (
	"errors"
	"net/http"
	"time"

	"hostpanel/internal/middleware"
	"hostpanel/internal/service"

	"github.com/labstack/echo/v4"
)

const cronRunWriteTimeout = 80 * time.Second

func (h *PanelHandler) ListCronJobs(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	res, err := h.panel.ListCronJobs(c.Request().Context(), user)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) CreateCronJob(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.CreateCronJobInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	job, err := h.panel.CreateCronJob(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusCreated, map[string]any{"job": job})
}

func (h *PanelHandler) UpdateCronJob(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	jobID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	var input service.UpdateCronJobInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	job, err := h.panel.UpdateCronJob(c.Request().Context(), user, jobID, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"job": job})
}

func (h *PanelHandler) DeleteCronJob(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	jobID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	if err := h.panel.DeleteCronJob(c.Request().Context(), user, jobID, middleware.ClientIP(c.Request())); err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"status": "deleted"})
}

func (h *PanelHandler) RunCronJob(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	jobID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	rc := http.NewResponseController(c.Response())
	if err := rc.SetWriteDeadline(time.Now().Add(cronRunWriteTimeout)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		c.Logger().Warnf("set write deadline for cron run: %v", err)
	}

	job, err := h.panel.RunCronJobNow(c.Request().Context(), user, jobID, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"job": job})
}
