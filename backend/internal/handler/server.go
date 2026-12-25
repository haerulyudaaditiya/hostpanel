package handler

import (
	"bytes"
	"io/fs"
	"log/slog"
	"net/http"
	"path"
	"strings"
	"sync"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/mailer"
	"hostpanel/internal/middleware"
	"hostpanel/internal/oauth"
	"hostpanel/internal/service"
	"hostpanel/internal/store"
	"hostpanel/internal/turnstile"
	"hostpanel/internal/webui"

	"github.com/labstack/echo/v4"
	echomw "github.com/labstack/echo/v4/middleware"
)

type Server struct {
	Echo    *echo.Echo
	Panel   *echo.Group
	Admin   *echo.Group
	Billing *service.BillingService
	PanelSvc *service.PanelService
}

type ServerConfig struct {
	LoginRateLimit    int
	RegisterRateLimit int
	RateWindow        time.Duration
	Mailer            mailer.Mailer
	Turnstile         turnstile.Verifier
	GoogleOAuth       oauth.GoogleProvider
	GitHubOAuth       oauth.GitHubProvider
	GitHubApp         oauth.GitHubAppProvider
	WebUIFS           fs.FS
	LifecycleMu       *sync.Mutex
	AuthNow           func() time.Time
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

func WithGitHubOAuth(g oauth.GitHubProvider) ServerOption {
	return func(sc *ServerConfig) {
		sc.GitHubOAuth = g
	}
}

func WithGitHubApp(g oauth.GitHubAppProvider) ServerOption {
	return func(sc *ServerConfig) {
		sc.GitHubApp = g
	}
}

func WithWebUIFS(fsys fs.FS) ServerOption {
	return func(sc *ServerConfig) {
		sc.WebUIFS = fsys
	}
}

func WithLifecycleMutex(mu *sync.Mutex) ServerOption {
	return func(sc *ServerConfig) {
		sc.LifecycleMu = mu
	}
}

func WithAuthClock(now func() time.Time) ServerOption {
	return func(sc *ServerConfig) {
		sc.AuthNow = now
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
	e.Use(middleware.SecurityHeaders(cfg.EffectiveWebTerminalURL()))

	if sc.Mailer == nil {
		sc.Mailer = mailer.New(cfg)
	}
	if sc.Turnstile == nil {
		sc.Turnstile = turnstile.New(cfg)
	}
	if sc.GoogleOAuth == nil {
		sc.GoogleOAuth = oauth.NewGoogleClient(cfg)
	}
	if sc.GitHubOAuth == nil {
		sc.GitHubOAuth = oauth.NewGitHubClient(cfg)
	}
	if sc.GitHubApp == nil {
		appClient, err := oauth.NewGitHubAppClient(cfg)
		if err != nil {
			slog.Error("init github app client", "error", err)
		} else {
			sc.GitHubApp = appClient
		}
	}

	authSvc := service.NewAuthService(st, cfg.JWTSecret, service.AuthDeps{
		AppOrigin: cfg.AppOrigin,
		Mailer:    sc.Mailer,
		Turnstile: sc.Turnstile,
		Google:    sc.GoogleOAuth,
		GitHub:    sc.GitHubOAuth,
		GitHubApp: sc.GitHubApp,
		Now:       sc.AuthNow,
	})
	lifecycleMu := sc.LifecycleMu
	if lifecycleMu == nil {
		lifecycleMu = &sync.Mutex{}
	}
	adminSvc := service.NewAdminService(st, exec, cfg, sc.Mailer, lifecycleMu)
	panelSvc := service.NewPanelService(st, exec, cfg, sc.GitHubOAuth)
	panelSvc.SetGitHubApp(sc.GitHubApp)
	panelSvc.SetMailer(sc.Mailer)
	billingSvc := service.NewBillingService(st, exec, cfg, sc.Mailer, lifecycleMu)
	publicHandler := NewPublicHandler(st, cfg)
	authHandler := NewAuthHandler(authSvc, cfg)
	adminHandler := NewAdminHandler(adminSvc)
	panelHandler := NewPanelHandler(panelSvc)
	billingHandler := NewBillingHandler(billingSvc)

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
	panelLogsLimiter := middleware.NewIPRateLimiter(45, sc.RateWindow)
	panelActivityLimiter := middleware.NewIPRateLimiter(60, sc.RateWindow)
	panelSFTPLimiter := middleware.NewIPRateLimiter(5, sc.RateWindow)
	panelFileOpLimiter := middleware.NewIPRateLimiter(60, sc.RateWindow)
	panelBackupCreateLimiter := middleware.NewIPRateLimiter(5, sc.RateWindow)
	panelBackupRestoreLimiter := middleware.NewIPRateLimiter(5, sc.RateWindow)
	panelBillingLimiter := middleware.NewIPRateLimiter(15, sc.RateWindow)
	gitAPILimiter := middleware.NewIPRateLimiter(30, sc.RateWindow)
	gitDeployLimiter := middleware.NewIPRateLimiter(6, sc.RateWindow)
	panelCronRunLimiter := middleware.NewIPRateLimiter(6, sc.RateWindow)
	panelFrameworkActionLimiter := middleware.NewIPRateLimiter(6, sc.RateWindow)
	webhookLimiter := middleware.NewIPRateLimiter(30, sc.RateWindow)
	terminalLimiter := middleware.NewIPRateLimiter(30, sc.RateWindow)
	requireAuth := middleware.RequireAuth(authSvc, cfg.SessionCookieName())

	api := e.Group("/api", middleware.StrictCSRF(cfg.AppOrigin))
	api.GET("/health", publicHandler.Health)
	api.GET("/public/plans", publicHandler.ListPublicPlans)
	api.GET("/public/status", publicHandler.Status)

	api.POST("/auth/register", authHandler.Register, registerLimiter.Middleware())
	api.POST("/auth/login", authHandler.Login, loginLimiter.Middleware())
	api.POST("/auth/login/2fa", authHandler.Login2FA, loginLimiter.Middleware())
	api.POST("/auth/verify-email", authHandler.VerifyEmail, verifyLimiter.Middleware())
	api.POST("/auth/forgot-password", authHandler.ForgotPassword, forgotLimiter.Middleware())
	api.POST("/auth/reset-password", authHandler.ResetPassword, resetLimiter.Middleware())
	api.GET("/auth/google/start", authHandler.GoogleStart, oauthLimiter.Middleware())
	api.GET("/auth/google/callback", authHandler.GoogleCallback, oauthLimiter.Middleware())
	api.GET("/auth/github", authHandler.GitHubStart, oauthLimiter.Middleware())
	api.GET("/auth/github/callback", authHandler.GitHubCallback, oauthLimiter.Middleware())
	api.GET("/auth/github/app/callback", authHandler.GitHubAppCallback, oauthLimiter.Middleware())
	api.POST("/webhooks/github/:domain_id", panelHandler.GitHubWebhook, webhookLimiter.Middleware())
	api.POST("/webhooks/github-app", panelHandler.GitHubAppWebhook, webhookLimiter.Middleware())

	authGroup := api.Group("/auth", requireAuth)
	authGroup.POST("/logout", authHandler.Logout)
	authGroup.POST("/logout-all", authHandler.LogoutAll, middleware.BlockDuringImpersonation())
	authGroup.POST("/stop-impersonation", authHandler.StopImpersonation)
	authGroup.GET("/me", authHandler.Me)
	authGroup.POST("/change-password", authHandler.ChangePassword, middleware.BlockDuringImpersonation())
	authGroup.POST("/2fa/setup", authHandler.Setup2FA, middleware.BlockDuringImpersonation())
	authGroup.POST("/2fa/enable", authHandler.Enable2FA, middleware.BlockDuringImpersonation())
	authGroup.POST("/2fa/disable", authHandler.Disable2FA, middleware.BlockDuringImpersonation())
	authGroup.POST("/onboarding", authHandler.Onboarding, onboardingLimiter.Middleware())
	authGroup.POST("/verify-email/resend", authHandler.ResendVerification, resendLimiter.Middleware())

	panelBillingGroup := api.Group("/panel/billing", requireAuth, middleware.RequireBillingAccess())
	panelBillingGroup.GET("", billingHandler.GetPanelBilling)
	panelBillingGroup.GET("/upgrade-preview", billingHandler.GetPanelUpgradePreview)
	panelBillingGroup.POST("/invoices", billingHandler.CreatePanelInvoice, middleware.BlockDuringImpersonation(), panelBillingLimiter.UserMiddleware())
	panelBillingGroup.POST("/upgrade", billingHandler.CreatePanelUpgradeInvoice, middleware.BlockDuringImpersonation(), panelBillingLimiter.UserMiddleware())
	panelBillingGroup.POST("/invoices/:id/cancel", billingHandler.CancelPanelInvoice, middleware.BlockDuringImpersonation(), panelBillingLimiter.UserMiddleware())

	panelGroup := api.Group("/panel", requireAuth, middleware.RequireActiveUser())
	panelGroup.GET("/overview", panelHandler.Overview)
	panelGroup.GET("/activity", panelHandler.ListActivity, panelActivityLimiter.UserMiddleware())
	panelGroup.GET("/domains", panelHandler.ListDomains)
	panelGroup.POST("/domains", panelHandler.CreateDomain)
	panelGroup.PATCH("/domains/:id/php", panelHandler.SwitchDomainPHP)
	panelGroup.PATCH("/domains/:id/settings", panelHandler.UpdateDomainSettings)
	panelGroup.DELETE("/domains/:id", panelHandler.DeleteDomain)
	panelGroup.GET("/github/repos", panelHandler.ListGitHubRepos, gitAPILimiter.UserMiddleware())
	panelGroup.GET("/github/repos/:owner/:repo/branches", panelHandler.ListGitHubBranches, gitAPILimiter.UserMiddleware())
	panelGroup.GET("/domains/:id/git", panelHandler.GetDomainGit)
	panelGroup.PUT("/domains/:id/git", panelHandler.UpsertDomainGit, middleware.BlockDuringImpersonation())
	panelGroup.DELETE("/domains/:id/git", panelHandler.DeleteDomainGit, middleware.BlockDuringImpersonation())
	panelGroup.POST("/domains/:id/git/deploy", panelHandler.DeployDomainGit, middleware.BlockDuringImpersonation(), gitDeployLimiter.UserMiddleware())
	panelGroup.GET("/domains/:id/env", panelHandler.GetDomainEnv, middleware.BlockDuringImpersonation(), panelFileOpLimiter.UserMiddleware())
	panelGroup.PUT("/domains/:id/env", panelHandler.SaveDomainEnv, middleware.BlockDuringImpersonation(), panelFileOpLimiter.UserMiddleware())
	panelGroup.POST("/domains/:id/framework-action", panelHandler.RunDomainFrameworkAction, middleware.BlockDuringImpersonation(), panelFrameworkActionLimiter.UserMiddleware())
	panelGroup.GET("/php/options", panelHandler.GetPHPOptions)
	panelGroup.PUT("/php/options", panelHandler.UpdatePHPOptions)
	panelGroup.GET("/php/extensions", panelHandler.GetPHPExtensions)
	panelGroup.GET("/databases", panelHandler.ListDatabases)
	panelGroup.POST("/databases", panelHandler.CreateDatabase)
	panelGroup.POST("/databases/:id/reset-password", panelHandler.ResetDatabasePassword, middleware.BlockDuringImpersonation())
	panelGroup.DELETE("/databases/:id", panelHandler.DeleteDatabase)
	panelGroup.GET("/files", panelHandler.ListFiles)
	panelGroup.GET("/files/content", panelHandler.GetFileContent)
	panelGroup.PUT("/files/content", panelHandler.SaveFileContent)
	panelGroup.POST("/files/mkdir", panelHandler.CreateDir)
	panelGroup.POST("/files/rename", panelHandler.RenameFile)
	panelGroup.POST("/files/bulk-move", panelHandler.BulkMoveFiles)
	panelGroup.POST("/files/bulk-copy", panelHandler.BulkCopyFiles, panelFileOpLimiter.UserMiddleware())
	panelGroup.POST("/files/bulk-delete", panelHandler.BulkDeleteFiles)
	panelGroup.DELETE("/files", panelHandler.DeleteFile)
	panelGroup.POST("/files/upload", panelHandler.UploadFiles, panelFileOpLimiter.UserMiddleware())
	panelGroup.POST("/files/extract", panelHandler.ExtractArchive, panelFileOpLimiter.UserMiddleware())
	panelGroup.POST("/files/compress", panelHandler.CompressFiles, panelFileOpLimiter.UserMiddleware())
	panelGroup.GET("/files/download", panelHandler.DownloadFile, panelFileOpLimiter.UserMiddleware())
	panelGroup.POST("/sftp/reset-password", panelHandler.ResetSFTPPassword, middleware.BlockDuringImpersonation(), panelSFTPLimiter.UserMiddleware())
	panelGroup.GET("/google/connect", authHandler.GoogleConnect, middleware.BlockDuringImpersonation(), oauthLimiter.UserMiddleware())
	panelGroup.POST("/google/disconnect", authHandler.GoogleDisconnect, middleware.BlockDuringImpersonation(), oauthLimiter.UserMiddleware())
	panelGroup.GET("/github/connect", authHandler.GitHubConnect, middleware.BlockDuringImpersonation(), oauthLimiter.UserMiddleware())
	panelGroup.POST("/github/disconnect", authHandler.GitHubDisconnect, middleware.BlockDuringImpersonation(), oauthLimiter.UserMiddleware())
	panelGroup.GET("/github/app/install", authHandler.GitHubAppInstall, middleware.BlockDuringImpersonation(), oauthLimiter.UserMiddleware())
	panelGroup.POST("/github/app/disconnect", authHandler.GitHubAppDisconnect, middleware.BlockDuringImpersonation(), oauthLimiter.UserMiddleware())
	panelGroup.GET("/logs", panelHandler.GetErrorLog, panelLogsLimiter.UserMiddleware())
	panelGroup.GET("/logs/error", panelHandler.GetErrorLog, panelLogsLimiter.UserMiddleware())
	panelGroup.DELETE("/logs", panelHandler.ClearErrorLog)
	panelGroup.GET("/backups", panelHandler.ListBackups)
	panelGroup.POST("/backups", panelHandler.CreateBackup, panelBackupCreateLimiter.UserMiddleware())
	panelGroup.GET("/backups/:id/download", panelHandler.DownloadBackup)
	panelGroup.POST("/backups/:id/restore", panelHandler.RestoreBackup, panelBackupRestoreLimiter.UserMiddleware())
	panelGroup.DELETE("/backups/:id", panelHandler.DeleteBackup)
	panelGroup.GET("/cron", panelHandler.ListCronJobs)
	panelGroup.POST("/cron", panelHandler.CreateCronJob, middleware.BlockDuringImpersonation())
	panelGroup.PATCH("/cron/:id", panelHandler.UpdateCronJob, middleware.BlockDuringImpersonation())
	panelGroup.DELETE("/cron/:id", panelHandler.DeleteCronJob, middleware.BlockDuringImpersonation())
	panelGroup.POST("/cron/:id/run", panelHandler.RunCronJob, middleware.BlockDuringImpersonation(), panelCronRunLimiter.UserMiddleware())

	adminGroup := api.Group("/admin", requireAuth, middleware.RequireAdmin())
	adminGroup.GET("/overview", adminHandler.Overview)
	adminGroup.GET("/users", adminHandler.ListUsers)
	adminGroup.POST("/users/:id/approve", adminHandler.ApproveUser)
	adminGroup.POST("/users/:id/suspend", adminHandler.SuspendUser)
	adminGroup.POST("/users/:id/unsuspend", adminHandler.UnsuspendUser)
	adminGroup.PATCH("/users/:id/plan", adminHandler.UpdateUserPlan)
	adminGroup.POST("/users/:id/reset-password", adminHandler.ResetUserPassword)
	adminGroup.POST("/users/:id/reset-2fa", adminHandler.ResetUser2FA, middleware.BlockDuringImpersonation())
	adminGroup.POST("/users/:id/impersonate", authHandler.StartImpersonation)
	adminGroup.DELETE("/users/:id", adminHandler.DeleteUser)
	adminGroup.GET("/plans", adminHandler.ListPlans)
	adminGroup.POST("/plans", adminHandler.CreatePlan)
	adminGroup.PUT("/plans/:id", adminHandler.UpdatePlan)
	adminGroup.GET("/resources", adminHandler.ListResources)
	adminGroup.PUT("/announcement", adminHandler.UpdateAnnouncement)
	adminGroup.GET("/audit-logs", adminHandler.ListAuditLogs)
	adminGroup.GET("/system/health", adminHandler.SystemHealth)
	adminGroup.POST("/system/services/control", adminHandler.ControlService)
	adminGroup.GET("/billing/payment-accounts", billingHandler.GetAdminPaymentAccounts)
	adminGroup.PUT("/billing/payment-accounts", billingHandler.UpdateAdminPaymentAccounts)
	adminGroup.GET("/billing/qris", billingHandler.GetAdminQRIS)
	adminGroup.PUT("/billing/qris", billingHandler.UpdateAdminQRIS)
	adminGroup.GET("/billing/invoices", billingHandler.ListAdminInvoices)
	adminGroup.POST("/billing/invoices/:id/approve", billingHandler.ApproveAdminInvoice)
	adminGroup.POST("/billing/invoices/:id/cancel", billingHandler.CancelAdminInvoice)

	if strings.TrimSpace(cfg.WebTerminalUpstream) != "" {
		terminalHandler, err := NewTerminalProxyHandler(cfg.WebTerminalUpstream, cfg.AppOrigin)
		if err != nil {
			slog.Error("init terminal reverse proxy", "error", err)
		} else {
			terminalHandler.SetSessionValidator(authSvc, cfg.SessionCookieName())
			terminalAuth := middleware.RequireAuthWithRedirect(authSvc, cfg.SessionCookieName(), "/login", isTerminalHTMLNavigation)
			terminalGroup := e.Group("/terminal", terminalAuth, middleware.RequireActiveUser(), middleware.BlockDuringImpersonation(), terminalLimiter.UserMiddleware())
			terminalGroup.GET("", terminalHandler.RedirectToSlash)
			terminalGroup.HEAD("", terminalHandler.RedirectToSlash)
			terminalGroup.GET("/", terminalHandler.Proxy)
			terminalGroup.HEAD("/", terminalHandler.Proxy)
			terminalGroup.GET("/*", terminalHandler.Proxy)
			terminalGroup.HEAD("/*", terminalHandler.Proxy)
		}
	}

	distFS := sc.WebUIFS
	if distFS == nil {
		var err error
		distFS, err = webui.DistFS()
		if err != nil {
			slog.Error("load embedded webui dist", "error", err)
			distFS = nil
		}
	}
	if distFS != nil {
		registerWebUI(e, distFS)
	}

	return &Server{
		Echo:     e,
		Panel:    panelGroup,
		Admin:    adminGroup,
		Billing:  billingSvc,
		PanelSvc: panelSvc,
	}
}

func registerWebUI(e *echo.Echo, distFS fs.FS) {
	indexBytes, err := fs.ReadFile(distFS, "index.html")
	if err != nil {
		return
	}

	var indexModTime time.Time
	if info, statErr := fs.Stat(distFS, "index.html"); statErr == nil {
		indexModTime = info.ModTime()
	}

	fileServer := http.FileServer(http.FS(distFS))
	handler := func(c echo.Context) error {
		reqPath := c.Request().URL.Path
		if reqPath == "/api" || strings.HasPrefix(reqPath, "/api/") || reqPath == "/terminal" || strings.HasPrefix(reqPath, "/terminal/") {
			return echo.NewHTTPError(http.StatusNotFound, "Not Found")
		}

		cleanPath := path.Clean("/" + reqPath)
		relPath := strings.TrimPrefix(cleanPath, "/")
		if relPath != "" && relPath != "index.html" && !hasDotSegment(relPath) {
			if info, statErr := fs.Stat(distFS, relPath); statErr == nil && !info.IsDir() {
				if strings.HasPrefix(relPath, "assets/") && isImmutableAssetExt(path.Ext(relPath)) {
					c.Response().Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				} else {
					c.Response().Header().Set("Cache-Control", "public, max-age=3600, must-revalidate")
				}
				fileServer.ServeHTTP(c.Response(), c.Request())
				return nil
			}
		}

		c.Response().Header().Set("Content-Type", "text/html; charset=utf-8")
		c.Response().Header().Set("Cache-Control", "no-cache")
		http.ServeContent(c.Response(), c.Request(), "index.html", indexModTime, bytes.NewReader(indexBytes))
		return nil
	}

	e.GET("/*", handler)
	e.HEAD("/*", handler)
}

func hasDotSegment(relPath string) bool {
	for _, seg := range strings.Split(relPath, "/") {
		if strings.HasPrefix(seg, ".") {
			return true
		}
	}
	return false
}

func isImmutableAssetExt(ext string) bool {
	switch strings.ToLower(ext) {
	case ".js", ".mjs", ".css", ".woff", ".woff2":
		return true
	default:
		return false
	}
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.Echo.ServeHTTP(w, r)
}
