package service

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"strconv"
	"time"

	"hostpanel/internal/store"
)

const (
	expiryReminderWindow      = 7 * 24 * time.Hour
	defaultLifecycleInterval  = time.Hour
	lifecycleStartupDelay     = 30 * time.Second
	lifecycleSweepTimeout     = 2 * time.Minute
)

type LifecycleSweepResult struct {
	RemindersSent  int `json:"reminders_sent"`
	UsersSuspended int `json:"users_suspended"`
}

func (s *BillingService) RunLifecycleSweep(ctx context.Context) (LifecycleSweepResult, error) {
	now := s.now().UTC()
	nowStr := now.Format(time.RFC3339)
	windowEndStr := now.Add(expiryReminderWindow).Format(time.RFC3339)

	var result LifecycleSweepResult

	reminderCandidates, err := s.store.ListUsersNeedingExpiryReminder(ctx, nowStr, windowEndStr)
	if err != nil {
		return result, err
	}
	for _, u := range reminderCandidates {
		if ctx.Err() != nil {
			return result, ctx.Err()
		}
		if u.Role != store.UserRoleUser || u.Status != store.UserStatusActive {
			continue
		}
		parsedExpiry, ok := parseBillingTimestamp(u.ExpiresAt)
		if !ok || !parsedExpiry.After(now) {
			continue
		}
		daysLeft := max(1, int(math.Ceil(parsedExpiry.Sub(now).Hours()/24)))
		planName := "Hosting"
		if u.Plan != nil && u.Plan.Name != "" {
			planName = u.Plan.Name
		}
		if s.mailer != nil {
			if mailErr := s.mailer.SendExpiryReminder(ctx, u.Email, u.Name, planName, parsedExpiry.Format(time.RFC3339), daysLeft, s.billingURL()); mailErr != nil {
				slog.Warn("failed to send expiry reminder email", "user_id", u.ID, "error", mailErr)
				continue
			}
		}
		if markErr := s.store.MarkUserExpiryReminded(ctx, u.ID, nowStr); markErr != nil {
			slog.Warn("failed to mark user expiry reminded", "user_id", u.ID, "error", markErr)
			continue
		}
		result.RemindersSent++
	}

	expiredCandidates, err := s.store.ListExpiredActiveUsers(ctx, nowStr)
	if err != nil {
		return result, err
	}
	for _, u := range expiredCandidates {
		if ctx.Err() != nil {
			return result, ctx.Err()
		}
		if s.suspendExpiredUser(ctx, u.ID, now) {
			result.UsersSuspended++
		}
	}

	return result, nil
}

func (s *BillingService) suspendExpiredUser(ctx context.Context, userID int64, now time.Time) bool {
	s.lifecycleMu.Lock()
	defer s.lifecycleMu.Unlock()

	fresh, err := s.store.GetUserByID(ctx, userID)
	if err != nil {
		if !errors.Is(err, store.ErrNotFound) {
			slog.Warn("failed to reload user for auto-suspend", "user_id", userID, "error", err)
		}
		return false
	}
	if fresh.Role != store.UserRoleUser || fresh.Status != store.UserStatusActive || fresh.Username == "" {
		return false
	}
	parsedExpiry, ok := parseBillingTimestamp(fresh.ExpiresAt)
	if !ok || parsedExpiry.After(now) {
		return false
	}

	if execErr := s.exec.SuspendUser(ctx, fresh.Username); execErr != nil {
		slog.Warn("executor suspend failed during billing auto-suspend; will retry next sweep", "user_id", fresh.ID, "username", fresh.Username, "error", execErr)
		return false
	}

	updated, err := s.store.AutoSuspendUserForBilling(ctx, fresh.ID)
	if err != nil {
		if !errors.Is(err, store.ErrInvalidState) {
			slog.Warn("failed to persist billing auto-suspend", "user_id", fresh.ID, "error", err)
		}
		return false
	}

	targetID := updated.ID
	if auditErr := s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID:  nil,
		TargetUserID: &targetID,
		Action:       "billing.auto_suspend",
		TargetType:   "user",
		TargetID:     strconv.FormatInt(updated.ID, 10),
		Details:      fmt.Sprintf("username=%s reason=billing", updated.Username),
	}); auditErr != nil {
		slog.Warn("failed to write billing.auto_suspend audit log", "user_id", updated.ID, "error", auditErr)
	}

	if s.mailer != nil {
		planName := "Hosting"
		if updated.Plan != nil && updated.Plan.Name != "" {
			planName = updated.Plan.Name
		}
		if mailErr := s.mailer.SendAccountBillingSuspended(ctx, updated.Email, updated.Name, planName, s.billingURL()); mailErr != nil {
			slog.Warn("failed to send billing auto-suspend email", "user_id", updated.ID, "error", mailErr)
		}
	}

	return true
}

func (s *BillingService) StartLifecycleWorker(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = defaultLifecycleInterval
	}

	go func() {
		startupTimer := time.NewTimer(lifecycleStartupDelay)
		defer startupTimer.Stop()

		select {
		case <-ctx.Done():
			return
		case <-startupTimer.C:
		}

		sweepOnce := func() {
			defer func() {
				if r := recover(); r != nil {
					slog.Error("billing lifecycle sweep panicked", "panic", r)
				}
			}()
			sweepCtx, cancel := context.WithTimeout(ctx, lifecycleSweepTimeout)
			defer cancel()
			res, err := s.RunLifecycleSweep(sweepCtx)
			if err != nil && !errors.Is(err, context.Canceled) {
				slog.Warn("billing lifecycle sweep failed", "error", err)
				return
			}
			if res.RemindersSent > 0 || res.UsersSuspended > 0 {
				slog.Info("billing lifecycle sweep completed", "reminders_sent", res.RemindersSent, "users_suspended", res.UsersSuspended)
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
