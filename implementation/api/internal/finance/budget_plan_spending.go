package finance

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/big"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

var errBudgetPlanOverflow = errors.New("The amount is too large for this budget.")

type budgetPlanLineStatus struct {
	ID               int64       `json:"id"`
	CategoryID       pgtype.Int8 `json:"category_id"`
	CategoryGroup    pgtype.Text `json:"category_group"`
	IsEverythingElse bool        `json:"is_everything_else"`
	Name             string      `json:"name"`
	LimitMinor       int64       `json:"limit_minor,string"`
	SpentMinor       int64       `json:"spent_minor,string"`
	LeftMinor        int64       `json:"left_minor,string"`
	UsageBasisPoints int64       `json:"usage_basis_points"`
}

type budgetPlanView struct {
	ID               int64                  `json:"id"`
	Name             string                 `json:"name"`
	Period           string                 `json:"period"`
	StartDate        pgtype.Date            `json:"start_date"`
	EndDate          pgtype.Date            `json:"end_date"`
	Currency         string                 `json:"currency"`
	CurrencyExponent int32                  `json:"currency_exponent"`
	Status           string                 `json:"status"`
	Repeat           string                 `json:"repeat"`
	CarryOver        bool                   `json:"carry_over"`
	OutletID         pgtype.Int8            `json:"outlet_id"`
	Notes            pgtype.Text            `json:"notes"`
	Version          int32                  `json:"version"`
	LimitMinor       int64                  `json:"limit_minor,string"`
	SpentMinor       int64                  `json:"spent_minor,string"`
	LeftMinor        int64                  `json:"left_minor,string"`
	Lines            []budgetPlanLineStatus `json:"lines"`
}

func budgetAdd(a, b int64) (int64, error) {
	if (b > 0 && a > math.MaxInt64-b) || (b < 0 && a < math.MinInt64-b) {
		return 0, errBudgetPlanOverflow
	}
	return a + b, nil
}

func budgetLeft(limit, spent int64) (int64, error) {
	if spent < 0 && limit > math.MaxInt64+spent {
		return 0, errBudgetPlanOverflow
	}
	return limit - spent, nil
}

func budgetUsage(spent, limit int64) int64 {
	if limit <= 0 {
		return 0
	}
	usage := new(big.Int).Mul(big.NewInt(spent), big.NewInt(10000))
	usage.Quo(usage, big.NewInt(limit))
	if usage.IsInt64() {
		return usage.Int64()
	}
	if usage.Sign() < 0 {
		return math.MinInt64
	}
	return math.MaxInt64
}

func budgetBasisPointsLabel(bps int64) string {
	fraction := bps % 100
	if fraction < 0 {
		fraction = -fraction
	}
	if bps < 0 && bps > -100 {
		return fmt.Sprintf("-0.%02d%%", fraction)
	}
	return fmt.Sprintf("%d.%02d%%", bps/100, fraction)
}

type budgetSpending struct {
	category map[int64]int64
	total    int64
}

func readBudgetSpending(ctx context.Context, q *db.Queries, plan db.Budget) (budgetSpending, error) {
	rows, err := q.GroupBudgetSpending(ctx, db.GroupBudgetSpendingParams{
		WorkspaceID: plan.WorkspaceID, Currency: plan.Currency, FromDate: plan.StartDate,
		ToDate: plan.EndDate, OutletID: plan.OutletID,
	})
	if err != nil {
		return budgetSpending{}, err
	}
	spending := budgetSpending{category: make(map[int64]int64, len(rows))}
	for _, row := range rows {
		if row.CategoryID.Valid {
			spending.category[row.CategoryID.Int64] = row.AmountMinor
		}
		spending.total, err = budgetAdd(spending.total, row.AmountMinor)
		if err != nil {
			return budgetSpending{}, err
		}
	}
	return spending, nil
}

func (spending budgetSpending) forCategory(category pgtype.Int8) int64 {
	if category.Valid {
		return spending.category[category.Int64]
	}
	return spending.total
}

func readBudgetPlanStatus(ctx context.Context, q *db.Queries, plan db.Budget) (budgetPlanView, error) {
	lines, err := q.ListBudgetLines(ctx, db.ListBudgetLinesParams{WorkspaceID: plan.WorkspaceID, BudgetID: plan.ID})
	if err != nil {
		return budgetPlanView{}, err
	}
	spending, err := readBudgetSpending(ctx, q, plan)
	if err != nil {
		return budgetPlanView{}, err
	}

	return buildBudgetPlanView(ctx, q, plan, lines, spending)
}

func buildBudgetPlanView(ctx context.Context, q *db.Queries, plan db.Budget, lines []db.ListBudgetLinesRow, spending budgetSpending) (budgetPlanView, error) {
	var err error
	status := plan.Status
	if status == "active" && !plan.IsActive {
		status = "completed"
	}
	view := budgetPlanView{
		ID: plan.ID, Name: plan.Name, Period: plan.Period, StartDate: plan.StartDate, EndDate: plan.EndDate,
		Currency: plan.Currency, CurrencyExponent: plan.CurrencyExponent, Status: status, Repeat: plan.Repeat,
		CarryOver: plan.CarryOver, OutletID: plan.OutletID, Notes: plan.Notes, Version: plan.Version,
		Lines: make([]budgetPlanLineStatus, 0, len(lines)),
	}
	if len(lines) == 0 {
		// Legacy budget rows created through the original one-category API can
		// still have no persisted line.
		lines = append(lines, db.ListBudgetLinesRow{
			CategoryID: plan.CategoryID, LimitMinor: plan.AmountMinor, IsEverythingElse: !plan.CategoryID.Valid,
		})
		if plan.CategoryID.Valid {
			category, err := q.GetCategoryByID(ctx, db.GetCategoryByIDParams{WorkspaceID: plan.WorkspaceID, ID: plan.CategoryID.Int64})
			if err != nil && !isNoRows(err) {
				return budgetPlanView{}, err
			}
			lines[0].CategoryName = optionalPgText(category.Name)
		}
	}

	unassigned := spending.total
	for _, line := range lines {
		if line.CategoryID.Valid {
			amount := spending.forCategory(line.CategoryID)
			if amount == math.MinInt64 {
				return budgetPlanView{}, errBudgetPlanOverflow
			}
			unassigned, err = budgetAdd(unassigned, -amount)
			if err != nil {
				return budgetPlanView{}, err
			}
		}
	}
	for _, line := range lines {
		name := "Everything else"
		var actual int64
		switch {
		case line.CategoryID.Valid:
			name = line.CategoryName.String
			actual = spending.forCategory(line.CategoryID)
		case line.CategoryGroup.Valid:
			name = line.CategoryGroup.String
		case line.IsEverythingElse:
			actual = unassigned
		default:
			// Older personal plans used an unscoped line for all spending.
			actual = spending.total
		}
		left, err := budgetLeft(line.LimitMinor, actual)
		if err != nil {
			return budgetPlanView{}, err
		}
		view.Lines = append(view.Lines, budgetPlanLineStatus{
			ID: line.ID, CategoryID: line.CategoryID, CategoryGroup: line.CategoryGroup, Name: name,
			IsEverythingElse: line.IsEverythingElse || (!line.CategoryID.Valid && !line.CategoryGroup.Valid),
			LimitMinor: line.LimitMinor, SpentMinor: actual, LeftMinor: left,
			UsageBasisPoints: budgetUsage(actual, line.LimitMinor),
		})
		view.LimitMinor, err = budgetAdd(view.LimitMinor, line.LimitMinor)
		if err != nil {
			return budgetPlanView{}, err
		}
		view.SpentMinor, err = budgetAdd(view.SpentMinor, actual)
		if err != nil {
			return budgetPlanView{}, err
		}
	}
	view.LeftMinor, err = budgetLeft(view.LimitMinor, view.SpentMinor)
	return view, err
}

func notifyBudgetLine(ctx context.Context, q *db.Queries, workspaceID, budgetID, lineID int64, name string, actual, assessment, limit int64, thresholdsJSON []byte) error {
	if lineID <= 0 {
		return nil
	}
	thresholds := []int{80, 100}
	var stored []int
	if json.Unmarshal(thresholdsJSON, &stored) == nil && len(stored) > 0 {
		thresholds = stored
	}
	bps := budgetUsage(assessment, limit)
	for _, threshold := range thresholds {
		if threshold <= 0 || threshold > 10000 || bps < int64(threshold)*100 {
			continue
		}
		message := fmt.Sprintf("%s has reached %d%% of its budget limit.", name, threshold)
		if budgetUsage(actual, limit) < int64(threshold)*100 {
			message = fmt.Sprintf("The amount you entered would take %s to at least %d%% of its budget limit.", name, threshold)
		}
		err := q.NotifyBudgetLineThreshold(ctx, db.NotifyBudgetLineThresholdParams{
			WorkspaceID: workspaceID, BudgetID: budgetID, BudgetLineID: pgtype.Int8{Int64: lineID, Valid: true},
			ThresholdPercent: int32(threshold), ActualMinor: actual, LimitMinor: limit, UsageBasisPoints: bps,
			Message: message,
		})
		if err != nil {
			return err
		}
	}
	return nil
}

type budgetHint struct {
	LineName   string `json:"line_name"`
	LimitMinor int64  `json:"limit_minor,string"`
	SpentMinor int64  `json:"spent_minor,string"`
	LeftMinor  int64  `json:"left_minor,string"`
	AfterMinor int64  `json:"after_minor,string"`
	Over       bool   `json:"over"`
}

func (s *Service) GetBudgetHint(ctx context.Context, workspaceID, categoryID int64, date time.Time, amount int64) (*budgetHint, error) {
	if amount < 0 {
		return nil, ErrInvalidBudgetAmount
	}
	line, err := s.queries.FindBudgetHint(ctx, db.FindBudgetHintParams{
		WorkspaceID: workspaceID, CategoryID: pgtype.Int8{Int64: categoryID, Valid: categoryID > 0},
		Today: pgtype.Date{Time: date, Valid: true},
	})
	if isNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	left, err := budgetLeft(line.LimitMinor, line.SpentMinor)
	if err != nil {
		return nil, err
	}
	anticipated, err := budgetAdd(line.SpentMinor, amount)
	if err != nil {
		return nil, err
	}
	after, err := budgetLeft(line.LimitMinor, anticipated)
	if err != nil {
		return nil, err
	}
	if err := notifyBudgetLine(ctx, s.queries, workspaceID, line.BudgetID, line.BudgetLineID,
		line.LineName, line.SpentMinor, anticipated, line.LimitMinor, line.AlertThresholds); err != nil {
		return nil, err
	}
	return &budgetHint{LineName: line.LineName, LimitMinor: line.LimitMinor, SpentMinor: line.SpentMinor,
		LeftMinor: left, AfterMinor: after, Over: after < 0}, nil
}
