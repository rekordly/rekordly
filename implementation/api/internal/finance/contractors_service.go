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

type ContractorPayoutView struct {
	db.ContractorPayout
	GrossMinor int64 `json:"gross_minor,string"`
	WhtMinor   int64 `json:"wht_minor,string"`
	NetMinor   int64 `json:"net_minor,string"`
}

func toContractorPayoutView(p db.ContractorPayout) ContractorPayoutView {
	return ContractorPayoutView{
		ContractorPayout: p,
		GrossMinor:       p.GrossMinor,
		WhtMinor:         p.WhtMinor,
		NetMinor:         p.NetMinor,
	}
}

func toContractorPayoutViews(items []db.ContractorPayout) []ContractorPayoutView {
	out := make([]ContractorPayoutView, 0, len(items))
	for _, item := range items {
		out = append(out, toContractorPayoutView(item))
	}
	return out
}

type CreateContractorPayoutInput struct {
	CounterpartyID  int64  `json:"counterparty_id"`
	PersonName      string `json:"person_name" binding:"required"`
	WorkDescription string `json:"work_description" binding:"required"`
	PayoutDate      string `json:"payout_date" binding:"required"`
	GrossMinor      int64  `json:"gross_minor"`
	Gross           string `json:"gross"`
	WhtMinor        int64  `json:"wht_minor"`
	Wht             string `json:"wht"`
	Currency        string `json:"currency"`
	MoneyAccountID  int64  `json:"money_account_id" binding:"required"`
	JobID           int64  `json:"job_id"`
	IdempotencyKey  string `json:"idempotency_key"`
}

func (s *Service) CreateContractorPayout(ctx context.Context, workspaceID, userID int64, in CreateContractorPayoutInput) (db.ContractorPayout, error) {
	idempKey := strings.TrimSpace(in.IdempotencyKey)
	if idempKey != "" {
		existing, err := s.queries.GetContractorPayoutByIdempotency(ctx, db.GetContractorPayoutByIdempotencyParams{
			WorkspaceID:    workspaceID,
			IdempotencyKey: pgtype.Text{String: idempKey, Valid: true},
		})
		if err == nil {
			return existing, nil
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return db.ContractorPayout{}, err
		}
	}

	personName := strings.TrimSpace(in.PersonName)
	workDesc := strings.TrimSpace(in.WorkDescription)
	if personName == "" || workDesc == "" {
		return db.ContractorPayout{}, errors.New("person_name and work_description are required")
	}

	if in.CounterpartyID > 0 {
		payee, err := s.queries.GetCounterpartyByID(ctx, db.GetCounterpartyByIDParams{
			WorkspaceID: workspaceID, ID: in.CounterpartyID,
		})
		if err != nil || (payee.PartyType != "supplier" && payee.PartyType != "both") {
			return db.ContractorPayout{}, ErrForbiddenParty
		}
		personName = payee.Name
	}

	acc, err := s.queries.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{
		ID:          in.MoneyAccountID,
		WorkspaceID: workspaceID,
	})
	if err != nil {
		return db.ContractorPayout{}, errors.New("money account not found in workspace")
	}

	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = acc.Currency
	}
	exponent := CurrencyExponent(currency)

	grossMinor, err := parseMinorOrMajor(in.GrossMinor, in.Gross, exponent)
	if err != nil {
		return db.ContractorPayout{}, fmt.Errorf("invalid gross amount: %w", err)
	}
	if grossMinor <= 0 {
		return db.ContractorPayout{}, errors.New("gross amount must be greater than zero")
	}
	whtMinor, err := parseMinorOrMajor(in.WhtMinor, in.Wht, exponent)
	if err != nil {
		return db.ContractorPayout{}, fmt.Errorf("invalid wht amount: %w", err)
	}
	if whtMinor < 0 || whtMinor > grossMinor {
		return db.ContractorPayout{}, errors.New("WHT cannot exceed gross amount")
	}
	netMinor := grossMinor - whtMinor

	payoutDate, err := time.Parse("2006-01-02", strings.TrimSpace(in.PayoutDate))
	if err != nil {
		return db.ContractorPayout{}, fmt.Errorf("invalid payout_date: %w", err)
	}

	if in.JobID > 0 {
		if _, err := s.queries.GetServiceJobByID(ctx, db.GetServiceJobByIDParams{ID: in.JobID, WorkspaceID: workspaceID}); err != nil {
			return db.ContractorPayout{}, ErrNotFound
		}
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.ContractorPayout{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	if netMinor > 0 {
		if _, err := qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  acc.ID,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: -netMinor,
		}); err != nil {
			return db.ContractorPayout{}, err
		}
	}

	entry, err := qtx.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
		WorkspaceID:      workspaceID,
		SourceType:       "contractor_payout",
		SourceID:         0,
		EntryDate:        pgtype.Date{Time: payoutDate, Valid: true},
		Currency:         currency,
		CurrencyExponent: int32(exponent),
		Description:      pgtype.Text{String: fmt.Sprintf("Contractor payout: %s — %s", personName, workDesc), Valid: true},
	})
	if err != nil {
		return db.ContractorPayout{}, err
	}

	// Debit: Contractors and casual labour (expense) = gross
	if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
		LedgerEntryID: entry.ID, WorkspaceID: workspaceID, AccountClass: "expense",
		DebitMinor: grossMinor, Description: pgtype.Text{String: "Contractors and casual labour", Valid: true},
	}); err != nil {
		return db.ContractorPayout{}, err
	}
	// Credit: Money account (asset) = net
	if netMinor > 0 {
		if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID, WorkspaceID: workspaceID, AccountID: pgtype.Int8{Int64: acc.ID, Valid: true},
			AccountClass: "asset", CreditMinor: netMinor, Description: pgtype.Text{String: "Paid to " + personName + " from " + acc.Name, Valid: true},
		}); err != nil {
			return db.ContractorPayout{}, err
		}
	}
	// Credit: WHT to remit (liability) = wht
	if whtMinor > 0 {
		if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID, WorkspaceID: workspaceID, AccountClass: "liability",
			CreditMinor: whtMinor, Description: pgtype.Text{String: "WHT to remit", Valid: true},
		}); err != nil {
			return db.ContractorPayout{}, err
		}
	}

	payout, err := qtx.CreateContractorPayout(ctx, db.CreateContractorPayoutParams{
		WorkspaceID:      workspaceID,
		CounterpartyID:   pgtype.Int8{Int64: in.CounterpartyID, Valid: in.CounterpartyID > 0},
		PersonName:       personName,
		WorkDescription:  workDesc,
		PayoutDate:       pgtype.Date{Time: payoutDate, Valid: true},
		GrossMinor:       grossMinor,
		WhtMinor:         whtMinor,
		NetMinor:         netMinor,
		Currency:         currency,
		CurrencyExponent: int16(exponent),
		MoneyAccountID:   acc.ID,
		JobID:            pgtype.Int8{Int64: in.JobID, Valid: in.JobID > 0},
		LedgerEntryID:    pgtype.Int8{Int64: entry.ID, Valid: true},
		IdempotencyKey:   pgtype.Text{String: idempKey, Valid: idempKey != ""},
		CreatedByUserID:  pgtype.Int8{Int64: userID, Valid: userID > 0},
	})
	if err != nil {
		return db.ContractorPayout{}, err
	}

	if in.JobID > 0 {
		if _, err := qtx.CreateJobCostLink(ctx, db.CreateJobCostLinkParams{
			WorkspaceID:    workspaceID,
			JobID:          in.JobID,
			SourceType:     "contractor_payout",
			SourceID:       payout.ID,
			AmountMinor:    grossMinor,
			LinkedByUserID: pgtype.Int8{Int64: userID, Valid: userID > 0},
		}); err != nil {
			return db.ContractorPayout{}, fmt.Errorf("link contractor payout to job: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return db.ContractorPayout{}, err
	}
	return payout, nil
}

func (s *Service) ListContractorPayouts(ctx context.Context, workspaceID int64, limit int32) ([]db.ContractorPayout, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	return s.queries.ListContractorPayouts(ctx, db.ListContractorPayoutsParams{WorkspaceID: workspaceID, Limit: limit})
}

func (s *Service) VoidContractorPayout(ctx context.Context, workspaceID, payoutID int64, reason string) (db.ContractorPayout, error) {
	reason = strings.TrimSpace(reason)
	if reason == "" {
		return db.ContractorPayout{}, errors.New("void reason is required")
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.ContractorPayout{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	payout, err := qtx.GetContractorPayoutByIDForUpdate(ctx, db.GetContractorPayoutByIDForUpdateParams{ID: payoutID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return db.ContractorPayout{}, ErrNotFound
	} else if err != nil {
		return db.ContractorPayout{}, err
	}
	if payout.Status == "voided" {
		return db.ContractorPayout{}, errors.New("contractor payout is already voided")
	}

	if payout.NetMinor > 0 {
		if _, err := qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  payout.MoneyAccountID,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: payout.NetMinor,
		}); err != nil {
			return db.ContractorPayout{}, err
		}
	}

	revEntry, err := qtx.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
		WorkspaceID:      workspaceID,
		SourceType:       "reversal",
		SourceID:         payout.ID,
		EntryDate:        pgtype.Date{Time: time.Now().UTC(), Valid: true},
		Currency:         payout.Currency,
		CurrencyExponent: int32(payout.CurrencyExponent),
		Description:      pgtype.Text{String: "Void contractor payout to " + payout.PersonName + ": " + reason, Valid: true},
	})
	if err != nil {
		return db.ContractorPayout{}, err
	}

	if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
		LedgerEntryID: revEntry.ID, WorkspaceID: workspaceID, AccountClass: "expense",
		CreditMinor: payout.GrossMinor, Description: pgtype.Text{String: "Reversal of contractors and casual labour", Valid: true},
	}); err != nil {
		return db.ContractorPayout{}, err
	}
	if payout.NetMinor > 0 {
		if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: revEntry.ID, WorkspaceID: workspaceID, AccountID: pgtype.Int8{Int64: payout.MoneyAccountID, Valid: true},
			AccountClass: "asset", DebitMinor: payout.NetMinor, Description: pgtype.Text{String: "Reversal of contractor payment", Valid: true},
		}); err != nil {
			return db.ContractorPayout{}, err
		}
	}
	if payout.WhtMinor > 0 {
		if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: revEntry.ID, WorkspaceID: workspaceID, AccountClass: "liability",
			DebitMinor: payout.WhtMinor, Description: pgtype.Text{String: "Reversal of WHT to remit", Valid: true},
		}); err != nil {
			return db.ContractorPayout{}, err
		}
	}

	voided, err := qtx.MarkContractorPayoutVoided(ctx, db.MarkContractorPayoutVoidedParams{
		ID:          payout.ID,
		WorkspaceID: workspaceID,
		VoidReason:  pgtype.Text{String: reason, Valid: true},
	})
	if err != nil {
		return db.ContractorPayout{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return db.ContractorPayout{}, err
	}
	return voided, nil
}
