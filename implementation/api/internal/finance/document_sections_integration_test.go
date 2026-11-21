package finance_test

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/require"
)

func TestDocumentSections_ProfitMathAndCustomerViewUnit(t *testing.T) {
	items := []db.EstimateItem{
		{
			ID:             1,
			Section:        finance.DocumentSectionMaterials,
			Description:    "Copper wire",
			Quantity:       decimal.NewFromInt(2),
			UnitPriceMinor: 500000,  // 5,000
			AmountMinor:    1000000, // 10,000
			CostMinor:      pgtype.Int8{Int64: 300000, Valid: true},
			Position:       0,
		},
		{
			ID:             2,
			Section:        finance.DocumentSectionWorkmanship,
			Description:    "Installation labour",
			Quantity:       decimal.NewFromInt(1),
			UnitPriceMinor: 1500000, // 15,000
			AmountMinor:    1500000,
			CostMinor:      pgtype.Int8{Int64: 400000, Valid: true},
			Position:       1,
		},
		{
			ID:             3,
			Section:        finance.DocumentSectionCustomerFunded,
			Description:    "Client's prepaid meter",
			Quantity:       decimal.NewFromInt(1),
			UnitPriceMinor: 2000000, // 20,000
			AmountMinor:    2000000,
			Position:       2,
		},
	}

	summary := finance.SummarizeEstimateItems(4500000, items)
	require.True(t, summary.HasCost)
	require.Equal(t, "1000000", summary.EstimatedCostMinor)    // (2 * 300,000) + (1 * 400,000)
	require.Equal(t, "2000000", summary.CustomerFundedMinor)   // pass-through excluded from income
	require.Equal(t, "1500000", summary.EstimatedProfitMinor)  // (4,500,000 - 2,000,000) - 1,000,000
	require.Len(t, summary.SectionTotals, 3)

	// Public lines for section_totals hide individual descriptions and never contain cost_minor.
	est := db.Estimate{SubtotalMinor: 4500000, CustomerView: finance.CustomerViewSectionTotals}
	secLines := finance.BuildPublicEstimateLines(est, items)
	require.Len(t, secLines, 3)
	rawSec, err := json.Marshal(secLines)
	require.NoError(t, err)
	require.NotContains(t, string(rawSec), "cost_minor")
	require.NotContains(t, string(rawSec), "Copper wire")

	// Public lines for total_only collapse to one summary line.
	est.CustomerView = finance.CustomerViewTotalOnly
	totLines := finance.BuildPublicEstimateLines(est, items)
	require.Len(t, totLines, 1)
	require.Equal(t, "Total for the work", totLines[0].Description)
	require.Equal(t, "4500000", totLines[0].AmountMinor)

	// Default sections by business type.
	require.True(t, finance.DefaultUseSectionsForBusinessType("service"))
	require.True(t, finance.DefaultUseSectionsForBusinessType("maker"))
	require.True(t, finance.DefaultUseSectionsForBusinessType("rental"))
	require.False(t, finance.DefaultUseSectionsForBusinessType("retail"))
}

func TestDocumentSections_CustomerFundedPostsToLiabilityAndPublicHidesCosts(t *testing.T) {
	pool := testPool(t)
	wsID, userID := createTestWorkspace(t, pool, "doc-sec-test")
	svc := finance.NewService(pool)
	ctx := context.Background()

	cust, err := svc.CreateCounterparty(ctx, wsID, finance.CreateCounterpartyInput{
		Name:      "Lagos Renovations Client",
		PartyType: "customer",
	})
	require.NoError(t, err)

	useSec := true
	matCost := int64(300000)
	labCost := int64(200000)

	// 1. Create quote with sections, private costs, deposit request, and section_totals view.
	estDetail, err := svc.CreateEstimate(ctx, wsID, userID, finance.CreateEstimateInput{
		CustomerID:   cust.ID,
		CustomerName: cust.Name,
		IssueDate:    "2026-11-15",
		ExpiryDate:   "2026-11-30",
		Currency:     "NGN",
		Status:       "draft",
		UseSections:  &useSec,
		CustomerView: finance.CustomerViewSectionTotals,
		DepositType:  "percent",
		DepositValue: "50",
		Items: []finance.EstimateItemInput{
			{
				Section:        finance.DocumentSectionMaterials,
				Description:    "Cement bags",
				Quantity:       "2",
				UnitPriceMinor: 500000,
				CostMinor:      &matCost,
				Position:       0,
			},
			{
				Section:        finance.DocumentSectionWorkmanship,
				Description:    "Plastering",
				Quantity:       "1",
				UnitPriceMinor: 1000000,
				CostMinor:      &labCost,
				Position:       1,
			},
			{
				Section:        finance.DocumentSectionCustomerFunded,
				Description:    "Client's tiles",
				Quantity:       "1",
				UnitPriceMinor: 1500000,
				Position:       2,
			},
		},
	})
	require.NoError(t, err)
	require.True(t, estDetail.Estimate.UseSections)
	require.Equal(t, finance.CustomerViewSectionTotals, estDetail.Estimate.CustomerView)
	require.Equal(t, "percent", estDetail.Estimate.DepositType.String)
	require.Equal(t, "50", estDetail.Estimate.DepositValue.String)
	require.True(t, estDetail.Summary.HasCost)
	require.Equal(t, "800000", estDetail.Summary.EstimatedCostMinor)
	require.Equal(t, "1200000", estDetail.Summary.EstimatedProfitMinor)

	// 2. Public share of quote must never leak cost_minor and must respect section_totals.
	rawToken, _, err := svc.CreateEstimateShare(ctx, wsID, estDetail.Estimate.ID, userID, 30, true)
	require.NoError(t, err)
	pubEst, err := svc.GetPublicEstimate(ctx, rawToken)
	require.NoError(t, err)
	pubEstJSON, err := json.Marshal(pubEst)
	require.NoError(t, err)
	require.NotContains(t, string(pubEstJSON), "cost_minor")
	require.NotContains(t, string(pubEstJSON), "Cement bags")
	require.Len(t, pubEst.Items, 3)

	// 3. Convert quote to invoice: sections, costs, positions, use_sections, customer_view, deposit all copy.
	invDetail, err := svc.ConvertEstimateToInvoice(ctx, wsID, userID, estDetail.Estimate.ID, "idemp-sec-convert-1")
	require.NoError(t, err)
	require.True(t, invDetail.Invoice.UseSections)
	require.Equal(t, finance.CustomerViewSectionTotals, invDetail.Invoice.CustomerView)
	require.Equal(t, "percent", invDetail.Invoice.DepositType.String)
	require.Equal(t, "50", invDetail.Invoice.DepositValue.String)
	require.Len(t, invDetail.Items, 3)
	require.Equal(t, finance.DocumentSectionMaterials, invDetail.Items[0].Section)
	require.True(t, invDetail.Items[0].CostMinor.Valid)
	require.Equal(t, int64(300000), invDetail.Items[0].CostMinor.Int64)
	require.Equal(t, finance.DocumentSectionCustomerFunded, invDetail.Items[2].Section)

	// 4. Finalize invoice and verify ledger posts customer_funded to liability, not revenue, and balances.
	finalized, err := svc.FinalizeInvoice(ctx, wsID, userID, invDetail.Invoice.ID)
	require.NoError(t, err)
	require.Equal(t, "finalized", finalized.Invoice.Status)

	var revCredit, liabCredit, assetDebit int64
	rows, err := pool.Query(ctx, `
		SELECT ll.account_class, ll.debit_minor, ll.credit_minor, COALESCE(ll.description, '')
		FROM ledger_lines ll
		JOIN ledger_entries le ON le.id = ll.ledger_entry_id
		WHERE le.workspace_id = $1 AND le.source_type = 'sale' AND le.source_id = $2
	`, wsID, finalized.Invoice.ID)
	require.NoError(t, err)
	defer rows.Close()
	for rows.Next() {
		var cls, desc string
		var deb, cred int64
		require.NoError(t, rows.Scan(&cls, &deb, &cred, &desc))
		switch cls {
		case "revenue":
			revCredit += cred
		case "liability":
			if strings.Contains(strings.ToLower(desc), "held for customers") {
				liabCredit += cred
			}
		case "asset":
			assetDebit += deb
		}
	}
	require.Equal(t, int64(3500000), assetDebit) // total invoice
	require.Equal(t, int64(2000000), revCredit)  // materials + workmanship only
	require.Equal(t, int64(1500000), liabCredit) // customer-funded held as liability

	// 5. Public share of invoice also hides cost_minor.
	invToken, _, err := svc.CreateInvoiceShare(ctx, wsID, finalized.Invoice.ID, 30)
	require.NoError(t, err)
	pubInv, err := svc.GetPublicInvoice(ctx, invToken)
	require.NoError(t, err)
	pubInvJSON, err := json.Marshal(pubInv)
	require.NoError(t, err)
	require.NotContains(t, string(pubInvJSON), "cost_minor")
}
