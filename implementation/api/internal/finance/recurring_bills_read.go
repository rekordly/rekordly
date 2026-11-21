package finance

import (
	"context"
	"sort"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

type recurringBillRow struct {
	db.RecurringBill
	AmountMinor int64                 `json:"amount_minor,string"`
	LastPayment *recurringPaymentView `json:"last_payment"`
}

type recurringPaymentView struct {
	db.RecurringBillPayment
	AmountMinor int64 `json:"amount_minor,string"`
}

func recurringPayment(payment db.RecurringBillPayment) recurringPaymentView {
	return recurringPaymentView{RecurringBillPayment: payment, AmountMinor: payment.AmountMinor}
}

type recurringBillMonth struct {
	Month       string `json:"month"`
	AmountMinor int64  `json:"amount_minor,string"`
}

type recurringBillsPage struct {
	Overdue        []recurringBillRow   `json:"overdue"`
	DueSoon        []recurringBillRow   `json:"due_soon"`
	Upcoming       []recurringBillRow   `json:"upcoming"`
	Inactive       []recurringBillRow   `json:"inactive"`
	Months         []recurringBillMonth `json:"months"`
	DueThisMonth   int64                `json:"due_this_month_minor,string"`
	PaidThisMonth  int64                `json:"paid_this_month_minor,string"`
	NextBeforeID   *int64               `json:"next_before_id"`
	Currency       string               `json:"currency"`
	Exponent       int                  `json:"currency_exponent"`
}

func (s *Service) ListRecurringBills(ctx context.Context, workspaceID, before int64, limit int32) (recurringBillsPage, error) {
	limit = min(max(limit, 1), 100)
	result := recurringBillsPage{
		Overdue: []recurringBillRow{}, DueSoon: []recurringBillRow{},
		Upcoming: []recurringBillRow{}, Inactive: []recurringBillRow{},
		Months: []recurringBillMonth{},
	}
	workspace, err := s.queries.GetWorkspaceProfile(ctx, workspaceID)
	if err != nil {
		return result, err
	}
	today := recurringBillToday(workspace.Timezone)
	monthStart := time.Date(today.Year(), today.Month(), 1, 0, 0, 0, 0, time.UTC)
	date := func(value time.Time) pgtype.Date { return pgtype.Date{Time: value, Valid: true} }
	result.Currency = workspace.BaseCurrency
	result.Exponent = CurrencyExponent(result.Currency)

	bills, err := s.queries.ListRecurringBills(ctx, db.ListRecurringBillsParams{
		WorkspaceID: workspaceID, BeforeID: pgtype.Int8{Int64: before, Valid: before > 0}, PageLimit: limit + 1,
	})
	if err != nil {
		return result, err
	}
	if len(bills) > int(limit) {
		bills = bills[:limit]
		last := bills[len(bills)-1].ID
		result.NextBeforeID = &last
	}
	ids := make([]int64, 0, len(bills))
	for _, bill := range bills {
		ids = append(ids, bill.ID)
	}
	payments, err := s.queries.ListLastRecurringBillPayments(ctx, db.ListLastRecurringBillPaymentsParams{
		WorkspaceID: workspaceID, BillIds: ids,
	})
	if err != nil {
		return result, err
	}
	lastPayments := make(map[int64]*recurringPaymentView, len(payments))
	for _, payment := range payments {
		view := recurringPayment(payment)
		lastPayments[payment.RecurringBillID] = &view
	}
	sort.SliceStable(bills, func(i, j int) bool { return bills[i].NextDueDate.Time.Before(bills[j].NextDueDate.Time) })
	for _, bill := range bills {
		row := recurringBillRow{RecurringBill: bill, AmountMinor: bill.AmountMinor, LastPayment: lastPayments[bill.ID]}
		switch {
		case bill.Status != "active":
			result.Inactive = append(result.Inactive, row)
		case bill.NextDueDate.Time.Before(today):
			result.Overdue = append(result.Overdue, row)
		case !bill.NextDueDate.Time.After(today.AddDate(0, 0, int(bill.RemindDaysBefore))):
			result.DueSoon = append(result.DueSoon, row)
		default:
			result.Upcoming = append(result.Upcoming, row)
		}
	}

	forecast, err := s.queries.ListRecurringBillForecast(ctx, db.ListRecurringBillForecastParams{
		WorkspaceID: workspaceID, Currency: result.Currency, FromDate: date(monthStart), ToDate: date(monthStart.AddDate(0, 3, 0)),
	})
	if err != nil {
		return result, err
	}
	totals := make(map[string]int64, len(forecast))
	for _, row := range forecast {
		totals[row.Month.Time.Format("2006-01")] = row.AmountMinor
	}
	for offset := 0; offset < 3; offset++ {
		key := monthStart.AddDate(0, offset, 0).Format("2006-01")
		result.Months = append(result.Months, recurringBillMonth{Month: key, AmountMinor: totals[key]})
	}
	result.DueThisMonth = result.Months[0].AmountMinor
	result.PaidThisMonth, err = s.queries.SumRecurringBillPaid(ctx, db.SumRecurringBillPaidParams{
		WorkspaceID: workspaceID, Currency: result.Currency, FromDate: date(monthStart), ToDate: date(monthStart.AddDate(0, 1, 0)),
	})
	if err != nil {
		return result, err
	}
	if err := s.queries.NotifyDueRecurringBills(ctx, db.NotifyDueRecurringBillsParams{
		WorkspaceID: workspaceID, UserID: workspace.OwnerUserID, Today: date(today),
	}); err != nil {
		return result, err
	}
	return result, nil
}

type recurringBillDetail struct {
	Bill         recurringBillRow       `json:"bill"`
	Payments     []recurringPaymentView `json:"payments"`
	NextBeforeID *int64                 `json:"next_before_id"`
}

func (s *Service) GetRecurringBillDetail(ctx context.Context, workspaceID, id, before int64) (recurringBillDetail, error) {
	bill, err := s.queries.GetRecurringBill(ctx, db.GetRecurringBillParams{WorkspaceID: workspaceID, ID: id})
	if isNoRows(err) {
		return recurringBillDetail{}, ErrNotFound
	}
	if err != nil {
		return recurringBillDetail{}, err
	}
	results, err := s.queries.ListRecurringBillPayments(ctx, db.ListRecurringBillPaymentsParams{
		WorkspaceID: workspaceID, RecurringBillID: id, BeforeID: pgtype.Int8{Int64: before, Valid: before > 0}, Limit: 26,
	})
	if err != nil {
		return recurringBillDetail{}, err
	}
	detail := recurringBillDetail{Bill: recurringBillRow{RecurringBill: bill, AmountMinor: bill.AmountMinor}}
	if len(results) > 25 {
		results = results[:25]
		last := results[len(results)-1].ID
		detail.NextBeforeID = &last
	}
	detail.Payments = make([]recurringPaymentView, 0, len(results))
	for _, payment := range results {
		detail.Payments = append(detail.Payments, recurringPayment(payment))
	}
	return detail, nil
}
