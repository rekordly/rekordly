package finance

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
	"github.com/shopspring/decimal"
)

const (
	DocumentSectionItems          = "items"
	DocumentSectionMaterials      = "materials"
	DocumentSectionWorkmanship    = "workmanship"
	DocumentSectionOtherCosts     = "other_costs"
	DocumentSectionCustomerFunded = "customer_funded"

	CustomerViewFull          = "full"
	CustomerViewSectionTotals = "section_totals"
	CustomerViewTotalOnly     = "total_only"
)

var documentSectionOrder = []string{
	DocumentSectionItems,
	DocumentSectionMaterials,
	DocumentSectionWorkmanship,
	DocumentSectionOtherCosts,
	DocumentSectionCustomerFunded,
}

var documentSectionLabels = map[string]string{
	DocumentSectionItems:          "Items",
	DocumentSectionMaterials:      "Materials",
	DocumentSectionWorkmanship:    "Workmanship & labour",
	DocumentSectionOtherCosts:     "Other costs",
	DocumentSectionCustomerFunded: "Customer-funded items",
}

// DocumentSectionSummary is the subtotal for one section of a quote or invoice.
type DocumentSectionSummary struct {
	Section    string `json:"section"`
	Label      string `json:"label"`
	TotalMinor string `json:"total_minor"`
}

// DocumentFinancialSummary holds owner-only cost/profit figures and section totals.
// It is NEVER included on public share views.
type DocumentFinancialSummary struct {
	EstimatedCostMinor   string                   `json:"estimated_cost_minor"`
	EstimatedProfitMinor string                   `json:"estimated_profit_minor"`
	HasCost              bool                     `json:"has_cost"`
	CustomerFundedMinor  string                   `json:"customer_funded_minor"`
	SectionTotals        []DocumentSectionSummary `json:"section_totals"`
}

// PublicDocumentLine is the customer-facing line item payload for public share links.
// It intentionally omits cost_minor so private costs can never leak to customers.
type PublicDocumentLine struct {
	ID             int64  `json:"id,omitempty"`
	Section        string `json:"section"`
	SectionLabel   string `json:"section_label,omitempty"`
	Description    string `json:"description"`
	Quantity       string `json:"quantity"`
	UnitPriceMinor string `json:"unit_price_minor"`
	DiscountMinor  string `json:"discount_minor,omitempty"`
	AmountMinor    string `json:"amount_minor"`
	Position       int32  `json:"position"`
}

func NormalizeDocumentSection(raw string) (string, error) {
	sec := strings.ToLower(strings.TrimSpace(raw))
	if sec == "" {
		return DocumentSectionItems, nil
	}
	if _, ok := documentSectionLabels[sec]; !ok {
		return "", fmt.Errorf("invalid document section %q", raw)
	}
	return sec, nil
}

func DocumentSectionLabel(section string) string {
	if label, ok := documentSectionLabels[section]; ok {
		return label
	}
	return "Items"
}

func NormalizeCustomerView(raw string) (string, error) {
	v := strings.ToLower(strings.TrimSpace(raw))
	if v == "" {
		return CustomerViewFull, nil
	}
	switch v {
	case CustomerViewFull, CustomerViewSectionTotals, CustomerViewTotalOnly:
		return v, nil
	default:
		return "", fmt.Errorf("invalid customer_view %q", raw)
	}
}

func NormalizeDepositOption(depositType, depositValue string) (pgtype.Text, pgtype.Text, error) {
	dt := strings.ToLower(strings.TrimSpace(depositType))
	dv := strings.TrimSpace(depositValue)
	if dt == "" {
		return pgtype.Text{Valid: false}, pgtype.Text{Valid: false}, nil
	}
	if dt != "percent" && dt != "amount" {
		return pgtype.Text{}, pgtype.Text{}, fmt.Errorf("invalid deposit_type %q: must be percent or amount", depositType)
	}
	if dv == "" {
		return pgtype.Text{}, pgtype.Text{}, errors.New("deposit_value is required when deposit_type is set")
	}
	dec, err := decimal.NewFromString(dv)
	if err != nil || dec.IsNegative() {
		return pgtype.Text{}, pgtype.Text{}, errors.New("deposit_value must be a non-negative number")
	}
	if dt == "percent" && dec.GreaterThan(decimal.NewFromInt(100)) {
		return pgtype.Text{}, pgtype.Text{}, errors.New("deposit percent cannot exceed 100")
	}
	return pgtype.Text{String: dt, Valid: true}, pgtype.Text{String: dv, Valid: true}, nil
}

// DefaultUseSectionsForBusinessType returns true for service, maker, and rental businesses.
func DefaultUseSectionsForBusinessType(businessType string) bool {
	switch strings.ToLower(strings.TrimSpace(businessType)) {
	case "service", "services", "maker", "rental":
		return true
	default:
		return false
	}
}

func (s *Service) resolveDefaultUseSections(ctx context.Context, workspaceID int64, explicit *bool) bool {
	if explicit != nil {
		return *explicit
	}
	if s.pool == nil {
		return false
	}
	var bt pgtype.Text
	if err := s.pool.QueryRow(ctx, `SELECT business_type FROM workspaces WHERE id = $1`, workspaceID).Scan(&bt); err == nil && bt.Valid {
		return DefaultUseSectionsForBusinessType(bt.String)
	}
	return false
}

type financialLineView struct {
	Section     string
	Quantity    decimal.Decimal
	AmountMinor int64
	CostMinor   pgtype.Int8
}

// ComputeDocumentFinancialSummary calculates section totals, customer-funded total,
// and owner-only estimated cost & profit using exact decimal/integer math.
func ComputeDocumentFinancialSummary(subtotalMinor int64, lines []financialLineView) DocumentFinancialSummary {
	secTotals := make(map[string]int64, len(documentSectionOrder))
	secPresent := make(map[string]bool, len(documentSectionOrder))

	var customerFundedMinor int64
	var estimatedCostMinor int64
	hasCost := false

	for _, l := range lines {
		sec := l.Section
		if sec == "" {
			sec = DocumentSectionItems
		}
		secTotals[sec] += l.AmountMinor
		secPresent[sec] = true

		if sec == DocumentSectionCustomerFunded {
			customerFundedMinor += l.AmountMinor
			continue
		}
		if l.CostMinor.Valid {
			hasCost = true
			lineCost := l.Quantity.Mul(decimal.NewFromInt(l.CostMinor.Int64)).Round(0).IntPart()
			estimatedCostMinor += lineCost
		}
	}

	var sections []DocumentSectionSummary
	for _, sec := range documentSectionOrder {
		if !secPresent[sec] {
			continue
		}
		sections = append(sections, DocumentSectionSummary{
			Section:    sec,
			Label:      DocumentSectionLabel(sec),
			TotalMinor: strconv.FormatInt(secTotals[sec], 10),
		})
	}
	if sections == nil {
		sections = []DocumentSectionSummary{}
	}

	businessIncomeMinor := subtotalMinor - customerFundedMinor
	if businessIncomeMinor < 0 {
		businessIncomeMinor = 0
	}
	estimatedProfitMinor := businessIncomeMinor - estimatedCostMinor

	return DocumentFinancialSummary{
		EstimatedCostMinor:   strconv.FormatInt(estimatedCostMinor, 10),
		EstimatedProfitMinor: strconv.FormatInt(estimatedProfitMinor, 10),
		HasCost:              hasCost,
		CustomerFundedMinor:  strconv.FormatInt(customerFundedMinor, 10),
		SectionTotals:        sections,
	}
}

func SummarizeEstimateItems(subtotalMinor int64, items []db.EstimateItem) DocumentFinancialSummary {
	views := make([]financialLineView, 0, len(items))
	for _, it := range items {
		views = append(views, financialLineView{
			Section:     it.Section,
			Quantity:    it.Quantity,
			AmountMinor: it.AmountMinor,
			CostMinor:   it.CostMinor,
		})
	}
	return ComputeDocumentFinancialSummary(subtotalMinor, views)
}

func SummarizeInvoiceItems(subtotalMinor int64, items []db.InvoiceItem) DocumentFinancialSummary {
	views := make([]financialLineView, 0, len(items))
	for _, it := range items {
		views = append(views, financialLineView{
			Section:     it.Section,
			Quantity:    decimal.NewFromInt32(it.Quantity),
			AmountMinor: it.AmountMinor,
			CostMinor:   it.CostMinor,
		})
	}
	return ComputeDocumentFinancialSummary(subtotalMinor, views)
}

func SumCustomerFundedInvoiceItems(items []db.InvoiceItem) int64 {
	var total int64
	for _, it := range items {
		if it.Section == DocumentSectionCustomerFunded {
			total += it.AmountMinor
		}
	}
	return total
}

// BuildPublicEstimateLines produces customer-safe lines according to customer_view.
func BuildPublicEstimateLines(est db.Estimate, items []db.EstimateItem) []PublicDocumentLine {
	full := make([]PublicDocumentLine, 0, len(items))
	for _, it := range items {
		sec := it.Section
		if sec == "" {
			sec = DocumentSectionItems
		}
		line := PublicDocumentLine{
			ID:             it.ID,
			Section:        sec,
			SectionLabel:   DocumentSectionLabel(sec),
			Description:    it.Description,
			Quantity:       it.Quantity.String(),
			UnitPriceMinor: strconv.FormatInt(it.UnitPriceMinor, 10),
			AmountMinor:    strconv.FormatInt(it.AmountMinor, 10),
			Position:       it.Position,
		}
		if it.DiscountMinor > 0 {
			line.DiscountMinor = strconv.FormatInt(it.DiscountMinor, 10)
		}
		full = append(full, line)
	}
	return applyCustomerView(est.CustomerView, est.SubtotalMinor, full)
}

// BuildPublicInvoiceLines produces customer-safe lines according to customer_view.
func BuildPublicInvoiceLines(inv db.Invoice, items []db.InvoiceItem) []PublicDocumentLine {
	full := make([]PublicDocumentLine, 0, len(items))
	for _, it := range items {
		sec := it.Section
		if sec == "" {
			sec = DocumentSectionItems
		}
		line := PublicDocumentLine{
			ID:             it.ID,
			Section:        sec,
			SectionLabel:   DocumentSectionLabel(sec),
			Description:    it.Description,
			Quantity:       strconv.FormatInt(int64(it.Quantity), 10),
			UnitPriceMinor: strconv.FormatInt(it.UnitPriceMinor, 10),
			AmountMinor:    strconv.FormatInt(it.AmountMinor, 10),
			Position:       it.Position,
		}
		if it.DiscountMinor > 0 {
			line.DiscountMinor = strconv.FormatInt(it.DiscountMinor, 10)
		}
		full = append(full, line)
	}
	return applyCustomerView(inv.CustomerView, inv.SubtotalMinor, full)
}

func applyCustomerView(customerView string, subtotalMinor int64, full []PublicDocumentLine) []PublicDocumentLine {
	switch customerView {
	case CustomerViewTotalOnly:
		return []PublicDocumentLine{
			{
				Section:        DocumentSectionItems,
				SectionLabel:   "Summary",
				Description:    "Total for the work",
				Quantity:       "1",
				UnitPriceMinor: strconv.FormatInt(subtotalMinor, 10),
				AmountMinor:    strconv.FormatInt(subtotalMinor, 10),
				Position:       0,
			},
		}
	case CustomerViewSectionTotals:
		totals := make(map[string]int64, len(documentSectionOrder))
		present := make(map[string]bool, len(documentSectionOrder))
		for _, l := range full {
			amt, _ := strconv.ParseInt(l.AmountMinor, 10, 64)
			totals[l.Section] += amt
			present[l.Section] = true
		}
		collapsed := make([]PublicDocumentLine, 0, len(present))
		var pos int32
		for _, sec := range documentSectionOrder {
			if !present[sec] {
				continue
			}
			amtStr := strconv.FormatInt(totals[sec], 10)
			collapsed = append(collapsed, PublicDocumentLine{
				Section:        sec,
				SectionLabel:   DocumentSectionLabel(sec),
				Description:    DocumentSectionLabel(sec),
				Quantity:       "1",
				UnitPriceMinor: amtStr,
				AmountMinor:    amtStr,
				Position:       pos,
			})
			pos++
		}
		return collapsed
	default:
		return full
	}
}

func parseOptionalCostMinor(costMinor *int64, costMajor string, exponent int) (pgtype.Int8, error) {
	if costMinor != nil {
		if *costMinor < 0 {
			return pgtype.Int8{}, errors.New("item cost cannot be negative")
		}
		return pgtype.Int8{Int64: *costMinor, Valid: true}, nil
	}
	trimmed := strings.TrimSpace(costMajor)
	if trimmed == "" {
		return pgtype.Int8{Valid: false}, nil
	}
	parsed, err := ParseMajorToMinor(trimmed, exponent)
	if err != nil {
		return pgtype.Int8{}, fmt.Errorf("invalid item cost: %w", err)
	}
	if parsed < 0 {
		return pgtype.Int8{}, errors.New("item cost cannot be negative")
	}
	return pgtype.Int8{Int64: parsed, Valid: true}, nil
}
