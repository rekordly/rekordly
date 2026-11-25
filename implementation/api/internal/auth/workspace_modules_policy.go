package auth

import (
	"context"
	"strings"

	"github.com/jackc/pgx/v5"
)

// ModuleDef describes a workspace-level toggleable feature.
type ModuleDef struct {
	Key  string
	Kind string // "business" or "personal"
}

// moduleCatalog is the single authoritative list of toggleable workspace modules.
// The order here is the order shown in Settings -> Features.
var moduleCatalog = []ModuleDef{
	{Key: "pos", Kind: "business"},
	{Key: "store", Kind: "business"},
	{Key: "stock", Kind: "business"},
	{Key: "purchases", Kind: "business"},
	{Key: "procurement", Kind: "business"},
	{Key: "budgets", Kind: "business"},
	{Key: "wallets", Kind: "business"},
	{Key: "accounting", Kind: "business"},
	{Key: "ai_capture", Kind: "business"},
	{Key: "automation", Kind: "business"},
	{Key: "jobs", Kind: "business"},
	{Key: "payroll", Kind: "business"},
	{Key: "contractors", Kind: "business"},
	{Key: "assets", Kind: "business"},
	{Key: "subscriptions", Kind: "business"},
	{Key: "quotations", Kind: "business"},

	{Key: "budgets", Kind: "personal"},
	{Key: "loans", Kind: "personal"},
	{Key: "investments", Kind: "personal"},
	{Key: "assets", Kind: "personal"},
	{Key: "ai_capture", Kind: "personal"},
	{Key: "salary", Kind: "personal"},
	{Key: "gigs", Kind: "personal"},
	{Key: "subscriptions", Kind: "personal"},
}

// businessTypeModules defines which modules start on for each specific business profile.
// Legacy workspaces with general_business, small_business, or no business_type fall back
// to all modules on via LegacyModuleDefault so existing accounts keep their menus.
var businessTypeModules = map[string][]string{
	"retail":        {"pos", "stock", "purchases", "budgets", "ai_capture", "contractors", "payroll", "subscriptions"},
	"online_seller": {"store", "pos", "stock", "purchases", "ai_capture", "subscriptions"},
	"service":       {"purchases", "budgets", "ai_capture", "jobs", "contractors", "assets", "subscriptions", "quotations"},
	"maker":         {"stock", "purchases", "budgets", "ai_capture", "jobs", "contractors", "assets", "subscriptions", "quotations"},
	"rental":        {"purchases", "budgets", "ai_capture", "jobs", "contractors", "assets", "subscriptions", "quotations"},
	"wholesale":     {"stock", "purchases", "procurement", "wallets", "accounting", "ai_capture", "payroll", "assets", "quotations"},
}

// ModuleCatalog returns a copy of the authoritative workspace module catalog.
func ModuleCatalog() []ModuleDef {
	out := make([]ModuleDef, len(moduleCatalog))
	copy(out, moduleCatalog)
	return out
}

// BusinessTypeModuleDefaults returns a copy of the default module map for known business types.
func BusinessTypeModuleDefaults() map[string][]string {
	out := make(map[string][]string, len(businessTypeModules))
	for k, v := range businessTypeModules {
		cp := make([]string, len(v))
		copy(cp, v)
		out[k] = cp
	}
	return out
}

// IsKnownModule reports whether key is a valid toggleable module for workspace kind.
func IsKnownModule(kind, key string) bool {
	for _, m := range moduleCatalog {
		if m.Kind == kind && m.Key == key {
			return true
		}
	}
	return false
}

// LegacyModuleDefault returns the baseline default when a workspace has no stored
// override row for key. Existing legacy workspaces (general_business, small_business,
// empty business_type, or legacy personal) keep all modules on.
func LegacyModuleDefault(kind, businessType, key string) bool {
	if kind != "business" {
		return true
	}
	keys, ok := businessTypeModules[strings.TrimSpace(businessType)]
	if !ok {
		return true
	}
	for _, k := range keys {
		if k == key {
			return true
		}
	}
	return false
}

// OnboardingV2EnabledModules computes the exact set of enabled modules for a newly
// provisioned v2 onboarding workspace according to plan 52.
//   - Personal: salary -> {salary}, freelance -> {gigs}, both -> {salary, gigs},
//     other or Personal provisioned alongside Business -> {} (basic Personal menu).
//   - Business: general_business -> {} (basic Business menu); known profiles -> businessTypeModules[profile].
func OnboardingV2EnabledModules(kind, purpose, profile string) map[string]bool {
	enabled := map[string]bool{}
	if kind == "personal" {
		if purpose == "personal" {
			switch profile {
			case "salary":
				enabled["salary"] = true
			case "freelance":
				enabled["gigs"] = true
			case "both":
				enabled["salary"] = true
				enabled["gigs"] = true
			}
		}
		return enabled
	}
	if kind == "business" {
		if keys, ok := businessTypeModules[strings.TrimSpace(profile)]; ok {
			for _, k := range keys {
				enabled[k] = true
			}
		}
		return enabled
	}
	return enabled
}

// seedNewWorkspaceModules persists any v2 starting defaults that differ from LegacyModuleDefault
// for a newly created workspace, inside the caller's transaction.
func seedNewWorkspaceModules(ctx context.Context, tx pgx.Tx, workspaceID, userID int64, kind, businessType string, ans onboardingV2Answer) error {
	enabled := OnboardingV2EnabledModules(kind, ans.Purpose, ans.Profile)
	for _, m := range moduleCatalog {
		if m.Kind != kind {
			continue
		}
		want := enabled[m.Key]
		if want == LegacyModuleDefault(kind, businessType, m.Key) {
			continue
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO workspace_modules (workspace_id, module_key, enabled, updated_by_user_id)
			VALUES ($1, $2, $3, $4)
			ON CONFLICT (workspace_id, module_key) DO NOTHING`,
			workspaceID, m.Key, want, userID,
		); err != nil {
			return err
		}
	}
	return nil
}
