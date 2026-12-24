package handler

import (
	"net/http"

	"hostpanel/internal/config"
	"hostpanel/internal/store"

	"github.com/labstack/echo/v4"
)

type PublicHandler struct {
	store *store.Store
	cfg   config.Config
}

func NewPublicHandler(st *store.Store, cfg config.Config) *PublicHandler {
	return &PublicHandler{
		store: st,
		cfg:   cfg,
	}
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

func (h *PublicHandler) Status(c echo.Context) error {
	announcement, err := h.store.GetSetting(c.Request().Context(), store.SettingAnnouncement)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{
		"brand_name":           h.cfg.AppBrandName,
		"base_domain":          h.cfg.BaseDomain,
		"announcement":         announcement,
		"google_oauth_enabled": h.cfg.GoogleOAuthEnabled(),
		"github_oauth_enabled": h.cfg.GitHubOAuthEnabled(),
		"github_app_enabled":   h.cfg.GitHubAppEnabled(),
		"turnstile_site_key":   h.cfg.TurnstileSiteKey,
		"support_whatsapp_url": h.cfg.SupportWhatsAppURL,
		"support_email":        h.cfg.SupportEmail,
	})
}
