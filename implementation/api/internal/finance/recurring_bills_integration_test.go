package finance_test

import (
	"context"
	"testing"
	"time"

	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func TestRecurringBillPaymentsPostOnceAndKeepMonthEnd(t *testing.T) {
	pool, owner, _, otherWorkspace, workspace := createPersonalAndBusinessEnv(t, "subscriptions")
	service := finance.NewService(pool)
	ctx := context.Background()
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM recurring_bill_payments WHERE workspace_id = $1`, workspace)
		_, _ = pool.Exec(ctx, `DELETE FROM recurring_bills WHERE workspace_id = $1`, workspace)
	})

	category, err := service.CreateCategory(ctx, workspace, finance.CreateCategoryInput{
		Name: "Rent", Scope: "business", Direction: "money_out", AccountClass: "expense",
	})
	require.NoError(t, err)
	account, err := service.CreateAccount(ctx, workspace, finance.CreateAccountInput{Name: "Bank", AccountType: "bank", Currency: "NGN", OpeningBalance: 5000000})
	require.NoError(t, err)

	in := finance.RecurringBillInput{
		Name: "Rent", CategoryID: category.ID, Amount: "1000.00", Frequency: "monthly",
		NextDueDate: "2024-01-31", DefaultAccountID: &account.ID,
	}
	bill, err := service.CreateRecurringBill(ctx, workspace, owner, "monthly-rent", in)
	require.NoError(t, err)
	supplier, err := service.CreateCounterparty(ctx, workspace, finance.CreateCounterpartyInput{Name: "Internet provider", PartyType: "supplier"})
	require.NoError(t, err)
	automaticallyCategorized, err := service.CreateRecurringBill(ctx, workspace, owner, "internet-subscription", finance.RecurringBillInput{
		Name: "Internet", PartyID: &supplier.ID, Amount: "1500", Frequency: "monthly", NextDueDate: "2024-02-01",
	})
	require.NoError(t, err)
	require.Equal(t, "Internet provider", automaticallyCategorized.PayeeName.String)
	var categoryName string
	require.NoError(t, pool.QueryRow(ctx, `SELECT name FROM categories WHERE workspace_id = $1 AND id = $2`, workspace, automaticallyCategorized.CategoryID).Scan(&categoryName))
	require.Equal(t, "Software & subscriptions", categoryName)

	_, err = service.GetRecurringBillDetail(ctx, otherWorkspace, bill.ID, 0)
	require.ErrorIs(t, err, finance.ErrNotFound)

	pay := finance.SettleRecurringBillInput{DueDate: "2024-01-31", PaidDate: "2024-01-31", Amount: "1100.00"}
	_, err = service.SettleRecurringBill(ctx, otherWorkspace, owner, bill.ID, "foreign-pay", false, pay)
	require.ErrorIs(t, err, finance.ErrNotFound)
	first, err := service.SettleRecurringBill(ctx, workspace, owner, bill.ID, "pay-rent", false, pay)
	require.NoError(t, err)
	require.True(t, first.MoneyTransactionID.Valid)
	require.True(t, first.LedgerEntryID.Valid)

	record, err := service.GetTransaction(ctx, workspace, first.MoneyTransactionID.Int64)
	require.NoError(t, err)
	require.Equal(t, "money_out", record.Transaction.Direction)
	require.Equal(t, "posted", record.Transaction.Status)
	require.True(t, record.Transaction.CategoryID.Valid)
	require.Equal(t, category.ID, record.Transaction.CategoryID.Int64)
	require.Equal(t, int64(110000), record.Transaction.AmountMinor)
	require.NotNil(t, record.LedgerEntry)
	require.Equal(t, first.LedgerEntryID.Int64, record.LedgerEntry.ID)

	replay, err := service.SettleRecurringBill(ctx, workspace, owner, bill.ID, "pay-rent", false, pay)
	require.NoError(t, err)
	require.Equal(t, first.ID, replay.ID)
	_, err = service.SettleRecurringBill(ctx, workspace, owner, bill.ID, "pay-rent-again", false, pay)
	require.Error(t, err)

	detail, err := service.GetRecurringBillDetail(ctx, workspace, bill.ID, 0)
	require.NoError(t, err)
	require.Equal(t, "2024-02-29", detail.Bill.NextDueDate.Time.Format(time.DateOnly))
	skipped, err := service.SettleRecurringBill(ctx, workspace, owner, bill.ID, "skip-rent", true, finance.SettleRecurringBillInput{DueDate: "2024-02-29"})
	require.NoError(t, err)
	require.Equal(t, "skipped", skipped.Status)
	require.False(t, skipped.MoneyTransactionID.Valid)

	detail, err = service.GetRecurringBillDetail(ctx, workspace, bill.ID, 0)
	require.NoError(t, err)
	require.Equal(t, "2024-03-31", detail.Bill.NextDueDate.Time.Format(time.DateOnly))
	require.Len(t, detail.Payments, 2)
	for i := 0; i < 2; i++ {
		_, err = service.ListRecurringBills(ctx, workspace, 0, 25)
		require.NoError(t, err)
	}
	var count int
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM notifications WHERE workspace_id = $1 AND user_id = $2
		  AND resource_type = 'recurring_bill' AND resource_id = $3
	`, workspace, owner, bill.ID).Scan(&count))
	require.Equal(t, 1, count)
	assertAllLedgersBalanced(t, pool, workspace)
}
