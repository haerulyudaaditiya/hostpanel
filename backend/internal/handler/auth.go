package handler

import (
	"crypto/subtle"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"

	"hostpanel/internal/config"
	"hostpanel/internal/middleware"
	"hostpanel/internal/oauth"
	"hostpanel/internal/service"
	"hostpanel/internal/store"

	"github.com/labstack/echo/v4"
)

const (
	challenge2FACookieName    = "hostpanel_2fa_challenge"
	defaultGitHubAppReturnTo  = "/panel/settings"
	maxGitHubAppReturnToBytes = 256
)

var safePlanQueryRe = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,32}$`)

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

	user, token, err := h.auth.Register(c.Request().Context(), input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}

	h.setSessionCookie(c, token)
	return WriteData(c, http.StatusCreated, map[string]any{"user": user})
}

func (h *AuthHandler) Onboarding(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.OnboardingInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	updated, err := h.auth.CompleteOnboarding(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}

	return WriteData(c, http.StatusOK, map[string]any{"user": updated})
}

func (h *AuthHandler) VerifyEmail(c echo.Context) error {
	var input service.VerifyEmailInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	user, err := h.auth.VerifyEmail(c.Request().Context(), input.Token, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}

	return WriteData(c, http.StatusOK, map[string]any{"user": user})
}

func (h *AuthHandler) ResendVerification(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	alreadyVerified, err := h.auth.ResendVerification(c.Request().Context(), user)
	if err != nil {
		return HandleServiceError(c, err)
	}
	if alreadyVerified {
		return WriteData(c, http.StatusOK, map[string]any{"already_verified": true, "status": "ok"})
	}
	return WriteData(c, http.StatusOK, map[string]any{"already_verified": false, "status": "sent"})
}

func (h *AuthHandler) ForgotPassword(c echo.Context) error {
	var input service.ForgotPasswordInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	if err := h.auth.ForgotPassword(c.Request().Context(), input, middleware.ClientIP(c.Request())); err != nil {
		return HandleServiceError(c, err)
	}

	return WriteData(c, http.StatusOK, map[string]string{
		"message": "Jika email terdaftar, tautan atur ulang password telah dikirim.",
	})
}

func (h *AuthHandler) ResetPassword(c echo.Context) error {
	var input service.ResetPasswordInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	if err := h.auth.ResetPassword(c.Request().Context(), input, middleware.ClientIP(c.Request())); err != nil {
		return HandleServiceError(c, err)
	}

	return WriteData(c, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *AuthHandler) Login(c echo.Context) error {
	var input service.LoginInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	res, err := h.auth.Login(c.Request().Context(), input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	if res.Requires2FA {
		return WriteData(c, http.StatusOK, map[string]any{
			"requires_2fa":    true,
			"challenge_token": res.ChallengeToken,
		})
	}

	h.setSessionCookie(c, res.SessionToken)
	return WriteData(c, http.StatusOK, map[string]any{"user": res.User})
}

func (h *AuthHandler) Login2FA(c echo.Context) error {
	var input service.Verify2FALoginInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}
	if strings.TrimSpace(input.ChallengeToken) == "" {
		if ck, err := c.Cookie(challenge2FACookieName); err == nil {
			input.ChallengeToken = ck.Value
		}
	}

	user, token, err := h.auth.VerifyLogin2FA(c.Request().Context(), input, middleware.ClientIP(c.Request()))
	if err != nil {
		var appErr *service.AppError
		if errors.As(err, &appErr) && appErr.Code == "INVALID_CHALLENGE" {
			h.clear2FAChallengeCookie(c)
		}
		return HandleServiceError(c, err)
	}

	h.clear2FAChallengeCookie(c)
	h.setSessionCookie(c, token)
	return WriteData(c, http.StatusOK, map[string]any{"user": user})
}

func (h *AuthHandler) Setup2FA(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	res, err := h.auth.Setup2FA(c.Request().Context(), user)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *AuthHandler) Enable2FA(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	var input service.Enable2FAInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}
	res, err := h.auth.Enable2FA(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *AuthHandler) Disable2FA(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	var input service.Disable2FAInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}
	if err := h.auth.Disable2FA(c.Request().Context(), user, input, middleware.ClientIP(c.Request())); err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"totp_enabled": false})
}

func (h *AuthHandler) Logout(c echo.Context) error {
	h.clearSessionCookie(c)
	return WriteData(c, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *AuthHandler) LogoutAll(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	if err := h.auth.LogoutAll(c.Request().Context(), user, middleware.ClientIP(c.Request())); err != nil {
		return HandleServiceError(c, err)
	}

	h.clearSessionCookie(c)
	return WriteData(c, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *AuthHandler) Me(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	var impersonatedBy any
	if info, impersonating := middleware.CurrentImpersonator(c); impersonating {
		impersonatedBy = info
	}
	return WriteData(c, http.StatusOK, map[string]any{
		"user":            user,
		"impersonated_by": impersonatedBy,
	})
}

func (h *AuthHandler) StartImpersonation(c echo.Context) error {
	actor, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	if middleware.IsImpersonating(c) {
		return WriteError(c, http.StatusForbidden, "FORBIDDEN", "Cannot start impersonation from an impersonated session")
	}
	targetID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	target, token, err := h.auth.StartImpersonation(c.Request().Context(), actor, targetID, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}

	h.writeSessionCookie(c, token, int(service.ImpersonationTTL.Seconds()))
	return WriteData(c, http.StatusOK, map[string]any{
		"user": target,
		"impersonated_by": service.ImpersonatorInfo{
			ID:       actor.ID,
			Username: actor.Username,
		},
	})
}

func (h *AuthHandler) StopImpersonation(c echo.Context) error {
	target, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	impersonator, ok := middleware.CurrentImpersonator(c)
	if !ok {
		return WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "Not in an impersonation session")
	}

	admin, adminToken, err := h.auth.StopImpersonation(c.Request().Context(), impersonator.ID, target, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}

	h.setSessionCookie(c, adminToken)
	return WriteData(c, http.StatusOK, map[string]any{
		"user":            admin,
		"impersonated_by": nil,
	})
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

	newToken, err := h.auth.ChangePassword(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}

	h.setSessionCookie(c, newToken)
	return WriteData(c, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *AuthHandler) GoogleStart(c echo.Context) error {
	if !h.auth.GoogleOAuthEnabled() {
		return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/login?oauth_error=disabled")
	}

	state, err := oauth.GenerateRandomToken(32)
	if err != nil {
		return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/login?oauth_error=oauth_failed")
	}
	verifier, err := oauth.GenerateRandomToken(32)
	if err != nil {
		return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/login?oauth_error=oauth_failed")
	}
	plan := strings.TrimSpace(c.QueryParam("plan"))
	if !safePlanQueryRe.MatchString(plan) {
		plan = ""
	}

	cookieVal, err := h.auth.SignOAuthState(state, verifier, plan)
	if err != nil {
		return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/login?oauth_error=oauth_failed")
	}

	h.writeOAuthCookie(c, cookieVal, int(service.OAuthStateTTL.Seconds()))
	challenge := oauth.PKCEChallengeS256(verifier)
	return c.Redirect(http.StatusFound, h.auth.GoogleAuthURL(state, challenge))
}

func (h *AuthHandler) GoogleConnect(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	if !h.auth.GoogleOAuthEnabled() {
		return c.Redirect(http.StatusFound, h.settingsGoogleErrorURL("disabled"))
	}

	state, err := oauth.GenerateRandomToken(32)
	if err != nil {
		return c.Redirect(http.StatusFound, h.settingsGoogleErrorURL("oauth_failed"))
	}
	verifier, err := oauth.GenerateRandomToken(32)
	if err != nil {
		return c.Redirect(http.StatusFound, h.settingsGoogleErrorURL("oauth_failed"))
	}

	cookieVal, err := h.auth.SignGoogleOAuthState(state, verifier, service.OAuthModeLink, "", user.ID)
	if err != nil {
		return c.Redirect(http.StatusFound, h.settingsGoogleErrorURL("oauth_failed"))
	}

	h.writeOAuthCookie(c, cookieVal, int(service.OAuthStateTTL.Seconds()))
	challenge := oauth.PKCEChallengeS256(verifier)
	return c.Redirect(http.StatusFound, h.auth.GoogleAuthURL(state, challenge))
}

func (h *AuthHandler) GoogleCallback(c echo.Context) error {
	cookie, cookieErr := c.Cookie(h.oauthCookieName())
	h.writeOAuthCookie(c, "", -1)

	if cookieErr != nil || cookie.Value == "" {
		return c.Redirect(http.StatusFound, h.callbackRedirectURL("error", "oauth_failed"))
	}

	claims, err := h.auth.ParseOAuthState(cookie.Value)
	if err != nil || claims.Provider != service.OAuthProviderGoogle {
		return c.Redirect(http.StatusFound, h.callbackRedirectURL("error", "oauth_failed"))
	}

	redirectErr := func(code string) error {
		if claims.Mode == service.OAuthModeLink {
			return c.Redirect(http.StatusFound, h.settingsGoogleErrorURL(code))
		}
		return c.Redirect(http.StatusFound, h.callbackRedirectURL("error", code))
	}

	if oauthErr := strings.TrimSpace(c.QueryParam("error")); oauthErr != "" {
		code := "oauth_failed"
		if oauthErr == "access_denied" {
			code = "access_denied"
		}
		return redirectErr(code)
	}

	stateParam := c.QueryParam("state")
	if subtle.ConstantTimeCompare([]byte(stateParam), []byte(claims.State)) != 1 {
		return redirectErr("oauth_failed")
	}

	code := strings.TrimSpace(c.QueryParam("code"))
	if code == "" {
		return redirectErr("oauth_failed")
	}

	if claims.Mode == service.OAuthModeLink {
		sessionCookie, sErr := c.Cookie(h.cfg.SessionCookieName())
		if sErr != nil || sessionCookie.Value == "" {
			return redirectErr("unauthorized")
		}
		sessionClaims, pErr := h.auth.ParseToken(sessionCookie.Value)
		if pErr != nil {
			return redirectErr("unauthorized")
		}
		sessionUser, impersonator, aErr := h.auth.AuthenticateSession(c.Request().Context(), sessionClaims)
		if aErr != nil {
			return redirectErr("unauthorized")
		}
		if impersonator != nil {
			return redirectErr("impersonation_blocked")
		}
		if sessionUser.Role != store.UserRoleUser || sessionUser.Status != store.UserStatusActive {
			return redirectErr("unauthorized")
		}
		if sessionUser.ID != claims.LinkUserID {
			return redirectErr("session_mismatch")
		}

		if _, errCode, linkErr := h.auth.HandleGoogleLinkCallback(c.Request().Context(), sessionUser, code, claims.Verifier, middleware.ClientIP(c.Request())); linkErr != nil {
			slog.Warn("google oauth link failed", "code", errCode, "error", linkErr)
			if errCode == "" {
				errCode = "oauth_failed"
			}
			return redirectErr(errCode)
		}
		return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/panel/settings?google=connected")
	}

	res, errCode, err := h.auth.HandleGoogleCallback(c.Request().Context(), code, claims.Verifier, middleware.ClientIP(c.Request()))
	if err != nil {
		slog.Warn("google oauth callback failed", "code", errCode, "error", err)
		if errCode == "" {
			errCode = "oauth_failed"
		}
		return redirectErr(errCode)
	}
	if res.Requires2FA {
		h.set2FAChallengeCookie(c, res.Token)
		return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/login?2fa=1")
	}

	h.setSessionCookie(c, res.Token)
	if claims.Plan != "" && safePlanQueryRe.MatchString(claims.Plan) {
		return c.Redirect(http.StatusFound, h.callbackRedirectURL("plan", claims.Plan))
	}
	return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/auth/callback")
}

func (h *AuthHandler) GoogleDisconnect(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	updated, err := h.auth.DisconnectGoogle(c.Request().Context(), user, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{
		"user":   updated,
		"status": "ok",
	})
}

func (h *AuthHandler) settingsGoogleErrorURL(code string) string {
	q := url.Values{}
	q.Set("google_error", code)
	return h.cfg.AppOrigin + "/panel/settings?" + q.Encode()
}

func (h *AuthHandler) GitHubStart(c echo.Context) error {
	if !h.auth.GitHubOAuthEnabled() {
		return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/login?oauth_error=disabled")
	}

	state, err := oauth.GenerateRandomToken(32)
	if err != nil {
		return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/login?oauth_error=oauth_failed")
	}
	plan := strings.TrimSpace(c.QueryParam("plan"))
	if !safePlanQueryRe.MatchString(plan) {
		plan = ""
	}

	cookieVal, err := h.auth.SignGitHubOAuthState(state, service.OAuthModeLogin, plan, 0)
	if err != nil {
		return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/login?oauth_error=oauth_failed")
	}

	h.writeOAuthCookie(c, cookieVal, int(service.OAuthStateTTL.Seconds()))
	return c.Redirect(http.StatusFound, h.auth.GitHubAuthURL(state))
}

func (h *AuthHandler) GitHubConnect(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	if !h.auth.GitHubOAuthEnabled() {
		return c.Redirect(http.StatusFound, h.settingsGitHubErrorURL("disabled"))
	}

	state, err := oauth.GenerateRandomToken(32)
	if err != nil {
		return c.Redirect(http.StatusFound, h.settingsGitHubErrorURL("oauth_failed"))
	}
	cookieVal, err := h.auth.SignGitHubOAuthState(state, service.OAuthModeLink, "", user.ID)
	if err != nil {
		return c.Redirect(http.StatusFound, h.settingsGitHubErrorURL("oauth_failed"))
	}

	h.writeOAuthCookie(c, cookieVal, int(service.OAuthStateTTL.Seconds()))
	return c.Redirect(http.StatusFound, h.auth.GitHubAuthURL(state))
}

func (h *AuthHandler) GitHubCallback(c echo.Context) error {
	cookie, cookieErr := c.Cookie(h.oauthCookieName())
	h.writeOAuthCookie(c, "", -1)

	if cookieErr != nil || cookie.Value == "" {
		return c.Redirect(http.StatusFound, h.callbackRedirectURL("error", "oauth_failed"))
	}

	claims, err := h.auth.ParseOAuthState(cookie.Value)
	if err != nil || claims.Provider != service.OAuthProviderGitHub {
		return c.Redirect(http.StatusFound, h.callbackRedirectURL("error", "oauth_failed"))
	}

	redirectErr := func(code string) error {
		if claims.Mode == service.OAuthModeLink {
			return c.Redirect(http.StatusFound, h.settingsGitHubErrorURL(code))
		}
		return c.Redirect(http.StatusFound, h.callbackRedirectURL("error", code))
	}

	if oauthErr := strings.TrimSpace(c.QueryParam("error")); oauthErr != "" {
		code := "oauth_failed"
		if oauthErr == "access_denied" {
			code = "access_denied"
		}
		return redirectErr(code)
	}

	stateParam := c.QueryParam("state")
	if subtle.ConstantTimeCompare([]byte(stateParam), []byte(claims.State)) != 1 {
		return redirectErr("oauth_failed")
	}

	code := strings.TrimSpace(c.QueryParam("code"))
	if code == "" {
		return redirectErr("oauth_failed")
	}

	if claims.Mode == service.OAuthModeLink {
		sessionCookie, sErr := c.Cookie(h.cfg.SessionCookieName())
		if sErr != nil || sessionCookie.Value == "" {
			return redirectErr("unauthorized")
		}
		sessionClaims, pErr := h.auth.ParseToken(sessionCookie.Value)
		if pErr != nil {
			return redirectErr("unauthorized")
		}
		sessionUser, impersonator, aErr := h.auth.AuthenticateSession(c.Request().Context(), sessionClaims)
		if aErr != nil {
			return redirectErr("unauthorized")
		}
		if impersonator != nil {
			return redirectErr("impersonation_blocked")
		}
		if sessionUser.Role != store.UserRoleUser || sessionUser.Status != store.UserStatusActive {
			return redirectErr("unauthorized")
		}
		if sessionUser.ID != claims.LinkUserID {
			return redirectErr("session_mismatch")
		}

		if _, errCode, linkErr := h.auth.HandleGitHubLinkCallback(c.Request().Context(), sessionUser, code, middleware.ClientIP(c.Request())); linkErr != nil {
			slog.Warn("github oauth link failed", "code", errCode, "error", linkErr)
			if errCode == "" {
				errCode = "oauth_failed"
			}
			return redirectErr(errCode)
		}
		return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/panel/settings?github=connected")
	}

	res, errCode, loginErr := h.auth.HandleGitHubLoginCallback(c.Request().Context(), code, middleware.ClientIP(c.Request()))
	if loginErr != nil {
		slog.Warn("github oauth callback failed", "code", errCode, "error", loginErr)
		if errCode == "" {
			errCode = "oauth_failed"
		}
		return redirectErr(errCode)
	}
	if res.Requires2FA {
		h.set2FAChallengeCookie(c, res.Token)
		return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/login?2fa=1")
	}

	h.setSessionCookie(c, res.Token)
	if res.IsNew || res.User.Status == store.UserStatusOnboarding {
		if claims.Plan != "" && safePlanQueryRe.MatchString(claims.Plan) {
			q := url.Values{}
			q.Set("plan", claims.Plan)
			return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/onboarding?"+q.Encode())
		}
		return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/onboarding")
	}
	if claims.Plan != "" && safePlanQueryRe.MatchString(claims.Plan) {
		return c.Redirect(http.StatusFound, h.callbackRedirectURL("plan", claims.Plan))
	}
	return c.Redirect(http.StatusFound, h.cfg.AppOrigin+"/auth/callback")
}

func (h *AuthHandler) GitHubDisconnect(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	updated, err := h.auth.DisconnectGitHub(c.Request().Context(), user, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{
		"user":   updated,
		"status": "ok",
	})
}

func (h *AuthHandler) settingsGitHubErrorURL(code string) string {
	q := url.Values{}
	q.Set("github_error", code)
	return h.cfg.AppOrigin + "/panel/settings?" + q.Encode()
}

func sanitizeGitHubAppReturnTo(raw string) string {
	if raw == "" || len(raw) > maxGitHubAppReturnToBytes {
		return defaultGitHubAppReturnTo
	}
	for i := 0; i < len(raw); i++ {
		if raw[i] < 0x20 || raw[i] == 0x7f || raw[i] == '\\' {
			return defaultGitHubAppReturnTo
		}
	}
	if !strings.HasPrefix(raw, "/panel/") || strings.HasPrefix(raw, "//") {
		return defaultGitHubAppReturnTo
	}
	lower := strings.ToLower(raw)
	for _, forbidden := range []string{"http:", "https:", "javascript:", "data:"} {
		if strings.Contains(lower, forbidden) {
			return defaultGitHubAppReturnTo
		}
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "" || u.Host != "" || u.User != nil || u.Opaque != "" || u.Fragment != "" {
		return defaultGitHubAppReturnTo
	}
	if strings.Contains(u.Path, "..") {
		return defaultGitHubAppReturnTo
	}
	cleaned := path.Clean(u.Path)
	if !strings.HasPrefix(cleaned, "/panel/") {
		return defaultGitHubAppReturnTo
	}
	if u.RawQuery != "" {
		return cleaned + "?" + u.RawQuery
	}
	return cleaned
}

func (h *AuthHandler) oauthReturnCookieName() string {
	if h.cfg.CookieSecure {
		return "__Host-hp_oauth_return"
	}
	return "hp_oauth_return"
}

func (h *AuthHandler) writeOAuthReturnCookie(c echo.Context, value string, maxAge int) {
	// #nosec G124 -- Secure follows COOKIE_SECURE (true in prod for __Host-hp_oauth_return, false only in local HTTP dev)
	c.SetCookie(&http.Cookie{
		Name:     h.oauthReturnCookieName(),
		Value:    value,
		Path:     "/",
		MaxAge:   maxAge,
		Secure:   h.cfg.CookieSecure,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
	})
}

func (h *AuthHandler) githubAppRedirectURL(returnTo, key, val string) string {
	safe := sanitizeGitHubAppReturnTo(returnTo)
	u, err := url.Parse(safe)
	if err != nil {
		u = &url.URL{Path: defaultGitHubAppReturnTo}
	}
	q := u.Query()
	q.Set(key, val)
	u.RawQuery = q.Encode()
	return h.cfg.AppOrigin + u.String()
}

func (h *AuthHandler) GitHubAppInstall(c echo.Context) error {
	returnTo := sanitizeGitHubAppReturnTo(c.QueryParam("return_to"))
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	if !h.auth.GitHubAppEnabled() {
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "disabled"))
	}
	if !user.GitHubConnected || strings.TrimSpace(user.GitHubID) == "" {
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "github_required"))
	}

	state, err := oauth.GenerateRandomToken(32)
	if err != nil {
		slog.Error("generate github app state", "error", err)
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "oauth_failed"))
	}

	cookieVal, err := h.auth.SignGitHubAppState(state, user.ID)
	if err != nil {
		slog.Error("sign github app state", "error", err)
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "oauth_failed"))
	}

	h.writeOAuthCookie(c, cookieVal, int(service.OAuthStateTTL.Seconds()))
	h.writeOAuthReturnCookie(c, url.QueryEscape(returnTo), int(service.OAuthStateTTL.Seconds()))
	return c.Redirect(http.StatusFound, h.auth.GitHubAppInstallURL(state))
}

func (h *AuthHandler) GitHubAppCallback(c echo.Context) error {
	cookie, cookieErr := c.Cookie(h.oauthCookieName())
	h.writeOAuthCookie(c, "", -1)

	returnTo := defaultGitHubAppReturnTo
	if rc, rcErr := c.Cookie(h.oauthReturnCookieName()); rcErr == nil && rc.Value != "" {
		if decoded, decErr := url.QueryUnescape(rc.Value); decErr == nil {
			returnTo = sanitizeGitHubAppReturnTo(decoded)
		}
	}
	h.writeOAuthReturnCookie(c, "", -1)

	if cookieErr != nil || cookie.Value == "" {
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "oauth_failed"))
	}

	claims, err := h.auth.ParseOAuthState(cookie.Value)
	if err != nil || claims.Provider != service.OAuthProviderGitHubApp || claims.Mode != service.OAuthModeInstall {
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "oauth_failed"))
	}

	stateParam := c.QueryParam("state")
	if subtle.ConstantTimeCompare([]byte(stateParam), []byte(claims.State)) != 1 {
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "oauth_failed"))
	}

	sessionCookie, sErr := c.Cookie(h.cfg.SessionCookieName())
	if sErr != nil || sessionCookie.Value == "" {
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "unauthorized"))
	}
	sessionClaims, pErr := h.auth.ParseToken(sessionCookie.Value)
	if pErr != nil {
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "unauthorized"))
	}
	sessionUser, impersonator, aErr := h.auth.AuthenticateSession(c.Request().Context(), sessionClaims)
	if aErr != nil {
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "unauthorized"))
	}
	if impersonator != nil {
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "impersonation_blocked"))
	}
	if sessionUser.Role != store.UserRoleUser || sessionUser.Status != store.UserStatusActive {
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "unauthorized"))
	}
	if sessionUser.ID != claims.LinkUserID {
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "session_mismatch"))
	}

	installID, parseErr := strconv.ParseInt(strings.TrimSpace(c.QueryParam("installation_id")), 10, 64)
	if parseErr != nil || installID <= 0 {
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", "oauth_failed"))
	}

	if _, errCode, instErr := h.auth.HandleGitHubAppInstallCallback(c.Request().Context(), sessionUser, installID, middleware.ClientIP(c.Request())); instErr != nil {
		slog.Warn("github app install failed", "code", errCode, "error", instErr)
		if errCode == "" {
			errCode = "oauth_failed"
		}
		return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app_error", errCode))
	}
	return c.Redirect(http.StatusFound, h.githubAppRedirectURL(returnTo, "github_app", "installed"))
}

func (h *AuthHandler) GitHubAppDisconnect(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	updated, err := h.auth.DisconnectGitHubApp(c.Request().Context(), user, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{
		"user":   updated,
		"status": "ok",
	})
}

func (h *AuthHandler) callbackRedirectURL(key, val string) string {
	q := url.Values{}
	q.Set(key, val)
	return h.cfg.AppOrigin + "/auth/callback?" + q.Encode()
}

func (h *AuthHandler) oauthCookieName() string {
	if h.cfg.CookieSecure {
		return "__Host-hp_oauth"
	}
	return "hp_oauth"
}

func (h *AuthHandler) writeOAuthCookie(c echo.Context, value string, maxAge int) {
	// #nosec G124 -- Secure follows COOKIE_SECURE (true in prod for __Host-hp_oauth, false only in local HTTP dev)
	c.SetCookie(&http.Cookie{
		Name:     h.oauthCookieName(),
		Value:    value,
		Path:     "/",
		MaxAge:   maxAge,
		Secure:   h.cfg.CookieSecure,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
	})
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

func (h *AuthHandler) set2FAChallengeCookie(c echo.Context, token string) {
	h.write2FAChallengeCookie(c, token, int(service.Challenge2FATTL.Seconds()))
}

func (h *AuthHandler) clear2FAChallengeCookie(c echo.Context) {
	h.write2FAChallengeCookie(c, "", -1)
}

func (h *AuthHandler) write2FAChallengeCookie(c echo.Context, token string, maxAge int) {
	// #nosec G124 -- Secure is true in prod or when COOKIE_SECURE=true (false only in local HTTP dev)
	c.SetCookie(&http.Cookie{
		Name:     challenge2FACookieName,
		Value:    token,
		Path:     "/api/auth",
		MaxAge:   maxAge,
		Secure:   h.cfg.IsProd() || h.cfg.CookieSecure,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
	})
}
