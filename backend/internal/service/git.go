package service

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"hostpanel/internal/executor"
	"hostpanel/internal/oauth"
	"hostpanel/internal/store"
	"hostpanel/internal/totp"
)

const (
	webhookDeployTimeout = 130 * time.Second
	gitHubSecretBytes    = 32
)

type DomainGitResponse struct {
	Config     *store.DomainGitConfig `json:"config"`
	Logs       []store.GitDeployLog   `json:"logs"`
	WebhookURL string                 `json:"webhook_url"`
}

type UpsertDomainGitInput struct {
	RepoFullName     string `json:"repo_full_name"`
	Branch           string `json:"branch"`
	AutoDeploy       bool   `json:"auto_deploy"`
	RegenerateSecret bool   `json:"regenerate_secret"`
}

type UpsertDomainGitResponse struct {
	Config        store.DomainGitConfig `json:"config"`
	WebhookURL    string                `json:"webhook_url"`
	WebhookSecret string                `json:"webhook_secret,omitempty"`
}

type WebhookResult struct {
	Status string `json:"status"`
	Event  string `json:"event,omitempty"`
}

func (s *PanelService) githubTokenKey() []byte {
	return []byte("hostpanel-github-oauth-v1:" + s.cfg.JWTSecret)
}

func (s *PanelService) githubWebhookKey() []byte {
	return []byte("hostpanel-github-webhook-v1:" + s.cfg.JWTSecret)
}

func isGitAuthFailure(output string) bool {
	lower := strings.ToLower(output)
	for _, needle := range []string{
		"authentication failed",
		"bad credentials",
		"invalid username or token",
		"returned error: 401",
		"terminal prompts disabled",
	} {
		if strings.Contains(lower, needle) {
			return true
		}
	}
	return false
}

func (s *PanelService) decryptUserGitHubToken(user store.User) (string, error) {
	if !user.GitHubConnected || user.GitHubTokenEnc == "" {
		return "", newAppError(http.StatusBadRequest, "GITHUB_NOT_CONNECTED", "Hubungkan akun GitHub terlebih dahulu di menu Pengaturan.")
	}
	token, err := totp.DecryptString(user.GitHubTokenEnc, s.githubTokenKey())
	if err != nil {
		return "", newAppError(http.StatusUnauthorized, "GITHUB_TOKEN_REVOKED", "Koneksi GitHub kedaluwarsa atau dicabut.")
	}
	return token, nil
}

func (s *PanelService) buildGitWebhookURL(domainID int64) string {
	origin := strings.TrimRight(strings.TrimSpace(s.cfg.AppOrigin), "/")
	return fmt.Sprintf("%s/api/webhooks/github/%d", origin, domainID)
}

func (s *PanelService) acquireGitDeploy(domainID int64) bool {
	s.gitDeployMu.Lock()
	defer s.gitDeployMu.Unlock()
	if s.activeGitDeploys == nil {
		s.activeGitDeploys = make(map[int64]bool)
	}
	if s.activeGitDeploys[domainID] {
		return false
	}
	s.activeGitDeploys[domainID] = true
	return true
}

func (s *PanelService) releaseGitDeploy(domainID int64) {
	s.gitDeployMu.Lock()
	delete(s.activeGitDeploys, domainID)
	s.gitDeployMu.Unlock()
}

func (s *PanelService) WaitGitDeploys() {
	s.gitDeployWG.Wait()
}

func (s *PanelService) ListGitHubRepos(ctx context.Context, user store.User) ([]oauth.GitHubRepo, error) {
	if s.github == nil || !s.github.Enabled() {
		return nil, newAppError(http.StatusServiceUnavailable, "FEATURE_DISABLED", "Integrasi GitHub belum diaktifkan di server ini.")
	}
	token, err := s.decryptUserGitHubToken(user)
	if err != nil {
		return nil, err
	}
	repos, err := s.github.ListRepos(ctx, token)
	if err != nil {
		if errors.Is(err, oauth.ErrGitHubUnauthorized) {
			return nil, newAppError(http.StatusUnauthorized, "GITHUB_TOKEN_REVOKED", "Koneksi GitHub kedaluwarsa atau dicabut.")
		}
		return nil, newAppError(http.StatusBadGateway, "GIT_DEPLOY_FAILED", "Gagal memuat daftar repositori dari GitHub.")
	}
	return repos, nil
}

func (s *PanelService) ListGitHubBranches(ctx context.Context, user store.User, owner, repo string) ([]string, error) {
	if s.github == nil || !s.github.Enabled() {
		return nil, newAppError(http.StatusServiceUnavailable, "FEATURE_DISABLED", "Integrasi GitHub belum diaktifkan di server ini.")
	}
	if err := executor.ValidateGitRepoFullName(owner + "/" + repo); err != nil {
		return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Nama repositori tidak valid.")
	}
	token, err := s.decryptUserGitHubToken(user)
	if err != nil {
		return nil, err
	}
	branches, err := s.github.ListBranches(ctx, token, owner, repo)
	if err != nil {
		if errors.Is(err, oauth.ErrGitHubUnauthorized) {
			return nil, newAppError(http.StatusUnauthorized, "GITHUB_TOKEN_REVOKED", "Koneksi GitHub kedaluwarsa atau dicabut.")
		}
		return nil, newAppError(http.StatusBadGateway, "GIT_DEPLOY_FAILED", "Gagal memuat daftar branch dari GitHub.")
	}
	return branches, nil
}

func (s *PanelService) GetDomainGit(ctx context.Context, user store.User, domainID int64) (DomainGitResponse, error) {
	if _, err := s.store.GetUserDomainByID(ctx, user.ID, domainID); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return DomainGitResponse{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain tidak ditemukan.")
		}
		return DomainGitResponse{}, err
	}

	var cfgPtr *store.DomainGitConfig
	gitCfg, err := s.store.GetDomainGitConfig(ctx, domainID)
	if err == nil {
		cfgPtr = &gitCfg
	} else if !errors.Is(err, store.ErrNotFound) {
		return DomainGitResponse{}, err
	}

	logs, err := s.store.ListGitDeployLogs(ctx, domainID, 10)
	if err != nil {
		return DomainGitResponse{}, err
	}

	return DomainGitResponse{
		Config:     cfgPtr,
		Logs:       logs,
		WebhookURL: s.buildGitWebhookURL(domainID),
	}, nil
}

func (s *PanelService) UpsertDomainGit(ctx context.Context, user store.User, domainID int64, input UpsertDomainGitInput) (UpsertDomainGitResponse, error) {
	if _, err := s.store.GetUserDomainByID(ctx, user.ID, domainID); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return UpsertDomainGitResponse{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain tidak ditemukan.")
		}
		return UpsertDomainGitResponse{}, err
	}

	if _, err := s.decryptUserGitHubToken(user); err != nil {
		return UpsertDomainGitResponse{}, err
	}

	repo := strings.TrimSpace(input.RepoFullName)
	branch := strings.TrimSpace(input.Branch)
	if err := executor.ValidateGitRepoFullName(repo); err != nil {
		return UpsertDomainGitResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Nama repositori tidak valid.")
	}
	if err := executor.ValidateGitBranch(branch); err != nil {
		return UpsertDomainGitResponse{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Nama branch tidak valid.")
	}

	existing, err := s.store.GetDomainGitConfig(ctx, domainID)
	hasExistingSecret := err == nil && existing.WebhookSecretEnc != ""
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return UpsertDomainGitResponse{}, err
	}

	var (
		plainSecret string
		secretEnc   string
	)
	if input.RegenerateSecret || !hasExistingSecret {
		rawSecret, genErr := oauth.GenerateRandomToken(gitHubSecretBytes)
		if genErr != nil {
			return UpsertDomainGitResponse{}, genErr
		}
		enc, encErr := totp.EncryptString(rawSecret, s.githubWebhookKey())
		if encErr != nil {
			return UpsertDomainGitResponse{}, encErr
		}
		plainSecret = rawSecret
		secretEnc = enc
	}

	saved, err := s.store.UpsertDomainGitConfig(ctx, domainID, repo, branch, input.AutoDeploy, secretEnc)
	if err != nil {
		return UpsertDomainGitResponse{}, err
	}
	return UpsertDomainGitResponse{
		Config:        saved,
		WebhookURL:    s.buildGitWebhookURL(domainID),
		WebhookSecret: plainSecret,
	}, nil
}

func (s *PanelService) DeleteDomainGit(ctx context.Context, user store.User, domainID int64) error {
	if _, err := s.store.GetUserDomainByID(ctx, user.ID, domainID); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return newAppError(http.StatusNotFound, "NOT_FOUND", "Domain tidak ditemukan.")
		}
		return err
	}
	if err := s.store.DeleteDomainGitConfig(ctx, domainID); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return newAppError(http.StatusNotFound, "NOT_FOUND", "Konfigurasi Git belum diatur untuk domain ini.")
		}
		return err
	}
	return nil
}

func (s *PanelService) DeployDomainGit(ctx context.Context, user store.User, domainID int64, ip string) (store.GitDeployLog, error) {
	domain, err := s.store.GetUserDomainByID(ctx, user.ID, domainID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.GitDeployLog{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain tidak ditemukan.")
		}
		return store.GitDeployLog{}, err
	}

	gitCfg, err := s.store.GetDomainGitConfig(ctx, domainID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.GitDeployLog{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Simpan konfigurasi repositori terlebih dahulu.")
		}
		return store.GitDeployLog{}, err
	}

	token, err := s.decryptUserGitHubToken(user)
	if err != nil {
		return store.GitDeployLog{}, err
	}

	if err := s.checkDiskQuotaForGitDeploy(user); err != nil {
		return store.GitDeployLog{}, err
	}

	if !s.acquireGitDeploy(domainID) {
		return store.GitDeployLog{}, newAppError(http.StatusConflict, "DEPLOY_IN_PROGRESS", "Deploy sedang berjalan untuk domain ini.")
	}
	defer s.releaseGitDeploy(domainID)

	logEntry, deployErr := s.runAndRecordGitDeploy(ctx, user, domain, gitCfg, token, store.GitDeployTriggerManual, ip)
	if deployErr != nil {
		if isGitAuthFailure(logEntry.Output) {
			return logEntry, newAppError(http.StatusUnauthorized, "GITHUB_TOKEN_REVOKED", "Koneksi GitHub kedaluwarsa atau dicabut.")
		}
		return logEntry, newAppError(http.StatusBadGateway, "GIT_DEPLOY_FAILED", "Deploy gagal dijalankan. Periksa riwayat log deploy.")
	}
	return logEntry, nil
}

func (s *PanelService) checkDiskQuotaForGitDeploy(user store.User) error {
	if user.Plan == nil || user.Plan.DiskQuotaMB <= 0 {
		return nil
	}
	usedBytes, err := s.calculateUserDiskBytes(user.Username)
	if err != nil {
		return err
	}
	quotaBytes := int64(user.Plan.DiskQuotaMB) * 1024 * 1024
	if usedBytes >= quotaBytes {
		return newAppError(http.StatusRequestEntityTooLarge, "QUOTA_EXCEEDED", fmt.Sprintf("Kuota disk sudah penuh (%d MB).", user.Plan.DiskQuotaMB))
	}
	return nil
}

func (s *PanelService) runAndRecordGitDeploy(
	ctx context.Context,
	user store.User,
	domain store.Domain,
	gitCfg store.DomainGitConfig,
	accessToken string,
	trigger string,
	ip string,
) (store.GitDeployLog, error) {
	started := time.Now()
	res, err := s.exec.GitDeploy(ctx, executor.GitDeployRequest{
		Username:     user.Username,
		Subdomain:    domain.Subdomain,
		RepoFullName: gitCfg.RepoFullName,
		Branch:       gitCfg.Branch,
		AccessToken:  accessToken,
	})
	durationMS := time.Since(started).Milliseconds()

	status := store.GitDeployStatusSuccess
	output := res.Output
	if err != nil {
		status = store.GitDeployStatusFailed
		if output == "" {
			output = err.Error()
		}
	}

	persistCtx := context.WithoutCancel(ctx)
	logEntry, logErr := s.store.InsertGitDeployLog(persistCtx, store.GitDeployLog{
		DomainID:      domain.ID,
		Trigger:       trigger,
		CommitSHA:     res.CommitSHA,
		CommitMessage: res.CommitMessage,
		Status:        status,
		Output:        output,
		DurationMS:    durationMS,
	})
	if logErr != nil {
		slog.Warn("insert git deploy log failed", "domain_id", domain.ID, "error", logErr)
	}
	if updErr := s.store.UpdateDomainGitDeployResult(persistCtx, domain.ID, res.CommitSHA, res.CommitMessage, status); updErr != nil {
		slog.Warn("update domain git deploy result failed", "domain_id", domain.ID, "error", updErr)
	}

	actorID := user.ID
	targetUserID := user.ID
	details := fmt.Sprintf("subdomain=%s repo=%s branch=%s trigger=%s status=%s", domain.Subdomain, gitCfg.RepoFullName, gitCfg.Branch, trigger, status)
	if auditErr := s.store.InsertAuditLog(persistCtx, store.AuditLogWrite{
		ActorUserID:  &actorID,
		TargetUserID: &targetUserID,
		Action:       "domain.git_deploy",
		TargetType:   "domain",
		TargetID:     strconv.FormatInt(domain.ID, 10),
		Details:      details,
		IPAddress:    ip,
	}); auditErr != nil {
		slog.Warn("insert git deploy audit log failed", "domain_id", domain.ID, "error", auditErr)
	}
	return logEntry, err
}

func verifyGitHubSignature(body []byte, secret, headerSig string) bool {
	if secret == "" || !strings.HasPrefix(headerSig, "sha256=") {
		return false
	}
	sigHex := strings.TrimPrefix(headerSig, "sha256=")
	gotMAC, err := hex.DecodeString(sigHex)
	if err != nil {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	wantMAC := mac.Sum(nil)
	return hmac.Equal(gotMAC, wantMAC)
}

func (s *PanelService) HandleGitHubWebhook(ctx context.Context, domainID int64, event, signature string, body []byte, ip string) (int, WebhookResult, error) {
	domain, err := s.store.GetDomainByID(ctx, domainID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return http.StatusNotFound, WebhookResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Domain tidak ditemukan.")
		}
		return http.StatusInternalServerError, WebhookResult{}, err
	}

	gitCfg, err := s.store.GetDomainGitConfig(ctx, domainID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return http.StatusNotFound, WebhookResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Konfigurasi Git tidak ditemukan.")
		}
		return http.StatusInternalServerError, WebhookResult{}, err
	}

	secret, err := totp.DecryptString(gitCfg.WebhookSecretEnc, s.githubWebhookKey())
	if err != nil || !verifyGitHubSignature(body, secret, signature) {
		return http.StatusUnauthorized, WebhookResult{}, newAppError(http.StatusUnauthorized, "UNAUTHORIZED", "Invalid webhook signature")
	}

	switch event {
	case "ping":
		return http.StatusOK, WebhookResult{Status: "ok", Event: "ping"}, nil
	case "push":
		if !gitCfg.AutoDeploy {
			return http.StatusOK, WebhookResult{Status: "ignored"}, nil
		}
		var payload struct {
			Ref string `json:"ref"`
		}
		if err := json.Unmarshal(body, &payload); err != nil {
			return http.StatusBadRequest, WebhookResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid webhook payload")
		}
		if payload.Ref != "refs/heads/"+gitCfg.Branch {
			return http.StatusOK, WebhookResult{Status: "ignored"}, nil
		}

		user, err := s.store.GetUserByID(ctx, domain.UserID)
		if err != nil || user.Status != store.UserStatusActive || !user.GitHubConnected {
			return http.StatusOK, WebhookResult{Status: "ignored"}, nil
		}
		token, err := s.decryptUserGitHubToken(user)
		if err != nil {
			return http.StatusOK, WebhookResult{Status: "ignored"}, nil
		}
		if quotaErr := s.checkDiskQuotaForGitDeploy(user); quotaErr != nil {
			slog.Warn("webhook git deploy skipped due to quota", "domain_id", domain.ID, "user_id", user.ID)
			return http.StatusOK, WebhookResult{Status: "ignored"}, nil
		}
		if !s.acquireGitDeploy(domainID) {
			return http.StatusOK, WebhookResult{Status: "ignored"}, nil
		}

		baseCtx := context.WithoutCancel(ctx)
		s.gitDeployWG.Add(1)
		go func() {
			defer s.gitDeployWG.Done()
			defer s.releaseGitDeploy(domainID)
			bgCtx, cancel := context.WithTimeout(baseCtx, webhookDeployTimeout)
			defer cancel()
			if _, depErr := s.runAndRecordGitDeploy(bgCtx, user, domain, gitCfg, token, store.GitDeployTriggerWebhook, ip); depErr != nil {
				slog.Warn("webhook git deploy failed", "domain_id", domain.ID, "error", depErr)
			}
		}()

		return http.StatusAccepted, WebhookResult{Status: "queued"}, nil
	default:
		return http.StatusOK, WebhookResult{Status: "ignored"}, nil
	}
}
