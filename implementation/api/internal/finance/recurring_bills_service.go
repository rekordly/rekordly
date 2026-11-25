package finance

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

var (
	errRecurringBillInput = errors.New("Check the bill details.")
	errRecurringBillKey   = errors.New("A request key is required.")
	errRecurringBillDue   = errors.New("This due date has changed or has already been settled.")
	errRecurringBillState = errors.New("This bill is not active.")
	errRecurringBillEdit  = errors.New("This bill has changed. Reload it before saving.")
)

type RecurringBillInput struct {
	Name             string `json:"name"`
	PayeeName        string `json:"payee_name"`
	PartyID          *int64 `json:"party_id"`
	CategoryID       int64  `json:"category_id"`
	Amount           string `json:"amount"`
	AmountMinor      int64  `json:"amount_minor,string"`
	AmountVaries     bool   `json:"amount_varies"`
	Frequency        string `json:"frequency"`
	IntervalDays     int32  `json:"interval_days"`
	NextDueDate      string `json:"next_due_date"`
	RemindDaysBefore *int32 `json:"remind_days_before"`
	DefaultAccountID *int64 `json:"default_money_account_id"`
	EndDate          string `json:"end_date"`
	Notes            string `json:"notes"`
	Status           string `json:"status"`
	ExpectedVersion  int32  `json:"expected_version"`
	IdempotencyKey   string `json:"idempotency_key"`
}

type SettleRecurringBillInput struct {
	DueDate        string `json:"due_date" binding:"required"`
	PaidDate       string `json:"paid_date"`
	Amount         string `json:"amount"`
	AmountMinor    *int64 `json:"amount_minor,string"`
	MoneyAccountID int64  `json:"money_account_id"`
	Note           string `json:"note"`
	IdempotencyKey string `json:"idempotency_key"`
}

type recurringBillFields struct {
	name, frequency         string
	payee, notes            pgtype.Text
	partyID, accountID      pgtype.Int8
	amountMinor, categoryID int64
	amountVaries            bool
	interval                pgtype.Int4
	due, end                pgtype.Date
	anchor, remind          int32
}

func recurringBillKey(raw string) (pgtype.Text, error) {
	key := strings.TrimSpace(raw)
	if key == "" || len(key) > 200 {
		return pgtype.Text{}, errRecurringBillKey
	}
	return pgtype.Text{String: key, Valid: true}, nil
}

func recurringBillToday(zone string) time.Time {
	now := time.Now()
	if loc, err := time.LoadLocation(zone); err == nil {
		now = now.In(loc)
	} else {
		now = now.UTC()
	}
	return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
}

func nextRecurringBillDue(due time.Time, frequency string, interval, anchor int32) time.Time {
	switch frequency {
	case "weekly":
		return due.AddDate(0, 0, 7)
	case "custom_days":
		return due.AddDate(0, 0, int(interval))
	}

	months := 1
	if frequency == "quarterly" {
		months = 3
	} else if frequency == "yearly" {
		months = 12
	}
	first := time.Date(due.Year(), due.Month(), 1, 0, 0, 0, 0, time.UTC).AddDate(0, months, 0)
	return first.AddDate(0, 0, min(int(anchor), first.AddDate(0, 1, -1).Day())-1)
}

func validateRecurringBill(ctx context.Context, q *db.Queries, ws int64, currency string, in RecurringBillInput) (recurringBillFields, error) {
	f := recurringBillFields{
		name: strings.TrimSpace(in.Name), frequency: in.Frequency, payee: optionalPgText(in.PayeeName),
		notes: optionalPgText(in.Notes), partyID: pgInt8Ptr(in.PartyID), accountID: pgInt8Ptr(in.DefaultAccountID),
		categoryID: in.CategoryID, amountVaries: in.AmountVaries, remind: 3,
	}
	if f.name == "" || len([]rune(f.name)) > 120 || len([]rune(f.payee.String)) > 120 || len([]rune(f.notes.String)) > 2000 {
		return f, errRecurringBillInput
	}
	if in.RemindDaysBefore != nil {
		f.remind = *in.RemindDaysBefore
	}
	if f.remind < 0 || f.remind > 90 {
		return f, fmt.Errorf("%w Remind between 0 and 90 days before.", errRecurringBillInput)
	}
	switch f.frequency {
	case "weekly", "monthly", "quarterly", "yearly":
	case "custom_days":
		if in.IntervalDays < 1 || in.IntervalDays > 3650 {
			return f, fmt.Errorf("%w Enter an interval between 1 and 3650 days.", errRecurringBillInput)
		}
		f.interval = pgtype.Int4{Int32: in.IntervalDays, Valid: true}
	default:
		return f, fmt.Errorf("%w Choose how often the bill repeats.", errRecurringBillInput)
	}
	due, err := parseDateStrict(in.NextDueDate)
	if err != nil || due.Year() < 1 {
		return f, fmt.Errorf("%w Choose the next due date.", errRecurringBillInput)
	}
	f.due = pgtype.Date{Time: due, Valid: true}
	f.anchor = int32(due.Day())
	if in.EndDate != "" {
		end, err := parseDateStrict(in.EndDate)
		if err != nil || end.Before(due) {
			return f, fmt.Errorf("%w Choose an end date on or after the due date.", errRecurringBillInput)
		}
		f.end = pgtype.Date{Time: end, Valid: true}
	}
	f.amountMinor, err = resolveNonNegativeAmountMinor(in.Amount, in.AmountMinor, currency)
	if err != nil || f.amountMinor < 0 || (!f.amountVaries && f.amountMinor == 0) {
		return f, fmt.Errorf("%w Enter a bill amount greater than zero.", errRecurringBillInput)
	}
	if err := validateBillCategory(ctx, q, ws, f.categoryID); err != nil {
		return f, err
	}
	if f.partyID.Valid {
		party, err := q.GetCounterpartyByID(ctx, db.GetCounterpartyByIDParams{WorkspaceID: ws, ID: f.partyID.Int64})
		if isNoRows(err) {
			return f, fmt.Errorf("%w Choose a payee from this workspace.", errRecurringBillInput)
		}
		if err != nil {
			return f, err
		}
		if !party.IsActive {
			return f, fmt.Errorf("%w Choose an active payee.", errRecurringBillInput)
		}
		if !f.payee.Valid {
			f.payee = optionalPgText(party.Name)
		}
	}
	if f.accountID.Valid {
		account, err := q.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{WorkspaceID: ws, ID: f.accountID.Int64})
		if isNoRows(err) {
			return f, ErrForbiddenAccount
		}
		if err != nil {
			return f, err
		}
		if !account.IsActive {
			return f, ErrAccountArchived
		}
		if account.Currency != currency || account.CurrencyExponent != int32(CurrencyExponent(currency)) {
			return f, ErrAccountCurrencyMismatch
		}
	}
	return f, nil
}

func validateBillCategory(ctx context.Context, q *db.Queries, ws, id int64) error {
	category, err := q.GetCategoryByID(ctx, db.GetCategoryByIDParams{WorkspaceID: ws, ID: id})
	if isNoRows(err) {
		return ErrForbiddenCategory
	}
	if err != nil {
		return err
	}
	if !category.IsActive || category.IsArchived || (category.Direction != "money_out" && category.Direction != "both") || category.AccountClass != "expense" {
		return fmt.Errorf("%w Choose an active expense category.", errRecurringBillInput)
	}
	return nil
}

func (s *Service) CreateRecurringBill(ctx context.Context, workspaceID, userID int64, key string, in RecurringBillInput) (db.RecurringBill, error) {
	if key == "" {
		key = in.IdempotencyKey
	}
	operationKey, err := recurringBillKey(key)
	if err != nil {
		return db.RecurringBill{}, err
	}
	lookup := db.GetRecurringBillByKeyParams{WorkspaceID: workspaceID, IdempotencyKey: operationKey}
	existing, err := s.queries.GetRecurringBillByKey(ctx, lookup)
	if err == nil {
		return existing, nil
	}
	if !isNoRows(err) {
		return db.RecurringBill{}, err
	}

	workspace, err := s.queries.GetWorkspaceProfile(ctx, workspaceID)
	if err != nil {
		return db.RecurringBill{}, err
	}
	currency := workspace.BaseCurrency
	if in.CategoryID == 0 {
		if err := s.ensureDefaultCategories(ctx, workspaceID, workspace.Kind); err != nil {
			return db.RecurringBill{}, err
		}
		categoryID, err := s.defaultBillCategoryID(ctx, workspaceID)
		if err != nil {
			return db.RecurringBill{}, err
		}
		in.CategoryID = categoryID
	}
	f, err := validateRecurringBill(ctx, s.queries, workspaceID, currency, in)
	if err != nil {
		return db.RecurringBill{}, err
	}
	bill, err := s.queries.CreateRecurringBill(ctx, db.CreateRecurringBillParams{
		WorkspaceID: workspaceID, Name: f.name, PayeeName: f.payee, PartyID: f.partyID,
		CategoryID: f.categoryID, AmountMinor: f.amountMinor, Currency: currency, CurrencyExponent: int32(CurrencyExponent(currency)),
		AmountVaries: f.amountVaries, Frequency: f.frequency, IntervalDays: f.interval,
		AnchorDay: f.anchor, NextDueDate: f.due, RemindDaysBefore: f.remind, DefaultMoneyAccountID: f.accountID,
		EndDate: f.end, Notes: f.notes, IdempotencyKey: operationKey,
		CreatedByUserID: pgtype.Int8{Int64: userID, Valid: true},
	})
	var conflict *pgconn.PgError
	if errors.As(err, &conflict) && conflict.ConstraintName == "recurring_bills_workspace_key_uidx" {
		return s.queries.GetRecurringBillByKey(ctx, lookup)
	}
	return bill, err
}

func (s *Service) UpdateRecurringBill(ctx context.Context, workspaceID, id int64, in RecurringBillInput) (db.RecurringBill, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.RecurringBill{}, err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	bill, err := q.LockRecurringBill(ctx, db.LockRecurringBillParams{WorkspaceID: workspaceID, ID: id})
	if isNoRows(err) {
		return db.RecurringBill{}, ErrNotFound
	}
	if err != nil {
		return db.RecurringBill{}, err
	}
	if in.ExpectedVersion != bill.Version {
		return db.RecurringBill{}, errRecurringBillEdit
	}

	status := in.Status
	if status == "" {
		status = bill.Status
	}
	if (bill.Status == "ended" && status != "ended") || (status != "active" && status != "paused" && status != "ended") {
		return db.RecurringBill{}, errRecurringBillState
	}
	if in.Name == "" && in.Status != "" {
		bill, err = q.AdvanceRecurringBill(ctx, db.AdvanceRecurringBillParams{
			WorkspaceID: workspaceID, ID: id, Status: status, NextDueDate: bill.NextDueDate,
		})
		if err != nil {
			return db.RecurringBill{}, err
		}
		return bill, tx.Commit(ctx)
	}

	if in.CategoryID == 0 {
		in.CategoryID = bill.CategoryID
	}
	fields, err := validateRecurringBill(ctx, q, workspaceID, bill.Currency, in)
	if err != nil {
		return db.RecurringBill{}, err
	}
	if fields.due.Time.Equal(bill.NextDueDate.Time) && fields.frequency == bill.Frequency {
		fields.anchor = bill.AnchorDay
	}
	bill, err = q.UpdateRecurringBill(ctx, db.UpdateRecurringBillParams{
		WorkspaceID: workspaceID, ID: id, Version: in.ExpectedVersion, Name: fields.name,
		PayeeName: fields.payee, PartyID: fields.partyID, CategoryID: fields.categoryID,
		AmountMinor: fields.amountMinor, AmountVaries: fields.amountVaries, Frequency: fields.frequency,
		IntervalDays: fields.interval, AnchorDay: fields.anchor, NextDueDate: fields.due,
		RemindDaysBefore: fields.remind, DefaultMoneyAccountID: fields.accountID,
		Status: status, EndDate: fields.end, Notes: fields.notes,
	})
	if err != nil {
		return db.RecurringBill{}, err
	}
	return bill, tx.Commit(ctx)
}

func (s *Service) SettleRecurringBill(ctx context.Context, workspaceID, userID, id int64, key string, skip bool, in SettleRecurringBillInput) (db.RecurringBillPayment, error) {
	if key == "" {
		key = in.IdempotencyKey
	}
	operationKey, err := recurringBillKey(key)
	if err != nil {
		return db.RecurringBillPayment{}, err
	}
	due, err := parseDateStrict(in.DueDate)
	if err != nil {
		return db.RecurringBillPayment{}, errRecurringBillDue
	}
	var limit int64
	if !skip {
		limit, err = s.activeResourceLimit(ctx, workspaceID, FeatRecordsConfirmedMonthly)
		if err != nil {
			return db.RecurringBillPayment{}, err
		}
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.RecurringBillPayment{}, err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	bill, err := q.LockRecurringBill(ctx, db.LockRecurringBillParams{WorkspaceID: workspaceID, ID: id})
	if isNoRows(err) {
		return db.RecurringBillPayment{}, ErrNotFound
	}
	if err != nil {
		return db.RecurringBillPayment{}, err
	}

	status := "paid"
	if skip {
		status = "skipped"
	}
	existing, err := q.GetRecurringBillPaymentByKey(ctx, db.GetRecurringBillPaymentByKeyParams{
		WorkspaceID: workspaceID, IdempotencyKey: operationKey,
	})
	if err == nil {
		if existing.RecurringBillID != id || existing.Status != status || !existing.DueDate.Time.Equal(due) {
			return db.RecurringBillPayment{}, ErrDuplicateIdempotent
		}
		return existing, nil
	}
	if !isNoRows(err) {
		return db.RecurringBillPayment{}, err
	}
	if bill.Status != "active" {
		return db.RecurringBillPayment{}, errRecurringBillState
	}
	if !bill.NextDueDate.Time.Equal(due) || (bill.EndDate.Valid && due.After(bill.EndDate.Time)) {
		return db.RecurringBillPayment{}, errRecurringBillDue
	}
	post := db.CreateRecurringBillPaymentParams{
		WorkspaceID: workspaceID, RecurringBillID: id, DueDate: bill.NextDueDate,
		Currency: bill.Currency, CurrencyExponent: bill.CurrencyExponent, Status: status,
		IdempotencyKey: operationKey, CreatedByUserID: pgtype.Int8{Int64: userID, Valid: true},
	}
	if !skip {
		if err := checkRecordCapacity(ctx, tx, q, workspaceID, limit); err != nil {
			return db.RecurringBillPayment{}, err
		}
		if err := s.postRecurringBillPayment(ctx, q, workspaceID, userID, bill, in, &post); err != nil {
			return db.RecurringBillPayment{}, err
		}
	}
	payment, err := q.CreateRecurringBillPayment(ctx, post)
	if err != nil {
		var conflict *pgconn.PgError
		if errors.As(err, &conflict) && conflict.Code == "23505" {
			return db.RecurringBillPayment{}, ErrDuplicateIdempotent
		}
		return db.RecurringBillPayment{}, err
	}

	next := nextRecurringBillDue(due, bill.Frequency, bill.IntervalDays.Int32, bill.AnchorDay)
	nextStatus := "active"
	if bill.EndDate.Valid && next.After(bill.EndDate.Time) {
		nextStatus = "ended"
	}
	if _, err := q.AdvanceRecurringBill(ctx, db.AdvanceRecurringBillParams{
		WorkspaceID: workspaceID, ID: id, NextDueDate: pgtype.Date{Time: next, Valid: true}, Status: nextStatus,
	}); err != nil {
		return db.RecurringBillPayment{}, err
	}
	return payment, tx.Commit(ctx)
}

func (s *Service) postRecurringBillPayment(ctx context.Context, q *db.Queries, workspaceID, userID int64, bill db.RecurringBill, in SettleRecurringBillInput, post *db.CreateRecurringBillPaymentParams) error {
	amount := bill.AmountMinor
	if in.AmountMinor != nil {
		amount = *in.AmountMinor
	}
	amount, err := resolveAmountMinor(in.Amount, amount, bill.Currency)
	if err != nil || amount <= 0 {
		return fmt.Errorf("%w Enter a payment greater than zero.", errRecurringBillInput)
	}
	if len([]rune(in.Note)) > 2000 {
		return errRecurringBillInput
	}
	workspace, err := q.GetWorkspaceProfile(ctx, workspaceID)
	if err != nil {
		return err
	}
	today := recurringBillToday(workspace.Timezone)
	paid := today
	if in.PaidDate != "" {
		paid, err = parseDateStrict(in.PaidDate)
		if err != nil || paid.After(today) || paid.Year() < 1 {
			return fmt.Errorf("%w Choose a payment date through today.", errRecurringBillInput)
		}
	}
	if err := validateBillCategory(ctx, q, workspaceID, bill.CategoryID); err != nil {
		return err
	}
	accountID := in.MoneyAccountID
	if accountID == 0 && bill.DefaultMoneyAccountID.Valid {
		accountID = bill.DefaultMoneyAccountID.Int64
	}
	if accountID < 1 {
		return fmt.Errorf("%w Choose the account you paid from.", errRecurringBillInput)
	}
	account, err := q.GetMoneyAccountForUpdate(ctx, db.GetMoneyAccountForUpdateParams{WorkspaceID: workspaceID, ID: accountID})
	if isNoRows(err) {
		return ErrForbiddenAccount
	}
	if err != nil {
		return err
	}
	if !account.IsActive {
		return ErrAccountArchived
	}
	if account.Currency != bill.Currency || account.CurrencyExponent != bill.CurrencyExponent {
		return ErrAccountCurrencyMismatch
	}
	if (account.AccountType == "wallet" || account.AccountType == "mobile_wallet") && account.CurrentBalanceMinor < amount {
		return fmt.Errorf("%w The wallet balance is too low.", errRecurringBillInput)
	}

	categoryID := bill.CategoryID
	payee := bill.PayeeName.String
	if payee == "" {
		payee = bill.Name
	}
	record, err := s.createTransactionInTx(ctx, q, workspaceID, userID, CreateTransactionInput{
		Direction: "money_out", Status: "posted", AmountMinor: amount, Currency: bill.Currency,
		EffectiveDate: paid.Format("2006-01-02"), MoneyAccountID: accountID, CategoryID: &categoryID,
		CounterpartyName: payee, Purpose: "recurring_bill", Notes: in.Note,
	})
	if err != nil {
		return err
	}
	if record.LedgerEntry == nil {
		return ErrLedgerUnbalanced
	}
	post.AmountMinor = amount
	post.PaidDate = pgtype.Date{Time: paid, Valid: true}
	post.MoneyAccountID = pgtype.Int8{Int64: accountID, Valid: true}
	post.MoneyTransactionID = pgtype.Int8{Int64: record.Transaction.ID, Valid: true}
	post.LedgerEntryID = pgtype.Int8{Int64: record.LedgerEntry.ID, Valid: true}
	return nil
}

// defaultBillCategoryNames is where a recurring bill goes when no category is
// chosen: the older "Bills & subscriptions" category when a workspace still has
// it, otherwise "Software & subscriptions" from the current default tree, which
// every Personal and Business workspace is seeded with.
var defaultBillCategoryNames = []string{"Bills & subscriptions", "Software & subscriptions"}

func (s *Service) defaultBillCategoryID(ctx context.Context, workspaceID int64) (int64, error) {
	for _, name := range defaultBillCategoryNames {
		category, err := s.queries.GetCategoryByNameAndDirection(ctx, db.GetCategoryByNameAndDirectionParams{
			WorkspaceID: workspaceID, Lower: name, Direction: "money_out",
		})
		if err == nil {
			return category.ID, nil
		}
		if !isNoRows(err) {
			return 0, err
		}
	}
	return 0, errors.New("choose a category for this bill")
}
