package finance

import (
	"context"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/rekordly/rekordly-api/internal/db"
)

// defaultCategory is a main income or expense category with its sub-categories.
// The tree follows the legacy app's income and expense categories (Nigerian tax
// groupings), so records stay classifiable for reports, tax and the AI.
type defaultCategory struct {
	Name      string
	Direction string // money_in or money_out
	Scope     string // personal, business or both
	Subs      []string
}

var defaultCategoryTree = []defaultCategory{
	// Income
	{"Business & trade income", "money_in", "both", []string{"Trade profit", "Service fees", "Commission", "Royalties", "Rental income", "Interest income", "Dividends", "Prizes & awards", "Rebates & discounts", "Other business income"}},
	{"Employment income", "money_in", "personal", []string{"Salary", "Bonus", "Allowances", "Benefits in kind", "Pension", "Severance"}},
	{"Investment income", "money_in", "both", []string{"Investment return", "Capital gains", "Stock options", "Mutual funds", "Bonds"}},
	{"Property income", "money_in", "both", []string{"Property rental", "Property leasing", "Property disposal"}},
	{"Digital assets", "money_in", "both", []string{"Cryptocurrency trading", "Digital asset mining", "NFT sales", "Digital services"}},
	{"Trust & estate income", "money_in", "personal", []string{"Trust distribution", "Estate distribution"}},
	{"Other income", "money_in", "both", []string{"Gifts received", "Donations received", "Grants", "Compensation", "Insurance proceeds", "Inheritance"}},
	{"Exempt income", "money_in", "both", []string{"Return of capital", "Statutory exemptions"}},

	// Expenses
	{"Cost of goods sold", "money_out", "business", []string{"Raw materials", "Direct labour", "Manufacturing costs", "Freight in", "Customs duties"}},
	{"Rent & rates", "money_out", "both", []string{"Office rent", "Warehouse rent", "Shop rent", "Property rates", "Ground rent"}},
	{"Utilities", "money_out", "both", []string{"Electricity", "Water", "Gas", "Internet", "Telephone"}},
	{"Salaries & wages", "money_out", "business", []string{"Salaries", "Wages", "Bonuses", "Commissions", "Overtime pay", "PAYE tax withheld", "Pension contributions", "NHF contributions", "NHIS contributions", "ITF contributions"}},
	{"Repairs & maintenance", "money_out", "both", []string{"Building repairs", "Equipment repairs", "Vehicle repairs", "Machinery maintenance", "IT maintenance"}},
	{"Office supplies", "money_out", "business", []string{"Stationery", "Printing", "Office furniture", "Office equipment", "Cleaning supplies"}},
	{"Software & subscriptions", "money_out", "both", []string{"Accounting software", "Productivity software", "Industry software", "Cloud services", "Data subscription", "Website hosting"}},
	{"Professional fees", "money_out", "both", []string{"Legal fees", "Accounting fees", "Consulting fees", "Audit fees", "Tax advisory", "Engineering fees"}},
	{"Insurance", "money_out", "both", []string{"Business insurance", "Liability insurance", "Property insurance", "Professional indemnity", "Key man insurance"}},
	{"Licences & permits", "money_out", "business", []string{"Business licence", "Operating permit", "Industry certification", "Professional licence"}},
	{"Advertising & promotion", "money_out", "business", []string{"Online advertising", "Print advertising", "TV and radio advertising", "Billboards", "Promotional materials", "Sponsorships"}},
	{"Bank charges", "money_out", "both", []string{"Account maintenance", "Transaction fees", "Overdraft charges", "Foreign exchange fees"}},
	{"Training & development", "money_out", "both", []string{"Employee training", "Professional development", "Workshops & seminars", "Conferences"}},
	{"Interest on debt", "money_out", "both", []string{"Bank loan interest", "Mortgage interest", "Bond interest", "Supplier credit interest"}},
	{"Bad debts", "money_out", "business", []string{"Written-off receivables", "Doubtful debts", "Provision for bad debts"}},
	{"Donations", "money_out", "both", []string{"Charitable donations", "Educational donations", "Religious donations", "Government funds"}},
	{"Depreciation", "money_out", "business", []string{"Buildings", "Plant & machinery", "Vehicles", "Furniture & fixtures", "Computer equipment", "Intangible assets"}},
	{"Research & development", "money_out", "business", []string{"Product research", "Process development", "Innovation projects", "Patent costs"}},
	{"Entertainment", "money_out", "business", []string{"Client entertainment", "Staff entertainment", "Hospitality", "Events"}},
	{"Personal expenses", "money_out", "personal", []string{"Personal pension contributions", "Personal health insurance", "Personal life insurance", "Personal education", "Dependant care"}},
	{"Residential rent", "money_out", "personal", []string{"House rent", "Apartment rent"}},
	{"Transportation", "money_out", "both", []string{"Vehicle expenses", "Fuel", "Vehicle maintenance", "Vehicle insurance", "Public transport", "Travel allowance", "Airfare", "Hotel accommodation"}},
	{"Fines & penalties", "money_out", "both", []string{"Regulatory fines", "Late payment penalties", "Breach of contract penalties", "Traffic violations"}},
	{"Benefits in kind", "money_out", "business", []string{"Company car", "Staff accommodation", "Staff meals", "Club membership", "Other perks"}},
	{"Non-approved pension", "money_out", "business", []string{"Unapproved pension scheme", "Over-contributions"}},
	{"Personal living expenses", "money_out", "personal", []string{"Groceries", "Clothing", "Personal care", "Hobbies", "Vacations"}},
	{"Bills & subscriptions", "money_out", "both", nil},
	{"Other expenses", "money_out", "both", []string{"Miscellaneous", "Unclassified"}},
}

// legacyDefaultParents moves the flat defaults that earlier versions seeded under
// the matching main category, so old records keep their category and still roll up.
// Keyed by lower-case name and direction; the value is the parent per workspace kind.
var legacyDefaultParents = map[string]map[string]string{
	"sales revenue|money_in":             {"business": "Business & trade income", "personal": "Business & trade income"},
	"service revenue|money_in":           {"business": "Business & trade income", "personal": "Business & trade income"},
	"salary / wage|money_in":             {"personal": "Employment income"},
	"salary & earned income|money_in":    {"personal": "Employment income"},
	"gifts & support received|money_in":  {"personal": "Other income"},
	"food & groceries|money_out":         {"business": "Other expenses", "personal": "Personal living expenses"},
	"transport & logistics|money_out":    {"business": "Transportation", "personal": "Transportation"},
	"rent & facilities|money_out":        {"business": "Rent & rates", "personal": "Residential rent"},
	"utilities & internet|money_out":     {"business": "Utilities", "personal": "Utilities"},
	"marketing & advertising|money_out":  {"business": "Advertising & promotion"},
	"health & medical|money_out":         {"personal": "Personal living expenses"},
	"general expense|money_out":          {"business": "Other expenses", "personal": "Other expenses"},
	"transport & fuel|money_out":         {"personal": "Transportation"},
	"housing & rent|money_out":           {"personal": "Residential rent"},
	"utilities & data|money_out":         {"personal": "Utilities"},
	"health|money_out":                   {"personal": "Personal living expenses"},
	"education|money_out":                {"personal": "Personal expenses"},
	"family & support given|money_out":   {"personal": "Personal expenses"},
	"entertainment|money_out":            {"personal": "Personal living expenses"},
	"clothing & personal care|money_out": {"personal": "Personal living expenses"},
	"fees & charges|money_out":           {"personal": "Bank charges"},
}

func categoryKey(name, direction string) string {
	return strings.ToLower(strings.TrimSpace(name)) + "|" + direction
}

func accountClassFor(direction string) string {
	if direction == "money_in" {
		return "income"
	}
	return "expense"
}

func inKindScope(scope, kind string) bool {
	return scope == "both" || scope == kind
}

// ensureDefaultCategories creates any missing main and sub-categories for the
// workspace kind and files old flat defaults under their new parent. It reads the
// workspace's categories once, so a fully seeded workspace costs a single query.
func (s *Service) ensureDefaultCategories(ctx context.Context, workspaceID int64, kind string) error {
	rows, err := s.queries.ListCategoryNamesForSeed(ctx, workspaceID)
	if err != nil {
		return err
	}
	existing := make(map[string]db.ListCategoryNamesForSeedRow, len(rows))
	for _, row := range rows {
		existing[categoryKey(row.Name, row.Direction)] = row
	}

	create := func(name, direction, scope string, parent *int64, order int32) (int64, error) {
		params := db.CreateChildCategoryParams{
			WorkspaceID:  workspaceID,
			Name:         name,
			Direction:    direction,
			Scope:        scope,
			AccountClass: accountClassFor(direction),
			IsSystem:     true,
			DisplayOrder: order,
		}
		if parent != nil {
			params.ParentID = pgtype.Int8{Int64: *parent, Valid: true}
		}
		cat, err := s.queries.CreateChildCategory(ctx, params)
		if err != nil {
			return 0, err
		}
		existing[categoryKey(name, direction)] = db.ListCategoryNamesForSeedRow{ID: cat.ID, Name: cat.Name, Direction: cat.Direction, ParentID: cat.ParentID, IsSystem: true}
		return cat.ID, nil
	}

	mainIDs := make(map[string]int64)
	for i, main := range defaultCategoryTree {
		if !inKindScope(main.Scope, kind) {
			continue
		}
		mainID := int64(0)
		if row, ok := existing[categoryKey(main.Name, main.Direction)]; ok {
			mainID = row.ID
		} else {
			id, err := create(main.Name, main.Direction, main.Scope, nil, int32(i))
			if err != nil {
				return err
			}
			mainID = id
		}
		mainIDs[categoryKey(main.Name, main.Direction)] = mainID
		for j, sub := range main.Subs {
			if _, ok := existing[categoryKey(sub, main.Direction)]; ok {
				continue
			}
			if _, err := create(sub, main.Direction, main.Scope, &mainID, int32(j)); err != nil {
				return err
			}
		}
	}

	for key, parents := range legacyDefaultParents {
		row, ok := existing[key]
		parentName, wanted := parents[kind]
		if !ok || !wanted || row.ParentID.Valid {
			continue
		}
		direction := key[strings.LastIndex(key, "|")+1:]
		parentID, ok := mainIDs[categoryKey(parentName, direction)]
		if !ok || parentID == row.ID {
			continue
		}
		if err := s.queries.SetCategoryParent(ctx, db.SetCategoryParentParams{
			ID:          row.ID,
			WorkspaceID: workspaceID,
			ParentID:    pgtype.Int8{Int64: parentID, Valid: true},
		}); err != nil {
			return err
		}
	}
	return nil
}
