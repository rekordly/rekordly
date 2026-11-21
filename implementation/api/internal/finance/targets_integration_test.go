package finance_test

import (
	"context"
	"testing"

	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func TestBusinessTargetsReadSalesProfitAndCollections(t *testing.T) {
	pool := testPool(t)
	workspaceID, ownerID := createTestWorkspace(t, pool, "targets")
	otherWorkspaceID, _ := createTestWorkspace(t, pool, "targets-other")
	service := finance.NewService(pool)
	ctx := context.Background()
	t.Cleanup(func() {
		for _, statement := range []string{
			"DELETE FROM payment_allocations WHERE workspace_id = $1",
			"DELETE FROM payment_legs WHERE workspace_id = $1",
			"DELETE FROM payments WHERE workspace_id = $1",
			"DELETE FROM sales WHERE workspace_id = $1",
			"DELETE FROM invoice_items WHERE workspace_id = $1",
			"DELETE FROM invoices WHERE workspace_id = $1",
			"DELETE FROM counterparties WHERE workspace_id = $1",
		} {
			_, _ = pool.Exec(ctx, statement, workspaceID)
		}
	})
	account, err := service.CreateAccount(ctx, workspaceID, finance.CreateAccountInput{
		Name: "Bank", AccountType: "bank", Currency: "NGN",
	})
	require.NoError(t, err)
	customer, err := service.CreateCounterparty(ctx, workspaceID, finance.CreateCounterpartyInput{
		Name: "Customer", PartyType: "customer",
	})
	require.NoError(t, err)
	_, err = service.CreateSale(ctx, workspaceID, ownerID, finance.CreateSaleInput{
		CustomerID: &customer.ID, SaleDate: "2024-10-02", TotalAmountMinor: 300000, Currency: "NGN",
		PaymentLegs: []finance.PaymentLegInput{{MoneyAccountID: account.ID, AmountMinor: 300000}},
	})
	require.NoError(t, err)
	_, err = service.CreateInvoice(ctx, workspaceID, ownerID, finance.CreateInvoiceInput{
		CustomerID: customer.ID, IssueDate: "2024-10-03", DueDate: "2024-10-31",
		Currency: "NGN", Status: "finalized", DocumentKind: "invoice",
		Items: []finance.InvoiceItemInput{{Description: "Service", Quantity: 1, UnitPriceMinor: 200000}},
	})
	require.NoError(t, err)
	_, err = service.CreateTransaction(ctx, workspaceID, ownerID, finance.CreateTransactionInput{
		Direction: "money_out", EffectiveDate: "2024-10-04", AmountMinor: 100000,
		MoneyAccountID: account.ID, Currency: "NGN",
	})
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `
		WITH entry AS (
		    INSERT INTO ledger_entries (workspace_id, source_type, source_id, entry_date, currency, currency_exponent)
		    VALUES ($1, 'cogs_sale', 1, '2024-10-02', 'NGN', 2) RETURNING id
		)
		INSERT INTO ledger_lines (workspace_id, ledger_entry_id, account_class, debit_minor, credit_minor)
		SELECT $1, id, 'expense', 50000, 0 FROM entry
		UNION ALL SELECT $1, id, 'asset', 0, 50000 FROM entry
	`, workspaceID)
	require.NoError(t, err)

	start, end := "2024-10-01", "2024-10-31"
	want := map[string]int64{
		"sales": 500000, "gross_profit": 450000, "net_profit": 350000, "collections": 300000, "new_customers": 1,
	}
	for metric, achieved := range want {
		name, amount := metric, int64(1000000)
		if metric == "new_customers" {
			amount = 5
		}
		target, err := service.CreateBusinessTarget(ctx, workspaceID, ownerID, metric+"-target", finance.TargetInput{
			Name: &name, Metric: &metric, StartDate: &start, EndDate: &end, AmountMinor: &amount,
		})
		require.NoError(t, err)
		require.Equal(t, achieved, target.Achieved, metric)
		require.Zero(t, target.DaysLeft)
		_, err = service.UpdateBusinessTarget(ctx, otherWorkspaceID, target.ID, finance.TargetInput{Name: &name})
		require.ErrorIs(t, err, finance.ErrNotFound)
	}
	result, err := service.ListBusinessTargets(ctx, workspaceID, 0)
	require.NoError(t, err)
	require.Len(t, result.Targets, len(want))
	for _, target := range result.Targets {
		require.Equal(t, want[target.Metric], target.Achieved)
	}
	current := result.Targets[0]
	archived, err := service.ArchiveBusinessTarget(ctx, workspaceID, current.ID, current.Version)
	require.NoError(t, err)
	require.Equal(t, "archived", archived.Status)
	_, err = service.ArchiveBusinessTarget(ctx, workspaceID, current.ID, current.Version)
	require.NoError(t, err)
	assertAllLedgersBalanced(t, pool, workspaceID)
}
