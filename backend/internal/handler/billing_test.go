package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync"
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
	if appData.Data.SFTPEnabled {
		t.Fatalf("expected sftp_enabled=false, got true")
	}
	if strings.Contains(approveOK.Body.String(), "sftp_password") || strings.Contains(approveOK.Body.String(), "initial_sftp_password") {
		t.Fatalf("approve response must not expose sftp_password: %s", approveOK.Body.String())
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
	if !sftpAppData.Data.SFTPEnabled {
		t.Fatalf("expected sftp_enabled=true, got %+v", sftpAppData.Data)
	}
	if strings.Contains(sftpApprove.Body.String(), "sftp_password") || strings.Contains(sftpApprove.Body.String(), "initial_sftp_password") {
		t.Fatalf("billing approve response must never expose sftp_password when SFTP_ENABLED=true: %s", sftpApprove.Body.String())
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

func TestAdminAndPanelQRISFlow(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	baseQRIS := "00020101021126330014ID.CO.QRIS.WWW0111936005230015204549953033605802ID5909HostPanel6007Jakarta6304"
	staticQRIS := baseQRIS + service.ComputeQRISCRC16(baseQRIS)

	u, userCk := registerWithMonths(t, env.server, "Qris User", "qrisuser@example.test", planID, 3)

	// Non-admin must receive 403 on admin QRIS endpoints.
	if res := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/billing/qris", nil, userCk); res.Code != http.StatusForbidden {
		t.Fatalf("non-admin GET /api/admin/billing/qris = %d, want 403", res.Code)
	}
	if res := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/billing/qris", map[string]any{"enabled": false}, userCk); res.Code != http.StatusForbidden {
		t.Fatalf("non-admin PUT /api/admin/billing/qris = %d, want 403", res.Code)
	}

	// Admin GET default QRIS config succeeds.
	getInit := doAPIRequest(t, env.server, http.MethodGet, "/api/admin/billing/qris", nil, adminCk)
	if getInit.Code != http.StatusOK {
		t.Fatalf("GET /api/admin/billing/qris = %d (%s)", getInit.Code, getInit.Body.String())
	}

	// Invalid QRIS payload / bad CRC returns 400 VALIDATION_ERROR.
	badCRC := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/billing/qris", map[string]any{
		"enabled":        true,
		"merchant_name":  "HostPanel Official",
		"static_payload": baseQRIS + "0000",
		"dynamic_amount": true,
		"note":           "Scan pakai e-wallet atau mobile banking",
	}, adminCk)
	if badCRC.Code != http.StatusBadRequest || !strings.Contains(badCRC.Body.String(), "VALIDATION_ERROR") {
		t.Fatalf("expected 400 VALIDATION_ERROR for bad CRC, got %d (%s)", badCRC.Code, badCRC.Body.String())
	}

	// Unknown JSON field must be rejected with 400.
	unknownField := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/billing/qris", map[string]any{
		"enabled":       false,
		"extra_unknown": "nope",
	}, adminCk)
	if unknownField.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for unknown field, got %d", unknownField.Code)
	}

	// Disabled with corrupted payload must still fail validation.
	disabledCorrupt := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/billing/qris", map[string]any{
		"enabled":        false,
		"static_payload": "corrupt-payload",
	}, adminCk)
	if disabledCorrupt.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for disabled corrupt payload, got %d", disabledCorrupt.Code)
	}

	// Admin enables QRIS with valid static payload + dynamic_amount=true.
	saveDyn := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/billing/qris", map[string]any{
		"enabled":        true,
		"merchant_name":  "HostPanel Official",
		"static_payload": staticQRIS,
		"dynamic_amount": true,
		"note":           "Otomatis terisi",
	}, adminCk)
	if saveDyn.Code != http.StatusOK {
		t.Fatalf("PUT /api/admin/billing/qris (dynamic) = %d (%s)", saveDyn.Code, saveDyn.Body.String())
	}

	// Audit log records billing.qris_update without leaking raw static_payload.
	logs, _, err := env.store.ListAuditLogsFiltered(context.Background(), store.AuditLogFilter{
		Query:    "billing.qris_update",
		Category: "admin",
		Limit:    10,
	})
	if err != nil || len(logs) == 0 {
		t.Fatalf("expected billing.qris_update audit log, got %+v err=%v", logs, err)
	}
	if strings.Contains(logs[0].Details, "000201") || strings.Contains(logs[0].Details, staticQRIS) {
		t.Fatalf("audit log details leaked static_payload: %q", logs[0].Details)
	}

	// Pending client with unpaid invoice (3 months * 20000 = 60000) gets dynamic QRIS payload.
	pbPending := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/billing", nil, userCk)
	if pbPending.Code != http.StatusOK {
		t.Fatalf("pending GET /api/panel/billing = %d (%s)", pbPending.Code, pbPending.Body.String())
	}
	var pbData struct {
		Data service.PanelBillingResponse `json:"data"`
	}
	decodeResponse(t, pbPending, &pbData)
	if pbData.Data.QRIS == nil || !pbData.Data.QRIS.Enabled || !pbData.Data.QRIS.DynamicAmount {
		t.Fatalf("expected enabled dynamic QRIS, got %+v", pbData.Data.QRIS)
	}
	if !strings.Contains(pbData.Data.QRIS.Payload, "010212") || !strings.Contains(pbData.Data.QRIS.Payload, "540560000") {
		t.Fatalf("expected dynamic tag 01=12 and tag 54=60000, got %q", pbData.Data.QRIS.Payload)
	}
	if _, err := service.ValidateStaticQRIS(pbData.Data.QRIS.Payload); err != nil {
		t.Fatalf("returned dynamic QRIS payload failed validation: %v", err)
	}

	// Public endpoints must NEVER expose QRIS config or static payload.
	pubStatus := doAPIRequest(t, env.server, http.MethodGet, "/api/public/status", nil)
	if strings.Contains(pubStatus.Body.String(), "qris") || strings.Contains(pubStatus.Body.String(), "000201") {
		t.Fatalf("/api/public/status leaked QRIS: %s", pubStatus.Body.String())
	}
	pubPlans := doAPIRequest(t, env.server, http.MethodGet, "/api/public/plans", nil)
	if strings.Contains(pubPlans.Body.String(), "qris") || strings.Contains(pubPlans.Body.String(), "000201") {
		t.Fatalf("/api/public/plans leaked QRIS: %s", pubPlans.Body.String())
	}

	// Toggle dynamic_amount=false -> static fallback returns exact staticQRIS.
	saveStatic := doAPIRequest(t, env.server, http.MethodPut, "/api/admin/billing/qris", map[string]any{
		"enabled":        true,
		"merchant_name":  "HostPanel Official",
		"static_payload": staticQRIS,
		"dynamic_amount": false,
		"note":           "Masukkan nominal manual",
	}, adminCk)
	if saveStatic.Code != http.StatusOK {
		t.Fatalf("PUT /api/admin/billing/qris (static) = %d", saveStatic.Code)
	}
	pbStatic := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/billing", nil, userCk)
	var pbStaticData struct {
		Data service.PanelBillingResponse `json:"data"`
	}
	decodeResponse(t, pbStatic, &pbStaticData)
	if pbStaticData.Data.QRIS == nil || pbStaticData.Data.QRIS.Payload != staticQRIS {
		t.Fatalf("expected static fallback payload %q, got %+v", staticQRIS, pbStaticData.Data.QRIS)
	}

	// Verify email, approve invoice -> active user with no unpaid invoice gets empty payload "".
	if _, err := env.store.MarkEmailVerified(context.Background(), u.ID); err != nil {
		t.Fatalf("MarkEmailVerified() error = %v", err)
	}
	invID := pbData.Data.Invoices[0].ID
	if res := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", invID), nil, adminCk); res.Code != http.StatusOK {
		t.Fatalf("approve invoice = %d (%s)", res.Code, res.Body.String())
	}

	pbNoUnpaid := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/billing", nil, userCk)
	if pbNoUnpaid.Code != http.StatusOK {
		t.Fatalf("active GET /api/panel/billing = %d", pbNoUnpaid.Code)
	}
	var pbNoUnpaidData struct {
		Data service.PanelBillingResponse `json:"data"`
	}
	decodeResponse(t, pbNoUnpaid, &pbNoUnpaidData)
	if pbNoUnpaidData.Data.QRIS == nil || !pbNoUnpaidData.Data.QRIS.Enabled || pbNoUnpaidData.Data.QRIS.Payload != "" {
		t.Fatalf("expected enabled QRIS with empty payload when no unpaid invoice exists, got %+v", pbNoUnpaidData.Data.QRIS)
	}

	// Create renewal invoice -> active user gets QRIS payload; billing-suspended user gets it too; admin-suspended user gets 403.
	if res := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/invoices", map[string]any{"months": 1}, userCk); res.Code != http.StatusCreated {
		t.Fatalf("create renewal invoice = %d (%s)", res.Code, res.Body.String())
	}
	reasonBilling := store.SuspendReasonBilling
	if _, err := env.store.UpdateUserStatusAndReason(context.Background(), u.ID, store.UserStatusSuspended, &reasonBilling); err != nil {
		t.Fatalf("UpdateUserStatusAndReason(billing) error = %v", err)
	}
	pbBillingSusp := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/billing", nil, userCk)
	if pbBillingSusp.Code != http.StatusOK {
		t.Fatalf("billing-suspended GET /api/panel/billing = %d", pbBillingSusp.Code)
	}
	var pbBillingSuspData struct {
		Data service.PanelBillingResponse `json:"data"`
	}
	decodeResponse(t, pbBillingSusp, &pbBillingSuspData)
	if pbBillingSuspData.Data.QRIS == nil || pbBillingSuspData.Data.QRIS.Payload == "" {
		t.Fatalf("expected QRIS payload for billing-suspended user, got %+v", pbBillingSuspData.Data.QRIS)
	}

	reasonAdmin := store.SuspendReasonAdmin
	if _, err := env.store.UpdateUserStatusAndReason(context.Background(), u.ID, store.UserStatusSuspended, &reasonAdmin); err != nil {
		t.Fatalf("UpdateUserStatusAndReason(admin) error = %v", err)
	}
	if res := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/billing", nil, userCk); res.Code != http.StatusForbidden {
		t.Fatalf("admin-suspended GET /api/panel/billing = %d, want 403", res.Code)
	}
}

func TestPlanUpgradeFlowAndApproval(t *testing.T) {
	t.Parallel()
	mailSpy := &captureMailer{}
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute), WithMailer(mailSpy))
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	plans, err := env.store.ListActivePlans(context.Background())
	if err != nil || len(plans) < 2 {
		t.Fatalf("expected at least 2 seeded plans, got len=%d err=%v", len(plans), err)
	}
	basePlan := plans[0]
	higherPlan := plans[1]
	if higherPlan.PriceIDR <= basePlan.PriceIDR {
		t.Fatalf("expected higherPlan (%d) > basePlan (%d)", higherPlan.PriceIDR, basePlan.PriceIDR)
	}

	// Register, onboard, verify email, and approve initial 1-month registration.
	u, userCk := registerWithMonths(t, env.server, "Upgrade User", "upgrade@example.test", basePlan.ID, 1)
	if _, err := env.store.MarkEmailVerified(context.Background(), u.ID); err != nil {
		t.Fatalf("MarkEmailVerified() error = %v", err)
	}
	regInvID := listUserUnpaidInvoiceID(t, env.server, userCk)
	if res := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", regInvID), nil, adminCk); res.Code != http.StatusOK {
		t.Fatalf("approve registration = %d (%s)", res.Code, res.Body.String())
	}

	// GET /api/panel/billing must include higher-tier upgrade_plans.
	pbRes := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/billing", nil, userCk)
	if pbRes.Code != http.StatusOK {
		t.Fatalf("GET /api/panel/billing = %d", pbRes.Code)
	}
	var pbData struct {
		Data service.PanelBillingResponse `json:"data"`
	}
	decodeResponse(t, pbRes, &pbData)
	if len(pbData.Data.UpgradePlans) == 0 {
		t.Fatal("expected non-empty upgrade_plans for active user")
	}

	// Same-plan or downgrade preview/create must return 400.
	samePrev := doAPIRequest(t, env.server, http.MethodGet, fmt.Sprintf("/api/panel/billing/upgrade-preview?plan_id=%d&months=1", basePlan.ID), nil, userCk)
	if samePrev.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for same-plan upgrade preview, got %d (%s)", samePrev.Code, samePrev.Body.String())
	}

	// Unknown JSON field on POST /api/panel/billing/upgrade must fail with 400.
	unknownUpgrade := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/upgrade", map[string]any{
		"plan_id":    higherPlan.ID,
		"months":     3,
		"bonus_days": 999,
	}, userCk)
	if unknownUpgrade.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for unknown field on upgrade, got %d", unknownUpgrade.Code)
	}

	// Valid upgrade preview returns server-computed amount and bonus_days.
	prevRes := doAPIRequest(t, env.server, http.MethodGet, fmt.Sprintf("/api/panel/billing/upgrade-preview?plan_id=%d&months=3", higherPlan.ID), nil, userCk)
	if prevRes.Code != http.StatusOK {
		t.Fatalf("GET upgrade-preview = %d (%s)", prevRes.Code, prevRes.Body.String())
	}
	var prevData struct {
		Data service.UpgradePreview `json:"data"`
	}
	decodeResponse(t, prevRes, &prevData)
	if prevData.Data.AmountIDR != higherPlan.PriceIDR*3 {
		t.Fatalf("preview amount_idr = %d, want %d", prevData.Data.AmountIDR, higherPlan.PriceIDR*3)
	}
	if prevData.Data.BonusDays <= 0 {
		t.Fatalf("expected positive bonus_days for active subscription, got %d", prevData.Data.BonusDays)
	}

	// Create upgrade invoice.
	createUp := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/upgrade", map[string]any{
		"plan_id": higherPlan.ID,
		"months":  3,
	}, userCk)
	if createUp.Code != http.StatusCreated {
		t.Fatalf("POST /api/panel/billing/upgrade = %d (%s)", createUp.Code, createUp.Body.String())
	}
	var upInvData struct {
		Data struct {
			Invoice store.Invoice `json:"invoice"`
		} `json:"data"`
	}
	decodeResponse(t, createUp, &upInvData)
	upInv := upInvData.Data.Invoice
	if upInv.Type != store.InvoiceTypeUpgrade || upInv.PlanID != higherPlan.ID || upInv.AmountIDR != higherPlan.PriceIDR*3 {
		t.Fatalf("unexpected upgrade invoice: %+v", upInv)
	}

	// Second upgrade while unpaid invoice exists fails with 409 UNPAID_INVOICE_EXISTS.
	dupUp := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/upgrade", map[string]any{
		"plan_id": higherPlan.ID,
		"months":  1,
	}, userCk)
	if dupUp.Code != http.StatusConflict || !strings.Contains(dupUp.Body.String(), "UNPAID_INVOICE_EXISTS") {
		t.Fatalf("expected 409 UNPAID_INVOICE_EXISTS, got %d (%s)", dupUp.Code, dupUp.Body.String())
	}

	// Admin approves upgrade invoice -> user plan_id updated & double-approval rejected.
	appUp := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", upInv.ID), map[string]any{
		"admin_note": "Upgrade OK",
	}, adminCk)
	if appUp.Code != http.StatusOK {
		t.Fatalf("approve upgrade = %d (%s)", appUp.Code, appUp.Body.String())
	}
	var appRes struct {
		Data service.ApproveInvoiceResult `json:"data"`
	}
	decodeResponse(t, appUp, &appRes)
	if appRes.Data.User.PlanID == nil || *appRes.Data.User.PlanID != higherPlan.ID {
		t.Fatalf("expected user plan_id=%d after upgrade approval, got %v", higherPlan.ID, appRes.Data.User.PlanID)
	}
	if mailSpy.paymentConfirmedCount != 2 {
		t.Fatalf("expected 2 payment confirmation emails, got %d", mailSpy.paymentConfirmedCount)
	}

	reApp := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", upInv.ID), nil, adminCk)
	if reApp.Code != http.StatusConflict {
		t.Fatalf("expected 409 on double-approval, got %d", reApp.Code)
	}
}

func TestAutoSuspendLifecycleAndRenewalRecovery(t *testing.T) {
	t.Parallel()
	mailSpy := &captureMailer{}
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute), WithMailer(mailSpy))
	planID := firstPlanID(t, env.store)
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	u, userCk := registerWithMonths(t, env.server, "Sweep User", "sweep@example.test", planID, 1)
	if _, err := env.store.MarkEmailVerified(context.Background(), u.ID); err != nil {
		t.Fatalf("MarkEmailVerified() error = %v", err)
	}
	regInvID := listUserUnpaidInvoiceID(t, env.server, userCk)
	if res := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", regInvID), nil, adminCk); res.Code != http.StatusOK {
		t.Fatalf("approve registration = %d", res.Code)
	}

	// Create and approve an already-expired state by setting expires_at to the past via a dummy paid renewal or direct SQL.
	// Using ApproveInvoiceTx with a past ExpiresAt on a fresh renewal invoice keeps the test within store methods.
	pastExp := time.Now().UTC().Add(-2 * time.Hour).Format(time.RFC3339)
	renInv, err := env.store.CreateInvoice(context.Background(), store.InvoiceCreate{
		InvoiceNumber: "INV-2612-88881",
		UserID:        u.ID,
		PlanID:        planID,
		Type:          store.InvoiceTypeRenewal,
		Months:        1,
		AmountIDR:     20000,
	})
	if err != nil {
		t.Fatalf("CreateInvoice(past) error = %v", err)
	}
	if _, _, err := env.store.ApproveInvoiceTx(context.Background(), store.ApproveInvoiceParams{
		InvoiceID:  renInv.ID,
		UserID:     u.ID,
		ApprovedBy: 1,
		PaidAt:     time.Now().UTC().Add(-30 * 24 * time.Hour).Format(time.RFC3339),
		ExpiresAt:  pastExp,
	}); err != nil {
		t.Fatalf("ApproveInvoiceTx(past) error = %v", err)
	}

	sweepRes, err := env.server.Billing.RunLifecycleSweep(context.Background())
	if err != nil {
		t.Fatalf("RunLifecycleSweep() error = %v", err)
	}
	if sweepRes.UsersSuspended != 1 {
		t.Fatalf("expected UsersSuspended=1, got %+v", sweepRes)
	}

	// Old session cookie is invalidated immediately by token_version bump.
	if res := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/billing", nil, userCk); res.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for stale cookie after auto-suspend, got %d", res.Code)
	}

	// Re-login succeeds; /api/panel/billing returns 200 while /api/panel/domains returns 403.
	freshCk := loginCookie(t, env.server, "sweep@example.test", "Password123!")
	if res := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/billing", nil, freshCk); res.Code != http.StatusOK {
		t.Fatalf("billing-suspended GET /api/panel/billing = %d", res.Code)
	}
	if res := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/domains", nil, freshCk); res.Code != http.StatusForbidden {
		t.Fatalf("billing-suspended GET /api/panel/domains = %d, want 403", res.Code)
	}

	// Create renewal invoice and approve -> user becomes active again and /api/panel/domains returns 200.
	if res := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/invoices", map[string]any{"months": 1}, freshCk); res.Code != http.StatusCreated {
		t.Fatalf("create recovery renewal invoice = %d (%s)", res.Code, res.Body.String())
	}
	recInvID := listUserUnpaidInvoiceID(t, env.server, freshCk)
	if res := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", recInvID), nil, adminCk); res.Code != http.StatusOK {
		t.Fatalf("approve recovery renewal = %d (%s)", res.Code, res.Body.String())
	}
	if res := doAPIRequest(t, env.server, http.MethodGet, "/api/panel/domains", nil, freshCk); res.Code != http.StatusOK {
		t.Fatalf("recovered GET /api/panel/domains = %d, want 200", res.Code)
	}
}

func TestUpgradeBonusDaysRecomputedAtApproval(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")
	plans, err := env.store.ListActivePlans(context.Background())
	if err != nil || len(plans) == 0 {
		t.Fatalf("ListActivePlans() error = %v len=%d", err, len(plans))
	}
	basePlan := plans[0]

	higherPlan, err := env.store.CreatePlan(context.Background(), store.PlanWrite{
		Name:         "Upgrade Target",
		PriceIDR:     basePlan.PriceIDR * 2,
		MaxDomains:   5,
		MaxDatabases: 5,
		DiskQuotaMB:  1024,
		MaxUploadMB:  50,
		IsActive:     true,
	})
	if err != nil {
		t.Fatalf("CreatePlan() error = %v", err)
	}

	// Subcase 1: expires_at passes before approval -> bonus_days recomputed to 0.
	uPast, ckPast := registerWithMonths(t, env.server, "Past Upgrade", "past-up@example.test", basePlan.ID, 1)
	if _, err := env.store.MarkEmailVerified(context.Background(), uPast.ID); err != nil {
		t.Fatalf("MarkEmailVerified() error = %v", err)
	}
	regInvPast := listUserUnpaidInvoiceID(t, env.server, ckPast)
	if res := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", regInvPast), nil, adminCk); res.Code != http.StatusOK {
		t.Fatalf("approve registration past = %d (%s)", res.Code, res.Body.String())
	}

	upPastRes := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/upgrade", map[string]any{
		"plan_id": higherPlan.ID,
		"months":  1,
	}, ckPast)
	if upPastRes.Code != http.StatusCreated {
		t.Fatalf("create upgrade past = %d (%s)", upPastRes.Code, upPastRes.Body.String())
	}
	var upPastPayload struct {
		Data struct {
			Invoice store.Invoice `json:"invoice"`
		} `json:"data"`
	}
	decodeResponse(t, upPastRes, &upPastPayload)
	if upPastPayload.Data.Invoice.BonusDays <= 0 {
		t.Fatalf("expected initial bonus_days > 0, got %d", upPastPayload.Data.Invoice.BonusDays)
	}

	pastExp := time.Now().UTC().Add(-1 * time.Hour).Format(time.RFC3339)
	if _, err := env.store.DB().ExecContext(context.Background(), `UPDATE users SET expires_at = ? WHERE id = ?`, pastExp, uPast.ID); err != nil {
		t.Fatalf("set past expires_at: %v", err)
	}

	beforeApprove := time.Now().UTC()
	appPastRes := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", upPastPayload.Data.Invoice.ID), nil, adminCk)
	if appPastRes.Code != http.StatusOK {
		t.Fatalf("approve upgrade past = %d (%s)", appPastRes.Code, appPastRes.Body.String())
	}
	var appPastPayload struct {
		Data service.ApproveInvoiceResult `json:"data"`
	}
	decodeResponse(t, appPastRes, &appPastPayload)
	if appPastPayload.Data.Invoice.BonusDays != 0 {
		t.Fatalf("expected recomputed bonus_days=0 after expiry passed, got %d", appPastPayload.Data.Invoice.BonusDays)
	}
	persistedPast, err := env.store.GetInvoiceByID(context.Background(), upPastPayload.Data.Invoice.ID)
	if err != nil {
		t.Fatalf("GetInvoiceByID(past): %v", err)
	}
	if persistedPast.BonusDays != 0 {
		t.Fatalf("expected persisted bonus_days=0, got %d", persistedPast.BonusDays)
	}
	if appPastPayload.Data.User.ExpiresAt == nil {
		t.Fatal("expected non-nil expires_at after upgrade approval")
	}
	parsedPastExp, err := time.Parse(time.RFC3339, *appPastPayload.Data.User.ExpiresAt)
	if err != nil {
		t.Fatalf("parse expires_at %q: %v", *appPastPayload.Data.User.ExpiresAt, err)
	}
	expectedMaxPast := beforeApprove.Add(31 * 24 * time.Hour)
	if parsedPastExp.After(expectedMaxPast) {
		t.Fatalf("expected expires_at <= %s (no stale bonus days), got %s", expectedMaxPast, parsedPastExp)
	}

	// Subcase 2: remaining days drop to 4 before approval -> bonus_days recomputed to 2 (4 * 1 / 2).
	uShort, ckShort := registerWithMonths(t, env.server, "Short Upgrade", "short-up@example.test", basePlan.ID, 1)
	if _, err := env.store.MarkEmailVerified(context.Background(), uShort.ID); err != nil {
		t.Fatalf("MarkEmailVerified() error = %v", err)
	}
	regInvShort := listUserUnpaidInvoiceID(t, env.server, ckShort)
	if res := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", regInvShort), nil, adminCk); res.Code != http.StatusOK {
		t.Fatalf("approve registration short = %d (%s)", res.Code, res.Body.String())
	}

	upShortRes := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/upgrade", map[string]any{
		"plan_id": higherPlan.ID,
		"months":  1,
	}, ckShort)
	if upShortRes.Code != http.StatusCreated {
		t.Fatalf("create upgrade short = %d (%s)", upShortRes.Code, upShortRes.Body.String())
	}
	var upShortPayload struct {
		Data struct {
			Invoice store.Invoice `json:"invoice"`
		} `json:"data"`
	}
	decodeResponse(t, upShortRes, &upShortPayload)
	if upShortPayload.Data.Invoice.BonusDays <= 2 {
		t.Fatalf("expected initial bonus_days > 2, got %d", upShortPayload.Data.Invoice.BonusDays)
	}

	shortExp := time.Now().UTC().Add(4*24*time.Hour + time.Hour).Format(time.RFC3339)
	if _, err := env.store.DB().ExecContext(context.Background(), `UPDATE users SET expires_at = ? WHERE id = ?`, shortExp, uShort.ID); err != nil {
		t.Fatalf("set short expires_at: %v", err)
	}

	appShortRes := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", upShortPayload.Data.Invoice.ID), nil, adminCk)
	if appShortRes.Code != http.StatusOK {
		t.Fatalf("approve upgrade short = %d (%s)", appShortRes.Code, appShortRes.Body.String())
	}
	var appShortPayload struct {
		Data service.ApproveInvoiceResult `json:"data"`
	}
	decodeResponse(t, appShortRes, &appShortPayload)
	if appShortPayload.Data.Invoice.BonusDays != 2 {
		t.Fatalf("expected recomputed bonus_days=2, got %d", appShortPayload.Data.Invoice.BonusDays)
	}
}

func TestPanelBillingMutationRateLimit(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	u, userCk := registerWithMonths(t, env.server, "Rate Limit User", "billing-rl@example.test", planID, 1)
	if _, err := env.store.MarkEmailVerified(context.Background(), u.ID); err != nil {
		t.Fatalf("MarkEmailVerified() error = %v", err)
	}
	regInvID := listUserUnpaidInvoiceID(t, env.server, userCk)
	if res := doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", regInvID), nil, adminCk); res.Code != http.StatusOK {
		t.Fatalf("approve registration = %d", res.Code)
	}

	for i := range 15 {
		rec := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/invoices", map[string]any{"months": 99}, userCk)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("request #%d = %d (%s), want 400", i+1, rec.Code, rec.Body.String())
		}
	}

	blocked := doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/invoices", map[string]any{"months": 99}, userCk)
	if blocked.Code != http.StatusTooManyRequests || decodeErrorCode(t, blocked) != "RATE_LIMITED" {
		t.Fatalf("16th billing mutation = %d (%s), want 429 RATE_LIMITED", blocked.Code, blocked.Body.String())
	}
}

func TestLifecycleConcurrencyNoDeadlock(t *testing.T) {
	t.Parallel()
	env := newTestEnv(t, false, WithRateLimits(50, 50, time.Minute))
	planID := firstPlanID(t, env.store)
	adminCk := loginCookie(t, env.server, "admin@example.my.id", "AdminPassword123!")

	u, userCk := registerWithMonths(t, env.server, "Race User", "race@example.test", planID, 1)
	if _, err := env.store.MarkEmailVerified(context.Background(), u.ID); err != nil {
		t.Fatalf("MarkEmailVerified() error = %v", err)
	}
	regInvID := listUserUnpaidInvoiceID(t, env.server, userCk)

	var wg sync.WaitGroup
	wg.Add(5)
	go func() {
		defer wg.Done()
		_ = doAPIRequest(t, env.server, http.MethodPost, "/api/panel/billing/invoices", map[string]any{"months": 1}, userCk)
	}()
	go func() {
		defer wg.Done()
		_ = doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/panel/billing/invoices/%d/cancel", regInvID), nil, userCk)
	}()
	go func() {
		defer wg.Done()
		_ = doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/billing/invoices/%d/approve", regInvID), nil, adminCk)
	}()
	go func() {
		defer wg.Done()
		_ = doAPIRequest(t, env.server, http.MethodPost, fmt.Sprintf("/api/admin/users/%d/approve", u.ID), nil, adminCk)
	}()
	go func() {
		defer wg.Done()
		if _, err := env.server.Billing.RunLifecycleSweep(context.Background()); err != nil {
			t.Errorf("RunLifecycleSweep() error = %v", err)
		}
	}()

	done := make(chan struct{})
	go func() {
		wg.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("lifecycle concurrency test timed out (possible deadlock)")
	}
}
