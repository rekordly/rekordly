package finance_test

import (
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func TestQuotationStageAndJobConversion(t *testing.T) {
	pool := testPool(t)
	ws, user := createTestWorkspace(t, pool, "quote-job-status")
	svc := finance.NewService(pool)
	ctx := context.Background()
	router := newJobsPeopleTestRouter(svc, ws, user)
	finance.NewHandler(svc, nil).RegisterEstimateRoutes(router.Group("/api/v1"))
	customer, err := svc.CreateCounterparty(ctx, ws, finance.CreateCounterpartyInput{Name: "Customer", PartyType: "customer"})
	require.NoError(t, err)
	input := finance.CreateEstimateInput{
		CustomerID: customer.ID, CustomerName: "Customer", IssueDate: "2020-01-01", ExpiryDate: "2099-01-30",
		Items: []finance.EstimateItemInput{{Description: "Repair", Quantity: "1", UnitPrice: "1200"}},
	}
	quote, err := svc.CreateEstimate(ctx, ws, user, input)
	require.NoError(t, err)
	id := quote.Estimate.ID
	path := fmt.Sprintf("/api/v1/estimates/%d", id)
	assertRecordStatus(t, router, path, "estimate", "draft")
	_, err = svc.StartJobFromEstimate(ctx, ws, user, id, "quote-job")
	require.ErrorContains(t, err, "Accept the quotation")
	for _, stage := range []string{"sent", "declined", "accepted"} {
		_, err = svc.UpdateEstimateStatus(ctx, ws, id, stage)
		require.NoError(t, err)
		assertRecordStatus(t, router, path, "estimate", stage)
	}
	job, err := svc.StartJobFromEstimate(ctx, ws, user, id, "quote-job")
	require.NoError(t, err)
	require.Equal(t, id, job.Job.EstimateID.Int64)
	assertRecordStatus(t, router, path, "estimate", "converted", "converted_to_job")
	resp := doJSONRequest(t, router, http.MethodGet, "/api/v1/estimates?status=converted_to_job&limit=1", nil)
	require.Equal(t, http.StatusOK, resp.Code, resp.Body.String())
	require.Contains(t, resp.Body.String(), `"display_status":"converted"`)
	_, err = svc.ConvertEstimateToInvoice(ctx, ws, user, id, "quote-to-invoice")
	require.NoError(t, err)
	assertRecordStatus(t, router, path, "estimate", "converted", "converted_to_job", "converted_to_invoice")

	input.ExpiryDate = "2020-01-31"
	input.Status = "sent"
	expired, err := svc.CreateEstimate(ctx, ws, user, input)
	require.NoError(t, err)
	assertRecordStatus(t, router, fmt.Sprintf("/api/v1/estimates/%d", expired.Estimate.ID), "estimate", "expired")
}

func TestDraftSentAndVoidDocumentStatuses(t *testing.T) {
	pool := testPool(t)
	ws, user := createTestWorkspace(t, pool, "document-stages")
	ctx := context.Background()
	svc := finance.NewService(pool)
	router := newJobsPeopleTestRouter(svc, ws, user)
	group := router.Group("/api/v1")
	handler := finance.NewHandler(svc, nil)
	handler.RegisterInvoicesWalletsRoutes(group)
	handler.RegisterSalesPurchasesRoutes(group)
	customer, err := svc.CreateCounterparty(ctx, ws, finance.CreateCounterpartyInput{Name: "Customer", PartyType: "customer"})
	require.NoError(t, err)
	input := finance.CreateInvoiceInput{CustomerID: customer.ID, CustomerName: "Customer", IssueDate: "2020-01-01", DueDate: "2099-01-01",
		Items: []finance.InvoiceItemInput{{Description: "Repair", Quantity: 1, UnitPrice: "100"}}, Status: "draft"}
	inv, err := svc.CreateInvoice(ctx, ws, user, input)
	require.NoError(t, err)
	path := fmt.Sprintf("/api/v1/invoices/%d", inv.Invoice.ID)
	assertRecordStatus(t, router, path, "invoice", "draft")
	_, err = svc.VoidInvoice(ctx, ws, user, inv.Invoice.ID, "Test cancellation")
	require.NoError(t, err)
	assertRecordStatus(t, router, path, "invoice", "void")
	input.Status = "finalized"
	inv, err = svc.CreateInvoice(ctx, ws, user, input)
	require.NoError(t, err)
	path = fmt.Sprintf("/api/v1/invoices/%d", inv.Invoice.ID)
	assertRecordStatus(t, router, path, "invoice", "sent", "unpaid")
	sale, err := svc.CreateSale(ctx, ws, user, finance.CreateSaleInput{CustomerName: "Customer", SaleDate: "2020-01-01", TotalAmount: "100"})
	require.NoError(t, err)
	path = fmt.Sprintf("/api/v1/sales/%d", sale.Sale.ID)
	assertRecordStatus(t, router, path, "sale", "unpaid")
	// Draft and void sale stages can also exist in records imported from older versions.
	for _, stage := range []struct{ stored, display string }{{"draft", "draft"}, {"voided", "void"}} {
		_, err = pool.Exec(ctx, `UPDATE sales SET status=$1 WHERE workspace_id=$2 AND id=$3`, stage.stored, ws, sale.Sale.ID)
		require.NoError(t, err)
		assertRecordStatus(t, router, path, "sale", stage.display)
	}
	requireLedgerBalanced(t, pool, ws)
}
