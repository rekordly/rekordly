package finance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func TestConfirmInvoiceSaleSharesPaymentsAndReturns(t *testing.T) {
	pool := testPool(t)
	ws, user := createTestWorkspace(t, pool, "confirm-invoice-sale")
	ctx := context.Background()
	svc := finance.NewService(pool)
	customer, err := svc.CreateCounterparty(ctx, ws, finance.CreateCounterpartyInput{PartyType: "customer", Name: "Buyer"})
	require.NoError(t, err)
	product, err := svc.CreateCatalogueItem(ctx, ws, user, finance.CreateCatalogueItemInput{
		Name: "Book", Kind: "stock_tracked", UnitName: "piece", SellingPrice: "50", Currency: "NGN", IdempotencyKey: "article",
	})
	require.NoError(t, err)
	_, err = svc.CreateOpeningStock(ctx, ws, user, finance.CreateOpeningStockInput{
		ProductID: product.ID, Quantity: "8", UnitCost: "20", Currency: "NGN",
		EffectiveOn: "2026-11-01", Reason: "Opening stock", IdempotencyKey: "opening",
	})
	require.NoError(t, err)
	invoice, err := svc.CreateInvoice(ctx, ws, user, finance.CreateInvoiceInput{
		CustomerID: customer.ID, DeferStockIssue: true, IssueDate: "2026-11-02", DueDate: "2026-11-21", Status: "finalized",
		Items: []finance.InvoiceItemInput{{Description: "Book", ProductID: &product.ID, Quantity: 2, UnitPrice: "50"}},
	})
	require.NoError(t, err)
	account, err := svc.CreateAccount(ctx, ws, finance.CreateAccountInput{Name: "Bank", AccountType: "bank", Currency: "NGN", IsActive: true})
	require.NoError(t, err)
	accountID := account.ID

	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set(finance.ContextWorkspaceKey, finance.WorkspaceContext{WorkspaceID: ws, UserID: user, IsOwner: true, Kind: "business"})
	})
	h := finance.NewHandler(svc, nil)
	h.RegisterInvoicesWalletsRoutes(router.Group("/api/v1"))
	h.RegisterSalesPurchasesRoutes(router.Group("/api/v1"))
	path := fmt.Sprintf("/api/v1/invoices/%d/confirm-sale", invoice.Invoice.ID)

	amount := int64(3000)
	invoiceID := invoice.Invoice.ID
	payment, err := svc.CreatePayment(ctx, ws, user, finance.CreatePaymentInput{
		Direction: "incoming", Currency: "NGN", PaymentDate: "2026-11-02", TotalAmountMinor: amount,
		LinkedRecordType: "invoice", LinkedRecordID: &invoiceID,
		PaymentLegs: []finance.PaymentLegInput{{MoneyAccountID: accountID, AmountMinor: amount}},
	})
	require.NoError(t, err)
	confirm := doJSONRequest(t, router, http.MethodPost, path, map[string]any{})
	require.Equal(t, http.StatusOK, confirm.Code, confirm.Body.String())
	var result struct {
		Data struct {
			SaleID int64 `json:"sale_id"`
		}
	}
	require.NoError(t, json.Unmarshal(confirm.Body.Bytes(), &result))
	saleID := result.Data.SaleID
	require.Positive(t, saleID)
	retry := doJSONRequest(t, router, http.MethodPost, path, map[string]any{})
	require.Equal(t, confirm.Body.String(), retry.Body.String())

	invoiceStatusPath := fmt.Sprintf("/api/v1/invoices/%d", invoiceID)
	saleStatusPath := fmt.Sprintf("/api/v1/sales/%d", saleID)
	assertRecordStatus(t, router, invoiceStatusPath, "invoice", "overdue", "part_paid", "converted_to_sale", "awaiting_delivery")
	assertRecordStatus(t, router, saleStatusPath, "sale", "part_paid", "awaiting_delivery")
	filtered := doJSONRequest(t, router, http.MethodGet, "/api/v1/invoices?status=overdue", nil)
	require.Equal(t, http.StatusOK, filtered.Code, filtered.Body.String())
	require.Contains(t, filtered.Body.String(), `"display_status":"overdue"`)

	sale, err := svc.GetSale(ctx, ws, saleID)
	require.NoError(t, err)
	require.Equal(t, invoiceID, sale.InvoiceID)
	require.Equal(t, amount, sale.Sale.PaidAmountMinor)
	require.Equal(t, payment.Payment.ID, sale.Payments[0].Payment.ID)
	require.Len(t, sale.Items, 1)
	var movements int
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM inventory_movements WHERE workspace_id = $1 AND movement_type = 'sale'`, ws).Scan(&movements))
	require.Zero(t, movements, "confirming a sale must leave unfulfilled stock alone")
	require.True(t, sale.StockPending)
	delivery := fmt.Sprintf("/api/v1/invoices/%d/fulfill", invoiceID)
	for range 2 {
		response := doJSONRequest(t, router, http.MethodPost, delivery, map[string]any{})
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	}
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM inventory_movements WHERE workspace_id = $1 AND movement_type = 'sale'`, ws).Scan(&movements))
	require.Equal(t, 1, movements, "retrying delivery must not move stock again")

	_, err = svc.CreatePayment(ctx, ws, user, finance.CreatePaymentInput{
		Direction: "incoming", Currency: "NGN", PaymentDate: "2026-11-03", TotalAmountMinor: 2000,
		LinkedRecordType: "sale", LinkedRecordID: &saleID,
		PaymentLegs: []finance.PaymentLegInput{{MoneyAccountID: accountID, AmountMinor: 2000}},
	})
	require.NoError(t, err)
	ret, err := svc.CreateSalesReturn(ctx, ws, user, finance.CreateSalesReturnInput{
		SaleID: saleID, ReturnDate: "2026-11-04", Reason: "One book returned", ActionTaken: "refund_later",
		Items: []finance.SalesReturnItemInput{{SaleItemID: sale.Items[0].ID, Quantity: "1", RestockInventory: true}},
	})
	require.NoError(t, err)
	require.Equal(t, invoiceID, ret.SalesReturn.InvoiceID.Int64)
	require.Equal(t, "applied", ret.SalesReturn.Status)
	sale, err = svc.GetSale(ctx, ws, saleID)
	require.NoError(t, err)
	invoice, err = svc.GetInvoice(ctx, ws, invoiceID)
	require.NoError(t, err)
	require.Equal(t, saleID, invoice.SaleID)
	require.Equal(t, invoice.Invoice.PaidAmountMinor, sale.Sale.PaidAmountMinor)
	require.Equal(t, "paid", sale.Sale.Status)
	require.Len(t, invoice.Payments, 2)

	assertRecordStatus(t, router, saleStatusPath, "sale", "paid", "part_returned")

	deferred, err := svc.CreateSalesReturn(ctx, ws, user, finance.CreateSalesReturnInput{
		SaleID: saleID, ReturnDate: "2026-11-05", Reason: "Second book returned damaged", ActionTaken: "refund_later",
		Items: []finance.SalesReturnItemInput{{SaleItemID: sale.Items[0].ID, Quantity: "1"}},
	})
	require.NoError(t, err)
	require.Equal(t, "issued", deferred.SalesReturn.Status)
	for range 2 {
		paid, err := svc.CreateSalesReturn(ctx, ws, user, finance.CreateSalesReturnInput{
			SaleID: saleID, SettleReturnID: deferred.SalesReturn.ID, ReturnDate: "2026-11-06",
			RefundMoneyAccountID: accountID, RefundMethod: "transfer",
		})
		require.NoError(t, err)
		require.Equal(t, "refunded", paid.SalesReturn.Status)
	}
	assertRecordStatus(t, router, saleStatusPath, "sale", "refunded", "returned")
	assertRecordStatus(t, router, invoiceStatusPath, "invoice", "refunded", "returned")
	refunds := doJSONRequest(t, router, http.MethodGet, "/api/v1/sales?status=refunded", nil)
	require.Equal(t, http.StatusOK, refunds.Code, refunds.Body.String())
	require.Contains(t, refunds.Body.String(), `"display_status":"refunded"`)

	returnable, err := svc.GetSaleReturnable(ctx, ws, saleID)
	require.NoError(t, err)
	require.Equal(t, int64(5000), returnable.RefundedMinor)
	require.Zero(t, returnable.RefundableMinor)
	require.Equal(t, "0", returnable.Lines[0].ReturnableQuantity)
	requireLedgerBalanced(t, pool, ws)
}

func TestInvoiceCreditAndDebitShareConfirmedBalance(t *testing.T) {
	pool := testPool(t)
	ws, user := createTestWorkspace(t, pool, "invoice-adjustments")
	ctx := context.Background()
	svc := finance.NewService(pool)
	customer, err := svc.CreateCounterparty(ctx, ws, finance.CreateCounterpartyInput{PartyType: "customer", Name: "Buyer"})
	require.NoError(t, err)
	bank, err := svc.CreateAccount(ctx, ws, finance.CreateAccountInput{Name: "Bank", AccountType: "bank", Currency: "NGN", IsActive: true})
	require.NoError(t, err)
	invoice, err := svc.CreateInvoice(ctx, ws, user, finance.CreateInvoiceInput{
		CustomerID: customer.ID, IssueDate: "2026-11-02", DueDate: "2026-11-21", Status: "finalized",
		Items: []finance.InvoiceItemInput{{Description: "Repairs", Quantity: 1, UnitPrice: "100"}},
	})
	require.NoError(t, err)
	id := invoice.Invoice.ID
	credit, err := svc.CreateSalesReturn(ctx, ws, user, finance.CreateSalesReturnInput{
		InvoiceID: id, AdjustmentAmount: "20", ActionTaken: "customer_credit", Reason: "Part not supplied", ReturnDate: "2026-11-03",
	})
	require.NoError(t, err)
	require.Equal(t, "applied", credit.SalesReturn.Status)

	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set(finance.ContextWorkspaceKey, finance.WorkspaceContext{WorkspaceID: ws, UserID: user, IsOwner: true, Kind: "business"})
	})
	finance.NewHandler(svc, nil).RegisterInvoicesWalletsRoutes(router.Group("/api/v1"))
	request := map[string]any{
		"payment_date":    "2026-11-04",
		"idempotency_key": "first-invoice-payment",
		"payment_legs":    []map[string]any{{"money_account_id": bank.ID, "amount": "80"}},
	}
	for range 2 {
		response := doJSONRequest(t, router, http.MethodPost, fmt.Sprintf("/api/v1/invoices/%d/confirm-sale", id), request)
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	}
	invoice, err = svc.GetInvoice(ctx, ws, id)
	require.NoError(t, err)
	require.Equal(t, "paid", invoice.Invoice.Status)
	require.Len(t, invoice.Payments, 1)
	require.Equal(t, int64(8000), invoice.Payments[0].Payment.TotalAmountMinor)

	refund, err := svc.CreateSalesReturn(ctx, ws, user, finance.CreateSalesReturnInput{
		SaleID: invoice.SaleID, AdjustmentAmount: "5", ActionTaken: "refund", Reason: "Service price adjustment",
		ReturnDate: "2026-11-05", RefundMoneyAccountID: bank.ID, RefundMethod: "transfer",
	})
	require.NoError(t, err)
	require.Equal(t, "refunded", refund.SalesReturn.Status)
	require.Empty(t, refund.Items)
	path := fmt.Sprintf("/api/v1/invoices/%d", id)
	assertRecordStatus(t, router, path, "invoice", "part_refunded", "converted_to_sale")
	note, err := svc.CreateDebitNote(ctx, ws, user, finance.CreateDebitNoteInput{
		InvoiceID: id, IssueDate: "2026-11-06", Reason: "Agreed delivery charge",
		Items: []finance.DebitNoteItemInput{{Description: "Delivery", Quantity: 1, UnitPrice: "10"}},
	})
	require.NoError(t, err)
	sale, err := svc.GetSale(ctx, ws, invoice.SaleID)
	require.NoError(t, err)
	require.Equal(t, int64(1000), sale.Sale.TotalAmountMinor-sale.Sale.PaidAmountMinor)
	require.Equal(t, "partially_paid", sale.Sale.Status)
	assertRecordStatus(t, router, path, "invoice", "overdue", "part_refunded", "has_debit_note")
	_, err = svc.VoidDebitNote(ctx, ws, user, note.DebitNote.ID, "Charge removed")
	require.NoError(t, err)

	returnable, err := svc.GetSaleReturnable(ctx, ws, invoice.SaleID)
	require.NoError(t, err)
	require.Zero(t, returnable.OutstandingMinor)
	require.Equal(t, int64(7500), returnable.RefundableMinor)
	require.Len(t, returnable.Returns, 2)
	requireLedgerBalanced(t, pool, ws)
}

func assertRecordStatus(t *testing.T, router *gin.Engine, path, key, want string, tags ...string) {
	t.Helper()
	response := doJSONRequest(t, router, http.MethodGet, path, nil)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	data := decodeJSONStrict(t, response.Body.Bytes())["data"].(map[string]any)
	if key == "estimate" {
		data = data[key].(map[string]any)
	}
	record := data[key].(map[string]any)
	require.Equal(t, want, record["display_status"])
	for _, tag := range tags {
		require.Contains(t, record["status_tags"], tag)
	}
}
