package middleware

import (
	"errors"
	"net/http"

	"hostpanel/internal/service"
	"hostpanel/internal/store"

	"github.com/labstack/echo/v4"
)

const authUserContextKey = "auth_user"

func CurrentUser(c echo.Context) (store.User, bool) {
	val := c.Get(authUserContextKey)
	if val == nil {
		return store.User{}, false
	}
	user, ok := val.(store.User)
	return user, ok
}

func RequireAuth(authSvc *service.AuthService, cookieName string) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			cookie, err := c.Cookie(cookieName)
			if err != nil || cookie.Value == "" {
				return writeError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
			}

			claims, err := authSvc.ParseToken(cookie.Value)
			if err != nil {
				var authErr *service.AuthError
				if errors.As(err, &authErr) {
					return writeError(c, authErr.Status, authErr.Code, authErr.Message)
				}
				return writeError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Invalid or expired session")
			}

			user, err := authSvc.AuthenticateClaims(c.Request().Context(), claims)
			if err != nil {
				var authErr *service.AuthError
				if errors.As(err, &authErr) {
					return writeError(c, authErr.Status, authErr.Code, authErr.Message)
				}
				return writeError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "Internal server error")
			}

			c.Set(authUserContextKey, user)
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
