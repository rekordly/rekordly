package finance

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

var (
	errTargetWorkspace = errors.New("Targets are available in business spaces.")
	errTargetInput     = errors.New("Check the target details.")
	errTargetChanged   = errors.New("This target has changed. Reload it before saving.")
)

type TargetInput struct {
	Name            *string `json:"name"`
	Metric          *string `json:"metric"`
	StartDate       *string `json:"start_date"`
	EndDate         *string `json:"end_date"`
	Repeat          *string `json:"repeat"`
	Amount          *string `json:"amount"`
	AmountMinor     *int64  `json:"amount_minor,string"`
	OutletID        *int64  `json:"outlet_id"`
	StaffUserID     *int64  `json:"staff_user_id"`
	ExpectedVersion int32   `json:"expected_version"`
	IdempotencyKey  string  `json:"idempotency_key"`
}

type targetView struct {
	db.Target
	AmountMinor  int64 `json:"amount_minor,string"`
	Achieved     int64 `json:"achieved,string"`
	Percent      int64 `json:"percent"`
	DaysLeft     int   `json:"days_left"`
	NeededPerDay int64 `json:"needed_per_day,string"`
}

type targetsPage struct {
	Targets      []targetView                `json:"targets"`
	Staff        []db.ListTargetStaffRow     `json:"staff"`
	NextBeforeID *int64                      `json:"next_before_id"`
}

func targetWorkspace(ctx context.Context, q *db.Queries, workspaceID int64) (db.GetWorkspaceProfileRow, error) {
	profile, err := q.GetWorkspaceProfile(ctx, workspaceID)
	if err != nil {
		return profile, err
	}
	if profile.Kind != "business" {
		return profile, errTargetWorkspace
	}
	return profile, nil
}

func targetInputDate(input *string, fallback pgtype.Date) (pgtype.Date, error) {
	if input == nil && fallback.Valid {
		return fallback, nil
	}
	if input == nil {
		return pgtype.Date{}, ErrInvalidBudgetDates
	}
	parsed, err := parseDateStrict(*input)
	if err != nil || parsed.Year() < 1 {
		return pgtype.Date{}, ErrInvalidBudgetDates
	}
	return budgetPlanDate(parsed), nil
}

func prepareTarget(ctx context.Context, q *db.Queries, current db.Target, in TargetInput) (db.Target, error) {
	draft := current
	if in.Name != nil {
		draft.Name = strings.TrimSpace(*in.Name)
	}
	if draft.Name == "" || len([]rune(draft.Name)) > 120 {
		return db.Target{}, fmt.Errorf("%w Enter a target name up to 120 characters.", errTargetInput)
	}
	if in.Metric != nil {
		draft.Metric = *in.Metric
	}
	switch draft.Metric {
	case "sales", "gross_profit", "net_profit", "new_customers", "collections":
	default:
		return db.Target{}, fmt.Errorf("%w Choose a metric.", errTargetInput)
	}
	if current.ID != 0 && (current.Metric == "new_customers") != (draft.Metric == "new_customers") &&
		in.Amount == nil && in.AmountMinor == nil {
		return db.Target{}, fmt.Errorf("%w Enter a new target amount after changing the metric.", errTargetInput)
	}

	var err error
	draft.StartDate, err = targetInputDate(in.StartDate, draft.StartDate)
	if err != nil {
		return db.Target{}, err
	}
	draft.EndDate, err = targetInputDate(in.EndDate, draft.EndDate)
	if err != nil || draft.EndDate.Time.Before(draft.StartDate.Time) {
		return db.Target{}, ErrInvalidBudgetDates
	}
	if in.Repeat != nil {
		draft.Repeat = strings.TrimSpace(*in.Repeat)
	}
	if draft.Repeat == "" {
		draft.Repeat = "none"
	}
	if !budgetRepeatValid(draft.Repeat) {
		return db.Target{}, fmt.Errorf("%w Choose a repeat schedule.", errTargetInput)
	}

	if in.AmountMinor != nil {
		draft.AmountMinor = *in.AmountMinor
	}
	if in.Amount != nil {
		if draft.Metric == "new_customers" {
			draft.AmountMinor, err = strconv.ParseInt(strings.TrimSpace(*in.Amount), 10, 64)
		} else {
			draft.AmountMinor, err = ParseMajorToMinor(strings.TrimSpace(*in.Amount), int(draft.CurrencyExponent))
		}
	}
	if err != nil || draft.AmountMinor < 1 {
		return db.Target{}, fmt.Errorf("%w Enter a positive target amount.", errTargetInput)
	}
	if in.OutletID != nil {
		if *in.OutletID < 0 {
			return db.Target{}, errTargetInput
		}
		draft.OutletID = pgInt8Ptr(in.OutletID)
		if draft.OutletID.Valid {
			_, err := q.GetInventoryLocation(ctx, db.GetInventoryLocationParams{WorkspaceID: draft.WorkspaceID, ID: draft.OutletID.Int64})
			if isNoRows(err) {
				return db.Target{}, fmt.Errorf("%w Choose an active outlet.", errTargetInput)
			}
			if err != nil {
				return db.Target{}, err
			}
		}
	}
	if in.StaffUserID != nil {
		if *in.StaffUserID < 0 {
			return db.Target{}, errTargetInput
		}
		draft.StaffUserID = pgInt8Ptr(in.StaffUserID)
		if draft.StaffUserID.Valid {
			valid, err := q.IsTargetStaffMember(ctx, db.IsTargetStaffMemberParams{WorkspaceID: draft.WorkspaceID, UserID: draft.StaffUserID.Int64})
			if err != nil {
				return db.Target{}, err
			}
			if !valid {
				return db.Target{}, fmt.Errorf("%w Choose an active team member.", errTargetInput)
			}
		}
	}
	return draft, nil
}

func insertTarget(ctx context.Context, q *db.Queries, target db.Target) (db.Target, error) {
	return q.CreateTarget(ctx, db.CreateTargetParams{
		WorkspaceID: target.WorkspaceID, Name: target.Name, Metric: target.Metric,
		StartDate: target.StartDate, EndDate: target.EndDate, Repeat: target.Repeat,
		AmountMinor: target.AmountMinor, Currency: target.Currency, CurrencyExponent: target.CurrencyExponent,
		OutletID: target.OutletID, StaffUserID: target.StaffUserID, Status: "active",
		IdempotencyKey: target.IdempotencyKey, CopiedFromTargetID: target.CopiedFromTargetID,
		CreatedByUserID: target.CreatedByUserID,
	})
}

func (s *Service) CreateBusinessTarget(ctx context.Context, workspaceID, userID int64, key string, in TargetInput) (targetView, error) {
	profile, err := targetWorkspace(ctx, s.queries, workspaceID)
	if err != nil {
		return targetView{}, err
	}
	if key == "" {
		key = in.IdempotencyKey
	}
	key = strings.TrimSpace(key)
	if key == "" || len(key) > 200 {
		return targetView{}, errBudgetPlanKey
	}
	today := recurringBillToday(profile.Timezone)
	lookup := db.GetTargetByKeyParams{WorkspaceID: workspaceID, IdempotencyKey: optionalPgText(key)}
	existing, err := s.queries.GetTargetByKey(ctx, lookup)
	if err == nil {
		return s.singleTargetProgress(ctx, existing, today)
	}
	if !isNoRows(err) {
		return targetView{}, err
	}
	draft, err := prepareTarget(ctx, s.queries, db.Target{
		WorkspaceID: workspaceID, Currency: profile.BaseCurrency, CurrencyExponent: int32(CurrencyExponent(profile.BaseCurrency)),
		IdempotencyKey: lookup.IdempotencyKey, CreatedByUserID: pgtype.Int8{Int64: userID, Valid: true},
	}, in)
	if err != nil {
		return targetView{}, err
	}
	target, err := insertTarget(ctx, s.queries, draft)
	var conflict *pgconn.PgError
	if errors.As(err, &conflict) && conflict.ConstraintName == "targets_workspace_key_uidx" {
		target, err = s.queries.GetTargetByKey(ctx, lookup)
	}
	if err != nil {
		return targetView{}, err
	}
	return s.singleTargetProgress(ctx, target, today)
}

func (s *Service) UpdateBusinessTarget(ctx context.Context, workspaceID, id int64, in TargetInput) (targetView, error) {
	profile, err := targetWorkspace(ctx, s.queries, workspaceID)
	if err != nil {
		return targetView{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return targetView{}, err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	current, err := q.LockTarget(ctx, db.LockTargetParams{WorkspaceID: workspaceID, ID: id})
	if isNoRows(err) {
		return targetView{}, ErrNotFound
	}
	if err != nil {
		return targetView{}, err
	}
	if current.Status != "active" || (in.ExpectedVersion != 0 && current.Version != in.ExpectedVersion) {
		return targetView{}, errTargetChanged
	}
	draft, err := prepareTarget(ctx, q, current, in)
	if err != nil {
		return targetView{}, err
	}
	updated, err := q.UpdateTarget(ctx, db.UpdateTargetParams{
		ID: id, WorkspaceID: workspaceID, Version: current.Version,
		Name: draft.Name, Metric: draft.Metric, StartDate: draft.StartDate, EndDate: draft.EndDate,
		Repeat: draft.Repeat, AmountMinor: draft.AmountMinor, OutletID: draft.OutletID, StaffUserID: draft.StaffUserID,
	})
	if err != nil {
		return targetView{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return targetView{}, err
	}
	return s.singleTargetProgress(ctx, updated, recurringBillToday(profile.Timezone))
}

func (s *Service) ArchiveBusinessTarget(ctx context.Context, workspaceID, id int64, expectedVersion int32) (targetView, error) {
	profile, err := targetWorkspace(ctx, s.queries, workspaceID)
	if err != nil {
		return targetView{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return targetView{}, err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	current, err := q.LockTarget(ctx, db.LockTargetParams{WorkspaceID: workspaceID, ID: id})
	if isNoRows(err) {
		return targetView{}, ErrNotFound
	}
	if err != nil {
		return targetView{}, err
	}
	if current.Status != "archived" {
		if expectedVersion != 0 && current.Version != expectedVersion {
			return targetView{}, errTargetChanged
		}
		current, err = q.SetTargetStatus(ctx, db.SetTargetStatusParams{WorkspaceID: workspaceID, ID: id, Status: "archived"})
		if err != nil {
			return targetView{}, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return targetView{}, err
	}
	return s.singleTargetProgress(ctx, current, recurringBillToday(profile.Timezone))
}

func (s *Service) ListBusinessTargets(ctx context.Context, workspaceID, before int64) (targetsPage, error) {
	profile, err := targetWorkspace(ctx, s.queries, workspaceID)
	if err != nil {
		return targetsPage{}, err
	}
	today := recurringBillToday(profile.Timezone)
	if before == 0 {
		due, err := s.queries.ListTargetsDueToRepeat(ctx, db.ListTargetsDueToRepeatParams{
			WorkspaceID: workspaceID, Today: budgetPlanDate(today),
		})
		if err != nil {
			return targetsPage{}, err
		}
		for _, target := range due {
			if err := s.repeatBusinessTarget(ctx, workspaceID, target.ID, today); err != nil {
				return targetsPage{}, err
			}
		}
	}
	targets, err := s.queries.ListTargets(ctx, db.ListTargetsParams{
		WorkspaceID: workspaceID, BeforeID: pgtype.Int8{Int64: before, Valid: before > 0}, PageLimit: 26,
	})
	if err != nil {
		return targetsPage{}, err
	}
	page := targetsPage{}
	if len(targets) > 25 {
		targets = targets[:25]
		cursor := targets[len(targets)-1].ID
		page.NextBeforeID = &cursor
	}
	page.Targets, err = s.targetProgress(ctx, workspaceID, targets, today)
	if err != nil {
		return targetsPage{}, err
	}
	page.Staff, err = s.queries.ListTargetStaff(ctx, db.ListTargetStaffParams{WorkspaceID: workspaceID})
	return page, err
}

func (s *Service) targetProgress(ctx context.Context, workspaceID int64, targets []db.Target, today time.Time) ([]targetView, error) {
	views := make([]targetView, 0, len(targets))
	if len(targets) == 0 {
		return views, nil
	}
	ids := make([]int64, 0, len(targets))
	for _, target := range targets {
		ids = append(ids, target.ID)
	}
	rows, err := s.queries.CalculateTargetProgress(ctx, db.CalculateTargetProgressParams{
		WorkspaceID: workspaceID, TargetIds: ids, Today: budgetPlanDate(today),
	})
	if err != nil {
		return nil, err
	}
	valueByID := make(map[int64]int64, len(rows))
	for _, row := range rows {
		valueByID[row.ID] = row.AchievedMinor
	}
	for _, target := range targets {
		view, err := buildTargetProgress(target, valueByID[target.ID], today)
		if err != nil {
			return nil, err
		}
		views = append(views, view)
	}
	return views, nil
}

func (s *Service) singleTargetProgress(ctx context.Context, target db.Target, today time.Time) (targetView, error) {
	views, err := s.targetProgress(ctx, target.WorkspaceID, []db.Target{target}, today)
	if err != nil {
		return targetView{}, err
	}
	return views[0], nil
}

func buildTargetProgress(target db.Target, achieved int64, today time.Time) (targetView, error) {
	view := targetView{
		Target: target, AmountMinor: target.AmountMinor, Achieved: achieved,
		Percent: budgetUsage(achieved, target.AmountMinor) / 100,
	}
	from := today
	if from.Before(target.StartDate.Time) {
		from = target.StartDate.Time
	}
	if from.After(target.EndDate.Time) || target.Status != "active" {
		return view, nil
	}
	// DATE values represent civil days. Unix seconds avoid time.Duration's
	// narrower range when someone saves a long-running target.
	view.DaysLeft = int((target.EndDate.Time.Unix()-from.Unix())/86400) + 1
	left, err := budgetLeft(target.AmountMinor, achieved)
	if err != nil {
		return targetView{}, err
	}
	if left > 0 {
		days := int64(view.DaysLeft)
		view.NeededPerDay = left / days
		if left%days != 0 {
			view.NeededPerDay++
		}
	}
	return view, nil
}

func (s *Service) repeatBusinessTarget(ctx context.Context, workspaceID, id int64, today time.Time) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	target, err := q.LockTarget(ctx, db.LockTargetParams{WorkspaceID: workspaceID, ID: id})
	if isNoRows(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if target.Status != "active" || target.Repeat == "none" || !target.EndDate.Time.Before(today) {
		return nil
	}
	start := target.EndDate.Time.AddDate(0, 0, 1)
	target.StartDate = budgetPlanDate(start)
	target.EndDate = budgetPlanDate(budgetPeriodBoundary(start, target.Repeat, 1).AddDate(0, 0, -1))
	target.CopiedFromTargetID = pgtype.Int8{Int64: id, Valid: true}
	target.IdempotencyKey = optionalPgText(fmt.Sprintf("target-repeat:%d:%s", id, start.Format(time.DateOnly)))
	if _, err := insertTarget(ctx, q, target); err != nil {
		return err
	}
	if _, err := q.SetTargetStatus(ctx, db.SetTargetStatusParams{WorkspaceID: workspaceID, ID: id, Status: "completed"}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
