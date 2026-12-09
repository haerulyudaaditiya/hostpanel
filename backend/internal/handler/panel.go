package handler

import (
	"net/http"

	"hostpanel/internal/middleware"
	"hostpanel/internal/service"

	"github.com/labstack/echo/v4"
)

type PanelHandler struct {
	panel *service.PanelService
}

func NewPanelHandler(panelSvc *service.PanelService) *PanelHandler {
	return &PanelHandler{panel: panelSvc}
}

func (h *PanelHandler) Overview(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	overview, err := h.panel.GetOverview(c.Request().Context(), user)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, overview)
}

func (h *PanelHandler) ListDomains(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	domains, err := h.panel.ListDomains(c.Request().Context(), user)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, domains)
}

func (h *PanelHandler) CreateDomain(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.CreateDomainInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	domain, err := h.panel.CreateDomain(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusCreated, map[string]any{"domain": domain})
}

func (h *PanelHandler) SwitchDomainPHP(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	domainID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	var input service.SwitchDomainPHPInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	domain, err := h.panel.SwitchDomainPHP(c.Request().Context(), user, domainID, input.PHPVersion, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"domain": domain})
}

func (h *PanelHandler) DeleteDomain(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	domainID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	var deleteFiles bool
	switch raw := c.QueryParam("delete_files"); raw {
	case "", "false":
		deleteFiles = false
	case "true":
		deleteFiles = true
	default:
		return WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "delete_files must be true or false")
	}

	if err := h.panel.DeleteDomain(c.Request().Context(), user, domainID, deleteFiles, middleware.ClientIP(c.Request())); err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]string{"status": "deleted"})
}
