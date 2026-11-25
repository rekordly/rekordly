package finance

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
	"github.com/shopspring/decimal"
)

// MoneyTransactionItemInput is a single non-stock itemized row on an Expense or Income record
// (e.g. "3 x Yam @ 2500", "2 x Printer paper @ 6000", "2 x Logo design @ 50000").
type MoneyTransactionItemInput struct {
	ItemName      string `json:"item_name"`
	Quantity      string `json:"quantity"`        // decimal string, defaults to "1"
	UnitRateMajor string `json:"unit_rate"`       // major decimal string, e.g. "2500.00"
	UnitRateMinor int64  `json:"unit_rate_minor"` // optional minor integer fallback
}

// MoneyTransactionItemDTO serializes all monetary fields as decimal strings (AGENT_RULES.md §2.1).
type MoneyTransactionItemDTO struct {
	ID             int64  `json:"id"`
	Position       int32  `json:"position"`
	ItemName       string `json:"item_name"`
	Quantity       string `json:"quantity"`
	UnitRateMinor  string `json:"unit_rate_minor"`
	LineTotalMinor string `json:"line_total_minor"`
}

type normalizedTransactionItem struct {
	Position       int32
	ItemName       string
	Quantity       decimal.Decimal
	QuantityText   string
	UnitRateMinor  int64
	LineTotalMinor int64
}

func normalizeTransactionItems(inputs []MoneyTransactionItemInput, exponent int) ([]normalizedTransactionItem, int64, error) {
	if len(inputs) == 0 {
		return nil, 0, nil
	}
	if len(inputs) > 100 {
		return nil, 0, errors.New("maximum of 100 items per transaction")
	}

	out := make([]normalizedTransactionItem, 0, len(inputs))
	var grandTotal int64

	for idx, raw := range inputs {
		name := strings.TrimSpace(raw.ItemName)
		if name == "" {
			return nil, 0, fmt.Errorf("item %d: item name is required", idx+1)
		}
		qtyStr := strings.TrimSpace(raw.Quantity)
		if qtyStr == "" {
			qtyStr = "1"
		}
		qtyRat, ok := new(big.Rat).SetString(qtyStr)
		if !ok || qtyRat.Sign() <= 0 {
			return nil, 0, fmt.Errorf("item %d: quantity must be greater than zero", idx+1)
		}
		qtyDec, err := decimal.NewFromString(qtyStr)
		if err != nil || !qtyDec.IsPositive() {
			return nil, 0, fmt.Errorf("item %d: invalid quantity format", idx+1)
		}

		rateMinor := raw.UnitRateMinor
		if strings.TrimSpace(raw.UnitRateMajor) != "" {
			parsed, err := ParseMajorToMinor(strings.TrimSpace(raw.UnitRateMajor), exponent)
			if err != nil {
				return nil, 0, fmt.Errorf("item %d: invalid unit rate: %w", idx+1, err)
			}
			rateMinor = parsed
		}
		if rateMinor < 0 {
			return nil, 0, fmt.Errorf("item %d: unit rate cannot be negative", idx+1)
		}

		// Exact rational multiplication with half-away-from-zero rounding to minor units.
		totalRat := new(big.Rat).Mul(qtyRat, new(big.Rat).SetInt64(rateMinor))
		lineTotal := roundRatToInt64(totalRat)
		grandTotal += lineTotal

		out = append(out, normalizedTransactionItem{
			Position:       int32(idx),
			ItemName:       name,
			Quantity:       qtyDec,
			QuantityText:   qtyStr,
			UnitRateMinor:  rateMinor,
			LineTotalMinor: lineTotal,
		})
	}
	return out, grandTotal, nil
}

func roundRatToInt64(r *big.Rat) int64 {
	if r == nil || r.Sign() == 0 {
		return 0
	}
	half := big.NewRat(1, 2)
	var adj *big.Rat
	if r.Sign() > 0 {
		adj = new(big.Rat).Add(r, half)
	} else {
		adj = new(big.Rat).Sub(r, half)
	}
	q := new(big.Int).Quo(adj.Num(), adj.Denom())
	return q.Int64()
}

func formatDecimalTrim(d decimal.Decimal) string {
	s := d.String()
	if strings.Contains(s, ".") {
		s = strings.TrimRight(s, "0")
		s = strings.TrimRight(s, ".")
	}
	if s == "" {
		return "0"
	}
	return s
}

func toMoneyTransactionItemDTOs(rows []db.MoneyTransactionItem) []MoneyTransactionItemDTO {
	if len(rows) == 0 {
		return []MoneyTransactionItemDTO{}
	}
	out := make([]MoneyTransactionItemDTO, 0, len(rows))
	for _, r := range rows {
		out = append(out, MoneyTransactionItemDTO{
			ID:             r.ID,
			Position:       r.Position,
			ItemName:       r.ItemName,
			Quantity:       formatDecimalTrim(r.Quantity),
			UnitRateMinor:  strconv.FormatInt(r.UnitRateMinor, 10),
			LineTotalMinor: strconv.FormatInt(r.LineTotalMinor, 10),
		})
	}
	return out
}

// ---------------- Unified Expenses & Income Activity Feed ----------------

type MoneyActivityFilter struct {
	Direction  string `form:"direction"`   // money_out | money_in
	Source     string `form:"source"`      // all | other_expenses | stock_bills | payroll | subscriptions | sales | salary | gigs | other_income
	CategoryID int64  `form:"category_id"` // optional main or sub-category id
	Status     string `form:"status"`      // all | posted | paid | unpaid | partially_paid | draft | voided | reversed
	Search     string `form:"search"`
	Limit      int    `form:"limit"`
}

// MoneyActivityRow represents one unified expense or income entry across direct money records
// and dedicated workflows (Payroll, Contractors, Stock & Supplier Bills, Subscriptions, Sales, Salary, Gigs).
type MoneyActivityRow struct {
	RowKey           string `json:"row_key"`
	RecordType       string `json:"record_type"` // money_transaction | supplier_bill | purchase | pay_run | contractor_payout | sale
	RecordID         int64  `json:"record_id"`
	Direction        string `json:"direction"`    // money_out | money_in
	Source           string `json:"source"`       // other_expenses | stock_bills | payroll | subscriptions | sales | salary | gigs | other_income
	SourceLabel      string `json:"source_label"` // human-readable badge
	CategoryID       *int64 `json:"category_id,omitempty"`
	CategoryName     string `json:"category_name,omitempty"`
	Title            string `json:"title"`
	CounterpartyID   *int64 `json:"counterparty_id,omitempty"`
	CounterpartyName string `json:"counterparty_name,omitempty"`
	EffectiveDate    string `json:"effective_date"`
	Status           string `json:"status"`
	AmountMinor      string `json:"amount_minor"`
	PaidMinor        string `json:"paid_minor,omitempty"`
	BalanceMinor     string `json:"balance_minor,omitempty"`
	Currency         string `json:"currency"`
	CurrencyExponent int32  `json:"currency_exponent"`
	ItemCount        int    `json:"item_count"`
	Href             string `json:"href"`
}

func (s *Service) ListMoneyActivity(ctx context.Context, workspaceID int64, wsKind string, f MoneyActivityFilter) ([]MoneyActivityRow, error) {
	dir := strings.ToLower(strings.TrimSpace(f.Direction))
	if dir != "money_in" {
		dir = "money_out"
	}
	sourceFilter := strings.ToLower(strings.TrimSpace(f.Source))
	if sourceFilter == "" {
		sourceFilter = "all"
	}
	statusFilter := strings.ToLower(strings.TrimSpace(f.Status))
	if statusFilter == "" {
		statusFilter = "all"
	}
	searchLower := strings.ToLower(strings.TrimSpace(f.Search))
	limit := f.Limit
	if limit <= 0 || limit > 200 {
		limit = 100
	}

	// Build category lookup & descendant set when filtering by main category.
	cats, _ := s.queries.ListCategories(ctx, db.ListCategoriesParams{WorkspaceID: workspaceID})
	catNames := make(map[int64]string, len(cats))
	catParents := make(map[int64]int64, len(cats))
	catFilterSet := make(map[int64]bool)
	for _, c := range cats {
		catNames[c.ID] = c.Name
		if c.ParentID.Valid {
			catParents[c.ID] = c.ParentID.Int64
		}
	}
	if f.CategoryID > 0 {
		catFilterSet[f.CategoryID] = true
		for _, c := range cats {
			if c.ParentID.Valid && c.ParentID.Int64 == f.CategoryID {
				catFilterSet[c.ID] = true
			}
		}
	}

	catLabel := func(id int64) string {
		name := catNames[id]
		if pID, ok := catParents[id]; ok && catNames[pID] != "" {
			return catNames[pID] + " › " + name
		}
		return name
	}

	// Preload item counts for money_transactions in this workspace.
	itemCounts := make(map[int64]int)
	if rows, err := s.pool.Query(ctx, `SELECT money_transaction_id, COUNT(*)::int FROM money_transaction_items WHERE workspace_id = $1 GROUP BY money_transaction_id`, workspaceID); err == nil {
		for rows.Next() {
			var txID int64
			var cnt int
			if rows.Scan(&txID, &cnt) == nil {
				itemCounts[txID] = cnt
			}
		}
		rows.Close()
	}

	results := make([]MoneyActivityRow, 0, 64)

	matchesFilters := func(row MoneyActivityRow) bool {
		if sourceFilter != "all" && row.Source != sourceFilter {
			return false
		}
		if f.CategoryID > 0 {
			if row.CategoryID == nil || !catFilterSet[*row.CategoryID] {
				return false
			}
		}
		if statusFilter != "all" && strings.ToLower(row.Status) != statusFilter {
			return false
		}
		if searchLower != "" {
			hay := strings.ToLower(row.Title + " " + row.CounterpartyName + " " + row.CategoryName + " " + row.SourceLabel)
			if !strings.Contains(hay, searchLower) {
				return false
			}
		}
		return true
	}

	// 1. Direct money_transactions (including subscriptions, personal salary, personal gigs, AI expenses, etc.)
	txRows, err := s.queries.ListMoneyTransactions(ctx, db.ListMoneyTransactionsParams{
		WorkspaceID: workspaceID,
		Direction:   pgtype.Text{String: dir, Valid: true},
		Limit:       200,
	})
	if err != nil {
		return nil, err
	}
	for _, t := range txRows {
		src, srcLabel := classifyMoneyTransactionSource(dir, t, catNames, catParents)
		var cID *int64
		cName := ""
		if t.CategoryID.Valid {
			v := t.CategoryID.Int64
			cID = &v
			cName = catLabel(v)
		}
		purpose := strings.TrimSpace(t.Purpose)
		if purpose == "other" {
			purpose = ""
		}
		title := purpose
		if dir == "money_in" {
			if t.CounterpartyName.String != "" {
				title = t.CounterpartyName.String
			} else if title == "" {
				title = cName
			}
			if title == "" {
				title = "Income"
			}
		} else {
			if title == "" {
				title = cName
			}
			if title == "" {
				title = "Expense"
			}
		}
		href := fmt.Sprintf("/expenses/%d", t.ID)
		if dir == "money_in" {
			href = fmt.Sprintf("/income/%d", t.ID)
		}
		var cpID *int64
		if t.CounterpartyID.Valid {
			v := t.CounterpartyID.Int64
			cpID = &v
		}
		row := MoneyActivityRow{
			RowKey:           fmt.Sprintf("tx-%d", t.ID),
			RecordType:       "money_transaction",
			RecordID:         t.ID,
			Direction:        dir,
			Source:           src,
			SourceLabel:      srcLabel,
			CategoryID:       cID,
			CategoryName:     cName,
			Title:            title,
			CounterpartyID:   cpID,
			CounterpartyName: t.CounterpartyName.String,
			EffectiveDate:    t.EffectiveDate.Time.Format("2006-01-02"),
			Status:           t.Status,
			AmountMinor:      strconv.FormatInt(t.AmountMinor, 10),
			Currency:         strings.TrimSpace(t.Currency),
			CurrencyExponent: t.CurrencyExponent,
			ItemCount:        itemCounts[t.ID],
			Href:             href,
		}
		if matchesFilters(row) {
			results = append(results, row)
		}
	}

	// 2. Business dedicated workflows (only when not filtering by a specific money_transactions category_id)
	if wsKind == "business" && f.CategoryID == 0 {
		if dir == "money_out" {
			// 2a. Combined Stock & Supplier Bills (supplier_bills + purchases)
			if sourceFilter == "all" || sourceFilter == "stock_bills" {
				if rows, err := s.pool.Query(ctx, `
					SELECT b.id, COALESCE(NULLIF(b.supplier_invoice_number, ''), 'Supplier bill #' || b.id::text),
					       COALESCE(cp.name, ''), b.bill_date, b.total_minor, b.outstanding_minor, b.currency, b.currency_exponent, b.status
					FROM supplier_bills b
					LEFT JOIN counterparties cp ON cp.id = b.supplier_id AND cp.workspace_id = b.workspace_id
					WHERE b.workspace_id = $1 AND b.status <> 'voided'
					ORDER BY b.bill_date DESC, b.id DESC
					LIMIT 150`, workspaceID); err == nil {
					for rows.Next() {
						var id, totalMinor, outMinor int64
						var exp int32
						var title, supplier, curr, status string
						var dt pgtype.Date
						if rows.Scan(&id, &title, &supplier, &dt, &totalMinor, &outMinor, &curr, &exp, &status) == nil {
							paid := totalMinor - outMinor
							if paid < 0 {
								paid = 0
							}
							row := MoneyActivityRow{
								RowKey:           fmt.Sprintf("bill-%d", id),
								RecordType:       "supplier_bill",
								RecordID:         id,
								Direction:        "money_out",
								Source:           "stock_bills",
								SourceLabel:      "Stock & supplier bills",
								CategoryName:     "Stock & supplier bills",
								Title:            title,
								CounterpartyName: supplier,
								EffectiveDate:    dt.Time.Format("2006-01-02"),
								Status:           status,
								AmountMinor:      strconv.FormatInt(totalMinor, 10),
								PaidMinor:        strconv.FormatInt(paid, 10),
								BalanceMinor:     strconv.FormatInt(outMinor, 10),
								Currency:         strings.TrimSpace(curr),
								CurrencyExponent: exp,
								Href:             fmt.Sprintf("/bills/%d", id),
							}
							if matchesFilters(row) {
								results = append(results, row)
							}
						}
					}
					rows.Close()
				}

				if rows, err := s.pool.Query(ctx, `
					SELECT id, COALESCE(NULLIF(reference, ''), 'Stock purchase #' || id::text),
					       supplier_name, purchase_date, total_amount_minor, paid_amount_minor, currency, currency_exponent, status
					FROM purchases
					WHERE workspace_id = $1 AND status <> 'voided'
					ORDER BY purchase_date DESC, id DESC
					LIMIT 150`, workspaceID); err == nil {
					for rows.Next() {
						var id, totalMinor, paidMinor int64
						var exp int32
						var title, supplier, curr, status string
						var dt pgtype.Date
						if rows.Scan(&id, &title, &supplier, &dt, &totalMinor, &paidMinor, &curr, &exp, &status) == nil {
							bal := totalMinor - paidMinor
							if bal < 0 {
								bal = 0
							}
							row := MoneyActivityRow{
								RowKey:           fmt.Sprintf("purchase-%d", id),
								RecordType:       "purchase",
								RecordID:         id,
								Direction:        "money_out",
								Source:           "stock_bills",
								SourceLabel:      "Stock & supplier bills",
								CategoryName:     "Stock & supplier bills",
								Title:            title,
								CounterpartyName: supplier,
								EffectiveDate:    dt.Time.Format("2006-01-02"),
								Status:           status,
								AmountMinor:      strconv.FormatInt(totalMinor, 10),
								PaidMinor:        strconv.FormatInt(paidMinor, 10),
								BalanceMinor:     strconv.FormatInt(bal, 10),
								Currency:         strings.TrimSpace(curr),
								CurrencyExponent: exp,
								Href:             fmt.Sprintf("/purchases/%d", id),
							}
							if matchesFilters(row) {
								results = append(results, row)
							}
						}
					}
					rows.Close()
				}
			}

			// 2b. Payroll & Contractors (paid pay_runs + paid contractor_payouts)
			if sourceFilter == "all" || sourceFilter == "payroll" {
				if rows, err := s.pool.Query(ctx, `
					SELECT id, period_start, period_end, pay_date, gross_total_minor, currency, currency_exponent, status
					FROM pay_runs
					WHERE workspace_id = $1 AND status = 'paid'
					ORDER BY pay_date DESC, id DESC
					LIMIT 100`, workspaceID); err == nil {
					for rows.Next() {
						var id, grossMinor int64
						var exp int32
						var pStart, pEnd, payDate pgtype.Date
						var curr, status string
						if rows.Scan(&id, &pStart, &pEnd, &payDate, &grossMinor, &curr, &exp, &status) == nil {
							row := MoneyActivityRow{
								RowKey:           fmt.Sprintf("payrun-%d", id),
								RecordType:       "pay_run",
								RecordID:         id,
								Direction:        "money_out",
								Source:           "payroll",
								SourceLabel:      "Payroll & contractors",
								CategoryName:     "Payroll & contractors",
								Title:            fmt.Sprintf("Payroll (%s – %s)", pStart.Time.Format("2006-01-02"), pEnd.Time.Format("2006-01-02")),
								CounterpartyName: "Staff payroll",
								EffectiveDate:    payDate.Time.Format("2006-01-02"),
								Status:           status,
								AmountMinor:      strconv.FormatInt(grossMinor, 10),
								Currency:         strings.TrimSpace(curr),
								CurrencyExponent: exp,
								Href:             fmt.Sprintf("/people/payroll/%d", id),
							}
							if matchesFilters(row) {
								results = append(results, row)
							}
						}
					}
					rows.Close()
				}

				if rows, err := s.pool.Query(ctx, `
					SELECT id, person_name, work_description, payout_date, gross_minor, currency, currency_exponent, status
					FROM contractor_payouts
					WHERE workspace_id = $1 AND status = 'paid'
					ORDER BY payout_date DESC, id DESC
					LIMIT 100`, workspaceID); err == nil {
					for rows.Next() {
						var id, grossMinor int64
						var exp int32
						var person, desc, curr, status string
						var dt pgtype.Date
						if rows.Scan(&id, &person, &desc, &dt, &grossMinor, &curr, &exp, &status) == nil {
							title := strings.TrimSpace(desc)
							if title == "" {
								title = "Contractor payout"
							}
							row := MoneyActivityRow{
								RowKey:           fmt.Sprintf("contractor-%d", id),
								RecordType:       "contractor_payout",
								RecordID:         id,
								Direction:        "money_out",
								Source:           "payroll",
								SourceLabel:      "Payroll & contractors",
								CategoryName:     "Payroll & contractors",
								Title:            title,
								CounterpartyName: person,
								EffectiveDate:    dt.Time.Format("2006-01-02"),
								Status:           status,
								AmountMinor:      strconv.FormatInt(grossMinor, 10),
								Currency:         strings.TrimSpace(curr),
								CurrencyExponent: exp,
								Href:             "/people/contractors",
							}
							if matchesFilters(row) {
								results = append(results, row)
							}
						}
					}
					rows.Close()
				}
			}
		} else {
			// 2c. Business Sales (for Income overview)
			if sourceFilter == "all" || sourceFilter == "sales" {
				if rows, err := s.pool.Query(ctx, `
					SELECT id, COALESCE(NULLIF(reference, ''), 'Sale #' || id::text),
					       customer_name, sale_date, total_amount_minor, paid_amount_minor, currency, currency_exponent, status
					FROM sales
					WHERE workspace_id = $1 AND status <> 'voided'
					ORDER BY sale_date DESC, id DESC
					LIMIT 150`, workspaceID); err == nil {
					for rows.Next() {
						var id, totalMinor, paidMinor int64
						var exp int32
						var title, customer, curr, status string
						var dt pgtype.Date
						if rows.Scan(&id, &title, &customer, &dt, &totalMinor, &paidMinor, &curr, &exp, &status) == nil {
							bal := totalMinor - paidMinor
							if bal < 0 {
								bal = 0
							}
							row := MoneyActivityRow{
								RowKey:           fmt.Sprintf("sale-%d", id),
								RecordType:       "sale",
								RecordID:         id,
								Direction:        "money_in",
								Source:           "sales",
								SourceLabel:      "Sales",
								CategoryName:     "Sales",
								Title:            title,
								CounterpartyName: customer,
								EffectiveDate:    dt.Time.Format("2006-01-02"),
								Status:           status,
								AmountMinor:      strconv.FormatInt(totalMinor, 10),
								PaidMinor:        strconv.FormatInt(paidMinor, 10),
								BalanceMinor:     strconv.FormatInt(bal, 10),
								Currency:         strings.TrimSpace(curr),
								CurrencyExponent: exp,
								Href:             fmt.Sprintf("/sales/%d", id),
							}
							if matchesFilters(row) {
								results = append(results, row)
							}
						}
					}
					rows.Close()
				}
			}
		}
	}

	// Sort newest date first, then highest record ID first.
	sort.SliceStable(results, func(i, j int) bool {
		if results[i].EffectiveDate != results[j].EffectiveDate {
			return results[i].EffectiveDate > results[j].EffectiveDate
		}
		return results[i].RecordID > results[j].RecordID
	})
	if len(results) > limit {
		results = results[:limit]
	}
	return results, nil
}

func classifyMoneyTransactionSource(dir string, t db.MoneyTransaction, catNames map[int64]string, catParents map[int64]int64) (string, string) {
	ref := strings.ToLower(strings.TrimSpace(t.Reference.String))
	purpose := strings.ToLower(strings.TrimSpace(t.Purpose))
	mainName := ""
	if t.CategoryID.Valid {
		id := t.CategoryID.Int64
		if pID, ok := catParents[id]; ok {
			mainName = strings.ToLower(catNames[pID])
		} else {
			mainName = strings.ToLower(catNames[id])
		}
	}

	if dir == "money_out" {
		if strings.HasPrefix(ref, "bill-occurrence") || strings.Contains(purpose, "subscription") || strings.Contains(purpose, "recurring") {
			return "subscriptions", "Subscriptions"
		}
		return "other_expenses", "Other expenses"
	}

	if strings.HasPrefix(ref, "salary") || strings.Contains(purpose, "salary") || mainName == "employment" || mainName == "employment income" {
		return "salary", "Salary"
	}
	if strings.HasPrefix(ref, "gig") || strings.Contains(purpose, "gig") || strings.Contains(mainName, "freelance") {
		return "gigs", "Gigs"
	}
	return "other_income", "Other income"
}

func (h *Handler) listMoneyActivity(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "money.view")
	if !ok {
		return
	}
	var f MoneyActivityFilter
	if err := c.ShouldBindQuery(&f); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_FILTER", "message": err.Error()}})
		return
	}
	items, err := h.service.ListMoneyActivity(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.Kind, f)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": "Failed to load activity"}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"items": items}})
}

var _ = time.UTC
