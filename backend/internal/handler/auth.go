package handler

import (
	"net/http"

	"hostpanel/internal/config"
	"hostpanel/internal/middleware"
	"hostpanel/internal/service"

	"github.com/labstack/echo/v4"
)

type AuthHandler struct {
	auth *service.AuthService
	cfg  config.Config
}

func NewAuthHandler(authSvc *service.AuthService, cfg config.Config) *AuthHandler {
	return &AuthHandler{
		auth: authSvc,
		cfg:  cfg,
	}
}

func (h *AuthHandler) Register(c echo.Context) error {
	var input service.RegisterInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	user, err := h.auth.Register(c.Request().Context(), input)
	if err != nil {
		return HandleServiceError(c, err)
	}

	return WriteData(c, http.StatusCreated, map[string]any{"user": user})
}

func (h *AuthHandler) Login(c echo.Context) error {
	var input service.LoginInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	user, token, err := h.auth.Login(c.Request().Context(), input)
	if err != nil {
		return HandleServiceError(c, err)
	}

	h.setSessionCookie(c, token)
	return WriteData(c, http.StatusOK, map[string]any{"user": user})
}

func (h *AuthHandler) Logout(c echo.Context) error {
	h.clearSessionCookie(c)
	return WriteData(c, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *AuthHandler) Me(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	return WriteData(c, http.StatusOK, map[string]any{"user": user})
}

func (h *AuthHandler) ChangePassword(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.ChangePasswordInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	newToken, err := h.auth.ChangePassword(c.Request().Context(), user, input)
	if err != nil {
		return HandleServiceError(c, err)
	}

	h.setSessionCookie(c, newToken)
	return WriteData(c, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *AuthHandler) setSessionCookie(c echo.Context, token string) {
	h.writeSessionCookie(c, token, int(service.SessionTTL.Seconds()))
}

func (h *AuthHandler) clearSessionCookie(c echo.Context) {
	h.writeSessionCookie(c, "", -1)
}

func (h *AuthHandler) writeSessionCookie(c echo.Context, token string, maxAge int) {
	// #nosec G124 -- Secure follows COOKIE_SECURE (true in prod for __Host-hp_session, false only in local HTTP dev)
	c.SetCookie(&http.Cookie{
		Name:     h.cfg.SessionCookieName(),
		Value:    token,
		Path:     "/",
		MaxAge:   maxAge,
		Secure:   h.cfg.CookieSecure,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
	})
}
