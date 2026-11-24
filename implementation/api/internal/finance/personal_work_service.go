package finance

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

// ─── Personal: Employers & Salary Slips ──────────────────────────────────────

type CreateEmployerInput struct {
	Name            string `json:"name" binding:"required"`
	Role            string `json:"role"`
	BaseSalaryMinor int64  `json:"base_salary_minor"`
	BaseSalary      string `json:"base_salary"`
	Currency        string `json:"currency"`
	PayDay          *int16 `json:"pay_day"`
	Notes           string `json:"notes"`
	IdempotencyKey  string `json:"idempotency_key"`
}

type CreateSalarySlipInput struct {
	Items                 []PayItem `json:"items"`
	DifferenceReason      string    `json:"difference_reason"`
	ExistingTransactionID int64     `json:"existing_transaction_id"`
	SaveSetup             bool      `json:"save_setup"`

	EmployerID           int64  `json:"employer_id"`
	EmployerName         string `json:"employer_name"`
	PeriodStart          string `json:"period_start"`
	PeriodEnd            string `json:"period_end"`
	PayDate              string `json:"pay_date" binding:"required"`
	GrossMinor           int64  `json:"gross_minor"`
	Gross                string `json:"gross"`
	TaxMinor             int64  `json:"tax_minor"`
	Tax                  string `json:"tax"`
	PensionMinor         int64  `json:"pension_minor"`
	Pension              string `json:"pension"`
	NhfMinor             int64  `json:"nhf_minor"`
	Nhf                  string `json:"nhf"`
	OtherDeductionsMinor int64  `json:"other_deductions_minor"`
	OtherDeductions      string `json:"other_deductions"`
	NetMinor             int64  `json:"net_minor"`
	Net                  string `json:"net"`
	Currency             string `json:"currency"`
	MoneyAccountID       int64  `json:"money_account_id" binding:"required"`
	Notes                string `json:"notes"`
	IdempotencyKey       string `json:"idempotency_key"`
}

type EmployerView struct {
	db.Employer
	BaseSalaryMinor int64 `json:"base_salary_minor,string"`
}

func toEmployerView(e db.Employer) EmployerView {
	return EmployerView{
		Employer:        e,
		BaseSalaryMinor: e.BaseSalaryMinor,
	}
}

func toEmployerViews(items []db.Employer) []EmployerView {
	out := make([]EmployerView, 0, len(items))
	for _, item := range items {
		out = append(out, toEmployerView(item))
	}
	return out
}

type SalarySlipView struct {
	Items            []PayItem `json:"items,omitempty"`
	DifferenceReason string    `json:"difference_reason,omitempty"`

	db.SalarySlip
	GrossMinor           int64 `json:"gross_minor,string"`
	TaxMinor             int64 `json:"tax_minor,string"`
	PensionMinor         int64 `json:"pension_minor,string"`
	NhfMinor             int64 `json:"nhf_minor,string"`
	OtherDeductionsMinor int64 `json:"other_deductions_minor,string"`
	NetMinor             int64 `json:"net_minor,string"`
}

func toSalarySlipView(s db.SalarySlip) SalarySlipView {
	return SalarySlipView{
		SalarySlip:           s,
		GrossMinor:           s.GrossMinor,
		TaxMinor:             s.TaxMinor,
		PensionMinor:         s.PensionMinor,
		NhfMinor:             s.NhfMinor,
		OtherDeductionsMinor: s.OtherDeductionsMinor,
		NetMinor:             s.NetMinor,
	}
}

func toSalarySlipViews(items []db.SalarySlip) []SalarySlipView {
	out := make([]SalarySlipView, 0, len(items))
	for _, item := range items {
		out = append(out, toSalarySlipView(item))
	}
	return out
}

type GigView struct {
	db.Gig
	AmountMinor      int64 `json:"amount_minor,string"`
	PlatformFeeMinor int64 `json:"platform_fee_minor,string"`
}

func toGigView(g db.Gig) GigView {
	return GigView{
		Gig:              g,
		AmountMinor:      g.AmountMinor,
		PlatformFeeMinor: g.PlatformFeeMinor,
	}
}

func toGigViews(items []db.Gig) []GigView {
	out := make([]GigView, 0, len(items))
	for _, item := range items {
		out = append(out, toGigView(item))
	}
	return out
}

func (s *Service) CreateEmployer(ctx context.Context, workspaceID int64, in CreateEmployerInput) (db.Employer, error) {
	idempKey := strings.TrimSpace(in.IdempotencyKey)
	if idempKey != "" {
		existing, err := s.queries.GetEmployerByIdempotency(ctx, db.GetEmployerByIdempotencyParams{
			WorkspaceID:    workspaceID,
			IdempotencyKey: pgtype.Text{String: idempKey, Valid: true},
		})
		if err == nil {
			return existing, nil
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return db.Employer{}, err
		}
	}

	name := strings.TrimSpace(in.Name)
	if name == "" {
		return db.Employer{}, errors.New("employer name is required")
	}
	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "NGN"
	}
	exponent := CurrencyExponent(currency)
	baseSal, err := parseMinorOrMajor(in.BaseSalaryMinor, in.BaseSalary, exponent)
	if err != nil {
		return db.Employer{}, err
	}
	var payDay pgtype.Int2
	if in.PayDay != nil {
		if *in.PayDay < 1 || *in.PayDay > 31 {
			return db.Employer{}, errors.New("pay_day must be between 1 and 31")
		}
		payDay = pgtype.Int2{Int16: *in.PayDay, Valid: true}
	}

	return s.queries.CreateEmployer(ctx, db.CreateEmployerParams{
		WorkspaceID:      workspaceID,
		Name:             name,
		Role:             strings.TrimSpace(in.Role),
		BaseSalaryMinor:  baseSal,
		Currency:         currency,
		CurrencyExponent: int16(exponent),
		PayDay:           payDay,
		Notes:            optionalPgText(in.Notes),
		IdempotencyKey:   pgtype.Text{String: idempKey, Valid: idempKey != ""},
	})
}

func (s *Service) ListEmployers(ctx context.Context, workspaceID int64, limit int32) ([]db.Employer, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	return s.queries.ListEmployers(ctx, db.ListEmployersParams{WorkspaceID: workspaceID, Limit: limit})
}

// CreateSalarySlip records a personal salary slip and posts ONLY the net amount received
// to the money account and ledger (gross & deductions are stored on salary_slips for tax/summary).
func (s *Service) CreateSalarySlip(ctx context.Context, workspaceID, userID int64, in CreateSalarySlipInput) (db.SalarySlip, error) {
	idempKey := strings.TrimSpace(in.IdempotencyKey)
	if idempKey != "" {
		existing, err := s.queries.GetSalarySlipByIdempotency(ctx, db.GetSalarySlipByIdempotencyParams{
			WorkspaceID:    workspaceID,
			IdempotencyKey: pgtype.Text{String: idempKey, Valid: true},
		})
		if err == nil {
			return existing, nil
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return db.SalarySlip{}, err
		}
	}

	acc, err := s.queries.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: in.MoneyAccountID, WorkspaceID: workspaceID})
	if err != nil {
		return db.SalarySlip{}, errors.New("money account not found in workspace")
	}

	employerName := strings.TrimSpace(in.EmployerName)
	var empID pgtype.Int8
	if in.EmployerID > 0 {
		emp, err := s.queries.GetEmployerByID(ctx, db.GetEmployerByIDParams{ID: in.EmployerID, WorkspaceID: workspaceID})
		if err != nil {
			return db.SalarySlip{}, ErrNotFound
		}
		empID = pgtype.Int8{Int64: emp.ID, Valid: true}
		if employerName == "" {
			employerName = emp.Name
		}
	}
	if employerName == "" {
		employerName = "Employer"
	}

	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = acc.Currency
	}
	if currency != acc.Currency {
		return db.SalarySlip{}, errors.New("the receiving account must use the salary currency")
	}
	exponent := CurrencyExponent(currency)

	gross, err := parseMinorOrMajor(in.GrossMinor, in.Gross, exponent)
	if err != nil {
		return db.SalarySlip{}, err
	}
	tax, err := parseMinorOrMajor(in.TaxMinor, in.Tax, exponent)
	if err != nil {
		return db.SalarySlip{}, err
	}
	pension, err := parseMinorOrMajor(in.PensionMinor, in.Pension, exponent)
	if err != nil {
		return db.SalarySlip{}, err
	}
	nhf, err := parseMinorOrMajor(in.NhfMinor, in.Nhf, exponent)
	if err != nil {
		return db.SalarySlip{}, err
	}
	otherDed, err := parseMinorOrMajor(in.OtherDeductionsMinor, in.OtherDeductions, exponent)
	if err != nil {
		return db.SalarySlip{}, err
	}
	setup := PaySetup{
		BasePay: FormatMinorToMajor(gross, exponent), WithholdPAYE: tax > 0, PAYE: FormatMinorToMajor(tax, exponent),
		EmployerName: employerName, MoneyAccountID: acc.ID, Items: in.Items, Pension: FormatMinorToMajor(pension, exponent), NHF: FormatMinorToMajor(nhf, exponent), OtherDeductions: FormatMinorToMajor(otherDed, exponent),
	}
	earnings, deductions, err := payItemTotals(in.Items, exponent)
	if err != nil {
		return db.SalarySlip{}, err
	}
	if gross > math.MaxInt64-earnings || otherDed > math.MaxInt64-deductions {
		return db.SalarySlip{}, ErrPayRunInvalidAmounts
	}
	gross += earnings
	otherDed += deductions
	if tax > math.MaxInt64-pension || tax+pension > math.MaxInt64-nhf || tax+pension+nhf > math.MaxInt64-otherDed {
		return db.SalarySlip{}, ErrPayRunInvalidAmounts
	}
	totalDeductions := tax + pension + nhf + otherDed
	net, err := parseMinorOrMajor(in.NetMinor, in.Net, exponent)
	if err != nil {
		return db.SalarySlip{}, err
	}
	if net == 0 && gross > 0 {
		net = gross - totalDeductions
	}
	if net <= 0 {
		return db.SalarySlip{}, errors.New("net salary must be greater than zero")
	}
	if gross == 0 {
		if net > math.MaxInt64-totalDeductions {
			return db.SalarySlip{}, ErrPayRunInvalidAmounts
		}
		gross = net + totalDeductions
	}

	if totalDeductions > gross {
		return db.SalarySlip{}, ErrPayRunInvalidAmounts
	}
	reason := strings.TrimSpace(in.DifferenceReason)
	if len(reason) > 1000 {
		return db.SalarySlip{}, errors.New("the difference reason must be 1000 characters or fewer")
	}
	if in.SaveSetup {
		if err := setup.validate(exponent, true); err != nil {
			return db.SalarySlip{}, err
		}
	}
	payDate, err := time.Parse("2006-01-02", strings.TrimSpace(in.PayDate))
	if err != nil {
		return db.SalarySlip{}, fmt.Errorf("invalid pay_date: %w", err)
	}
	pStart, err := parseOptionalDate(in.PeriodStart)
	if err != nil {
		return db.SalarySlip{}, err
	}
	pEnd, err := parseOptionalDate(in.PeriodEnd)
	if err != nil {
		return db.SalarySlip{}, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.SalarySlip{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	var transactionID, ledgerID pgtype.Int8
	if in.ExistingTransactionID > 0 {
		var matchedID int64
		err := tx.QueryRow(ctx, `SELECT m.id FROM money_transactions m
  WHERE m.workspace_id=$1 AND m.id=$2 AND m.status='posted' AND m.direction='money_in' AND NOT m.is_void
  AND m.money_account_id=$3 AND m.amount_minor=$4 AND m.currency=$5 AND m.effective_date=$6 FOR UPDATE`,
			workspaceID, in.ExistingTransactionID, acc.ID, net, currency, pgtype.Date{Time: payDate, Valid: true}).Scan(&matchedID)
		if errors.Is(err, pgx.ErrNoRows) {
			return db.SalarySlip{}, errors.New("choose an existing deposit with the same account, amount and date")
		}
		if err != nil {
			return db.SalarySlip{}, err
		}
		var claimed bool
		err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM salary_slips WHERE workspace_id=$1 AND money_transaction_id=$2)`, workspaceID, matchedID).Scan(&claimed)
		if err != nil {
			return db.SalarySlip{}, err
		}
		if claimed {
			return db.SalarySlip{}, errors.New("this deposit is already linked to a salary slip")
		}
		transactionID = pgtype.Int8{Int64: matchedID, Valid: true}
	} else {
		// 1. Update money account balance by NET only
		if _, err := qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  acc.ID,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: net,
		}); err != nil {
			return db.SalarySlip{}, err
		}

		// 2. Create money_transaction for Activity (NET only)
		mTx, err := qtx.CreateMoneyTransaction(ctx, db.CreateMoneyTransactionParams{
			WorkspaceID:      workspaceID,
			Direction:        "money_in",
			Status:           "posted",
			AmountMinor:      net,
			Currency:         currency,
			CurrencyExponent: int32(exponent),
			EffectiveDate:    pgtype.Date{Time: payDate, Valid: true},
			MoneyAccountID:   pgtype.Int8{Int64: acc.ID, Valid: true},
			CounterpartyName: pgtype.Text{String: employerName, Valid: true},
			Purpose:          "Salary from " + employerName,
			Notes:            optionalPgText(in.Notes),
			CreatedByUserID:  pgtype.Int8{Int64: userID, Valid: userID > 0},
			PostedAt:         pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true},
		})
		if err != nil {
			return db.SalarySlip{}, err
		}

		// 3. Post balanced ledger entry for NET only (deductions are NOT posted as expenses)
		entry, err := qtx.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
			WorkspaceID:      workspaceID,
			SourceType:       "salary_slip",
			SourceID:         mTx.ID,
			EntryDate:        pgtype.Date{Time: payDate, Valid: true},
			Currency:         currency,
			CurrencyExponent: int32(exponent),
			Description:      pgtype.Text{String: "Salary from " + employerName, Valid: true},
		})
		if err != nil {
			return db.SalarySlip{}, err
		}
		if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID, WorkspaceID: workspaceID, AccountID: pgtype.Int8{Int64: acc.ID, Valid: true},
			AccountClass: "asset", DebitMinor: net, Description: pgtype.Text{String: "Salary into " + acc.Name, Valid: true},
		}); err != nil {
			return db.SalarySlip{}, err
		}
		if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID, WorkspaceID: workspaceID, AccountClass: "revenue",
			CreditMinor: net, Description: pgtype.Text{String: "Salary", Valid: true},
		}); err != nil {
			return db.SalarySlip{}, err
		}

		transactionID = pgtype.Int8{Int64: mTx.ID, Valid: true}
		ledgerID = pgtype.Int8{Int64: entry.ID, Valid: true}
	}
	slip, err := qtx.CreateSalarySlip(ctx, db.CreateSalarySlipParams{
		WorkspaceID:          workspaceID,
		EmployerID:           empID,
		EmployerName:         employerName,
		PeriodStart:          pStart,
		PeriodEnd:            pEnd,
		PayDate:              pgtype.Date{Time: payDate, Valid: true},
		GrossMinor:           gross,
		TaxMinor:             tax,
		PensionMinor:         pension,
		NhfMinor:             nhf,
		OtherDeductionsMinor: otherDed,
		NetMinor:             net,
		Currency:             currency,
		CurrencyExponent:     int16(exponent),
		MoneyAccountID:       acc.ID,
		MoneyTransactionID:   transactionID,
		LedgerEntryID:        ledgerID,
		Notes:                optionalPgText(in.Notes),
		IdempotencyKey:       pgtype.Text{String: idempKey, Valid: idempKey != ""},
		CreatedByUserID:      pgtype.Int8{Int64: userID, Valid: userID > 0},
	})
	if err != nil {
		return db.SalarySlip{}, err
	}

	if len(in.Items) > 0 || reason != "" {
		items := append([]PayItem{}, in.Items...)
		if _, err := tx.Exec(ctx, `INSERT INTO salary_slip_details (salary_slip_id,items,difference_reason) VALUES ($1,$2,$3)`, slip.ID, items, reason); err != nil {
			return db.SalarySlip{}, err
		}
	}
	if in.SaveSetup {
		if _, err := tx.Exec(ctx, `INSERT INTO salary_setups (workspace_id,setup) VALUES ($1,$2) ON CONFLICT (workspace_id) DO UPDATE SET setup=excluded.setup`, workspaceID, setup); err != nil {
			return db.SalarySlip{}, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return db.SalarySlip{}, err
	}
	return slip, nil
}

func (s *Service) ListSalarySlips(ctx context.Context, workspaceID int64, limit int32) ([]db.SalarySlip, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	return s.queries.ListSalarySlips(ctx, db.ListSalarySlipsParams{WorkspaceID: workspaceID, Limit: limit})
}

// ─── Personal: Gig Clients & Gigs ────────────────────────────────────────────

type CreateGigClientInput struct {
	Name           string `json:"name" binding:"required"`
	Phone          string `json:"phone"`
	Email          string `json:"email"`
	Notes          string `json:"notes"`
	IdempotencyKey string `json:"idempotency_key"`
}

type CreateGigInput struct {
	GigClientID      int64  `json:"gig_client_id"`
	ClientName       string `json:"client_name"`
	Title            string `json:"title" binding:"required"`
	AmountMinor      int64  `json:"amount_minor"`
	Amount           string `json:"amount"`
	PlatformFeeMinor int64  `json:"platform_fee_minor"`
	PlatformFee      string `json:"platform_fee"`
	Currency         string `json:"currency"`
	Status           string `json:"status"` // promised, invoiced
	DueDate          string `json:"due_date"`
	Notes            string `json:"notes"`
	IdempotencyKey   string `json:"idempotency_key"`
}

type UpdateGigInput struct {
	Title            string `json:"title"`
	ClientName       string `json:"client_name"`
	AmountMinor      int64  `json:"amount_minor"`
	Amount           string `json:"amount"`
	PlatformFeeMinor *int64 `json:"platform_fee_minor"`
	PlatformFee      string `json:"platform_fee"`
	Status           string `json:"status"`
	DueDate          string `json:"due_date"`
	Notes            string `json:"notes"`
}

type MarkGigPaidInput struct {
	MoneyAccountID   int64  `json:"money_account_id" binding:"required"`
	PaidDate         string `json:"paid_date" binding:"required"`
	PlatformFeeMinor *int64 `json:"platform_fee_minor"`
	PlatformFee      string `json:"platform_fee"`
}

func (s *Service) CreateGigClient(ctx context.Context, workspaceID int64, in CreateGigClientInput) (db.GigClient, error) {
	idempKey := strings.TrimSpace(in.IdempotencyKey)
	if idempKey != "" {
		existing, err := s.queries.GetGigClientByIdempotency(ctx, db.GetGigClientByIdempotencyParams{
			WorkspaceID:    workspaceID,
			IdempotencyKey: pgtype.Text{String: idempKey, Valid: true},
		})
		if err == nil {
			return existing, nil
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return db.GigClient{}, err
		}
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return db.GigClient{}, errors.New("client name is required")
	}
	return s.queries.CreateGigClient(ctx, db.CreateGigClientParams{
		WorkspaceID:    workspaceID,
		Name:           name,
		Phone:          optionalPgText(in.Phone),
		Email:          optionalPgText(in.Email),
		Notes:          optionalPgText(in.Notes),
		IdempotencyKey: pgtype.Text{String: idempKey, Valid: idempKey != ""},
	})
}

func (s *Service) ListGigClients(ctx context.Context, workspaceID int64, limit int32) ([]db.GigClient, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	return s.queries.ListGigClients(ctx, db.ListGigClientsParams{WorkspaceID: workspaceID, Limit: limit})
}

// CreateGig creates an unpaid gig (promised or invoiced) — posts NOTHING to ledger or accounts.
func (s *Service) CreateGig(ctx context.Context, workspaceID, userID int64, in CreateGigInput) (db.Gig, error) {
	idempKey := strings.TrimSpace(in.IdempotencyKey)
	if idempKey != "" {
		existing, err := s.queries.GetGigByIdempotency(ctx, db.GetGigByIdempotencyParams{
			WorkspaceID:    workspaceID,
			IdempotencyKey: pgtype.Text{String: idempKey, Valid: true},
		})
		if err == nil {
			return existing, nil
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return db.Gig{}, err
		}
	}

	title := strings.TrimSpace(in.Title)
	if title == "" {
		return db.Gig{}, errors.New("gig title is required")
	}
	clientName := strings.TrimSpace(in.ClientName)
	var clientID pgtype.Int8
	if in.GigClientID > 0 {
		cl, err := s.queries.GetGigClientByID(ctx, db.GetGigClientByIDParams{ID: in.GigClientID, WorkspaceID: workspaceID})
		if err != nil {
			return db.Gig{}, ErrNotFound
		}
		clientID = pgtype.Int8{Int64: cl.ID, Valid: true}
		if clientName == "" {
			clientName = cl.Name
		}
	}
	if clientName == "" {
		clientName = "Client"
	}

	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "NGN"
	}
	exponent := CurrencyExponent(currency)
	amountMinor, err := parseMinorOrMajor(in.AmountMinor, in.Amount, exponent)
	if err != nil {
		return db.Gig{}, err
	}
	if amountMinor <= 0 {
		return db.Gig{}, errors.New("gig amount must be greater than zero")
	}
	feeMinor, err := parseMinorOrMajor(in.PlatformFeeMinor, in.PlatformFee, exponent)
	if err != nil {
		return db.Gig{}, err
	}
	if feeMinor < 0 || feeMinor > amountMinor {
		return db.Gig{}, errors.New("platform fee cannot exceed gig amount")
	}

	status := strings.ToLower(strings.TrimSpace(in.Status))
	if status == "" {
		status = "promised"
	}
	if status != "promised" && status != "invoiced" {
		return db.Gig{}, errors.New("new gig status must be promised or invoiced; use mark-paid to record payment")
	}

	dueDate, err := parseOptionalDate(in.DueDate)
	if err != nil {
		return db.Gig{}, err
	}

	return s.queries.CreateGig(ctx, db.CreateGigParams{
		WorkspaceID:      workspaceID,
		GigClientID:      clientID,
		ClientName:       clientName,
		Title:            title,
		AmountMinor:      amountMinor,
		PlatformFeeMinor: feeMinor,
		Currency:         currency,
		CurrencyExponent: int16(exponent),
		Status:           status,
		DueDate:          dueDate,
		Notes:            optionalPgText(in.Notes),
		IdempotencyKey:   pgtype.Text{String: idempKey, Valid: idempKey != ""},
		CreatedByUserID:  pgtype.Int8{Int64: userID, Valid: userID > 0},
	})
}

func (s *Service) ListGigs(ctx context.Context, workspaceID int64, status string, limit int32) ([]db.Gig, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	var stParam pgtype.Text
	if st := strings.ToLower(strings.TrimSpace(status)); st != "" {
		stParam = pgtype.Text{String: st, Valid: true}
	}
	return s.queries.ListGigs(ctx, db.ListGigsParams{WorkspaceID: workspaceID, Limit: limit, Status: stParam})
}

func (s *Service) UpdateGig(ctx context.Context, workspaceID, gigID int64, in UpdateGigInput) (db.Gig, error) {
	orig, err := s.queries.GetGigByID(ctx, db.GetGigByIDParams{ID: gigID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return db.Gig{}, ErrNotFound
	} else if err != nil {
		return db.Gig{}, err
	}
	if orig.Status == "paid" {
		return db.Gig{}, errors.New("cannot edit a gig that is already paid")
	}

	exponent := int(orig.CurrencyExponent)
	title := orig.Title
	if strings.TrimSpace(in.Title) != "" {
		title = strings.TrimSpace(in.Title)
	}
	clientName := orig.ClientName
	if strings.TrimSpace(in.ClientName) != "" {
		clientName = strings.TrimSpace(in.ClientName)
	}
	amountMinor := orig.AmountMinor
	if in.AmountMinor > 0 || strings.TrimSpace(in.Amount) != "" {
		parsed, err := parseMinorOrMajor(in.AmountMinor, in.Amount, exponent)
		if err != nil {
			return db.Gig{}, err
		}
		if parsed > 0 {
			amountMinor = parsed
		}
	}
	feeMinor := orig.PlatformFeeMinor
	if in.PlatformFeeMinor != nil {
		feeMinor = *in.PlatformFeeMinor
	} else if strings.TrimSpace(in.PlatformFee) != "" {
		parsed, err := parseMinorOrMajor(0, in.PlatformFee, exponent)
		if err != nil {
			return db.Gig{}, err
		}
		feeMinor = parsed
	}
	if feeMinor < 0 || feeMinor > amountMinor {
		return db.Gig{}, errors.New("platform fee cannot exceed gig amount")
	}
	status := orig.Status
	if st := strings.ToLower(strings.TrimSpace(in.Status)); st != "" {
		if st != "promised" && st != "invoiced" && st != "cancelled" {
			return db.Gig{}, errors.New("status must be promised, invoiced, or cancelled")
		}
		status = st
	}
	dueDate := orig.DueDate
	if in.DueDate != "" {
		parsed, err := parseOptionalDate(in.DueDate)
		if err != nil {
			return db.Gig{}, err
		}
		dueDate = parsed
	}
	notes := orig.Notes
	if in.Notes != "" {
		notes = pgtype.Text{String: in.Notes, Valid: true}
	}

	return s.queries.UpdateGig(ctx, db.UpdateGigParams{
		ID:               gigID,
		WorkspaceID:      workspaceID,
		Title:            title,
		ClientName:       clientName,
		AmountMinor:      amountMinor,
		PlatformFeeMinor: feeMinor,
		Status:           status,
		DueDate:          dueDate,
		Notes:            notes,
	})
}

// MarkGigPaid marks a gig paid and posts a balanced ledger entry:
// Debit money account (amount - fee), Debit expense "Platform fees" (fee), Credit revenue "Gig income" (amount).
func (s *Service) MarkGigPaid(ctx context.Context, workspaceID, userID, gigID int64, in MarkGigPaidInput) (db.Gig, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.Gig{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	gig, err := qtx.GetGigByIDForUpdate(ctx, db.GetGigByIDForUpdateParams{ID: gigID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return db.Gig{}, ErrNotFound
	} else if err != nil {
		return db.Gig{}, err
	}
	if gig.Status == "paid" {
		return db.Gig{}, errors.New("gig is already marked paid")
	}

	acc, err := qtx.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: in.MoneyAccountID, WorkspaceID: workspaceID})
	if err != nil {
		return db.Gig{}, errors.New("money account not found in workspace")
	}

	paidDate, err := time.Parse("2006-01-02", strings.TrimSpace(in.PaidDate))
	if err != nil {
		return db.Gig{}, fmt.Errorf("invalid paid_date: %w", err)
	}

	feeMinor := gig.PlatformFeeMinor
	if in.PlatformFeeMinor != nil {
		feeMinor = *in.PlatformFeeMinor
	} else if strings.TrimSpace(in.PlatformFee) != "" {
		parsed, err := parseMinorOrMajor(0, in.PlatformFee, int(gig.CurrencyExponent))
		if err != nil {
			return db.Gig{}, err
		}
		feeMinor = parsed
	}
	if feeMinor < 0 || feeMinor > gig.AmountMinor {
		return db.Gig{}, errors.New("platform fee cannot exceed gig amount")
	}
	netReceived := gig.AmountMinor - feeMinor

	// Update money account balance by net received
	if netReceived > 0 {
		if _, err := qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  acc.ID,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: netReceived,
		}); err != nil {
			return db.Gig{}, err
		}
	}

	// Create money_transaction for Activity
	mTx, err := qtx.CreateMoneyTransaction(ctx, db.CreateMoneyTransactionParams{
		WorkspaceID:      workspaceID,
		Direction:        "money_in",
		Status:           "posted",
		AmountMinor:      netReceived,
		Currency:         gig.Currency,
		CurrencyExponent: int32(gig.CurrencyExponent),
		EffectiveDate:    pgtype.Date{Time: paidDate, Valid: true},
		MoneyAccountID:   pgtype.Int8{Int64: acc.ID, Valid: true},
		CounterpartyName: pgtype.Text{String: gig.ClientName, Valid: true},
		Purpose:          "Gig: " + gig.Title,
		Notes:            gig.Notes,
		CreatedByUserID:  pgtype.Int8{Int64: userID, Valid: userID > 0},
		PostedAt:         pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true},
	})
	if err != nil {
		return db.Gig{}, err
	}

	entry, err := qtx.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
		WorkspaceID:      workspaceID,
		SourceType:       "gig_payment",
		SourceID:         gig.ID,
		EntryDate:        pgtype.Date{Time: paidDate, Valid: true},
		Currency:         gig.Currency,
		CurrencyExponent: int32(gig.CurrencyExponent),
		Description:      pgtype.Text{String: fmt.Sprintf("Gig payment: %s (%s)", gig.Title, gig.ClientName), Valid: true},
	})
	if err != nil {
		return db.Gig{}, err
	}

	// Debit money account (net) + Debit Platform fees (fee) = Credit Gig income (gross)
	if netReceived > 0 {
		if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID, WorkspaceID: workspaceID, AccountID: pgtype.Int8{Int64: acc.ID, Valid: true},
			AccountClass: "asset", DebitMinor: netReceived, Description: pgtype.Text{String: "Gig payment into " + acc.Name, Valid: true},
		}); err != nil {
			return db.Gig{}, err
		}
	}
	if feeMinor > 0 {
		if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID, WorkspaceID: workspaceID, AccountClass: "expense",
			DebitMinor: feeMinor, Description: pgtype.Text{String: "Platform fees", Valid: true},
		}); err != nil {
			return db.Gig{}, err
		}
	}
	if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
		LedgerEntryID: entry.ID, WorkspaceID: workspaceID, AccountClass: "revenue",
		CreditMinor: gig.AmountMinor, Description: pgtype.Text{String: "Gig income", Valid: true},
	}); err != nil {
		return db.Gig{}, err
	}

	paid, err := qtx.MarkGigPaid(ctx, db.MarkGigPaidParams{
		ID:                 gig.ID,
		WorkspaceID:        workspaceID,
		PaidDate:           pgtype.Date{Time: paidDate, Valid: true},
		PlatformFeeMinor:   feeMinor,
		MoneyAccountID:     pgtype.Int8{Int64: acc.ID, Valid: true},
		MoneyTransactionID: pgtype.Int8{Int64: mTx.ID, Valid: true},
		LedgerEntryID:      pgtype.Int8{Int64: entry.ID, Valid: true},
	})
	if err != nil {
		return db.Gig{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return db.Gig{}, err
	}
	return paid, nil
}
