package finance

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
	"github.com/shopspring/decimal"
)

var (
	ErrInvalidJobStatus         = errors.New("invalid job status")
	ErrDepositExceedsRemaining  = errors.New("amount exceeds remaining unapplied deposit")
	ErrDepositExceedsInvoiceDue = errors.New("amount exceeds remaining balance on this invoice")
	ErrCannotApplyToDraftOrVoid = errors.New("cannot apply a deposit to a draft or voided invoice")
	ErrCostAlreadyLinked        = errors.New("this cost is already linked to a job")
)

type CreateJobInput struct {
	Title          string `json:"title" binding:"required"`
	CustomerID     int64  `json:"customer_id"`
	CustomerName   string `json:"customer_name"`
	Status         string `json:"status"`
	StartDate      string `json:"start_date"`
	DueDate        string `json:"due_date"`
	Notes          string `json:"notes"`
	EstimateID     int64  `json:"estimate_id"`
	IdempotencyKey string `json:"idempotency_key"`
}

type UpdateJobInput struct {
	Title        string `json:"title"`
	CustomerID   int64  `json:"customer_id"`
	CustomerName string `json:"customer_name"`
	Status       string `json:"status"`
	StartDate    string `json:"start_date"`
	DueDate      string `json:"due_date"`
	Notes        string `json:"notes"`
}

type RecordJobDepositInput struct {
	AmountMinor    int64  `json:"amount_minor"`
	Amount         string `json:"amount"`
	Currency       string `json:"currency"`
	DepositDate    string `json:"deposit_date" binding:"required"`
	MoneyAccountID int64  `json:"money_account_id" binding:"required"`
	Notes          string `json:"notes"`
	IdempotencyKey string `json:"idempotency_key"`
}

type ApplyJobDepositInput struct {
	JobDepositID int64  `json:"job_deposit_id" binding:"required"`
	AmountMinor  int64  `json:"amount_minor"`
	Amount       string `json:"amount"`
	AppliedDate  string `json:"applied_date"`
}

type LinkJobCostInput struct {
	SourceType string `json:"source_type" binding:"required"`
	SourceID   int64  `json:"source_id" binding:"required"`
}

type JobEstimateCostLine struct {
	Section   string  `json:"section"`
	Label     string  `json:"label"`
	CostMinor *string `json:"cost_minor"`
}

func jobEstimateCostLines(items []db.EstimateItem) []JobEstimateCostLine {
	totals := map[string]int64{}
	known := map[string]bool{}
	present := map[string]bool{}
	for _, item := range items {
		section := item.Section
		if section == "" {
			section = DocumentSectionItems
		}
		present[section] = true
		if section == DocumentSectionCustomerFunded {
			totals[section] += item.AmountMinor
			known[section] = true
		} else if item.CostMinor.Valid {
			totals[section] += item.Quantity.Mul(decimal.NewFromInt(item.CostMinor.Int64)).Round(0).IntPart()
			known[section] = true
		}
	}
	lines := make([]JobEstimateCostLine, 0, len(present))
	for _, section := range documentSectionOrder {
		if !present[section] {
			continue
		}
		line := JobEstimateCostLine{Section: section, Label: DocumentSectionLabel(section)}
		if known[section] {
			amount := strconv.FormatInt(totals[section], 10)
			line.CostMinor = &amount
		}
		lines = append(lines, line)
	}
	return lines
}

type JobQuoteSummary struct {
	ID                   int64                 `json:"id"`
	EstimateNumber       string                `json:"estimate_number"`
	Status               string                `json:"status"`
	TotalAmountMinor     string                `json:"total_amount_minor"`
	EstimatedCostMinor   string                `json:"estimated_cost_minor"`
	EstimatedProfitMinor string                `json:"estimated_profit_minor"`
	HasCost              bool                  `json:"has_cost"`
	CustomerFundedMinor  string                `json:"customer_funded_minor"`
	CostLines            []JobEstimateCostLine `json:"cost_lines"`
}

type JobCostBreakdown struct {
	SourceType string `json:"source_type"`
	TotalMinor string `json:"total_minor"`
	Count      int    `json:"count"`
}

type JobEstimateVsActual struct {
	EstimatedIncomeMinor string `json:"estimated_income_minor"`
	ActualIncomeMinor    string `json:"actual_income_minor"`
	EstimatedCostMinor   string `json:"estimated_cost_minor"`
	ActualCostMinor      string `json:"actual_cost_minor"`
	EstimatedProfitMinor string `json:"estimated_profit_minor"`
	ActualProfitMinor    string `json:"actual_profit_minor"`
}

type JobDepositView struct {
	db.JobDeposit
	AmountMinor  int64 `json:"amount_minor,string"`
	AppliedMinor int64 `json:"applied_minor,string"`
}

func toJobDepositView(d db.JobDeposit) JobDepositView {
	return JobDepositView{
		JobDeposit:   d,
		AmountMinor:  d.AmountMinor,
		AppliedMinor: d.AppliedMinor,
	}
}

type JobCostLinkView struct {
	db.JobCostLink
	AmountMinor int64 `json:"amount_minor,string"`
}

func toJobCostLinkView(c db.JobCostLink) JobCostLinkView {
	return JobCostLinkView{
		JobCostLink: c,
		AmountMinor: c.AmountMinor,
	}
}

type JobInvoiceView struct {
	db.Invoice
	SubtotalMinor    int64 `json:"subtotal_minor,string"`
	TaxAmountMinor   int64 `json:"tax_amount_minor,string"`
	TotalAmountMinor int64 `json:"total_amount_minor,string"`
	PaidAmountMinor  int64 `json:"paid_amount_minor,string"`
	DiscountMinor    int64 `json:"discount_minor,string"`
	DeliveryFeeMinor int64 `json:"delivery_fee_minor,string"`
}

func toJobInvoiceView(inv db.Invoice) JobInvoiceView {
	return JobInvoiceView{
		Invoice:          inv,
		SubtotalMinor:    inv.SubtotalMinor,
		TaxAmountMinor:   inv.TaxAmountMinor,
		TotalAmountMinor: inv.TotalAmountMinor,
		PaidAmountMinor:  inv.PaidAmountMinor,
		DiscountMinor:    inv.DiscountMinor,
		DeliveryFeeMinor: inv.DeliveryFeeMinor,
	}
}

type JobInvoiceItemView struct {
	db.InvoiceItem
	UnitPriceMinor int64   `json:"unit_price_minor,string"`
	AmountMinor    int64   `json:"amount_minor,string"`
	DiscountMinor  int64   `json:"discount_minor,string"`
	CostMinor      *string `json:"cost_minor"`
}

type JobInvoiceTaxLineView struct {
	db.InvoiceTaxLine
	AmountMinor int64 `json:"amount_minor,string"`
}

type JobPaymentView struct {
	db.Payment
	TotalAmountMinor int64 `json:"total_amount_minor,string"`
}

type JobPaymentLegView struct {
	db.PaymentLeg
	AmountMinor int64 `json:"amount_minor,string"`
}

type JobPaymentAllocationView struct {
	db.PaymentAllocation
	AmountMinor int64 `json:"amount_minor,string"`
}

type JobLedgerLineView struct {
	db.LedgerLine
	DebitMinor  int64 `json:"debit_minor,string"`
	CreditMinor int64 `json:"credit_minor,string"`
}

type JobPaymentDetailView struct {
	Payment     JobPaymentView             `json:"payment"`
	Legs        []JobPaymentLegView        `json:"payment_legs"`
	Allocations []JobPaymentAllocationView `json:"allocations,omitempty"`
	Ledger      *db.LedgerEntry            `json:"ledger_entry,omitempty"`
	Lines       []JobLedgerLineView        `json:"ledger_lines,omitempty"`
}

type JobInvoiceDetailView struct {
	Invoice  JobInvoiceView           `json:"invoice"`
	Items    []JobInvoiceItemView     `json:"items"`
	TaxLines []JobInvoiceTaxLineView  `json:"tax_lines,omitempty"`
	Payments []JobPaymentDetailView   `json:"payments,omitempty"`
	Summary  DocumentFinancialSummary `json:"summary"`
}

func toJobInvoiceDetailView(d InvoiceDetail) JobInvoiceDetailView {
	items := make([]JobInvoiceItemView, 0, len(d.Items))
	for _, it := range d.Items {
		var costMinor *string
		if it.CostMinor.Valid {
			s := strconv.FormatInt(it.CostMinor.Int64, 10)
			costMinor = &s
		}
		items = append(items, JobInvoiceItemView{
			InvoiceItem:    it,
			UnitPriceMinor: it.UnitPriceMinor,
			AmountMinor:    it.AmountMinor,
			DiscountMinor:  it.DiscountMinor,
			CostMinor:      costMinor,
		})
	}
	var taxLines []JobInvoiceTaxLineView
	if len(d.TaxLines) > 0 {
		taxLines = make([]JobInvoiceTaxLineView, 0, len(d.TaxLines))
		for _, tl := range d.TaxLines {
			taxLines = append(taxLines, JobInvoiceTaxLineView{
				InvoiceTaxLine: tl,
				AmountMinor:    tl.AmountMinor,
			})
		}
	}
	var payments []JobPaymentDetailView
	if len(d.Payments) > 0 {
		payments = make([]JobPaymentDetailView, 0, len(d.Payments))
		for _, p := range d.Payments {
			legs := make([]JobPaymentLegView, 0, len(p.Legs))
			for _, leg := range p.Legs {
				legs = append(legs, JobPaymentLegView{
					PaymentLeg:  leg,
					AmountMinor: leg.AmountMinor,
				})
			}
			var allocs []JobPaymentAllocationView
			if len(p.Allocations) > 0 {
				allocs = make([]JobPaymentAllocationView, 0, len(p.Allocations))
				for _, al := range p.Allocations {
					allocs = append(allocs, JobPaymentAllocationView{
						PaymentAllocation: al,
						AmountMinor:       al.AmountMinor,
					})
				}
			}
			var lines []JobLedgerLineView
			if len(p.Lines) > 0 {
				lines = make([]JobLedgerLineView, 0, len(p.Lines))
				for _, ll := range p.Lines {
					lines = append(lines, JobLedgerLineView{
						LedgerLine:  ll,
						DebitMinor:  ll.DebitMinor,
						CreditMinor: ll.CreditMinor,
					})
				}
			}
			payments = append(payments, JobPaymentDetailView{
				Payment: JobPaymentView{
					Payment:          p.Payment,
					TotalAmountMinor: p.Payment.TotalAmountMinor,
				},
				Legs:        legs,
				Allocations: allocs,
				Ledger:      p.Ledger,
				Lines:       lines,
			})
		}
	}
	return JobInvoiceDetailView{
		Invoice:  toJobInvoiceView(d.Invoice),
		Items:    items,
		TaxLines: taxLines,
		Payments: payments,
		Summary:  d.Summary,
	}
}

type JobDetail struct {
	Job                   db.ServiceJob        `json:"job"`
	Quote                 *JobQuoteSummary     `json:"quote,omitempty"`
	Deposits              []JobDepositView     `json:"deposits"`
	DepositsReceivedMinor string               `json:"deposits_received_minor"`
	DepositsAppliedMinor  string               `json:"deposits_applied_minor"`
	DepositsLeftMinor     string               `json:"deposits_left_minor"`
	Invoices              []JobInvoiceView     `json:"invoices"`
	InvoicedTotalMinor    string               `json:"invoiced_total_minor"`
	InvoicedIncomeMinor   string               `json:"invoiced_income_minor"`
	InvoicedPaidMinor     string               `json:"invoiced_paid_minor"`
	Costs                 []JobCostLinkView    `json:"costs"`
	CostsTotalMinor       string               `json:"costs_total_minor"`
	CostsBySource         []JobCostBreakdown   `json:"costs_by_source"`
	ProfitMinor           string               `json:"profit_minor"`
	EstimateVsActual      *JobEstimateVsActual `json:"estimate_vs_actual,omitempty"`
}

func validateDocumentJob(ctx context.Context, q *db.Queries, workspaceID, jobID int64, customerID pgtype.Int8) error {
	job, err := q.GetServiceJobByID(ctx, db.GetServiceJobByIDParams{WorkspaceID: workspaceID, ID: jobID})
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if job.CustomerID.Valid && (!customerID.Valid || customerID.Int64 != job.CustomerID.Int64) {
		return errors.New("Choose the job's customer")
	}
	return nil
}

func normalizeJobStatus(raw string) (string, error) {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" {
		return "open", nil
	}
	switch s {
	case "open", "in_progress", "on_hold", "completed", "cancelled":
		return s, nil
	default:
		return "", ErrInvalidJobStatus
	}
}

func parseOptionalDate(raw string) (pgtype.Date, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return pgtype.Date{Valid: false}, nil
	}
	t, err := time.Parse("2006-01-02", trimmed)
	if err != nil {
		return pgtype.Date{}, fmt.Errorf("invalid date %q: %w", raw, err)
	}
	return pgtype.Date{Time: t, Valid: true}, nil
}

func (s *Service) CreateJob(ctx context.Context, workspaceID, userID int64, in CreateJobInput) (JobDetail, error) {
	idempKey := strings.TrimSpace(in.IdempotencyKey)
	if idempKey != "" {
		existing, err := s.queries.GetServiceJobByIdempotency(ctx, db.GetServiceJobByIdempotencyParams{
			WorkspaceID:    workspaceID,
			IdempotencyKey: pgtype.Text{String: idempKey, Valid: true},
		})
		if err == nil {
			return s.GetServiceJob(ctx, workspaceID, existing.ID)
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return JobDetail{}, err
		}
	}

	title := strings.TrimSpace(in.Title)
	if title == "" {
		return JobDetail{}, errors.New("job title is required")
	}
	status, err := normalizeJobStatus(in.Status)
	if err != nil {
		return JobDetail{}, err
	}
	startDate, err := parseOptionalDate(in.StartDate)
	if err != nil {
		return JobDetail{}, err
	}
	dueDate, err := parseOptionalDate(in.DueDate)
	if err != nil {
		return JobDetail{}, err
	}

	var custID pgtype.Int8
	custName := strings.TrimSpace(in.CustomerName)
	if in.CustomerID > 0 {
		party, err := s.queries.GetCounterpartyByID(ctx, db.GetCounterpartyByIDParams{
			ID:          in.CustomerID,
			WorkspaceID: workspaceID,
		})
		if err != nil {
			return JobDetail{}, ErrForbiddenParty
		}
		custID = pgtype.Int8{Int64: party.ID, Valid: true}
		if custName == "" {
			custName = party.Name
		}
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return JobDetail{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	var estID pgtype.Int8
	if in.EstimateID > 0 {
		est, err := qtx.GetJobEstimateForUpdate(ctx, db.GetJobEstimateForUpdateParams{
			ID:          in.EstimateID,
			WorkspaceID: workspaceID,
		})
		if err != nil {
			return JobDetail{}, ErrNotFound
		}
		if est.JobID.Valid {
			if err := tx.Rollback(ctx); err != nil {
				return JobDetail{}, err
			}
			return s.GetServiceJob(ctx, workspaceID, est.JobID.Int64)
		}
		if custID.Valid && est.CustomerID.Valid && custID.Int64 != est.CustomerID.Int64 {
			return JobDetail{}, errors.New("Choose a quotation for this customer")
		}
		estID = pgtype.Int8{Int64: est.ID, Valid: true}
		if !custID.Valid && est.CustomerID.Valid {
			custID = est.CustomerID
		}
		if custName == "" {
			custName = est.CustomerName
		}
	}

	seq, err := qtx.NextServiceJobNumber(ctx, workspaceID)
	if err != nil {
		return JobDetail{}, fmt.Errorf("next job number: %w", err)
	}
	jobNumber := fmt.Sprintf("JOB-%04d", seq)

	job, err := qtx.CreateServiceJob(ctx, db.CreateServiceJobParams{
		WorkspaceID:     workspaceID,
		JobNumber:       jobNumber,
		Title:           title,
		CustomerID:      custID,
		CustomerName:    custName,
		Status:          status,
		StartDate:       startDate,
		DueDate:         dueDate,
		Notes:           optionalPgText(in.Notes),
		EstimateID:      estID,
		IdempotencyKey:  pgtype.Text{String: idempKey, Valid: idempKey != ""},
		CreatedByUserID: pgtype.Int8{Int64: userID, Valid: userID > 0},
	})
	if err != nil {
		return JobDetail{}, fmt.Errorf("create service job: %w", err)
	}

	if estID.Valid {
		if _, err := qtx.SetEstimateJobID(ctx, db.SetEstimateJobIDParams{
			ID:          estID.Int64,
			WorkspaceID: workspaceID,
			JobID:       pgtype.Int8{Int64: job.ID, Valid: true},
		}); err != nil {
			return JobDetail{}, fmt.Errorf("link estimate to job: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return JobDetail{}, err
	}

	return s.GetServiceJob(ctx, workspaceID, job.ID)
}

func (s *Service) StartJobFromEstimate(ctx context.Context, workspaceID, userID, estimateID int64, idempotencyKey string) (JobDetail, error) {
	est, err := s.queries.GetEstimateByID(ctx, db.GetEstimateByIDParams{
		ID:          estimateID,
		WorkspaceID: workspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return JobDetail{}, ErrNotFound
	} else if err != nil {
		return JobDetail{}, err
	}
	if est.JobID.Valid {
		return s.GetServiceJob(ctx, workspaceID, est.JobID.Int64)
	}
	if est.Status != "accepted" {
		return JobDetail{}, errors.New("Accept the quotation before starting a job")
	}

	title := strings.TrimSpace(est.CustomerName)
	if title != "" {
		title = fmt.Sprintf("%s (%s)", title, est.EstimateNumber)
	} else {
		title = "Job for " + est.EstimateNumber
	}
	var custID int64
	if est.CustomerID.Valid {
		custID = est.CustomerID.Int64
	}
	return s.CreateJob(ctx, workspaceID, userID, CreateJobInput{
		Title:          title,
		CustomerID:     custID,
		CustomerName:   est.CustomerName,
		Status:         "in_progress",
		StartDate:      time.Now().UTC().Format("2006-01-02"),
		Notes:          est.Notes.String,
		EstimateID:     est.ID,
		IdempotencyKey: idempotencyKey,
	})
}

func (s *Service) ListJobs(ctx context.Context, workspaceID int64, status, search string, customerID, beforeID int64, limit int32) ([]db.ServiceJob, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	var statusParam pgtype.Text
	if st := strings.TrimSpace(status); st != "" {
		norm, err := normalizeJobStatus(st)
		if err != nil {
			return nil, err
		}
		statusParam = pgtype.Text{String: norm, Valid: true}
	}
	return s.queries.ListServiceJobs(ctx, db.ListServiceJobsParams{
		WorkspaceID: workspaceID,
		Limit:       limit,
		Status:      statusParam,
		CustomerID:  pgtype.Int8{Int64: customerID, Valid: customerID > 0},
		BeforeID:    pgtype.Int8{Int64: beforeID, Valid: beforeID > 0},
		Search:      optionalPgText(search),
	})
}

func (s *Service) UpdateJob(ctx context.Context, workspaceID, jobID int64, in UpdateJobInput) (JobDetail, error) {
	orig, err := s.queries.GetServiceJobByID(ctx, db.GetServiceJobByIDParams{
		ID:          jobID,
		WorkspaceID: workspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return JobDetail{}, ErrNotFound
	} else if err != nil {
		return JobDetail{}, err
	}

	title := orig.Title
	if strings.TrimSpace(in.Title) != "" {
		title = strings.TrimSpace(in.Title)
	}
	status := orig.Status
	if strings.TrimSpace(in.Status) != "" {
		norm, err := normalizeJobStatus(in.Status)
		if err != nil {
			return JobDetail{}, err
		}
		status = norm
	}
	custID := orig.CustomerID
	custName := orig.CustomerName
	if in.CustomerID > 0 {
		party, err := s.queries.GetCounterpartyByID(ctx, db.GetCounterpartyByIDParams{
			ID:          in.CustomerID,
			WorkspaceID: workspaceID,
		})
		if err != nil {
			return JobDetail{}, ErrForbiddenParty
		}
		custID = pgtype.Int8{Int64: party.ID, Valid: true}
		custName = party.Name
	}
	if strings.TrimSpace(in.CustomerName) != "" {
		custName = strings.TrimSpace(in.CustomerName)
	}

	startDate := orig.StartDate
	if in.StartDate != "" {
		parsed, err := parseOptionalDate(in.StartDate)
		if err != nil {
			return JobDetail{}, err
		}
		startDate = parsed
	}
	dueDate := orig.DueDate
	if in.DueDate != "" {
		parsed, err := parseOptionalDate(in.DueDate)
		if err != nil {
			return JobDetail{}, err
		}
		dueDate = parsed
	}
	notes := orig.Notes
	if in.Notes != "" {
		notes = pgtype.Text{String: in.Notes, Valid: true}
	}

	if _, err := s.queries.UpdateServiceJob(ctx, db.UpdateServiceJobParams{
		ID:           jobID,
		WorkspaceID:  workspaceID,
		Title:        title,
		CustomerID:   custID,
		CustomerName: custName,
		Status:       status,
		StartDate:    startDate,
		DueDate:      dueDate,
		Notes:        notes,
	}); err != nil {
		return JobDetail{}, err
	}
	return s.GetServiceJob(ctx, workspaceID, jobID)
}

func (s *Service) GetServiceJob(ctx context.Context, workspaceID, jobID int64) (JobDetail, error) {
	job, err := s.queries.GetServiceJobByID(ctx, db.GetServiceJobByIDParams{
		ID:          jobID,
		WorkspaceID: workspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return JobDetail{}, ErrNotFound
	} else if err != nil {
		return JobDetail{}, err
	}

	deposits, err := s.queries.ListJobDepositsByJobID(ctx, db.ListJobDepositsByJobIDParams{
		WorkspaceID: workspaceID,
		JobID:       job.ID,
	})
	if err != nil {
		return JobDetail{}, err
	}
	var depositsReceived, depositsApplied int64
	for _, d := range deposits {
		depositsReceived += d.AmountMinor
		depositsApplied += d.AppliedMinor
	}
	depositsLeft := depositsReceived - depositsApplied

	invoices, err := s.queries.ListInvoicesByJobID(ctx, db.ListInvoicesByJobIDParams{
		WorkspaceID: workspaceID,
		JobID:       pgtype.Int8{Int64: job.ID, Valid: true},
	})
	if err != nil {
		return JobDetail{}, err
	}
	var invoicedTotal, invoicedIncome, invoicedPaid int64
	for _, inv := range invoices {
		if inv.Status == "voided" || inv.Status == "draft" || inv.DocumentKind == "proforma" {
			continue
		}
		invoicedTotal += inv.TotalAmountMinor
		invoicedPaid += inv.PaidAmountMinor
		items, itemErr := s.queries.ListInvoiceItemsByInvoiceID(ctx, db.ListInvoiceItemsByInvoiceIDParams{
			InvoiceID:   inv.ID,
			WorkspaceID: workspaceID,
		})
		if itemErr == nil {
			custFunded := SumCustomerFundedInvoiceItems(items)
			invIncome := inv.SubtotalMinor - custFunded
			if invIncome < 0 {
				invIncome = 0
			}
			invoicedIncome += invIncome
		} else {
			invoicedIncome += inv.SubtotalMinor
		}
	}

	costs, err := s.queries.ListJobCostLinksByJobID(ctx, db.ListJobCostLinksByJobIDParams{
		WorkspaceID: workspaceID,
		JobID:       job.ID,
	})
	if err != nil {
		return JobDetail{}, err
	}
	postedCosts, err := s.queries.GetPostedJobCostTotals(ctx, db.GetPostedJobCostTotalsParams{WorkspaceID: workspaceID, JobID: job.ID})
	if err != nil {
		return JobDetail{}, err
	}
	var costsTotal int64
	costsBySource := make([]JobCostBreakdown, 0, len(postedCosts))
	for _, cost := range postedCosts {
		costsTotal += cost.TotalMinor
		costsBySource = append(costsBySource, JobCostBreakdown{SourceType: cost.SourceType, TotalMinor: strconv.FormatInt(cost.TotalMinor, 10), Count: int(cost.Count)})
	}
	profitMinor := invoicedIncome - costsTotal

	var quoteSummary *JobQuoteSummary
	var estVsActual *JobEstimateVsActual
	if job.EstimateID.Valid {
		if estDetail, eErr := s.GetEstimate(ctx, workspaceID, job.EstimateID.Int64); eErr == nil {
			quoteSummary = &JobQuoteSummary{
				ID:                   estDetail.Estimate.ID,
				EstimateNumber:       estDetail.Estimate.EstimateNumber,
				Status:               estDetail.Estimate.Status,
				TotalAmountMinor:     strconv.FormatInt(estDetail.Estimate.TotalAmountMinor, 10),
				EstimatedCostMinor:   estDetail.Summary.EstimatedCostMinor,
				EstimatedProfitMinor: estDetail.Summary.EstimatedProfitMinor,
				HasCost:              estDetail.Summary.HasCost,
				CustomerFundedMinor:  estDetail.Summary.CustomerFundedMinor,
				CostLines:            jobEstimateCostLines(estDetail.Items),
			}
			custFundedEst, _ := strconv.ParseInt(estDetail.Summary.CustomerFundedMinor, 10, 64)
			estIncome := estDetail.Estimate.SubtotalMinor - custFundedEst
			if estIncome < 0 {
				estIncome = 0
			}
			estVsActual = &JobEstimateVsActual{
				EstimatedIncomeMinor: strconv.FormatInt(estIncome, 10),
				ActualIncomeMinor:    strconv.FormatInt(invoicedIncome, 10),
				EstimatedCostMinor:   estDetail.Summary.EstimatedCostMinor,
				ActualCostMinor:      strconv.FormatInt(costsTotal, 10),
				EstimatedProfitMinor: estDetail.Summary.EstimatedProfitMinor,
				ActualProfitMinor:    strconv.FormatInt(profitMinor, 10),
			}
		}
	}

	depositViews := make([]JobDepositView, 0, len(deposits))
	for _, d := range deposits {
		depositViews = append(depositViews, toJobDepositView(d))
	}
	invoiceViews := make([]JobInvoiceView, 0, len(invoices))
	for _, inv := range invoices {
		invoiceViews = append(invoiceViews, toJobInvoiceView(inv))
	}
	costViews := make([]JobCostLinkView, 0, len(costs))
	for _, c := range costs {
		costViews = append(costViews, toJobCostLinkView(c))
	}

	return JobDetail{
		Job:                   job,
		Quote:                 quoteSummary,
		Deposits:              depositViews,
		DepositsReceivedMinor: strconv.FormatInt(depositsReceived, 10),
		DepositsAppliedMinor:  strconv.FormatInt(depositsApplied, 10),
		DepositsLeftMinor:     strconv.FormatInt(depositsLeft, 10),
		Invoices:              invoiceViews,
		InvoicedTotalMinor:    strconv.FormatInt(invoicedTotal, 10),
		InvoicedIncomeMinor:   strconv.FormatInt(invoicedIncome, 10),
		InvoicedPaidMinor:     strconv.FormatInt(invoicedPaid, 10),
		Costs:                 costViews,
		CostsTotalMinor:       strconv.FormatInt(costsTotal, 10),
		CostsBySource:         costsBySource,
		ProfitMinor:           strconv.FormatInt(profitMinor, 10),
		EstimateVsActual:      estVsActual,
	}, nil
}

func (s *Service) RecordJobDeposit(ctx context.Context, workspaceID, userID, jobID int64, in RecordJobDepositInput) (JobDepositView, error) {
	idempKey := strings.TrimSpace(in.IdempotencyKey)
	if idempKey != "" {
		existing, err := s.queries.GetJobDepositByIdempotency(ctx, db.GetJobDepositByIdempotencyParams{
			WorkspaceID:    workspaceID,
			IdempotencyKey: pgtype.Text{String: idempKey, Valid: true},
		})
		if err == nil {
			return toJobDepositView(existing), nil
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return JobDepositView{}, err
		}
	}

	job, err := s.queries.GetServiceJobByID(ctx, db.GetServiceJobByIDParams{
		ID:          jobID,
		WorkspaceID: workspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return JobDepositView{}, ErrNotFound
	} else if err != nil {
		return JobDepositView{}, err
	}

	acc, err := s.queries.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{
		ID:          in.MoneyAccountID,
		WorkspaceID: workspaceID,
	})
	if err != nil {
		return JobDepositView{}, errors.New("money account not found in workspace")
	}

	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = acc.Currency
	}
	exponent := CurrencyExponent(currency)

	amountMinor := in.AmountMinor
	if amountMinor == 0 && strings.TrimSpace(in.Amount) != "" {
		parsed, err := ParseMajorToMinor(in.Amount, exponent)
		if err != nil {
			return JobDepositView{}, fmt.Errorf("invalid deposit amount: %w", err)
		}
		amountMinor = parsed
	}
	if amountMinor <= 0 {
		return JobDepositView{}, errors.New("deposit amount must be greater than zero")
	}

	depDate, err := time.Parse("2006-01-02", strings.TrimSpace(in.DepositDate))
	if err != nil {
		return JobDepositView{}, fmt.Errorf("invalid deposit_date: %w", err)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return JobDepositView{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	if _, err := qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
		ID:                  acc.ID,
		WorkspaceID:         workspaceID,
		CurrentBalanceMinor: amountMinor,
	}); err != nil {
		return JobDepositView{}, fmt.Errorf("update account balance for job deposit: %w", err)
	}

	entry, err := qtx.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
		WorkspaceID:      workspaceID,
		SourceType:       "job_deposit",
		SourceID:         job.ID,
		EntryDate:        pgtype.Date{Time: depDate, Valid: true},
		Currency:         currency,
		CurrencyExponent: int32(exponent),
		Description:      pgtype.Text{String: fmt.Sprintf("Customer deposit for %s (%s)", job.JobNumber, job.Title), Valid: true},
	})
	if err != nil {
		return JobDepositView{}, fmt.Errorf("create job deposit ledger entry: %w", err)
	}

	// Debit money account (Asset), Credit Customer deposits (Liability) — NOT revenue!
	if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
		LedgerEntryID: entry.ID,
		WorkspaceID:   workspaceID,
		AccountID:     pgtype.Int8{Int64: acc.ID, Valid: true},
		AccountClass:  "asset",
		DebitMinor:    amountMinor,
		CreditMinor:   0,
		Description:   pgtype.Text{String: "Deposit received into " + acc.Name, Valid: true},
	}); err != nil {
		return JobDepositView{}, err
	}
	if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
		LedgerEntryID: entry.ID,
		WorkspaceID:   workspaceID,
		AccountID:     pgtype.Int8{Valid: false},
		AccountClass:  "liability",
		DebitMinor:    0,
		CreditMinor:   amountMinor,
		Description:   pgtype.Text{String: "Customer deposits", Valid: true},
	}); err != nil {
		return JobDepositView{}, err
	}

	dep, err := qtx.CreateJobDeposit(ctx, db.CreateJobDepositParams{
		WorkspaceID:      workspaceID,
		JobID:            job.ID,
		AmountMinor:      amountMinor,
		Currency:         currency,
		CurrencyExponent: int16(exponent),
		DepositDate:      pgtype.Date{Time: depDate, Valid: true},
		MoneyAccountID:   acc.ID,
		PaymentID:        pgtype.Int8{Valid: false},
		LedgerEntryID:    pgtype.Int8{Int64: entry.ID, Valid: true},
		Notes:            optionalPgText(in.Notes),
		IdempotencyKey:   pgtype.Text{String: idempKey, Valid: idempKey != ""},
		CreatedByUserID:  pgtype.Int8{Int64: userID, Valid: userID > 0},
	})
	if err != nil {
		return JobDepositView{}, fmt.Errorf("create job deposit: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return JobDepositView{}, err
	}
	return toJobDepositView(dep), nil
}

func (s *Service) ApplyJobDepositToInvoice(ctx context.Context, workspaceID, userID, invoiceID int64, in ApplyJobDepositInput) (InvoiceDetail, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return InvoiceDetail{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)

	inv, err := qtx.GetInvoiceByIDForUpdate(ctx, db.GetInvoiceByIDForUpdateParams{
		ID:          invoiceID,
		WorkspaceID: workspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return InvoiceDetail{}, ErrNotFound
	} else if err != nil {
		return InvoiceDetail{}, err
	}
	if inv.Status == "draft" || inv.Status == "voided" || inv.DocumentKind == "proforma" {
		return InvoiceDetail{}, ErrCannotApplyToDraftOrVoid
	}

	dep, err := qtx.GetJobDepositByIDForUpdate(ctx, db.GetJobDepositByIDForUpdateParams{
		ID:          in.JobDepositID,
		WorkspaceID: workspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return InvoiceDetail{}, ErrNotFound
	} else if err != nil {
		return InvoiceDetail{}, err
	}

	amountMinor := in.AmountMinor
	if amountMinor == 0 && strings.TrimSpace(in.Amount) != "" {
		parsed, err := ParseMajorToMinor(in.Amount, int(inv.CurrencyExponent))
		if err != nil {
			return InvoiceDetail{}, fmt.Errorf("invalid apply amount: %w", err)
		}
		amountMinor = parsed
	}
	if amountMinor <= 0 {
		return InvoiceDetail{}, errors.New("amount must be greater than zero")
	}

	remainingDeposit := dep.AmountMinor - dep.AppliedMinor
	if amountMinor > remainingDeposit {
		return InvoiceDetail{}, ErrDepositExceedsRemaining
	}
	remainingInvoice := inv.TotalAmountMinor - inv.PaidAmountMinor
	if amountMinor > remainingInvoice {
		return InvoiceDetail{}, ErrDepositExceedsInvoiceDue
	}

	appliedDate := time.Now().UTC()
	if strings.TrimSpace(in.AppliedDate) != "" {
		parsed, err := time.Parse("2006-01-02", strings.TrimSpace(in.AppliedDate))
		if err != nil {
			return InvoiceDetail{}, fmt.Errorf("invalid applied_date: %w", err)
		}
		appliedDate = parsed
	}

	entry, err := qtx.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
		WorkspaceID:      workspaceID,
		SourceType:       "job_deposit_application",
		SourceID:         inv.ID,
		EntryDate:        pgtype.Date{Time: appliedDate, Valid: true},
		Currency:         inv.Currency,
		CurrencyExponent: inv.CurrencyExponent,
		Description:      pgtype.Text{String: fmt.Sprintf("Apply customer deposit to invoice #%s", inv.InvoiceNumber), Valid: true},
	})
	if err != nil {
		return InvoiceDetail{}, fmt.Errorf("create deposit application ledger entry: %w", err)
	}

	// Debit Customer deposits (Liability), Credit Accounts Receivable (Asset)
	if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
		LedgerEntryID: entry.ID,
		WorkspaceID:   workspaceID,
		AccountID:     pgtype.Int8{Valid: false},
		AccountClass:  "liability",
		DebitMinor:    amountMinor,
		CreditMinor:   0,
		Description:   pgtype.Text{String: "Customer deposits applied", Valid: true},
	}); err != nil {
		return InvoiceDetail{}, err
	}
	if _, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
		LedgerEntryID: entry.ID,
		WorkspaceID:   workspaceID,
		AccountID:     pgtype.Int8{Valid: false},
		AccountClass:  "asset",
		DebitMinor:    0,
		CreditMinor:   amountMinor,
		Description:   pgtype.Text{String: "Accounts Receivable: " + inv.CustomerName, Valid: true},
	}); err != nil {
		return InvoiceDetail{}, err
	}

	if _, err := qtx.IncrementJobDepositApplied(ctx, db.IncrementJobDepositAppliedParams{
		ID:           dep.ID,
		WorkspaceID:  workspaceID,
		AppliedMinor: amountMinor,
	}); err != nil {
		return InvoiceDetail{}, ErrDepositExceedsRemaining
	}

	if _, err := qtx.UpdateInvoicePaidAmount(ctx, db.UpdateInvoicePaidAmountParams{
		ID:              inv.ID,
		WorkspaceID:     workspaceID,
		PaidAmountMinor: amountMinor,
	}); err != nil {
		return InvoiceDetail{}, fmt.Errorf("update invoice paid amount: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return InvoiceDetail{}, err
	}
	return s.GetInvoice(ctx, workspaceID, inv.ID)
}

func (s *Service) LinkJobCost(ctx context.Context, workspaceID, userID, jobID int64, in LinkJobCostInput) (JobCostLinkView, error) {
	if _, err := s.queries.GetServiceJobByID(ctx, db.GetServiceJobByIDParams{
		ID:          jobID,
		WorkspaceID: workspaceID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return JobCostLinkView{}, ErrNotFound
		}
		return JobCostLinkView{}, err
	}

	sourceType := strings.ToLower(strings.TrimSpace(in.SourceType))
	var amountMinor int64
	var lookupErr error
	switch sourceType {
	case "purchase":
		lookupErr = s.pool.QueryRow(ctx,
			`SELECT total_amount_minor FROM purchases WHERE id = $1 AND workspace_id = $2 AND status <> 'voided'`,
			in.SourceID, workspaceID,
		).Scan(&amountMinor)
	case "money_transaction":
		lookupErr = s.pool.QueryRow(ctx,
			`SELECT amount_minor FROM money_transactions WHERE id = $1 AND workspace_id = $2 AND direction = 'money_out' AND status = 'posted' AND NOT is_void`,
			in.SourceID, workspaceID,
		).Scan(&amountMinor)
	case "contractor_payout":
		lookupErr = s.pool.QueryRow(ctx,
			`SELECT gross_minor FROM contractor_payouts WHERE id = $1 AND workspace_id = $2 AND status <> 'voided'`,
			in.SourceID, workspaceID,
		).Scan(&amountMinor)
	case "supplier_bill":
		lookupErr = s.pool.QueryRow(ctx,
			`SELECT total_minor FROM supplier_bills WHERE id = $1 AND workspace_id = $2 AND status NOT IN ('voided','reversed')`,
			in.SourceID, workspaceID,
		).Scan(&amountMinor)
	default:
		return JobCostLinkView{}, fmt.Errorf("unsupported source_type %q", in.SourceType)
	}
	if errors.Is(lookupErr, pgx.ErrNoRows) {
		return JobCostLinkView{}, ErrNotFound
	} else if lookupErr != nil {
		return JobCostLinkView{}, lookupErr
	}

	link, err := s.queries.CreateJobCostLink(ctx, db.CreateJobCostLinkParams{
		WorkspaceID:    workspaceID,
		JobID:          jobID,
		SourceType:     sourceType,
		SourceID:       in.SourceID,
		AmountMinor:    amountMinor,
		LinkedByUserID: pgtype.Int8{Int64: userID, Valid: userID > 0},
	})
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			existing, lookupErr := s.queries.GetJobCostLinkBySource(ctx, db.GetJobCostLinkBySourceParams{WorkspaceID: workspaceID, SourceType: sourceType, SourceID: in.SourceID})
			if lookupErr != nil {
				return JobCostLinkView{}, lookupErr
			}
			if existing.JobID == jobID {
				return toJobCostLinkView(existing), nil
			}
			return JobCostLinkView{}, ErrCostAlreadyLinked
		}
		return JobCostLinkView{}, err
	}
	return toJobCostLinkView(link), nil
}

func (s *Service) UnlinkJobCost(ctx context.Context, workspaceID, jobID, linkID int64) error {
	affected, err := s.queries.DeleteJobCostLink(ctx, db.DeleteJobCostLinkParams{
		ID:          linkID,
		JobID:       jobID,
		WorkspaceID: workspaceID,
	})
	if err != nil {
		return err
	}
	if affected == 0 {
		return ErrNotFound
	}
	return nil
}
