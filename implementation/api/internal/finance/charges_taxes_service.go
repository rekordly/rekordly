package finance

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

// Charges on payments and the workspace's tax list.
// Plan: planning/44-money-modules-line-items-and-production.md §5 and §6.
//
// Charge presets are suggestions only: the web works out suggested charges
// from them and fills the payment form. The API records exactly the charges
// the form sends (possibly none) and never adds one on its own.

const maxChargesPerPayment = 10

var chargeCategoryLabels = map[string]string{
	"bank_charges":      "Bank charges",
	"stamp_duty":        "Stamp duty",
	"processing_fees":   "Payment processing fees",
	"pos_terminal_fees": "POS terminal fees",
	"other_charges":     "Other charges",
}

var (
	ErrChargeInvalid     = errors.New("check the charges: each needs a name and an amount above zero")
	ErrTooManyCharges    = fmt.Errorf("a payment can have at most %d charges", maxChargesPerPayment)
	ErrChargePresetInput = errors.New("check the charge details")
	ErrTaxInput          = errors.New("check the tax details")
)

// ---------------- charges on a payment ----------------

// PaymentChargeInput is one charge kept on the payment form. Amounts are major
// strings ("10.75"); amount includes vat.
type PaymentChargeInput struct {
	Label       string `json:"label"`
	CategoryKey string `json:"category_key"`
	Amount      string `json:"amount"`
	Vat         string `json:"vat"`
	PresetID    *int64 `json:"preset_id"`
}

type normalizedCharge struct {
	label       string
	categoryKey string
	amountMinor int64
	vatMinor    int64
	presetID    pgtype.Int8
}

// normalizePaymentCharges checks the charges and returns them with their total.
func normalizePaymentCharges(in []PaymentChargeInput, exponent int) ([]normalizedCharge, int64, error) {
	if len(in) == 0 {
		return nil, 0, nil
	}
	if len(in) > maxChargesPerPayment {
		return nil, 0, ErrTooManyCharges
	}
	out := make([]normalizedCharge, 0, len(in))
	var total int64
	for _, c := range in {
		label := strings.TrimSpace(c.Label)
		if label == "" || len([]rune(label)) > 80 {
			return nil, 0, ErrChargeInvalid
		}
		key := strings.TrimSpace(c.CategoryKey)
		if key == "" {
			key = "bank_charges"
		}
		if _, ok := chargeCategoryLabels[key]; !ok {
			return nil, 0, ErrChargeInvalid
		}
		amount, err := ParseMajorToMinor(strings.TrimSpace(c.Amount), exponent)
		if err != nil || amount <= 0 {
			return nil, 0, ErrChargeInvalid
		}
		var vat int64
		if strings.TrimSpace(c.Vat) != "" {
			vat, err = ParseMajorToMinor(strings.TrimSpace(c.Vat), exponent)
			if err != nil || vat < 0 || vat > amount {
				return nil, 0, ErrChargeInvalid
			}
		}
		n := normalizedCharge{label: label, categoryKey: key, amountMinor: amount, vatMinor: vat}
		if c.PresetID != nil && *c.PresetID > 0 {
			n.presetID = pgtype.Int8{Int64: *c.PresetID, Valid: true}
		}
		out = append(out, n)
		total += amount
	}
	return out, total, nil
}

// postTransactionCharges posts the charges kept on a money record as one
// balanced entry (one expense line per charge, the account credited with the
// total), takes the total off the account and saves each charge. Charges always
// leave the account: added on top of money out, taken off money in.
func postTransactionCharges(ctx context.Context, q *db.Queries, workspaceID int64, txn db.MoneyTransaction, account db.MoneyAccount, charges []normalizedCharge) ([]db.PaymentCharge, error) {
	if len(charges) == 0 {
		return []db.PaymentCharge{}, nil
	}
	var total int64
	for _, c := range charges {
		total += c.amountMinor
	}
	entry, err := q.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
		WorkspaceID:      workspaceID,
		SourceType:       "payment_charge",
		SourceID:         txn.ID,
		EntryDate:        txn.EffectiveDate,
		Currency:         txn.Currency,
		CurrencyExponent: txn.CurrencyExponent,
		Description:      optionalPgText(fmt.Sprintf("Charges on record #%d", txn.ID)),
	})
	if err != nil {
		return nil, fmt.Errorf("post charges: %w", err)
	}
	var debits, credits int64
	for _, c := range charges {
		line, err := q.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID, WorkspaceID: workspaceID, AccountClass: "expense",
			DebitMinor:  c.amountMinor,
			Description: optionalPgText(chargeCategoryLabels[c.categoryKey] + ": " + c.label),
		})
		if err != nil {
			return nil, fmt.Errorf("post charges: %w", err)
		}
		debits += line.DebitMinor
	}
	creditLine, err := q.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
		LedgerEntryID: entry.ID, WorkspaceID: workspaceID,
		AccountID:    pgtype.Int8{Int64: account.ID, Valid: true},
		AccountClass: "asset", CreditMinor: total,
		Description: optionalPgText("Charges taken from " + account.Name),
	})
	if err != nil {
		return nil, fmt.Errorf("post charges: %w", err)
	}
	credits += creditLine.CreditMinor
	if debits != credits {
		return nil, fmt.Errorf("%w: charges debit %d != credit %d", ErrLedgerUnbalanced, debits, credits)
	}
	if _, err := q.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
		ID: account.ID, WorkspaceID: workspaceID, CurrentBalanceMinor: -total,
	}); err != nil {
		return nil, fmt.Errorf("take charges from %s: %w", account.Name, err)
	}
	saved := make([]db.PaymentCharge, 0, len(charges))
	for _, c := range charges {
		row, err := q.CreatePaymentCharge(ctx, db.CreatePaymentChargeParams{
			WorkspaceID:        workspaceID,
			MoneyTransactionID: pgtype.Int8{Int64: txn.ID, Valid: true},
			MoneyAccountID:     account.ID,
			ChargePresetID:     c.presetID,
			Label:              c.label,
			CategoryKey:        c.categoryKey,
			AmountMinor:        c.amountMinor,
			VatMinor:           c.vatMinor,
			Currency:           txn.Currency,
			CurrencyExponent:   txn.CurrencyExponent,
			LedgerEntryID:      pgtype.Int8{Int64: entry.ID, Valid: true},
		})
		if err != nil {
			return nil, fmt.Errorf("save charge: %w", err)
		}
		saved = append(saved, row)
	}
	return saved, nil
}

// reverseTransactionCharges undoes the charges of a voided record: one
// reversing entry, and the total goes back to the account.
func reverseTransactionCharges(ctx context.Context, q *db.Queries, workspaceID int64, orig db.MoneyTransaction, reversalID int64) error {
	charges, err := q.ListPaymentChargesByTransaction(ctx, db.ListPaymentChargesByTransactionParams{
		WorkspaceID: workspaceID, MoneyTransactionID: pgtype.Int8{Int64: orig.ID, Valid: true},
	})
	if err != nil || len(charges) == 0 {
		return err
	}
	var total int64
	for _, c := range charges {
		total += c.AmountMinor
	}
	entry, err := q.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
		WorkspaceID:      workspaceID,
		SourceType:       "reversal",
		SourceID:         reversalID,
		EntryDate:        pgtype.Date{Time: time.Now().UTC(), Valid: true},
		Currency:         orig.Currency,
		CurrencyExponent: orig.CurrencyExponent,
		Description:      optionalPgText(fmt.Sprintf("Reversal of charges on record #%d", orig.ID)),
	})
	if err != nil {
		return fmt.Errorf("reverse charges: %w", err)
	}
	accountID := charges[0].MoneyAccountID
	if _, err := q.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
		LedgerEntryID: entry.ID, WorkspaceID: workspaceID,
		AccountID:    pgtype.Int8{Int64: accountID, Valid: true},
		AccountClass: "asset", DebitMinor: total,
		Description: optionalPgText("Charges returned"),
	}); err != nil {
		return fmt.Errorf("reverse charges: %w", err)
	}
	for _, c := range charges {
		if _, err := q.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID, WorkspaceID: workspaceID, AccountClass: "expense",
			CreditMinor: c.AmountMinor,
			Description: optionalPgText("Reversal: " + chargeCategoryLabels[c.CategoryKey] + ": " + c.Label),
		}); err != nil {
			return fmt.Errorf("reverse charges: %w", err)
		}
	}
	if _, err := q.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
		ID: accountID, WorkspaceID: workspaceID, CurrentBalanceMinor: total,
	}); err != nil {
		return fmt.Errorf("reverse charges: %w", err)
	}
	return nil
}

// chargesFromDraftPayload reads {"charges": [...]} from a money record draft's payload.
func chargesFromDraftPayload(payload []byte) ([]PaymentChargeInput, error) {
	if len(payload) == 0 {
		return nil, nil
	}
	var body struct {
		Charges []PaymentChargeInput `json:"charges"`
	}
	if err := json.Unmarshal(payload, &body); err != nil {
		return nil, nil // payload is optional and may hold other keys only
	}
	return body.Charges, nil
}

// ---------------- charge presets ----------------

type ChargeTier struct {
	UpToMinor   *int64 `json:"up_to_minor,string,omitempty"`
	AmountMinor int64  `json:"amount_minor,string"`
}

type ChargePresetView struct {
	ID              int64        `json:"id"`
	PresetKey       string       `json:"preset_key"`
	Name            string       `json:"name"`
	Kind            string       `json:"kind"`
	Direction       string       `json:"direction"`
	FlatMinor       int64        `json:"flat_minor,string"`
	PercentBps      int32        `json:"percent_bps"`
	CapMinor        *int64       `json:"cap_minor,string,omitempty"`
	Tiers           []ChargeTier `json:"tiers"`
	MinAmountMinor  int64        `json:"min_amount_minor,string"`
	AddVat          bool         `json:"add_vat"`
	AccountTypes    []string     `json:"account_types"`
	MoneyAccountIDs []int64      `json:"money_account_ids"`
	ExemptPurposes  []string     `json:"exempt_purposes"`
	CategoryKey     string       `json:"category_key"`
	IsActive        bool         `json:"is_active"`
	Position        int32        `json:"position"`
}

func chargePresetView(p db.ChargePreset) ChargePresetView {
	view := ChargePresetView{
		ID: p.ID, PresetKey: p.PresetKey.String, Name: p.Name, Kind: p.Kind, Direction: p.Direction,
		FlatMinor: p.FlatMinor, PercentBps: p.PercentBps, CapMinor: chargeInt8Ptr(p.CapMinor),
		MinAmountMinor: p.MinAmountMinor, AddVat: p.AddVat,
		AccountTypes: p.AccountTypes, MoneyAccountIDs: p.MoneyAccountIds, ExemptPurposes: p.ExemptPurposes,
		CategoryKey: p.CategoryKey, IsActive: p.IsActive, Position: p.Position, Tiers: []ChargeTier{},
	}
	if len(p.Tiers) > 0 {
		_ = json.Unmarshal(p.Tiers, &view.Tiers)
	}
	if view.AccountTypes == nil {
		view.AccountTypes = []string{}
	}
	if view.MoneyAccountIDs == nil {
		view.MoneyAccountIDs = []int64{}
	}
	if view.ExemptPurposes == nil {
		view.ExemptPurposes = []string{}
	}
	return view
}

// ChargeTierInput is one band: up to an amount (empty for the last band), the charge.
type ChargeTierInput struct {
	UpTo   string `json:"up_to"`
	Amount string `json:"amount"`
}

// ChargePresetInput uses major-unit strings for money ("50"). Percent is a
// decimal string, "1.5" for 1.5%.
type ChargePresetInput struct {
	Name            string            `json:"name"`
	Kind            string            `json:"kind"`
	Direction       string            `json:"direction"`
	Flat            string            `json:"flat"`
	Percent         string            `json:"percent"`
	Cap             string            `json:"cap"`
	Tiers           []ChargeTierInput `json:"tiers"`
	MinAmount       string            `json:"min_amount"`
	AddVat          bool              `json:"add_vat"`
	AccountTypes    []string          `json:"account_types"`
	MoneyAccountIDs []int64           `json:"money_account_ids"`
	ExemptPurposes  []string          `json:"exempt_purposes"`
	CategoryKey     string            `json:"category_key"`
	IsActive        *bool             `json:"is_active"`
	Position        int32             `json:"position"`
}

// defaultChargePresets are Rekordly's starting presets for Nigerian accounts.
// They are editable data: the owner can change or switch off any of them.
func defaultChargePresets(workspaceID int64) []db.CreateChargePresetParams {
	tiers, _ := json.Marshal([]ChargeTier{
		{UpToMinor: chargeMinorPtr(500000), AmountMinor: 1000},
		{UpToMinor: chargeMinorPtr(5000000), AmountMinor: 2500},
		{AmountMinor: 5000},
	})
	return []db.CreateChargePresetParams{
		{
			WorkspaceID: workspaceID, PresetKey: pgtype.Text{String: "transfer_fee", Valid: true},
			Name: "Transfer fee", Kind: "tiered", Direction: "money_out", Tiers: tiers, AddVat: true,
			AccountTypes: []string{"bank", "mobile_wallet"}, MoneyAccountIds: []int64{}, ExemptPurposes: []string{},
			CategoryKey: "bank_charges", IsActive: true, Position: 1,
		},
		{
			WorkspaceID: workspaceID, PresetKey: pgtype.Text{String: "stamp_duty", Valid: true},
			Name: "Stamp duty on transfers", Kind: "flat", Direction: "money_out", FlatMinor: 5000,
			MinAmountMinor: 1000000, Tiers: []byte("[]"),
			AccountTypes: []string{"bank", "mobile_wallet"}, MoneyAccountIds: []int64{},
			ExemptPurposes: []string{"salary_payment", "owner_transfer", "transfer"},
			CategoryKey:    "stamp_duty", IsActive: true, Position: 2,
		},
		{
			WorkspaceID: workspaceID, PresetKey: pgtype.Text{String: "card_fee", Valid: true},
			Name: "Card or payment link fee", Kind: "percent", Direction: "money_in", PercentBps: 150,
			CapMinor: pgtype.Int8{Int64: 200000, Valid: true}, Tiers: []byte("[]"),
			AccountTypes: []string{"clearing"}, MoneyAccountIds: []int64{}, ExemptPurposes: []string{},
			CategoryKey: "processing_fees", IsActive: false, Position: 3,
		},
		{
			WorkspaceID: workspaceID, PresetKey: pgtype.Text{String: "pos_terminal_fee", Valid: true},
			Name: "POS terminal fee", Kind: "percent", Direction: "money_in", PercentBps: 50,
			CapMinor: pgtype.Int8{Int64: 10000, Valid: true}, Tiers: []byte("[]"),
			AccountTypes: []string{}, MoneyAccountIds: []int64{}, ExemptPurposes: []string{},
			CategoryKey: "pos_terminal_fees", IsActive: false, Position: 4,
		},
	}
}

func chargeMinorPtr(v int64) *int64 { return &v }

// ListChargePresets returns the workspace's presets, adding Rekordly's
// defaults the first time.
func (s *Service) ListChargePresets(ctx context.Context, workspaceID int64) ([]ChargePresetView, error) {
	rows, err := s.queries.ListChargePresets(ctx, workspaceID)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		for _, p := range defaultChargePresets(workspaceID) {
			if _, err := s.queries.CreateChargePreset(ctx, p); err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return nil, fmt.Errorf("add default charges: %w", err)
			}
		}
		if rows, err = s.queries.ListChargePresets(ctx, workspaceID); err != nil {
			return nil, err
		}
	}
	out := make([]ChargePresetView, 0, len(rows))
	for _, r := range rows {
		out = append(out, chargePresetView(r))
	}
	return out, nil
}

type chargePresetFields struct {
	name, kind, direction, categoryKey string
	flat, minAmount                    int64
	percentBps                         int32
	cap                                pgtype.Int8
	tiers                              []byte
	addVat                             bool
	accountTypes, exemptPurposes       []string
	accountIDs                         []int64
}

var allowedAccountTypes = map[string]bool{"cash": true, "bank": true, "mobile_wallet": true, "card": true, "credit": true, "clearing": true, "other": true}

func parseChargePresetInput(in ChargePresetInput, exponent int) (chargePresetFields, error) {
	f := chargePresetFields{
		name:        strings.TrimSpace(in.Name),
		kind:        strings.TrimSpace(in.Kind),
		direction:   strings.TrimSpace(in.Direction),
		categoryKey: strings.TrimSpace(in.CategoryKey),
		addVat:      in.AddVat,
	}
	if f.name == "" || len([]rune(f.name)) > 80 {
		return f, fmt.Errorf("%w: give the charge a short name", ErrChargePresetInput)
	}
	if f.kind != "flat" && f.kind != "percent" && f.kind != "tiered" {
		return f, fmt.Errorf("%w: choose flat, percentage or by amount", ErrChargePresetInput)
	}
	if f.direction != "money_in" && f.direction != "money_out" && f.direction != "both" {
		return f, fmt.Errorf("%w: choose money in, money out or both", ErrChargePresetInput)
	}
	if f.categoryKey == "" {
		f.categoryKey = "bank_charges"
	}
	if _, ok := chargeCategoryLabels[f.categoryKey]; !ok {
		return f, fmt.Errorf("%w: unknown category", ErrChargePresetInput)
	}
	var err error
	if f.flat, err = parseChargeAmount(in.Flat, exponent, "amount"); err != nil {
		return f, err
	}
	if f.minAmount, err = parseChargeAmount(in.MinAmount, exponent, "starting amount"); err != nil {
		return f, err
	}
	if strings.TrimSpace(in.Cap) != "" {
		capMinor, err := parseChargeAmount(in.Cap, exponent, "cap")
		if err != nil {
			return f, err
		}
		f.cap = pgtype.Int8{Int64: capMinor, Valid: true}
	}
	if p := strings.TrimSpace(in.Percent); p != "" {
		// Percent as basis points: "1.5" → 150. Two decimal places at most.
		bps, err := ParseMajorToMinor(p, 2)
		if err != nil || bps < 0 || bps > 10000 {
			return f, fmt.Errorf("%w: percentage must be between 0 and 100", ErrChargePresetInput)
		}
		f.percentBps = int32(bps)
	}
	tiers := make([]ChargeTier, 0, len(in.Tiers))
	for i, t := range in.Tiers {
		amount, err := parseChargeAmount(t.Amount, exponent, "tier amount")
		if err != nil {
			return f, err
		}
		tier := ChargeTier{AmountMinor: amount}
		if strings.TrimSpace(t.UpTo) != "" {
			upTo, err := parseChargeAmount(t.UpTo, exponent, "tier limit")
			if err != nil {
				return f, err
			}
			tier.UpToMinor = &upTo
		} else if i != len(in.Tiers)-1 {
			return f, fmt.Errorf("%w: only the last band can have no upper limit", ErrChargePresetInput)
		}
		tiers = append(tiers, tier)
	}
	if f.kind == "tiered" && len(tiers) == 0 {
		return f, fmt.Errorf("%w: add at least one band", ErrChargePresetInput)
	}
	if len(tiers) > 10 {
		return f, fmt.Errorf("%w: at most 10 bands", ErrChargePresetInput)
	}
	if f.tiers, err = json.Marshal(tiers); err != nil {
		return f, err
	}
	f.accountTypes = []string{}
	for _, t := range in.AccountTypes {
		if t = strings.TrimSpace(t); allowedAccountTypes[t] {
			f.accountTypes = append(f.accountTypes, t)
		}
	}
	f.exemptPurposes = []string{}
	for _, p := range in.ExemptPurposes {
		if p = strings.TrimSpace(p); p != "" && len(f.exemptPurposes) < 20 {
			f.exemptPurposes = append(f.exemptPurposes, p)
		}
	}
	f.accountIDs = []int64{}
	for _, id := range in.MoneyAccountIDs {
		if id > 0 && len(f.accountIDs) < 50 {
			f.accountIDs = append(f.accountIDs, id)
		}
	}
	return f, nil
}

func (s *Service) checkChargeAccounts(ctx context.Context, workspaceID int64, ids []int64) error {
	for _, id := range ids {
		if _, err := s.queries.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: id, WorkspaceID: workspaceID}); err != nil {
			return ErrForbiddenAccount
		}
	}
	return nil
}

func (s *Service) CreateChargePreset(ctx context.Context, workspaceID int64, in ChargePresetInput) (ChargePresetView, error) {
	currency := s.chargeCurrency(ctx, workspaceID)
	f, err := parseChargePresetInput(in, CurrencyExponent(currency))
	if err != nil {
		return ChargePresetView{}, err
	}
	if err := s.checkChargeAccounts(ctx, workspaceID, f.accountIDs); err != nil {
		return ChargePresetView{}, err
	}
	active := true
	if in.IsActive != nil {
		active = *in.IsActive
	}
	row, err := s.queries.CreateChargePreset(ctx, db.CreateChargePresetParams{
		WorkspaceID: workspaceID, Name: f.name, Kind: f.kind, Direction: f.direction,
		FlatMinor: f.flat, PercentBps: f.percentBps, CapMinor: f.cap, Tiers: f.tiers, MinAmountMinor: f.minAmount,
		AddVat: f.addVat, AccountTypes: f.accountTypes, MoneyAccountIds: f.accountIDs, ExemptPurposes: f.exemptPurposes,
		CategoryKey: f.categoryKey, IsActive: active, Position: in.Position,
	})
	if err != nil {
		return ChargePresetView{}, fmt.Errorf("save charge: %w", err)
	}
	return chargePresetView(row), nil
}

func (s *Service) UpdateChargePreset(ctx context.Context, workspaceID, presetID int64, in ChargePresetInput) (ChargePresetView, error) {
	existing, err := s.queries.GetChargePreset(ctx, db.GetChargePresetParams{WorkspaceID: workspaceID, ID: presetID})
	if errors.Is(err, pgx.ErrNoRows) {
		return ChargePresetView{}, ErrNotFound
	}
	if err != nil {
		return ChargePresetView{}, err
	}
	currency := s.chargeCurrency(ctx, workspaceID)
	f, err := parseChargePresetInput(in, CurrencyExponent(currency))
	if err != nil {
		return ChargePresetView{}, err
	}
	if err := s.checkChargeAccounts(ctx, workspaceID, f.accountIDs); err != nil {
		return ChargePresetView{}, err
	}
	active := existing.IsActive
	if in.IsActive != nil {
		active = *in.IsActive
	}
	row, err := s.queries.UpdateChargePreset(ctx, db.UpdateChargePresetParams{
		WorkspaceID: workspaceID, ID: presetID, Name: f.name, Kind: f.kind, Direction: f.direction,
		FlatMinor: f.flat, PercentBps: f.percentBps, CapMinor: f.cap, Tiers: f.tiers, MinAmountMinor: f.minAmount,
		AddVat: f.addVat, AccountTypes: f.accountTypes, MoneyAccountIds: f.accountIDs, ExemptPurposes: f.exemptPurposes,
		CategoryKey: f.categoryKey, IsActive: active, Position: in.Position,
	})
	if err != nil {
		return ChargePresetView{}, fmt.Errorf("save charge: %w", err)
	}
	return chargePresetView(row), nil
}

// ---------------- workspace taxes ----------------

type WorkspaceTaxView struct {
	ID               int64  `json:"id"`
	Code             string `json:"code"`
	Name             string `json:"name"`
	TaxType          string `json:"tax_type"`
	Classification   string `json:"classification"`
	AmountType       string `json:"amount_type"`
	RateBps          int32  `json:"rate_bps"`
	Rate             string `json:"rate"` // "7.5"
	FixedMinor       int64  `json:"fixed_minor,string"`
	AppliesTo        string `json:"applies_to"`
	PriceIncludesTax bool   `json:"price_includes_tax"`
	IsDefault        bool   `json:"is_default"`
	IsActive         bool   `json:"is_active"`
	Position         int32  `json:"position"`
}

type WorkspaceTaxesView struct {
	IsVatRegistered         bool               `json:"is_vat_registered"`
	TaxIdentificationNumber string             `json:"tax_identification_number"`
	Taxes                   []WorkspaceTaxView `json:"taxes"`
}

func workspaceTaxView(t db.TaxCode) WorkspaceTaxView {
	return WorkspaceTaxView{
		ID: t.ID, Code: t.Code, Name: t.Name, TaxType: t.TaxType, Classification: t.Classification,
		AmountType: t.AmountType, RateBps: t.RateBps, Rate: formatMinorString(int64(t.RateBps), 2),
		FixedMinor: t.FixedMinor, AppliesTo: t.AppliesTo, PriceIncludesTax: t.PriceIncludesTax,
		IsDefault: t.IsDefault, IsActive: t.IsActive, Position: t.Position,
	}
}

func defaultWorkspaceTaxes(workspaceID int64, vatRegistered bool) []db.CreateWorkspaceTaxParams {
	return []db.CreateWorkspaceTaxParams{
		{WorkspaceID: workspaceID, Code: "VAT", Name: "VAT 7.5%", TaxType: "vat", Classification: "taxable", RateBps: 750, AmountType: "percent", AppliesTo: "both", IsDefault: vatRegistered, Position: 1},
		{WorkspaceID: workspaceID, Code: "WHT5", Name: "Withholding tax 5%", TaxType: "wht", Classification: "taxable", RateBps: 500, AmountType: "percent", AppliesTo: "both", Position: 2},
		{WorkspaceID: workspaceID, Code: "WHT10", Name: "Withholding tax 10%", TaxType: "wht", Classification: "taxable", RateBps: 1000, AmountType: "percent", AppliesTo: "both", Position: 3},
		{WorkspaceID: workspaceID, Code: "EXEMPT", Name: "Exempt", TaxType: "vat", Classification: "exempt", RateBps: 0, AmountType: "percent", AppliesTo: "both", Position: 4},
		{WorkspaceID: workspaceID, Code: "ZERO", Name: "Zero-rated", TaxType: "vat", Classification: "zero_rated", RateBps: 0, AmountType: "percent", AppliesTo: "both", Position: 5},
	}
}

// ListWorkspaceTaxes returns the tax list, adding the Nigerian defaults the first time.
func (s *Service) ListWorkspaceTaxes(ctx context.Context, workspaceID int64) (WorkspaceTaxesView, error) {
	settings, err := s.GetTaxSettings(ctx, workspaceID)
	if err != nil {
		return WorkspaceTaxesView{}, err
	}
	rows, err := s.queries.ListWorkspaceTaxes(ctx, workspaceID)
	if err != nil {
		return WorkspaceTaxesView{}, err
	}
	if len(rows) == 0 {
		for _, t := range defaultWorkspaceTaxes(workspaceID, settings.IsVatRegistered) {
			if _, err := s.queries.CreateWorkspaceTax(ctx, t); err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return WorkspaceTaxesView{}, fmt.Errorf("add default taxes: %w", err)
			}
		}
		if rows, err = s.queries.ListWorkspaceTaxes(ctx, workspaceID); err != nil {
			return WorkspaceTaxesView{}, err
		}
	}
	out := WorkspaceTaxesView{
		IsVatRegistered:         settings.IsVatRegistered,
		TaxIdentificationNumber: settings.TaxIdentificationNumber,
		Taxes:                   make([]WorkspaceTaxView, 0, len(rows)),
	}
	for _, r := range rows {
		out.Taxes = append(out.Taxes, workspaceTaxView(r))
	}
	return out, nil
}

type WorkspaceTaxInput struct {
	Name             string `json:"name"`
	TaxType          string `json:"tax_type"`
	Classification   string `json:"classification"`
	AmountType       string `json:"amount_type"`
	Rate             string `json:"rate"`  // "7.5" for percent
	Fixed            string `json:"fixed"` // "100" for fixed
	AppliesTo        string `json:"applies_to"`
	PriceIncludesTax bool   `json:"price_includes_tax"`
	IsDefault        bool   `json:"is_default"`
	IsActive         *bool  `json:"is_active"`
	Position         int32  `json:"position"`
}

type workspaceTaxFields struct {
	name, taxType, classification, amountType, appliesTo string
	rateBps                                              int32
	fixed                                                int64
}

func parseWorkspaceTaxInput(in WorkspaceTaxInput, exponent int) (workspaceTaxFields, error) {
	f := workspaceTaxFields{
		name:           strings.TrimSpace(in.Name),
		taxType:        strings.TrimSpace(in.TaxType),
		classification: strings.TrimSpace(in.Classification),
		amountType:     strings.TrimSpace(in.AmountType),
		appliesTo:      strings.TrimSpace(in.AppliesTo),
	}
	if f.name == "" || len([]rune(f.name)) > 80 {
		return f, fmt.Errorf("%w: give the tax a short name", ErrTaxInput)
	}
	switch f.taxType {
	case "vat", "wht", "stamp_duty", "levy", "other":
	case "":
		f.taxType = "other"
	default:
		return f, fmt.Errorf("%w: unknown kind of tax", ErrTaxInput)
	}
	switch f.classification {
	case "taxable", "zero_rated", "exempt", "out_of_scope":
	case "":
		f.classification = "taxable"
	default:
		return f, fmt.Errorf("%w: unknown tax treatment", ErrTaxInput)
	}
	if f.amountType == "" {
		f.amountType = "percent"
	}
	if f.appliesTo == "" {
		f.appliesTo = "both"
	}
	if f.appliesTo != "sales" && f.appliesTo != "purchases" && f.appliesTo != "both" {
		return f, fmt.Errorf("%w: choose sales, purchases or both", ErrTaxInput)
	}
	switch f.amountType {
	case "percent":
		bps, err := ParseMajorToMinor(strings.TrimSpace(in.Rate), 2)
		if strings.TrimSpace(in.Rate) == "" {
			bps, err = 0, nil
		}
		if err != nil || bps < 0 || bps > 100000 {
			return f, fmt.Errorf("%w: the rate must be a percentage, like 7.5", ErrTaxInput)
		}
		f.rateBps = int32(bps)
	case "fixed":
		fixed, err := parseChargeAmount(in.Fixed, exponent, "amount")
		if err != nil {
			return f, err
		}
		f.fixed = fixed
	default:
		return f, fmt.Errorf("%w: choose a percentage or a fixed amount", ErrTaxInput)
	}
	return f, nil
}

// taxCodeFor makes a stable code from the name, unique enough per workspace.
func taxCodeFor(name string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(name) {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
		if b.Len() >= 12 {
			break
		}
	}
	code := b.String()
	if code == "" {
		code = "TAX"
	}
	return code + "-" + strconv.FormatInt(time.Now().UnixNano()%100000, 10)
}

func (s *Service) CreateWorkspaceTax(ctx context.Context, workspaceID int64, in WorkspaceTaxInput) (WorkspaceTaxView, error) {
	currency := s.chargeCurrency(ctx, workspaceID)
	f, err := parseWorkspaceTaxInput(in, CurrencyExponent(currency))
	if err != nil {
		return WorkspaceTaxView{}, err
	}
	row, err := s.queries.CreateWorkspaceTax(ctx, db.CreateWorkspaceTaxParams{
		WorkspaceID: workspaceID, Code: taxCodeFor(f.name), Name: f.name, TaxType: f.taxType, Classification: f.classification,
		RateBps: f.rateBps, AmountType: f.amountType, FixedMinor: f.fixed, AppliesTo: f.appliesTo,
		PriceIncludesTax: in.PriceIncludesTax, IsDefault: in.IsDefault, Position: in.Position,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return WorkspaceTaxView{}, fmt.Errorf("%w: try again", ErrTaxInput)
	}
	if err != nil {
		return WorkspaceTaxView{}, fmt.Errorf("save tax: %w", err)
	}
	return workspaceTaxView(row), nil
}

func (s *Service) UpdateWorkspaceTax(ctx context.Context, workspaceID, taxID int64, in WorkspaceTaxInput) (WorkspaceTaxView, error) {
	existing, err := s.queries.GetWorkspaceTax(ctx, db.GetWorkspaceTaxParams{WorkspaceID: workspaceID, ID: taxID})
	if errors.Is(err, pgx.ErrNoRows) {
		return WorkspaceTaxView{}, ErrNotFound
	}
	if err != nil {
		return WorkspaceTaxView{}, err
	}
	currency := s.chargeCurrency(ctx, workspaceID)
	f, err := parseWorkspaceTaxInput(in, CurrencyExponent(currency))
	if err != nil {
		return WorkspaceTaxView{}, err
	}
	active := existing.IsActive
	if in.IsActive != nil {
		active = *in.IsActive
	}
	row, err := s.queries.UpdateWorkspaceTax(ctx, db.UpdateWorkspaceTaxParams{
		WorkspaceID: workspaceID, ID: taxID, Name: f.name, TaxType: f.taxType, Classification: f.classification,
		RateBps: f.rateBps, AmountType: f.amountType, FixedMinor: f.fixed, AppliesTo: f.appliesTo,
		PriceIncludesTax: in.PriceIncludesTax, IsDefault: in.IsDefault, IsActive: active, Position: in.Position,
	})
	if err != nil {
		return WorkspaceTaxView{}, fmt.Errorf("save tax: %w", err)
	}
	return workspaceTaxView(row), nil
}

// ---------------- helpers ----------------

func chargeInt8Ptr(v pgtype.Int8) *int64 {
	if !v.Valid {
		return nil
	}
	n := v.Int64
	return &n
}

// parseChargeAmount reads an optional major-unit amount; empty means zero.
func parseChargeAmount(raw string, exponent int, field string) (int64, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, nil
	}
	v, err := ParseMajorToMinor(raw, exponent)
	if err != nil || v < 0 {
		return 0, fmt.Errorf("%s must be an amount, like 1500", field)
	}
	return v, nil
}

// chargeCurrency is the workspace's base currency (NGN when not set).
func (s *Service) chargeCurrency(ctx context.Context, workspaceID int64) string {
	if profile, err := s.queries.GetWorkspaceProfile(ctx, workspaceID); err == nil && profile.BaseCurrency != "" {
		return strings.ToUpper(profile.BaseCurrency)
	}
	return "NGN"
}
