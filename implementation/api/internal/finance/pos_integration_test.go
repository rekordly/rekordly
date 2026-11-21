package finance_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

type posFixture struct {
	ws, user  int64
	outlet    int64
	productID int64
	cash      int64
	bank      int64
}

// setupPos makes a workspace with a cash and a bank account and 10 bottles of
// oil bought at 60.00 into the main outlet (selling price 100.00).
func setupPos(t *testing.T, pool *pgxpool.Pool, svc *finance.Service, name string) posFixture {
	t.Helper()
	ctx := context.Background()
	ws, user := createTestWorkspace(t, pool, name)
	cash, err := svc.CreateAccount(ctx, ws, finance.CreateAccountInput{Name: "Till cash", AccountType: "cash", Currency: "NGN", IsActive: true})
	require.NoError(t, err)
	bank, err := svc.CreateAccount(ctx, ws, finance.CreateAccountInput{Name: "Bank", AccountType: "bank", Currency: "NGN", IsActive: true})
	require.NoError(t, err)
	product, err := svc.CreateCatalogueItem(ctx, ws, user, finance.CreateCatalogueItemInput{
		Name: "Groundnut oil 5L", Kind: "stock_tracked", UnitName: "bottle", SellingPrice: "100.00", Currency: "NGN", IdempotencyKey: name + "-oil",
	})
	require.NoError(t, err)
	pid := product.ID
	_, err = svc.CreatePurchase(ctx, ws, user, finance.CreatePurchaseInput{
		PurchaseDate: "2026-11-01", Currency: "NGN", IdempotencyKey: name + "-buy",
		Items: []finance.StockLineInput{{ProductID: &pid, Quantity: "10", UnitPrice: "60.00"}},
	})
	require.NoError(t, err)
	var outlet int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM inventory_locations WHERE workspace_id = $1 AND is_default = true`, ws).Scan(&outlet))
	return posFixture{ws: ws, user: user, outlet: outlet, productID: pid, cash: cash.ID, bank: bank.ID}
}

func requireLedgerBalanced(t *testing.T, pool *pgxpool.Pool, ws int64) {
	t.Helper()
	var debit, credit int64
	require.NoError(t, pool.QueryRow(context.Background(), `
		SELECT COALESCE(SUM(debit_minor), 0), COALESCE(SUM(credit_minor), 0) FROM ledger_lines WHERE workspace_id = $1`, ws).Scan(&debit, &credit))
	require.Equal(t, debit, credit, "ledger must balance")
}

func outletStock(t *testing.T, pool *pgxpool.Pool, ws, outlet, productID int64) (string, int64) {
	t.Helper()
	var qty string
	var value int64
	require.NoError(t, pool.QueryRow(context.Background(), `
		SELECT COALESCE(SUM(quantity_on_hand), 0)::numeric(18,4)::text, COALESCE(SUM(value_on_hand_minor), 0)
		FROM inventory_balances WHERE workspace_id = $1 AND location_id = $2 AND product_id = $3`, ws, outlet, productID).Scan(&qty, &value))
	return qty, value
}

func TestPosTillSaleReceiptAndClose(t *testing.T) {
	pool := testPool(t)
	svc := finance.NewService(pool)
	ctx := context.Background()
	f := setupPos(t, pool, svc, "pos-till")

	// Open a till with 50.00 float. Opening again returns the same till.
	session, err := svc.OpenPosSession(ctx, f.ws, f.user, finance.OpenPosSessionInput{OutletID: f.outlet, OpeningFloat: "50.00"})
	require.NoError(t, err)
	require.Equal(t, "open", session.Status)
	require.Equal(t, int64(5000), session.OpeningFloatMinor)
	require.Equal(t, f.cash, session.CashAccountID, "the first cash account is used")
	again, err := svc.OpenPosSession(ctx, f.ws, f.user, finance.OpenPosSessionInput{OutletID: f.outlet, OpeningFloat: "999.00"})
	require.NoError(t, err)
	require.Equal(t, session.ID, again.ID)

	// The catalogue shows the stock at this outlet; a barcode-less SKU search works by name.
	catalogue, err := svc.ListPosCatalogue(ctx, f.ws, finance.PosCatalogueFilter{OutletID: f.outlet, Q: "groundnut"})
	require.NoError(t, err)
	require.Len(t, catalogue.Items, 1)
	require.Len(t, catalogue.Items[0].Variants, 1)
	require.Equal(t, "10", catalogue.Items[0].Variants[0].AvailableQuantity)
	require.Equal(t, int64(10000), catalogue.Items[0].Variants[0].PriceMinor)

	// 3 bottles at 100.00, 20.00 off the order = 280.00.
	// Paid 100.00 by transfer and 200.00 cash given: 180.00 cash kept, 20.00 change.
	sale := finance.CreatePosSaleInput{
		SessionID:      session.ID,
		Lines:          []finance.PosSaleLineInput{{ProductID: f.productID, Quantity: "3"}},
		Discount:       "20.00",
		Payments:       []finance.PosPaymentInput{{Method: "cash", MoneyAccountID: f.cash, Amount: "200.00"}, {Method: "transfer", MoneyAccountID: f.bank, Amount: "100.00"}},
		IdempotencyKey: "pos-till-sale-1",
	}
	result, err := svc.CreatePosSale(ctx, f.ws, f.user, sale)
	require.NoError(t, err)
	require.Equal(t, "pos", result.Sale.Sale.Source)
	require.Equal(t, "paid", result.Sale.Sale.Status)
	require.Equal(t, int64(28000), result.Sale.Sale.TotalAmountMinor)
	require.Equal(t, int64(28000), result.Sale.Sale.PaidAmountMinor)
	var itemsTotal int64
	for _, it := range result.Sale.Items {
		itemsTotal += it.AmountMinor
	}
	require.Equal(t, int64(28000), itemsTotal, "the order discount is spread over the lines")
	r := result.Receipt
	require.Equal(t, "R000001", r.ReceiptNumber)
	require.Equal(t, int64(30000), r.SubtotalMinor)
	require.Equal(t, int64(2000), r.OrderDiscountMinor)
	require.Equal(t, int64(28000), r.TotalMinor)
	require.Equal(t, int64(20000), r.CashTenderedMinor)
	require.Equal(t, int64(2000), r.ChangeDueMinor)
	require.Len(t, r.Payments, 2)
	paid := map[string]int64{}
	for _, p := range r.Payments {
		paid[p.Method] = p.AmountMinor
	}
	require.Equal(t, int64(18000), paid["cash"])
	require.Equal(t, int64(10000), paid["transfer"])

	// Sending the same sale again returns it; nothing is sold twice.
	replay, err := svc.CreatePosSale(ctx, f.ws, f.user, sale)
	require.NoError(t, err)
	require.Equal(t, result.Sale.Sale.ID, replay.Sale.Sale.ID)
	qty, value := outletStock(t, pool, f.ws, f.outlet, f.productID)
	require.Equal(t, "7.0000", qty)
	require.Equal(t, int64(42000), value)

	// Overselling is refused.
	_, err = svc.CreatePosSale(ctx, f.ws, f.user, finance.CreatePosSaleInput{
		SessionID: session.ID, Lines: []finance.PosSaleLineInput{{ProductID: f.productID, Quantity: "8"}},
		Payments: []finance.PosPaymentInput{{Method: "cash", MoneyAccountID: f.cash, Amount: "800.00"}}, IdempotencyKey: "pos-till-oversell",
	})
	require.True(t, errors.Is(err, finance.ErrInsufficientStock))

	// Payments that do not cover the total are refused.
	_, err = svc.CreatePosSale(ctx, f.ws, f.user, finance.CreatePosSaleInput{
		SessionID: session.ID, Lines: []finance.PosSaleLineInput{{ProductID: f.productID, Quantity: "1"}},
		Payments: []finance.PosPaymentInput{{Method: "card", MoneyAccountID: f.bank, Amount: "50.00"}}, IdempotencyKey: "pos-till-short",
	})
	require.ErrorIs(t, err, finance.ErrPosPaymentsShort)

	// The receipt can be fetched again.
	again2, err := svc.GetPosReceipt(ctx, f.ws, result.Sale.Sale.ID)
	require.NoError(t, err)
	require.Equal(t, r.ReceiptNumber, again2.ReceiptNumber)
	require.Equal(t, "Walk-in Customer", again2.CustomerName)
	requireLedgerBalanced(t, pool, f.ws)

	// Expected cash = 50.00 float + 180.00 cash kept.
	summary, err := svc.GetPosSessionSummary(ctx, f.ws, session.ID)
	require.NoError(t, err)
	require.Equal(t, int64(1), summary.SalesCount)
	require.Equal(t, int64(23000), summary.ExpectedCashMinor)

	// Counted 225.00: 5.00 short, posted balanced against the till's cash account.
	closed, err := svc.ClosePosSession(ctx, f.ws, f.user, session.ID, finance.ClosePosSessionInput{CountedCash: "225.00"})
	require.NoError(t, err)
	require.Equal(t, "closed", closed.Session.Status)
	require.Equal(t, int64(23000), *closed.Session.ExpectedCashMinor)
	require.Equal(t, int64(-500), *closed.Session.DifferenceMinor)
	requireLedgerBalanced(t, pool, f.ws)
	var cashBalance int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT current_balance_minor FROM money_accounts WHERE workspace_id = $1 AND id = $2`, f.ws, f.cash).Scan(&cashBalance))
	require.Equal(t, int64(17500), cashBalance)

	// A closed till cannot sell.
	_, err = svc.CreatePosSale(ctx, f.ws, f.user, finance.CreatePosSaleInput{
		SessionID: session.ID, Lines: []finance.PosSaleLineInput{{ProductID: f.productID, Quantity: "1"}},
		Payments: []finance.PosPaymentInput{{Method: "cash", MoneyAccountID: f.cash, Amount: "100.00"}}, IdempotencyKey: "pos-till-after-close",
	})
	require.ErrorIs(t, err, finance.ErrPosSessionClosed)

	// Another workspace cannot see this till or receipt.
	otherWS, _ := createTestWorkspace(t, pool, "pos-till-other")
	_, err = svc.GetPosSessionSummary(ctx, otherWS, session.ID)
	require.ErrorIs(t, err, finance.ErrPosSessionNotFound)
	_, err = svc.GetPosReceipt(ctx, otherWS, result.Sale.Sale.ID)
	require.ErrorIs(t, err, finance.ErrNotFound)
}

func TestReturnFromSaleRestocksAndRefundsThroughTill(t *testing.T) {
	pool := testPool(t)
	svc := finance.NewService(pool)
	ctx := context.Background()
	f := setupPos(t, pool, svc, "pos-return")

	session, err := svc.OpenPosSession(ctx, f.ws, f.user, finance.OpenPosSessionInput{OutletID: f.outlet, OpeningFloat: "0"})
	require.NoError(t, err)
	result, err := svc.CreatePosSale(ctx, f.ws, f.user, finance.CreatePosSaleInput{
		SessionID: session.ID, Lines: []finance.PosSaleLineInput{{ProductID: f.productID, Quantity: "4"}},
		Payments: []finance.PosPaymentInput{{Method: "cash", MoneyAccountID: f.cash, Amount: "400.00"}}, IdempotencyKey: "pos-return-sale",
	})
	require.NoError(t, err)
	saleID := result.Sale.Sale.ID
	saleItemID := result.Sale.Items[0].ID

	returnable, err := svc.GetSaleReturnable(ctx, f.ws, saleID)
	require.NoError(t, err)
	require.Len(t, returnable.Lines, 1)
	require.Equal(t, "4", returnable.Lines[0].ReturnableQuantity)
	require.True(t, returnable.Lines[0].TracksStock)
	require.Equal(t, int64(40000), returnable.RefundableMinor)

	// One bottle comes back, cash refunded from the till.
	ret, err := svc.CreateSalesReturn(ctx, f.ws, f.user, finance.CreateSalesReturnInput{
		SaleID: saleID, ReturnDate: "2026-11-21", Reason: "Leaking bottle", RefundMoneyAccountID: f.cash, RefundMethod: "cash",
		IdempotencyKey: "pos-return-1",
		Items:          []finance.SalesReturnItemInput{{SaleItemID: saleItemID, Description: "Groundnut oil 5L", Quantity: "1", RestockInventory: true}},
	})
	require.NoError(t, err)
	require.Equal(t, int64(10000), ret.SalesReturn.TotalAmountMinor)
	require.Equal(t, "refund", ret.SalesReturn.ActionTaken)
	require.Equal(t, "refunded", ret.SalesReturn.Status)

	// Retrying the same return does not refund twice.
	retry, err := svc.CreateSalesReturn(ctx, f.ws, f.user, finance.CreateSalesReturnInput{
		SaleID: saleID, ReturnDate: "2026-11-21", Reason: "Leaking bottle", RefundMoneyAccountID: f.cash, RefundMethod: "cash",
		IdempotencyKey: "pos-return-1",
		Items:          []finance.SalesReturnItemInput{{SaleItemID: saleItemID, Description: "Groundnut oil 5L", Quantity: "1", RestockInventory: true}},
	})
	require.NoError(t, err)
	require.Equal(t, ret.SalesReturn.ID, retry.SalesReturn.ID)

	// Stock is back at the sale's outlet at the cost it left with (60.00).
	qty, value := outletStock(t, pool, f.ws, f.outlet, f.productID)
	require.Equal(t, "7.0000", qty)
	require.Equal(t, int64(42000), value)

	returnable, err = svc.GetSaleReturnable(ctx, f.ws, saleID)
	require.NoError(t, err)
	require.Equal(t, "3", returnable.Lines[0].ReturnableQuantity)
	require.Equal(t, int64(10000), returnable.RefundedMinor)
	require.Len(t, returnable.Returns, 1)
	require.Equal(t, "cash", returnable.Returns[0].RefundMethod)

	// More than is left cannot come back.
	_, err = svc.CreateSalesReturn(ctx, f.ws, f.user, finance.CreateSalesReturnInput{
		SaleID: saleID, ReturnDate: "2026-11-21", Reason: "Too many", RefundMoneyAccountID: f.cash,
		Items: []finance.SalesReturnItemInput{{SaleItemID: saleItemID, Description: "Groundnut oil 5L", Quantity: "4"}},
	})
	require.Error(t, err)
	require.Contains(t, err.Error(), "only 3")

	// The cash refund counts against the open till.
	summary, err := svc.GetPosSessionSummary(ctx, f.ws, session.ID)
	require.NoError(t, err)
	require.Equal(t, int64(10000), summary.CashRefundsMinor)
	require.Equal(t, int64(30000), summary.ExpectedCashMinor)
	requireLedgerBalanced(t, pool, f.ws)
	var cashBalance int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT current_balance_minor FROM money_accounts WHERE workspace_id = $1 AND id = $2`, f.ws, f.cash).Scan(&cashBalance))
	require.Equal(t, int64(30000), cashBalance)

	// Another workspace cannot read or return against this sale.
	otherWS, otherUser := createTestWorkspace(t, pool, "pos-return-other")
	_, err = svc.GetSaleReturnable(ctx, otherWS, saleID)
	require.ErrorIs(t, err, finance.ErrNotFound)
	_, err = svc.CreateSalesReturn(ctx, otherWS, otherUser, finance.CreateSalesReturnInput{
		SaleID: saleID, ReturnDate: "2026-11-21", Reason: "Not mine", ActionTaken: "refund",
		Items: []finance.SalesReturnItemInput{{SaleItemID: saleItemID, Description: "x", Quantity: "1"}},
	})
	require.ErrorIs(t, err, finance.ErrNotFound)
}

func TestPosCloseZeroCashEmptyTillAndRepeatedClose(t *testing.T) {
	pool := testPool(t)
	svc := finance.NewService(pool)
	ctx := context.Background()
	f := setupPos(t, pool, svc, "pos-zero-close")

	session, err := svc.OpenPosSession(ctx, f.ws, f.user, finance.OpenPosSessionInput{
		OutletID:     f.outlet,
		OpeningFloat: "0",
	})
	require.NoError(t, err)
	require.Equal(t, "open", session.Status)
	require.Equal(t, int64(0), session.OpeningFloatMinor)

	gin.SetMode(gin.TestMode)
	handler := finance.NewHandler(svc, nil)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(finance.ContextWorkspaceKey, finance.WorkspaceContext{
			WorkspaceID: f.ws,
			UserID:      f.user,
			Kind:        "business",
			RoleCode:    "owner",
			Permissions: []string{"sales.view", "sales.create", "money.view", "money.create"},
		})
		c.Next()
	})
	handler.RegisterPosRoutes(r.Group("/api/v1"))

	postClose := func(payload string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(
			http.MethodPost,
			fmt.Sprintf("/api/v1/pos/sessions/%d/close", session.ID),
			bytes.NewBufferString(payload),
		)
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w
	}

	// Missing, negative, and malformed amounts must be rejected and leave the till open.
	for _, bad := range []string{
		`{}`,
		`{"counted_cash":""}`,
		`{"counted_cash":"   "}`,
		`{"counted_cash":"-1"}`,
		`{"counted_cash":"-0.01"}`,
		`{"counted_cash":"-0.00"}`,
		`{"counted_cash":"0.001"}`,
		`{"counted_cash":"1e2"}`,
		`{"counted_cash":"abc"}`,
	} {
		w := postClose(bad)
		require.Equal(t, http.StatusBadRequest, w.Code, "payload %s should fail", bad)
		stillOpen, err := svc.GetPosSessionSummary(ctx, f.ws, session.ID)
		require.NoError(t, err)
		require.Equal(t, "open", stillOpen.Session.Status, "till must stay open after %s", bad)
	}

	// Explicit zero closes the empty till with zero difference and no variance ledger posting.
	w := postClose(`{"counted_cash":"0.00"}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())

	var resp struct {
		Data finance.PosSessionSummary `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
	require.Equal(t, "closed", resp.Data.Session.Status)
	require.Equal(t, int64(0), resp.Data.ExpectedCashMinor)
	require.NotNil(t, resp.Data.Session.CountedCashMinor)
	require.Equal(t, int64(0), *resp.Data.Session.CountedCashMinor)
	require.NotNil(t, resp.Data.Session.DifferenceMinor)
	require.Equal(t, int64(0), *resp.Data.Session.DifferenceMinor)

	var varianceEntries int
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM ledger_entries
		WHERE workspace_id = $1 AND source_type = 'pos_till_variance' AND source_id = $2`,
		f.ws, session.ID).Scan(&varianceEntries))
	require.Equal(t, 0, varianceEntries)

	// Repeated close returns the closed till and creates no duplicate ledger posting.
	w2 := postClose(`{"counted_cash":"0.00"}`)
	require.Equal(t, http.StatusOK, w2.Code, w2.Body.String())

	var resp2 struct {
		Data finance.PosSessionSummary `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w2.Body.Bytes(), &resp2))
	require.Equal(t, "closed", resp2.Data.Session.Status)
	require.NotNil(t, resp2.Data.Session.DifferenceMinor)
	require.Equal(t, int64(0), *resp2.Data.Session.DifferenceMinor)

	require.NoError(t, pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM ledger_entries
		WHERE workspace_id = $1 AND source_type = 'pos_till_variance' AND source_id = $2`,
		f.ws, session.ID).Scan(&varianceEntries))
	require.Equal(t, 0, varianceEntries)
	requireLedgerBalanced(t, pool, f.ws)
}
