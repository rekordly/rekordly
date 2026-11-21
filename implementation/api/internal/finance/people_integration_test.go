package finance_test

import (
	"context"
	"testing"

	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func TestPeople_PayrollContractorsSalaryAndGigs(t *testing.T) {
	pool := testPool(t)
	wsID, userID := createTestWorkspace(t, pool, "people-test")
	svc := finance.NewService(pool)
	ctx := context.Background()

	acc, err := svc.CreateMoneyAccount(ctx, wsID, finance.CreateMoneyAccountInput{
		Name:        "Operating Bank",
		AccountType: "bank",
		Currency:    "NGN",
	})
	require.NoError(t, err)

	// 1. Staff member + bank masking
	staff, err := svc.CreateStaffMember(ctx, wsID, finance.CreateStaffMemberInput{
		FullName:          "Ada Okafor",
		Role:              "Senior Tailor",
		PayType:           "monthly",
		BasePayMinor:      15000000, // ₦150,000
		Currency:          "NGN",
		BankName:          "GTBank",
		BankAccountNumber: "0123456789",
		BankAccountName:   "Ada Okafor",
		IdempotencyKey:    "staff-1",
	})
	require.NoError(t, err)
	require.Equal(t, "••••6789", staff.BankAccountNumberMasked)

	// 2. Pay run with bonus + PAYE + pension -> pays balanced entry:
	// Gross = 150,000 + 20,000 = 170,000; PAYE = 10,000; Pension = 8,000; Net = 152,000.
	run, err := svc.CreatePayRun(ctx, wsID, userID, finance.CreatePayRunInput{
		PeriodStart:    "2026-11-01",
		PeriodEnd:      "2026-11-30",
		PayDate:        "2026-11-28",
		Currency:       "NGN",
		IdempotencyKey: "pr-1",
		Lines: []finance.PayRunLineInput{
			{
				StaffMemberID: staff.ID,
				BasePayMinor:  15000000,
				BonusMinor:    2000000,
				PayeMinor:     1000000,
				PensionMinor:  800000,
			},
		},
	})
	require.NoError(t, err)
	require.Equal(t, int64(17000000), run.PayRun.GrossTotalMinor)
	require.Equal(t, int64(1800000), run.PayRun.DeductionsTotalMinor)
	require.Equal(t, int64(15200000), run.PayRun.NetTotalMinor)

	paidRun, err := svc.PayPayRun(ctx, wsID, userID, run.PayRun.ID, finance.PayPayRunInput{
		MoneyAccountID: acc.ID,
		PayDate:        "2026-11-28",
	})
	require.NoError(t, err)
	require.Equal(t, "paid", paidRun.PayRun.Status)

	// Verify pay run ledger balances: expense debit 170,000 == asset credit 152,000 + liability credit 18,000
	var prExpDeb, prAssetCred, prLiabCred int64
	rows, err := pool.Query(ctx, `
		SELECT ll.account_class, ll.debit_minor, ll.credit_minor
		FROM ledger_lines ll
		JOIN ledger_entries le ON le.id = ll.ledger_entry_id
		WHERE le.workspace_id = $1 AND le.source_type = 'pay_run' AND le.source_id = $2
	`, wsID, paidRun.PayRun.ID)
	require.NoError(t, err)
	for rows.Next() {
		var cls string
		var d, c int64
		require.NoError(t, rows.Scan(&cls, &d, &c))
		switch cls {
		case "expense":
			prExpDeb += d
		case "asset":
			prAssetCred += c
		case "liability":
			prLiabCred += c
		}
	}
	rows.Close()
	require.Equal(t, int64(17000000), prExpDeb)
	require.Equal(t, int64(15200000), prAssetCred)
	require.Equal(t, int64(1800000), prLiabCred)

	// 3. Voiding pay run reverses entry and restores status
	voidedRun, err := svc.VoidPayRun(ctx, wsID, paidRun.PayRun.ID, "Entered wrong bonus")
	require.NoError(t, err)
	require.Equal(t, "voided", voidedRun.PayRun.Status)

	// 4. Contractor payout with WHT and job_id -> posts gross expense, net asset, WHT liability, and links job cost.
	job, err := svc.CreateJob(ctx, wsID, userID, finance.CreateJobInput{
		Title:          "Roof Repair",
		IdempotencyKey: "people-job-1",
	})
	require.NoError(t, err)

	payout, err := svc.CreateContractorPayout(ctx, wsID, userID, finance.CreateContractorPayoutInput{
		PersonName:      "Musa Carpenter",
		WorkDescription: "Roof framing",
		PayoutDate:      "2026-11-20",
		GrossMinor:      5000000, // ₦50,000
		WhtMinor:        250000,  // ₦2,500
		Currency:        "NGN",
		MoneyAccountID:  acc.ID,
		JobID:           job.Job.ID,
		IdempotencyKey:  "cp-1",
	})
	require.NoError(t, err)
	require.Equal(t, int64(4750000), payout.NetMinor)

	jobAfterPayout, err := svc.GetServiceJob(ctx, wsID, job.Job.ID)
	require.NoError(t, err)
	require.Equal(t, "5000000", jobAfterPayout.CostsTotalMinor)

	// 5. Personal salary slip posts NET only (gross ₦500k, tax ₦50k, pension ₦40k -> net ₦410k).
	slip, err := svc.CreateSalarySlip(ctx, wsID, userID, finance.CreateSalarySlipInput{
		EmployerName:   "TechCorp Nigeria",
		PayDate:        "2026-11-25",
		GrossMinor:     50000000,
		TaxMinor:       5000000,
		PensionMinor:   4000000,
		Currency:       "NGN",
		MoneyAccountID: acc.ID,
		IdempotencyKey: "slip-1",
	})
	require.NoError(t, err)
	require.Equal(t, int64(41000000), slip.NetMinor)

	var salDeb, salCred, salExp int64
	rows, err = pool.Query(ctx, `
		SELECT ll.account_class, ll.debit_minor, ll.credit_minor
		FROM ledger_lines ll
		WHERE ll.ledger_entry_id = $1
	`, slip.LedgerEntryID.Int64)
	require.NoError(t, err)
	for rows.Next() {
		var cls string
		var d, c int64
		require.NoError(t, rows.Scan(&cls, &d, &c))
		switch cls {
		case "asset":
			salDeb += d
		case "revenue":
			salCred += c
		case "expense":
			salExp += d
		}
	}
	rows.Close()
	require.Equal(t, int64(41000000), salDeb)
	require.Equal(t, int64(41000000), salCred)
	require.Equal(t, int64(0), salExp) // deductions NOT posted as expenses

	// 6. Personal gig: unpaid gig posts nothing; mark-paid posts net asset + platform fee expense = gross gig income.
	gig, err := svc.CreateGig(ctx, wsID, userID, finance.CreateGigInput{
		ClientName:       "Upwork Client",
		Title:            "Landing page redesign",
		AmountMinor:      10000000, // ₦100,000
		PlatformFeeMinor: 1000000,  // ₦10,000
		Currency:         "NGN",
		Status:           "invoiced",
		IdempotencyKey:   "gig-1",
	})
	require.NoError(t, err)
	require.False(t, gig.LedgerEntryID.Valid)

	paidGig, err := svc.MarkGigPaid(ctx, wsID, userID, gig.ID, finance.MarkGigPaidInput{
		MoneyAccountID: acc.ID,
		PaidDate:       "2026-11-26",
	})
	require.NoError(t, err)
	require.Equal(t, "paid", paidGig.Status)
	require.True(t, paidGig.LedgerEntryID.Valid)

	var gigAsset, gigFee, gigRev int64
	rows, err = pool.Query(ctx, `
		SELECT ll.account_class, ll.debit_minor, ll.credit_minor
		FROM ledger_lines ll
		WHERE ll.ledger_entry_id = $1
	`, paidGig.LedgerEntryID.Int64)
	require.NoError(t, err)
	for rows.Next() {
		var cls string
		var d, c int64
		require.NoError(t, rows.Scan(&cls, &d, &c))
		switch cls {
		case "asset":
			gigAsset += d
		case "expense":
			gigFee += d
		case "revenue":
			gigRev += c
		}
	}
	rows.Close()
	require.Equal(t, int64(9000000), gigAsset)
	require.Equal(t, int64(1000000), gigFee)
	require.Equal(t, int64(10000000), gigRev)
}
