package finance

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/auth"
	"github.com/rekordly/rekordly-api/internal/db"
)

// Modules are features a workspace can switch on or off. The business type
// chosen at onboarding decides which start on; the owner can change any of
// them in Settings → Features. Core pages (sales, invoices, customers, records,
// accounts, reports) are always on and are not modules.
//
// The single authoritative catalog and default policy live in internal/auth
// (workspace_modules_policy.go) so onboarding provisioning and Settings -> Features
// always agree.

var (
	ErrUnknownModule     = errors.New("that feature does not exist for this kind of space")
	ErrPlanFeatureLocked = errors.New("PLAN_FEATURE_LOCKED")
)

var moduleLabels = map[string]string{
	"pos":           "Point of sale",
	"store":         "Online store",
	"stock":         "Products & stock",
	"purchases":     "Purchases & bills",
	"procurement":   "Purchase orders & approvals",
	"budgets":       "Budgets",
	"wallets":       "Wallets",
	"accounting":    "Accounting",
	"ai_capture":    "AI assistant",
	"automation":    "Automation",
	"jobs":          "Jobs",
	"payroll":       "Payroll",
	"contractors":   "Contractors",
	"assets":        "Assets",
	"subscriptions": "Bills & subscriptions",
	"quotations":    "Quotations",
	"loans":         "Loans",
	"investments":   "Investments",
	"salary":        "Salary",
	"gigs":          "Gigs",
}

func ModuleLabel(key string) string {
	if lbl, ok := moduleLabels[strings.TrimSpace(key)]; ok {
		return lbl
	}
	return key
}

// IsModuleAllowedByPlan checks module.<key>.enabled on the workspace owner's account plan.
// If the plan has no explicit definition for the key, defaults to true.
func (s *Service) IsModuleAllowedByPlan(ctx context.Context, workspaceID int64, key string) (bool, error) {
	subj, _, err := s.ResolveSubjectForWorkspace(ctx, workspaceID)
	if err != nil {
		return false, err
	}
	snap, err := s.ResolveEntitlements(ctx, subj.ID)
	if err != nil {
		return false, err
	}
	if ent, ok := snap.Features[ModuleFeatureKey(key)]; ok {
		return ent.BoolValue, nil
	}
	return true, nil
}

func moduleKind(workspaceKind string) string {
	if workspaceKind == "business" {
		return "business"
	}
	return "personal"
}

func isKnownModule(kind, key string) bool {
	return auth.IsKnownModule(kind, key)
}

// moduleDefault says whether a module starts on for this kind of workspace and business type.
func moduleDefault(kind, businessType, key string) bool {
	return auth.LegacyModuleDefault(kind, businessType, key)
}

type WorkspaceModuleView struct {
	Key     string `json:"key"`
	Enabled bool   `json:"enabled"`
	// Allowed reports whether the workspace owner's current plan includes this module.
	Allowed bool `json:"allowed"`
	// Default is what the business type gives; Custom is true when the owner changed it.
	Default bool `json:"default"`
	Custom  bool `json:"custom"`
}

type WorkspaceModulesView struct {
	Kind         string                `json:"kind"`
	BusinessType string                `json:"business_type"`
	Modules      []WorkspaceModuleView `json:"modules"`
}

// GetWorkspaceModules lists every module for the workspace's kind with whether it is on and allowed by the plan.
func (s *Service) GetWorkspaceModules(ctx context.Context, workspaceID int64) (WorkspaceModulesView, error) {
	profile, err := s.queries.GetWorkspaceProfile(ctx, workspaceID)
	if err != nil {
		return WorkspaceModulesView{}, err
	}
	settings, err := s.queries.ListWorkspaceModuleSettings(ctx, workspaceID)
	if err != nil {
		return WorkspaceModulesView{}, err
	}
	chosen := make(map[string]bool, len(settings))
	for _, row := range settings {
		chosen[row.ModuleKey] = row.Enabled
	}

	var planFeatures map[FeatureKey]ResolvedEntitlement
	if subj, _, sErr := s.ResolveSubjectForWorkspace(ctx, workspaceID); sErr == nil {
		if snap, eErr := s.ResolveEntitlements(ctx, subj.ID); eErr == nil {
			planFeatures = snap.Features
		}
	}

	kind := moduleKind(profile.Kind)
	businessType := strings.TrimSpace(profile.BusinessType.String)
	out := WorkspaceModulesView{Kind: kind, BusinessType: businessType, Modules: []WorkspaceModuleView{}}
	for _, m := range auth.ModuleCatalog() {
		if m.Kind != kind {
			continue
		}
		allowed := true
		if ent, ok := planFeatures[ModuleFeatureKey(m.Key)]; ok {
			allowed = ent.BoolValue
		}
		def := moduleDefault(kind, businessType, m.Key)
		view := WorkspaceModuleView{Key: m.Key, Enabled: def, Allowed: allowed, Default: def}
		if enabled, ok := chosen[m.Key]; ok {
			view.Enabled = enabled
			view.Custom = enabled != def
		}
		if !allowed {
			view.Enabled = false
		}
		out.Modules = append(out.Modules, view)
	}
	return out, nil
}

// SetWorkspaceModule switches a module on or off. Setting it back to the
// business type's default removes the stored choice, so it follows the
// business type again.
func (s *Service) SetWorkspaceModule(ctx context.Context, workspaceID, userID int64, key string, enabled bool) (WorkspaceModulesView, error) {
	profile, err := s.queries.GetWorkspaceProfile(ctx, workspaceID)
	if err != nil {
		return WorkspaceModulesView{}, err
	}
	kind := moduleKind(profile.Kind)
	key = strings.TrimSpace(key)
	if !isKnownModule(kind, key) {
		return WorkspaceModulesView{}, ErrUnknownModule
	}
	if enabled {
		allowed, aErr := s.IsModuleAllowedByPlan(ctx, workspaceID, key)
		if aErr != nil {
			return WorkspaceModulesView{}, aErr
		}
		if !allowed {
			return WorkspaceModulesView{}, ErrPlanFeatureLocked
		}
	}
	if enabled == moduleDefault(kind, profile.BusinessType.String, key) {
		if err := s.queries.DeleteWorkspaceModuleSetting(ctx, db.DeleteWorkspaceModuleSettingParams{WorkspaceID: workspaceID, ModuleKey: key}); err != nil {
			return WorkspaceModulesView{}, err
		}
	} else if _, err := s.queries.UpsertWorkspaceModuleSetting(ctx, db.UpsertWorkspaceModuleSettingParams{
		WorkspaceID:     workspaceID,
		ModuleKey:       key,
		Enabled:         enabled,
		UpdatedByUserID: pgtype.Int8{Int64: userID, Valid: userID > 0},
	}); err != nil {
		return WorkspaceModulesView{}, err
	}
	return s.GetWorkspaceModules(ctx, workspaceID)
}

// ---------------- handlers ----------------

func (h *Handler) getWorkspaceModules(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_WORKSPACE", "message": err.Error()}})
		return
	}
	view, err := h.service.GetWorkspaceModules(c.Request.Context(), wsCtx.WorkspaceID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": view})
}

func (h *Handler) setWorkspaceModule(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_WORKSPACE", "message": err.Error()}})
		return
	}
	if !wsCtx.HasPermission("settings.manage") {
		c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "FORBIDDEN", "message": "You do not have permission to change features"}})
		return
	}
	var in struct {
		Enabled *bool `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || in.Enabled == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": "enabled must be true or false"}})
		return
	}
	view, err := h.service.SetWorkspaceModule(c.Request.Context(), wsCtx.WorkspaceID, wsCtx.UserID, c.Param("key"), *in.Enabled)
	if errors.Is(err, ErrUnknownModule) {
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "UNKNOWN_MODULE", "message": err.Error()}})
		return
	}
	if errors.Is(err, ErrPlanFeatureLocked) {
		lbl := ModuleLabel(c.Param("key"))
		c.JSON(http.StatusPaymentRequired, gin.H{"error": gin.H{
			"code":        "PLAN_FEATURE_LOCKED",
			"message":     "Upgrade to use " + lbl + ".",
			"module":      strings.TrimSpace(c.Param("key")),
			"upgrade_url": "/plans",
		}})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": view})
}
