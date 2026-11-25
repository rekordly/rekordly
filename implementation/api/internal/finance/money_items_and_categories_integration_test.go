package finance_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func TestCategoriesRefactorItemizedTransactionsAndUnifiedActivity(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	var ownerID, personalWS, businessWS int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO users (display_name) VALUES ($1) RETURNING id`, fmt.Sprintf("catref-u-%d", suffix)).Scan(&ownerID))
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO workspaces (kind, name, slug, base_currency, owner_user_id) VALUES ('personal', 'My Personal', $1, 'NGN', $2) RETURNING id`, fmt.Sprintf("catref-p-%d", suffix), ownerID).Scan(&personalWS))
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO workspaces (kind, name, slug, base_currency, owner_user_id) VALUES ('business', 'My Business', $1, 'NGN', $2) RETURNING id`, fmt.Sprintf("catref-b-%d", suffix), ownerID).Scan(&businessWS))

	t.Cleanup(func() {
		for _, id := range []int64{personalWS, businessWS} {
			_, _ = pool.Exec(ctx, `DELETE FROM money_transaction_items WHERE workspace_id = $1`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM ledger_lines WHERE workspace_id = $1`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM ledger_entries WHERE workspace_id = $1`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM money_transactions WHERE workspace_id = $1`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM purchases WHERE workspace_id = $1`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM money_accounts WHERE workspace_id = $1`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM categories WHERE workspace_id = $1`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, id)
		}
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ownerID)
	})

	svc := finance.NewService(pool)

	// 1. Personal categories: proper life domains (Health, Food & groceries), no "Personal expenses" or leaked business categories.
	require.NoError(t, svc.SeedDefaultCategories(ctx, personalWS, "personal"))
	pCats, err := svc.ListCategories(ctx, personalWS, "", "")
	require.NoError(t, err)

	pByName := map[string]bool{}
	var foodstuffID int64
	var drugsSupportsItems bool
	for _, c := range pCats {
		pByName[c.Name] = true
		if c.Name == "Foodstuff" && c.Direction == "money_out" {
			foodstuffID = c.ID
			require.True(t, c.SupportsItems, "Foodstuff should default to supports_items=true")
		}
		if c.Name == "Drugs & medication" && c.Direction == "money_out" {
			drugsSupportsItems = c.SupportsItems
		}
	}
	require.True(t, pByName["Health"], "Personal must have Health main category")
	require.True(t, pByName["Food & groceries"], "Personal must have Food & groceries main category")
	require.True(t, pByName["Education"], "Personal must have Education main category")
	require.True(t, drugsSupportsItems, "Drugs & medication should support items")
	require.False(t, pByName["Personal expenses"], "Redundant 'Personal expenses' bucket must not be seeded")
	require.False(t, pByName["Personal living expenses"], "Redundant 'Personal living expenses' bucket must not be seeded")
	require.False(t, pByName["Warehouse rent"], "Business-only sub-category must not leak into Personal")
	require.False(t, pByName["Business insurance"], "Business-only sub-category must not leak into Personal")
	require.NotZero(t, foodstuffID)

	// 2. Non-stock itemized Expense (3 x Yam @ 2500 + 5 x Rice @ 1800 = 16,500 NGN) and itemized Income.
	var pAccID, bAccID int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO money_accounts (workspace_id, name, account_type, currency) VALUES ($1, 'Personal Wallet', 'bank', 'NGN') RETURNING id`, personalWS).Scan(&pAccID))
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO money_accounts (workspace_id, name, account_type, currency) VALUES ($1, 'Business Bank', 'bank', 'NGN') RETURNING id`, businessWS).Scan(&bAccID))

	foodExp, err := svc.CreateTransaction(ctx, personalWS, ownerID, finance.CreateTransactionInput{
		Direction:        "money_out",
		Status:           "posted",
		Currency:         "NGN",
		EffectiveDate:    "2026-11-25",
		MoneyAccountID:   pAccID,
		CategoryID:       &foodstuffID,
		CounterpartyName: "Mile 12 Market",
		Purpose:          "Weekly foodstuff",
		Items: []finance.MoneyTransactionItemInput{
			{ItemName: "Yam", Quantity: "3", UnitRateMajor: "2500"},
			{ItemName: "Rice", Quantity: "5", UnitRateMajor: "1800"},
		},
	})
	require.NoError(t, err)
	require.Equal(t, int64(1650000), foodExp.Transaction.AmountMinor)
	require.Len(t, foodExp.Items, 2)
	require.Equal(t, "Yam", foodExp.Items[0].ItemName)
	require.Equal(t, "3", foodExp.Items[0].Quantity)
	require.Equal(t, "750000", foodExp.Items[0].LineTotalMinor)
	require.Equal(t, "Rice", foodExp.Items[1].ItemName)
	require.Equal(t, "900000", foodExp.Items[1].LineTotalMinor)

	// Reload via GetTransaction -> items are returned cleanly.
	fetched, err := svc.GetTransaction(ctx, personalWS, foodExp.Transaction.ID)
	require.NoError(t, err)
	require.Len(t, fetched.Items, 2)

	// Itemized income (2 x Logo design @ 50,000 = 100,000 NGN).
	incRec, err := svc.CreateTransaction(ctx, personalWS, ownerID, finance.CreateTransactionInput{
		Direction:        "money_in",
		Status:           "posted",
		Currency:         "NGN",
		EffectiveDate:    "2026-11-25",
		MoneyAccountID:   pAccID,
		CounterpartyName: "Ada Studio",
		Purpose:          "Design work",
		Items: []finance.MoneyTransactionItemInput{
			{ItemName: "Logo design", Quantity: "2", UnitRateMajor: "50000"},
		},
	})
	require.NoError(t, err)
	require.Equal(t, int64(10000000), incRec.Transaction.AmountMinor)
	require.Len(t, incRec.Items, 1)

	// 3. Business categories + unified ListMoneyActivity (combining direct expenses + stock purchases).
	require.NoError(t, svc.SeedDefaultCategories(ctx, businessWS, "business"))
	bCats, err := svc.ListCategories(ctx, businessWS, "money_out", "")
	require.NoError(t, err)
	var stationeryID int64
	for _, c := range bCats {
		if c.Name == "Stationery" {
			stationeryID = c.ID
			require.True(t, c.SupportsItems)
		}
	}
	require.NotZero(t, stationeryID)

	// 4. Unified business expense activity + stored counterparty_id on money_transactions.
	var supplierID int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO counterparties (workspace_id, name, party_type) VALUES ($1, 'OfficeMart', 'supplier') RETURNING id`, businessWS).Scan(&supplierID))
	var otherWSPartyID int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO counterparties (workspace_id, name, party_type) VALUES ($1, 'Personal Contact', 'supplier') RETURNING id`, personalWS).Scan(&otherWSPartyID))

	// Cross-workspace counterparty_id must be rejected.
	_, err = svc.CreateTransaction(ctx, businessWS, ownerID, finance.CreateTransactionInput{
		Direction:      "money_out",
		Status:         "posted",
		AmountMajor:    "5000",
		Currency:       "NGN",
		EffectiveDate:  "2026-11-25",
		MoneyAccountID: bAccID,
		CategoryID:     &stationeryID,
		CounterpartyID: &otherWSPartyID,
		Purpose:        "Wrong workspace contact",
	})
	require.ErrorIs(t, err, finance.ErrForbiddenParty)

	bizExp, err := svc.CreateTransaction(ctx, businessWS, ownerID, finance.CreateTransactionInput{
		Direction:      "money_out",
		Status:         "posted",
		Currency:       "NGN",
		EffectiveDate:  "2026-11-25",
		MoneyAccountID: bAccID,
		CategoryID:     &stationeryID,
		CounterpartyID: &supplierID,
		Purpose:        "Printer paper",
		Items:          []finance.MoneyTransactionItemInput{{ItemName: "Printer paper", Quantity: "2", UnitRateMajor: "6000"}},
	})
	require.NoError(t, err)
	require.True(t, bizExp.Transaction.CounterpartyID.Valid)
	require.Equal(t, supplierID, bizExp.Transaction.CounterpartyID.Int64)
	require.Equal(t, "OfficeMart", bizExp.Transaction.CounterpartyName.String)

	_, err = pool.Exec(ctx, `INSERT INTO purchases (workspace_id, supplier_name, purchase_date, total_amount_minor, paid_amount_minor, currency, currency_exponent, status, reference) VALUES ($1, 'Wholesale Depot', '2026-11-24', 25000000, 25000000, 'NGN', 2, 'paid', 'PO-101')`, businessWS)
	require.NoError(t, err)

	allBizExp, err := svc.ListMoneyActivity(ctx, businessWS, "business", finance.MoneyActivityFilter{Direction: "money_out"})
	require.NoError(t, err)
	require.Len(t, allBizExp, 2)

	stockOnly, err := svc.ListMoneyActivity(ctx, businessWS, "business", finance.MoneyActivityFilter{Direction: "money_out", Source: "stock_bills"})
	require.NoError(t, err)
	require.Len(t, stockOnly, 1)
	require.Equal(t, "Stock & supplier bills", stockOnly[0].SourceLabel)

	otherOnly, err := svc.ListMoneyActivity(ctx, businessWS, "business", finance.MoneyActivityFilter{Direction: "money_out", Source: "other_expenses"})
	require.NoError(t, err)
	require.Len(t, otherOnly, 1)
	require.Equal(t, 1, otherOnly[0].ItemCount)
	require.NotNil(t, otherOnly[0].CounterpartyID)
	require.Equal(t, supplierID, *otherOnly[0].CounterpartyID)
	require.Equal(t, "OfficeMart", otherOnly[0].CounterpartyName)
}
