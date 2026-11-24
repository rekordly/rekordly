package finance

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

type confirmInvoiceSaleInput struct {
	IdempotencyKey string            `json:"idempotency_key"`
	PaymentDate    string            `json:"payment_date"`
	PaymentLegs    []PaymentLegInput `json:"payment_legs"`
}

func (s *Service) confirmInvoiceSale(ctx context.Context, workspaceID, userID, invoiceID int64, in confirmInvoiceSaleInput) (int64, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	invoice, err := q.GetInvoiceByIDForUpdate(ctx, db.GetInvoiceByIDForUpdateParams{WorkspaceID: workspaceID, ID: invoiceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	existing, err := q.SaleIDForInvoice(ctx, workspaceID, invoiceID)
	if err == nil {
		if err := s.recordInvoiceConfirmationPayment(ctx, q, workspaceID, userID, invoice, in); err != nil {
			return 0, err
		}
		return existing, tx.Commit(ctx)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return 0, err
	}
	if invoice.DocumentKind != "invoice" || invoice.Status == "draft" || invoice.Status == "voided" || invoice.TotalAmountMinor <= 0 {
		return 0, errors.New("issue the invoice before confirming a sale")
	}
	status := "unpaid"
	switch {
	case invoice.PaidAmountMinor >= invoice.TotalAmountMinor:
		status = "paid"
	case invoice.PaidAmountMinor > 0:
		status = "partially_paid"
	}
	sale, err := q.CreateSale(ctx, db.CreateSaleParams{
		WorkspaceID: workspaceID, CustomerID: pgtype.Int8{Int64: invoice.CustomerID, Valid: true},
		CustomerName: invoice.CustomerName, SaleDate: invoice.IssueDate, TotalAmountMinor: invoice.TotalAmountMinor,
		PaidAmountMinor: invoice.PaidAmountMinor, Currency: invoice.Currency, CurrencyExponent: invoice.CurrencyExponent,
		Status: status, Notes: invoice.Notes, Reference: optionalPgText(invoice.InvoiceNumber),
		CreatedByUserID: pgtype.Int8{Int64: userID, Valid: true},
	})
	if err != nil {
		return 0, err
	}
	// Issuing an invoice already posts the sale and issues its stock. Copy the
	// lines for display and returns without posting either operation again.
	if _, err := tx.Exec(ctx, `
		INSERT INTO sale_items (workspace_id, sale_id, product_id, variant_id, description, quantity, unit_price_minor, amount_minor)
		SELECT workspace_id, $3, product_id, variant_id, description, quantity, unit_price_minor, amount_minor
		FROM invoice_items WHERE workspace_id = $1 AND invoice_id = $2 ORDER BY position, id
	`, workspaceID, invoiceID, sale.ID); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `
		UPDATE sales SET outlet_id = $3, source = 'invoice',
			location_id = (SELECT location_id FROM inventory_movements WHERE workspace_id = $1
				AND source_type = 'invoice' AND source_id = $4 AND movement_type = 'sale' ORDER BY id LIMIT 1)
		WHERE workspace_id = $1 AND id = $2
	`, workspaceID, sale.ID, invoice.OutletID, invoiceID); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, "INSERT INTO invoice_sales (workspace_id, invoice_id, sale_id) VALUES ($1, $2, $3)", workspaceID, invoiceID, sale.ID); err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `
		WITH linked_returns AS (
			UPDATE sales_returns AS r SET sale_id = $3
			FROM invoice_credit_settlements AS c
			WHERE r.workspace_id = $1 AND r.invoice_id = $2
				AND c.workspace_id = r.workspace_id AND c.sales_return_id = r.id
			RETURNING r.id, c.credit_minor, c.owed_reduction_minor
		)
		INSERT INTO sales_return_settlements (workspace_id, sales_return_id, sale_id, credit_minor, owed_reduction_minor)
		SELECT $1, id, $3, credit_minor, owed_reduction_minor FROM linked_returns
	`, workspaceID, invoiceID, sale.ID); err != nil {
		return 0, err
	}

	if err := s.recordInvoiceConfirmationPayment(ctx, q, workspaceID, userID, invoice, in); err != nil {
		return 0, err
	}
	return sale.ID, tx.Commit(ctx)
}

func (s *Service) recordInvoiceConfirmationPayment(ctx context.Context, q *db.Queries, workspaceID, userID int64, invoice db.Invoice, in confirmInvoiceSaleInput) error {
	if len(in.PaymentLegs) == 0 {
		return nil
	}
	key := strings.TrimSpace(in.IdempotencyKey)
	if key != "" {
		previous, err := q.GetPaymentByIdempotency(ctx, db.GetPaymentByIdempotencyParams{
			WorkspaceID: workspaceID, IdempotencyKey: optionalPgText(key),
		})
		if err == nil {
			if previous.LinkedRecordType.String == "invoice" && previous.LinkedRecordID.Int64 == invoice.ID {
				return nil
			}
			return errors.New("this payment request was already used for another record")
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
	}
	outstanding := invoice.TotalAmountMinor - invoice.PaidAmountMinor
	var amount int64
	for _, leg := range in.PaymentLegs {
		value, err := ParseMajorToMinor(leg.AmountMajor, int(invoice.CurrencyExponent))
		if err != nil || value <= 0 || value > outstanding-amount {
			return errors.New("payment must be positive and cannot exceed the balance due")
		}
		amount += value
	}
	_, err := s.createPaymentInternal(ctx, q, workspaceID, userID, CreatePaymentInput{
		Direction: "incoming", PaymentDate: in.PaymentDate, TotalAmountMinor: amount, PaymentLegs: in.PaymentLegs,
		Currency: invoice.Currency, LinkedRecordType: "invoice", LinkedRecordID: &invoice.ID, IdempotencyKey: key,
	})
	return err
}

func (h *Handler) confirmInvoiceSale(c *gin.Context) {
	ws, ok := requirePermission(c, "sales.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	var in confirmInvoiceSaleInput
	if err != nil || id <= 0 || c.ShouldBindJSON(&in) != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": "Invalid invoice or payment details"}})
		return
	}
	if in.IdempotencyKey == "" {
		in.IdempotencyKey = c.GetHeader("Idempotency-Key")
	}

	if len(in.PaymentLegs) > 0 {
		if _, ok := requirePermission(c, "payments.create", "sales.create"); !ok {
			return
		}
	}
	invoice, err := h.service.queries.GetInvoiceByID(c.Request.Context(), db.GetInvoiceByIDParams{WorkspaceID: ws.WorkspaceID, ID: id})
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "Invoice not found"}})
		return
	}
	if invoice.OutletID.Valid && !ws.IsOutletAllowed(invoice.OutletID.Int64) {
		c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "FORBIDDEN_OUTLET", "message": "You do not have access to this outlet"}})
		return
	}
	id, err = h.service.confirmInvoiceSale(c.Request.Context(), ws.WorkspaceID, ws.UserID, id, in)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "CONFIRM_SALE_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"sale_id": id}})
}

func (h *Handler) fulfillInvoice(c *gin.Context) {
	ws, ok := requirePermission(c, "sales.create")
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "Invalid invoice ID"}})
		return
	}
	if err := h.service.fulfillInvoiceStock(c.Request.Context(), ws, id); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "FULFILLMENT_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"fulfilled": true}})
}

func (s *Service) fulfillInvoiceStock(ctx context.Context, ws WorkspaceContext, invoiceID int64) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	invoice, err := q.GetInvoiceByIDForUpdate(ctx, db.GetInvoiceByIDForUpdateParams{WorkspaceID: ws.WorkspaceID, ID: invoiceID})
	if err != nil {
		return err
	}
	if invoice.DocumentKind != "invoice" || invoice.Status == "draft" || invoice.Status == "voided" {
		return errors.New("issue the invoice before marking stock delivered")
	}
	saleID, err := q.SaleIDForInvoice(ctx, ws.WorkspaceID, invoice.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		return errors.New("confirm the sale before marking stock delivered")
	}
	if err != nil {
		return err
	}
	location, err := inventoryLocationFor(ctx, q, ws.WorkspaceID, invoice.OutletID.Int64)
	if err != nil {
		return err
	}
	if !ws.IsOutletAllowed(location.ID) {
		return errors.New("you do not have access to the stock location")
	}
	changed, err := tx.Exec(ctx, `UPDATE invoice_stock_fulfillment SET fulfilled_at = now()
		WHERE workspace_id = $1 AND invoice_id = $2 AND fulfilled_at IS NULL`, ws.WorkspaceID, invoice.ID)
	if err != nil {
		return err
	}
	if changed.RowsAffected() == 0 {
		return nil
	}
	if err := issueInvoiceStock(ctx, q, ws.WorkspaceID, invoice, time.Now().UTC()); err != nil {
		return err
	}
	if err := q.SetSaleLocation(ctx, db.SetSaleLocationParams{WorkspaceID: ws.WorkspaceID, ID: saleID,
		LocationID: pgtype.Int8{Int64: location.ID, Valid: true}}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
