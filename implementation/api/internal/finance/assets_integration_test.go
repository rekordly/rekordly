package finance_test

import (
	"context"
	"testing"
	"time"

	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func TestAssetDepreciationRentAndDisposal(t *testing.T) {
	pool, ownerID, _, workspaceID, otherWorkspaceID := createPersonalAndBusinessEnv(t, "asset-posting")
	service := finance.NewService(pool)
	ctx := context.Background()
	account, err := service.CreatePersonalAccount(ctx, workspaceID, finance.CreateAccountInput{
		Name: "Bank", AccountType: "bank", Currency: "NGN",
	})
	require.NoError(t, err)

	for _, tt := range []struct {
		name     string
		proceeds int64
		gain     int64
	}{
		{name: "gain", proceeds: 2500, gain: 1500},
		{name: "loss", proceeds: 600, gain: -400},
	} {
		t.Run(tt.name, func(t *testing.T) {
			asset, err := service.CreatePersonalAsset(ctx, workspaceID, ownerID, tt.name+"-asset", finance.CreateAssetInput{
				Name: "Generator", AssetType: "other", Currency: "NGN",
			})
			require.NoError(t, err)
			id := asset.Asset.ID
			_, err = service.AcquirePersonalAsset(ctx, workspaceID, ownerID, tt.name+"-opening", finance.AcquireAssetInput{
				AssetID: id, AcquisitionDate: "2024-01-31", CostMinor: 10000, IsOpeningAsset: true,
			})
			require.NoError(t, err)
			_, err = pool.Exec(ctx, `UPDATE assets SET useful_life_months = 3,
				residual_value_minor = 1000, depreciation_start_date = '2024-01-31',
				depreciation_method = 'straight_line' WHERE workspace_id = $1 AND id = $2`, workspaceID, id)
			require.NoError(t, err)

			first := time.Date(2024, time.February, 29, 0, 0, 0, 0, time.UTC)
			_, err = service.DepreciateAsset(ctx, otherWorkspaceID, ownerID, id, first, tt.name+"-foreign")
			require.ErrorIs(t, err, finance.ErrNotFound)

			got, err := service.DepreciateAsset(ctx, workspaceID, ownerID, id, first, tt.name+"-first")
			require.NoError(t, err)
			require.Equal(t, int64(3000), got)
			got, err = service.DepreciateAsset(ctx, workspaceID, ownerID, id, first, tt.name+"-duplicate")
			require.NoError(t, err)
			require.Zero(t, got)
			got, err = service.DepreciateAsset(ctx, workspaceID, ownerID, id, first.AddDate(0, 6, 0), tt.name+"-last")
			require.NoError(t, err)
			require.Equal(t, int64(6000), got)

			rent := finance.AssetRentInput{AmountMinor: 500, Date: "2024-08-31", MoneyAccountID: account.ID}
			event, err := service.RecordAssetRent(ctx, workspaceID, ownerID, id, tt.name+"-rent", rent)
			require.NoError(t, err)
			require.Equal(t, id, event.AssetID)
			require.Equal(t, "rent_income", event.EventType)
			replay, err := service.RecordAssetRent(ctx, workspaceID, ownerID, id, tt.name+"-rent", rent)
			require.NoError(t, err)
			require.Equal(t, event.ID, replay.ID)

			asset, err = service.DisposePersonalAsset(ctx, workspaceID, ownerID, tt.name+"-dispose", finance.DisposeAssetInput{
				AssetID: id, DisposalDate: "2024-09-01", ProceedsMinor: tt.proceeds, MoneyAccountID: account.ID,
			})
			require.NoError(t, err)
			require.Equal(t, int64(9000), asset.Asset.AccumulatedDepreciationMinor)
			require.True(t, asset.Asset.RealizedGainLossMinor.Valid)
			require.Equal(t, tt.gain, asset.Asset.RealizedGainLossMinor.Int64)
			assertAllLedgersBalanced(t, pool, workspaceID)
		})
	}
}

func TestAddAssetAcquisitionUsesSupplierPayable(t *testing.T) {
	pool, ownerID, _, _, workspaceID := createPersonalAndBusinessEnv(t, "asset-acquisition")
	service := finance.NewService(pool)
	ctx := context.Background()
	t.Cleanup(func() {
		for _, statement := range []string{
			"DELETE FROM asset_events WHERE workspace_id = $1",
			"DELETE FROM assets WHERE workspace_id = $1",
			"DELETE FROM supplier_bill_events WHERE workspace_id = $1",
			"DELETE FROM supplier_bill_lines WHERE workspace_id = $1",
			"DELETE FROM supplier_bills WHERE workspace_id = $1",
			"DELETE FROM counterparties WHERE workspace_id = $1",
		} {
			_, _ = pool.Exec(ctx, statement, workspaceID)
		}
	})
	supplier, err := service.CreateCounterparty(ctx, workspaceID, finance.CreateCounterpartyInput{
		Name: "Equipment supplier", PartyType: "supplier",
	})
	require.NoError(t, err)
	life := int32(60)
	in := finance.AddAssetInput{
		Name: "Generator", AssetType: "equipment_machinery", AcquisitionDate: "2024-01-31",
		Cost: "100000.00", PaidHow: "owed", SupplierID: &supplier.ID, UsefulLifeMonths: &life,
	}
	result, err := service.AddAsset(ctx, workspaceID, ownerID, "generator", in)
	require.NoError(t, err)
	require.Equal(t, "active", result.Asset.Status)
	require.Equal(t, int64(10000000), result.Asset.AcquisitionCostMinor)
	require.Equal(t, "straight_line", result.Asset.DepreciationMethod)
	require.True(t, result.Asset.SupplierBillID.Valid)
	require.Len(t, result.Events, 1)
	require.True(t, result.Events[0].LedgerEntryID.Valid)

	var liability, assetDebit, expense int64
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT COALESCE(SUM(credit_minor) FILTER (WHERE account_class = 'liability'), 0)::bigint,
		       COALESCE(SUM(debit_minor) FILTER (WHERE account_class = 'asset'), 0)::bigint,
		       COALESCE(SUM(debit_minor) FILTER (WHERE account_class = 'expense'), 0)::bigint
		FROM ledger_lines WHERE workspace_id = $1 AND ledger_entry_id = $2
	`, workspaceID, result.Events[0].LedgerEntryID.Int64).Scan(&liability, &assetDebit, &expense))
	require.Equal(t, int64(10000000), liability)
	require.Equal(t, liability, assetDebit)
	require.Zero(t, expense)
	assertAllLedgersBalanced(t, pool, workspaceID)

	replay, err := service.AddAsset(ctx, workspaceID, ownerID, "generator", in)
	require.NoError(t, err)
	require.Equal(t, result.Asset.ID, replay.Asset.ID)
	require.Equal(t, result.Asset.SupplierBillID, replay.Asset.SupplierBillID)
}

func TestAddAssetWithCashOrOpeningEquity(t *testing.T) {
	pool, ownerID, _, workspaceID, _ := createPersonalAndBusinessEnv(t, "asset-cash-opening")
	service := finance.NewService(pool)
	ctx := context.Background()
	account, err := service.CreatePersonalAccount(ctx, workspaceID, finance.CreateAccountInput{
		Name: "Bank", AccountType: "bank", Currency: "NGN",
	})
	require.NoError(t, err)
	_, err = service.RecordAccountOpeningBalance(ctx, workspaceID, ownerID, account.ID, "asset-bank-opening", finance.OpeningBalanceInput{
		Amount: "3000.00", AsOfDate: "2024-01-01",
	})
	require.NoError(t, err)

	paid, err := service.AddAsset(ctx, workspaceID, ownerID, "asset-paid", finance.AddAssetInput{
		Name: "Laptop", AssetType: "computers_phones", AcquisitionDate: "2024-01-15",
		Cost: "1200.00", PaidHow: "paid_now", MoneyAccountID: &account.ID,
	})
	require.NoError(t, err)
	require.Len(t, paid.Events, 1)
	require.True(t, paid.Events[0].MoneyTransactionID.Valid)

	opening, err := service.AddAsset(ctx, workspaceID, ownerID, "asset-opening", finance.AddAssetInput{
		Name: "Table", AssetType: "furniture_fittings", AcquisitionDate: "2024-01-15",
		Cost: "500.00", PaidHow: "already_owned",
	})
	require.NoError(t, err)
	require.Len(t, opening.Events, 1)
	require.Equal(t, "opening", opening.Events[0].EventType)
	require.False(t, opening.Events[0].MoneyTransactionID.Valid)

	var balance int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT current_balance_minor FROM money_accounts WHERE workspace_id = $1 AND id = $2`,
		workspaceID, account.ID).Scan(&balance))
	require.Equal(t, int64(180000), balance)
	var equity int64
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT COALESCE(SUM(credit_minor), 0)::bigint
		FROM ledger_lines WHERE workspace_id = $1 AND ledger_entry_id = $2 AND account_class = 'equity'
	`, workspaceID, opening.Events[0].LedgerEntryID.Int64).Scan(&equity))
	require.Equal(t, int64(50000), equity)
	assertAllLedgersBalanced(t, pool, workspaceID)
}
