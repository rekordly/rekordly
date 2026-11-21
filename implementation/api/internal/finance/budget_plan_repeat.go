package finance

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

func (s *Service) repeatDueBudgetPlans(ctx context.Context, workspaceID int64, today time.Time) error {
	plans, err := s.queries.ListBudgetsDueToRepeat(ctx, db.ListBudgetsDueToRepeatParams{
		WorkspaceID: workspaceID, Today: budgetPlanDate(today),
	})
	if err != nil {
		return err
	}
	for _, plan := range plans {
		if err := s.repeatBudgetPlan(ctx, workspaceID, plan.ID, today); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) repeatBudgetPlan(ctx context.Context, workspaceID, id int64, today time.Time) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	plan, err := q.LockBudgetPlan(ctx, db.LockBudgetPlanParams{WorkspaceID: workspaceID, ID: id})
	if isNoRows(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if !plan.IsActive || plan.Status != "active" || plan.Repeat == "none" || !plan.EndDate.Time.Before(today) {
		return nil
	}

	oldLines, err := q.ListBudgetLines(ctx, db.ListBudgetLinesParams{WorkspaceID: workspaceID, BudgetID: id})
	if err != nil {
		return err
	}
	unspent := make(map[int64]int64)
	if plan.CarryOver {
		spending, err := readBudgetSpending(ctx, q, plan)
		if err != nil {
			return err
		}
		status, err := buildBudgetPlanView(ctx, q, plan, oldLines, spending)
		if err != nil {
			return err
		}
		for _, line := range status.Lines {
			unspent[line.ID] = max(line.LeftMinor, 0)
		}
	}
	lines := make([]db.CreateBudgetLineParams, 0, len(oldLines))
	var total int64
	for _, old := range oldLines {
		base := old.LimitMinor
		if old.BaseLimitMinor.Valid {
			base = old.BaseLimitMinor.Int64
		}
		limit, err := budgetAdd(base, unspent[old.ID])
		if err != nil {
			return err
		}
		total, err = budgetAdd(total, limit)
		if err != nil {
			return err
		}
		lines = append(lines, db.CreateBudgetLineParams{
			CategoryID: old.CategoryID, CategoryGroup: old.CategoryGroup, IsEverythingElse: old.IsEverythingElse,
			LimitMinor: limit, BaseLimitMinor: pgtype.Int8{Int64: base, Valid: true}, Notes: old.Notes,
		})
	}
	if len(lines) == 0 {
		total = plan.AmountMinor
		lines = append(lines, db.CreateBudgetLineParams{
			CategoryID: plan.CategoryID, IsEverythingElse: !plan.CategoryID.Valid,
			LimitMinor: total, BaseLimitMinor: pgtype.Int8{Int64: total, Valid: true},
		})
	}

	start := plan.EndDate.Time.AddDate(0, 0, 1)
	end := budgetPeriodBoundary(start, plan.Repeat, 1).AddDate(0, 0, -1)
	key := optionalPgText(fmt.Sprintf("budget-repeat:%d:%s", plan.ID, start.Format(time.DateOnly)))
	next, err := q.CreateBudgetPlan(ctx, db.CreateBudgetPlanParams{
		WorkspaceID: workspaceID, Name: plan.Name, Scope: plan.Scope, Period: plan.Period,
		AmountMinor: total, Currency: plan.Currency, CurrencyExponent: plan.CurrencyExponent,
		StartDate: budgetPlanDate(start), EndDate: budgetPlanDate(end), IsActive: true, Status: "active",
		Notes: plan.Notes, IdempotencyKey: key, CreatedByUserID: plan.CreatedByUserID,
		IncomeGoalMinor: plan.IncomeGoalMinor, AlertThresholds: plan.AlertThresholds, Timezone: plan.Timezone,
		Repeat: plan.Repeat, CarryOver: plan.CarryOver, OutletID: plan.OutletID,
		CopiedFromBudgetID: pgtype.Int8{Int64: plan.ID, Valid: true},
	})
	if err != nil {
		return err
	}
	if err := writeBudgetPlanLines(ctx, q, next, lines, pgtype.Int8{}, "Repeated budget plan"); err != nil {
		return err
	}
	if err := q.CompleteBudgetPlan(ctx, db.CompleteBudgetPlanParams{WorkspaceID: workspaceID, ID: id}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
