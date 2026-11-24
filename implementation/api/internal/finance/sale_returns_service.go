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
	"github.com/shopspring/decimal"
)

// Returns linked to the lines of a sale: what can still come back, restocking to
// the sale's outlet and variant at the cost it left with, and refunds through a
// chosen money account (cash refunds count against the cashier's open till).

type ReturnableSaleLine struct {
	SaleItemID         int64  `json:"sale_item_id"`
	ProductID          *int64 `json:"product_id"`
	VariantID          *int64 `json:"variant_id"`
	Description        string `json:"description"`
	SoldQuantity       string `json:"sold_quantity"`
	ReturnedQuantity   string `json:"returned_quantity"`
	ReturnableQuantity string `json:"returnable_quantity"`
	UnitPriceMinor     int64  `json:"unit_price_minor,string"`
	AmountMinor        int64  `json:"amount_minor,string"`
	TracksStock        bool   `json:"tracks_stock"`
}

type SaleReturnSummary struct {
	ID                int64     `json:"id"`
	ReturnNumber      string    `json:"return_number"`
	ReturnDate        string    `json:"return_date"`
	TotalMinor        int64     `json:"total_minor,string"`
	Reason            string    `json:"reason"`
	ActionTaken       string    `json:"action_taken"`
	Status            string    `json:"status"`
	RefundedMinor     int64     `json:"refunded_minor,string"`
	RefundMethod      string    `json:"refund_method"`
	RefundAccountName string    `json:"refund_account_name"`
	CreatedAt         time.Time `json:"created_at"`
}

type SaleReturnable struct {
	SaleID           int64                `json:"sale_id"`
	Currency         string               `json:"currency"`
	CurrencyExponent int32                `json:"currency_exponent"`
	CustomerID       *int64               `json:"customer_id"`
	CustomerName     string               `json:"customer_name"`
	OutletID         *int64               `json:"outlet_id"`
	OutletName       string               `json:"outlet_name"`
	PaidMinor        int64                `json:"paid_minor,string"`
	RefundedMinor    int64                `json:"refunded_minor,string"`
	OutstandingMinor int64                `json:"outstanding_minor,string"`
	RefundableMinor  int64                `json:"refundable_minor,string"`
	Lines            []ReturnableSaleLine `json:"lines"`
	Returns          []SaleReturnSummary  `json:"returns"`
}

// GetSaleReturnable lists each sale line with the quantity sold minus what has
// already come back, plus the returns made so far.
func (s *Service) GetSaleReturnable(ctx context.Context, workspaceID, saleID int64) (SaleReturnable, error) {
	sale, err := s.queries.GetSaleByID(ctx, db.GetSaleByIDParams{ID: saleID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return SaleReturnable{}, ErrNotFound
	}
	if err != nil {
		return SaleReturnable{}, err
	}
	invoiceID, err := s.queries.InvoiceIDForSale(ctx, workspaceID, sale.ID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return SaleReturnable{}, err
	}
	var stockPending bool
	if invoiceID > 0 {
		stockPending, err = s.queries.InvoiceStockPending(ctx, workspaceID, invoiceID)
		if err != nil {
			return SaleReturnable{}, err
		}
	}

	items, err := s.queries.ListSaleItems(ctx, db.ListSaleItemsParams{WorkspaceID: workspaceID, SaleID: saleID})
	if err != nil {
		return SaleReturnable{}, err
	}
	returnedRows, err := s.queries.ListReturnedQuantitiesBySale(ctx, db.ListReturnedQuantitiesBySaleParams{WorkspaceID: workspaceID, SaleID: saleID})
	if err != nil {
		return SaleReturnable{}, err
	}
	returned := map[int64]decimal.Decimal{}
	for _, r := range returnedRows {
		returned[r.SaleItemID] = r.ReturnedQuantity
	}
	refunded, err := s.queries.GetRefundedTotalBySale(ctx, db.GetRefundedTotalBySaleParams{WorkspaceID: workspaceID, SaleID: pgtype.Int8{Int64: saleID, Valid: true}})
	if err != nil {
		return SaleReturnable{}, err
	}
	out := SaleReturnable{
		SaleID:           sale.ID,
		Currency:         sale.Currency,
		CurrencyExponent: sale.CurrencyExponent,
		CustomerID:       int8Ptr(sale.CustomerID),
		CustomerName:     sale.CustomerName,
		OutletID:         int8Ptr(sale.LocationID),
		PaidMinor:        sale.PaidAmountMinor,
		OutstandingMinor: sale.TotalAmountMinor - sale.PaidAmountMinor,
		RefundedMinor:    refunded,
		Lines:            make([]ReturnableSaleLine, 0, len(items)),
		Returns:          []SaleReturnSummary{},
	}
	// What can still come back as money: paid, less refunds, credits and the
	// part of earlier returns that only reduced what was owed.
	if out.RefundableMinor, err = saleMoneyAvailableForReturn(ctx, s.queries, workspaceID, sale); err != nil {
		return SaleReturnable{}, err
	}
	if sale.LocationID.Valid {
		if loc, err := s.queries.GetInventoryLocation(ctx, db.GetInventoryLocationParams{WorkspaceID: workspaceID, ID: sale.LocationID.Int64}); err == nil {
			out.OutletName = loc.Name
		}
	}
	for _, it := range items {
		back := returned[it.ID]
		left := it.Quantity.Sub(back)
		if left.IsNegative() {
			left = decimal.Zero
		}
		line := ReturnableSaleLine{
			SaleItemID:         it.ID,
			ProductID:          int8Ptr(it.ProductID),
			VariantID:          int8Ptr(it.VariantID),
			Description:        it.Description,
			SoldQuantity:       it.Quantity.String(),
			ReturnedQuantity:   back.String(),
			ReturnableQuantity: left.String(),
			UnitPriceMinor:     it.UnitPriceMinor,
			AmountMinor:        it.AmountMinor,
		}
		if it.ProductID.Valid {
			if product, err := s.queries.GetProductByID(ctx, db.GetProductByIDParams{WorkspaceID: workspaceID, ID: it.ProductID.Int64}); err == nil {
				line.TracksStock = product.Kind == "stock_tracked"
				if stockPending && line.TracksStock {
					line.ReturnableQuantity = "0"
				}
			}
		}
		out.Lines = append(out.Lines, line)
	}
	if out.Lines == nil {
		out.Lines = []ReturnableSaleLine{}
	}
	returns, err := s.queries.ListSaleReturns(ctx, db.ListSaleReturnsParams{WorkspaceID: workspaceID, SaleID: pgtype.Int8{Int64: saleID, Valid: true}})
	if err != nil {
		return SaleReturnable{}, err
	}
	for _, r := range returns {
		date := ""
		if r.ReturnDate.Valid {
			date = r.ReturnDate.Time.Format("2006-01-02")
		}
		out.Returns = append(out.Returns, SaleReturnSummary{
			ID: r.ID, ReturnNumber: r.ReturnNumber, ReturnDate: date, TotalMinor: r.TotalAmountMinor,
			Reason: r.Reason, ActionTaken: r.ActionTaken, Status: r.Status, RefundedMinor: r.RefundedMinor,
			RefundMethod: r.RefundMethod, RefundAccountName: r.RefundAccountName, CreatedAt: r.CreatedAt.Time,
		})
	}
	return out, nil
}

type saleReturnLine struct {
	item     db.SaleItem
	product  *db.Product
	quantity decimal.Decimal
	amount   int64
	restock  bool
}

// createReturnForSale handles a return whose items name the sale lines they
// came from. Everything happens in one transaction with the sale row locked,
// so the same line cannot be returned twice by two requests.
func (s *Service) createReturnForSale(ctx context.Context, workspaceID, userID int64, in CreateSalesReturnInput) (SalesReturnDetail, error) {
	key := strings.TrimSpace(in.IdempotencyKey)
	if key != "" {
		if existing, err := s.queries.GetSalesReturnByIdempotency(ctx, db.GetSalesReturnByIdempotencyParams{
			WorkspaceID: workspaceID, IdempotencyKey: pgtype.Text{String: key, Valid: true},
		}); err == nil {
			return s.GetSalesReturn(ctx, workspaceID, existing.ID)
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return SalesReturnDetail{}, err
		}
	}
	reason := strings.TrimSpace(in.Reason)
	if reason == "" {
		return SalesReturnDetail{}, errors.New("say why the items are coming back")
	}
	retDate, err := time.Parse("2006-01-02", strings.TrimSpace(in.ReturnDate))
	if err != nil {
		return SalesReturnDetail{}, errors.New("return date must look like 2026-11-21")
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return SalesReturnDetail{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	invoiceID, err := qtx.InvoiceIDForSale(ctx, workspaceID, in.SaleID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return SalesReturnDetail{}, err
	}
	if in.InvoiceID > 0 && in.InvoiceID != invoiceID {
		return SalesReturnDetail{}, ErrForbiddenRecord
	}

	// Lock in the same order as recording an invoice payment.
	if invoiceID > 0 {
		if _, err := qtx.GetInvoiceByIDForUpdate(ctx, db.GetInvoiceByIDForUpdateParams{WorkspaceID: workspaceID, ID: invoiceID}); err != nil {
			return SalesReturnDetail{}, err
		}
	}

	if _, err := qtx.LockSaleForReturn(ctx, db.LockSaleForReturnParams{WorkspaceID: workspaceID, ID: in.SaleID}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return SalesReturnDetail{}, ErrNotFound
		}
		return SalesReturnDetail{}, err
	}
	// A second request with the same key waited on the lock above; if the first
	// one saved the return, hand that back instead of saving it again.
	if key != "" {
		if existing, err := qtx.GetSalesReturnByIdempotency(ctx, db.GetSalesReturnByIdempotencyParams{
			WorkspaceID: workspaceID, IdempotencyKey: pgtype.Text{String: key, Valid: true},
		}); err == nil {
			_ = tx.Rollback(ctx)
			return s.GetSalesReturn(ctx, workspaceID, existing.ID)
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return SalesReturnDetail{}, err
		}
	}
	sale, err := qtx.GetSaleByID(ctx, db.GetSaleByIDParams{ID: in.SaleID, WorkspaceID: workspaceID})
	if err != nil {
		return SalesReturnDetail{}, err
	}
	if sale.Status == "voided" {
		return SalesReturnDetail{}, errors.New("this sale was voided, so nothing can be returned")
	}
	currency := sale.Currency
	exponent := int(sale.CurrencyExponent)

	var stockPending bool
	if invoiceID > 0 {
		stockPending, err = qtx.InvoiceStockPending(ctx, workspaceID, invoiceID)
		if err != nil {
			return SalesReturnDetail{}, err
		}
	}

	saleItems, err := qtx.ListSaleItems(ctx, db.ListSaleItemsParams{WorkspaceID: workspaceID, SaleID: sale.ID})
	if err != nil {
		return SalesReturnDetail{}, err
	}
	itemsByID := map[int64]db.SaleItem{}
	for _, it := range saleItems {
		itemsByID[it.ID] = it
	}
	returnedRows, err := qtx.ListReturnedQuantitiesBySale(ctx, db.ListReturnedQuantitiesBySaleParams{WorkspaceID: workspaceID, SaleID: sale.ID})
	if err != nil {
		return SalesReturnDetail{}, err
	}
	returnedQty := map[int64]decimal.Decimal{}
	returnedAmount := map[int64]int64{}
	for _, r := range returnedRows {
		returnedQty[r.SaleItemID] = r.ReturnedQuantity
		returnedAmount[r.SaleItemID] = r.ReturnedAmountMinor
	}

	lines := make([]saleReturnLine, 0, len(in.Items))
	var total int64
	for index, raw := range in.Items {
		item, ok := itemsByID[raw.SaleItemID]
		if !ok {
			return SalesReturnDetail{}, fmt.Errorf("item %d is not on this sale", index+1)
		}
		qtyText := strings.TrimSpace(raw.Quantity)
		if qtyText == "" {
			qtyText = "1"
		}
		qty, _, err := parseRequestQuantity(qtyText)
		if err != nil || !qty.GreaterThan(decimal.Zero) {
			return SalesReturnDetail{}, fmt.Errorf("%s: quantity must be a number above zero", item.Description)
		}
		left := item.Quantity.Sub(returnedQty[item.ID])
		if qty.GreaterThan(left) {
			if left.LessThanOrEqual(decimal.Zero) {
				return SalesReturnDetail{}, fmt.Errorf("%s has already been returned", item.Description)
			}
			return SalesReturnDetail{}, fmt.Errorf("only %s of %s can still be returned", left.String(), item.Description)
		}
		var amount int64
		if qty.Equal(left) {
			// The last units refund whatever of the line is left, so rounding never drifts.
			amount = item.AmountMinor - returnedAmount[item.ID]
		} else {
			amount = decimal.NewFromInt(item.AmountMinor).Mul(qty).Div(item.Quantity).Round(0).IntPart()
		}
		if amount < 0 {
			amount = 0
		}
		line := saleReturnLine{item: item, quantity: qty, amount: amount, restock: raw.RestockInventory}
		if item.ProductID.Valid {
			product, err := qtx.GetProductByID(ctx, db.GetProductByIDParams{WorkspaceID: workspaceID, ID: item.ProductID.Int64})
			if err == nil {
				line.product = &product
			}
		}
		if stockPending && line.product != nil && line.product.Kind == "stock_tracked" {
			return SalesReturnDetail{}, errors.New("stock must be delivered before it can be returned")
		}
		if (invoiceID > 0 && !sale.LocationID.Valid) || line.product == nil || line.product.Kind != "stock_tracked" {
			line.restock = false
		}
		// Count this request too, so the same line twice in one request is checked.
		returnedQty[item.ID] = returnedQty[item.ID].Add(qty)
		returnedAmount[item.ID] += amount
		lines = append(lines, line)
		total += amount
	}
	if in.AdjustmentAmount != "" {
		if len(in.Items) != 0 || (in.ActionTaken != "refund" && in.ActionTaken != "customer_credit") {
			return SalesReturnDetail{}, errors.New("choose a refund or a customer credit without items")
		}
		total, err = ParseMajorToMinor(in.AdjustmentAmount, exponent)
		if err != nil {
			return SalesReturnDetail{}, err
		}
	}
	if total <= 0 {
		return SalesReturnDetail{}, errors.New("the items returned have no value to refund or credit")
	}

	action := strings.ToLower(strings.TrimSpace(in.ActionTaken))
	if in.RefundMoneyAccountID > 0 {
		action = "refund"
	}
	if action == "" {
		if sale.CustomerID.Valid {
			action = "customer_credit"
		} else {
			action = "refund"
		}
	}
	switch action {
	case "refund", "refund_later":
	case "customer_credit":
		if !sale.CustomerID.Valid {
			return SalesReturnDetail{}, errors.New("this sale has no saved customer to credit. Refund the money instead")
		}
	default:
		return SalesReturnDetail{}, errors.New("choose a refund, a refund later, or a credit for the customer")
	}

	// Only money the customer actually paid comes back (as a refund or credit).
	// The rest of the return comes off what they still owe on the sale.
	available, err := saleMoneyAvailableForReturn(ctx, qtx, workspaceID, sale)
	if err != nil {
		return SalesReturnDetail{}, err
	}
	outstanding := sale.TotalAmountMinor - sale.PaidAmountMinor
	owedPart := min(total, outstanding)
	moneyPart := total - owedPart
	if in.AdjustmentAmount != "" && action == "refund" {
		moneyPart, owedPart = total, 0
	}
	if moneyPart > available {
		return SalesReturnDetail{}, errors.New("the amount exceeds the available payment and outstanding balance")
	}
	if action == "refund" && moneyPart > 0 && in.RefundMoneyAccountID <= 0 {
		return SalesReturnDetail{}, errors.New("choose the account the refund is paid from")
	}

	refundPart := moneyPart
	if action == "refund" && in.RefundAmount != "" {
		refundPart, err = ParseMajorToMinor(in.RefundAmount, exponent)
		if err != nil || refundPart <= 0 || refundPart > moneyPart {
			return SalesReturnDetail{}, errors.New("refund amount must be positive and cannot exceed what is owed back")
		}
		if refundPart < moneyPart && !sale.CustomerID.Valid {
			return SalesReturnDetail{}, errors.New("select a saved customer to credit the rest of the return")
		}
	}

	retNumber := strings.TrimSpace(in.ReturnNumber)
	if retNumber == "" {
		count, _ := s.countSalesReturns(ctx, workspaceID)
		retNumber = fmt.Sprintf("CRN-%04d", count+1)
	}
	status := "issued"
	switch {
	case moneyPart == 0:
		status = "applied" // nothing to pay back: it only reduced what is owed
	case action == "refund":
		status = "refunded"
	}
	ret, err := qtx.CreateSalesReturn(ctx, db.CreateSalesReturnParams{
		WorkspaceID:      workspaceID,
		ReturnNumber:     retNumber,
		SaleID:           pgtype.Int8{Int64: sale.ID, Valid: true},
		InvoiceID:        pgtype.Int8{Int64: invoiceID, Valid: invoiceID > 0},
		CustomerID:       sale.CustomerID,
		CustomerName:     sale.CustomerName,
		ReturnDate:       pgtype.Date{Time: retDate, Valid: true},
		Currency:         currency,
		CurrencyExponent: int32(exponent),
		SubtotalMinor:    total,
		TaxAmountMinor:   0,
		TotalAmountMinor: total,
		Reason:           reason,
		Status:           status,
		ActionTaken:      action,
		CreatedByUserID:  pgtype.Int8{Int64: userID, Valid: userID > 0},
		IdempotencyKey:   pgtype.Text{String: key, Valid: key != ""},
	})
	if err != nil {
		if isUniqueViolation(err) {
			return SalesReturnDetail{}, errors.New("that return number is already used. Leave it empty to number it for you")
		}
		return SalesReturnDetail{}, fmt.Errorf("save return: %w", err)
	}

	var location *db.InventoryLocation
	saved := make([]db.SalesReturnItem, 0, len(lines))
	for _, l := range lines {
		var outletParam pgtype.Int8
		if l.restock {
			if location == nil {
				found, err := inventoryLocationFor(ctx, qtx, workspaceID, sale.LocationID.Int64)
				if err != nil {
					return SalesReturnDetail{}, err
				}
				location = &found
			}
			outletParam = pgtype.Int8{Int64: location.ID, Valid: true}
		}
		unit := l.item.UnitPriceMinor
		if l.quantity.GreaterThan(decimal.Zero) {
			unit = decimal.NewFromInt(l.amount).Div(l.quantity).Round(0).IntPart()
		}
		row, err := qtx.CreateSalesReturnItem(ctx, db.CreateSalesReturnItemParams{
			SalesReturnID:    ret.ID,
			WorkspaceID:      workspaceID,
			Description:      l.item.Description,
			CatalogueItemID:  l.item.ProductID,
			Quantity:         l.quantity,
			UnitPriceMinor:   unit,
			AmountMinor:      l.amount,
			RestockInventory: l.restock,
			OutletID:         outletParam,
		})
		if err != nil {
			return SalesReturnDetail{}, fmt.Errorf("save return item: %w", err)
		}
		saved = append(saved, row)
		if _, err := qtx.CreateSalesReturnLine(ctx, db.CreateSalesReturnLineParams{
			WorkspaceID: workspaceID, SalesReturnID: ret.ID, SalesReturnItemID: row.ID,
			SaleID: sale.ID, SaleItemID: l.item.ID, Quantity: l.quantity, AmountMinor: l.amount, Restocked: l.restock,
		}); err != nil {
			return SalesReturnDetail{}, fmt.Errorf("link return to sale line: %w", err)
		}
		if l.restock {
			if err := restockReturnedSaleLine(ctx, qtx, workspaceID, sale.ID, invoiceID, ret.ID, *l.product, l.item.VariantID, *location, l.quantity, retDate, currency); err != nil {
				return SalesReturnDetail{}, err
			}
		}
	}

	var creditPart int64
	switch {
	case moneyPart > 0 && action == "refund":
		if err := s.payReturnRefund(ctx, qtx, workspaceID, userID, sale, ret, refundPart, in); err != nil {
			return SalesReturnDetail{}, err
		}
	case moneyPart > 0 && action == "refund_later":
		creditPart = moneyPart
		if err := postBalancedPair(ctx, qtx, workspaceID, "sales_return", ret.ID, retDate, currency,
			"Refund owed for "+ret.ReturnNumber,
			db.CreateLedgerLineParams{AccountClass: "revenue", DebitMinor: moneyPart},
			db.CreateLedgerLineParams{AccountClass: "liability", CreditMinor: moneyPart}); err != nil {
			return SalesReturnDetail{}, err
		}
	}
	if action == "customer_credit" {
		creditPart = moneyPart
	} else if action == "refund" {
		creditPart = moneyPart - refundPart
	}
	if creditPart > 0 && action != "refund_later" {
		if err := s.recordReturnCredit(ctx, qtx, workspaceID, ret, creditPart, reason); err != nil {
			return SalesReturnDetail{}, err
		}
	}
	if owedPart > 0 {
		// The customer owes less: the sale counts this much as settled, revenue
		// goes down and so does what the customer owes.
		if invoiceID > 0 {
			_, err = qtx.UpdateInvoicePaidAmount(ctx, db.UpdateInvoicePaidAmountParams{ID: invoiceID, WorkspaceID: workspaceID, PaidAmountMinor: owedPart})
		} else {
			_, err = qtx.UpdateSalePaidAmount(ctx, db.UpdateSalePaidAmountParams{ID: sale.ID, WorkspaceID: workspaceID, PaidAmountMinor: owedPart})
		}
		if err != nil {
			return SalesReturnDetail{}, fmt.Errorf("reduce what is owed: %w", err)
		}
		if err := postBalancedPair(ctx, qtx, workspaceID, "sales_return", ret.ID, retDate, currency,
			fmt.Sprintf("Return %s: %s owes less", retNumber, sale.CustomerName),
			db.CreateLedgerLineParams{AccountClass: "revenue", DebitMinor: owedPart},
			db.CreateLedgerLineParams{AccountClass: "asset", CreditMinor: owedPart, Description: optionalPgText("Owed by customer")}); err != nil {
			return SalesReturnDetail{}, err
		}
	}
	if _, err := qtx.CreateSalesReturnSettlement(ctx, db.CreateSalesReturnSettlementParams{
		WorkspaceID: workspaceID, SalesReturnID: ret.ID, SaleID: sale.ID,
		CreditMinor: creditPart, OwedReductionMinor: owedPart,
	}); err != nil {
		return SalesReturnDetail{}, fmt.Errorf("save return split: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return SalesReturnDetail{}, err
	}
	return SalesReturnDetail{SalesReturn: ret, Items: saved}, nil
}

// restockReturnedSaleLine puts a returned item back at the sale's outlet and
// variant, valued at the average cost it left with on this sale.
func restockReturnedSaleLine(ctx context.Context, q *db.Queries, workspaceID, saleID, invoiceID, returnID int64, product db.Product, variantID pgtype.Int8, location db.InventoryLocation, qty decimal.Decimal, date time.Time, currency string) error {
	sourceType, sourceID := "sale", saleID
	if invoiceID > 0 {
		sourceType, sourceID = "invoice", invoiceID
	}
	movements, err := q.ListMovementsBySource(ctx, db.ListMovementsBySourceParams{WorkspaceID: workspaceID, SourceType: sourceType, SourceID: pgtype.Int8{Int64: sourceID, Valid: true}})
	if err != nil {
		return err
	}
	issuedQty := decimal.Zero
	var issuedValue int64
	for _, m := range movements {
		if m.MovementType != "sale" || m.ProductID != product.ID || (variantID.Valid && m.VariantID != variantID.Int64) {
			continue
		}
		issuedQty = issuedQty.Add(m.QuantityDelta.Neg())
		issuedValue += -m.ValueDeltaMinor
	}
	var value int64
	if issuedQty.GreaterThan(decimal.Zero) && issuedValue > 0 {
		value = decimal.NewFromInt(issuedValue).Div(issuedQty).Mul(qty).Round(0).IntPart()
		if value > issuedValue {
			value = issuedValue
		}
	}
	if _, err := q.UpsertInventoryBalance(ctx, db.UpsertInventoryBalanceParams{
		WorkspaceID: workspaceID, LocationID: location.ID, ProductID: product.ID, VariantID: variantID,
		QuantityOnHand: qty, ValueOnHandMinor: value,
	}); err != nil {
		return fmt.Errorf("restock %s: %w", product.Name, err)
	}
	movement, err := q.CreateInventoryMovement(ctx, db.CreateInventoryMovementParams{
		WorkspaceID: workspaceID, ProductID: product.ID, VariantID: variantID, LocationID: pgtype.Int8{Int64: location.ID, Valid: true},
		MovementType: "return", SourceType: "sales_return", SourceID: pgtype.Int8{Int64: returnID, Valid: true},
		QuantityDelta: qty, ValueDeltaMinor: value, OccurredOn: pgtype.Date{Time: date, Valid: true},
	})
	if err != nil {
		return fmt.Errorf("record stock movement for %s: %w", product.Name, err)
	}
	if value > 0 {
		// Stock comes back; the cost of goods posted on the sale is undone.
		return postStockLedger(ctx, q, workspaceID, "sales_return_stock", movement.ID, date, currency,
			fmt.Sprintf("%s returned to stock", product.Name), "asset", "expense", value)
	}
	return nil
}

// payReturnRefund pays the refund out of a money account: an outgoing payment,
// the account balance and a balanced ledger entry (revenue down, cash down).
// A cash refund made while the cashier has a till open (the one sent, or their
// own open till at the sale's outlet) is recorded against that till and paid
// from the till's cash account, so the till's expected cash stays right.
func (s *Service) payReturnRefund(ctx context.Context, qtx *db.Queries, workspaceID, userID int64, sale db.Sale, ret db.SalesReturn, amount int64, in CreateSalesReturnInput) error {
	account, err := qtx.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: in.RefundMoneyAccountID, WorkspaceID: workspaceID})
	if err != nil {
		return ErrForbiddenAccount
	}
	method := strings.ToLower(strings.TrimSpace(in.RefundMethod))
	if method == "" {
		method = "transfer"
		if account.AccountType == "cash" {
			method = "cash"
		}
	}
	if !posPaymentMethods[method] {
		return errors.New("refund method must be cash, transfer, card or other")
	}

	// Only cash refunds belong to a till; the till must be this cashier's own.
	var sessionParam pgtype.Int8
	if method == "cash" {
		var session db.PosSession
		found := false
		if in.PosSessionID > 0 {
			session, err = qtx.GetPosSession(ctx, db.GetPosSessionParams{WorkspaceID: workspaceID, ID: in.PosSessionID})
			if err != nil {
				return ErrPosSessionNotFound
			}
			if session.Status != "open" {
				return ErrPosSessionClosed
			}
			if session.OpenedByUserID != userID {
				return ErrPosNotYourTill
			}
			if sale.LocationID.Valid && session.OutletID != sale.LocationID.Int64 {
				return errors.New("this till is at another outlet. Refund from a till at the outlet the sale was made")
			}
			found = true
		} else {
			var outletParam pgtype.Int8
			if sale.LocationID.Valid {
				outletParam = sale.LocationID
			}
			session, err = qtx.GetCurrentPosSession(ctx, db.GetCurrentPosSessionParams{WorkspaceID: workspaceID, UserID: userID, OutletID: outletParam})
			if err == nil {
				found = true
			} else if !errors.Is(err, pgx.ErrNoRows) {
				return err
			}
		}
		if found {
			sessionParam = pgtype.Int8{Int64: session.ID, Valid: true}
			if account.ID != session.CashAccountID {
				account, err = qtx.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: session.CashAccountID, WorkspaceID: workspaceID})
				if err != nil {
					return ErrForbiddenAccount
				}
			}
		}
	} else if in.PosSessionID > 0 {
		return errors.New("only cash refunds come out of a till. Choose cash, or leave the till out")
	}
	if !account.IsActive || account.ArchivedAt.Valid {
		return fmt.Errorf("%s is closed. Choose another account", account.Name)
	}
	if account.Currency != sale.Currency {
		return fmt.Errorf("%s is in %s but the sale is in %s", account.Name, account.Currency, sale.Currency)
	}

	description := fmt.Sprintf("Refund for %s", ret.ReturnNumber)
	debitClass := "revenue"
	if ret.ActionTaken == "refund_later" {
		debitClass = "liability"
	}
	payment, err := qtx.CreatePayment(ctx, db.CreatePaymentParams{
		WorkspaceID:      workspaceID,
		Direction:        "outgoing",
		PaymentDate:      ret.ReturnDate,
		TotalAmountMinor: amount,
		Currency:         sale.Currency,
		CurrencyExponent: sale.CurrencyExponent,
		CounterpartyID:   sale.CustomerID,
		CounterpartyName: sale.CustomerName,
		Status:           "posted",
		Notes:            optionalPgText(description),
		Reference:        optionalPgText(ret.ReturnNumber),
		CreatedByUserID:  pgtype.Int8{Int64: userID, Valid: userID > 0},
	})
	if err != nil {
		return fmt.Errorf("record refund: %w", err)
	}
	if _, err := qtx.CreatePaymentLeg(ctx, db.CreatePaymentLegParams{PaymentID: payment.ID, WorkspaceID: workspaceID, MoneyAccountID: account.ID, AmountMinor: amount}); err != nil {
		return fmt.Errorf("record refund: %w", err)
	}
	if _, err := qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{ID: account.ID, WorkspaceID: workspaceID, CurrentBalanceMinor: -amount}); err != nil {
		return fmt.Errorf("update %s: %w", account.Name, err)
	}
	if err := postBalancedPair(ctx, qtx, workspaceID, "sales_return", ret.ID, ret.ReturnDate.Time, sale.Currency, description,
		db.CreateLedgerLineParams{AccountClass: debitClass, DebitMinor: amount},
		db.CreateLedgerLineParams{AccountClass: "asset", AccountID: pgtype.Int8{Int64: account.ID, Valid: true}, CreditMinor: amount},
	); err != nil {
		return err
	}
	if _, err := qtx.CreateSalesReturnRefund(ctx, db.CreateSalesReturnRefundParams{
		WorkspaceID: workspaceID, SalesReturnID: ret.ID, SaleID: pgtype.Int8{Int64: sale.ID, Valid: true},
		PaymentID: payment.ID, MoneyAccountID: account.ID, Method: method, AmountMinor: amount, PosSessionID: sessionParam,
	}); err != nil {
		return fmt.Errorf("record refund: %w", err)
	}
	return nil
}

// postBalancedPair writes a two-line ledger entry and checks debits equal credits.
func postBalancedPair(ctx context.Context, q *db.Queries, workspaceID int64, sourceType string, sourceID int64, date time.Time, currency, description string, debit, credit db.CreateLedgerLineParams) error {
	if debit.DebitMinor <= 0 || debit.DebitMinor != credit.CreditMinor || debit.CreditMinor != 0 || credit.DebitMinor != 0 {
		return ErrLedgerUnbalanced
	}
	entry, err := q.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
		WorkspaceID: workspaceID, SourceType: sourceType, SourceID: sourceID,
		EntryDate: pgtype.Date{Time: date, Valid: true}, Currency: currency,
		CurrencyExponent: int32(CurrencyExponent(currency)), Description: optionalPgText(description),
	})
	if err != nil {
		return fmt.Errorf("post ledger: %w", err)
	}
	for _, line := range []db.CreateLedgerLineParams{debit, credit} {
		line.LedgerEntryID = entry.ID
		line.WorkspaceID = workspaceID
		if !line.Description.Valid {
			line.Description = optionalPgText(description)
		}
		if _, err := q.CreateLedgerLine(ctx, line); err != nil {
			return fmt.Errorf("post ledger: %w", err)
		}
	}
	return nil
}

// saleMoneyAvailableForReturn is the money the customer paid on a sale that has
// not already gone back to them: paid − refunds − store credit from returns −
// the part of earlier returns that only reduced what they owed (that part was
// added to paid_amount_minor, so it is taken off here).
func saleMoneyAvailableForReturn(ctx context.Context, q *db.Queries, workspaceID int64, sale db.Sale) (int64, error) {
	refunded, err := q.GetRefundedTotalBySale(ctx, db.GetRefundedTotalBySaleParams{WorkspaceID: workspaceID, SaleID: pgtype.Int8{Int64: sale.ID, Valid: true}})
	if err != nil {
		return 0, err
	}
	settled, err := q.GetSaleReturnSettlementTotals(ctx, db.GetSaleReturnSettlementTotalsParams{WorkspaceID: workspaceID, SaleID: sale.ID})
	if err != nil {
		return 0, err
	}
	available := sale.PaidAmountMinor - refunded - settled.CreditMinor - settled.OwedReductionMinor
	if available < 0 {
		available = 0
	}
	return available, nil
}

func (s *Service) settleDeferredReturn(ctx context.Context, workspaceID, userID int64, in CreateSalesReturnInput) (SalesReturnDetail, error) {
	date, err := time.Parse("2006-01-02", in.ReturnDate)
	if err != nil {
		return SalesReturnDetail{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return SalesReturnDetail{}, err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	if _, err := q.LockSaleForReturn(ctx, db.LockSaleForReturnParams{WorkspaceID: workspaceID, ID: in.SaleID}); err != nil {
		return SalesReturnDetail{}, ErrNotFound
	}
	ret, err := q.GetSalesReturnByID(ctx, db.GetSalesReturnByIDParams{WorkspaceID: workspaceID, ID: in.SettleReturnID})
	if err != nil || !ret.SaleID.Valid || ret.SaleID.Int64 != in.SaleID || ret.ActionTaken != "refund_later" {
		return SalesReturnDetail{}, ErrNotFound
	}
	if ret.Status == "refunded" {
		return s.GetSalesReturn(ctx, workspaceID, ret.ID)
	}
	var amount int64
	if err := tx.QueryRow(ctx, `SELECT credit_minor FROM sales_return_settlements
		WHERE workspace_id = $1 AND sale_id = $2 AND sales_return_id = $3`, workspaceID, in.SaleID, ret.ID).Scan(&amount); err != nil {
		return SalesReturnDetail{}, err
	}
	if amount <= 0 || ret.Status != "issued" {
		return SalesReturnDetail{}, errors.New("there is no pending refund for this return")
	}
	sale, err := q.GetSaleByID(ctx, db.GetSaleByIDParams{WorkspaceID: workspaceID, ID: in.SaleID})
	if err != nil {
		return SalesReturnDetail{}, err
	}
	// Use the payout date for cash and ledger entries, preserving the return date.
	ret.ReturnDate = pgtype.Date{Time: date, Valid: true}
	if err := s.payReturnRefund(ctx, q, workspaceID, userID, sale, ret, amount, in); err != nil {
		return SalesReturnDetail{}, err
	}
	if _, err := tx.Exec(ctx, `UPDATE sales_return_settlements SET credit_minor = 0
		WHERE workspace_id = $1 AND sale_id = $2 AND sales_return_id = $3`, workspaceID, sale.ID, ret.ID); err != nil {
		return SalesReturnDetail{}, err
	}
	if _, err := tx.Exec(ctx, `UPDATE sales_returns SET status = 'refunded', updated_at = now()
		WHERE workspace_id = $1 AND id = $2`, workspaceID, ret.ID); err != nil {
		return SalesReturnDetail{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return SalesReturnDetail{}, err
	}
	return s.GetSalesReturn(ctx, workspaceID, ret.ID)
}

func (s *Service) recordReturnCredit(ctx context.Context, q *db.Queries, workspaceID int64, ret db.SalesReturn, amount int64, reason string) error {
	credit, err := q.UpsertCustomerCredit(ctx, db.UpsertCustomerCreditParams{
		WorkspaceID: workspaceID, CustomerID: ret.CustomerID.Int64, Currency: ret.Currency, BalanceMinor: amount,
	})
	if err != nil {
		return fmt.Errorf("credit customer: %w", err)
	}
	if _, err := q.CreateCustomerCreditTransaction(ctx, db.CreateCustomerCreditTransactionParams{
		WorkspaceID: workspaceID, CreditID: credit.ID, Direction: "credit", AmountMinor: amount,
		SourceType: "sales_return", SourceID: pgtype.Int8{Int64: ret.ID, Valid: true},
		Notes: optionalPgText(fmt.Sprintf("Credit from %s: %s", ret.ReturnNumber, reason)),
	}); err != nil {
		return fmt.Errorf("credit customer: %w", err)
	}
	return postBalancedPair(ctx, q, workspaceID, "sales_return", ret.ID, ret.ReturnDate.Time, ret.Currency,
		fmt.Sprintf("Credit %s issued to %s", ret.ReturnNumber, ret.CustomerName),
		db.CreateLedgerLineParams{AccountClass: "revenue", DebitMinor: amount},
		db.CreateLedgerLineParams{AccountClass: "liability", CreditMinor: amount})
}
