package handler

import (
	"net/http"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/mailer"
	"hostpanel/internal/middleware"
	"hostpanel/internal/oauth"
	"hostpanel/internal/service"
	"hostpanel/internal/store"
	"hostpanel/internal/turnstile"

	"github.com/labstack/echo/v4"
	echomw "github.com/labstack/echo/v4/middleware"
)

type Server struct {
	Echo  *echo.Echo
	Panel *echo.Group
	Admin *echo.Group
}

type ServerConfig struct {
	LoginRateLimit    int
	RegisterRateLimit int
	RateWindow        time.Duration
	Mailer            mailer.Mailer
	Turnstile         turnstile.Verifier
	GoogleOAuth       oauth.GoogleProvider
}

type ServerOption func(*ServerConfig)

func WithRateLimits(loginLimit, registerLimit int, window time.Duration) ServerOption {
	return func(sc *ServerConfig) {
		if loginLimit > 0 {
			sc.LoginRateLimit = loginLimit
		}
		if registerLimit > 0 {
			sc.RegisterRateLimit = registerLimit
		}
		if window > 0 {
			sc.RateWindow = window
		}
	}
}

func WithMailer(m mailer.Mailer) ServerOption {
	return func(sc *ServerConfig) {
		sc.Mailer = m
	}
}

func WithTurnstile(v turnstile.Verifier) ServerOption {
	return func(sc *ServerConfig) {
		sc.Turnstile = v
	}
}

func WithGoogleOAuth(g oauth.GoogleProvider) ServerOption {
	return func(sc *ServerConfig) {
		sc.GoogleOAuth = g
	}
}

func NewServer(cfg config.Config, st *store.Store, exec executor.Executor, opts ...ServerOption) *Server {
	sc := ServerConfig{
		LoginRateLimit:    10,
		RegisterRateLimit: 5,
		RateWindow:        time.Minute,
	}
	for _, opt := range opts {
		opt(&sc)
	}

	e := echo.New()
	e.HideBanner = true
	e.HidePort = true
	e.HTTPErrorHandler = HTTPErrorHandler

	e.Use(echomw.Recover())
	e.Use(echomw.RequestLogger())
	e.Use(securityHeaders())

	if sc.Mailer == nil {
		sc.Mailer = mailer.New(cfg)
	}
	if sc.Turnstile == nil {
		sc.Turnstile = turnstile.New(cfg)
	}
	if sc.GoogleOAuth == nil {
		sc.GoogleOAuth = oauth.NewGoogleClient(cfg)
	}

	authSvc := service.NewAuthService(st, cfg.JWTSecret, service.AuthDeps{
		AppOrigin: cfg.AppOrigin,
		Mailer:    sc.Mailer,
		Turnstile: sc.Turnstile,
		Google:    sc.GoogleOAuth,
	})
	adminSvc := service.NewAdminService(st, exec, cfg, sc.Mailer)
	panelSvc := service.NewPanelService(st, exec, cfg)
	publicHandler := NewPublicHandler(st, cfg)
	authHandler := NewAuthHandler(authSvc, cfg)
	adminHandler := NewAdminHandler(adminSvc)
	panelHandler := NewPanelHandler(panelSvc)

	loginLimiter := middleware.NewIPRateLimiter(sc.LoginRateLimit, sc.RateWindow)
	registerLimiter := middleware.NewIPRateLimiter(sc.RegisterRateLimit, sc.RateWindow)
	verifyLimiter := middleware.NewIPRateLimiter(10, sc.RateWindow)
	resendLimiter := middleware.NewIPRateLimiter(5, sc.RateWindow)
	forgotLimiter := middleware.NewIPRateLimiter(5, sc.RateWindow)
	resetLimiter := middleware.NewIPRateLimiter(10, sc.RateWindow)
	onboardingLimit := 10
	if sc.RegisterRateLimit > onboardingLimit {
		onboardingLimit = sc.RegisterRateLimit
	}
	onboardingLimiter := middleware.NewIPRateLimiter(onboardingLimit, sc.RateWindow)
	oauthLimiter := middleware.NewIPRateLimiter(15, sc.RateWindow)
	requireAuth := middleware.RequireAuth(authSvc, cfg.SessionCookieName())

	api := e.Group("/api", middleware.StrictCSRF(cfg.AppOrigin))
	api.GET("/health", publicHandler.Health)
	api.GET("/public/plans", publicHandler.ListPublicPlans)
	api.GET("/public/status", publicHandler.Status)

	api.POST("/auth/register", authHandler.Register, registerLimiter.Middleware())
	api.POST("/auth/login", authHandler.Login, loginLimiter.Middleware())
	api.POST("/auth/verify-email", authHandler.VerifyEmail, verifyLimiter.Middleware())
	api.POST("/auth/forgot-password", authHandler.ForgotPassword, forgotLimiter.Middleware())
	api.POST("/auth/reset-password", authHandler.ResetPassword, resetLimiter.Middleware())
	api.GET("/auth/google/start", authHandler.GoogleStart, oauthLimiter.Middleware())
	api.GET("/auth/google/callback", authHandler.GoogleCallback, oauthLimiter.Middleware())

	authGroup := api.Group("/auth", requireAuth)
	authGroup.POST("/logout", authHandler.Logout)
	authGroup.POST("/logout-all", authHandler.LogoutAll)
	authGroup.GET("/me", authHandler.Me)
	authGroup.POST("/change-password", authHandler.ChangePassword)
	authGroup.POST("/onboarding", authHandler.Onboarding, onboardingLimiter.Middleware())
	authGroup.POST("/verify-email/resend", authHandler.ResendVerification, resendLimiter.Middleware())

	panelGroup := api.Group("/panel", requireAuth, middleware.RequireActiveUser())
	panelGroup.GET("/overview", panelHandler.Overview)
	panelGroup.GET("/domains", panelHandler.ListDomains)
	panelGroup.POST("/domains", panelHandler.CreateDomain)
	panelGroup.PATCH("/domains/:id/php", panelHandler.SwitchDomainPHP)
	panelGroup.DELETE("/domains/:id", panelHandler.DeleteDomain)
	panelGroup.GET("/databases", panelHandler.ListDatabases)
	panelGroup.POST("/databases", panelHandler.CreateDatabase)
	panelGroup.POST("/databases/:id/reset-password", panelHandler.ResetDatabasePassword)
	panelGroup.DELETE("/databases/:id", panelHandler.DeleteDatabase)
	panelGroup.GET("/files", panelHandler.ListFiles)
	panelGroup.GET("/files/content", panelHandler.GetFileContent)
	panelGroup.PUT("/files/content", panelHandler.SaveFileContent)
	panelGroup.POST("/files/mkdir", panelHandler.CreateDir)
	panelGroup.POST("/files/rename", panelHandler.RenameFile)
	panelGroup.POST("/files/bulk-move", panelHandler.BulkMoveFiles)
	panelGroup.POST("/files/bulk-delete", panelHandler.BulkDeleteFiles)
	panelGroup.DELETE("/files", panelHandler.DeleteFile)
	panelGroup.POST("/files/upload", panelHandler.UploadFiles)
	panelGroup.POST("/files/extract", panelHandler.ExtractArchive)
	panelGroup.GET("/files/download", panelHandler.DownloadFile)
	panelGroup.POST("/sftp/reset-password", panelHandler.ResetSFTPPassword)
	panelGroup.GET("/logs", panelHandler.GetErrorLog)
	panelGroup.GET("/logs/error", panelHandler.GetErrorLog)
	panelGroup.DELETE("/logs", panelHandler.ClearErrorLog)

	adminGroup := api.Group("/admin", requireAuth, middleware.RequireAdmin())
	adminGroup.GET("/overview", adminHandler.Overview)
	adminGroup.GET("/users", adminHandler.ListUsers)
	adminGroup.POST("/users/:id/approve", adminHandler.ApproveUser)
	adminGroup.POST("/users/:id/suspend", adminHandler.SuspendUser)
	adminGroup.POST("/users/:id/unsuspend", adminHandler.UnsuspendUser)
	adminGroup.PATCH("/users/:id/plan", adminHandler.UpdateUserPlan)
	adminGroup.POST("/users/:id/reset-password", adminHandler.ResetUserPassword)
	adminGroup.DELETE("/users/:id", adminHandler.DeleteUser)
	adminGroup.GET("/plans", adminHandler.ListPlans)
	adminGroup.POST("/plans", adminHandler.CreatePlan)
	adminGroup.PUT("/plans/:id", adminHandler.UpdatePlan)
	adminGroup.GET("/resources", adminHandler.ListResources)
	adminGroup.PUT("/announcement", adminHandler.UpdateAnnouncement)
	adminGroup.GET("/audit-logs", adminHandler.ListAuditLogs)

	return &Server{
		Echo:  e,
		Panel: panelGroup,
		Admin: adminGroup,
	}
}

func securityHeaders() echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			h := c.Response().Header()
			h.Set("X-Content-Type-Options", "nosniff")
			h.Set("X-Frame-Options", "DENY")
			h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
			return next(c)
		}
	}
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.Echo.ServeHTTP(w, r)
}
