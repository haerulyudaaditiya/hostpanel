package service

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"hostpanel/internal/executor"
	"hostpanel/internal/store"
)

const (
	MaxCronJobsPerUser     = 5
	cronWorkerTickInterval = 15 * time.Second
	cronMaxConcurrentRuns  = 4
	cronRunTimeout         = 75 * time.Second
	maxCronNameRunes       = 80
)

type CreateCronJobInput struct {
	DomainID      int64  `json:"domain_id"`
	Name          string `json:"name"`
	Schedule      string `json:"schedule"`
	CommandType   string `json:"command_type"`
	CommandTarget string `json:"command_target"`
	Enabled       *bool  `json:"enabled"`
}

type UpdateCronJobInput struct {
	DomainID      *int64  `json:"domain_id"`
	Name          *string `json:"name"`
	Schedule      *string `json:"schedule"`
	CommandType   *string `json:"command_type"`
	CommandTarget *string `json:"command_target"`
	Enabled       *bool   `json:"enabled"`
}

type CronJobsListResponse struct {
	Jobs     []store.CronJob `json:"jobs"`
	MaxJobs  int             `json:"max_jobs"`
	Timezone string          `json:"timezone"`
}

func (s *PanelService) SetCronClock(fn func() time.Time) {
	s.cronMu.Lock()
	if fn != nil {
		s.cronNow = fn
	} else {
		s.cronNow = time.Now
	}
	s.cronMu.Unlock()
}

func (s *PanelService) nowCron() time.Time {
	s.cronMu.Lock()
	fn := s.cronNow
	s.cronMu.Unlock()
	if fn == nil {
		return time.Now()
	}
	return fn()
}

func (s *PanelService) WaitCronRuns() {
	s.cronWG.Wait()
}

func normalizeCronName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	count := utf8.RuneCountInString(name)
	if count < 1 || count > maxCronNameRunes {
		return "", newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("Nama cron job harus antara 1 sampai %d karakter.", maxCronNameRunes))
	}
	if strings.ContainsAny(name, "\x00\r\n") {
		return "", newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Nama cron job mengandung karakter yang tidak diizinkan.")
	}
	return name, nil
}

func normalizeAndValidateCronSpec(rawSchedule, rawCommandType, rawTarget string) (schedule, cmdType, cmdTarget string, err error) {
	cmdType = strings.TrimSpace(rawCommandType)
	cmdTarget = strings.TrimSpace(rawTarget)
	if cmdType == store.CronCommandLaravelSchedule {
		cmdTarget = ""
	}
	if err := executor.ValidateCronCommand(cmdType, cmdTarget); err != nil {
		return "", "", "", newAppError(http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
	}
	expr, err := ValidateCronScheduleForCommand(rawSchedule, cmdType)
	if err != nil {
		return "", "", "", newAppError(http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
	}
	return expr.Normalized(), cmdType, cmdTarget, nil
}

func (s *PanelService) acquireCronSlot(jobID int64, blockReason string) (func(), error) {
	s.cronMu.Lock()
	if s.runningCronJobs == nil {
		s.runningCronJobs = make(map[int64]bool)
	}
	if s.runningCronJobs[jobID] {
		s.cronMu.Unlock()
		return nil, newAppError(http.StatusConflict, "CRON_ALREADY_RUNNING", blockReason)
	}
	if s.cronSem == nil {
		s.cronSem = make(chan struct{}, cronMaxConcurrentRuns)
	}
	select {
	case s.cronSem <- struct{}{}:
		s.runningCronJobs[jobID] = true
		s.cronMu.Unlock()
		return func() {
			s.cronMu.Lock()
			delete(s.runningCronJobs, jobID)
			s.cronMu.Unlock()
			<-s.cronSem
		}, nil
	default:
		s.cronMu.Unlock()
		return nil, newAppError(http.StatusConflict, "CRON_BUSY", "Antrean cron server sedang penuh. Coba lagi beberapa saat.")
	}
}

func (s *PanelService) ListCronJobs(ctx context.Context, user store.User) (CronJobsListResponse, error) {
	jobs, err := s.store.ListCronJobsByUser(ctx, user.ID)
	if err != nil {
		return CronJobsListResponse{}, err
	}
	return CronJobsListResponse{
		Jobs:     jobs,
		MaxJobs:  MaxCronJobsPerUser,
		Timezone: "Asia/Jakarta",
	}, nil
}

func (s *PanelService) CreateCronJob(ctx context.Context, user store.User, input CreateCronJobInput, ip string) (store.CronJob, error) {
	if input.DomainID <= 0 {
		return store.CronJob{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Pilih domain untuk cron job ini.")
	}
	name, err := normalizeCronName(input.Name)
	if err != nil {
		return store.CronJob{}, err
	}
	schedule, cmdType, cmdTarget, err := normalizeAndValidateCronSpec(input.Schedule, input.CommandType, input.CommandTarget)
	if err != nil {
		return store.CronJob{}, err
	}

	domain, err := s.store.GetDomainByID(ctx, input.DomainID)
	if errors.Is(err, store.ErrNotFound) || (err == nil && domain.UserID != user.ID) {
		return store.CronJob{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain tidak ditemukan.")
	}
	if err != nil {
		return store.CronJob{}, err
	}

	enabled := true
	if input.Enabled != nil {
		enabled = *input.Enabled
	}

	created, err := s.store.CreateCronJobWithLimit(ctx, store.CronJob{
		UserID:        user.ID,
		DomainID:      domain.ID,
		Name:          name,
		Schedule:      schedule,
		CommandType:   cmdType,
		CommandTarget: cmdTarget,
		Enabled:       enabled,
	}, MaxCronJobsPerUser)
	if errors.Is(err, store.ErrCronQuotaExceeded) {
		return store.CronJob{}, newAppError(http.StatusConflict, "QUOTA_EXCEEDED", fmt.Sprintf("Batas maksimal %d cron job per akun telah tercapai.", MaxCronJobsPerUser))
	}
	if err != nil {
		return store.CronJob{}, err
	}

	if auditErr := s.recordAudit(ctx, user.ID, "cron.create", "cron_job", created.ID,
		fmt.Sprintf("subdomain=%s type=%s schedule=%s", domain.Subdomain, cmdType, schedule), ip); auditErr != nil {
		slog.Warn("failed to write cron.create audit log", "cron_job_id", created.ID, "error", auditErr)
	}
	return created, nil
}

func (s *PanelService) UpdateCronJob(ctx context.Context, user store.User, jobID int64, input UpdateCronJobInput, ip string) (store.CronJob, error) {
	existing, err := s.store.GetCronJobByID(ctx, jobID)
	if errors.Is(err, store.ErrNotFound) || (err == nil && existing.UserID != user.ID) {
		return store.CronJob{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Cron job tidak ditemukan.")
	}
	if err != nil {
		return store.CronJob{}, err
	}

	next := existing
	if input.DomainID != nil {
		if *input.DomainID <= 0 {
			return store.CronJob{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Domain tidak valid.")
		}
		next.DomainID = *input.DomainID
	}
	if input.Name != nil {
		name, nameErr := normalizeCronName(*input.Name)
		if nameErr != nil {
			return store.CronJob{}, nameErr
		}
		next.Name = name
	}
	if input.CommandType != nil {
		next.CommandType = *input.CommandType
	}
	if input.CommandTarget != nil {
		next.CommandTarget = *input.CommandTarget
	}
	if input.Schedule != nil {
		next.Schedule = *input.Schedule
	}
	if input.Enabled != nil {
		next.Enabled = *input.Enabled
	}

	schedule, cmdType, cmdTarget, err := normalizeAndValidateCronSpec(next.Schedule, next.CommandType, next.CommandTarget)
	if err != nil {
		return store.CronJob{}, err
	}
	next.Schedule = schedule
	next.CommandType = cmdType
	next.CommandTarget = cmdTarget

	domain, err := s.store.GetDomainByID(ctx, next.DomainID)
	if errors.Is(err, store.ErrNotFound) || (err == nil && domain.UserID != user.ID) {
		return store.CronJob{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain tidak ditemukan.")
	}
	if err != nil {
		return store.CronJob{}, err
	}

	updated, err := s.store.UpdateCronJob(ctx, next)
	if errors.Is(err, store.ErrNotFound) {
		return store.CronJob{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Cron job tidak ditemukan.")
	}
	if err != nil {
		return store.CronJob{}, err
	}

	if auditErr := s.recordAudit(ctx, user.ID, "cron.update", "cron_job", updated.ID,
		fmt.Sprintf("subdomain=%s type=%s schedule=%s enabled=%t", domain.Subdomain, updated.CommandType, updated.Schedule, updated.Enabled), ip); auditErr != nil {
		slog.Warn("failed to write cron.update audit log", "cron_job_id", updated.ID, "error", auditErr)
	}
	return updated, nil
}

func (s *PanelService) DeleteCronJob(ctx context.Context, user store.User, jobID int64, ip string) error {
	existing, err := s.store.GetCronJobByID(ctx, jobID)
	if errors.Is(err, store.ErrNotFound) || (err == nil && existing.UserID != user.ID) {
		return newAppError(http.StatusNotFound, "NOT_FOUND", "Cron job tidak ditemukan.")
	}
	if err != nil {
		return err
	}
	if err := s.store.DeleteCronJob(ctx, jobID, user.ID); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return newAppError(http.StatusNotFound, "NOT_FOUND", "Cron job tidak ditemukan.")
		}
		return err
	}
	if auditErr := s.recordAudit(ctx, user.ID, "cron.delete", "cron_job", jobID,
		fmt.Sprintf("subdomain=%s type=%s", existing.Subdomain, existing.CommandType), ip); auditErr != nil {
		slog.Warn("failed to write cron.delete audit log", "cron_job_id", jobID, "error", auditErr)
	}
	return nil
}

func (s *PanelService) executeAndRecordCronJob(ctx context.Context, job store.CronJob, username string) (string, int, int64, string) {
	runCtx, cancel := context.WithTimeout(ctx, cronRunTimeout)
	defer cancel()

	runAt := s.nowCron().UTC().Format(time.RFC3339)
	start := time.Now()
	res, err := s.exec.RunCronJob(runCtx, executor.RunCronJobInput{
		Username:      username,
		Subdomain:     job.Subdomain,
		PHPVersion:    job.PHPVersion,
		CommandType:   job.CommandType,
		CommandTarget: job.CommandTarget,
	})
	durMS := res.DurationMS
	if durMS <= 0 {
		durMS = time.Since(start).Milliseconds()
	}

	status := store.CronStatusOK
	exitCode := res.ExitCode
	output := res.Output
	switch {
	case res.TimedOut || errors.Is(runCtx.Err(), context.DeadlineExceeded):
		status = store.CronStatusTimeout
		if exitCode == 0 {
			exitCode = 124
		}
		if output == "" {
			output = "Eksekusi melewati batas waktu 60 detik."
		}
	case err != nil:
		status = store.CronStatusError
		if exitCode == 0 {
			exitCode = -1
		}
		if output == "" {
			output = err.Error()
		}
	case exitCode != 0:
		status = store.CronStatusError
	}

	if len(output) > 4096 {
		output = output[:4096]
	}

	saveCtx, saveCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer saveCancel()
	if recErr := s.store.RecordCronJobRun(saveCtx, job.ID, runAt, status, exitCode, durMS, output); recErr != nil {
		slog.Warn("failed to record cron job run", "cron_job_id", job.ID, "error", recErr)
	}
	return status, exitCode, durMS, output
}

func (s *PanelService) RunCronJobNow(ctx context.Context, user store.User, jobID int64, ip string) (store.CronJob, error) {
	job, err := s.store.GetCronJobByID(ctx, jobID)
	if errors.Is(err, store.ErrNotFound) || (err == nil && job.UserID != user.ID) {
		return store.CronJob{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Cron job tidak ditemukan.")
	}
	if err != nil {
		return store.CronJob{}, err
	}

	domain, err := s.store.GetDomainByID(ctx, job.DomainID)
	if errors.Is(err, store.ErrNotFound) || (err == nil && domain.UserID != user.ID) {
		return store.CronJob{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain tidak ditemukan.")
	}
	if err != nil {
		return store.CronJob{}, err
	}
	job.Subdomain = domain.Subdomain
	job.PHPVersion = domain.PHPVersion

	release, err := s.acquireCronSlot(job.ID, "Cron job ini sedang berjalan. Tunggu hingga selesai.")
	if err != nil {
		return store.CronJob{}, err
	}
	defer release()

	status, exitCode, _, _ := s.executeAndRecordCronJob(ctx, job, user.Username)
	if auditErr := s.recordAudit(ctx, user.ID, "cron.run", "cron_job", job.ID,
		fmt.Sprintf("subdomain=%s status=%s exit=%d", domain.Subdomain, status, exitCode), ip); auditErr != nil {
		slog.Warn("failed to write cron.run audit log", "cron_job_id", job.ID, "error", auditErr)
	}

	updated, err := s.store.GetCronJobByID(ctx, job.ID)
	if err != nil {
		return store.CronJob{}, err
	}
	return updated, nil
}

func (s *PanelService) StartCronWorker(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(cronWorkerTickInterval)
		defer ticker.Stop()

		tickOnce := func() {
			defer func() {
				if r := recover(); r != nil {
					slog.Error("cron worker tick panicked", "panic", r)
				}
			}()
			s.RunCronTick(ctx)
		}

		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				tickOnce()
			}
		}
	}()
}

func (s *PanelService) RunCronTick(ctx context.Context) {
	if ctx.Err() != nil {
		return
	}
	now := s.nowCron().In(CronWIBLocation())
	minuteKey := now.Format("2006-01-02 15:04")

	jobs, err := s.store.ListEnabledActiveCronJobs(ctx)
	if err != nil {
		if !errors.Is(err, context.Canceled) {
			slog.Warn("cron worker failed to list active jobs", "error", err)
		}
		return
	}

	s.cronMu.Lock()
	if s.lastCronMin == nil {
		s.lastCronMin = make(map[int64]string)
	}
	for id, key := range s.lastCronMin {
		if key != minuteKey {
			delete(s.lastCronMin, id)
		}
	}
	s.cronMu.Unlock()

	for _, item := range jobs {
		if ctx.Err() != nil {
			return
		}
		expr, parseErr := ValidateCronScheduleForCommand(item.Schedule, item.CommandType)
		if parseErr != nil {
			slog.Warn("skipping invalid cron job schedule", "cron_job_id", item.ID, "error", parseErr)
			continue
		}
		if !expr.Matches(now) {
			continue
		}

		s.cronMu.Lock()
		alreadyRan := s.lastCronMin[item.ID] == minuteKey
		s.cronMu.Unlock()
		if alreadyRan {
			continue
		}

		release, slotErr := s.acquireCronSlot(item.ID, "already running")
		if slotErr != nil {
			continue
		}

		s.cronMu.Lock()
		s.lastCronMin[item.ID] = minuteKey
		s.cronMu.Unlock()

		jobCopy := item
		s.cronWG.Add(1)
		go func() {
			defer s.cronWG.Done()
			defer release()
			defer func() {
				if r := recover(); r != nil {
					slog.Error("cron job goroutine panicked", "cron_job_id", jobCopy.ID, "panic", r)
				}
			}()
			s.executeAndRecordCronJob(ctx, jobCopy.CronJob, jobCopy.Username)
		}()
	}
}
