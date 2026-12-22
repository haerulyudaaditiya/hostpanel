package service

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/big"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/mailer"
	"hostpanel/internal/store"
)

const (
	maxPaymentAccounts        = 10
	maxAdminNoteLength        = 500
	maxQRISMerchantNameLength = 100
	maxQRISNoteLength         = 200
	invoiceNumberMin          = 10000
	invoiceNumberRange       = 90000 // [10000, 99999]
	invoiceGenerateAttempts  = 10
	billingCycleDaysPerMonth = 30
)

type PaymentAccount struct {
	ID            string `json:"id"`
	BankName      string `json:"bank_name"`
	AccountNumber string `json:"account_number"`
	AccountHolder string `json:"account_holder"`
	Note          string `json:"note"`
}

type QRISConfig struct {
	Enabled       bool   `json:"enabled"`
	MerchantName  string `json:"merchant_name"`
	StaticPayload string `json:"static_payload"`
	DynamicAmount bool   `json:"dynamic_amount"`
	Note          string `json:"note"`
}

type PanelQRISInfo struct {
	Enabled       bool   `json:"enabled"`
	MerchantName  string `json:"merchant_name"`
	DynamicAmount bool   `json:"dynamic_amount"`
	Note          string `json:"note"`
	Payload       string `json:"payload"`
}

type UpdatePaymentAccountsInput struct {
	Accounts []PaymentAccount `json:"accounts"`
}

type CreateInvoiceInput struct {
	Months int `json:"months"`
}

type CreateUpgradeInvoiceInput struct {
	PlanID int64 `json:"plan_id"`
	Months int   `json:"months"`
}

type UpgradePreview struct {
	CurrentPlan        store.Plan `json:"current_plan"`
	TargetPlan         store.Plan `json:"target_plan"`
	Months             int        `json:"months"`
	AmountIDR          int        `json:"amount_idr"`
	RemainingDays      int        `json:"remaining_days"`
	BonusDays          int        `json:"bonus_days"`
	EstimatedExpiresAt string     `json:"estimated_expires_at"`
}

type InvoiceActionInput struct {
	AdminNote string `json:"admin_note"`
}

type AdminInvoiceQuery struct {
	Status string
	Type   string
	Query  string
}

type PanelSubscriptionSummary struct {
	Plan          *store.Plan `json:"plan"`
	Status        string      `json:"status"`
	SuspendReason *string     `json:"suspend_reason"`
	ExpiresAt     *string     `json:"expires_at"`
	EmailVerified bool        `json:"email_verified"`
	Username      string      `json:"username"`
	Email         string      `json:"email"`
}

type PanelBillingResponse struct {
	Subscription       PanelSubscriptionSummary `json:"subscription"`
	PaymentAccounts    []PaymentAccount         `json:"payment_accounts"`
	QRIS               *PanelQRISInfo           `json:"qris,omitempty"`
	SupportWhatsAppURL string                   `json:"support_whatsapp_url"`
	Invoices           []store.Invoice          `json:"invoices"`
	UpgradePlans       []store.Plan             `json:"upgrade_plans"`
}

type ApproveInvoiceResult struct {
	Invoice     store.Invoice `json:"invoice"`
	User        store.User    `json:"user"`
	SFTPEnabled bool          `json:"sftp_enabled"`
}

type BillingService struct {
	store       *store.Store
	exec        executor.Executor
	cfg         config.Config
	mailer      mailer.Mailer
	now         func() time.Time
	lifecycleMu *sync.Mutex
}

func NewBillingService(st *store.Store, exec executor.Executor, cfg config.Config, m mailer.Mailer, lifecycleMu *sync.Mutex) *BillingService {
	if lifecycleMu == nil {
		lifecycleMu = &sync.Mutex{}
	}
	return &BillingService{
		store:       st,
		exec:        exec,
		cfg:         cfg,
		mailer:      m,
		now:         time.Now,
		lifecycleMu: lifecycleMu,
	}
}

func isValidBillingMonths(months int) bool {
	return months == 1 || months == 3 || months == 6
}

func generateInvoiceNumber(now time.Time) (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(invoiceNumberRange))
	if err != nil {
		return "", fmt.Errorf("generate invoice number: %w", err)
	}
	return fmt.Sprintf("INV-%s-%d", now.UTC().Format("0601"), invoiceNumberMin+n.Int64()), nil
}

func (s *BillingService) GetPaymentAccounts(ctx context.Context) ([]PaymentAccount, error) {
	raw, err := s.store.GetSetting(ctx, store.SettingBillingPaymentAccounts)
	if err != nil {
		return nil, err
	}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return []PaymentAccount{}, nil
	}
	var accounts []PaymentAccount
	if err := json.Unmarshal([]byte(trimmed), &accounts); err != nil {
		slog.Warn("invalid billing_payment_accounts JSON in settings; returning empty list", "error", err)
		return []PaymentAccount{}, nil
	}
	if accounts == nil {
		return []PaymentAccount{}, nil
	}
	return accounts, nil
}

func (s *BillingService) UpdatePaymentAccounts(
	ctx context.Context,
	actor store.User,
	accounts []PaymentAccount,
	ip string,
) ([]PaymentAccount, error) {
	if len(accounts) > maxPaymentAccounts {
		return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("Maximum %d payment accounts allowed", maxPaymentAccounts))
	}

	normalized := make([]PaymentAccount, 0, len(accounts))
	seenIDs := make(map[string]struct{}, len(accounts))

	for i, acc := range accounts {
		bankName := strings.TrimSpace(acc.BankName)
		accountNumber := strings.TrimSpace(acc.AccountNumber)
		accountHolder := strings.TrimSpace(acc.AccountHolder)
		note := strings.TrimSpace(acc.Note)
		id := strings.TrimSpace(acc.ID)

		if bankName == "" || len(bankName) > 64 {
			return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "bank_name must be between 1 and 64 characters")
		}
		if accountNumber == "" || len(accountNumber) > 64 {
			return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "account_number must be between 1 and 64 characters")
		}
		if accountHolder == "" || len(accountHolder) > 100 {
			return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "account_holder must be between 1 and 100 characters")
		}
		if len(note) > 200 {
			return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "note must be 200 characters or fewer")
		}
		if id == "" {
			id = fmt.Sprintf("acc-%d", i+1)
		}
		if len(id) > 64 {
			return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "id must be 64 characters or fewer")
		}
		if _, exists := seenIDs[id]; exists {
			return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Duplicate payment account id")
		}
		seenIDs[id] = struct{}{}

		normalized = append(normalized, PaymentAccount{
			ID:            id,
			BankName:      bankName,
			AccountNumber: accountNumber,
			AccountHolder: accountHolder,
			Note:          note,
		})
	}

	encoded, err := json.Marshal(normalized)
	if err != nil {
		return nil, fmt.Errorf("encode payment accounts: %w", err)
	}
	if err := s.store.SetSetting(ctx, store.SettingBillingPaymentAccounts, string(encoded)); err != nil {
		return nil, err
	}

	actorID := actor.ID
	if err := s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID: &actorID,
		Action:      "billing.payment_accounts_update",
		TargetType:  "setting",
		TargetID:    store.SettingBillingPaymentAccounts,
		Details:     fmt.Sprintf("count=%d", len(normalized)),
		IPAddress:   ip,
	}); err != nil {
		return nil, err
	}

	return normalized, nil
}

func (s *BillingService) GetQRISConfig(ctx context.Context) (QRISConfig, error) {
	raw, err := s.store.GetSetting(ctx, store.SettingBillingQRISConfig)
	if err != nil {
		return QRISConfig{}, err
	}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return QRISConfig{DynamicAmount: true}, nil
	}
	var cfg QRISConfig
	if err := json.Unmarshal([]byte(trimmed), &cfg); err != nil {
		slog.Warn("invalid billing_qris_config JSON in settings; returning empty config", "error", err)
		return QRISConfig{}, nil
	}
	return cfg, nil
}

func (s *BillingService) UpdateQRISConfig(
	ctx context.Context,
	actor store.User,
	input QRISConfig,
	ip string,
) (QRISConfig, error) {
	merchantName := strings.TrimSpace(input.MerchantName)
	staticPayload := strings.TrimSpace(input.StaticPayload)
	note := strings.TrimSpace(input.Note)

	if len(merchantName) > maxQRISMerchantNameLength {
		return QRISConfig{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("merchant_name must be %d characters or fewer", maxQRISMerchantNameLength))
	}
	if len(note) > maxQRISNoteLength {
		return QRISConfig{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", fmt.Sprintf("note must be %d characters or fewer", maxQRISNoteLength))
	}

	if input.Enabled {
		if merchantName == "" {
			return QRISConfig{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "merchant_name is required when QRIS is enabled")
		}
		validated, err := ValidateStaticQRIS(staticPayload)
		if err != nil {
			return QRISConfig{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		}
		staticPayload = validated
	} else if staticPayload != "" {
		validated, err := ValidateStaticQRIS(staticPayload)
		if err != nil {
			return QRISConfig{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		}
		staticPayload = validated
	}

	normalized := QRISConfig{
		Enabled:       input.Enabled,
		MerchantName:  merchantName,
		StaticPayload: staticPayload,
		DynamicAmount: input.DynamicAmount,
		Note:          note,
	}

	encoded, err := json.Marshal(normalized)
	if err != nil {
		return QRISConfig{}, fmt.Errorf("encode qris config: %w", err)
	}
	if err := s.store.SetSetting(ctx, store.SettingBillingQRISConfig, string(encoded)); err != nil {
		return QRISConfig{}, err
	}

	actorID := actor.ID
	if err := s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID: &actorID,
		Action:      "billing.qris_update",
		TargetType:  "setting",
		TargetID:    store.SettingBillingQRISConfig,
		Details:     fmt.Sprintf("enabled=%t dynamic_amount=%t merchant=%s", normalized.Enabled, normalized.DynamicAmount, normalized.MerchantName),
		IPAddress:   ip,
	}); err != nil {
		return QRISConfig{}, err
	}

	return normalized, nil
}

func (s *BillingService) GetPanelBilling(ctx context.Context, user store.User) (PanelBillingResponse, error) {
	accounts, err := s.GetPaymentAccounts(ctx)
	if err != nil {
		return PanelBillingResponse{}, err
	}
	invoices, err := s.store.ListUserInvoices(ctx, user.ID)
	if err != nil {
		return PanelBillingResponse{}, err
	}

	qrisInfo, err := s.buildPanelQRISInfo(ctx, invoices)
	if err != nil {
		return PanelBillingResponse{}, err
	}

	upgradePlans := make([]store.Plan, 0)
	if user.Status == store.UserStatusActive && user.Plan != nil {
		activePlans, listErr := s.store.ListActivePlans(ctx)
		if listErr != nil {
			return PanelBillingResponse{}, listErr
		}
		for _, p := range activePlans {
			if p.PriceIDR > user.Plan.PriceIDR {
				upgradePlans = append(upgradePlans, p)
			}
		}
	}

	return PanelBillingResponse{
		Subscription: PanelSubscriptionSummary{
			Plan:          user.Plan,
			Status:        user.Status,
			SuspendReason: user.SuspendReason,
			ExpiresAt:     user.ExpiresAt,
			EmailVerified: user.EmailVerified,
			Username:      user.Username,
			Email:         user.Email,
		},
		PaymentAccounts:    accounts,
		QRIS:               qrisInfo,
		SupportWhatsAppURL: s.cfg.SupportWhatsAppURL,
		Invoices:           invoices,
		UpgradePlans:       upgradePlans,
	}, nil
}

func (s *BillingService) buildPanelQRISInfo(ctx context.Context, invoices []store.Invoice) (*PanelQRISInfo, error) {
	qrisCfg, err := s.GetQRISConfig(ctx)
	if err != nil {
		return nil, err
	}
	if !qrisCfg.Enabled {
		return nil, nil
	}
	validatedStatic, err := ValidateStaticQRIS(qrisCfg.StaticPayload)
	if err != nil {
		slog.Warn("enabled billing_qris_config has invalid static_payload; omitting QRIS", "error", err)
		return nil, nil
	}

	var activeUnpaid *store.Invoice
	for i := range invoices {
		if invoices[i].Status == store.InvoiceStatusUnpaid {
			activeUnpaid = &invoices[i]
			break
		}
	}

	payload := ""
	if activeUnpaid != nil {
		if qrisCfg.DynamicAmount {
			dynamicPayload, dynErr := BuildDynamicQRIS(validatedStatic, int64(activeUnpaid.AmountIDR))
			if dynErr != nil {
				slog.Warn("failed to build dynamic QRIS payload; omitting QRIS", "invoice", activeUnpaid.InvoiceNumber, "error", dynErr)
				return nil, nil
			}
			payload = dynamicPayload
		} else {
			payload = validatedStatic
		}
	}

	return &PanelQRISInfo{
		Enabled:       true,
		MerchantName:  qrisCfg.MerchantName,
		DynamicAmount: qrisCfg.DynamicAmount,
		Note:          qrisCfg.Note,
		Payload:       payload,
	}, nil
}

func (s *BillingService) CreatePanelInvoice(ctx context.Context, user store.User, input CreateInvoiceInput, ip string) (store.Invoice, error) {
	if !isValidBillingMonths(input.Months) {
		return store.Invoice{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "months must be 1, 3, or 6")
	}

	s.lifecycleMu.Lock()
	defer s.lifecycleMu.Unlock()

	freshUser, err := s.store.GetUserByID(ctx, user.ID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.Invoice{}, newAppError(http.StatusNotFound, "NOT_FOUND", "User not found")
		}
		return store.Invoice{}, err
	}
	if freshUser.PlanID == nil {
		return store.Invoice{}, newAppError(http.StatusConflict, "INVALID_STATE", "Account has no assigned hosting plan")
	}

	plan, err := s.store.GetPlanByID(ctx, *freshUser.PlanID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.Invoice{}, newAppError(http.StatusBadRequest, "INVALID_PLAN", "Assigned plan was not found")
		}
		return store.Invoice{}, err
	}
	if freshUser.Status == store.UserStatusPending && !plan.IsActive {
		return store.Invoice{}, newAppError(http.StatusBadRequest, "INVALID_PLAN", "Selected plan is no longer active")
	}
	if plan.PriceIDR <= 0 {
		return store.Invoice{}, newAppError(http.StatusBadRequest, "INVALID_PLAN", "Plan price must be greater than zero")
	}

	invType := store.InvoiceTypeRenewal
	if freshUser.Status == store.UserStatusPending {
		invType = store.InvoiceTypeRegistration
	} else if freshUser.Status != store.UserStatusActive && !freshUser.IsBillingSuspended() {
		return store.Invoice{}, newAppError(http.StatusForbidden, "FORBIDDEN", "Account cannot create invoices in its current state")
	}

	amountIDR := plan.PriceIDR * input.Months
	now := s.now().UTC()
	var created store.Invoice
	for range invoiceGenerateAttempts {
		invNum, err := generateInvoiceNumber(now)
		if err != nil {
			return store.Invoice{}, err
		}
		res, err := s.store.CreateInvoice(ctx, store.InvoiceCreate{
			InvoiceNumber: invNum,
			UserID:        user.ID,
			PlanID:        plan.ID,
			Type:          invType,
			Months:        input.Months,
			AmountIDR:     amountIDR,
			BonusDays:     0,
		})
		if err == nil {
			created = res
			break
		}
		if errors.Is(err, store.ErrInvoiceNumberTaken) {
			continue
		}
		if errors.Is(err, store.ErrUnpaidInvoiceExists) {
			return store.Invoice{}, newAppError(http.StatusConflict, "UNPAID_INVOICE_EXISTS", "An unpaid invoice already exists for this account")
		}
		return store.Invoice{}, err
	}
	if created.ID == 0 {
		return store.Invoice{}, newAppError(http.StatusInternalServerError, "INTERNAL_ERROR", "Unable to generate unique invoice number")
	}

	actorID := user.ID
	targetUserID := user.ID
	if err := s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID:  &actorID,
		TargetUserID: &targetUserID,
		Action:       "billing.invoice_create",
		TargetType:   "invoice",
		TargetID:     strconv.FormatInt(created.ID, 10),
		Details:      fmt.Sprintf("invoice=%s type=%s months=%d amount=%d", created.InvoiceNumber, created.Type, created.Months, created.AmountIDR),
		IPAddress:    ip,
	}); err != nil {
		return store.Invoice{}, err
	}

	return created, nil
}

func parseBillingTimestamp(raw *string) (time.Time, bool) {
	if raw == nil {
		return time.Time{}, false
	}
	trimmed := strings.TrimSpace(*raw)
	if trimmed == "" {
		return time.Time{}, false
	}
	if parsed, err := time.Parse(time.RFC3339, trimmed); err == nil {
		return parsed.UTC(), true
	}
	if parsed, err := time.Parse("2006-01-02 15:04:05", trimmed); err == nil {
		return parsed.UTC(), true
	}
	return time.Time{}, false
}

func calculateUpgradeBonusDays(expiresAt *string, now time.Time, currentPriceIDR, targetPriceIDR int) (int, int) {
	if currentPriceIDR <= 0 || targetPriceIDR <= 0 {
		return 0, 0
	}
	parsed, ok := parseBillingTimestamp(expiresAt)
	if !ok || !parsed.After(now) {
		return 0, 0
	}
	remainingDays := int(parsed.Sub(now) / (24 * time.Hour))
	if remainingDays <= 0 {
		return 0, 0
	}
	bonusDays := int((int64(remainingDays) * int64(currentPriceIDR)) / int64(targetPriceIDR))
	if bonusDays < 0 {
		bonusDays = 0
	}
	return remainingDays, bonusDays
}

func (s *BillingService) PreviewPlanUpgrade(ctx context.Context, user store.User, targetPlanID int64, months int) (UpgradePreview, error) {
	if user.Role != store.UserRoleUser || user.Status != store.UserStatusActive {
		return UpgradePreview{}, newAppError(http.StatusConflict, "INVALID_STATE", "Only active client accounts can upgrade plans")
	}
	if user.PlanID == nil {
		return UpgradePreview{}, newAppError(http.StatusConflict, "INVALID_STATE", "Account has no assigned hosting plan")
	}
	if targetPlanID <= 0 {
		return UpgradePreview{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "plan_id must be a positive integer")
	}
	if !isValidBillingMonths(months) {
		return UpgradePreview{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "months must be 1, 3, or 6")
	}

	currentPlan, err := s.store.GetPlanByID(ctx, *user.PlanID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return UpgradePreview{}, newAppError(http.StatusBadRequest, "INVALID_PLAN", "Current plan was not found")
		}
		return UpgradePreview{}, err
	}
	targetPlan, err := s.store.GetActivePlanByID(ctx, targetPlanID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return UpgradePreview{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Target plan was not found or is inactive")
		}
		return UpgradePreview{}, err
	}
	if targetPlan.PriceIDR <= currentPlan.PriceIDR {
		return UpgradePreview{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Target plan must be strictly higher-tier than current plan")
	}

	now := s.now().UTC()
	remainingDays, bonusDays := calculateUpgradeBonusDays(user.ExpiresAt, now, currentPlan.PriceIDR, targetPlan.PriceIDR)
	totalDays := months*billingCycleDaysPerMonth + bonusDays
	estimatedExpiresAt := now.Add(time.Duration(totalDays) * 24 * time.Hour).Format(time.RFC3339)

	return UpgradePreview{
		CurrentPlan:        currentPlan,
		TargetPlan:         targetPlan,
		Months:             months,
		AmountIDR:          targetPlan.PriceIDR * months,
		RemainingDays:      remainingDays,
		BonusDays:          bonusDays,
		EstimatedExpiresAt: estimatedExpiresAt,
	}, nil
}

func (s *BillingService) CreateUpgradeInvoice(ctx context.Context, user store.User, input CreateUpgradeInvoiceInput, ip string) (store.Invoice, error) {
	s.lifecycleMu.Lock()
	defer s.lifecycleMu.Unlock()

	freshUser, err := s.store.GetUserByID(ctx, user.ID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.Invoice{}, newAppError(http.StatusNotFound, "NOT_FOUND", "User not found")
		}
		return store.Invoice{}, err
	}
	preview, err := s.PreviewPlanUpgrade(ctx, freshUser, input.PlanID, input.Months)
	if err != nil {
		return store.Invoice{}, err
	}

	now := s.now().UTC()
	var created store.Invoice
	for range invoiceGenerateAttempts {
		invNum, genErr := generateInvoiceNumber(now)
		if genErr != nil {
			return store.Invoice{}, genErr
		}
		res, createErr := s.store.CreateInvoice(ctx, store.InvoiceCreate{
			InvoiceNumber: invNum,
			UserID:        user.ID,
			PlanID:        preview.TargetPlan.ID,
			Type:          store.InvoiceTypeUpgrade,
			Months:        preview.Months,
			AmountIDR:     preview.AmountIDR,
			BonusDays:     preview.BonusDays,
		})
		if createErr == nil {
			created = res
			break
		}
		if errors.Is(createErr, store.ErrInvoiceNumberTaken) {
			continue
		}
		if errors.Is(createErr, store.ErrUnpaidInvoiceExists) {
			return store.Invoice{}, newAppError(http.StatusConflict, "UNPAID_INVOICE_EXISTS", "An unpaid invoice already exists for this account")
		}
		return store.Invoice{}, createErr
	}
	if created.ID == 0 {
		return store.Invoice{}, newAppError(http.StatusInternalServerError, "INTERNAL_ERROR", "Unable to generate unique invoice number")
	}

	actorID := user.ID
	targetUserID := user.ID
	if err := s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID:  &actorID,
		TargetUserID: &targetUserID,
		Action:       "billing.invoice_create",
		TargetType:   "invoice",
		TargetID:     strconv.FormatInt(created.ID, 10),
		Details:      fmt.Sprintf("invoice=%s type=%s plan_id=%d months=%d bonus_days=%d amount=%d", created.InvoiceNumber, created.Type, created.PlanID, created.Months, created.BonusDays, created.AmountIDR),
		IPAddress:    ip,
	}); err != nil {
		return store.Invoice{}, err
	}

	return created, nil
}

func (s *BillingService) CancelPanelInvoice(ctx context.Context, user store.User, invoiceID int64, ip string) (store.Invoice, error) {
	if invoiceID <= 0 {
		return store.Invoice{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid invoice id")
	}

	s.lifecycleMu.Lock()
	defer s.lifecycleMu.Unlock()

	cancelled, err := s.store.CancelUserInvoice(ctx, invoiceID, user.ID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.Invoice{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Invoice not found")
		}
		if errors.Is(err, store.ErrInvalidState) {
			return store.Invoice{}, newAppError(http.StatusConflict, "INVALID_STATE", "Only unpaid invoices can be cancelled")
		}
		return store.Invoice{}, err
	}

	actorID := user.ID
	targetUserID := user.ID
	if err := s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID:  &actorID,
		TargetUserID: &targetUserID,
		Action:       "billing.invoice_cancel",
		TargetType:   "invoice",
		TargetID:     strconv.FormatInt(cancelled.ID, 10),
		Details:      fmt.Sprintf("invoice=%s by=client", cancelled.InvoiceNumber),
		IPAddress:    ip,
	}); err != nil {
		return store.Invoice{}, err
	}
	return cancelled, nil
}

func (s *BillingService) ListAdminInvoices(ctx context.Context, query AdminInvoiceQuery) ([]store.AdminInvoice, error) {
	status := strings.ToLower(strings.TrimSpace(query.Status))
	switch status {
	case "", "all", store.InvoiceStatusUnpaid, store.InvoiceStatusPaid, store.InvoiceStatusCancelled, store.InvoiceStatusExpired:
	default:
		return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid status filter")
	}

	invType := strings.ToLower(strings.TrimSpace(query.Type))
	switch invType {
	case "", "all", store.InvoiceTypeRegistration, store.InvoiceTypeRenewal, store.InvoiceTypeUpgrade:
	default:
		return nil, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid type filter")
	}

	return s.store.ListAdminInvoices(ctx, store.AdminInvoiceFilter{
		Status: status,
		Type:   invType,
		Query:  strings.TrimSpace(query.Query),
	})
}

func (s *BillingService) ApproveInvoice(
	ctx context.Context,
	actor store.User,
	invoiceID int64,
	rawNote string,
	ip string,
) (ApproveInvoiceResult, error) {
	if invoiceID <= 0 {
		return ApproveInvoiceResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid invoice id")
	}
	note := strings.TrimSpace(rawNote)
	if len(note) > maxAdminNoteLength {
		return ApproveInvoiceResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "admin_note must be 500 characters or fewer")
	}

	s.lifecycleMu.Lock()
	defer s.lifecycleMu.Unlock()

	inv, err := s.store.GetInvoiceByID(ctx, invoiceID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return ApproveInvoiceResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Invoice not found")
		}
		return ApproveInvoiceResult{}, err
	}
	if inv.Status != store.InvoiceStatusUnpaid {
		return ApproveInvoiceResult{}, newAppError(http.StatusConflict, "INVALID_STATE", "Only unpaid invoices can be approved")
	}

	target, err := s.store.GetUserByID(ctx, inv.UserID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return ApproveInvoiceResult{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Target user not found")
		}
		return ApproveInvoiceResult{}, err
	}
	if target.Role == store.UserRoleAdmin {
		return ApproveInvoiceResult{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Cannot approve invoice for administrator account")
	}
	if target.Status == store.UserStatusSuspended && !target.IsBillingSuspended() {
		return ApproveInvoiceResult{}, newAppError(http.StatusConflict, "ACCOUNT_ADMIN_SUSPENDED", "Account is suspended by an administrator and cannot be activated via billing")
	}

	now := s.now().UTC()
	duration := time.Duration(inv.Months) * billingCycleDaysPerMonth * 24 * time.Hour

	var (
		expiresAt       string
		newPlanID       *int64
		bonusDaysUpdate *int
		sftpEnabled     bool
		unsuspendedUser bool
	)

	switch inv.Type {
	case store.InvoiceTypeRegistration:
		if target.Status != store.UserStatusPending {
			return ApproveInvoiceResult{}, newAppError(http.StatusConflict, "INVALID_STATE", "Registration invoice requires pending account status")
		}
		if target.EmailVerifiedAt == nil {
			return ApproveInvoiceResult{}, newAppError(http.StatusConflict, "EMAIL_NOT_VERIFIED", "User email must be verified before approval")
		}
		if target.Username == "" {
			return ApproveInvoiceResult{}, newAppError(http.StatusConflict, "INVALID_STATE", "User onboarding is incomplete")
		}

		sftpPass, passErr := generateRandomPassword(generatedPasswordLength)
		if passErr != nil {
			return ApproveInvoiceResult{}, passErr
		}
		if err := s.exec.ProvisionUser(ctx, target.Username, sftpPass); err != nil {
			return ApproveInvoiceResult{}, fmt.Errorf("provision user %s: %w", target.Username, err)
		}
		var planOverride *store.Plan
		if target.Plan == nil || target.Plan.ID != inv.PlanID {
			if fetchedPlan, planErr := s.store.GetPlanByID(ctx, inv.PlanID); planErr == nil {
				planOverride = &fetchedPlan
			}
		}
		if err := s.exec.UpdateUserPHPConfig(ctx, target.Username, buildUserPHPConfig(target, planOverride)); err != nil {
			return ApproveInvoiceResult{}, fmt.Errorf("sync php config for user %s: %w", target.Username, err)
		}
		if s.cfg.SFTPEnabled {
			sftpEnabled = true
		}
		expiresAt = now.Add(duration).Format(time.RFC3339)

	case store.InvoiceTypeRenewal:
		if target.Status != store.UserStatusActive && !target.IsBillingSuspended() {
			return ApproveInvoiceResult{}, newAppError(http.StatusConflict, "INVALID_STATE", "Renewal invoice requires active or billing-suspended account")
		}
		if target.IsBillingSuspended() {
			if err := s.exec.UnsuspendUser(ctx, target.Username); err != nil {
				return ApproveInvoiceResult{}, fmt.Errorf("unsuspend user %s: %w", target.Username, err)
			}
			unsuspendedUser = true
		}
		base := now
		if parsed, ok := parseBillingTimestamp(target.ExpiresAt); ok && parsed.After(now) {
			base = parsed
		}
		expiresAt = base.Add(duration).Format(time.RFC3339)

	case store.InvoiceTypeUpgrade:
		if target.Status != store.UserStatusActive {
			return ApproveInvoiceResult{}, newAppError(http.StatusConflict, "INVALID_STATE", "Upgrade invoice requires active account status")
		}
		targetPlan, planErr := s.store.GetPlanByID(ctx, inv.PlanID)
		if planErr != nil {
			if errors.Is(planErr, store.ErrNotFound) {
				return ApproveInvoiceResult{}, newAppError(http.StatusBadRequest, "INVALID_PLAN", "Target upgrade plan was not found")
			}
			return ApproveInvoiceResult{}, planErr
		}
		recomputedBonus := 0
		if target.PlanID != nil && *target.PlanID != targetPlan.ID {
			currentPlan, curErr := s.store.GetPlanByID(ctx, *target.PlanID)
			if curErr != nil && !errors.Is(curErr, store.ErrNotFound) {
				return ApproveInvoiceResult{}, curErr
			}
			if curErr == nil && currentPlan.PriceIDR > 0 && targetPlan.PriceIDR > currentPlan.PriceIDR {
				_, recomputedBonus = calculateUpgradeBonusDays(target.ExpiresAt, now, currentPlan.PriceIDR, targetPlan.PriceIDR)
			}
		}
		bonusDaysUpdate = &recomputedBonus
		planIDCopy := inv.PlanID
		newPlanID = &planIDCopy
		totalDays := inv.Months*billingCycleDaysPerMonth + recomputedBonus
		expiresAt = now.Add(time.Duration(totalDays) * 24 * time.Hour).Format(time.RFC3339)

	default:
		return ApproveInvoiceResult{}, newAppError(http.StatusConflict, "INVALID_STATE", "Unsupported invoice type for manual approval")
	}

	paidAt := now.Format(time.RFC3339)
	updatedInv, updatedUser, err := s.store.ApproveInvoiceTx(ctx, store.ApproveInvoiceParams{
		InvoiceID:  inv.ID,
		UserID:     target.ID,
		NewPlanID:  newPlanID,
		BonusDays:  bonusDaysUpdate,
		ApprovedBy: actor.ID,
		AdminNote:  note,
		PaidAt:     paidAt,
		ExpiresAt:  expiresAt,
	})
	if err != nil {
		if unsuspendedUser {
			rbCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
			if rbErr := s.exec.SuspendUser(rbCtx, target.Username); rbErr != nil {
				slog.Error("failed to roll back unsuspend after ApproveInvoiceTx failure", "user_id", target.ID, "username", target.Username, "invoice_id", inv.ID, "error", rbErr)
			}
			cancel()
		}
		if errors.Is(err, store.ErrInvalidState) {
			return ApproveInvoiceResult{}, newAppError(http.StatusConflict, "INVALID_STATE", "Invoice is no longer unpaid")
		}
		return ApproveInvoiceResult{}, err
	}

	if updatedInv.Type == store.InvoiceTypeUpgrade && updatedUser.Username != "" {
		if syncErr := s.exec.UpdateUserPHPConfig(ctx, updatedUser.Username, buildUserPHPConfig(updatedUser, nil)); syncErr != nil {
			slog.Warn("failed to sync php upload limit after upgrade approval", "user_id", updatedUser.ID, "username", updatedUser.Username, "invoice_id", updatedInv.ID, "error", syncErr)
		}
	}

	actorID := actor.ID
	targetUserID := target.ID
	details := fmt.Sprintf("invoice=%s type=%s months=%d expires_at=%s", updatedInv.InvoiceNumber, updatedInv.Type, updatedInv.Months, expiresAt)
	if updatedInv.Type == store.InvoiceTypeUpgrade {
		details = fmt.Sprintf("invoice=%s type=%s plan_id=%d months=%d bonus_days=%d expires_at=%s", updatedInv.InvoiceNumber, updatedInv.Type, updatedInv.PlanID, updatedInv.Months, updatedInv.BonusDays, expiresAt)
	}
	if err := s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID:  &actorID,
		TargetUserID: &targetUserID,
		Action:       "billing.invoice_approve",
		TargetType:   "invoice",
		TargetID:     strconv.FormatInt(updatedInv.ID, 10),
		Details:      details,
		IPAddress:    ip,
	}); err != nil {
		return ApproveInvoiceResult{}, err
	}

	if s.mailer != nil {
		if inv.Type == store.InvoiceTypeRegistration {
			if err := s.mailer.SendAccountApproved(ctx, updatedUser.Email, updatedUser.Name, updatedUser.Username, updatedInv.PlanName, s.loginURL()); err != nil {
				slog.Warn("failed to send account approved email", "user_id", updatedUser.ID, "error", err)
			}
		}
		if err := s.mailer.SendPaymentConfirmed(
			ctx, updatedUser.Email, updatedUser.Name, updatedInv.InvoiceNumber,
			updatedInv.PlanName, updatedInv.Months, updatedInv.AmountIDR, expiresAt, s.billingURL(),
		); err != nil {
			slog.Warn("failed to send payment confirmed email", "user_id", updatedUser.ID, "invoice", updatedInv.InvoiceNumber, "error", err)
		}
	}

	return ApproveInvoiceResult{
		Invoice:     updatedInv,
		User:        updatedUser,
		SFTPEnabled: sftpEnabled,
	}, nil
}

func (s *BillingService) CancelAdminInvoice(
	ctx context.Context,
	actor store.User,
	invoiceID int64,
	rawNote string,
	ip string,
) (store.Invoice, error) {
	if invoiceID <= 0 {
		return store.Invoice{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Invalid invoice id")
	}
	note := strings.TrimSpace(rawNote)
	if len(note) > maxAdminNoteLength {
		return store.Invoice{}, newAppError(http.StatusBadRequest, "VALIDATION_ERROR", "admin_note must be 500 characters or fewer")
	}

	s.lifecycleMu.Lock()
	defer s.lifecycleMu.Unlock()

	cancelled, err := s.store.CancelAdminInvoice(ctx, invoiceID, note)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return store.Invoice{}, newAppError(http.StatusNotFound, "NOT_FOUND", "Invoice not found")
		}
		if errors.Is(err, store.ErrInvalidState) {
			return store.Invoice{}, newAppError(http.StatusConflict, "INVALID_STATE", "Only unpaid invoices can be cancelled")
		}
		return store.Invoice{}, err
	}

	actorID := actor.ID
	targetUserID := cancelled.UserID
	if err := s.store.InsertAuditLog(ctx, store.AuditLogWrite{
		ActorUserID:  &actorID,
		TargetUserID: &targetUserID,
		Action:       "billing.invoice_cancel",
		TargetType:   "invoice",
		TargetID:     strconv.FormatInt(cancelled.ID, 10),
		Details:      fmt.Sprintf("invoice=%s by=admin", cancelled.InvoiceNumber),
		IPAddress:    ip,
	}); err != nil {
		return store.Invoice{}, err
	}

	return cancelled, nil
}

func (s *BillingService) loginURL() string {
	origin := strings.TrimRight(strings.TrimSpace(s.cfg.AppOrigin), "/")
	if origin == "" {
		return "http://localhost:5173/login"
	}
	return origin + "/login"
}

func (s *BillingService) billingURL() string {
	origin := strings.TrimRight(strings.TrimSpace(s.cfg.AppOrigin), "/")
	if origin == "" {
		return "http://localhost:5173/panel/billing"
	}
	return origin + "/panel/billing"
}
