package finance_test

import (
	"context"
	"testing"

	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func TestDirectSupplierBillPostsExpenseAndSupportsDueDate(t *testing.T) {
	pool := testPool(t)
	ws, user := createTestWorkspace(t, pool, "direct-bill")
	svc := finance.NewService(pool)
	ctx := context.Background()
	supplier, err := svc.CreateCounterparty(ctx, ws, finance.CreateCounterpartyInput{Name: "Utility supplier", PartyType: "supplier"})
	require.NoError(t, err)
	bill, err := svc.CreateSupplierBill(ctx, ws, user, finance.CreateSupplierBillInput{SupplierID: supplier.ID, SupplierInvoiceNumber: "DIRECT-001", BillDate: "2026-11-01", DueDate: "2026-11-05", Amount: "250", Currency: "NGN", BillType: "direct_expense", Description: "Internet service", IdempotencyKey: "direct-bill-one"})
	require.NoError(t, err)
	require.False(t, bill.GoodsReceiptLinked)
	require.Equal(t, "direct_expense", bill.BillType)
	approved, err := svc.ApproveSupplierBill(ctx, ws, user, bill.ID, finance.SupplierBillCommandInput{ExpectedVersion: bill.Version, IdempotencyKey: "direct-bill-approve"})
	require.NoError(t, err)
	require.Equal(t, "approved", approved.Status)
	var debit, credit int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT COALESCE(sum(debit_minor),0), COALESCE(sum(credit_minor),0) FROM ledger_lines ll JOIN ledger_entries le ON le.id=ll.ledger_entry_id WHERE le.workspace_id=$1 AND le.source_type='supplier_bill' AND le.source_id=$2`, ws, bill.ID).Scan(&debit, &credit))
	require.Equal(t, int64(25000), debit)
	require.Equal(t, debit, credit)
}

func TestDirectSupplierBillRecordsPartialExpensePayment(t *testing.T) {
	pool := testPool(t)
	ws, user := createTestWorkspace(t, pool, "part-paid-expense")
	svc := finance.NewService(pool)
	ctx := context.Background()
	supplier, err := svc.CreateCounterparty(ctx, ws, finance.CreateCounterpartyInput{Name: "Repair supplier", PartyType: "supplier"})
	require.NoError(t, err)
	cash, err := svc.CreateAccount(ctx, ws, finance.CreateAccountInput{Name: "Cash", Currency: "NGN", AccountType: "cash", OpeningBalance: 100000})
	require.NoError(t, err)
	bill, err := svc.CreateSupplierBill(ctx, ws, user, finance.CreateSupplierBillInput{
		SupplierID: supplier.ID, SupplierInvoiceNumber: "EXP-PART-1", BillDate: "2026-11-20", Currency: "NGN",
		Amount: "250", BillType: "direct_expense", Description: "Generator repair", Approve: true, IdempotencyKey: "bill-with-part-payment",
		Lines:   []finance.SupplierBillLineInput{{Description: "Generator repair", Quantity: "1", UnitCost: "250"}},
		Payment: &finance.ReceiptPaymentInput{AccountID: cash.ID, PaymentDate: "2026-11-21", Amount: "100"},
	})
	require.NoError(t, err)
	require.Equal(t, "partially_paid", bill.Status)
	require.Equal(t, "25000", bill.TotalMinor)
	require.Equal(t, "15000", bill.OutstandingMinor)
	require.Len(t, bill.Lines, 1)
	for _, search := range []string{"generator", "repair supplier", "exp-part"} {
		rows, _, err := svc.ListSupplierBills(ctx, ws, 10, 0, search)
		require.NoError(t, err)
		require.Len(t, rows, 1)
		require.Equal(t, bill.ID, rows[0].ID)
		require.Equal(t, "Generator repair", *rows[0].Description)
	}
}
