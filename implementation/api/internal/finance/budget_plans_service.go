package finance

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

var (
	errBudgetPlanInput   = errors.New("Check the budget plan details.")
	errBudgetPlanKey     = errors.New("A request key is required.")
	errBudgetPlanVersion = errors.New("This plan has changed. Reload it before saving.")
	errBudgetPlanEmpty   = errors.New("No spending was posted in the last period.")
)

type BudgetPlanInput struct {
	Name            string                `json:"name"`
	Period          string                `json:"period"`
	StartDate       string                `json:"start_date"`
	EndDate         string                `json:"end_date"`
	Repeat          string                `json:"repeat"`
	CarryOver       bool                  `json:"carry_over"`
	OutletID        *int64                `json:"outlet_id"`
	Notes           string                `json:"notes"`
	Status          string                `json:"status"`
	ExpectedVersion int32                 `json:"expected_version"`
	Lines           []BudgetPlanLineInput `json:"lines"`
	IdempotencyKey  string                `json:"idempotency_key"`
}

type BudgetPlanLineInput struct {
	CategoryID       *int64 `json:"category_id"`
	CategoryGroup    string `json:"category_group"`
	IsEverythingElse bool   `json:"is_everything_else"`
	Limit            string `json:"limit"`
	LimitMinor       int64  `json:"limit_minor,string"`
	Notes            string `json:"notes"`
}

type budgetPlanFields struct {
	name, period, repeat, status string
	start, end                   pgtype.Date
	carryOver                    bool
	outletID                     pgtype.Int8
	notes                        pgtype.Text
	limit                        int64
	lines                        []db.CreateBudgetLineParams
}

func budgetRepeatValid(repeat string) bool {
	switch repeat {
	case "none", "weekly", "monthly", "quarterly", "yearly":
		return true
	default:
		return false
	}
}

func budgetPlanDate(date time.Time) pgtype.Date {
	return pgtype.Date{Time: date, Valid: true}
}

func prepareBudgetPlan(ctx context.Context, q *db.Queries, workspaceID int64, kind, currency string, in BudgetPlanInput) (budgetPlanFields, error) {
	fields := budgetPlanFields{
		name: strings.TrimSpace(in.Name), period: in.Period, repeat: in.Repeat, status: in.Status,
		carryOver: in.CarryOver, notes: optionalPgText(in.Notes), outletID: pgInt8Ptr(in.OutletID),
		lines: make([]db.CreateBudgetLineParams, 0, len(in.Lines)),
	}
	if fields.name == "" || len([]rune(fields.name)) > 120 || len([]rune(in.Notes)) > 2000 {
		return fields, fmt.Errorf("%w Enter a plan name up to 120 characters.", errBudgetPlanInput)
	}
	switch fields.period {
	case "weekly", "monthly", "quarterly", "annual", "custom":
	case "":
		fields.period = "monthly"
	default:
		return fields, fmt.Errorf("%w Choose a budget period.", errBudgetPlanInput)
	}
	if fields.repeat == "" {
		fields.repeat = "none"
	}
	if !budgetRepeatValid(fields.repeat) || (fields.carryOver && fields.repeat == "none") {
		return fields, fmt.Errorf("%w Choose a repeat schedule before carrying over money.", errBudgetPlanInput)
	}
	if fields.status == "" {
		fields.status = "active"
	}
	if fields.status != "draft" && fields.status != "active" {
		return fields, errBudgetPlanInput
	}
	start, err := parseDateStrict(in.StartDate)
	if err != nil || start.Year() < 1 {
		return fields, ErrInvalidBudgetDates
	}
	end, err := parseDateStrict(in.EndDate)
	if err != nil || end.Before(start) {
		return fields, ErrInvalidBudgetDates
	}
	fields.start, fields.end = budgetPlanDate(start), budgetPlanDate(end)
	if fields.outletID.Valid {
		if kind != "business" {
			return fields, errBudgetPlanInput
		}
		_, err := q.GetInventoryLocation(ctx, db.GetInventoryLocationParams{WorkspaceID: workspaceID, ID: fields.outletID.Int64})
		if isNoRows(err) {
			return fields, fmt.Errorf("%w Choose an active outlet.", errBudgetPlanInput)
		}
		if err != nil {
			return fields, err
		}
	}
	if len(in.Lines) == 0 || len(in.Lines) > 100 {
		return fields, fmt.Errorf("%w Add between 1 and 100 budget lines.", errBudgetPlanInput)
	}
	categories := make(map[int64]bool, len(in.Lines))
	groups := make(map[string]bool)
	hasEverythingElse := false
	for _, raw := range in.Lines {
		limit, err := resolveAmountMinor(raw.Limit, raw.LimitMinor, currency)
		if err != nil || limit <= 0 {
			return fields, ErrInvalidBudgetAmount
		}
		group := strings.TrimSpace(raw.CategoryGroup)
		line := db.CreateBudgetLineParams{
			WorkspaceID: workspaceID, CategoryID: pgInt8Ptr(raw.CategoryID), CategoryGroup: optionalPgText(group),
			IsEverythingElse: raw.IsEverythingElse, LimitMinor: limit, Notes: optionalPgText(raw.Notes),
		}
		switch {
		case line.IsEverythingElse:
			if hasEverythingElse || line.CategoryID.Valid || group != "" {
				return fields, fmt.Errorf("%w Add Everything else once.", errBudgetPlanInput)
			}
			hasEverythingElse = true
		case line.CategoryID.Valid:
			if categories[line.CategoryID.Int64] || group != "" {
				return fields, fmt.Errorf("%w Add each expense category once.", errBudgetPlanInput)
			}
			categories[line.CategoryID.Int64] = true
			if err := validateBillCategory(ctx, q, workspaceID, line.CategoryID.Int64); err != nil {
				if errors.Is(err, errRecurringBillInput) {
					return fields, fmt.Errorf("%w Choose active expense categories.", errBudgetPlanInput)
				}
				return fields, err
			}
		case group != "":
			if groups[group] || len([]rune(group)) > 120 {
				return fields, fmt.Errorf("%w Add each category group once.", errBudgetPlanInput)
			}
			groups[group] = true
		default:
			return fields, fmt.Errorf("%w Choose a category for each line.", errBudgetPlanInput)
		}
		fields.limit, err = budgetAdd(fields.limit, limit)
		if err != nil {
			return fields, err
		}
		line.BaseLimitMinor = pgtype.Int8{Int64: limit, Valid: true}
		fields.lines = append(fields.lines, line)
	}
	return fields, nil
}

func (s *Service) CreateBudgetPlan(ctx context.Context, workspaceID, userID int64, key string, in BudgetPlanInput) (budgetPlanView, error) {
	if key == "" {
		key = in.IdempotencyKey
	}
	key = strings.TrimSpace(key)
	if key == "" || len(key) > 200 {
		return budgetPlanView{}, errBudgetPlanKey
	}
	keyParam := pgtype.Text{String: key, Valid: true}
	lookup := db.GetBudgetByIdempotencyParams{WorkspaceID: workspaceID, IdempotencyKey: keyParam}
	existing, err := s.queries.GetBudgetByIdempotency(ctx, lookup)
	if err == nil {
		return readBudgetPlanStatus(ctx, s.queries, existing)
	}
	if !isNoRows(err) {
		return budgetPlanView{}, err
	}

	profile, err := s.queries.GetWorkspaceProfile(ctx, workspaceID)
	if err != nil {
		return budgetPlanView{}, err
	}
	var limit int64
	if in.Status != "draft" {
		limit, err = s.budgetLimit(ctx, workspaceID)
		if err != nil {
			return budgetPlanView{}, err
		}
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return budgetPlanView{}, err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	fields, err := prepareBudgetPlan(ctx, q, workspaceID, profile.Kind, profile.BaseCurrency, in)
	if err != nil {
		return budgetPlanView{}, err
	}
	if fields.status == "active" {
		if err := checkBudgetCapacity(ctx, tx, q, workspaceID, limit); err != nil {
			return budgetPlanView{}, err
		}
	}
	actor := pgtype.Int8{Int64: userID, Valid: true}
	plan, err := q.CreateBudgetPlan(ctx, db.CreateBudgetPlanParams{
		WorkspaceID: workspaceID, Name: fields.name, Scope: profile.Kind, Period: fields.period,
		AmountMinor: fields.limit, Currency: profile.BaseCurrency, CurrencyExponent: int32(CurrencyExponent(profile.BaseCurrency)),
		StartDate: fields.start, EndDate: fields.end, IsActive: fields.status == "active", Status: fields.status,
		Notes: fields.notes, IdempotencyKey: keyParam, CreatedByUserID: actor,
		AlertThresholds: []byte("[80,100]"), Timezone: profile.Timezone, Repeat: fields.repeat,
		CarryOver: fields.carryOver, OutletID: fields.outletID,
	})
	if err != nil {
		var conflict *pgconn.PgError
		if errors.As(err, &conflict) && conflict.ConstraintName == "uq_budgets_workspace_idemp" {
			_ = tx.Rollback(ctx)
			existing, err := s.queries.GetBudgetByIdempotency(ctx, lookup)
			if err != nil {
				return budgetPlanView{}, err
			}
			return readBudgetPlanStatus(ctx, s.queries, existing)
		}
		return budgetPlanView{}, err
	}
	if err := writeBudgetPlanLines(ctx, q, plan, fields.lines, actor, "Created budget plan"); err != nil {
		return budgetPlanView{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return budgetPlanView{}, err
	}
	return readBudgetPlanStatus(ctx, s.queries, plan)
}

func (s *Service) UpdateBudgetPlan(ctx context.Context, workspaceID, userID, planID int64, in BudgetPlanInput) (budgetPlanView, error) {
	profile, err := s.queries.GetWorkspaceProfile(ctx, workspaceID)
	if err != nil {
		return budgetPlanView{}, err
	}
	limit, err := s.activeResourceLimit(ctx, workspaceID, FeatBudgetsActiveMax)
	if err != nil {
		return budgetPlanView{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return budgetPlanView{}, err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	current, err := q.LockBudgetPlan(ctx, db.LockBudgetPlanParams{WorkspaceID: workspaceID, ID: planID})
	if isNoRows(err) {
		return budgetPlanView{}, ErrNotFound
	}
	if err != nil {
		return budgetPlanView{}, err
	}
	if in.ExpectedVersion != current.Version {
		return budgetPlanView{}, errBudgetPlanVersion
	}
	if current.Status == "archived" {
		return budgetPlanView{}, errBudgetPlanInput
	}
	if in.Status == "" {
		in.Status = current.Status
	}
	fields, err := prepareBudgetPlan(ctx, q, workspaceID, profile.Kind, current.Currency, in)
	if err != nil {
		return budgetPlanView{}, err
	}
	if fields.status == "active" && !current.IsActive {
		if err := checkBudgetCapacity(ctx, tx, q, workspaceID, limit); err != nil {
			return budgetPlanView{}, err
		}
	}

	plan, err := q.UpdateBudgetPlan(ctx, db.UpdateBudgetPlanParams{
		WorkspaceID: workspaceID, ID: planID, Version: in.ExpectedVersion, Name: fields.name, Period: fields.period,
		AmountMinor: fields.limit, StartDate: fields.start, EndDate: fields.end, IsActive: fields.status == "active",
		Status: fields.status, Notes: fields.notes, Repeat: fields.repeat, CarryOver: fields.carryOver, OutletID: fields.outletID,
	})
	if err != nil {
		return budgetPlanView{}, err
	}
	if err := updateBudgetPlanLines(ctx, q, plan, fields.lines, pgtype.Int8{Int64: userID, Valid: true}); err != nil {
		return budgetPlanView{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return budgetPlanView{}, err
	}
	return readBudgetPlanStatus(ctx, s.queries, plan)
}

func writeBudgetPlanLines(ctx context.Context, q *db.Queries, plan db.Budget, inputs []db.CreateBudgetLineParams, actor pgtype.Int8, reason string) error {
	lines := make([]db.BudgetLine, 0, len(inputs))
	for _, input := range inputs {
		input.WorkspaceID = plan.WorkspaceID
		input.BudgetID = plan.ID
		line, err := q.CreateBudgetLine(ctx, input)
		if err != nil {
			return err
		}
		lines = append(lines, line)
	}
	return snapshotBudgetPlan(ctx, q, plan, lines, actor, reason)
}

func snapshotBudgetPlan(ctx context.Context, q *db.Queries, plan db.Budget, lines []db.BudgetLine, actor pgtype.Int8, reason string) error {
	snapshot, err := json.Marshal(struct {
		Plan  db.Budget       `json:"plan"`
		Lines []db.BudgetLine `json:"lines"`
	}{plan, lines})
	if err != nil {
		return err
	}
	_, err = q.CreateBudgetVersion(ctx, db.CreateBudgetVersionParams{
		WorkspaceID: plan.WorkspaceID, BudgetID: plan.ID, VersionNumber: plan.Version,
		Snapshot: snapshot, ChangedByUserID: actor, ChangeReason: optionalPgText(reason),
	})
	return err
}

func (s *Service) GetBudgetPlan(ctx context.Context, workspaceID, id int64) (budgetPlanView, error) {
	plan, err := s.queries.GetBudgetByID(ctx, db.GetBudgetByIDParams{WorkspaceID: workspaceID, ID: id})
	if isNoRows(err) {
		return budgetPlanView{}, ErrNotFound
	}
	if err != nil {
		return budgetPlanView{}, err
	}
	return s.readNotifyingBudgetPlan(ctx, plan)
}

func (s *Service) readNotifyingBudgetPlan(ctx context.Context, plan db.Budget) (budgetPlanView, error) {
	view, err := readBudgetPlanStatus(ctx, s.queries, plan)
	if err != nil || view.Status != "active" {
		return view, err
	}
	for _, line := range view.Lines {
		if err := notifyBudgetLine(ctx, s.queries, plan.WorkspaceID, plan.ID, line.ID,
			line.Name, line.SpentMinor, line.SpentMinor, line.LimitMinor, plan.AlertThresholds); err != nil {
			return budgetPlanView{}, err
		}
	}
	return view, nil
}

type budgetPlansPage struct {
	Plans        []budgetPlanView `json:"plans"`
	NextBeforeID *int64           `json:"next_before_id"`
}

func (s *Service) ListBudgetPlans(ctx context.Context, workspaceID, beforeID int64) (budgetPlansPage, error) {
	if beforeID == 0 {
		profile, err := s.queries.GetWorkspaceProfile(ctx, workspaceID)
		if err != nil {
			return budgetPlansPage{}, err
		}
		if err := s.repeatDueBudgetPlans(ctx, workspaceID, recurringBillToday(profile.Timezone)); err != nil {
			return budgetPlansPage{}, err
		}
	}
	plans, err := s.queries.ListBudgetPlans(ctx, db.ListBudgetPlansParams{
		WorkspaceID: workspaceID, BeforeID: pgtype.Int8{Int64: beforeID, Valid: beforeID > 0}, PageLimit: 26,
	})
	if err != nil {
		return budgetPlansPage{}, err
	}
	page := budgetPlansPage{Plans: make([]budgetPlanView, 0, min(len(plans), 25))}
	if len(plans) > 25 {
		plans = plans[:25]
		cursor := plans[len(plans)-1].ID
		page.NextBeforeID = &cursor
	}
	for _, plan := range plans {
		view, err := s.readNotifyingBudgetPlan(ctx, plan)
		if err != nil {
			return budgetPlansPage{}, err
		}
		page.Plans = append(page.Plans, view)
	}
	return page, nil
}

func planPeriodStart(date time.Time, period string) (time.Time, string) {
	start := time.Date(date.Year(), date.Month(), 1, 0, 0, 0, 0, time.UTC)
	switch period {
	case "weekly":
		return date.AddDate(0, 0, -(int(date.Weekday())+6)%7), "weekly"
	case "quarterly":
		return start.AddDate(0, -int(date.Month()-1)%3, 0), "quarterly"
	case "annual":
		return time.Date(date.Year(), time.January, 1, 0, 0, 0, 0, time.UTC), "yearly"
	default:
		return start, "monthly"
	}
}

func budgetPeriodBoundary(start time.Time, repeat string, direction int) time.Time {
	if repeat == "weekly" {
		return start.AddDate(0, 0, 7*direction)
	}
	months := 1
	if repeat == "quarterly" {
		months = 3
	} else if repeat == "yearly" {
		months = 12
	}
	first := time.Date(start.Year(), start.Month(), 1, 0, 0, 0, 0, time.UTC).AddDate(0, months*direction, 0)
	return first.AddDate(0, 0, min(start.Day(), first.AddDate(0, 1, -1).Day())-1)
}

func (s *Service) BudgetPlanFromLastPeriod(ctx context.Context, workspaceID, userID int64, key, period string) (budgetPlanView, error) {
	if period == "" {
		period = "monthly"
	}
	switch period {
	case "weekly", "monthly", "quarterly", "annual":
	default:
		return budgetPlanView{}, errBudgetPlanInput
	}
	key = strings.TrimSpace(key)
	if key == "" || len(key) > 200 {
		return budgetPlanView{}, errBudgetPlanKey
	}
	existing, err := s.queries.GetBudgetByIdempotency(ctx, db.GetBudgetByIdempotencyParams{
		WorkspaceID: workspaceID, IdempotencyKey: optionalPgText(key),
	})
	if err == nil {
		return readBudgetPlanStatus(ctx, s.queries, existing)
	}
	if !isNoRows(err) {
		return budgetPlanView{}, err
	}

	profile, err := s.queries.GetWorkspaceProfile(ctx, workspaceID)
	if err != nil {
		return budgetPlanView{}, err
	}
	start, cadence := planPeriodStart(recurringBillToday(profile.Timezone), period)
	lastStart := budgetPeriodBoundary(start, cadence, -1)
	previous, err := s.queries.GroupBudgetSpending(ctx, db.GroupBudgetSpendingParams{
		WorkspaceID: workspaceID, Currency: profile.BaseCurrency, FromDate: budgetPlanDate(lastStart),
		ToDate: budgetPlanDate(start.AddDate(0, 0, -1)),
	})
	if err != nil {
		return budgetPlanView{}, err
	}
	sort.SliceStable(previous, func(i, j int) bool { return previous[i].AmountMinor > previous[j].AmountMinor })
	unit := int64(1000)
	for exponent := CurrencyExponent(profile.BaseCurrency); exponent > 0; exponent-- {
		unit *= 10
	}
	var other int64
	input := BudgetPlanInput{
		Name: "Spending plan", Period: period, StartDate: start.Format(time.DateOnly),
		EndDate: budgetPeriodBoundary(start, cadence, 1).AddDate(0, 0, -1).Format(time.DateOnly), Status: "draft",
	}
	for _, row := range previous {
		if row.AmountMinor <= 0 {
			continue
		}
		validCategory := row.CategoryID > 0
		if validCategory {
			err := validateBillCategory(ctx, s.queries, workspaceID, row.CategoryID)
			if errors.Is(err, ErrForbiddenCategory) || errors.Is(err, errRecurringBillInput) {
				validCategory = false
			} else if err != nil {
				return budgetPlanView{}, err
			}
		}
		if validCategory && len(input.Lines) < 99 {
			limit, err := roundBudgetMinor(row.AmountMinor, unit)
			if err != nil {
				return budgetPlanView{}, err
			}
			id := row.CategoryID
			input.Lines = append(input.Lines, BudgetPlanLineInput{CategoryID: &id, LimitMinor: limit})
		} else {
			other, err = budgetAdd(other, row.AmountMinor)
			if err != nil {
				return budgetPlanView{}, err
			}
		}
	}
	if other > 0 {
		limit, err := roundBudgetMinor(other, unit)
		if err != nil {
			return budgetPlanView{}, err
		}
		input.Lines = append(input.Lines, BudgetPlanLineInput{IsEverythingElse: true, LimitMinor: limit})
	}
	if len(input.Lines) == 0 {
		return budgetPlanView{}, errBudgetPlanEmpty
	}
	return s.CreateBudgetPlan(ctx, workspaceID, userID, key, input)
}

func roundBudgetMinor(amount, unit int64) (int64, error) {
	remainder := amount % unit
	if remainder == 0 {
		return amount, nil
	}
	return budgetAdd(amount, unit-remainder)
}

type dashboardBudgetLine struct {
	db.ListDashboardBudgetLinesRow
	LimitMinor int64 `json:"limit_minor,string"`
	SpentMinor int64 `json:"spent_minor,string"`
}

func (s *Service) ListDashboardBudgetLines(ctx context.Context, workspaceID int64) ([]dashboardBudgetLine, error) {
	profile, err := s.queries.GetWorkspaceProfile(ctx, workspaceID)
	if err != nil {
		return nil, err
	}
	today := recurringBillToday(profile.Timezone)
	if err := s.repeatDueBudgetPlans(ctx, workspaceID, today); err != nil {
		return nil, err
	}
	rows, err := s.queries.ListDashboardBudgetLines(ctx, db.ListDashboardBudgetLinesParams{
		WorkspaceID: workspaceID, Today: budgetPlanDate(today),
	})
	if err != nil {
		return nil, err
	}
	lines := make([]dashboardBudgetLine, 0, len(rows))
	for _, row := range rows {
		lines = append(lines, dashboardBudgetLine{ListDashboardBudgetLinesRow: row, LimitMinor: row.LimitMinor, SpentMinor: row.SpentMinor})
	}
	return lines, nil
}

func budgetLineIdentity(category pgtype.Int8, group pgtype.Text) string {
	if category.Valid {
		return fmt.Sprintf("category:%d", category.Int64)
	}
	if group.Valid {
		return "group:" + group.String
	}
	return "everything_else"
}

func updateBudgetPlanLines(ctx context.Context, q *db.Queries, plan db.Budget, lines []db.CreateBudgetLineParams, actor pgtype.Int8) error {
	current, err := q.ListBudgetLines(ctx, db.ListBudgetLinesParams{WorkspaceID: plan.WorkspaceID, BudgetID: plan.ID})
	if err != nil {
		return err
	}
	byIdentity := make(map[string]db.ListBudgetLinesRow, len(current))
	for _, line := range current {
		identity := budgetLineIdentity(line.CategoryID, line.CategoryGroup)
		if existing, ok := byIdentity[identity]; !ok || (!existing.IsEverythingElse && line.IsEverythingElse) {
			byIdentity[identity] = line
		}
	}
	kept := make(map[int64]bool, len(lines))
	saved := make([]db.BudgetLine, 0, len(lines))
	for _, input := range lines {
		input.WorkspaceID = plan.WorkspaceID
		input.BudgetID = plan.ID
		old, ok := byIdentity[budgetLineIdentity(input.CategoryID, input.CategoryGroup)]
		if !ok || (input.IsEverythingElse && !old.IsEverythingElse) {
			line, err := q.CreateBudgetLine(ctx, input)
			if err != nil {
				return err
			}
			saved = append(saved, line)
			continue
		}
		kept[old.ID] = true
		base := input.BaseLimitMinor
		if old.LimitMinor == input.LimitMinor && old.BaseLimitMinor.Valid {
			base = old.BaseLimitMinor
		}
		line, err := q.UpdateBudgetLineLimit(ctx, db.UpdateBudgetLineLimitParams{
			WorkspaceID: plan.WorkspaceID, BudgetID: plan.ID, ID: old.ID,
			LimitMinor: input.LimitMinor, BaseLimitMinor: base,
		})
		if err != nil {
			return err
		}
		saved = append(saved, line)
	}
	for _, line := range current {
		if !kept[line.ID] {
			if err := q.DeleteBudgetPlanLine(ctx, db.DeleteBudgetPlanLineParams{
				WorkspaceID: plan.WorkspaceID, BudgetID: plan.ID, ID: line.ID,
			}); err != nil {
				return err
			}
		}
	}
	return snapshotBudgetPlan(ctx, q, plan, saved, actor, "Edited budget plan")
}
