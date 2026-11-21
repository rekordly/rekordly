package finance

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

// depreciationDue calculates the cumulative prorated cost of completed months,
// then subtracts the amount already posted. Any rounding remainder is posted
// in the final month.
func depreciationDue(cost, residual, posted int64, life int32, start, through time.Time) int64 {
	if life <= 0 || through.Before(start) || cost <= residual {
		return 0
	}
	months := (through.Year()-start.Year())*12 + int(through.Month()) - int(start.Month())
	first := time.Date(through.Year(), through.Month(), 1, 0, 0, 0, 0, through.Location())
	anniversaryDay := min(start.Day(), first.AddDate(0, 1, -1).Day())
	if through.Day() < anniversaryDay {
		months--
	}
	if months <= 0 {
		return 0
	}
	months = min(months, int(life))
	cumulative := new(big.Int).Mul(big.NewInt(cost-residual), big.NewInt(int64(months)))
	cumulative.Quo(cumulative, big.NewInt(int64(life)))
	return max(0, cumulative.Int64()-posted)
}

var errAssetPostingKey = errors.New("A request key is required to post depreciation.")
var errAssetPostingDate = errors.New("Choose a date through today.")

func (s *Service) DepreciateAsset(ctx context.Context, workspaceID, userID, assetID int64, through time.Time, key string) (int64, error) {
	key = strings.TrimSpace(key)
	if key == "" || len(key) > 200 {
		return 0, errAssetPostingKey
	}
	if through.After(time.Now().UTC()) {
		return 0, errAssetPostingDate
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)

	asset, err := qtx.GetAssetForUpdate(ctx, db.GetAssetForUpdateParams{ID: assetID, WorkspaceID: workspaceID})
	if isNoRows(err) {
		return 0, ErrNotFound
	}
	if err != nil {
		return 0, err
	}
	idempotency := pgtype.Text{String: key, Valid: true}
	existing, err := qtx.GetAssetEventByIdempotency(ctx, db.GetAssetEventByIdempotencyParams{
		WorkspaceID: workspaceID, IdempotencyKey: idempotency,
	})
	if err == nil {
		if existing.AssetID != assetID || existing.EventType != "depreciation" {
			return 0, ErrDuplicateIdempotent
		}
		return existing.AmountMinor, nil
	}
	if !isNoRows(err) {
		return 0, err
	}
	if asset.Status != "active" || asset.DepreciationMethod != "straight_line" || !asset.DepreciationStartDate.Valid {
		return 0, nil
	}

	start := asset.DepreciationStartDate.Time
	amount := depreciationDue(asset.AcquisitionCostMinor, asset.ResidualValueMinor,
		asset.AccumulatedDepreciationMinor, asset.UsefulLifeMonths.Int32, start, through)
	if amount == 0 {
		return 0, nil
	}
	period := time.Date(through.Year(), through.Month(), 1, 0, 0, 0, 0, time.UTC)
	if through.Day() < min(start.Day(), period.AddDate(0, 1, -1).Day()) {
		period = period.AddDate(0, -1, 0)
	}
	startMonth := time.Date(start.Year(), start.Month(), 1, 0, 0, 0, 0, time.UTC)
	if finalPeriod := startMonth.AddDate(0, int(asset.UsefulLifeMonths.Int32), 0); period.After(finalPeriod) {
		period = finalPeriod
	}

	lines := []ledgerPostingLine{
		{AccountClass: "expense", DebitMinor: amount, Description: "Depreciation"},
		{AccountClass: "asset", CreditMinor: amount, Description: "Accumulated depreciation"},
	}
	entry, err := postBalancedLedgerTx(ctx, qtx, workspaceID, "asset_event", assetID, through,
		asset.Currency, asset.CurrencyExponent, "Depreciation: "+asset.Name, lines)
	if err != nil {
		return 0, err
	}
	if _, err := qtx.CreateAssetEvent(ctx, db.CreateAssetEventParams{
		WorkspaceID: workspaceID, AssetID: assetID, EventType: "depreciation",
		EffectiveDate: pgtype.Date{Time: through, Valid: true}, AmountMinor: amount,
		PeriodMonth:     pgtype.Date{Time: period, Valid: true},
		LedgerEntryID:   pgtype.Int8{Int64: entry.ID, Valid: true},
		CreatedByUserID: pgtype.Int8{Int64: userID, Valid: true},
		IdempotencyKey:  idempotency,
	}); err != nil {
		return 0, err
	}
	if err := qtx.AddAssetDepreciation(ctx, db.AddAssetDepreciationParams{
		WorkspaceID: workspaceID, AssetID: assetID, AmountMinor: amount,
	}); err != nil {
		return 0, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return amount, nil
}

type AssetRentInput struct {
	Amount         string `json:"amount"`
	AmountMinor    int64  `json:"amount_minor,string"`
	Date           string `json:"date" binding:"required"`
	MoneyAccountID int64  `json:"money_account_id" binding:"required"`
	CustomerID     int64  `json:"customer_id"`
	Note           string `json:"note"`
	IdempotencyKey string `json:"idempotency_key"`
}

var errAssetRentAmount = errors.New("Enter rent greater than zero.")
var errAssetRentStatus = errors.New("Choose an active asset and a date on or after acquisition.")
var errAssetRentCustomer = errors.New("Choose an active customer from this workspace.")

func (s *Service) RecordAssetRent(ctx context.Context, workspaceID, userID, assetID int64, key string, in AssetRentInput) (db.AssetEvent, error) {
	key = strings.TrimSpace(key)
	if key == "" || len(key) > 200 {
		return db.AssetEvent{}, errAssetPostingKey
	}
	date, err := parseDateStrict(in.Date)
	if err != nil || date.After(time.Now().UTC()) {
		return db.AssetEvent{}, errAssetPostingDate
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.AssetEvent{}, err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)
	asset, err := qtx.GetAssetForUpdate(ctx, db.GetAssetForUpdateParams{ID: assetID, WorkspaceID: workspaceID})
	if isNoRows(err) {
		return db.AssetEvent{}, ErrNotFound
	}
	if err != nil {
		return db.AssetEvent{}, err
	}
	idempotency := pgtype.Text{String: key, Valid: true}
	existing, err := qtx.GetAssetEventByIdempotency(ctx, db.GetAssetEventByIdempotencyParams{
		WorkspaceID: workspaceID, IdempotencyKey: idempotency,
	})
	if err == nil {
		if existing.AssetID != assetID || existing.EventType != "rent_income" {
			return db.AssetEvent{}, ErrDuplicateIdempotent
		}
		return existing, nil
	}
	if !isNoRows(err) {
		return db.AssetEvent{}, err
	}
	if asset.Status != "active" || (asset.AcquisitionDate.Valid && date.Before(asset.AcquisitionDate.Time)) {
		return db.AssetEvent{}, errAssetRentStatus
	}
	amount, err := resolveAmountMinor(in.Amount, in.AmountMinor, asset.Currency)
	if err != nil || amount <= 0 {
		return db.AssetEvent{}, errAssetRentAmount
	}

	var customerName pgtype.Text
	if in.CustomerID != 0 {
		customer, err := qtx.GetCounterpartyByID(ctx, db.GetCounterpartyByIDParams{ID: in.CustomerID, WorkspaceID: workspaceID})
		if isNoRows(err) {
			return db.AssetEvent{}, errAssetRentCustomer
		}
		if err != nil {
			return db.AssetEvent{}, err
		}
		if !customer.IsActive || (customer.PartyType != "customer" && customer.PartyType != "both") {
			return db.AssetEvent{}, errAssetRentCustomer
		}
		customerName = optionalPgText(customer.Name)
	}

	account, err := qtx.GetMoneyAccountForUpdate(ctx, db.GetMoneyAccountForUpdateParams{ID: in.MoneyAccountID, WorkspaceID: workspaceID})
	if isNoRows(err) {
		return db.AssetEvent{}, ErrForbiddenAccount
	}
	if err != nil {
		return db.AssetEvent{}, err
	}
	if !account.IsActive {
		return db.AssetEvent{}, ErrAccountArchived
	}
	if account.Currency != asset.Currency || account.CurrencyExponent != asset.CurrencyExponent {
		return db.AssetEvent{}, ErrAccountCurrencyMismatch
	}

	lines := []ledgerPostingLine{
		{AccountID: &account.ID, AccountClass: accountBalanceClass(account.AccountType), DebitMinor: amount, Description: "Rent received"},
		{AccountClass: "revenue", CreditMinor: amount, Description: "Rental income"},
	}
	entry, err := postBalancedLedgerTx(ctx, qtx, workspaceID, "asset_event", assetID, date,
		asset.Currency, asset.CurrencyExponent, "Rent: "+asset.Name, lines)
	if err != nil {
		return db.AssetEvent{}, err
	}
	event, err := qtx.CreateAssetEvent(ctx, db.CreateAssetEventParams{
		WorkspaceID: workspaceID, AssetID: assetID, EventType: "rent_income",
		EffectiveDate: pgtype.Date{Time: date, Valid: true}, AmountMinor: amount,
		MoneyAccountID:   pgtype.Int8{Int64: account.ID, Valid: true},
		CounterpartyName: customerName, Notes: optionalPgText(in.Note),
		LedgerEntryID:   pgtype.Int8{Int64: entry.ID, Valid: true},
		CreatedByUserID: pgtype.Int8{Int64: userID, Valid: true},
		IdempotencyKey:  idempotency,
	})
	if err != nil {
		return db.AssetEvent{}, err
	}
	if _, err := qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
		ID: account.ID, WorkspaceID: workspaceID, CurrentBalanceMinor: amount,
	}); err != nil {
		return db.AssetEvent{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return db.AssetEvent{}, err
	}
	return event, nil
}

type AddAssetInput struct {
	Name             string `json:"name" binding:"required"`
	AssetType        string `json:"asset_type" binding:"required"`
	AcquisitionDate  string `json:"acquisition_date" binding:"required"`
	Cost             string `json:"cost"`
	CostMinor        int64  `json:"cost_minor,string"`
	PaidHow          string `json:"paid_how" binding:"required"`
	MoneyAccountID   *int64 `json:"money_account_id"`
	SupplierID       *int64 `json:"supplier_id"`
	LocationID       *int64 `json:"location_id"`
	UsefulLifeMonths *int32 `json:"useful_life_months"`
	ResidualValue    string `json:"residual_value"`
	SerialNumber     string `json:"serial_number"`
	Notes            string `json:"notes"`
	EvidenceKey      string `json:"evidence_key"`
	IdempotencyKey   string `json:"idempotency_key"`
}

var errAssetName = errors.New("Enter an asset name of 120 characters or fewer.")
var errAssetType = errors.New("Choose a type of asset.")
var errAssetCost = errors.New("Enter a cost greater than zero.")
var errAssetResidual = errors.New("Enter a residual value between zero and the cost.")
var errAssetLife = errors.New("Enter a positive useful life in months. Land does not depreciate.")
var errAssetPaymentMethod = errors.New("Choose how the asset was paid for.")
var errAssetSupplier = errors.New("Choose an active supplier from this workspace.")
var errAssetLocation = errors.New("Choose an active outlet from this workspace.")

func (s *Service) AddAsset(ctx context.Context, workspaceID, userID int64, key string, in AddAssetInput) (AssetDetail, error) {
	if key == "" {
		key = in.IdempotencyKey
	}
	key = strings.TrimSpace(key)
	if key == "" || len(key) > 200 {
		return AssetDetail{}, errAssetPostingKey
	}
	idempotency := pgtype.Text{String: key, Valid: true}
	retry := db.GetAssetByIdempotencyParams{WorkspaceID: workspaceID, IdempotencyKey: idempotency}
	existing, err := s.queries.GetAssetByIdempotency(ctx, retry)
	if err == nil {
		return s.GetPersonalAssetDetail(ctx, workspaceID, existing.ID)
	}
	if !isNoRows(err) {
		return AssetDetail{}, err
	}

	name := strings.TrimSpace(in.Name)
	if name == "" || len([]rune(name)) > 120 {
		return AssetDetail{}, errAssetName
	}
	kind := strings.TrimSpace(in.AssetType)
	switch kind {
	case "equipment_machinery", "furniture_fittings", "computers_phones", "vehicle",
		"building", "land", "tools", "property", "electronics_equipment", "personal_item", "other":
	default:
		return AssetDetail{}, errAssetType
	}

	date, err := parseDateStrict(in.AcquisitionDate)
	if err != nil || date.After(time.Now().UTC()) {
		return AssetDetail{}, errAssetPostingDate
	}
	workspace, err := s.queries.GetWorkspaceProfile(ctx, workspaceID)
	if err != nil {
		return AssetDetail{}, err
	}
	switch in.PaidHow {
	case "paid_now":
		if !pgInt8Ptr(in.MoneyAccountID).Valid {
			return AssetDetail{}, errAssetPaymentMethod
		}
	case "owed":
		if workspace.Kind != "business" || !pgInt8Ptr(in.SupplierID).Valid || in.MoneyAccountID != nil {
			return AssetDetail{}, errAssetSupplier
		}
	case "already_owned":
		if in.MoneyAccountID != nil {
			return AssetDetail{}, errAssetPaymentMethod
		}
	default:
		return AssetDetail{}, errAssetPaymentMethod
	}

	currency := workspace.BaseCurrency
	cost, err := resolveAmountMinor(in.Cost, in.CostMinor, currency)
	if err != nil || cost <= 0 {
		return AssetDetail{}, errAssetCost
	}
	residual, err := resolveNonNegativeAmountMinor(in.ResidualValue, 0, currency)
	if err != nil || residual < 0 || residual > cost {
		return AssetDetail{}, errAssetResidual
	}
	setup := db.SetAssetSetupParams{
		WorkspaceID: workspaceID, ResidualValueMinor: residual, DepreciationMethod: "none",
		LocationID: pgInt8Ptr(in.LocationID), SupplierID: pgInt8Ptr(in.SupplierID),
		SerialNumber: optionalPgText(in.SerialNumber),
	}
	if in.UsefulLifeMonths != nil {
		if *in.UsefulLifeMonths < 1 || kind == "land" {
			return AssetDetail{}, errAssetLife
		}
		setup.UsefulLifeMonths = pgtype.Int4{Int32: *in.UsefulLifeMonths, Valid: true}
		setup.DepreciationMethod = "straight_line"
		setup.DepreciationStartDate = pgtype.Date{Time: date, Valid: true}
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return AssetDetail{}, err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)
	if in.EvidenceKey != "" {
		id, err := strconv.ParseInt(in.EvidenceKey, 10, 64)
		if err != nil || id < 1 {
			return AssetDetail{}, ErrEvidenceAsset
		}
		receipt, err := qtx.GetEvidenceAssetByID(ctx, db.GetEvidenceAssetByIDParams{WorkspaceID: workspaceID, ID: id})
		if isNoRows(err) {
			return AssetDetail{}, ErrEvidenceAsset
		}
		if err != nil {
			return AssetDetail{}, err
		}
		if receipt.Status != "verified" || receipt.UploadedByUserID.Int64 != userID ||
			!strings.HasPrefix(receipt.AssetID, assetReceiptPrefix(workspaceID, userID)) {
			return AssetDetail{}, ErrEvidenceAsset
		}
	}
	if setup.LocationID.Valid {
		_, err := qtx.GetInventoryLocation(ctx, db.GetInventoryLocationParams{WorkspaceID: workspaceID, ID: setup.LocationID.Int64})
		if isNoRows(err) {
			return AssetDetail{}, errAssetLocation
		}
		if err != nil {
			return AssetDetail{}, err
		}
	}
	if setup.SupplierID.Valid {
		party, err := qtx.GetCounterpartyByID(ctx, db.GetCounterpartyByIDParams{WorkspaceID: workspaceID, ID: setup.SupplierID.Int64})
		if isNoRows(err) {
			return AssetDetail{}, errAssetSupplier
		}
		if err != nil {
			return AssetDetail{}, err
		}
		if !party.IsActive || (party.PartyType != "supplier" && party.PartyType != "both") {
			return AssetDetail{}, errAssetSupplier
		}
	}

	exponent := CurrencyExponent(currency)
	asset, err := qtx.CreateAsset(ctx, db.CreateAssetParams{
		WorkspaceID: workspaceID, Name: name, AssetType: kind, Currency: currency, CurrencyExponent: int32(exponent),
		Status: "draft", EvidenceKey: optionalPgText(in.EvidenceKey), Notes: optionalPgText(in.Notes),
		IdempotencyKey: idempotency, CreatedByUserID: pgtype.Int8{Int64: userID, Valid: true},
	})
	if err != nil {
		var conflict *pgconn.PgError
		if errors.As(err, &conflict) && conflict.ConstraintName == "assets_workspace_idemp_uidx" {
			_ = tx.Rollback(ctx)
			existing, err := s.queries.GetAssetByIdempotency(ctx, retry)
			if err != nil {
				return AssetDetail{}, err
			}
			return s.GetPersonalAssetDetail(ctx, workspaceID, existing.ID)
		}
		return AssetDetail{}, err
	}

	var supplierLedgerID int64
	if in.PaidHow == "owed" {
		ref := fmt.Sprintf("ASSET-%d", asset.ID)
		bill, _, err := s.createDirectExpenseBillTx(ctx, qtx, workspaceID, userID, CreateSupplierBillInput{
			SupplierID: setup.SupplierID.Int64, OutletID: in.LocationID,
			SupplierInvoiceNumber: ref, BillDate: in.AcquisitionDate,
			Amount: FormatMinorToMajor(cost, exponent), Currency: currency,
			BillType: "direct_expense", ExpenseAccountClass: "asset",
			Description: "Asset acquisition: " + name, Approve: true,
			Lines: []SupplierBillLineInput{{Description: name, Quantity: "1", UnitCost: FormatMinorToMajor(cost, exponent)}},
		}, "asset-acquisition:"+ref)
		if err != nil {
			return AssetDetail{}, err
		}
		setup.SupplierBillID = pgtype.Int8{Int64: bill.ID, Valid: true}
		supplierLedgerID, err = qtx.GetAssetSupplierBillLedgerID(ctx, db.GetAssetSupplierBillLedgerIDParams{
			WorkspaceID: workspaceID, SourceID: bill.ID,
		})
		if err != nil {
			return AssetDetail{}, err
		}
	}

	acquisition := AcquireAssetInput{
		AssetID: asset.ID, IsOpeningAsset: in.PaidHow == "already_owned",
		MoneyAccountID: in.MoneyAccountID, Notes: in.Notes, EvidenceKey: in.EvidenceKey,
	}
	if err := s.postAssetAcquisition(ctx, qtx, asset, userID, key, acquisition, date, cost, supplierLedgerID); err != nil {
		return AssetDetail{}, err
	}
	setup.AssetID = asset.ID
	if err := qtx.SetAssetSetup(ctx, setup); err != nil {
		return AssetDetail{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AssetDetail{}, err
	}
	return s.GetPersonalAssetDetail(ctx, workspaceID, asset.ID)
}
