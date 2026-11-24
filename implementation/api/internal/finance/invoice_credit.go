package finance

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

func (s *Service) issueInvoiceCredit(ctx context.Context, workspaceID, userID int64, in CreateSalesReturnInput) (SalesReturnDetail, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return SalesReturnDetail{}, err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	invoice, err := q.GetInvoiceByIDForUpdate(ctx, db.GetInvoiceByIDForUpdateParams{WorkspaceID: workspaceID, ID: in.InvoiceID})
	if err != nil {
		return SalesReturnDetail{}, err
	}
	key := optionalPgText(in.IdempotencyKey)
	if key.Valid {
		existing, err := q.GetSalesReturnByIdempotency(ctx, db.GetSalesReturnByIdempotencyParams{WorkspaceID: workspaceID, IdempotencyKey: key})
		if err == nil {
			_ = tx.Rollback(ctx)
			return s.GetSalesReturn(ctx, workspaceID, existing.ID)
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return SalesReturnDetail{}, err
		}
	}
	saleID, err := q.SaleIDForInvoice(ctx, workspaceID, invoice.ID)
	if err == nil {
		_ = tx.Rollback(ctx)
		in.SaleID = saleID
		return s.createReturnForSale(ctx, workspaceID, userID, in)
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return SalesReturnDetail{}, err
	}
	if invoice.DocumentKind != "invoice" || invoice.Status == "draft" || invoice.Status == "voided" {
		return SalesReturnDetail{}, errors.New("choose an issued invoice")
	}
	amount, err := ParseMajorToMinor(in.AdjustmentAmount, int(invoice.CurrencyExponent))
	if err != nil || amount <= 0 {
		return SalesReturnDetail{}, errors.New("enter a credit amount above zero")
	}
	date, err := time.Parse("2006-01-02", in.ReturnDate)
	if err != nil {
		return SalesReturnDetail{}, err
	}
	reason := strings.TrimSpace(in.Reason)
	if reason == "" {
		return SalesReturnDetail{}, errors.New("enter a reason for the credit note")
	}
	var prior int64
	if err := tx.QueryRow(ctx, `SELECT COALESCE(SUM(total_amount_minor), 0)::bigint FROM sales_returns
		WHERE workspace_id = $1 AND invoice_id = $2 AND status NOT IN ('voided', 'draft')`, workspaceID, invoice.ID).Scan(&prior); err != nil {
		return SalesReturnDetail{}, err
	}
	if amount > invoice.TotalAmountMinor-prior {
		return SalesReturnDetail{}, errors.New("credit exceeds the amount remaining on the invoice")
	}
	owedPart := min(amount, invoice.TotalAmountMinor-invoice.PaidAmountMinor)
	creditPart := amount - owedPart
	count, err := s.countSalesReturns(ctx, workspaceID)
	if err != nil {
		return SalesReturnDetail{}, err
	}
	status := "applied"
	if creditPart > 0 {
		status = "issued"
	}
	ret, err := q.CreateSalesReturn(ctx, db.CreateSalesReturnParams{
		WorkspaceID: workspaceID, ReturnNumber: fmt.Sprintf("CRN-%04d", count+1),
		InvoiceID: pgtype.Int8{Int64: invoice.ID, Valid: true}, CustomerID: pgtype.Int8{Int64: invoice.CustomerID, Valid: true},
		CustomerName: invoice.CustomerName, ReturnDate: pgtype.Date{Time: date, Valid: true},
		Currency: invoice.Currency, CurrencyExponent: invoice.CurrencyExponent, SubtotalMinor: amount, TotalAmountMinor: amount,
		Reason: reason, Status: status, ActionTaken: "customer_credit", IdempotencyKey: key,
		CreatedByUserID: pgtype.Int8{Int64: userID, Valid: true},
	})
	if err != nil {
		return SalesReturnDetail{}, err
	}
	if owedPart > 0 {
		if _, err := q.UpdateInvoicePaidAmount(ctx, db.UpdateInvoicePaidAmountParams{WorkspaceID: workspaceID, ID: invoice.ID, PaidAmountMinor: owedPart}); err != nil {
			return SalesReturnDetail{}, err
		}
		if err := postBalancedPair(ctx, q, workspaceID, "sales_return", ret.ID, date, invoice.Currency,
			"Invoice reduction "+ret.ReturnNumber, db.CreateLedgerLineParams{AccountClass: "revenue", DebitMinor: owedPart},
			db.CreateLedgerLineParams{AccountClass: "asset", CreditMinor: owedPart}); err != nil {
			return SalesReturnDetail{}, err
		}
	}
	if creditPart > 0 {
		if err := s.recordReturnCredit(ctx, q, workspaceID, ret, creditPart, reason); err != nil {
			return SalesReturnDetail{}, err
		}
	}
	if _, err := tx.Exec(ctx, `INSERT INTO invoice_credit_settlements (workspace_id, sales_return_id, credit_minor, owed_reduction_minor)
		VALUES ($1, $2, $3, $4)`, workspaceID, ret.ID, creditPart, owedPart); err != nil {
		return SalesReturnDetail{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return SalesReturnDetail{}, err
	}
	return SalesReturnDetail{SalesReturn: ret}, nil
}
