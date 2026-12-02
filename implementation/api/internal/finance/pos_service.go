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

// Point of sale: till sessions, the counter catalogue, counter sales and receipts.
// A counter sale is an ordinary sale (same stock, cost of goods and ledger path)
// with source 'pos' plus a pos_sales row for the till, receipt and change.

var (
	ErrPosSessionNotFound = errors.New("till not found")
	ErrPosSessionClosed   = errors.New("this till is closed. Open a till to keep selling")
	ErrPosNotYourTill     = errors.New("this till was opened by someone else. Open your own till to sell")
	ErrPosNoCashAccount   = errors.New("add a cash account in Money before opening a till")
	ErrPosPaymentsShort   = errors.New("the payments do not cover the total")
	ErrPosPaymentsOver    = errors.New("the payments are more than the total. Only cash can be more, and the rest is given back as change")
	ErrPosTenderedShort   = errors.New("cash given is less than the cash part of the payment")
)

var posPaymentMethods = map[string]bool{"cash": true, "transfer": true, "card": true, "other": true}

const posMaxPayments = 6

// ---------------- views ----------------

type PosSessionView struct {
	ID                int64      `json:"id"`
	Status            string     `json:"status"`
	OutletID          int64      `json:"outlet_id"`
	OutletName        string     `json:"outlet_name"`
	CashAccountID     int64      `json:"cash_account_id"`
	CashAccountName   string     `json:"cash_account_name"`
	Currency          string     `json:"currency"`
	CurrencyExponent  int32      `json:"currency_exponent"`
	OpenedByUserID    int64      `json:"opened_by_user_id"`
	OpenedAt          time.Time  `json:"opened_at"`
	OpeningFloatMinor int64      `json:"opening_float_minor,string"`
	ClosedAt          *time.Time `json:"closed_at,omitempty"`
	CountedCashMinor  *int64     `json:"counted_cash_minor,string,omitempty"`
	ExpectedCashMinor *int64     `json:"expected_cash_minor,string,omitempty"`
	DifferenceMinor   *int64     `json:"difference_minor,string,omitempty"`
	Note              string     `json:"note"`
}

type PosMethodTotal struct {
	Method     string `json:"method"`
	TotalMinor int64  `json:"total_minor,string"`
	Count      int64  `json:"count"`
}

type PosSessionSummary struct {
	Session           PosSessionView   `json:"session"`
	SalesCount        int64            `json:"sales_count"`
	SalesTotalMinor   int64            `json:"sales_total_minor,string"`
	DiscountMinor     int64            `json:"discount_minor,string"`
	Payments          []PosMethodTotal `json:"payments"`
	Refunds           []PosMethodTotal `json:"refunds"`
	CashSalesMinor    int64            `json:"cash_sales_minor,string"`
	CashRefundsMinor  int64            `json:"cash_refunds_minor,string"`
	ExpectedCashMinor int64            `json:"expected_cash_minor,string"`
}

type PosCatalogueVariant struct {
	ID                int64  `json:"id"`
	Name              string `json:"name"`
	Sku               string `json:"sku"`
	Barcode           string `json:"barcode"`
	PriceMinor        int64  `json:"price_minor,string"`
	Price             string `json:"price"`
	Currency          string `json:"currency"`
	AvailableQuantity string `json:"available_quantity"`
	IsDefault         bool   `json:"is_default"`
}

type PosCatalogueItem struct {
	ProductID     int64                 `json:"product_id"`
	Name          string                `json:"name"`
	Kind          string                `json:"kind"`
	UnitName      string                `json:"unit_name"`
	ImageURL      string                `json:"image_url"`
	CollectionIDs []int64               `json:"collection_ids"`
	TracksStock   bool                  `json:"tracks_stock"`
	HasOptions    bool                  `json:"has_options"`
	Variants      []PosCatalogueVariant `json:"variants"`
}

type PosBarcodeMatch struct {
	ProductID int64 `json:"product_id"`
	VariantID int64 `json:"variant_id"`
}

type PosCatalogueResult struct {
	Items        []PosCatalogueItem `json:"items"`
	NextBeforeID *int64             `json:"next_before_id"`
	Match        *PosBarcodeMatch   `json:"match,omitempty"`
}

type PosReceiptLine struct {
	Description    string `json:"description"`
	Quantity       string `json:"quantity"`
	UnitPriceMinor int64  `json:"unit_price_minor,string"`
	AmountMinor    int64  `json:"amount_minor,string"`
}

type PosReceiptPayment struct {
	Method      string `json:"method"`
	AccountName string `json:"account_name"`
	AmountMinor int64  `json:"amount_minor,string"`
}

type PosReceipt struct {
	SaleID             int64               `json:"sale_id"`
	SessionID          int64               `json:"session_id"`
	ReceiptNumber      string              `json:"receipt_number"`
	BusinessName       string              `json:"business_name"`
	BusinessAddress    string              `json:"business_address"`
	BusinessPhone      string              `json:"business_phone"`
	LogoURL            string              `json:"logo_url"`
	OutletName         string              `json:"outlet_name"`
	OutletAddress      string              `json:"outlet_address"`
	OutletPhone        string              `json:"outlet_phone"`
	CashierName        string              `json:"cashier_name"`
	CustomerName       string              `json:"customer_name"`
	Currency           string              `json:"currency"`
	CurrencyExponent   int32               `json:"currency_exponent"`
	SaleStatus         string              `json:"sale_status"`
	IssuedAt           time.Time           `json:"issued_at"`
	Lines              []PosReceiptLine    `json:"lines"`
	SubtotalMinor      int64               `json:"subtotal_minor,string"`
	LineDiscountMinor  int64               `json:"line_discount_minor,string"`
	OrderDiscountMinor int64               `json:"order_discount_minor,string"`
	TotalMinor         int64               `json:"total_minor,string"`
	Payments           []PosReceiptPayment `json:"payments"`
	CashTenderedMinor  int64               `json:"cash_tendered_minor,string"`
	ChangeDueMinor     int64               `json:"change_due_minor,string"`
}

type PosSaleResult struct {
	Sale    SaleDetail `json:"sale"`
	Receipt PosReceipt `json:"receipt"`
}

// ---------------- inputs ----------------

type OpenPosSessionInput struct {
	OutletID      int64  `json:"outlet_id" binding:"required"`
	OpeningFloat  string `json:"opening_float"`
	CashAccountID int64  `json:"cash_account_id"`
	Note          string `json:"note"`
}

type ClosePosSessionInput struct {
	CountedCash string `json:"counted_cash" binding:"required"`
	Note        string `json:"note"`
}

type PosCatalogueFilter struct {
	OutletID     int64  `form:"outlet_id"`
	Q            string `form:"q"`
	Barcode      string `form:"barcode"`
	CollectionID int64  `form:"collection_id"`
	BeforeID     int64  `form:"before_id"`
	Limit        int32  `form:"limit"`
}

type PosSaleLineInput struct {
	ProductID int64  `json:"product_id"`
	VariantID int64  `json:"variant_id"`
	Quantity  string `json:"quantity"`
	UnitPrice string `json:"unit_price"` // optional; the variant's price is used when empty
	Discount  string `json:"discount"`   // optional amount off this line
}

type PosPaymentInput struct {
	Method         string `json:"method"`
	MoneyAccountID int64  `json:"money_account_id"`
	Amount         string `json:"amount"`
}

type CreatePosSaleInput struct {
	SessionID      int64              `json:"session_id" binding:"required"`
	Lines          []PosSaleLineInput `json:"lines"`
	Discount       string             `json:"discount"`
	CustomerID     *int64             `json:"customer_id"`
	CustomerName   string             `json:"customer_name"`
	Payments       []PosPaymentInput  `json:"payments"`
	CashTendered   string             `json:"cash_tendered"`
	Note           string             `json:"note"`
	IdempotencyKey string             `json:"idempotency_key"`
}

// ---------------- helpers ----------------

func int8Ptr(v pgtype.Int8) *int64 {
	if !v.Valid {
		return nil
	}
	n := v.Int64
	return &n
}

// parseOptionalMinor reads an optional major-unit amount; empty means zero.
func parseOptionalMinor(raw string, exponent int, field string) (int64, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, nil
	}
	if isZeroMajorAmount(raw, exponent) {
		return 0, nil
	}
	v, err := ParseMajorToMinor(raw, exponent)
	if err != nil || v < 0 {
		return 0, fmt.Errorf("%s must be an amount, like 1500", field)
	}
	return v, nil
}

func parseNonNegativeRequiredMinor(raw string, exponent int, msg string) (int64, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, errors.New(msg)
	}
	if isZeroMajorAmount(raw, exponent) {
		return 0, nil
	}
	v, err := ParseMajorToMinor(raw, exponent)
	if err != nil || v < 0 {
		return 0, errors.New(msg)
	}
	return v, nil
}

func isZeroMajorAmount(raw string, exponent int) bool {
	if raw == "" {
		return false
	}
	parts := strings.Split(raw, ".")
	if len(parts) > 2 {
		return false
	}
	if parts[0] == "" {
		return false
	}
	for i := 0; i < len(parts[0]); i++ {
		if parts[0][i] != '0' {
			return false
		}
	}
	if len(parts) == 2 {
		if len(parts[1]) == 0 || len(parts[1]) > exponent {
			return false
		}
		for i := 0; i < len(parts[1]); i++ {
			if parts[1][i] != '0' {
				return false
			}
		}
	}
	return true
}

func (s *Service) workspaceCurrencyAndZone(ctx context.Context, workspaceID int64) (string, *time.Location) {
	currency := "NGN"
	loc := time.UTC
	if profile, err := s.queries.GetWorkspaceProfile(ctx, workspaceID); err == nil {
		if profile.BaseCurrency != "" {
			currency = strings.ToUpper(profile.BaseCurrency)
		}
		if z, zErr := time.LoadLocation(profile.Timezone); zErr == nil && profile.Timezone != "" {
			loc = z
		}
	}
	return currency, loc
}

func (s *Service) posSessionView(ctx context.Context, q *db.Queries, session db.PosSession) PosSessionView {
	view := PosSessionView{
		ID:                session.ID,
		Status:            session.Status,
		OutletID:          session.OutletID,
		CashAccountID:     session.CashAccountID,
		Currency:          session.Currency,
		CurrencyExponent:  session.CurrencyExponent,
		OpenedByUserID:    session.OpenedByUserID,
		OpenedAt:          session.OpenedAt.Time,
		OpeningFloatMinor: session.OpeningFloatMinor,
		ClosedAt:          timePtr(session.ClosedAt),
		CountedCashMinor:  int8Ptr(session.CountedCashMinor),
		ExpectedCashMinor: int8Ptr(session.ExpectedCashMinor),
		DifferenceMinor:   int8Ptr(session.DifferenceMinor),
		Note:              session.Note.String,
	}
	if loc, err := q.GetInventoryLocation(ctx, db.GetInventoryLocationParams{WorkspaceID: session.WorkspaceID, ID: session.OutletID}); err == nil {
		view.OutletName = loc.Name
	}
	if acc, err := q.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: session.CashAccountID, WorkspaceID: session.WorkspaceID}); err == nil {
		view.CashAccountName = acc.Name
	}
	return view
}

// ---------------- till sessions ----------------

// OpenPosSession opens a till at an outlet. If this person already has an open
// till there, that till is returned unchanged, so a retry never opens two.
func (s *Service) OpenPosSession(ctx context.Context, workspaceID, userID int64, in OpenPosSessionInput) (PosSessionView, error) {
	if in.OutletID <= 0 {
		return PosSessionView{}, errors.New("choose the outlet for this till")
	}
	outlet, err := s.queries.GetInventoryLocation(ctx, db.GetInventoryLocationParams{WorkspaceID: workspaceID, ID: in.OutletID})
	if errors.Is(err, pgx.ErrNoRows) {
		return PosSessionView{}, ErrNotFound
	}
	if err != nil {
		return PosSessionView{}, err
	}
	if !outlet.IsActive {
		return PosSessionView{}, fmt.Errorf("%s is not active. Choose another outlet", outlet.Name)
	}

	if existing, err := s.queries.GetCurrentPosSession(ctx, db.GetCurrentPosSessionParams{
		WorkspaceID: workspaceID, UserID: userID, OutletID: pgtype.Int8{Int64: outlet.ID, Valid: true},
	}); err == nil {
		return s.posSessionView(ctx, s.queries, existing), nil
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return PosSessionView{}, err
	}

	currency, _ := s.workspaceCurrencyAndZone(ctx, workspaceID)
	exponent := CurrencyExponent(currency)
	float, err := parseOptionalMinor(in.OpeningFloat, exponent, "opening cash")
	if err != nil {
		return PosSessionView{}, err
	}

	var cashAccount db.MoneyAccount
	if in.CashAccountID > 0 {
		cashAccount, err = s.queries.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: in.CashAccountID, WorkspaceID: workspaceID})
		if err != nil {
			return PosSessionView{}, ErrForbiddenAccount
		}
	} else {
		cashAccount, err = s.queries.GetFirstCashMoneyAccount(ctx, workspaceID)
		if errors.Is(err, pgx.ErrNoRows) {
			return PosSessionView{}, ErrPosNoCashAccount
		}
		if err != nil {
			return PosSessionView{}, err
		}
	}
	if !cashAccount.IsActive || cashAccount.ArchivedAt.Valid {
		return PosSessionView{}, fmt.Errorf("%s is closed. Choose another cash account", cashAccount.Name)
	}
	if cashAccount.Currency != currency {
		return PosSessionView{}, fmt.Errorf("%s is in %s but the till sells in %s", cashAccount.Name, cashAccount.Currency, currency)
	}

	session, err := s.queries.CreatePosSession(ctx, db.CreatePosSessionParams{
		WorkspaceID:       workspaceID,
		OutletID:          outlet.ID,
		CashAccountID:     cashAccount.ID,
		Currency:          currency,
		CurrencyExponent:  int32(exponent),
		OpenedByUserID:    userID,
		OpeningFloatMinor: float,
		Note:              optionalPgText(strings.TrimSpace(in.Note)),
	})
	if isUniqueViolation(err) {
		// Opened at the same moment by another request: return that till.
		existing, getErr := s.queries.GetCurrentPosSession(ctx, db.GetCurrentPosSessionParams{
			WorkspaceID: workspaceID, UserID: userID, OutletID: pgtype.Int8{Int64: outlet.ID, Valid: true},
		})
		if getErr != nil {
			return PosSessionView{}, getErr
		}
		return s.posSessionView(ctx, s.queries, existing), nil
	}
	if err != nil {
		return PosSessionView{}, fmt.Errorf("open till: %w", err)
	}
	return s.posSessionView(ctx, s.queries, session), nil
}

// GetCurrentPosSession returns this person's open till, at an outlet if given.
func (s *Service) GetCurrentPosSession(ctx context.Context, workspaceID, userID, outletID int64) (*PosSessionSummary, error) {
	var outletParam pgtype.Int8
	if outletID > 0 {
		outletParam = pgtype.Int8{Int64: outletID, Valid: true}
	}
	session, err := s.queries.GetCurrentPosSession(ctx, db.GetCurrentPosSessionParams{WorkspaceID: workspaceID, UserID: userID, OutletID: outletParam})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	summary, err := s.posSessionSummary(ctx, s.queries, session)
	if err != nil {
		return nil, err
	}
	return &summary, nil
}

func (s *Service) GetPosSessionSummary(ctx context.Context, workspaceID, sessionID int64) (PosSessionSummary, error) {
	session, err := s.queries.GetPosSession(ctx, db.GetPosSessionParams{WorkspaceID: workspaceID, ID: sessionID})
	if errors.Is(err, pgx.ErrNoRows) {
		return PosSessionSummary{}, ErrPosSessionNotFound
	}
	if err != nil {
		return PosSessionSummary{}, err
	}
	return s.posSessionSummary(ctx, s.queries, session)
}

// posSessionSummary works out sales, payments and refunds for a till.
// Expected cash = opening cash + cash kept from sales − cash refunds.
func (s *Service) posSessionSummary(ctx context.Context, q *db.Queries, session db.PosSession) (PosSessionSummary, error) {
	sales, err := q.GetPosSessionSalesSummary(ctx, db.GetPosSessionSalesSummaryParams{WorkspaceID: session.WorkspaceID, PosSessionID: session.ID})
	if err != nil {
		return PosSessionSummary{}, err
	}
	paymentRows, err := q.ListPosSessionPaymentTotals(ctx, db.ListPosSessionPaymentTotalsParams{WorkspaceID: session.WorkspaceID, PosSessionID: session.ID})
	if err != nil {
		return PosSessionSummary{}, err
	}
	refundRows, err := q.ListPosSessionRefundTotals(ctx, db.ListPosSessionRefundTotalsParams{WorkspaceID: session.WorkspaceID, PosSessionID: pgtype.Int8{Int64: session.ID, Valid: true}})
	if err != nil {
		return PosSessionSummary{}, err
	}
	summary := PosSessionSummary{
		Session:         s.posSessionView(ctx, q, session),
		SalesCount:      sales.SalesCount,
		SalesTotalMinor: sales.TotalMinor,
		DiscountMinor:   sales.DiscountMinor,
		Payments:        make([]PosMethodTotal, 0, len(paymentRows)),
		Refunds:         make([]PosMethodTotal, 0, len(refundRows)),
	}
	for _, row := range paymentRows {
		summary.Payments = append(summary.Payments, PosMethodTotal{Method: row.Method, TotalMinor: row.TotalMinor, Count: row.PaymentCount})
		if row.Method == "cash" {
			summary.CashSalesMinor += row.TotalMinor
		}
	}
	for _, row := range refundRows {
		summary.Refunds = append(summary.Refunds, PosMethodTotal{Method: row.Method, TotalMinor: row.TotalMinor, Count: row.RefundCount})
		if row.Method == "cash" {
			summary.CashRefundsMinor += row.TotalMinor
		}
	}
	summary.ExpectedCashMinor = session.OpeningFloatMinor + summary.CashSalesMinor - summary.CashRefundsMinor
	return summary, nil
}

// ClosePosSession closes a till with the cash counted. A difference from the
// expected cash is stored and posted to the ledger as over or short, balanced
// against the till's cash account.
func (s *Service) ClosePosSession(ctx context.Context, workspaceID, userID, sessionID int64, in ClosePosSessionInput) (PosSessionSummary, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return PosSessionSummary{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	session, err := qtx.GetPosSessionForUpdate(ctx, db.GetPosSessionForUpdateParams{WorkspaceID: workspaceID, ID: sessionID})
	if errors.Is(err, pgx.ErrNoRows) {
		return PosSessionSummary{}, ErrPosSessionNotFound
	}
	if err != nil {
		return PosSessionSummary{}, err
	}
	if session.Status != "open" {
		// Closing twice returns the closed till as it is.
		return s.posSessionSummary(ctx, s.queries, session)
	}
	exponent := int(session.CurrencyExponent)
	counted, err := parseNonNegativeRequiredMinor(in.CountedCash, exponent, "cash counted must be an amount, like 25000")
	if err != nil {
		return PosSessionSummary{}, err
	}

	summary, err := s.posSessionSummary(ctx, qtx, session)
	if err != nil {
		return PosSessionSummary{}, err
	}
	expected := summary.ExpectedCashMinor
	difference := counted - expected

	if difference != 0 {
		account, err := qtx.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: session.CashAccountID, WorkspaceID: workspaceID})
		if err != nil {
			return PosSessionSummary{}, ErrForbiddenAccount
		}
		amount := difference
		description := fmt.Sprintf("Till over at %s", summary.Session.OutletName)
		if difference < 0 {
			amount = -difference
			description = fmt.Sprintf("Till short at %s", summary.Session.OutletName)
		}
		entry, err := qtx.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
			WorkspaceID:      workspaceID,
			SourceType:       "pos_till_variance",
			SourceID:         session.ID,
			EntryDate:        pgtype.Date{Time: time.Now().UTC(), Valid: true},
			Currency:         session.Currency,
			CurrencyExponent: session.CurrencyExponent,
			Description:      optionalPgText(description),
		})
		if err != nil {
			return PosSessionSummary{}, fmt.Errorf("post till difference: %w", err)
		}
		cashLine := db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID, WorkspaceID: workspaceID,
			AccountID:    pgtype.Int8{Int64: account.ID, Valid: true},
			AccountClass: "asset", Description: optionalPgText(description + ": " + account.Name),
		}
		otherLine := db.CreateLedgerLineParams{LedgerEntryID: entry.ID, WorkspaceID: workspaceID, Description: optionalPgText(description)}
		if difference > 0 {
			cashLine.DebitMinor = amount
			otherLine.AccountClass = "revenue"
			otherLine.CreditMinor = amount
		} else {
			cashLine.CreditMinor = amount
			otherLine.AccountClass = "expense"
			otherLine.DebitMinor = amount
		}
		first, err := qtx.CreateLedgerLine(ctx, cashLine)
		if err != nil {
			return PosSessionSummary{}, err
		}
		second, err := qtx.CreateLedgerLine(ctx, otherLine)
		if err != nil {
			return PosSessionSummary{}, err
		}
		if first.DebitMinor+second.DebitMinor != first.CreditMinor+second.CreditMinor {
			return PosSessionSummary{}, ErrLedgerUnbalanced
		}
		if _, err := qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID: account.ID, WorkspaceID: workspaceID, CurrentBalanceMinor: difference,
		}); err != nil {
			return PosSessionSummary{}, fmt.Errorf("update cash account: %w", err)
		}
	}

	var noteParam pgtype.Text
	if note := strings.TrimSpace(in.Note); note != "" {
		noteParam = pgtype.Text{String: note, Valid: true}
	}
	closed, err := qtx.ClosePosSession(ctx, db.ClosePosSessionParams{
		ClosedByUserID:    pgtype.Int8{Int64: userID, Valid: userID > 0},
		CountedCashMinor:  pgtype.Int8{Int64: counted, Valid: true},
		ExpectedCashMinor: pgtype.Int8{Int64: expected, Valid: true},
		DifferenceMinor:   pgtype.Int8{Int64: difference, Valid: true},
		Note:              noteParam,
		WorkspaceID:       workspaceID,
		ID:                session.ID,
	})
	if err != nil {
		return PosSessionSummary{}, fmt.Errorf("close till: %w", err)
	}
	result, err := s.posSessionSummary(ctx, qtx, closed)
	if err != nil {
		return PosSessionSummary{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return PosSessionSummary{}, err
	}
	return result, nil
}

// ---------------- catalogue ----------------

// ListPosCatalogue returns active products with their sellable variants, prices,
// first image and the stock available at the till's outlet, newest first.
// A barcode (or exact SKU) returns the one product and marks the exact variant.
func (s *Service) ListPosCatalogue(ctx context.Context, workspaceID int64, f PosCatalogueFilter) (PosCatalogueResult, error) {
	location, err := inventoryLocationFor(ctx, s.queries, workspaceID, f.OutletID)
	if err != nil {
		return PosCatalogueResult{}, err
	}
	limit := f.Limit
	if limit <= 0 || limit > 100 {
		limit = 48
	}
	params := db.ListPosCatalogueProductsParams{WorkspaceID: workspaceID, RowLimit: limit}
	barcode := strings.TrimSpace(f.Barcode)
	if barcode != "" {
		params.Barcode = pgtype.Text{String: barcode, Valid: true}
		params.RowLimit = 5
	} else {
		params.Search = searchParam(f.Q)
		if f.CollectionID > 0 {
			params.CollectionID = pgtype.Int8{Int64: f.CollectionID, Valid: true}
		}
		if f.BeforeID > 0 {
			params.BeforeID = pgtype.Int8{Int64: f.BeforeID, Valid: true}
		}
	}
	products, err := s.queries.ListPosCatalogueProducts(ctx, params)
	if err != nil {
		return PosCatalogueResult{}, err
	}
	result := PosCatalogueResult{Items: make([]PosCatalogueItem, 0, len(products))}
	if len(products) == 0 {
		return result, nil
	}
	ids := make([]int64, 0, len(products))
	for _, p := range products {
		ids = append(ids, p.ID)
	}
	variants, err := s.queries.ListPosCatalogueVariants(ctx, db.ListPosCatalogueVariantsParams{LocationID: location.ID, WorkspaceID: workspaceID, ProductIds: ids})
	if err != nil {
		return PosCatalogueResult{}, err
	}
	byProduct := map[int64][]db.ListPosCatalogueVariantsRow{}
	for _, v := range variants {
		byProduct[v.ProductID] = append(byProduct[v.ProductID], v)
	}
	for _, p := range products {
		rows := byProduct[p.ID]
		hasOptions := false
		for _, v := range rows {
			if !v.IsDefault {
				hasOptions = true
				break
			}
		}
		item := PosCatalogueItem{
			ProductID:     p.ID,
			Name:          p.Name,
			Kind:          p.Kind,
			UnitName:      p.UnitName,
			CollectionIDs: p.CollectionIds,
			TracksStock:   p.Kind == "stock_tracked",
			HasOptions:    hasOptions,
			Variants:      make([]PosCatalogueVariant, 0, len(rows)),
		}
		if item.CollectionIDs == nil {
			item.CollectionIDs = []int64{}
		}
		if images := decodeImages(p.ImageUrls); len(images) > 0 {
			item.ImageURL = images[0]
		}
		for _, v := range rows {
			if hasOptions && v.IsDefault {
				continue // a product with options sells through its options
			}
			available := v.AvailableQuantity
			if available.IsNegative() {
				available = decimal.Zero
			}
			cv := PosCatalogueVariant{
				ID:                v.ID,
				Name:              v.Name,
				Sku:               v.Sku.String,
				Barcode:           v.Barcode.String,
				PriceMinor:        v.SellingPriceMinor,
				Price:             formatMinorString(v.SellingPriceMinor, v.CurrencyExponent),
				Currency:          v.Currency,
				AvailableQuantity: available.String(),
				IsDefault:         v.IsDefault,
			}
			item.Variants = append(item.Variants, cv)
			if barcode != "" && result.Match == nil &&
				(strings.EqualFold(v.Barcode.String, barcode) || strings.EqualFold(v.Sku.String, barcode)) {
				result.Match = &PosBarcodeMatch{ProductID: p.ID, VariantID: v.ID}
			}
		}
		if len(item.Variants) == 0 {
			continue
		}
		result.Items = append(result.Items, item)
	}
	if barcode == "" && int32(len(products)) == limit {
		last := products[len(products)-1].ID
		result.NextBeforeID = &last
	}
	return result, nil
}

// ---------------- counter sale ----------------

type posPreparedPayment struct {
	method  string
	account db.MoneyAccount
	amount  int64
}

// CreatePosSale rings up a counter sale in one request: lines, discounts,
// customer and split payments. It reuses the sale path (stock leaves the till's
// outlet, overselling is blocked, cost of goods is posted, the payment posts
// revenue), then records the receipt and the change due.
func (s *Service) CreatePosSale(ctx context.Context, workspaceID, userID int64, in CreatePosSaleInput) (PosSaleResult, error) {
	key := strings.TrimSpace(in.IdempotencyKey)
	if key == "" {
		return PosSaleResult{}, errors.New("idempotency_key is required")
	}
	if existing, err := s.queries.GetPosSaleByIdempotency(ctx, db.GetPosSaleByIdempotencyParams{WorkspaceID: workspaceID, IdempotencyKey: key}); err == nil {
		return s.posSaleResult(ctx, workspaceID, existing.SaleID)
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return PosSaleResult{}, err
	}

	session, err := s.queries.GetPosSession(ctx, db.GetPosSessionParams{WorkspaceID: workspaceID, ID: in.SessionID})
	if errors.Is(err, pgx.ErrNoRows) {
		return PosSaleResult{}, ErrPosSessionNotFound
	}
	if err != nil {
		return PosSaleResult{}, err
	}
	if session.Status != "open" {
		return PosSaleResult{}, ErrPosSessionClosed
	}
	if session.OpenedByUserID != userID {
		return PosSaleResult{}, ErrPosNotYourTill
	}
	if len(in.Lines) == 0 {
		return PosSaleResult{}, errors.New("add at least one item")
	}
	currency := session.Currency
	exponent := int(session.CurrencyExponent)

	// Lines: the variant's price unless the till gives one.
	stockLines := make([]StockLineInput, 0, len(in.Lines))
	lineDiscounts := make([]int64, 0, len(in.Lines))
	for index, line := range in.Lines {
		if line.ProductID <= 0 {
			return PosSaleResult{}, fmt.Errorf("item %d: choose a product", index+1)
		}
		product, err := s.queries.GetProductByID(ctx, db.GetProductByIDParams{WorkspaceID: workspaceID, ID: line.ProductID})
		if errors.Is(err, pgx.ErrNoRows) {
			return PosSaleResult{}, fmt.Errorf("item %d: product not found", index+1)
		}
		if err != nil {
			return PosSaleResult{}, err
		}
		if product.Status != "active" || product.ArchivedAt.Valid {
			return PosSaleResult{}, fmt.Errorf("%s is not for sale right now", product.Name)
		}
		var selected pgtype.Int8
		if line.VariantID > 0 {
			selected = pgtype.Int8{Int64: line.VariantID, Valid: true}
		}
		variantID, err := stockVariant(ctx, s.queries, workspaceID, product, selected)
		if err != nil {
			return PosSaleResult{}, fmt.Errorf("item %d: %w", index+1, err)
		}
		unitPrice := strings.TrimSpace(line.UnitPrice)
		if unitPrice == "" {
			variant, err := s.queries.GetVariantByID(ctx, db.GetVariantByIDParams{WorkspaceID: workspaceID, ID: variantID.Int64})
			if err != nil {
				return PosSaleResult{}, err
			}
			if variant.Currency != "" && variant.Currency != currency {
				return PosSaleResult{}, fmt.Errorf("%s is priced in %s but the till sells in %s", product.Name, variant.Currency, currency)
			}
			unitPrice = formatMinorString(variant.SellingPriceMinor, int32(exponent))
		}
		pid, vid := product.ID, variantID.Int64
		stockLines = append(stockLines, StockLineInput{ProductID: &pid, VariantID: &vid, Quantity: line.Quantity, UnitPrice: unitPrice})
		discount, err := parseOptionalMinor(line.Discount, exponent, fmt.Sprintf("item %d discount", index+1))
		if err != nil {
			return PosSaleResult{}, err
		}
		lineDiscounts = append(lineDiscounts, discount)
	}
	items, subtotal, err := prepareStockLines(ctx, s.queries, workspaceID, stockLines, exponent)
	if err != nil {
		return PosSaleResult{}, err
	}
	var lineDiscountTotal int64
	for i := range items {
		if lineDiscounts[i] > items[i].amountMinor {
			return PosSaleResult{}, fmt.Errorf("the discount on %s is more than the line", items[i].description)
		}
		items[i].amountMinor -= lineDiscounts[i]
		lineDiscountTotal += lineDiscounts[i]
	}
	afterLines := subtotal - lineDiscountTotal
	orderDiscount, err := parseOptionalMinor(in.Discount, exponent, "discount")
	if err != nil {
		return PosSaleResult{}, err
	}
	if orderDiscount > afterLines {
		return PosSaleResult{}, errors.New("the discount is more than the total")
	}
	total := afterLines - orderDiscount
	if total <= 0 {
		return PosSaleResult{}, errors.New("the total must be more than zero")
	}
	spreadOrderDiscount(items, orderDiscount)

	payments, cashKept, tendered, change, err := s.preparePosPayments(ctx, workspaceID, session.CashAccountID, currency, exponent, total, in.Payments, in.CashTendered)
	if err != nil {
		return PosSaleResult{}, err
	}

	// Customer
	customerName := strings.TrimSpace(in.CustomerName)
	var customerID pgtype.Int8
	if in.CustomerID != nil && *in.CustomerID > 0 {
		party, err := s.queries.GetCounterpartyByID(ctx, db.GetCounterpartyByIDParams{ID: *in.CustomerID, WorkspaceID: workspaceID})
		if err != nil {
			return PosSaleResult{}, ErrForbiddenParty
		}
		customerID = pgtype.Int8{Int64: party.ID, Valid: true}
		if customerName == "" {
			customerName = party.Name
		}
	}
	if customerName == "" {
		customerName = "Walk-in Customer"
	}

	_, zone := s.workspaceCurrencyAndZone(ctx, workspaceID)
	now := time.Now().In(zone)
	saleDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	saleDateText := saleDate.Format("2006-01-02")

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return PosSaleResult{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	// The till must still be open when the sale is written.
	locked, err := qtx.GetPosSessionForUpdate(ctx, db.GetPosSessionForUpdateParams{WorkspaceID: workspaceID, ID: session.ID})
	if err != nil {
		return PosSaleResult{}, err
	}
	if locked.Status != "open" {
		return PosSaleResult{}, ErrPosSessionClosed
	}

	sale, err := qtx.CreateSale(ctx, db.CreateSaleParams{
		WorkspaceID:      workspaceID,
		CustomerID:       customerID,
		CustomerName:     customerName,
		SaleDate:         pgtype.Date{Time: saleDate, Valid: true},
		TotalAmountMinor: total,
		PaidAmountMinor:  0,
		Currency:         currency,
		CurrencyExponent: int32(exponent),
		Status:           "unpaid",
		Notes:            optionalPgText(strings.TrimSpace(in.Note)),
		IdempotencyKey:   pgtype.Text{String: "pos:" + key, Valid: true},
		CreatedByUserID:  pgtype.Int8{Int64: userID, Valid: true},
	})
	if err != nil {
		if isUniqueViolation(err) {
			return s.posSaleAfterRace(ctx, workspaceID, key, err)
		}
		return PosSaleResult{}, fmt.Errorf("create sale: %w", err)
	}
	if err := qtx.UpdateSaleSource(ctx, db.UpdateSaleSourceParams{WorkspaceID: workspaceID, ID: sale.ID, Source: "pos"}); err != nil {
		return PosSaleResult{}, err
	}
	if _, err := recordSaleItems(ctx, qtx, workspaceID, sale.ID, session.OutletID, items, saleDate, currency); err != nil {
		return PosSaleResult{}, err
	}
	// Even a sale of services belongs to the till's outlet.
	if err := qtx.SetSaleLocation(ctx, db.SetSaleLocationParams{WorkspaceID: workspaceID, ID: sale.ID, LocationID: pgtype.Int8{Int64: session.OutletID, Valid: true}}); err != nil {
		return PosSaleResult{}, err
	}

	legs := make([]PaymentLegInput, 0, len(payments))
	for _, p := range payments {
		legs = append(legs, PaymentLegInput{MoneyAccountID: p.account.ID, AmountMinor: p.amount})
	}
	var customerRef *int64
	if customerID.Valid {
		id := customerID.Int64
		customerRef = &id
	}
	if _, err := s.createPaymentInternal(ctx, qtx, workspaceID, userID, CreatePaymentInput{
		Direction:        "incoming",
		PaymentDate:      saleDateText,
		TotalAmountMinor: total,
		Currency:         currency,
		CounterpartyID:   customerRef,
		CounterpartyName: customerName,
		LinkedRecordType: "sale",
		LinkedRecordID:   &sale.ID,
		PaymentLegs:      legs,
		Notes:            "Counter sale #" + fmt.Sprint(sale.ID),
	}); err != nil {
		return PosSaleResult{}, err
	}

	seq, err := qtx.NextPosReceiptNumber(ctx, workspaceID)
	if err != nil {
		return PosSaleResult{}, fmt.Errorf("receipt number: %w", err)
	}
	posSale, err := qtx.CreatePosSale(ctx, db.CreatePosSaleParams{
		WorkspaceID:        workspaceID,
		SaleID:             sale.ID,
		PosSessionID:       session.ID,
		CashierUserID:      pgtype.Int8{Int64: userID, Valid: true},
		ReceiptNumber:      fmt.Sprintf("R%06d", seq),
		SubtotalMinor:      subtotal,
		LineDiscountMinor:  lineDiscountTotal,
		OrderDiscountMinor: orderDiscount,
		TotalMinor:         total,
		CashTenderedMinor:  tendered,
		ChangeDueMinor:     change,
		IdempotencyKey:     key,
	})
	if err != nil {
		if isUniqueViolation(err) {
			return s.posSaleAfterRace(ctx, workspaceID, key, err)
		}
		return PosSaleResult{}, fmt.Errorf("save receipt: %w", err)
	}
	for _, p := range payments {
		if _, err := qtx.CreatePosSalePayment(ctx, db.CreatePosSalePaymentParams{
			WorkspaceID: workspaceID, PosSaleID: posSale.ID, PosSessionID: session.ID,
			Method: p.method, MoneyAccountID: p.account.ID, AmountMinor: p.amount,
		}); err != nil {
			return PosSaleResult{}, fmt.Errorf("save payment: %w", err)
		}
	}
	_ = cashKept

	if err := tx.Commit(ctx); err != nil {
		if isUniqueViolation(err) {
			return s.posSaleAfterRace(ctx, workspaceID, key, err)
		}
		return PosSaleResult{}, fmt.Errorf("commit counter sale: %w", err)
	}
	_, _ = s.RecordWorkspaceChange(ctx, workspaceID, "sale", sale.ID, "created", map[string]any{"source": "pos", "pos_session_id": session.ID})
	_, _ = s.RecordWorkspaceChange(ctx, workspaceID, "stock", sale.ID, "stock_changed", map[string]any{"source": "pos"})
	s.notifyLowStockAfterSale(ctx, workspaceID)
	return s.posSaleResult(ctx, workspaceID, sale.ID)
}

// posSaleAfterRace returns the sale saved by a duplicate request with the same key.
func (s *Service) posSaleAfterRace(ctx context.Context, workspaceID int64, key string, cause error) (PosSaleResult, error) {
	existing, err := s.queries.GetPosSaleByIdempotency(ctx, db.GetPosSaleByIdempotencyParams{WorkspaceID: workspaceID, IdempotencyKey: key})
	if err != nil {
		return PosSaleResult{}, fmt.Errorf("save counter sale: %w", cause)
	}
	return s.posSaleResult(ctx, workspaceID, existing.SaleID)
}

// spreadOrderDiscount takes an order discount off the lines in proportion to
// their amounts, so the lines still add up to the sale total and a returned
// line refunds what was really paid for it.
func spreadOrderDiscount(items []preparedStockLine, discount int64) {
	if discount <= 0 || len(items) == 0 {
		return
	}
	var base int64
	for _, it := range items {
		base += it.amountMinor
	}
	if base <= 0 {
		return
	}
	remaining := discount
	for i := range items {
		var share int64
		if i == len(items)-1 {
			share = remaining
		} else {
			share = decimal.NewFromInt(items[i].amountMinor).Mul(decimal.NewFromInt(discount)).Div(decimal.NewFromInt(base)).Floor().IntPart()
		}
		if share > items[i].amountMinor {
			share = items[i].amountMinor
		}
		items[i].amountMinor -= share
		remaining -= share
	}
	// Anything left after rounding comes off the first line that can take it.
	for i := 0; remaining > 0 && i < len(items); i++ {
		take := remaining
		if take > items[i].amountMinor {
			take = items[i].amountMinor
		}
		items[i].amountMinor -= take
		remaining -= take
	}
}

// preparePosPayments checks the payments against the total. Only cash may be
// more than needed; the extra is change. Returns the payments with cash cut to
// what was kept, the cash kept, the cash tendered and the change due.
// Cash always goes into the till's cash account, whatever account was sent:
// the till counts cash as drawer money, so it must land where the till is counted.
func (s *Service) preparePosPayments(ctx context.Context, workspaceID, tillCashAccountID int64, currency string, exponent int, total int64, in []PosPaymentInput, cashTenderedRaw string) ([]posPreparedPayment, int64, int64, int64, error) {
	if len(in) == 0 {
		return nil, 0, 0, 0, errors.New("choose how the customer paid")
	}
	if len(in) > posMaxPayments {
		return nil, 0, 0, 0, fmt.Errorf("a sale can have at most %d payments", posMaxPayments)
	}
	payments := make([]posPreparedPayment, 0, len(in))
	var sum, cashSum int64
	for index, p := range in {
		method := strings.ToLower(strings.TrimSpace(p.Method))
		if !posPaymentMethods[method] {
			return nil, 0, 0, 0, fmt.Errorf("payment %d: choose cash, transfer, card or other", index+1)
		}
		accountID := p.MoneyAccountID
		if method == "cash" {
			accountID = tillCashAccountID
		}
		if accountID <= 0 {
			return nil, 0, 0, 0, fmt.Errorf("payment %d: choose the account the money goes into", index+1)
		}
		account, err := s.queries.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: accountID, WorkspaceID: workspaceID})
		if err != nil {
			return nil, 0, 0, 0, ErrForbiddenAccount
		}
		if !account.IsActive || account.ArchivedAt.Valid {
			return nil, 0, 0, 0, fmt.Errorf("%s is closed. Choose another account", account.Name)
		}
		if account.Currency != currency {
			return nil, 0, 0, 0, fmt.Errorf("%s is in %s but the sale is in %s", account.Name, account.Currency, currency)
		}
		amount, err := ParseMajorToMinor(strings.TrimSpace(p.Amount), exponent)
		if err != nil || amount <= 0 {
			return nil, 0, 0, 0, fmt.Errorf("payment %d: amount must be more than zero", index+1)
		}
		payments = append(payments, posPreparedPayment{method: method, account: account, amount: amount})
		sum += amount
		if method == "cash" {
			cashSum += amount
		}
	}
	nonCash := sum - cashSum
	if nonCash > total {
		return nil, 0, 0, 0, ErrPosPaymentsOver
	}
	if sum < total {
		return nil, 0, 0, 0, ErrPosPaymentsShort
	}
	cashKept := total - nonCash
	// Cut the cash rows down to the cash kept, last cash row first.
	excess := cashSum - cashKept
	for i := len(payments) - 1; i >= 0 && excess > 0; i-- {
		if payments[i].method != "cash" {
			continue
		}
		cut := excess
		if cut > payments[i].amount {
			cut = payments[i].amount
		}
		payments[i].amount -= cut
		excess -= cut
	}
	kept := payments[:0]
	for _, p := range payments {
		if p.amount > 0 {
			kept = append(kept, p)
		}
	}
	payments = kept

	tendered, err := parseOptionalMinor(cashTenderedRaw, exponent, "cash given")
	if err != nil {
		return nil, 0, 0, 0, err
	}
	if tendered == 0 {
		tendered = cashSum
	}
	if cashKept == 0 {
		tendered = 0
	}
	if tendered < cashKept {
		return nil, 0, 0, 0, ErrPosTenderedShort
	}
	return payments, cashKept, tendered, tendered - cashKept, nil
}

// ---------------- receipt ----------------

func (s *Service) posSaleResult(ctx context.Context, workspaceID, saleID int64) (PosSaleResult, error) {
	sale, err := s.GetSale(ctx, workspaceID, saleID)
	if err != nil {
		return PosSaleResult{}, err
	}
	receipt, err := s.GetPosReceipt(ctx, workspaceID, saleID)
	if err != nil {
		return PosSaleResult{}, err
	}
	return PosSaleResult{Sale: sale, Receipt: receipt}, nil
}

// GetPosReceipt returns everything needed to print or share a counter receipt.
func (s *Service) GetPosReceipt(ctx context.Context, workspaceID, saleID int64) (PosReceipt, error) {
	row, err := s.queries.GetPosReceipt(ctx, db.GetPosReceiptParams{WorkspaceID: workspaceID, SaleID: saleID})
	if errors.Is(err, pgx.ErrNoRows) {
		return PosReceipt{}, ErrNotFound
	}
	if err != nil {
		return PosReceipt{}, err
	}
	items, err := s.queries.ListSaleItems(ctx, db.ListSaleItemsParams{WorkspaceID: workspaceID, SaleID: saleID})
	if err != nil {
		return PosReceipt{}, err
	}
	payments, err := s.queries.ListPosSalePayments(ctx, db.ListPosSalePaymentsParams{WorkspaceID: workspaceID, PosSaleID: row.ID})
	if err != nil {
		return PosReceipt{}, err
	}
	receipt := PosReceipt{
		SaleID:             row.SaleID,
		SessionID:          row.PosSessionID,
		ReceiptNumber:      row.ReceiptNumber,
		BusinessName:       row.BusinessName,
		BusinessAddress:    row.BusinessAddress.String,
		BusinessPhone:      row.BusinessPhone.String,
		LogoURL:            row.LogoUrl,
		OutletName:         row.OutletName,
		OutletAddress:      row.OutletAddress.String,
		OutletPhone:        row.OutletPhone.String,
		CashierName:        row.CashierName,
		CustomerName:       row.CustomerName,
		Currency:           row.Currency,
		CurrencyExponent:   row.CurrencyExponent,
		SaleStatus:         row.SaleStatus,
		IssuedAt:           row.CreatedAt.Time,
		Lines:              make([]PosReceiptLine, 0, len(items)),
		SubtotalMinor:      row.SubtotalMinor,
		LineDiscountMinor:  row.LineDiscountMinor,
		OrderDiscountMinor: row.OrderDiscountMinor,
		TotalMinor:         row.TotalMinor,
		Payments:           make([]PosReceiptPayment, 0, len(payments)),
		CashTenderedMinor:  row.CashTenderedMinor,
		ChangeDueMinor:     row.ChangeDueMinor,
	}
	for _, it := range items {
		receipt.Lines = append(receipt.Lines, PosReceiptLine{
			Description:    it.Description,
			Quantity:       it.Quantity.String(),
			UnitPriceMinor: it.UnitPriceMinor,
			AmountMinor:    it.AmountMinor,
		})
	}
	for _, p := range payments {
		receipt.Payments = append(receipt.Payments, PosReceiptPayment{Method: p.Method, AccountName: p.AccountName, AmountMinor: p.AmountMinor})
	}
	return receipt, nil
}
