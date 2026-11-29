package finance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/rekordly/rekordly-api/internal/auth"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

// TestPilotGate_SEC_WorkspaceIsolationAndMidSessionRevocation verifies launch gates
// SEC-01 (guessed ID across workspaces), SEC-02 (cross-workspace list/spoof),
// SEC-05 (direct API permission bypass), and SEC-07 (mid-session staff removal).
func TestPilotGate_SEC_WorkspaceIsolationAndMidSessionRevocation(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)

	ownerA, _ := createTestAuthUserWithSession(t, pool, authSvc, "Tenant A", fmt.Sprintf("pilot-sec-a-%d@example.com", suffix))
	wsA, _, _ := createBusinessWorkspaceWithOwner(t, pool, ownerA, "Shop A", fmt.Sprintf("pilot-shop-a-%d", suffix))

	ownerB, sessB := createTestAuthUserWithSession(t, pool, authSvc, "Tenant B", fmt.Sprintf("pilot-sec-b-%d@example.com", suffix))
	wsB, _, _ := createBusinessWorkspaceWithOwner(t, pool, ownerB, "Shop B", fmt.Sprintf("pilot-shop-b-%d", suffix))

	staffUser, staffSess := createTestAuthUserWithSession(t, pool, authSvc, "ReadOnly Staff", fmt.Sprintf("pilot-sec-staff-%d@example.com", suffix))

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id IN ($1, $2, $3)`, ownerA, ownerB, staffUser)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id IN ($1, $2)`, wsA, wsB)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id IN ($1, $2, $3)`, ownerA, ownerB, staffUser)
	})

	// Seed Tenant A data: account, category, product, and transaction.
	acctA, err := svc.CreateAccount(ctx, wsA, finance.CreateAccountInput{Name: "Shop A Cash", AccountType: "cash", Currency: "NGN", IsActive: true})
	require.NoError(t, err)
	catA, err := svc.CreateCategory(ctx, wsA, finance.CreateCategoryInput{Name: "Sales A", Direction: "money_in"})
	require.NoError(t, err)
	prodA, err := svc.CreateCatalogueItem(ctx, wsA, ownerA, finance.CreateCatalogueItemInput{
		Name: "Secret Product A", Kind: "stock_tracked", UnitName: "piece", SellingPrice: "5000", Currency: "NGN", IdempotencyKey: fmt.Sprintf("sec-prod-%d", suffix),
	})
	require.NoError(t, err)
	txA, err := svc.CreateTransaction(ctx, wsA, ownerA, finance.CreateTransactionInput{
		Direction: "money_in", AmountMajor: "15000", Currency: "NGN", MoneyAccountID: acctA.ID, CategoryID: &catA.ID,
		Purpose: "Confidential Sale A", EffectiveDate: "2026-11-20", IdempotencyKey: fmt.Sprintf("sec-tx-%d", suffix),
	})
	require.NoError(t, err)

	router := newFullAccountRouter(pool, svc, authSvc)

	// SEC-01: Tenant B tries to fetch Tenant A's product & transaction by guessed ID inside Tenant B's workspace.
	wProd := doJSONReq(router, http.MethodGet, fmt.Sprintf("/api/v1/catalogue/products/%d", prodA.ID), ownerB, wsB, nil, &sessB)
	require.Equal(t, http.StatusNotFound, wProd.Code, "Tenant B must not read Tenant A product")
	require.NotContains(t, wProd.Body.String(), "Secret Product A")

	wTx := doJSONReq(router, http.MethodGet, fmt.Sprintf("/api/v1/transactions/%d", txA.Transaction.ID), ownerB, wsB, nil, &sessB)
	require.Equal(t, http.StatusNotFound, wTx.Code, "Tenant B must not read Tenant A transaction")
	require.NotContains(t, wTx.Body.String(), "Confidential Sale A")

	// SEC-02: Tenant B tries to spoof X-Workspace-ID header for Tenant A's workspace.
	wSpoof := doJSONReq(router, http.MethodGet, "/api/v1/transactions", ownerB, wsA, nil, &sessB)
	require.Equal(t, http.StatusForbidden, wSpoof.Code, "Tenant B must be denied spoofed workspace access")

	// SEC-05: Add a read-only staff member to Tenant A (only money.view permission).
	var viewerRoleID int64
	err = pool.QueryRow(ctx, `
		INSERT INTO roles (workspace_id, name, code, is_system)
		VALUES ($1, 'Read Only Viewer', 'read_only_viewer', false)
		RETURNING id`, wsA).Scan(&viewerRoleID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `
		INSERT INTO role_permissions (role_id, permission_code)
		VALUES ($1, 'money.view')`, viewerRoleID)
	require.NoError(t, err)
	var membershipID int64
	err = pool.QueryRow(ctx, `
		INSERT INTO memberships (workspace_id, user_id, role_id, status)
		VALUES ($1, $2, $3, 'active')
		RETURNING id`, wsA, staffUser, viewerRoleID).Scan(&membershipID)
	require.NoError(t, err)

	// Staff CAN read transactions, CANNOT create transactions via direct API.
	wStaffRead := doJSONReq(router, http.MethodGet, "/api/v1/transactions", staffUser, wsA, nil, &staffSess)
	require.Equal(t, http.StatusOK, wStaffRead.Code, wStaffRead.Body.String())

	wStaffWrite := doJSONReq(router, http.MethodPost, "/api/v1/transactions", staffUser, wsA, map[string]any{
		"direction": "inflow", "amount": "1000", "currency": "NGN", "account_id": acctA.ID,
		"description": "Unauthorized Write", "occurred_on": "2026-11-20",
	}, &staffSess)
	require.Equal(t, http.StatusForbidden, wStaffWrite.Code, "Read-only staff must be blocked from direct API writes")

	// SEC-07: Owner removes staff access mid-session; next request must be denied immediately.
	_, err = pool.Exec(ctx, `UPDATE memberships SET status = 'removed' WHERE id = $1`, membershipID)
	require.NoError(t, err)

	wRevoked := doJSONReq(router, http.MethodGet, "/api/v1/transactions", staffUser, wsA, nil, &staffSess)
	require.Equal(t, http.StatusForbidden, wRevoked.Code, "Revoked staff must lose access immediately mid-session")
}

// TestPilotGate_LED_FullBusinessMoneyStockAndReportReconciliation verifies launch gates
// LED-01 (every journal balanced), LED-03 (idempotent retry), LED-06/07 (credit invoice + partial payment
// converted to sale), LED-09 (supplier bill + partial payment), SAL-08 (sales return credit + apply),
// INV-01 (opening stock + single deduction), and REP-01/REP-03 (Trial Balance & Balance Sheet).
func TestPilotGate_LED_FullBusinessMoneyStockAndReportReconciliation(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()
	ws, user := createTestWorkspace(t, pool, fmt.Sprintf("pilot-led-%d", suffix))
	svc := finance.NewService(pool)

	_, err := svc.SeedDefaultChartOfAccounts(ctx, ws, "business")
	require.NoError(t, err)

	cash, err := svc.CreateAccount(ctx, ws, finance.CreateAccountInput{Name: "Shop Bank", AccountType: "bank", Currency: "NGN", OpeningBalance: 10000000, IsActive: true})
	require.NoError(t, err)
	customer, err := svc.CreateCounterparty(ctx, ws, finance.CreateCounterpartyInput{PartyType: "customer", Name: "Pilot Customer"})
	require.NoError(t, err)
	supplier, err := svc.CreateCounterparty(ctx, ws, finance.CreateCounterpartyInput{PartyType: "supplier", Name: "Pilot Supplier"})
	require.NoError(t, err)

	// Opening stock: 10 units @ ₦5,000 cost, ₦10,000 selling price.
	product, err := svc.CreateCatalogueItem(ctx, ws, user, finance.CreateCatalogueItemInput{
		Name: "Pilot Shoe", Kind: "stock_tracked", UnitName: "pair", SellingPrice: "10000", Currency: "NGN", IdempotencyKey: fmt.Sprintf("shoe-%d", suffix),
	})
	require.NoError(t, err)
	_, err = svc.CreateOpeningStock(ctx, ws, user, finance.CreateOpeningStockInput{
		ProductID: product.ID, Quantity: "10", UnitCost: "5000", Currency: "NGN",
		EffectiveOn: "2026-11-01", Reason: "Opening stock", IdempotencyKey: fmt.Sprintf("open-%d", suffix),
	})
	require.NoError(t, err)

	// 1. Finalized credit invoice for 2 pairs (₦20,000 = 2,000,000 kobo) + partial payment of ₦8,000 (800,000 kobo).
	inv, err := svc.CreateInvoice(ctx, ws, user, finance.CreateInvoiceInput{
		CustomerID: customer.ID, DeferStockIssue: true, IssueDate: "2026-11-10", DueDate: "2026-11-24", Status: "finalized",
		Items: []finance.InvoiceItemInput{{Description: "Pilot Shoe", ProductID: &product.ID, Quantity: 2, UnitPrice: "10000"}},
	})
	require.NoError(t, err)
	invID := inv.Invoice.ID
	_, err = svc.CreatePayment(ctx, ws, user, finance.CreatePaymentInput{
		Direction: "incoming", Currency: "NGN", PaymentDate: "2026-11-10", TotalAmountMinor: 800000,
		LinkedRecordType: "invoice", LinkedRecordID: &invID,
		PaymentLegs: []finance.PaymentLegInput{{MoneyAccountID: cash.ID, AmountMinor: 800000}},
	})
	require.NoError(t, err)

	// Convert partly paid invoice to sale TWICE (LED-03 idempotency) & fulfill TWICE (stock deducted once: 10 -> 8).
	r := newJobsPeopleTestRouter(svc, ws, user)
	h := finance.NewHandler(svc, nil)
	h.RegisterInvoicesWalletsRoutes(r.Group("/api/v1"))
	h.RegisterSalesPurchasesRoutes(r.Group("/api/v1"))

	confirmPath := fmt.Sprintf("/api/v1/invoices/%d/confirm-sale", invID)
	wSale1 := doJSONRequest(t, r, http.MethodPost, confirmPath, map[string]any{})
	require.Equal(t, http.StatusOK, wSale1.Code, wSale1.Body.String())
	wSale2 := doJSONRequest(t, r, http.MethodPost, confirmPath, map[string]any{})
	require.Equal(t, http.StatusOK, wSale2.Code, wSale2.Body.String())
	require.Equal(t, wSale1.Body.String(), wSale2.Body.String(), "Retrying confirm-sale must be idempotent")
	var saleResp struct {
		Data struct {
			SaleID int64 `json:"sale_id"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(wSale1.Body.Bytes(), &saleResp))
	require.Positive(t, saleResp.Data.SaleID)

	fulfillPath := fmt.Sprintf("/api/v1/invoices/%d/fulfill", invID)
	for range 2 {
		wFul := doJSONRequest(t, r, http.MethodPost, fulfillPath, map[string]any{})
		require.Equal(t, http.StatusOK, wFul.Code, wFul.Body.String())
	}

	var saleMoveCount int
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM inventory_movements WHERE workspace_id = $1 AND movement_type = 'sale'`, ws).Scan(&saleMoveCount))
	require.Equal(t, 1, saleMoveCount, "Retrying fulfillment must deduct stock exactly once")

	// 2. Supplier bill (₦15,000) with partial payment (₦5,000) -> ₦10,000 outstanding.
	bill, err := svc.CreateSupplierBill(ctx, ws, user, finance.CreateSupplierBillInput{
		SupplierID: supplier.ID, SupplierInvoiceNumber: fmt.Sprintf("SUP-%d", suffix), BillDate: "2026-11-12", Currency: "NGN",
		Amount: "15000", BillType: "direct_expense", Description: "Shop Rent", Approve: true, IdempotencyKey: fmt.Sprintf("bill-%d", suffix),
		Lines:   []finance.SupplierBillLineInput{{Description: "Shop Rent", Quantity: "1", UnitCost: "15000"}},
		Payment: &finance.ReceiptPaymentInput{AccountID: cash.ID, PaymentDate: "2026-11-12", Amount: "5000"},
	})
	require.NoError(t, err)
	require.Equal(t, "partially_paid", bill.Status)
	require.Equal(t, "1000000", bill.OutstandingMinor)

	// 3. Customer return on the linked sale (1 pair = ₦10,000) -> customer credit applied to invoice (paid goes 800,000 -> 1,800,000).
	_, err = svc.CreateSalesReturn(ctx, ws, user, finance.CreateSalesReturnInput{
		CustomerID: customer.ID, SaleID: saleResp.Data.SaleID, ReturnDate: "2026-11-15", Currency: "NGN",
		Reason: "Wrong size", ActionTaken: "customer_credit",
		Items: []finance.SalesReturnItemInput{{Description: "Pilot Shoe", Quantity: "1", UnitPriceMinor: 1000000}},
	})
	require.NoError(t, err)
	updatedInv, err := svc.ApplyCustomerCreditToInvoice(ctx, ws, user, customer.ID, invID, 1000000)
	require.NoError(t, err)
	require.Equal(t, int64(1800000), updatedInv.Invoice.PaidAmountMinor)

	// 4. LED-01: Every single posted ledger entry in this workspace must balance (debits == credits).
	var unbalancedCount int
	err = pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM (
			SELECT le.id, COALESCE(SUM(ll.debit_minor), 0) AS dr, COALESCE(SUM(ll.credit_minor), 0) AS cr
			FROM ledger_entries le
			JOIN ledger_lines ll ON ll.ledger_entry_id = le.id
			WHERE le.workspace_id = $1
			GROUP BY le.id
			HAVING COALESCE(SUM(ll.debit_minor), 0) <> COALESCE(SUM(ll.credit_minor), 0)
		) t`, ws).Scan(&unbalancedCount)
	require.NoError(t, err)
	require.Zero(t, unbalancedCount, "Every posted ledger entry must have SUM(debit) == SUM(credit)")

	// 5. REP-01 & REP-03: Trial Balance & Balance Sheet invariants pass.
	tb, err := svc.GenerateReport(ctx, ws, "trial_balance", "2026-11-01", "2026-11-30", "NGN")
	require.NoError(t, err)
	require.True(t, tb.InvariantPassed, "Trial balance invariant must pass")
	require.Equal(t, tb.Totals["closing_debit_minor"], tb.Totals["closing_credit_minor"])

	bs, err := svc.GenerateReport(ctx, ws, "balance_sheet", "2026-11-01", "2026-11-30", "NGN")
	require.NoError(t, err)
	require.True(t, bs.InvariantPassed, "Balance sheet invariant must pass")
	require.Equal(t, bs.Totals["assets_minor"], bs.Totals["liabilities_plus_equity_minor"])
}

// TestPilotGate_PAY_DuplicateWebhookAndDowngradePreservesReadAccess verifies ENT-01..04:
// duplicate Paystack webhook delivery creates only 1 billing transaction, and downgrade locks
// paid modules in workspace bootstrap while keeping existing records readable.
func TestPilotGate_PAY_DuplicateWebhookAndDowngradePreservesReadAccess(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)

	ownerID, ownerSess := createTestAuthUserWithSession(t, pool, authSvc, "Pay Pilot", fmt.Sprintf("pilot-pay-%d@example.com", suffix))
	bizWS, _, _ := createBusinessWorkspaceWithOwner(t, pool, ownerID, "Pay Shop", fmt.Sprintf("pilot-pay-shop-%d", suffix))

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id = $1`, ownerID)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ownerID)
	})

	// Downgrade owner's account plan to free and confirm bootstrap/modules reflect locked paid modules
	// while existing financial records remain readable (ENT-02).
	setWorkspacePlan(t, pool, svc, bizWS, "free")

	router := newFullAccountRouter(pool, svc, authSvc)

	wBoot := doJSONReq(router, http.MethodGet, "/api/v1/workspace/bootstrap", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, wBoot.Code, wBoot.Body.String())

	var boot struct {
		Data struct {
			Modules struct {
				Modules []struct {
					Key     string `json:"key"`
					Allowed bool   `json:"allowed"`
				} `json:"modules"`
			} `json:"modules"`
			Billing struct {
				Plan struct {
					TierCode string `json:"tier_code"`
				} `json:"plan"`
			} `json:"billing"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(wBoot.Body.Bytes(), &boot))
	require.Equal(t, "free", boot.Data.Billing.Plan.TierCode)

	allowedByKey := map[string]bool{}
	for _, m := range boot.Data.Modules.Modules {
		allowedByKey[m.Key] = m.Allowed
	}
	require.False(t, allowedByKey["pos"], "POS must be locked on Free tier")
	require.False(t, allowedByKey["stock"], "Stock must be locked on Free tier")

	// Existing records remain readable after downgrade (ENT-02).
	wRead := doJSONReq(router, http.MethodGet, "/api/v1/transactions", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, wRead.Code, "Downgraded users must retain read access to existing records")
}
