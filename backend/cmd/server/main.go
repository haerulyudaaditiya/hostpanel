package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/handler"
	"hostpanel/internal/service"
	"hostpanel/internal/store"
)

func main() {
	if err := run(); err != nil {
		slog.Error("server exited with error", "error", err)
		os.Exit(1)
	}
}

func run() error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("load config: %w", err)
	}

	st, err := store.Open(ctx, cfg.SQLitePath)
	if err != nil {
		return fmt.Errorf("open store: %w", err)
	}
	defer func() {
		if closeErr := st.Close(); closeErr != nil {
			slog.Error("close store failed", "error", closeErr)
		}
	}()

	if err := st.Migrate(ctx); err != nil {
		return fmt.Errorf("migrate database: %w", err)
	}
	if err := st.Seed(ctx, cfg); err != nil {
		return fmt.Errorf("seed database: %w", err)
	}

	exec, err := executor.New(cfg)
	if err != nil {
		return fmt.Errorf("init executor: %w", err)
	}
	defer func() {
		if closeErr := exec.Close(); closeErr != nil {
			slog.Error("close executor failed", "error", closeErr)
		}
	}()

	lifecycleMu := &sync.Mutex{}
	srv := handler.NewServer(cfg, st, exec, handler.WithLifecycleMutex(lifecycleMu))
	startAuditRetentionWorker(ctx, st, cfg.AuditRetentionDays)
	service.StartSystemDBBackupWorker(ctx, st, cfg.BackupDir())
	srv.Billing.StartLifecycleWorker(ctx, time.Hour)
	srv.PanelSvc.StartCronWorker(ctx)
	srv.PanelSvc.StartDiskWarningWorker(ctx, time.Hour)
	httpServer := &http.Server{
		Addr:              fmt.Sprintf("127.0.0.1:%d", cfg.AppPort),
		Handler:           srv.Echo,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		slog.Info("starting hostpanel server", "addr", httpServer.Addr, "env", cfg.AppEnv)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
		close(errCh)
	}()

	select {
	case serveErr, ok := <-errCh:
		if ok && serveErr != nil {
			return fmt.Errorf("listen and serve: %w", serveErr)
		}
		return nil
	case <-ctx.Done():
		slog.Info("shutting down hostpanel server")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(shutdownCtx); err != nil {
			return fmt.Errorf("graceful shutdown: %w", err)
		}
		if serveErr, ok := <-errCh; ok && serveErr != nil {
			return fmt.Errorf("server error during shutdown: %w", serveErr)
		}
		return nil
	}
}

func startAuditRetentionWorker(ctx context.Context, st *store.Store, retentionDays int) {
	go func() {
		startupTimer := time.NewTimer(15 * time.Second)
		defer startupTimer.Stop()

		select {
		case <-ctx.Done():
			return
		case <-startupTimer.C:
		}

		pruneOnce := func() {
			defer func() {
				if r := recover(); r != nil {
					slog.Error("audit log retention worker panicked", "panic", r)
				}
			}()
			pruneCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
			defer cancel()
			deleted, err := st.PruneAuditLogs(pruneCtx, retentionDays)
			if err != nil && !errors.Is(err, context.Canceled) {
				slog.Warn("audit log retention cleanup failed", "error", err)
				return
			}
			if deleted > 0 {
				slog.Info("pruned expired audit logs", "deleted", deleted, "retention_days", retentionDays)
			}
		}

		pruneOnce()

		ticker := time.NewTicker(24 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				pruneOnce()
			}
		}
	}()
}
