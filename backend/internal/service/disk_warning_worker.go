package service

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"strconv"
	"strings"
	"time"

	"hostpanel/internal/store"
)

const (
	diskWarningThresholdPct    = 85.0
	diskWarningResetPct        = 80.0
	diskWarningCooldown        = 7 * 24 * time.Hour
	defaultDiskWarningInterval = time.Hour
	diskWarningStartupDelay    = 45 * time.Second
	diskWarningSweepTimeout    = 2 * time.Minute
	diskWarningEmailTimeout    = 15 * time.Second
)

type DiskWarningSweepResult struct {
	WarningsSent int `json:"warnings_sent"`
	FlagsCleared int `json:"flags_cleared"`
}

func (s *PanelService) RunDiskWarningSweep(ctx context.Context) (DiskWarningSweepResult, error) {
	now := s.panelNow().UTC()
	nowStr := now.Format(time.RFC3339)

	users, err := s.store.ListActiveUsersForDiskWarning(ctx)
	if err != nil {
		return DiskWarningSweepResult{}, err
	}

	filesURL := strings.TrimRight(strings.TrimSpace(s.cfg.AppOrigin), "/") + "/panel/files"
	var result DiskWarningSweepResult

	for _, u := range users {
		if ctx.Err() != nil {
			return result, ctx.Err()
		}
		usedBytes, calcErr := s.calculateUserDiskBytes(u.Username)
		if calcErr != nil {
			slog.Warn("disk warning sweep: calculate disk usage failed", "user_id", u.ID, "username", u.Username, "error", calcErr)
			continue
		}
		usedMB := float64(usedBytes) / (1024 * 1024)
		pct := (usedMB / float64(u.DiskQuotaMB)) * 100

		switch {
		case pct >= diskWarningThresholdPct:
			sentAt := strings.TrimSpace(u.DiskWarningSentAt)
			if sentAt != "" {
				if parsed, parseErr := time.Parse(time.RFC3339, sentAt); parseErr == nil && now.Sub(parsed) < diskWarningCooldown {
					continue
				}
			}
			usedPct := max(85, int(math.Round(pct)))
			if s.mailer != nil {
				mailCtx, cancel := context.WithTimeout(ctx, diskWarningEmailTimeout)
				mailErr := s.mailer.SendDiskQuotaWarning(mailCtx, u.Email, u.Name, usedMB, u.DiskQuotaMB, usedPct, filesURL)
				cancel()
				if mailErr != nil {
					slog.Warn("failed to send disk quota warning email", "user_id", u.ID, "error", mailErr)
					continue
				}
			}
			if updErr := s.store.UpdateUserDiskWarningSentAt(ctx, u.ID, nowStr); updErr != nil {
				slog.Warn("failed to update disk_warning_sent_at", "user_id", u.ID, "error", updErr)
				continue
			}
			targetID := u.ID
			if auditErr := s.store.InsertAuditLog(ctx, store.AuditLogWrite{
				ActorUserID:  nil,
				TargetUserID: &targetID,
				Action:       "notification.disk_quota_warning",
				TargetType:   "user",
				TargetID:     strconv.FormatInt(u.ID, 10),
				Details:      fmt.Sprintf("username=%s used_mb=%.1f quota_mb=%d used_pct=%d", u.Username, usedMB, u.DiskQuotaMB, usedPct),
			}); auditErr != nil {
				slog.Warn("failed to write notification.disk_quota_warning audit log", "user_id", u.ID, "error", auditErr)
			}
			result.WarningsSent++

		case pct < diskWarningResetPct && strings.TrimSpace(u.DiskWarningSentAt) != "":
			if updErr := s.store.UpdateUserDiskWarningSentAt(ctx, u.ID, ""); updErr != nil {
				slog.Warn("failed to clear disk_warning_sent_at", "user_id", u.ID, "error", updErr)
				continue
			}
			result.FlagsCleared++
		}
	}

	return result, nil
}

func (s *PanelService) StartDiskWarningWorker(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = defaultDiskWarningInterval
	}

	go func() {
		startupTimer := time.NewTimer(diskWarningStartupDelay)
		defer startupTimer.Stop()

		select {
		case <-ctx.Done():
			return
		case <-startupTimer.C:
		}

		sweepOnce := func() {
			defer func() {
				if r := recover(); r != nil {
					slog.Error("disk warning sweep panicked", "panic", r)
				}
			}()
			sweepCtx, cancel := context.WithTimeout(ctx, diskWarningSweepTimeout)
			defer cancel()
			res, err := s.RunDiskWarningSweep(sweepCtx)
			if err != nil && !errors.Is(err, context.Canceled) {
				slog.Warn("disk warning sweep failed", "error", err)
				return
			}
			if res.WarningsSent > 0 || res.FlagsCleared > 0 {
				slog.Info("disk warning sweep completed", "warnings_sent", res.WarningsSent, "flags_cleared", res.FlagsCleared)
			}
		}

		sweepOnce()

		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				sweepOnce()
			}
		}
	}()
}
