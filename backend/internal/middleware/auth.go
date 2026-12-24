package middleware

import (
	"errors"
	"net/http"

	"hostpanel/internal/service"
	"hostpanel/internal/store"

	"github.com/labstack/echo/v4"
)

const (
	authUserContextKey         = "auth_user"
	authImpersonatorContextKey = "auth_impersonator"
)

func CurrentUser(c echo.Context) (store.User, bool) {
	val := c.Get(authUserContextKey)
	if val == nil {
		return store.User{}, false
	}
	user, ok := val.(store.User)
	return user, ok
}

func CurrentImpersonator(c echo.Context) (*service.ImpersonatorInfo, bool) {
	val := c.Get(authImpersonatorContextKey)
	if val == nil {
		return nil, false
	}
	info, ok := val.(*service.ImpersonatorInfo)
	return info, ok && info != nil
}

func IsImpersonating(c echo.Context) bool {
	_, ok := CurrentImpersonator(c)
	return ok
}

func RequireAuth(authSvc *service.AuthService, cookieName string) echo.MiddlewareFunc {
	return RequireAuthWithRedirect(authSvc, cookieName, "", nil)
}

func RequireAuthWithRedirect(authSvc *service.AuthService, cookieName, redirectPath string, shouldRedirect func(*http.Request) bool) echo.MiddlewareFunc {
	unauthorizedOrRedirect := func(c echo.Context, code, message string) error {
		if redirectPath != "" && shouldRedirect != nil && shouldRedirect(c.Request()) {
			c.Response().Header().Set("Cache-Control", "no-store")
			return c.Redirect(http.StatusFound, redirectPath)
		}
		return writeError(c, http.StatusUnauthorized, code, message)
	}

	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			cookie, err := c.Cookie(cookieName)
			if err != nil || cookie.Value == "" {
				return unauthorizedOrRedirect(c, "UNAUTHORIZED", "Authentication required")
			}

			claims, err := authSvc.ParseToken(cookie.Value)
			if err != nil {
				var authErr *service.AuthError
				if errors.As(err, &authErr) {
					if authErr.Status == http.StatusUnauthorized {
						return unauthorizedOrRedirect(c, authErr.Code, authErr.Message)
					}
					return writeError(c, authErr.Status, authErr.Code, authErr.Message)
				}
				return unauthorizedOrRedirect(c, "UNAUTHORIZED", "Invalid or expired session")
			}

			user, impersonator, err := authSvc.AuthenticateSession(c.Request().Context(), claims)
			if err != nil {
				var authErr *service.AuthError
				if errors.As(err, &authErr) {
					if authErr.Status == http.StatusUnauthorized {
						return unauthorizedOrRedirect(c, authErr.Code, authErr.Message)
					}
					return writeError(c, authErr.Status, authErr.Code, authErr.Message)
				}
				return writeError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "Internal server error")
			}

			c.Set(authUserContextKey, user)
			if impersonator != nil {
				c.Set(authImpersonatorContextKey, impersonator)
				c.SetRequest(c.Request().WithContext(service.WithImpersonator(c.Request().Context(), impersonator)))
			}
			return next(c)
		}
	}
}

func RequireAdmin() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			user, ok := CurrentUser(c)
			if !ok {
				return writeError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
			}
			if user.Role != store.UserRoleAdmin {
				return writeError(c, http.StatusForbidden, "FORBIDDEN", "Administrator access required")
			}
			if user.Status != store.UserStatusActive {
				return writeError(c, http.StatusForbidden, "ACCOUNT_SUSPENDED", "Account is suspended")
			}
			return next(c)
		}
	}
}

func RequireActiveUser() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			user, ok := CurrentUser(c)
			if !ok {
				return writeError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
			}
			if user.Role != store.UserRoleUser {
				return writeError(c, http.StatusForbidden, "FORBIDDEN", "Client account required")
			}
			switch user.Status {
			case store.UserStatusActive:
				return next(c)
			case store.UserStatusOnboarding:
				return writeError(c, http.StatusForbidden, "ACCOUNT_ONBOARDING", "Account setup is incomplete")
			case store.UserStatusPending:
				return writeError(c, http.StatusForbidden, "ACCOUNT_PENDING", "Account is pending administrator approval")
			case store.UserStatusSuspended:
				return writeError(c, http.StatusForbidden, "ACCOUNT_SUSPENDED", "Account is suspended")
			default:
				return writeError(c, http.StatusForbidden, "FORBIDDEN", "Account is not active")
			}
		}
	}
}

func RequireBillingAccess() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			user, ok := CurrentUser(c)
			if !ok {
				return writeError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
			}
			if user.Role != store.UserRoleUser {
				return writeError(c, http.StatusForbidden, "FORBIDDEN", "Client account required")
			}
			switch user.Status {
			case store.UserStatusPending, store.UserStatusActive:
				return next(c)
			case store.UserStatusSuspended:
				if user.IsBillingSuspended() {
					return next(c)
				}
				return writeError(c, http.StatusForbidden, "ACCOUNT_SUSPENDED", "Account is suspended")
			case store.UserStatusOnboarding:
				return writeError(c, http.StatusForbidden, "ACCOUNT_ONBOARDING", "Account setup is incomplete")
			default:
				return writeError(c, http.StatusForbidden, "FORBIDDEN", "Account is not permitted to access billing")
			}
		}
	}
}

func BlockDuringImpersonation() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			if IsImpersonating(c) {
				return writeError(c, http.StatusForbidden, "FORBIDDEN", "Action is not allowed during admin impersonation")
			}
			return next(c)
		}
	}
}
