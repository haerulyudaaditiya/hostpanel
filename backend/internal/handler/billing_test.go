package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"

	"hostpanel/internal/config"
	"hostpanel/internal/executor"
	"hostpanel/internal/service"
	"hostpanel/internal/store"
)

func decodeResponse(t *testing.T, rec *httptest.ResponseRecorder, dst any) {
	t.Helper()
	if err := json.Unmarshal(rec.Body.Bytes(), dst); err != nil {
		t.Fatalf("unmarshal response (%s): %v", rec.Body.String(), err)
	}
}

var invoiceNumberRe = regexp.MustCompile(`^INV-[0-9]{4}-[1-9][0-9]{4}$`)

func registerWithMonths(t *testing.T, srv *Server, name, email string, planID int64, months int) (store.User, *http.Cookie) {
	t.Helper()
	reg := doAPIRequest(t, srv, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     name,
		"email":    email,
		"password": "Password123!",
	})
	if reg.Code != http.StatusCreated {
		t.Fatalf("register(%s) = %d (%s)", email, reg.Code, reg.Body.String())
	}
	ck := findCookie(reg, "hp_session")
	if ck == nil {
		t.Fatalf("missing session cookie for %s", email)
	}

	payload := map[string]any{"plan_id": planID}
	if months != 0 {
		payload["months"] = months
	}
	onb := doAPIRequest(t, srv, http.MethodPost, "/api/auth/onboarding", payload, ck)
	if onb.Code != http.StatusOK {
		t.Fatalf("onboarding(%s) = %d (%s)", email, onb.Code, onb.Body.String())
	}
	var res struct {
		Data struct {
			User store.User `json:"user"`
		} `json:"data"`
	}
	decodeResponse(t, onb, &res)
	return res.Data.User, ck
}

func TestOnboardingInvoiceAndApprovalFlow(t *testing.T) {
	t.Parallel()
	mailSpy := &captureMailer{}
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute), WithMailer(mailSpy))
	planID := firstPlanID(t, env.store)
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	// Invalid months on onboarding must fail with 400.
	regBad := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/register", map[string]any{
		"name":     "Bad Months",
		"email":    "badmonths@example.test",
		"password": "Password123!",
	})
	if regBad.Code != http.StatusCreated {
		t.Fatalf("register badmonths = %d", regBad.Code)
	}
	badCk := findCookie(regBad, "hp_session")
	onbBad := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/onboarding", map[string]any{
		"plan_id": planID,
		"months":  2,
	}, badCk)
	if onbBad.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid months, got %d (%s)", onbBad.Code, onbBad.Body.String())
	}

	// Onboarding with months=3 creates exact registration invoice.
	u, userCk := registerWithMonths(t, env.server, "Siti", "siti@example.test", planID, 3)
	billingRes := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/billing", nil, userCk)
	if billingRes.Code != http.StatusOK {
		t.Fatalf("GET /api/panel/billing = %d (%s)", billingRes.Code, billingRes.Body.String())
	}
	var pb struct {
		Data service.PanelBillingResponse `json:"data"`
	}
	decodeResponse(t, billingRes, &pb)
	if len(pb.Data.Invoices) != 1 {
		t.Fatalf("expected 1 invoice after onboarding, got %d", len(pb.Data.Invoices))
	}
	inv := pb.Data.Invoices[0]
	if !invoiceNumberRe.MatchString(inv.InvoiceNumber) {
		t.Fatalf("invalid invoice_number %q", inv.InvoiceNumber)
	}
	if inv.Type != store.InvoiceTypeRegistration || inv.Months != 3 || inv.AmountIDR != 60000 || inv.Status != store.InvoiceStatusUnpaid {
		t.Fatalf("unexpected registration invoice: %+v", inv)
	}

	// Approving before email verification fails with 409 EMAIL_NOT_VERIFIED.
	approveUnverified := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", inv.ID), nil, adminCk)
	if approveUnverified.Code != http.StatusConflict {
		t.Fatalf("expected 409 EMAIL_NOT_VERIFIED, got %d (%s)", approveUnverified.Code, approveUnverified.Body.String())
	}
	if !strings.Contains(approveUnverified.Body.String(), "EMAIL_NOT_VERIFIED") {
		t.Fatalf("expected EMAIL_NOT_VERIFIED code, got %s", approveUnverified.Body.String())
	}

	// Verify email, then approve registration invoice.
	if _, err := env.store.MarkEmailVerified(context.Background(), u.ID); err != nil {
		t.Fatalf("MarkEmailVerified() error = %v", err)
	}
	approveOK := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", inv.ID), map[string]any{
		"admin_note": "Transfer BCA OK",
	}, adminCk)
	if approveOK.Code != http.StatusOK {
		t.Fatalf("approve registration invoice = %d (%s)", approveOK.Code, approveOK.Body.String())
	}
	var appData struct {
		Data service.ApproveInvoiceResult `json:"data"`
	}
	decodeResponse(t, approveOK, &appData)
	if appData.Data.Invoice.Status != store.InvoiceStatusPaid || appData.Data.User.Status != store.UserStatusActive {
		t.Fatalf("unexpected approval result: %+v", appData.Data)
	}
	if appData.Data.User.ExpiresAt == nil {
		t.Fatal("expected expires_at to be set after registration approval")
	}
	if appData.Data.SFTPEnabled || appData.Data.SFTPPassword != "" {
		t.Fatalf("expected empty sftp_password when SFTP_ENABLED=false, got enabled=%v pass=%q", appData.Data.SFTPEnabled, appData.Data.SFTPPassword)
	}
	if mailSpy.approvedCount != 1 || mailSpy.paymentConfirmedCount != 1 || mailSpy.lastPaymentInvoice != inv.InvoiceNumber {
		t.Fatalf("unexpected mail counts: approved=%d payment=%d last=%q", mailSpy.approvedCount, mailSpy.paymentConfirmedCount, mailSpy.lastPaymentInvoice)
	}

	// Re-approving an already-paid invoice must fail with 409 INVALID_STATE.
	reapprove := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", inv.ID), nil, adminCk)
	if reapprove.Code != http.StatusConflict {
		t.Fatalf("expected 409 INVALID_STATE on re-approve, got %d (%s)", reapprove.Code, reapprove.Body.String())
	}

	// Audit log recorded billing.invoice_approve.
	logs, _, err := env.store.ListAuditLogsFiltered(context.Background(), store.AuditLogFilter{
		Query:    inv.InvoiceNumber,
		Category: "admin",
		Limit:    10,
	})
	if err != nil || len(logs) == 0 || logs[0].Action != "billing.invoice_approve" {
		t.Fatalf("expected billing.invoice_approve audit log, got %+v err=%v", logs, err)
	}

	// Omitted months defaults to 1, and admin cancel transitions unpaid -> cancelled.
	uDef, ckDef := registerWithMonths(t, env.server, "Default Months", "defmonths@example.test", planID, 0)
	defInvID := listUserUnpaidInvoiceID(t, env.server, ckDef)
	defBilling := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/billing", nil, ckDef)
	var defPB struct {
		Data service.PanelBillingResponse `json:"data"`
	}
	decodeResponse(t, defBilling, &defPB)
	if len(defPB.Data.Invoices) != 1 || defPB.Data.Invoices[0].Months != 1 || defPB.Data.Invoices[0].AmountIDR != 20000 {
		t.Fatalf("expected default months=1 amount=20000, got %+v", defPB.Data.Invoices)
	}
	cancelAdmin := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/cancel", defInvID), map[string]any{
		"admin_note": "Bukti tidak valid",
	}, adminCk)
	if cancelAdmin.Code != http.StatusOK {
		t.Fatalf("admin cancel invoice = %d (%s)", cancelAdmin.Code, cancelAdmin.Body.String())
	}
	var cancelData struct {
		Data struct {
			Invoice store.Invoice `json:"invoice"`
		} `json:"data"`
	}
	decodeResponse(t, cancelAdmin, &cancelData)
	if cancelData.Data.Invoice.Status != store.InvoiceStatusCancelled || cancelData.Data.Invoice.AdminNote != "Bukti tidak valid" {
		t.Fatalf("unexpected cancelled invoice: %+v", cancelData.Data.Invoice)
	}

	// When SFTP_ENABLED=true, approving a registration invoice returns a one-time sftp_password.
	if _, err := env.store.MarkEmailVerified(context.Background(), uDef.ID); err != nil {
		t.Fatalf("verify uDef: %v", err)
	}
	sftpCfg := config.Config{
		AppEnv:             config.EnvDev,
		AppBrandName:       "HostPanel",
		AppOrigin:          "http://localhost:5173",
		BaseDomain:         "example.my.id",
		EnabledPHPVersions: []string{"8.2", "8.3", "8.4"},
		DefaultPHPVersion:  "8.3",
		JWTSecret:          "test-jwt-secret-key-at-least-32-characters-long",
		SFTPEnabled:        true,
		DataDir:            t.TempDir(),
	}
	sftpExec, err := executor.New(sftpCfg)
	if err != nil {
		t.Fatalf("executor.New(sftpCfg): %v", err)
	}
	t.Cleanup(func() {
		if closeErr := sftpExec.Close(); closeErr != nil {
			t.Errorf("close sftpExec: %v", closeErr)
		}
	})
	sftpSrv := NewServer(sftpCfg, env.store, sftpExec, WithRateLimits(50, 50, time.Minute), WithMailer(mailSpy))
	newRegInv := doAPIRequest(t, sftpSrv, http.MethodPost, "/api/panel/billing/invoices", map[string]any{"months": 1}, ckDef)
	if newRegInv.Code != http.StatusCreated {
		t.Fatalf("create registration invoice on sftpSrv = %d (%s)", newRegInv.Code, newRegInv.Body.String())
	}
	var newInvData struct {
		Data struct {
			Invoice store.Invoice `json:"invoice"`
		} `json:"data"`
	}
	decodeResponse(t, newRegInv, &newInvData)
	sftpApprove := doAPIRequest(t, sftpSrv, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", newInvData.Data.Invoice.ID), nil, adminCk)
	if sftpApprove.Code != http.StatusOK {
		t.Fatalf("sftp approve = %d (%s)", sftpApprove.Code, sftpApprove.Body.String())
	}
	var sftpAppData struct {
		Data service.ApproveInvoiceResult `json:"data"`
	}
	decodeResponse(t, sftpApprove, &sftpAppData)
	if !sftpAppData.Data.SFTPEnabled || sftpAppData.Data.SFTPPassword == "" {
		t.Fatalf("expected sftp_enabled=true and non-empty sftp_password, got %+v", sftpAppData.Data)
	}
}

func TestBillingRenewalIDORImpersonationAndPriceTampering(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	userA, ckA := registerWithMonths(t, env.server, "User A", "a@example.test", planID, 1)
	userB, ckB := registerWithMonths(t, env.server, "User B", "b@example.test", planID, 1)
	if _, err := env.store.MarkEmailVerified(context.Background(), userA.ID); err != nil {
		t.Fatalf("verify A: %v", err)
	}
	if _, err := env.store.MarkEmailVerified(context.Background(), userB.ID); err != nil {
		t.Fatalf("verify B: %v", err)
	}

	// Approve User A's registration invoice.
	invA := listUserUnpaidInvoiceID(t, env.server, ckA)
	if res := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", invA), nil, adminCk); res.Code != http.StatusOK {
		t.Fatalf("approve A = %d (%s)", res.Code, res.Body.String())
	}

	// Reject client-supplied amount_idr (anti price tampering via DisallowUnknownFields).
	tamper := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/invoices", map[string]any{
		"months":     6,
		"amount_idr": 1,
	}, ckA)
	if tamper.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 rejecting amount_idr, got %d (%s)", tamper.Code, tamper.Body.String())
	}

	// User A creates a 6-month renewal invoice.
	ren := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/invoices", map[string]any{
		"months": 6,
	}, ckA)
	if ren.Code != http.StatusCreated {
		t.Fatalf("create renewal = %d (%s)", ren.Code, ren.Body.String())
	}
	var renData struct {
		Data struct {
			Invoice store.Invoice `json:"invoice"`
		} `json:"data"`
	}
	decodeResponse(t, ren, &renData)
	if renData.Data.Invoice.Type != store.InvoiceTypeRenewal || renData.Data.Invoice.AmountIDR != 120000 {
		t.Fatalf("unexpected renewal invoice: %+v", renData.Data.Invoice)
	}

	// Second unpaid invoice is blocked with 409 UNPAID_INVOICE_EXISTS.
	dup := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/invoices", map[string]any{"months": 1}, ckA)
	if dup.Code != http.StatusConflict || !strings.Contains(dup.Body.String(), "UNPAID_INVOICE_EXISTS") {
		t.Fatalf("expected 409 UNPAID_INVOICE_EXISTS, got %d (%s)", dup.Code, dup.Body.String())
	}

	// IDOR: User B cannot cancel User A's invoice.
	idorCancel := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/panel/billing/invoices/%d/cancel", renData.Data.Invoice.ID), nil, ckB)
	if idorCancel.Code != http.StatusNotFound {
		t.Fatalf("expected 404 on IDOR cancel, got %d (%s)", idorCancel.Code, idorCancel.Body.String())
	}

	// Impersonation guard: impersonating admin cannot create or cancel client invoices.
	imp := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/users/%d/impersonate", userA.ID), nil, adminCk)
	if imp.Code != http.StatusOK {
		t.Fatalf("impersonate = %d (%s)", imp.Code, imp.Body.String())
	}
	impCk := findCookie(imp, "hp_session")
	impCancel := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/panel/billing/invoices/%d/cancel", renData.Data.Invoice.ID), nil, impCk)
	if impCancel.Code != http.StatusForbidden {
		t.Fatalf("expected 403 during impersonation, got %d (%s)", impCancel.Code, impCancel.Body.String())
	}

	// Approve User A's renewal and verify expires_at extends from previous expires_at (~210 days total).
	beforeApprove, err := env.store.GetUserByID(context.Background(), userA.ID)
	if err != nil || beforeApprove.ExpiresAt == nil {
		t.Fatalf("GetUserByID before renewal = %+v err=%v", beforeApprove, err)
	}
	prevExp, err := time.Parse(time.RFC3339, *beforeApprove.ExpiresAt)
	if err != nil {
		t.Fatalf("parse prev expires_at: %v", err)
	}
	appRen := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", renData.Data.Invoice.ID), nil, adminCk)
	if appRen.Code != http.StatusOK {
		t.Fatalf("approve renewal = %d (%s)", appRen.Code, appRen.Body.String())
	}
	afterApprove, err := env.store.GetUserByID(context.Background(), userA.ID)
	if err != nil || afterApprove.ExpiresAt == nil {
		t.Fatalf("GetUserByID after renewal = %+v err=%v", afterApprove, err)
	}
	nextExp, err := time.Parse(time.RFC3339, *afterApprove.ExpiresAt)
	if err != nil {
		t.Fatalf("parse next expires_at: %v", err)
	}
	wantExp := prevExp.Add(6 * 30 * 24 * time.Hour)
	if !nextExp.Equal(wantExp) {
		t.Fatalf("expires_at = %s, want %s", nextExp, wantExp)
	}
}

func TestSuspendReasonBillingVsAdminIsolation(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	// Setup User Billing and User Admin-Suspended.
	uBill, ckBill := registerWithMonths(t, env.server, "Bill User", "bill@example.test", planID, 1)
	if _, err := env.store.MarkEmailVerified(context.Background(), uBill.ID); err != nil {
		t.Fatalf("verify bill: %v", err)
	}
	invBill := listUserUnpaidInvoiceID(t, env.server, ckBill)
	if res := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", invBill), nil, adminCk); res.Code != http.StatusOK {
		t.Fatalf("approve bill = %d", res.Code)
	}

	// Simulate billing auto-suspend.
	reasonBilling := store.SuspendReasonBilling
	if _, err := env.store.UpdateUserStatusAndReason(context.Background(), uBill.ID, store.UserStatusSuspended, &reasonBilling); err != nil {
		t.Fatalf("set billing suspend: %v", err)
	}

	// Billing-suspended user CAN log in and access /api/panel/billing, but CANNOT access /domains or /files.
	billLogin := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]any{
		"email":    "bill@example.test",
		"password": "Password123!",
	})
	if billLogin.Code != http.StatusOK {
		t.Fatalf("billing-suspended login = %d (%s)", billLogin.Code, billLogin.Body.String())
	}
	billSession := findCookie(billLogin, "hp_session")
	if res := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/billing", nil, billSession); res.Code != http.StatusOK {
		t.Fatalf("billing-suspended GET /api/panel/billing = %d", res.Code)
	}
	if res := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/domains", nil, billSession); res.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on /domains for billing-suspended user, got %d", res.Code)
	}
	if res := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/files", nil, billSession); res.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on /files for billing-suspended user, got %d", res.Code)
	}

	// Create renewal invoice while billing-suspended, then approve -> account becomes active with suspend_reason = nil.
	renRes := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/invoices", map[string]any{"months": 1}, billSession)
	if renRes.Code != http.StatusCreated {
		t.Fatalf("create renewal while billing-suspended = %d (%s)", renRes.Code, renRes.Body.String())
	}
	var renPayload struct {
		Data struct {
			Invoice store.Invoice `json:"invoice"`
		} `json:"data"`
	}
	decodeResponse(t, renRes, &renPayload)

	appRes := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", renPayload.Data.Invoice.ID), nil, adminCk)
	if appRes.Code != http.StatusOK {
		t.Fatalf("approve billing-suspended renewal = %d (%s)", appRes.Code, appRes.Body.String())
	}
	var appData struct {
		Data service.ApproveInvoiceResult `json:"data"`
	}
	decodeResponse(t, appRes, &appData)
	if appData.Data.User.Status != store.UserStatusActive || appData.Data.User.SuspendReason != nil {
		t.Fatalf("expected active user with nil suspend_reason, got %+v", appData.Data.User)
	}

	// Now create an unpaid renewal invoice, then admin suspends the user -> login blocked & invoice approve blocked.
	ren2 := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/invoices", map[string]any{"months": 1}, billSession)
	if ren2.Code != http.StatusCreated {
		t.Fatalf("create ren2 = %d", ren2.Code)
	}
	var ren2Payload struct {
		Data struct {
			Invoice store.Invoice `json:"invoice"`
		} `json:"data"`
	}
	decodeResponse(t, ren2, &ren2Payload)

	suspRes := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/users/%d/suspend", uBill.ID), nil, adminCk)
	if suspRes.Code != http.StatusOK {
		t.Fatalf("admin suspend = %d", suspRes.Code)
	}
	admLogin := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]any{
		"email":    "bill@example.test",
		"password": "Password123!",
	})
	if admLogin.Code != http.StatusForbidden {
		t.Fatalf("expected 403 ACCOUNT_SUSPENDED for admin-suspended login, got %d", admLogin.Code)
	}
	admApp := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", ren2Payload.Data.Invoice.ID), nil, adminCk)
	if admApp.Code != http.StatusConflict || !strings.Contains(admApp.Body.String(), "ACCOUNT_ADMIN_SUSPENDED") {
		t.Fatalf("expected 409 ACCOUNT_ADMIN_SUSPENDED, got %d (%s)", admApp.Code, admApp.Body.String())
	}

	// Legacy NULL suspend_reason must also be blocked on login and invoice approval.
	if _, err := env.store.UpdateUserStatus(context.Background(), uBill.ID, store.UserStatusSuspended); err != nil {
		t.Fatalf("set legacy NULL suspend_reason: %v", err)
	}
	legacyLogin := doAPIRequest(t, env.server, http.MethodPost, "/api/auth/login", map[string]any{
		"email":    "bill@example.test",
		"password": "Password123!",
	})
	if legacyLogin.Code != http.StatusForbidden {
		t.Fatalf("expected 403 ACCOUNT_SUSPENDED for legacy NULL suspend_reason login, got %d", legacyLogin.Code)
	}
	legacyApp := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", ren2Payload.Data.Invoice.ID), nil, adminCk)
	if legacyApp.Code != http.StatusConflict || !strings.Contains(legacyApp.Body.String(), "ACCOUNT_ADMIN_SUSPENDED") {
		t.Fatalf("expected 409 ACCOUNT_ADMIN_SUSPENDED for legacy NULL suspend_reason, got %d (%s)", legacyApp.Code, legacyApp.Body.String())
	}
}

func TestPaymentAccountsCRUDAndPublicPrivacy(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	putRes := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/billing/payment-accounts", map[string]any{
		"accounts": []map[string]string{
			{
				"bank_name":      "BCA",
				"account_number": "1234567890",
				"account_holder": "PT HostPanel",
				"note":           "Transfer Bank",
			},
		},
	}, adminCk)
	if putRes.Code != http.StatusOK {
		t.Fatalf("PUT payment-accounts = %d (%s)", putRes.Code, putRes.Body.String())
	}

	getRes := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/billing/payment-accounts", nil, adminCk)
	if getRes.Code != http.StatusOK || !strings.Contains(getRes.Body.String(), "1234567890") {
		t.Fatalf("GET payment-accounts = %d (%s)", getRes.Code, getRes.Body.String())
	}

	// Reject > 10 accounts or missing fields.
	tooMany := make([]map[string]string, 11)
	for i := range tooMany {
		tooMany[i] = map[string]string{"bank_name": "BCA", "account_number": "123", "account_holder": "A"}
	}
	badPut := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/billing/payment-accounts", map[string]any{"accounts": tooMany}, adminCk)
	if badPut.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for >10 accounts, got %d", badPut.Code)
	}

	// Public endpoints must NEVER expose payment accounts.
	pubStatus := doAPIRequest(t, env.server, http.MethodGet, "/api/public/status", nil)
	if strings.Contains(pubStatus.Body.String(), "1234567890") || strings.Contains(pubStatus.Body.String(), "payment_accounts") {
		t.Fatalf("/api/public/status leaked payment accounts: %s", pubStatus.Body.String())
	}
	pubPlans := doAPIRequest(t, env.server, http.MethodGet, "/api/public/plans", nil)
	if strings.Contains(pubPlans.Body.String(), "1234567890") || strings.Contains(pubPlans.Body.String(), "payment_accounts") {
		t.Fatalf("/api/public/plans leaked payment accounts: %s", pubPlans.Body.String())
	}
}

func listUserUnpaidInvoiceID(t *testing.T, srv *Server, ck *http.Cookie) int64 {
	t.Helper()
	res := doAPIRequest(t, srv, http.MethodGet, "/api/panel/billing", nil, ck)
	if res.Code != http.StatusOK {
		t.Fatalf("GET /api/panel/billing = %d (%s)", res.Code, res.Body.String())
	}
	var pb struct {
		Data service.PanelBillingResponse `json:"data"`
	}
	decodeResponse(t, res, &pb)
	for _, inv := range pb.Data.Invoices {
		if inv.Status == store.InvoiceStatusUnpaid {
			return inv.ID
		}
	}
	t.Fatal("expected an unpaid invoice for user")
	return 0
}
