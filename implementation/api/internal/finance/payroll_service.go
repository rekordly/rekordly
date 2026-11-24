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

var (
	ErrPayRunNotDraft       = errors.New("pay run is not in draft status")
	ErrPayRunNotPaid        = errors.New("pay run is not in paid status")
	ErrPayRunHasNoLines     = errors.New("pay run must have at least one staff line")
	ErrPayRunInvalidAmounts = errors.New("deductions cannot exceed gross pay for a staff member")
)

type CreateStaffMemberInput struct {
	PaySetup          *PaySetup `json:"pay_setup"`
	FullName          string    `json:"full_name" binding:"required"`
	Role              string    `json:"role"`
	Phone             string    `json:"phone"`
	Email             string    `json:"email"`
	PayType           string    `json:"pay_type"`
	BasePayMinor      int64     `json:"base_pay_minor"`
	BasePay           string    `json:"base_pay"`
	Currency          string    `json:"currency"`
	BankName          string    `json:"bank_name"`
	BankAccountNumber string    `json:"bank_account_number"`
	BankAccountName   string    `json:"bank_account_name"`
	StartDate         string    `json:"start_date"`
	IdempotencyKey    string    `json:"idempotency_key"`
}

type UpdateStaffMemberInput struct {
	FullName          string  `json:"full_name"`
	Role              *string `json:"role"`
	Phone             *string `json:"phone"`
	Email             *string `json:"email"`
	PayType           string  `json:"pay_type"`
	BasePayMinor      *int64  `json:"base_pay_minor"`
	BasePay           string  `json:"base_pay"`
	BankName          *string `json:"bank_name"`
	BankAccountNumber string  `json:"bank_account_number"`
	BankAccountName   *string `json:"bank_account_name"`
	StartDate         *string `json:"start_date"`
}

// StaffMemberView masks bank_account_number to the last 4 digits in list/detail responses.
type StaffMemberView struct {
	PaySetup                *PaySetup `json:"pay_setup,omitempty"`
	ID                      int64     `json:"id"`
	WorkspaceID             int64     `json:"workspace_id"`
	FullName                string    `json:"full_name"`
	Role                    string    `json:"role"`
	Phone                   string    `json:"phone,omitempty"`
	Email                   string    `json:"email,omitempty"`
	PayType                 string    `json:"pay_type"`
	BasePayMinor            int64     `json:"base_pay_minor,string"`
	Currency                string    `json:"currency"`
	CurrencyExponent        int16     `json:"currency_exponent"`
	BankName                string    `json:"bank_name,omitempty"`
	BankAccountNumberMasked string    `json:"bank_account_number_masked,omitempty"`
	BankAccountName         string    `json:"bank_account_name,omitempty"`
	StartDate               string    `json:"start_date,omitempty"`
	EndDate                 string    `json:"end_date,omitempty"`
	Status                  string    `json:"status"`
}

func maskBankAccountNumber(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if len(trimmed) <= 4 {
		return "••••" + trimmed
	}
	return "••••" + trimmed[len(trimmed)-4:]
}

func toStaffMemberView(m db.StaffMember) StaffMemberView {
	v := StaffMemberView{
		ID:                      m.ID,
		WorkspaceID:             m.WorkspaceID,
		FullName:                m.FullName,
		Role:                    m.Role,
		Phone:                   m.Phone.String,
		Email:                   m.Email.String,
		PayType:                 m.PayType,
		BasePayMinor:            m.BasePayMinor,
		Currency:                m.Currency,
		CurrencyExponent:        m.CurrencyExponent,
		BankName:                m.BankName.String,
		BankAccountNumberMasked: maskBankAccountNumber(m.BankAccountNumber.String),
		BankAccountName:         m.BankAccountName.String,
		Status:                  m.Status,
	}
	if m.StartDate.Valid {
		v.StartDate = m.StartDate.Time.Format("2006-01-02")
	}
	if m.EndDate.Valid {
		v.EndDate = m.EndDate.Time.Format("2006-01-02")
	}
	return v
}

func normalizePayType(raw string) (string, error) {
	p := strings.ToLower(strings.TrimSpace(raw))
	if p == "" {
		return "monthly", nil
	}
	switch p {
	case "monthly", "weekly", "daily":
		return p, nil
	default:
		return "", fmt.Errorf("invalid pay_type %q", raw)
	}
}

func (s *Service) CreateStaffMember(ctx context.Context, workspaceID int64, in CreateStaffMemberInput) (StaffMemberView, error) {
	idempKey := strings.TrimSpace(in.IdempotencyKey)
	if idempKey != "" {
		existing, err := s.queries.GetStaffMemberByIdempotency(ctx, db.GetStaffMemberByIdempotencyParams{
			WorkspaceID:    workspaceID,
			IdempotencyKey: pgtype.Text{String: idempKey, Valid: true},
		})
		if err == nil {
			return toStaffMemberView(existing), nil
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return StaffMemberView{}, err
		}
	}

	fullName := strings.TrimSpace(in.FullName)
	if fullName == "" {
		return StaffMemberView{}, errors.New("staff full name is required")
	}
	payType, err := normalizePayType(in.PayType)
	if err != nil {
		return StaffMemberView{}, err
	}
	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "NGN"
	}
	exponent := CurrencyExponent(currency)
	basePay := in.BasePayMinor
	if basePay == 0 && strings.TrimSpace(in.BasePay) != "" {
		parsed, err := parseMinorOrMajor(0, in.BasePay, exponent)
		if err != nil {
			return StaffMemberView{}, fmt.Errorf("invalid base_pay: %w", err)
		}
		basePay = parsed
	}
	if basePay < 0 {
		return StaffMemberView{}, errors.New("base pay cannot be negative")
	}
	startDate, err := parseOptionalDate(in.StartDate)
	if err != nil {
		return StaffMemberView{}, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return StaffMemberView{}, err
	}
	defer tx.Rollback(ctx)
	rec, err := s.queries.WithTx(tx).CreateStaffMember(ctx, db.CreateStaffMemberParams{
		WorkspaceID:       workspaceID,
		FullName:          fullName,
		Role:              strings.TrimSpace(in.Role),
		Phone:             optionalPgText(in.Phone),
		Email:             optionalPgText(in.Email),
		PayType:           payType,
		BasePayMinor:      basePay,
		Currency:          currency,
		CurrencyExponent:  int16(exponent),
		BankName:          optionalPgText(in.BankName),
		BankAccountNumber: optionalPgText(in.BankAccountNumber),
		BankAccountName:   optionalPgText(in.BankAccountName),
		StartDate:         startDate,
		IdempotencyKey:    pgtype.Text{String: idempKey, Valid: idempKey != ""},
	})
	if err != nil {
		return StaffMemberView{}, err
	}
	if in.PaySetup != nil {
		if err := saveStaffPaySetup(ctx, tx, rec, *in.PaySetup); err != nil {
			return StaffMemberView{}, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return StaffMemberView{}, err
	}
	return toStaffMemberView(rec), nil
}

func (s *Service) ListStaffMembers(ctx context.Context, workspaceID int64, status string, limit int32) ([]StaffMemberView, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	var stParam pgtype.Text
	if st := strings.ToLower(strings.TrimSpace(status)); st != "" {
		stParam = pgtype.Text{String: st, Valid: true}
	}
	rows, err := s.queries.ListStaffMembers(ctx, db.ListStaffMembersParams{
		WorkspaceID: workspaceID,
		Limit:       limit,
		Status:      stParam,
	})
	if err != nil {
		return nil, err
	}
	out := make([]StaffMemberView, 0, len(rows))
	for _, r := range rows {
		out = append(out, toStaffMemberView(r))
	}
	return out, nil
}

func (s *Service) UpdateStaffMember(ctx context.Context, workspaceID, staffID int64, in UpdateStaffMemberInput) (StaffMemberView, error) {
	orig, err := s.queries.GetStaffMemberByID(ctx, db.GetStaffMemberByIDParams{
		ID:          staffID,
		WorkspaceID: workspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return StaffMemberView{}, ErrNotFound
	} else if err != nil {
		return StaffMemberView{}, err
	}

	fullName := orig.FullName
	if strings.TrimSpace(in.FullName) != "" {
		fullName = strings.TrimSpace(in.FullName)
	}
	role := orig.Role
	if in.Role != nil {
		role = strings.TrimSpace(*in.Role)
	}
	payType := orig.PayType
	if strings.TrimSpace(in.PayType) != "" {
		pt, err := normalizePayType(in.PayType)
		if err != nil {
			return StaffMemberView{}, err
		}
		payType = pt
	}
	basePay := orig.BasePayMinor
	if in.BasePayMinor != nil {
		basePay = *in.BasePayMinor
	} else if strings.TrimSpace(in.BasePay) != "" {
		parsed, err := parseMinorOrMajor(0, in.BasePay, int(orig.CurrencyExponent))
		if err != nil {
			return StaffMemberView{}, err
		}
		basePay = parsed
	}
	phone := orig.Phone
	if in.Phone != nil {
		phone = optionalPgText(*in.Phone)
	}
	email := orig.Email
	if in.Email != nil {
		email = optionalPgText(*in.Email)
	}
	bankName := orig.BankName
	if in.BankName != nil {
		bankName = optionalPgText(*in.BankName)
	}
	bankAccNum := orig.BankAccountNumber
	if in.BankAccountNumber != "" {
		bankAccNum = pgtype.Text{String: strings.TrimSpace(in.BankAccountNumber), Valid: true}
	}
	bankAccName := orig.BankAccountName
	if in.BankAccountName != nil {
		bankAccName = optionalPgText(*in.BankAccountName)
	}
	startDate := orig.StartDate
	if in.StartDate != nil {
		parsed, err := parseOptionalDate(*in.StartDate)
		if err != nil {
			return StaffMemberView{}, err
		}
		startDate = parsed
	}

	updated, err := s.queries.UpdateStaffMember(ctx, db.UpdateStaffMemberParams{
		ID:                staffID,
		WorkspaceID:       workspaceID,
		FullName:          fullName,
		Role:              role,
		Phone:             phone,
		Email:             email,
		PayType:           payType,
		BasePayMinor:      basePay,
		BankName:          bankName,
		BankAccountNumber: bankAccNum,
		BankAccountName:   bankAccName,
		StartDate:         startDate,
	})
	if err != nil {
		return StaffMemberView{}, err
	}
	return toStaffMemberView(updated), nil
}

func (s *Service) MarkStaffMemberLeft(ctx context.Context, workspaceID, staffID int64, endDateStr string) (StaffMemberView, error) {
	endDate := pgtype.Date{Time: time.Now().UTC(), Valid: true}
	if strings.TrimSpace(endDateStr) != "" {
		parsed, err := parseOptionalDate(endDateStr)
		if err != nil {
			return StaffMemberView{}, err
		}
		endDate = parsed
	}
	rec, err := s.queries.MarkStaffMemberLeft(ctx, db.MarkStaffMemberLeftParams{
		ID:          staffID,
		WorkspaceID: workspaceID,
		EndDate:     endDate,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return StaffMemberView{}, ErrNotFound
	} else if err != nil {
		return StaffMemberView{}, err
	}
	return toStaffMemberView(rec), nil
}

// ─── Pay Runs ─────────────────────────────────────────────────────────────────

type PayRunLineInput struct {
	Items                []PayItem `json:"items"`
	StaffMemberID        int64     `json:"staff_member_id" binding:"required"`
	BasePayMinor         int64     `json:"base_pay_minor"`
	BasePay              string    `json:"base_pay"`
	BonusMinor           int64     `json:"bonus_minor"`
	Bonus                string    `json:"bonus"`
	PayeMinor            int64     `json:"paye_minor"`
	Paye                 string    `json:"paye"`
	PensionMinor         int64     `json:"pension_minor"`
	Pension              string    `json:"pension"`
	NhfMinor             int64     `json:"nhf_minor"`
	Nhf                  string    `json:"nhf"`
	OtherDeductionsMinor int64     `json:"other_deductions_minor"`
	OtherDeductions      string    `json:"other_deductions"`
	Notes                string    `json:"notes"`
}

type CreatePayRunInput struct {
	PeriodStart    string            `json:"period_start" binding:"required"`
	PeriodEnd      string            `json:"period_end" binding:"required"`
	PayDate        string            `json:"pay_date" binding:"required"`
	Currency       string            `json:"currency"`
	MoneyAccountID int64             `json:"money_account_id"`
	Lines          []PayRunLineInput `json:"lines"` // optional: if empty, pre-fills all active staff
	IdempotencyKey string            `json:"idempotency_key"`
}

type PayPayRunInput struct {
	StaffIDs       []int64 `json:"staff_ids"`
	MoneyAccountID int64   `json:"money_account_id" binding:"required"`
	PayDate        string  `json:"pay_date"`
}

type PayRunView struct {
	db.PayRun
	GrossTotalMinor      int64 `json:"gross_total_minor,string"`
	DeductionsTotalMinor int64 `json:"deductions_total_minor,string"`
	NetTotalMinor        int64 `json:"net_total_minor,string"`
}

func toPayRunView(r db.PayRun) PayRunView {
	return PayRunView{
		PayRun:               r,
		GrossTotalMinor:      r.GrossTotalMinor,
		DeductionsTotalMinor: r.DeductionsTotalMinor,
		NetTotalMinor:        r.NetTotalMinor,
	}
}

type PayRunLineView struct {
	Items []PayItem `json:"items,omitempty"`
	db.PayRunLine
	BasePayMinor         int64 `json:"base_pay_minor,string"`
	BonusMinor           int64 `json:"bonus_minor,string"`
	PayeMinor            int64 `json:"paye_minor,string"`
	PensionMinor         int64 `json:"pension_minor,string"`
	NhfMinor             int64 `json:"nhf_minor,string"`
	OtherDeductionsMinor int64 `json:"other_deductions_minor,string"`
	NetPayMinor          int64 `json:"net_pay_minor,string"`
}

func toPayRunLineView(l db.PayRunLine) PayRunLineView {
	return PayRunLineView{
		PayRunLine:           l,
		BasePayMinor:         l.BasePayMinor,
		BonusMinor:           l.BonusMinor,
		PayeMinor:            l.PayeMinor,
		PensionMinor:         l.PensionMinor,
		NhfMinor:             l.NhfMinor,
		OtherDeductionsMinor: l.OtherDeductionsMinor,
		NetPayMinor:          l.NetPayMinor,
	}
}

func toPayRunLineViews(lines []db.PayRunLine) []PayRunLineView {
	out := make([]PayRunLineView, 0, len(lines))
	for _, l := range lines {
		out = append(out, toPayRunLineView(l))
	}
	return out
}

type PayRunDetail struct {
	RemainingRunID int64            `json:"remaining_run_id,omitempty"`
	PayRun         PayRunView       `json:"pay_run"`
	Lines          []PayRunLineView `json:"lines"`
}

func parseMinorOrMajor(minor int64, major string, exponent int) (int64, error) {
	if minor < 0 {
		return 0, ErrNegativeAmount
	}
	if minor > 0 {
		return minor, nil
	}
	if strings.TrimSpace(major) == "" {
		return 0, nil
	}
	parsed, err := ParseMajorToMinor(major, exponent)
	// The general money parser requires a positive amount. Optional payroll
	// components also allow zero, while a leading minus remains invalid.
	if errors.Is(err, ErrNegativeAmount) {
		return 0, nil
	}
	return parsed, err
}

func (s *Service) CreatePayRun(ctx context.Context, workspaceID, userID int64, in CreatePayRunInput) (PayRunDetail, error) {
	idempKey := strings.TrimSpace(in.IdempotencyKey)
	if idempKey != "" {
		existing, err := s.queries.GetPayRunByIdempotency(ctx, db.GetPayRunByIdempotencyParams{
			WorkspaceID:    workspaceID,
			IdempotencyKey: pgtype.Text{String: idempKey, Valid: true},
		})
		if err == nil {
			return s.GetPayRun(ctx, workspaceID, existing.ID)
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return PayRunDetail{}, err
		}
	}

	pStart, err := time.Parse("2006-01-02", strings.TrimSpace(in.PeriodStart))
	if err != nil {
		return PayRunDetail{}, fmt.Errorf("invalid period_start: %w", err)
	}
	pEnd, err := time.Parse("2006-01-02", strings.TrimSpace(in.PeriodEnd))
	if err != nil {
		return PayRunDetail{}, fmt.Errorf("invalid period_end: %w", err)
	}
	payDate, err := time.Parse("2006-01-02", strings.TrimSpace(in.PayDate))
	if err != nil {
		return PayRunDetail{}, fmt.Errorf("invalid pay_date: %w", err)
	}

	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "NGN"
	}
	exponent := CurrencyExponent(currency)

	if pEnd.Before(pStart) {
		return PayRunDetail{}, errors.New("period end must be on or after the start date")
	}
	if in.MoneyAccountID > 0 {
		acc, err := s.queries.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: in.MoneyAccountID, WorkspaceID: workspaceID})
		if err != nil || acc.Currency != currency {
			return PayRunDetail{}, errors.New("choose an account in the payroll currency")
		}
	}
	lineInputs := in.Lines
	if len(lineInputs) == 0 {
		activeStaff, err := s.queries.ListStaffMembers(ctx, db.ListStaffMembersParams{
			WorkspaceID: workspaceID,
			Limit:       200,
			Status:      pgtype.Text{String: "active", Valid: true},
		})
		if err != nil {
			return PayRunDetail{}, err
		}
		for _, st := range activeStaff {
			line := PayRunLineInput{StaffMemberID: st.ID, BasePayMinor: st.BasePayMinor}
			setup, err := s.staffPaySetup(ctx, st.ID, pEnd)
			if err != nil {
				return PayRunDetail{}, err
			}
			if setup != nil {
				line.BasePayMinor = 0
				line.BasePay = setup.BasePay
				line.Items = setup.Items
				line.Pension = setup.Pension
				line.Nhf = setup.NHF
				line.OtherDeductions = setup.OtherDeductions
				if setup.WithholdPAYE {
					line.Paye = setup.PAYE
				}
			}
			lineInputs = append(lineInputs, line)
		}
	}
	if len(lineInputs) == 0 {
		return PayRunDetail{}, ErrPayRunHasNoLines
	}

	type preparedLine struct {
		items     []PayItem
		staffID   int64
		staffName string
		basePay   int64
		bonus     int64
		paye      int64
		pension   int64
		nhf       int64
		other     int64
		net       int64
		notes     string
	}
	var prepared []preparedLine
	var grossTotal, dedTotal, netTotal int64

	seenStaff := make(map[int64]bool, len(lineInputs))
	for _, li := range lineInputs {
		if seenStaff[li.StaffMemberID] {
			return PayRunDetail{}, errors.New("include each staff member only once per pay run")
		}
		seenStaff[li.StaffMemberID] = true
		st, err := s.queries.GetStaffMemberByID(ctx, db.GetStaffMemberByIDParams{
			ID:          li.StaffMemberID,
			WorkspaceID: workspaceID,
		})
		if err != nil {
			return PayRunDetail{}, fmt.Errorf("staff member %d not found in workspace", li.StaffMemberID)
		}
		basePay, err := parseMinorOrMajor(li.BasePayMinor, li.BasePay, exponent)
		if err != nil {
			return PayRunDetail{}, err
		}
		bonus, err := parseMinorOrMajor(li.BonusMinor, li.Bonus, exponent)
		if err != nil {
			return PayRunDetail{}, err
		}
		paye, err := parseMinorOrMajor(li.PayeMinor, li.Paye, exponent)
		if err != nil {
			return PayRunDetail{}, err
		}
		pension, err := parseMinorOrMajor(li.PensionMinor, li.Pension, exponent)
		if err != nil {
			return PayRunDetail{}, err
		}
		nhf, err := parseMinorOrMajor(li.NhfMinor, li.Nhf, exponent)
		if err != nil {
			return PayRunDetail{}, err
		}
		other, err := parseMinorOrMajor(li.OtherDeductionsMinor, li.OtherDeductions, exponent)
		if err != nil {
			return PayRunDetail{}, err
		}
		earnings, deductions, err := payItemTotals(li.Items, exponent, staffPayItemLimit)
		if err != nil {
			return PayRunDetail{}, err
		}
		if bonus > math.MaxInt64-earnings || other > math.MaxInt64-deductions {
			return PayRunDetail{}, ErrPayRunInvalidAmounts
		}
		bonus += earnings
		other += deductions
		if basePay > math.MaxInt64-bonus || paye > math.MaxInt64-pension || paye+pension > math.MaxInt64-nhf || paye+pension+nhf > math.MaxInt64-other {
			return PayRunDetail{}, ErrPayRunInvalidAmounts
		}
		gross := basePay + bonus
		ded := paye + pension + nhf + other
		if ded > gross {
			return PayRunDetail{}, ErrPayRunInvalidAmounts
		}
		net := gross - ded
		if grossTotal > math.MaxInt64-gross {
			return PayRunDetail{}, ErrPayRunInvalidAmounts
		}
		grossTotal += gross
		dedTotal += ded
		netTotal += net
		prepared = append(prepared, preparedLine{
			staffID:   st.ID,
			items:     li.Items,
			staffName: st.FullName,
			basePay:   basePay,
			bonus:     bonus,
			paye:      paye,
			pension:   pension,
			nhf:       nhf,
			other:     other,
			net:       net,
			notes:     li.Notes,
		})
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return PayRunDetail{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	run, err := qtx.CreatePayRun(ctx, db.CreatePayRunParams{
		WorkspaceID:          workspaceID,
		PeriodStart:          pgtype.Date{Time: pStart, Valid: true},
		PeriodEnd:            pgtype.Date{Time: pEnd, Valid: true},
		PayDate:              pgtype.Date{Time: payDate, Valid: true},
		Currency:             currency,
		CurrencyExponent:     int16(exponent),
		MoneyAccountID:       pgtype.Int8{Int64: in.MoneyAccountID, Valid: in.MoneyAccountID > 0},
		GrossTotalMinor:      grossTotal,
		DeductionsTotalMinor: dedTotal,
		NetTotalMinor:        netTotal,
		IdempotencyKey:       pgtype.Text{String: idempKey, Valid: idempKey != ""},
		CreatedByUserID:      pgtype.Int8{Int64: userID, Valid: userID > 0},
	})
	if err != nil {
		return PayRunDetail{}, err
	}

	savedLines := make([]PayRunLineView, 0, len(prepared))
	for _, pl := range prepared {
		rec, err := qtx.CreatePayRunLine(ctx, db.CreatePayRunLineParams{
			WorkspaceID:          workspaceID,
			PayRunID:             run.ID,
			StaffMemberID:        pl.staffID,
			StaffName:            pl.staffName,
			BasePayMinor:         pl.basePay,
			BonusMinor:           pl.bonus,
			PayeMinor:            pl.paye,
			PensionMinor:         pl.pension,
			NhfMinor:             pl.nhf,
			OtherDeductionsMinor: pl.other,
			NetPayMinor:          pl.net,
			Notes:                optionalPgText(pl.notes),
		})
		if err != nil {
			return PayRunDetail{}, err
		}
		if len(pl.items) > 0 {
			if _, err := tx.Exec(ctx, `INSERT INTO pay_run_line_items (pay_run_line_id,items) VALUES ($1,$2)`, rec.ID, pl.items); err != nil {
				return PayRunDetail{}, err
			}
		}
		view := toPayRunLineView(rec)
		view.Items = pl.items
		savedLines = append(savedLines, view)
	}

	if err := tx.Commit(ctx); err != nil {
		return PayRunDetail{}, err
	}
	return PayRunDetail{PayRun: toPayRunView(run), Lines: savedLines}, nil
}

func (s *Service) ListPayRuns(ctx context.Context, workspaceID int64, limit int32) ([]PayRunView, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	rows, err := s.queries.ListPayRuns(ctx, db.ListPayRunsParams{WorkspaceID: workspaceID, Limit: limit})
	if err != nil {
		return nil, err
	}
	out := make([]PayRunView, 0, len(rows))
	for _, r := range rows {
		out = append(out, toPayRunView(r))
	}
	return out, nil
}

func (s *Service) GetPayRun(ctx context.Context, workspaceID, payRunID int64) (PayRunDetail, error) {
	run, err := s.queries.GetPayRunByID(ctx, db.GetPayRunByIDParams{ID: payRunID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return PayRunDetail{}, ErrNotFound
	} else if err != nil {
		return PayRunDetail{}, err
	}
	lines, err := s.queries.ListPayRunLines(ctx, db.ListPayRunLinesParams{WorkspaceID: workspaceID, PayRunID: run.ID})
	if err != nil {
		return PayRunDetail{}, err
	}
	views := toPayRunLineViews(lines)
	for i := range views {
		err := s.pool.QueryRow(ctx, `SELECT items FROM pay_run_line_items WHERE pay_run_line_id=$1`, views[i].ID).Scan(&views[i].Items)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return PayRunDetail{}, err
		}
	}
	return PayRunDetail{PayRun: toPayRunView(run), Lines: views}, nil
}

func (s *Service) UpdatePayRunLines(ctx context.Context, workspaceID, payRunID int64, lineInputs []PayRunLineInput) (PayRunDetail, error) {
	return s.updatePayRunDraft(ctx, workspaceID, payRunID, lineInputs, "", nil)
}

func (s *Service) updatePayRunDraft(ctx context.Context, workspaceID, payRunID int64, lineInputs []PayRunLineInput, payDate string, moneyAccountID *int64) (PayRunDetail, error) {
	if len(lineInputs) == 0 {
		return PayRunDetail{}, ErrPayRunHasNoLines
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return PayRunDetail{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	run, err := qtx.GetPayRunByIDForUpdate(ctx, db.GetPayRunByIDForUpdateParams{ID: payRunID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return PayRunDetail{}, ErrNotFound
	} else if err != nil {
		return PayRunDetail{}, err
	}
	if run.Status != "draft" {
		return PayRunDetail{}, ErrPayRunNotDraft
	}

	if payDate != "" {
		date, err := time.Parse(time.DateOnly, payDate)
		if err != nil {
			return PayRunDetail{}, fmt.Errorf("invalid pay_date: %w", err)
		}
		run.PayDate = pgtype.Date{Time: date, Valid: true}
	}
	if moneyAccountID != nil {
		run.MoneyAccountID = pgtype.Int8{}
		if *moneyAccountID > 0 {
			acc, err := qtx.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: *moneyAccountID, WorkspaceID: workspaceID})
			if err != nil || acc.Currency != run.Currency {
				return PayRunDetail{}, errors.New("choose an account in the payroll currency")
			}
			run.MoneyAccountID = pgtype.Int8{Int64: acc.ID, Valid: true}
		}
	}
	if payDate != "" || moneyAccountID != nil {
		if _, err := tx.Exec(ctx, `UPDATE pay_runs SET pay_date=$1,money_account_id=$2 WHERE workspace_id=$3 AND id=$4`, run.PayDate, run.MoneyAccountID, workspaceID, run.ID); err != nil {
			return PayRunDetail{}, err
		}
	}
	exponent := int(run.CurrencyExponent)
	if err := qtx.DeletePayRunLines(ctx, db.DeletePayRunLinesParams{WorkspaceID: workspaceID, PayRunID: run.ID}); err != nil {
		return PayRunDetail{}, err
	}

	var grossTotal, dedTotal, netTotal int64
	savedLines := make([]PayRunLineView, 0, len(lineInputs))
	seenStaff := make(map[int64]bool, len(lineInputs))
	for _, li := range lineInputs {
		if seenStaff[li.StaffMemberID] {
			return PayRunDetail{}, errors.New("include each staff member only once per pay run")
		}
		seenStaff[li.StaffMemberID] = true
		st, err := qtx.GetStaffMemberByID(ctx, db.GetStaffMemberByIDParams{ID: li.StaffMemberID, WorkspaceID: workspaceID})
		if err != nil {
			return PayRunDetail{}, fmt.Errorf("staff member %d not found in workspace", li.StaffMemberID)
		}
		basePay, err := parseMinorOrMajor(li.BasePayMinor, li.BasePay, exponent)
		if err != nil {
			return PayRunDetail{}, err
		}
		bonus, err := parseMinorOrMajor(li.BonusMinor, li.Bonus, exponent)
		if err != nil {
			return PayRunDetail{}, err
		}
		paye, err := parseMinorOrMajor(li.PayeMinor, li.Paye, exponent)
		if err != nil {
			return PayRunDetail{}, err
		}
		pension, err := parseMinorOrMajor(li.PensionMinor, li.Pension, exponent)
		if err != nil {
			return PayRunDetail{}, err
		}
		nhf, err := parseMinorOrMajor(li.NhfMinor, li.Nhf, exponent)
		if err != nil {
			return PayRunDetail{}, err
		}
		other, err := parseMinorOrMajor(li.OtherDeductionsMinor, li.OtherDeductions, exponent)
		if err != nil {
			return PayRunDetail{}, err
		}
		earnings, deductions, err := payItemTotals(li.Items, exponent, staffPayItemLimit)
		if err != nil {
			return PayRunDetail{}, err
		}
		if bonus > math.MaxInt64-earnings || other > math.MaxInt64-deductions {
			return PayRunDetail{}, ErrPayRunInvalidAmounts
		}
		bonus += earnings
		other += deductions
		if basePay > math.MaxInt64-bonus || paye > math.MaxInt64-pension || paye+pension > math.MaxInt64-nhf || paye+pension+nhf > math.MaxInt64-other {
			return PayRunDetail{}, ErrPayRunInvalidAmounts
		}
		gross := basePay + bonus
		ded := paye + pension + nhf + other
		if ded > gross {
			return PayRunDetail{}, ErrPayRunInvalidAmounts
		}
		net := gross - ded
		if grossTotal > math.MaxInt64-gross {
			return PayRunDetail{}, ErrPayRunInvalidAmounts
		}
		grossTotal += gross
		dedTotal += ded
		netTotal += net

		rec, err := qtx.CreatePayRunLine(ctx, db.CreatePayRunLineParams{
			WorkspaceID:          workspaceID,
			PayRunID:             run.ID,
			StaffMemberID:        st.ID,
			StaffName:            st.FullName,
			BasePayMinor:         basePay,
			BonusMinor:           bonus,
			PayeMinor:            paye,
			PensionMinor:         pension,
			NhfMinor:             nhf,
			OtherDeductionsMinor: other,
			NetPayMinor:          net,
			Notes:                optionalPgText(li.Notes),
		})
		if err != nil {
			return PayRunDetail{}, err
		}
		if len(li.Items) > 0 {
			if _, err := tx.Exec(ctx, `INSERT INTO pay_run_line_items (pay_run_line_id,items) VALUES ($1,$2)`, rec.ID, li.Items); err != nil {
				return PayRunDetail{}, err
			}
		}
		view := toPayRunLineView(rec)
		view.Items = li.Items
		savedLines = append(savedLines, view)
	}

	updated, err := qtx.UpdatePayRunTotals(ctx, db.UpdatePayRunTotalsParams{
		ID:                   run.ID,
		WorkspaceID:          workspaceID,
		GrossTotalMinor:      grossTotal,
		DeductionsTotalMinor: dedTotal,
		NetTotalMinor:        netTotal,
	})
	if err != nil {
		return PayRunDetail{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return PayRunDetail{}, err
	}
	return PayRunDetail{PayRun: toPayRunView(updated), Lines: savedLines}, nil
}

func (s *Service) PayPayRun(ctx context.Context, workspaceID, userID, payRunID int64, in PayPayRunInput) (PayRunDetail, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return PayRunDetail{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	run, err := qtx.GetPayRunByIDForUpdate(ctx, db.GetPayRunByIDForUpdateParams{ID: payRunID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return PayRunDetail{}, ErrNotFound
	} else if err != nil {
		return PayRunDetail{}, err
	}
	if run.Status != "draft" {
		return PayRunDetail{}, ErrPayRunNotDraft
	}

	acc, err := qtx.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: in.MoneyAccountID, WorkspaceID: workspaceID})
	if err != nil {
		return PayRunDetail{}, errors.New("money account not found in workspace")
	}

	lines, err := qtx.ListPayRunLines(ctx, db.ListPayRunLinesParams{WorkspaceID: workspaceID, PayRunID: run.ID})
	if err != nil {
		return PayRunDetail{}, err
	}
	if len(lines) == 0 {
		return PayRunDetail{}, ErrPayRunHasNoLines
	}

	if acc.Currency != run.Currency {
		return PayRunDetail{}, errors.New("the payment account must use the payroll currency")
	}
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended('payroll:' || $1::bigint::text,0))`, workspaceID); err != nil {
		return PayRunDetail{}, err
	}
	var remainderID int64
	if in.StaffIDs != nil {
		selected := make(map[int64]bool, len(in.StaffIDs))
		for _, id := range in.StaffIDs {
			selected[id] = true
		}
		var paidLines, unpaidLines []db.PayRunLine
		var unpaidGross, unpaidNet int64
		for _, l := range lines {
			if selected[l.StaffMemberID] {
				paidLines = append(paidLines, l)
				continue
			}
			unpaidLines = append(unpaidLines, l)
			unpaidGross += l.BasePayMinor + l.BonusMinor
			unpaidNet += l.NetPayMinor
		}
		if len(paidLines) == 0 || len(paidLines) != len(selected) {
			return PayRunDetail{}, errors.New("select the staff whose payments cleared")
		}
		if len(unpaidLines) > 0 {
			remainder, err := qtx.CreatePayRun(ctx, db.CreatePayRunParams{
				WorkspaceID: workspaceID, PeriodStart: run.PeriodStart, PeriodEnd: run.PeriodEnd, PayDate: run.PayDate,
				Currency: run.Currency, CurrencyExponent: run.CurrencyExponent, MoneyAccountID: run.MoneyAccountID,
				GrossTotalMinor: unpaidGross, DeductionsTotalMinor: unpaidGross - unpaidNet, NetTotalMinor: unpaidNet, CreatedByUserID: run.CreatedByUserID,
			})
			if err != nil {
				return PayRunDetail{}, err
			}
			remainderID = remainder.ID
			for _, l := range unpaidLines {
				if _, err := tx.Exec(ctx, `UPDATE pay_run_lines SET pay_run_id=$1 WHERE id=$2 AND workspace_id=$3`, remainderID, l.ID, workspaceID); err != nil {
					return PayRunDetail{}, err
				}
			}
			lines = paidLines
		}
	}
	for _, l := range lines {
		var duplicate bool
		err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pay_runs r JOIN pay_run_lines l ON l.pay_run_id=r.id AND l.workspace_id=r.workspace_id
  WHERE r.workspace_id=$1 AND r.status='paid' AND r.period_start=$2 AND r.period_end=$3 AND l.staff_member_id=$4)`, workspaceID, run.PeriodStart, run.PeriodEnd, l.StaffMemberID).Scan(&duplicate)
		if err != nil {
			return PayRunDetail{}, err
		}
		if duplicate {
			return PayRunDetail{}, fmt.Errorf("%s has already been paid for this period", l.StaffName)
		}
	}

	var grossTotal, payeTotal, pensionTotal, nhfTotal, otherTotal, netTotal int64
	for _, l := range lines {
		grossTotal += l.BasePayMinor + l.BonusMinor
		payeTotal += l.PayeMinor
		pensionTotal += l.PensionMinor
		nhfTotal += l.NhfMinor
		otherTotal += l.OtherDeductionsMinor
		netTotal += l.NetPayMinor
	}
	if grossTotal != netTotal+payeTotal+pensionTotal+nhfTotal+otherTotal {
		return PayRunDetail{}, ErrLedgerUnbalanced
	}

	payDate := run.PayDate
	if strings.TrimSpace(in.PayDate) != "" {
		parsed, err := time.Parse("2006-01-02", strings.TrimSpace(in.PayDate))
		if err != nil {
			return PayRunDetail{}, fmt.Errorf("invalid pay_date: %w", err)
		}
		payDate = pgtype.Date{Time: parsed, Valid: true}
	}

	if netTotal > 0 {
		if _, err := qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  acc.ID,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: -netTotal,
		}); err != nil {
			return PayRunDetail{}, err
		}
	}

	entry, err := qtx.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
		WorkspaceID:      workspaceID,
		SourceType:       "pay_run",
		SourceID:         run.ID,
		EntryDate:        payDate,
		Currency:         run.Currency,
		CurrencyExponent: int32(run.CurrencyExponent),
		Description:      pgtype.Text{String: fmt.Sprintf("Payroll (%s to %s)", run.PeriodStart.Time.Format("2006-01-02"), run.PeriodEnd.Time.Format("2006-01-02")), Valid: true},
	})
	if err != nil {
		return PayRunDetail{}, err
	}

	// Debit: Salaries and wages (expense) = gross
	if grossTotal > 0 {
		if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID, WorkspaceID: workspaceID, AccountClass: "expense",
			DebitMinor: grossTotal, Description: pgtype.Text{String: "Salaries and wages", Valid: true},
		}); err != nil {
			return PayRunDetail{}, err
		}
	}
	// Credit: Money account (asset) = net
	if netTotal > 0 {
		if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID, WorkspaceID: workspaceID, AccountID: pgtype.Int8{Int64: acc.ID, Valid: true},
			AccountClass: "asset", CreditMinor: netTotal, Description: pgtype.Text{String: "Net salaries paid from " + acc.Name, Valid: true},
		}); err != nil {
			return PayRunDetail{}, err
		}
	}
	// Credit liabilities for statutory deductions to remit
	creditLiab := func(amt int64, label string) error {
		if amt <= 0 {
			return nil
		}
		_, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID, WorkspaceID: workspaceID, AccountClass: "liability",
			CreditMinor: amt, Description: pgtype.Text{String: label, Valid: true},
		})
		return err
	}
	if err := creditLiab(payeTotal, "PAYE to remit"); err != nil {
		return PayRunDetail{}, err
	}
	if err := creditLiab(pensionTotal, "Pension to remit"); err != nil {
		return PayRunDetail{}, err
	}
	if err := creditLiab(nhfTotal, "NHF to remit"); err != nil {
		return PayRunDetail{}, err
	}
	if err := creditLiab(otherTotal, "Other staff deductions"); err != nil {
		return PayRunDetail{}, err
	}

	if remainderID != 0 {
		if _, err := qtx.UpdatePayRunTotals(ctx, db.UpdatePayRunTotalsParams{
			ID: run.ID, WorkspaceID: workspaceID, GrossTotalMinor: grossTotal, DeductionsTotalMinor: grossTotal - netTotal, NetTotalMinor: netTotal,
		}); err != nil {
			return PayRunDetail{}, err
		}
	}
	paid, err := qtx.MarkPayRunPaid(ctx, db.MarkPayRunPaidParams{
		ID:             run.ID,
		WorkspaceID:    workspaceID,
		MoneyAccountID: pgtype.Int8{Int64: acc.ID, Valid: true},
		PayDate:        payDate,
		LedgerEntryID:  pgtype.Int8{Int64: entry.ID, Valid: true},
	})
	if err != nil {
		return PayRunDetail{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return PayRunDetail{}, err
	}
	return PayRunDetail{PayRun: toPayRunView(paid), Lines: toPayRunLineViews(lines), RemainingRunID: remainderID}, nil
}

func (s *Service) VoidPayRun(ctx context.Context, workspaceID, payRunID int64, reason string) (PayRunDetail, error) {
	reason = strings.TrimSpace(reason)
	if reason == "" {
		return PayRunDetail{}, errors.New("void reason is required")
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return PayRunDetail{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	run, err := qtx.GetPayRunByIDForUpdate(ctx, db.GetPayRunByIDForUpdateParams{ID: payRunID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return PayRunDetail{}, ErrNotFound
	} else if err != nil {
		return PayRunDetail{}, err
	}
	if run.Status != "paid" {
		return PayRunDetail{}, ErrPayRunNotPaid
	}

	lines, err := qtx.ListPayRunLines(ctx, db.ListPayRunLinesParams{WorkspaceID: workspaceID, PayRunID: run.ID})
	if err != nil {
		return PayRunDetail{}, err
	}
	var grossTotal, payeTotal, pensionTotal, nhfTotal, otherTotal, netTotal int64
	for _, l := range lines {
		grossTotal += l.BasePayMinor + l.BonusMinor
		payeTotal += l.PayeMinor
		pensionTotal += l.PensionMinor
		nhfTotal += l.NhfMinor
		otherTotal += l.OtherDeductionsMinor
		netTotal += l.NetPayMinor
	}

	// Restore money account balance
	if run.MoneyAccountID.Valid && netTotal > 0 {
		if _, err := qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  run.MoneyAccountID.Int64,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: netTotal,
		}); err != nil {
			return PayRunDetail{}, err
		}
	}

	revEntry, err := qtx.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
		WorkspaceID:      workspaceID,
		SourceType:       "pay_run_reversal",
		SourceID:         run.ID,
		EntryDate:        pgtype.Date{Time: time.Now().UTC(), Valid: true},
		Currency:         run.Currency,
		CurrencyExponent: int32(run.CurrencyExponent),
		Description:      pgtype.Text{String: "Void of pay run: " + reason, Valid: true},
	})
	if err != nil {
		return PayRunDetail{}, err
	}

	// Reverse: Credit expense, Debit money account, Debit liabilities
	if grossTotal > 0 {
		if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: revEntry.ID, WorkspaceID: workspaceID, AccountClass: "expense",
			CreditMinor: grossTotal, Description: pgtype.Text{String: "Reversal of salaries and wages", Valid: true},
		}); err != nil {
			return PayRunDetail{}, err
		}
	}
	if netTotal > 0 {
		if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: revEntry.ID, WorkspaceID: workspaceID, AccountID: run.MoneyAccountID,
			AccountClass: "asset", DebitMinor: netTotal, Description: pgtype.Text{String: "Reversal of net salaries paid", Valid: true},
		}); err != nil {
			return PayRunDetail{}, err
		}
	}
	debitLiab := func(amt int64, label string) error {
		if amt <= 0 {
			return nil
		}
		_, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: revEntry.ID, WorkspaceID: workspaceID, AccountClass: "liability",
			DebitMinor: amt, Description: pgtype.Text{String: "Reversal of " + label, Valid: true},
		})
		return err
	}
	if err := debitLiab(payeTotal, "PAYE to remit"); err != nil {
		return PayRunDetail{}, err
	}
	if err := debitLiab(pensionTotal, "Pension to remit"); err != nil {
		return PayRunDetail{}, err
	}
	if err := debitLiab(nhfTotal, "NHF to remit"); err != nil {
		return PayRunDetail{}, err
	}
	if err := debitLiab(otherTotal, "Other staff deductions"); err != nil {
		return PayRunDetail{}, err
	}

	voided, err := qtx.MarkPayRunVoided(ctx, db.MarkPayRunVoidedParams{
		ID:          run.ID,
		WorkspaceID: workspaceID,
		VoidReason:  pgtype.Text{String: reason, Valid: true},
	})
	if err != nil {
		return PayRunDetail{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return PayRunDetail{}, err
	}
	return PayRunDetail{PayRun: toPayRunView(voided), Lines: toPayRunLineViews(lines)}, nil
}
