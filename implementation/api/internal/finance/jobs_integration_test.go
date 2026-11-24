package finance_test

import (
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func TestJobs_DepositApplicationCostLinksAndProfit(t *testing.T) {
	pool := testPool(t)
	wsID, userID := createTestWorkspace(t, pool, "jobs-test")
	svc := finance.NewService(pool)
	ctx := context.Background()

	// Create cash/bank account and customer
	acc, err := svc.CreateAccount(ctx, wsID, finance.CreateAccountInput{
		Name:        "Main Bank",
		AccountType: "bank",
		Currency:    "NGN",
	})
	require.NoError(t, err)

	cust, err := svc.CreateCounterparty(ctx, wsID, finance.CreateCounterpartyInput{
		Name:      "Ikoyi Apartment Owner",
		PartyType: "customer",
	})
	require.NoError(t, err)

	// 1. Create a job
	jobDetail, err := svc.CreateJob(ctx, wsID, userID, finance.CreateJobInput{
		Title:          "Kitchen Rewiring",
		CustomerID:     cust.ID,
		StartDate:      "2026-11-15",
		DueDate:        "2026-11-25",
		IdempotencyKey: "job-create-1",
	})
	require.NoError(t, err)
	require.Equal(t, "JOB-0001", jobDetail.Job.JobNumber)
	jobID := jobDetail.Job.ID

	// 2. Record a customer deposit (₦50,000) -> must post to liability, NOT revenue, and balance.
	dep, err := svc.RecordJobDeposit(ctx, wsID, userID, jobID, finance.RecordJobDepositInput{
		AmountMinor:    5000000,
		Currency:       "NGN",
		DepositDate:    "2026-11-15",
		MoneyAccountID: acc.ID,
		Notes:          "50% upfront",
		IdempotencyKey: "job-dep-1",
	})
	require.NoError(t, err)
	require.Equal(t, int64(5000000), dep.AmountMinor)

	var depAssetDebit, depLiabCredit, depRevCredit int64
	rows, err := pool.Query(ctx, `
		SELECT ll.account_class, ll.debit_minor, ll.credit_minor
		FROM ledger_lines ll
		JOIN ledger_entries le ON le.id = ll.ledger_entry_id
		WHERE le.workspace_id = $1 AND le.source_type = 'job_deposit' AND le.source_id = $2
	`, wsID, jobID)
	require.NoError(t, err)
	for rows.Next() {
		var cls string
		var d, c int64
		require.NoError(t, rows.Scan(&cls, &d, &c))
		switch cls {
		case "asset":
			depAssetDebit += d
		case "liability":
			depLiabCredit += c
		case "revenue":
			depRevCredit += c
		}
	}
	rows.Close()
	require.Equal(t, int64(5000000), depAssetDebit)
	require.Equal(t, int64(5000000), depLiabCredit)
	require.Equal(t, int64(0), depRevCredit)

	// 3. Create & finalize an invoice linked to this job:
	// ₦100,000 workmanship + ₦40,000 customer-funded items = ₦140,000 total (₦100,000 business income).
	invDetail, err := svc.CreateInvoice(ctx, wsID, userID, finance.CreateInvoiceInput{
		CustomerID: cust.ID,
		IssueDate:  "2026-11-20",
		DueDate:    "2026-11-30",
		Currency:   "NGN",
		Status:     "finalized",
		JobID:      jobID,
		Items: []finance.InvoiceItemInput{
			{Section: finance.DocumentSectionWorkmanship, Description: "Rewiring labour", Quantity: 1, UnitPriceMinor: 10000000},
			{Section: finance.DocumentSectionCustomerFunded, Description: "Client's cooker unit", Quantity: 1, UnitPriceMinor: 4000000},
		},
	})
	require.NoError(t, err)
	require.Equal(t, int64(14000000), invDetail.Invoice.TotalAmountMinor)

	// 4. Applying more than deposit left fails.
	_, err = svc.ApplyJobDepositToInvoice(ctx, wsID, userID, invDetail.Invoice.ID, finance.ApplyJobDepositInput{
		JobDepositID: dep.ID,
		AmountMinor:  6000000,
	})
	require.ErrorIs(t, err, finance.ErrDepositExceedsRemaining)

	// 5. Applying ₦50,000 reduces liability & AR, updates applied_minor and invoice paid_amount_minor.
	invAfterApply, err := svc.ApplyJobDepositToInvoice(ctx, wsID, userID, invDetail.Invoice.ID, finance.ApplyJobDepositInput{
		JobDepositID: dep.ID,
		AmountMinor:  5000000,
		AppliedDate:  "2026-11-20",
	})
	require.NoError(t, err)
	require.Equal(t, int64(5000000), invAfterApply.Invoice.PaidAmountMinor)
	require.Equal(t, "partially_paid", invAfterApply.Invoice.Status)

	// 6. Create an expense (money_out ₦30,000) and link it to the job.
	expTx, err := svc.CreateTransaction(ctx, wsID, userID, finance.CreateTransactionInput{
		Direction:      "money_out",
		AmountMinor:    3000000,
		Currency:       "NGN",
		EffectiveDate:  "2026-11-18",
		MoneyAccountID: acc.ID,
		Purpose:        "Cables and sockets",
		IdempotencyKey: "job-exp-1",
	})
	require.NoError(t, err)

	router := newJobsPeopleTestRouter(svc, wsID, userID)
	candidates := doJSONRequest(t, router, http.MethodGet, fmt.Sprintf("/api/v1/jobs/%d/cost-candidates?kind=money_transaction&search=Cables", jobID), nil)
	require.Equal(t, http.StatusOK, candidates.Code, candidates.Body.String())
	require.Contains(t, candidates.Body.String(), "Cables and sockets")

	link, err := svc.LinkJobCost(ctx, wsID, userID, jobID, finance.LinkJobCostInput{
		SourceType: "money_transaction",
		SourceID:   expTx.Transaction.ID,
	})
	require.NoError(t, err)
	require.Equal(t, int64(3000000), link.AmountMinor)

	// 7. Retrying the same link returns the original row.
	retry, err := svc.LinkJobCost(ctx, wsID, userID, jobID, finance.LinkJobCostInput{
		SourceType: "money_transaction",
		SourceID:   expTx.Transaction.ID,
	})
	require.NoError(t, err)
	require.Equal(t, link.ID, retry.ID)

	// 8. Job profit = invoiced income (excluding customer_funded: ₦100,000) - linked costs (₦30,000) = ₦70,000.
	finalJob, err := svc.GetServiceJob(ctx, wsID, jobID)
	require.NoError(t, err)
	require.Equal(t, "5000000", finalJob.DepositsReceivedMinor)
	require.Equal(t, "5000000", finalJob.DepositsAppliedMinor)
	require.Equal(t, "0", finalJob.DepositsLeftMinor)
	require.Equal(t, "14000000", finalJob.InvoicedTotalMinor)
	require.Equal(t, "10000000", finalJob.InvoicedIncomeMinor)
	require.Equal(t, "3000000", finalJob.CostsTotalMinor)
	require.Equal(t, "7000000", finalJob.ProfitMinor)
	_, err = svc.UpdateJob(ctx, wsID, jobID, finance.UpdateJobInput{Status: "on_hold"})
	require.NoError(t, err)
	_, err = svc.UpdateJob(ctx, wsID, jobID, finance.UpdateJobInput{Status: "completed"})
	require.NoError(t, err)
	totals := doJSONRequest(t, router, http.MethodGet, "/api/v1/jobs?summary=true", nil)
	require.Equal(t, http.StatusOK, totals.Code, totals.Body.String())
	require.Contains(t, totals.Body.String(), `"profit_minor":"7000000"`)

	purchase, err := svc.CreatePurchase(ctx, wsID, userID, finance.CreatePurchaseInput{
		SupplierName: "Materials supplier", PurchaseDate: "2026-11-18", TotalAmount: "5000", IdempotencyKey: "job-purchase-1",
	})
	require.NoError(t, err)
	purchaseLink, err := svc.LinkJobCost(ctx, wsID, userID, jobID, finance.LinkJobCostInput{SourceType: "purchase", SourceID: purchase.Purchase.ID})
	require.NoError(t, err)
	require.EqualValues(t, 500000, purchaseLink.AmountMinor)
	updated, err := svc.GetServiceJob(ctx, wsID, jobID)
	require.NoError(t, err)
	require.Equal(t, "6500000", updated.ProfitMinor)
	requireLedgerBalanced(t, pool, wsID)

}
