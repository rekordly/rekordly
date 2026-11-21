package finance_test

import (
	"context"
	"testing"
	"time"

	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func TestBudgetPlanReadsMoneyPurchasesAndSupplierBills(t *testing.T) {
	pool, ownerID, _, otherWorkspaceID, workspaceID := createPersonalAndBusinessEnv(t, "budget-expenses")
	service := finance.NewService(pool)
	ctx := context.Background()
	t.Cleanup(func() {
		for _, statement := range []string{
			"DELETE FROM payment_legs WHERE workspace_id = $1",
			"DELETE FROM payments WHERE workspace_id = $1",
			"DELETE FROM purchases WHERE workspace_id = $1",
			"DELETE FROM supplier_bill_events WHERE workspace_id = $1",
			"DELETE FROM supplier_bill_lines WHERE workspace_id = $1",
			"DELETE FROM supplier_bills WHERE workspace_id = $1",
			"DELETE FROM counterparties WHERE workspace_id = $1",
		} {
			_, _ = pool.Exec(ctx, statement, workspaceID)
		}
	})

	account, err := service.CreateAccount(ctx, workspaceID, finance.CreateAccountInput{
		Name: "Bank", AccountType: "bank", Currency: "NGN", OpeningBalance: 5000000,
	})
	require.NoError(t, err)
	category, err := service.CreateCategory(ctx, workspaceID, finance.CreateCategoryInput{
		Name: "Operating costs", Direction: "money_out", AccountClass: "expense", Scope: "business",
	})
	require.NoError(t, err)
	supplier, err := service.CreateCounterparty(ctx, workspaceID, finance.CreateCounterpartyInput{
		Name: "Supplier", PartyType: "supplier",
	})
	require.NoError(t, err)

	plan, err := service.CreateBudgetPlan(ctx, workspaceID, ownerID, "five-grand-plan", finance.BudgetPlanInput{
		Name: "Operating plan", Period: "monthly", StartDate: "2024-10-01", EndDate: "2024-10-31",
		Lines: []finance.BudgetPlanLineInput{
			{CategoryID: &category.ID, LimitMinor: 250000},
			{IsEverythingElse: true, LimitMinor: 250000},
		},
	})
	require.NoError(t, err)
	_, err = service.GetBudgetPlan(ctx, otherWorkspaceID, plan.ID)
	require.ErrorIs(t, err, finance.ErrNotFound)
	_, err = service.CreateTransaction(ctx, workspaceID, ownerID, finance.CreateTransactionInput{
		Direction: "money_out", MoneyAccountID: account.ID, CategoryID: &category.ID,
		AmountMinor: 120000, EffectiveDate: "2024-10-01", Currency: "NGN",
	})
	require.NoError(t, err)
	_, err = service.CreatePurchase(ctx, workspaceID, ownerID, finance.CreatePurchaseInput{
		PurchaseDate: "2024-10-02", SupplierID: &supplier.ID, CategoryID: &category.ID,
		Currency: "NGN", TotalAmountMinor: 100000,
		PaymentLegs: []finance.PaymentLegInput{{MoneyAccountID: account.ID, AmountMinor: 100000}},
	})
	require.NoError(t, err)
	_, err = service.CreateSupplierBill(ctx, workspaceID, ownerID, finance.CreateSupplierBillInput{
		BillType: "direct_expense", SupplierID: supplier.ID, SupplierInvoiceNumber: "SPEND-1", Currency: "NGN",
		BillDate: "2024-10-03", DueDate: "2024-10-10", Amount: "900.00", Approve: true,
		IdempotencyKey: "budget-supplier-bill",
	})
	require.NoError(t, err)

	plan, err = service.GetBudgetPlan(ctx, workspaceID, plan.ID)
	require.NoError(t, err)
	require.Len(t, plan.Lines, 2)
	require.Equal(t, int64(220000), plan.Lines[0].SpentMinor)
	require.Equal(t, int64(90000), plan.Lines[1].SpentMinor)
	require.Equal(t, int64(310000), plan.SpentMinor)

	day := time.Date(2024, time.October, 4, 0, 0, 0, 0, time.UTC)
	for i := 0; i < 2; i++ {
		hint, err := service.GetBudgetHint(ctx, workspaceID, category.ID, day, 50000)
		require.NoError(t, err)
		require.NotNil(t, hint)
		require.Equal(t, int64(30000), hint.LeftMinor)
		require.Equal(t, int64(-20000), hint.AfterMinor)
		require.True(t, hint.Over)
	}
	var alerts int
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT count(*) FROM budget_alert_events
		WHERE workspace_id = $1 AND budget_id = $2 AND budget_line_id = $3
	`, workspaceID, plan.ID, plan.Lines[0].ID).Scan(&alerts))
	require.Equal(t, 2, alerts)

	status, err := service.GetBudgetStatus(ctx, workspaceID, plan.ID)
	require.NoError(t, err)
	require.Equal(t, int64(310000), status.ActualSpendingMinor)
}

func TestBudgetPlanRepeatsOnceWithCarryOver(t *testing.T) {
	pool, ownerID, _, workspaceID, _ := createPersonalAndBusinessEnv(t, "budget-repeats")
	service := finance.NewService(pool)
	ctx := context.Background()
	now := time.Now().UTC()
	start := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC).AddDate(0, -1, 0)
	end := start.AddDate(0, 1, -1)
	plan, err := service.CreateBudgetPlan(ctx, workspaceID, ownerID, "repeating-plan", finance.BudgetPlanInput{
		Name: "Personal plan", Period: "monthly", StartDate: start.Format(time.DateOnly), EndDate: end.Format(time.DateOnly),
		Repeat: "monthly", CarryOver: true, Lines: []finance.BudgetPlanLineInput{{IsEverythingElse: true, LimitMinor: 100000}},
	})
	require.NoError(t, err)
	for i := 0; i < 2; i++ {
		_, err = service.ListBudgetPlans(ctx, workspaceID, 0)
		require.NoError(t, err)
	}
	var n, limit int64
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT count(*), COALESCE(sum(amount_minor), 0)::bigint
		FROM budgets WHERE workspace_id = $1 AND copied_from_budget_id = $2
	`, workspaceID, plan.ID).Scan(&n, &limit))
	require.Equal(t, int64(1), n)
	require.Equal(t, int64(200000), limit)
}
