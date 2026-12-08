package handler

import (
	"net/http"
	"strconv"

	"hostpanel/internal/middleware"
	"hostpanel/internal/service"
	"hostpanel/internal/store"

	"github.com/labstack/echo/v4"
)

type AdminHandler struct {
	admin *service.AdminService
}

func NewAdminHandler(adminSvc *service.AdminService) *AdminHandler {
	return &AdminHandler{admin: adminSvc}
}

func (h *AdminHandler) Overview(c echo.Context) error {
	overview, err := h.admin.GetOverview(c.Request().Context())
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, overview)
}

func (h *AdminHandler) ListUsers(c echo.Context) error {
	users, err := h.admin.ListUsers(c.Request().Context(), c.QueryParam("status"))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, users)
}

func (h *AdminHandler) ApproveUser(c echo.Context) error {
	actor, ok := currentActor(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	targetID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	res, err := h.admin.ApproveUser(c.Request().Context(), actor, targetID, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *AdminHandler) SuspendUser(c echo.Context) error {
	actor, ok := currentActor(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	targetID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	user, err := h.admin.SuspendUser(c.Request().Context(), actor, targetID, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"user": user})
}

func (h *AdminHandler) UnsuspendUser(c echo.Context) error {
	actor, ok := currentActor(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	targetID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	user, err := h.admin.UnsuspendUser(c.Request().Context(), actor, targetID, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"user": user})
}

func (h *AdminHandler) UpdateUserPlan(c echo.Context) error {
	actor, ok := currentActor(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	targetID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	var input service.UpdateUserPlanInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	user, err := h.admin.UpdateUserPlan(c.Request().Context(), actor, targetID, input.PlanID, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"user": user})
}

func (h *AdminHandler) ResetUserPassword(c echo.Context) error {
	actor, ok := currentActor(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	targetID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	res, err := h.admin.ResetUserPassword(c.Request().Context(), actor, targetID, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *AdminHandler) DeleteUser(c echo.Context) error {
	actor, ok := currentActor(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	targetID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	if err := h.admin.DeleteUser(c.Request().Context(), actor, targetID, middleware.ClientIP(c.Request())); err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]string{"status": "deleted"})
}

func (h *AdminHandler) ListPlans(c echo.Context) error {
	plans, err := h.admin.ListPlans(c.Request().Context())
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, plans)
}

func (h *AdminHandler) CreatePlan(c echo.Context) error {
	actor, ok := currentActor(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.PlanInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	plan, err := h.admin.CreatePlan(c.Request().Context(), actor, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusCreated, map[string]any{"plan": plan})
}

func (h *AdminHandler) UpdatePlan(c echo.Context) error {
	actor, ok := currentActor(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	planID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	var input service.PlanInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	plan, err := h.admin.UpdatePlan(c.Request().Context(), actor, planID, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"plan": plan})
}

func (h *AdminHandler) ListResources(c echo.Context) error {
	resources, err := h.admin.ListResources(c.Request().Context())
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, resources)
}

func (h *AdminHandler) UpdateAnnouncement(c echo.Context) error {
	actor, ok := currentActor(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.UpdateAnnouncementInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	msg, err := h.admin.UpdateAnnouncement(c.Request().Context(), actor, input.Message, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]string{"message": msg})
}

func (h *AdminHandler) ListAuditLogs(c echo.Context) error {
	limit := 50
	if rawLimit := c.QueryParam("limit"); rawLimit != "" {
		parsed, err := strconv.Atoi(rawLimit)
		if err != nil {
			return WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "limit must be an integer")
		}
		limit = parsed
	}

	offset := 0
	if rawOffset := c.QueryParam("offset"); rawOffset != "" {
		parsed, err := strconv.Atoi(rawOffset)
		if err != nil {
			return WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "offset must be an integer")
		}
		offset = parsed
	}

	page, err := h.admin.ListAuditLogs(c.Request().Context(), limit, offset)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, page)
}

func currentActor(c echo.Context) (store.User, bool) {
	return middleware.CurrentUser(c)
}

func parseIDParam(c echo.Context, name string) (int64, bool) {
	id, err := strconv.ParseInt(c.Param(name), 10, 64)
	if err != nil || id <= 0 {
		if writeErr := WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "Invalid "+name+" parameter"); writeErr != nil {
			return 0, false
		}
		return 0, false
	}
	return id, true
}
