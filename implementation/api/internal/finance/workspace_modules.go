package finance

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

// Modules are features a workspace can switch on or off. The business type
// chosen at onboarding decides which start on; the owner can change any of
// them in Settings → Features. Core pages (sales, invoices, customers, records,
// accounts, reports) are always on and are not modules.
//
// Only the owner's choices are stored (workspace_modules). Everything else
// follows the defaults below, so a new business type, or a new module, needs
// a change here and nowhere else.

var ErrUnknownModule = errors.New("that feature does not exist for this kind of space")

type moduleDef struct {
	Key  string
	Kind string // "business" or "personal"
}

// The order here is the order shown in Settings → Features.
var moduleCatalog = []moduleDef{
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

	{Key: "budgets", Kind: "personal"},
	{Key: "loans", Kind: "personal"},
	{Key: "investments", Kind: "personal"},
	{Key: "assets", Kind: "personal"},
	{Key: "ai_capture", Kind: "personal"},
	{Key: "salary", Kind: "personal"},
	{Key: "gigs", Kind: "personal"},
	{Key: "subscriptions", Kind: "personal"},
}

// Business types offered at onboarding and in Settings. Anything else
// (including the older "small_business" and "general_business", or no type)
// gets every module, so existing workspaces keep the pages they have today.
var businessTypeModules = map[string][]string{
	"retail":        {"pos", "stock", "purchases", "budgets", "ai_capture", "contractors", "payroll", "subscriptions"},
	"online_seller": {"store", "pos", "stock", "purchases", "ai_capture", "subscriptions"},
	"service":       {"purchases", "budgets", "ai_capture", "jobs", "contractors", "assets", "subscriptions"},
	"maker":         {"stock", "purchases", "budgets", "ai_capture", "jobs", "contractors", "assets", "subscriptions"},
	"rental":        {"purchases", "budgets", "ai_capture", "jobs", "contractors", "assets", "subscriptions"},
	"wholesale":     {"stock", "purchases", "procurement", "wallets", "accounting", "ai_capture", "payroll", "assets"},
}

func moduleKind(workspaceKind string) string {
	if workspaceKind == "business" {
		return "business"
	}
	return "personal"
}

func isKnownModule(kind, key string) bool {
	for _, m := range moduleCatalog {
		if m.Kind == kind && m.Key == key {
			return true
		}
	}
	return false
}

// moduleDefault says whether a module starts on for this kind of workspace and business type.
func moduleDefault(kind, businessType, key string) bool {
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

type WorkspaceModuleView struct {
	Key     string `json:"key"`
	Enabled bool   `json:"enabled"`
	// Default is what the business type gives; Custom is true when the owner changed it.
	Default bool `json:"default"`
	Custom  bool `json:"custom"`
}

type WorkspaceModulesView struct {
	Kind         string                `json:"kind"`
	BusinessType string                `json:"business_type"`
	Modules      []WorkspaceModuleView `json:"modules"`
}

// GetWorkspaceModules lists every module for the workspace's kind with whether it is on.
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
	kind := moduleKind(profile.Kind)
	businessType := strings.TrimSpace(profile.BusinessType.String)
	out := WorkspaceModulesView{Kind: kind, BusinessType: businessType, Modules: []WorkspaceModuleView{}}
	for _, m := range moduleCatalog {
		if m.Kind != kind {
			continue
		}
		def := moduleDefault(kind, businessType, m.Key)
		view := WorkspaceModuleView{Key: m.Key, Enabled: def, Default: def}
		if enabled, ok := chosen[m.Key]; ok {
			view.Enabled = enabled
			view.Custom = enabled != def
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
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": view})
}
