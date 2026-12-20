package handler

import (
	"net/http"
	"strconv"

	"hostpanel/internal/middleware"
	"hostpanel/internal/service"

	"github.com/labstack/echo/v4"
)

type BillingHandler struct {
	billing *service.BillingService
}

func NewBillingHandler(billingSvc *service.BillingService) *BillingHandler {
	return &BillingHandler{billing: billingSvc}
}

func (h *BillingHandler) GetPanelBilling(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	res, err := h.billing.GetPanelBilling(c.Request().Context(), user)
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *BillingHandler) CreatePanelInvoice(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.CreateInvoiceInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	inv, err := h.billing.CreatePanelInvoice(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusCreated, map[string]any{"invoice": inv})
}

func (h *BillingHandler) CancelPanelInvoice(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	invoiceID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	inv, err := h.billing.CancelPanelInvoice(c.Request().Context(), user, invoiceID, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"invoice": inv})
}

func (h *BillingHandler) GetPanelUpgradePreview(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	planID, err := strconv.ParseInt(c.QueryParam("plan_id"), 10, 64)
	if err != nil || planID <= 0 {
		return WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "plan_id must be a positive integer")
	}
	months, err := strconv.Atoi(c.QueryParam("months"))
	if err != nil {
		return WriteError(c, http.StatusBadRequest, "VALIDATION_ERROR", "months must be 1, 3, or 6")
	}

	preview, svcErr := h.billing.PreviewPlanUpgrade(c.Request().Context(), user, planID, months)
	if svcErr != nil {
		return HandleServiceError(c, svcErr)
	}
	return WriteData(c, http.StatusOK, preview)
}

func (h *BillingHandler) CreatePanelUpgradeInvoice(c echo.Context) error {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.CreateUpgradeInvoiceInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	inv, err := h.billing.CreateUpgradeInvoice(c.Request().Context(), user, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusCreated, map[string]any{"invoice": inv})
}

func (h *BillingHandler) GetAdminPaymentAccounts(c echo.Context) error {
	accounts, err := h.billing.GetPaymentAccounts(c.Request().Context())
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"accounts": accounts})
}

func (h *BillingHandler) UpdateAdminPaymentAccounts(c echo.Context) error {
	actor, ok := currentActor(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.UpdatePaymentAccountsInput
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	accounts, err := h.billing.UpdatePaymentAccounts(c.Request().Context(), actor, input.Accounts, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"accounts": accounts})
}

func (h *BillingHandler) GetAdminQRIS(c echo.Context) error {
	cfg, err := h.billing.GetQRISConfig(c.Request().Context())
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"qris": cfg})
}

func (h *BillingHandler) UpdateAdminQRIS(c echo.Context) error {
	actor, ok := currentActor(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}

	var input service.QRISConfig
	if err := decodeJSON(c, &input); err != nil {
		return err
	}

	cfg, err := h.billing.UpdateQRISConfig(c.Request().Context(), actor, input, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"qris": cfg})
}

func (h *BillingHandler) ListAdminInvoices(c echo.Context) error {
	invoices, err := h.billing.ListAdminInvoices(c.Request().Context(), service.AdminInvoiceQuery{
		Status: c.QueryParam("status"),
		Type:   c.QueryParam("type"),
		Query:  c.QueryParam("q"),
	})
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, invoices)
}

func (h *BillingHandler) ApproveAdminInvoice(c echo.Context) error {
	actor, ok := currentActor(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	invoiceID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	var input service.InvoiceActionInput
	if err := decodeOptionalJSON(c, &input); err != nil {
		return err
	}

	res, err := h.billing.ApproveInvoice(c.Request().Context(), actor, invoiceID, input.AdminNote, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, res)
}

func (h *BillingHandler) CancelAdminInvoice(c echo.Context) error {
	actor, ok := currentActor(c)
	if !ok {
		return WriteError(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	}
	invoiceID, ok := parseIDParam(c, "id")
	if !ok {
		return nil
	}

	var input service.InvoiceActionInput
	if err := decodeOptionalJSON(c, &input); err != nil {
		return err
	}

	inv, err := h.billing.CancelAdminInvoice(c.Request().Context(), actor, invoiceID, input.AdminNote, middleware.ClientIP(c.Request()))
	if err != nil {
		return HandleServiceError(c, err)
	}
	return WriteData(c, http.StatusOK, map[string]any{"invoice": inv})
}
