package finance

import (
	"context"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/rekordly/rekordly-api/internal/db"
)

type documentStatus struct {
	DisplayStatus string   `json:"display_status"`
	StatusTags    []string `json:"status_tags"`
}

type invoiceStatusView struct {
	db.Invoice
	documentStatus
	SubtotalMinor    int64 `json:"subtotal_minor,string"`
	TaxAmountMinor   int64 `json:"tax_amount_minor,string"`
	TotalAmountMinor int64 `json:"total_amount_minor,string"`
	PaidAmountMinor  int64 `json:"paid_amount_minor,string"`
	DiscountMinor    int64 `json:"discount_minor,string"`
	DeliveryFeeMinor int64 `json:"delivery_fee_minor,string"`
}

type saleStatusView struct {
	db.Sale
	documentStatus
	SubtotalMinor    *string `json:"subtotal_minor"`
	TaxAmountMinor   int64   `json:"tax_amount_minor,string"`
	TotalAmountMinor int64   `json:"total_amount_minor,string"`
	PaidAmountMinor  int64   `json:"paid_amount_minor,string"`
}

type estimateStatusView struct {
	db.Estimate
	documentStatus
	SubtotalMinor    int64 `json:"subtotal_minor,string"`
	TaxAmountMinor   int64 `json:"tax_amount_minor,string"`
	TotalAmountMinor int64 `json:"total_amount_minor,string"`
	DiscountMinor    int64 `json:"discount_minor,string"`
	DeliveryFeeMinor int64 `json:"delivery_fee_minor,string"`
}

func statusInvoice(row db.Invoice, status documentStatus) invoiceStatusView {
	return invoiceStatusView{row, status, row.SubtotalMinor, row.TaxAmountMinor, row.TotalAmountMinor, row.PaidAmountMinor, row.DiscountMinor, row.DeliveryFeeMinor}
}
func statusSale(row db.Sale, status documentStatus) saleStatusView {
	var subtotal *string
	if row.SubtotalMinor.Valid {
		formatted := strconv.FormatInt(row.SubtotalMinor.Int64, 10)
		subtotal = &formatted
	}
	return saleStatusView{row, status, subtotal, row.TaxAmountMinor, row.TotalAmountMinor, row.PaidAmountMinor}
}
func statusEstimate(row db.Estimate, status documentStatus) estimateStatusView {
	return estimateStatusView{row, status, row.SubtotalMinor, row.TaxAmountMinor, row.TotalAmountMinor, row.DiscountMinor, row.DeliveryFeeMinor}
}

func withDocumentStatuses[T any, V any](ctx context.Context, q *db.Queries, workspaceID int64, kind string, records []T, getID func(T) int64, wrap func(T, documentStatus) V) ([]V, error) {
	result := make([]V, 0, len(records))
	if len(records) == 0 {
		return result, nil
	}
	ids := make([]int64, 0, len(records))
	for _, record := range records {
		ids = append(ids, getID(record))
	}
	statuses, err := q.ListDocumentStatuses(ctx, db.ListDocumentStatusesParams{WorkspaceID: workspaceID, DocumentType: kind, Ids: ids})
	if err != nil {
		return nil, err
	}
	byID := make(map[int64]documentStatus, len(statuses))
	for _, status := range statuses {
		tags := append([]string{}, status.StatusTags...)
		byID[status.ID] = documentStatus{DisplayStatus: status.DisplayStatus, StatusTags: tags}
	}
	for _, record := range records {
		status, ok := byID[getID(record)]
		if !ok {
			status.StatusTags = []string{}
		}
		result = append(result, wrap(record, status))
	}
	return result, nil
}

func documentStatusError(c *gin.Context) {
	c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "DOCUMENT_STATUS_FAILED", "message": "Could not load document status"}})
}
