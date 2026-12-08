package handler

import (
	"net/http"

	"hostpanel/internal/store"

	"github.com/labstack/echo/v4"
)

type PublicHandler struct {
	store *store.Store
}

func NewPublicHandler(st *store.Store) *PublicHandler {
	return &PublicHandler{store: st}
}

func (h *PublicHandler) Health(c echo.Context) error {
	return WriteData(c, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *PublicHandler) ListPublicPlans(c echo.Context) error {
	plans, err := h.store.ListActivePlans(c.Request().Context())
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, plans)
}
