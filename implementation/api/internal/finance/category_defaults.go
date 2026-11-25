package finance

import (
	"context"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/rekordly/rekordly-api/internal/db"
)

type defaultSubCategory struct {
	Name          string
	SupportsItems bool
}

// defaultCategory is a main income or expense category with its sub-categories.
// Separated cleanly by scope ("personal", "business", or "both") so Personal spaces
// never see business-only categories or redundant "Personal expenses" buckets, while
// Business spaces keep proper tax/operating groupings.
type defaultCategory struct {
	Name          string
	Direction     string // money_in or money_out
	Scope         string // personal, business or both
	SupportsItems bool
	Subs          []defaultSubCategory
}

func sub(name string) defaultSubCategory { return defaultSubCategory{Name: name} }
func itemSub(name string) defaultSubCategory {
	return defaultSubCategory{Name: name, SupportsItems: true}
}

var defaultCategoryTree = []defaultCategory{
	// ================= INCOME (money_in) =================

	// Personal-only income
	{"Employment", "money_in", "personal", false, []defaultSubCategory{
		sub("Salary"), sub("Bonus"), sub("Work allowances"), sub("Pension received"), sub("Severance"),
	}},
	{"Freelance & side gigs", "money_in", "personal", true, []defaultSubCategory{
		itemSub("Client projects"), itemSub("Consulting & coaching"), sub("Retainers"), sub("Commissions"),
	}},
	{"Gifts & family support", "money_in", "personal", false, []defaultSubCategory{
		sub("Cash gifts"), sub("Family support received"), sub("Allowances received"), sub("Inheritance & trust"),
	}},

	// Business-only income
	{"Sales & product revenue", "money_in", "business", true, []defaultSubCategory{
		itemSub("Product sales"), itemSub("Wholesale & bulk orders"), itemSub("Online store sales"), itemSub("POS / walk-in sales"),
	}},
	{"Service revenue", "money_in", "business", true, []defaultSubCategory{
		itemSub("Service fees"), itemSub("Project & job payments"), itemSub("Maintenance & retainers"), sub("Commissions & agency fees"),
	}},
	{"Other business income", "money_in", "business", false, []defaultSubCategory{
		sub("Supplier rebates & discounts"), sub("Delivery fees collected"), sub("Equipment & asset rental"), sub("Grants & subsidies"),
	}},

	// Shared income (both Personal and Business)
	{"Rental & property income", "money_in", "both", false, []defaultSubCategory{
		sub("Property rent received"), sub("Short-let & leasing"), sub("Property sale"),
	}},
	{"Investments & dividends", "money_in", "both", false, []defaultSubCategory{
		sub("Dividends"), sub("Interest earned"), sub("Mutual funds & bonds"), sub("Capital gains"),
	}},
	{"Digital & creator income", "money_in", "both", false, []defaultSubCategory{
		itemSub("Digital products & courses"), sub("Royalties"), sub("Affiliate & ad revenue"), sub("Digital assets"),
	}},
	{"Refunds & recoveries", "money_in", "both", false, []defaultSubCategory{
		sub("Refunds received"), sub("Insurance payouts"), sub("Reimbursements & compensation"),
	}},
	{"Other income", "money_in", "both", false, []defaultSubCategory{
		sub("Miscellaneous"), sub("Exempt & return of capital"),
	}},

	// ================= EXPENSES (money_out) =================

	// Personal-only expenses (proper life domains — no "Personal expenses" bucket!)
	{"Food & groceries", "money_out", "personal", true, []defaultSubCategory{
		itemSub("Foodstuff"), itemSub("Groceries"), sub("Dining out"), itemSub("Drinks & snacks"),
	}},
	{"Health", "money_out", "personal", false, []defaultSubCategory{
		itemSub("Drugs & medication"), sub("Hospital & clinic"), sub("Lab & diagnostics"), sub("Dental & optical"), sub("Health insurance"),
	}},
	{"Housing & rent", "money_out", "personal", false, []defaultSubCategory{
		sub("House / apartment rent"), sub("Estate & security levies"), itemSub("Home furnishings"), sub("Domestic help"),
	}},
	{"Education", "money_out", "personal", false, []defaultSubCategory{
		sub("School fees & tuition"), itemSub("Books & supplies"), sub("Courses & exams"), sub("Private coaching"),
	}},
	{"Family & dependants", "money_out", "personal", false, []defaultSubCategory{
		sub("Family support"), sub("Childcare & dependants"), sub("Allowance given"), sub("Elder care"),
	}},
	{"Clothing & personal care", "money_out", "personal", true, []defaultSubCategory{
		itemSub("Clothing & footwear"), sub("Grooming & salon"), itemSub("Toiletries & skincare"), sub("Laundry & dry cleaning"),
	}},
	{"Lifestyle & leisure", "money_out", "personal", false, []defaultSubCategory{
		sub("Entertainment & outings"), sub("Hobbies"), sub("Fitness & gym"), sub("Vacations & travel"), sub("Gifts & celebrations"),
	}},
	{"Protection & retirement", "money_out", "personal", false, []defaultSubCategory{
		sub("Pension contributions"), sub("Life insurance"),
	}},

	// Business-only expenses (operating & direct costs — stock purchasing lives in Purchases/Stock)
	{"Office & workspace", "money_out", "business", true, []defaultSubCategory{
		sub("Office / shop / warehouse rent"), sub("Property rates & levies"), itemSub("Stationery"), sub("Printing"), itemSub("Office furniture & equipment"), itemSub("Cleaning supplies"),
	}},
	{"Cost of direct work", "money_out", "business", true, []defaultSubCategory{
		itemSub("Raw materials"), sub("Direct labour"), itemSub("Packaging & consumables"), sub("Freight & delivery in"), sub("Customs & clearing"),
	}},
	{"Staff & payroll", "money_out", "business", false, []defaultSubCategory{
		sub("Salaries"), sub("Wages"), sub("Bonuses & commissions"), sub("Overtime pay"), sub("PAYE & statutory deductions"), sub("Staff welfare & meals"),
	}},
	{"Marketing & sales", "money_out", "business", false, []defaultSubCategory{
		sub("Online advertising"), itemSub("Print & flyers"), itemSub("Promotional materials"), sub("Events & sponsorships"), sub("Sales commissions"),
	}},
	{"Business compliance & insurance", "money_out", "business", false, []defaultSubCategory{
		sub("Business licences & permits"), sub("Taxes & statutory levies"), sub("Business & liability insurance"), sub("Professional indemnity"), sub("Key man insurance"),
	}},
	{"Operations & risk", "money_out", "business", false, []defaultSubCategory{
		itemSub("Equipment & tools"), sub("Research & development"), sub("Client hospitality"), sub("Bad debts"), sub("Depreciation"),
	}},

	// Shared expenses (valid for BOTH Personal and Business)
	{"Utilities & internet", "money_out", "both", false, []defaultSubCategory{
		sub("Electricity & power"), sub("Generator fuel & diesel"), sub("Water"), sub("Cooking gas"), sub("Internet & data"), sub("Airtime & telephone"),
	}},
	{"Transportation", "money_out", "both", false, []defaultSubCategory{
		sub("Fuel & petrol"), sub("Public transport & ride-hailing"), sub("Vehicle maintenance"), sub("Vehicle insurance"), sub("Logistics & dispatch"), sub("Airfare & hotel"),
	}},
	{"Repairs & maintenance", "money_out", "both", false, []defaultSubCategory{
		sub("Building & premises repairs"), itemSub("Equipment & appliance repairs"), sub("IT & phone repairs"), sub("Plumbing & electrical"),
	}},
	{"Software & subscriptions", "money_out", "both", false, []defaultSubCategory{
		sub("Apps & productivity tools"), sub("Cloud & hosting"), sub("Streaming & memberships"), sub("Recurring bills"),
	}},
	{"Training & development", "money_out", "both", false, []defaultSubCategory{
		sub("Workshops & seminars"), sub("Certifications & courses"), sub("Conferences"),
	}},
	{"Professional & advisory", "money_out", "both", false, []defaultSubCategory{
		sub("Legal fees"), sub("Accounting & tax advisory"), sub("Consulting fees"),
	}},
	{"Bank & finance charges", "money_out", "both", false, []defaultSubCategory{
		sub("Account maintenance"), sub("Transfer & POS fees"), sub("Card charges"), sub("Foreign exchange fees"), sub("Loan & mortgage interest"),
	}},
	{"Donations & giving", "money_out", "both", false, []defaultSubCategory{
		sub("Charitable donations"), sub("Religious giving"), sub("Community & educational support"),
	}},
	{"Fines & penalties", "money_out", "both", false, []defaultSubCategory{
		sub("Late payment penalties"), sub("Regulatory & traffic fines"),
	}},
	{"Other expenses", "money_out", "both", false, []defaultSubCategory{
		sub("Miscellaneous"),
	}},
}

// legacyDefaultParents maps older flat/renamed defaults to their new proper parent
// so existing records stay intact and roll up cleanly.
var legacyDefaultParents = map[string]map[string]string{
	"sales revenue|money_in":                   {"business": "Sales & product revenue"},
	"service revenue|money_in":                 {"business": "Service revenue"},
	"salary / wage|money_in":                   {"personal": "Employment"},
	"salary & earned income|money_in":          {"personal": "Employment"},
	"gifts & support received|money_in":        {"personal": "Gifts & family support"},
	"food & groceries|money_out":               {"business": "Other expenses"},
	"transport & logistics|money_out":          {"business": "Transportation", "personal": "Transportation"},
	"rent & facilities|money_out":              {"business": "Office & workspace", "personal": "Housing & rent"},
	"utilities & internet|money_out":           {"business": "Utilities & internet", "personal": "Utilities & internet"},
	"marketing & advertising|money_out":        {"business": "Marketing & sales"},
	"health & medical|money_out":               {"personal": "Health"},
	"general expense|money_out":                {"business": "Other expenses", "personal": "Other expenses"},
	"transport & fuel|money_out":               {"personal": "Transportation"},
	"housing & rent|money_out":                 {"personal": "Housing & rent"},
	"utilities & data|money_out":               {"personal": "Utilities & internet"},
	"family & support given|money_out":         {"personal": "Family & dependants"},
	"entertainment|money_out":                  {"personal": "Lifestyle & leisure"},
	"fees & charges|money_out":                 {"personal": "Bank & finance charges"},
	"personal health insurance|money_out":      {"personal": "Health"},
	"personal education|money_out":             {"personal": "Education"},
	"dependant care|money_out":                 {"personal": "Family & dependants"},
	"personal pension contributions|money_out": {"personal": "Protection & retirement"},
	"personal life insurance|money_out":        {"personal": "Protection & retirement"},
	"house rent|money_out":                     {"personal": "Housing & rent"},
	"apartment rent|money_out":                 {"personal": "Housing & rent"},
	"clothing|money_out":                       {"personal": "Clothing & personal care"},
	"personal care|money_out":                  {"personal": "Clothing & personal care"},
	"vacations|money_out":                      {"personal": "Lifestyle & leisure"},
	"office supplies|money_out":                {"business": "Office & workspace"},
	"advertising & promotion|money_out":        {"business": "Marketing & sales"},
	"licences & permits|money_out":             {"business": "Business compliance & insurance"},
}

// retiredSystemCategories lists old redundant or wrong-scope system categories
// that are deactivated ONLY when unused (zero transactions referencing them directly).
var retiredSystemCategories = map[string][]string{
	"personal": {
		"personal expenses|money_out",
		"personal living expenses|money_out",
		"residential rent|money_out",
		"rent & rates|money_out",
		"office rent|money_out",
		"warehouse rent|money_out",
		"shop rent|money_out",
		"property rates|money_out",
		"ground rent|money_out",
		"business & trade income|money_in",
		"trade profit|money_in",
		"other business income|money_in",
		"insurance|money_out",
		"business insurance|money_out",
		"liability insurance|money_out",
		"property insurance|money_out",
		"professional indemnity|money_out",
		"key man insurance|money_out",
		"employee training|money_out",
		"bills & subscriptions|money_out",
		"employment income|money_in",
		"trust & estate income|money_in",
		"utilities|money_out",
		"bank charges|money_out",
		"professional fees|money_out",
		"donations|money_out",
		"interest on debt|money_out",
		"property income|money_in",
		"investment income|money_in",
		"digital assets|money_in",
		"exempt income|money_in",
	},
	"business": {
		"cost of goods sold|money_out",
		"salaries & wages|money_out",
		"office supplies|money_out",
		"rent & rates|money_out",
		"utilities|money_out",
		"insurance|money_out",
		"licences & permits|money_out",
		"advertising & promotion|money_out",
		"bank charges|money_out",
		"professional fees|money_out",
		"donations|money_out",
		"interest on debt|money_out",
		"bad debts|money_out",
		"depreciation|money_out",
		"research & development|money_out",
		"entertainment|money_out",
		"benefits in kind|money_out",
		"non-approved pension|money_out",
		"bills & subscriptions|money_out",
		"business & trade income|money_in",
		"property income|money_in",
		"investment income|money_in",
		"digital assets|money_in",
		"exempt income|money_in",
	},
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
// workspace kind, syncs supports_items flags, re-parents legacy system categories,
// and safely deactivates retired unused system categories so old records never break.
func (s *Service) ensureDefaultCategories(ctx context.Context, workspaceID int64, kind string) error {
	rows, err := s.queries.ListCategoryNamesForSeed(ctx, workspaceID)
	if err != nil {
		return err
	}
	existing := make(map[string]db.ListCategoryNamesForSeedRow, len(rows))
	for _, row := range rows {
		existing[categoryKey(row.Name, row.Direction)] = row
	}

	create := func(name, direction, scope string, parent *int64, order int32, supportsItems bool) (int64, error) {
		params := db.CreateChildCategoryParams{
			WorkspaceID:   workspaceID,
			Name:          name,
			Direction:     direction,
			Scope:         scope,
			AccountClass:  accountClassFor(direction),
			IsSystem:      true,
			DisplayOrder:  order,
			SupportsItems: supportsItems,
		}
		if parent != nil {
			params.ParentID = pgtype.Int8{Int64: *parent, Valid: true}
		}
		cat, err := s.queries.CreateChildCategory(ctx, params)
		if err != nil {
			return 0, err
		}
		existing[categoryKey(name, direction)] = db.ListCategoryNamesForSeedRow{
			ID:            cat.ID,
			Name:          cat.Name,
			Direction:     cat.Direction,
			ParentID:      cat.ParentID,
			IsSystem:      true,
			IsActive:      true,
			SupportsItems: cat.SupportsItems,
		}
		return cat.ID, nil
	}

	mainIDs := make(map[string]int64)
	for i, main := range defaultCategoryTree {
		if !inKindScope(main.Scope, kind) {
			continue
		}
		mainKey := categoryKey(main.Name, main.Direction)
		mainID := int64(0)
		if row, ok := existing[mainKey]; ok {
			mainID = row.ID
			if row.SupportsItems != main.SupportsItems {
				_ = s.queries.SetCategorySupportsItems(ctx, db.SetCategorySupportsItemsParams{
					ID: row.ID, WorkspaceID: workspaceID, SupportsItems: main.SupportsItems,
				})
			}
		} else {
			id, err := create(main.Name, main.Direction, main.Scope, nil, int32(i), main.SupportsItems)
			if err != nil {
				return err
			}
			mainID = id
		}
		mainIDs[mainKey] = mainID
		for j, sDef := range main.Subs {
			sKey := categoryKey(sDef.Name, main.Direction)
			if row, ok := existing[sKey]; ok {
				if row.IsSystem && (!row.ParentID.Valid || row.ParentID.Int64 != mainID) {
					_ = s.queries.ReparentSystemCategory(ctx, db.ReparentSystemCategoryParams{
						ID: row.ID, WorkspaceID: workspaceID, ParentID: pgtype.Int8{Int64: mainID, Valid: true},
					})
				}
				if row.SupportsItems != sDef.SupportsItems {
					_ = s.queries.SetCategorySupportsItems(ctx, db.SetCategorySupportsItemsParams{
						ID: row.ID, WorkspaceID: workspaceID, SupportsItems: sDef.SupportsItems,
					})
				}
				continue
			}
			if _, err := create(sDef.Name, main.Direction, main.Scope, &mainID, int32(j), sDef.SupportsItems); err != nil {
				return err
			}
		}
	}

	for key, parents := range legacyDefaultParents {
		row, ok := existing[key]
		parentName, wanted := parents[kind]
		if !ok || !wanted {
			continue
		}
		direction := key[strings.LastIndex(key, "|")+1:]
		parentID, ok := mainIDs[categoryKey(parentName, direction)]
		if !ok || parentID == row.ID {
			continue
		}
		if !row.ParentID.Valid {
			_ = s.queries.SetCategoryParent(ctx, db.SetCategoryParentParams{
				ID:          row.ID,
				WorkspaceID: workspaceID,
				ParentID:    pgtype.Int8{Int64: parentID, Valid: true},
			})
		} else if row.IsSystem && row.ParentID.Int64 != parentID {
			_ = s.queries.ReparentSystemCategory(ctx, db.ReparentSystemCategoryParams{
				ID:          row.ID,
				WorkspaceID: workspaceID,
				ParentID:    pgtype.Int8{Int64: parentID, Valid: true},
			})
		}
	}

	// Safely deactivate retired/leaked system categories if unused and having no active children.
	for _, retiredKey := range retiredSystemCategories[kind] {
		row, ok := existing[retiredKey]
		if !ok || !row.IsSystem || !row.IsActive {
			continue
		}
		_ = s.queries.DeactivateUnusedSystemCategory(ctx, db.DeactivateUnusedSystemCategoryParams{
			ID:          row.ID,
			WorkspaceID: workspaceID,
		})
	}
	return nil
}
