package handler

import (
	"errors"
	"net/http"
	"strconv"
	"time"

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

func (h *PanelHandler) ListActivity(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	limit := 15
	if rawLimit := c.QueryParam("limit"); rawLimit != "" {
		parsed, err := strconv.Atoi(rawLimit)
		if err != nil || parsed < 1 {
			return WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "limit must be a positive integer")
		}
		limit = parsed
	}

	page := 1
	if rawPage := c.QueryParam("page"); rawPage != "" {
		parsed, err := strconv.Atoi(rawPage)
		if err != nil || parsed < 1 {
			return WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "page must be 1 or greater")
		}
		page = parsed
	}

	res, err := h.panel.ListActivity(c.Request().Context(), user, service.PanelActivityQuery{
		Category: c.QueryParam("category"),
		Page:     page,
		Limit:    limit,
	})
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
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

func (h *PanelHandler) UpdateDomainSettings(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	domainID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	var input service.UpdateDomainSettingsInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	domain, err := h.panel.UpdateDomainSettings(c.Request().Context(), user, domainID, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"domain": domain})
}

func (h *PanelHandler) GetDomainEnv(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	domainID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	res, err := h.panel.GetDomainEnv(c.Request().Context(), user, domainID)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) RunDomainFrameworkAction(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	domainID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	var input service.FrameworkActionInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	rc := http.NewResponseController(c.Response())
	if err := rc.SetWriteDeadline(time.Now().Add(80 * time.Second)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		c.Logger().Warnf("set write deadline for framework action: %v", err)
	}

	res, err := h.panel.RunDomainFrameworkAction(c.Request().Context(), user, domainID, input.Action, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) SaveDomainEnv(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	domainID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	var input service.SaveDomainEnvInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	res, err := h.panel.SaveDomainEnv(c.Request().Context(), user, domainID, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) GetPHPOptions(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	res, err := h.panel.GetPHPOptions(c.Request().Context(), user)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) UpdatePHPOptions(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.UpdatePHPOptionsInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	res, err := h.panel.UpdatePHPOptions(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) GetPHPExtensions(c echo.Context) error {
	if _, ok := middleware.CurrentUser(c); !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	res, err := h.panel.GetPHPExtensions(c.Request().Context(), c.QueryParam("version"))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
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

func (h *PanelHandler) ListDatabases(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	res, err := h.panel.ListDatabases(c.Request().Context(), user)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) CreateDatabase(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.CreateDatabaseInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	res, err := h.panel.CreateDatabase(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusCreated, res)
}

func (h *PanelHandler) ResetDatabasePassword(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	dbID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	res, err := h.panel.ResetDatabasePassword(c.Request().Context(), user, dbID, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *PanelHandler) DeleteDatabase(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	dbID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	if err := h.panel.DeleteDatabase(c.Request().Context(), user, dbID, middleware.ClientIP(c.Request())); err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]string{"status": "deleted"})
}
