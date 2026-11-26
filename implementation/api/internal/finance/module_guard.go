package finance

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

type moduleRouteRule struct {
	prefix string
	module string
}

// moduleRouteRules maps API v1 route prefixes to their plan-gated module key.
// Reads (GET/HEAD/OPTIONS) and exports are NEVER blocked so users can always
// view or export existing records after a downgrade.
var moduleRouteRules = []moduleRouteRule{
	{"/api/v1/pos", "pos"},
	{"/api/v1/storefront", "store"},
	{"/api/v1/store", "store"},
	{"/api/v1/inventory", "stock"},
	{"/api/v1/stock-", "stock"},
	{"/api/v1/products", "stock"},
	{"/api/v1/catalogue", "stock"},
	{"/api/v1/purchases", "purchases"},
	{"/api/v1/supplier-bills", "purchases"},
	{"/api/v1/supplier-returns", "purchases"},
	{"/api/v1/supplier-advances", "purchases"},
	{"/api/v1/goods-receipts", "purchases"},
	{"/api/v1/procurement", "procurement"},
	{"/api/v1/purchase-requests", "procurement"},
	{"/api/v1/purchase-orders", "procurement"},
	{"/api/v1/budgets", "budgets"},
	{"/api/v1/budget-plans", "budgets"},
	{"/api/v1/wallets", "wallets"},
	{"/api/v1/ledger", "accounting"},
	{"/api/v1/periods", "accounting"},
	{"/api/v1/journal", "accounting"},
	{"/api/v1/chart-of-accounts", "accounting"},
	{"/api/v1/automation", "automation"},
	{"/api/v1/jobs", "jobs"},
	{"/api/v1/payroll", "payroll"},
	{"/api/v1/pay-runs", "payroll"},
	{"/api/v1/staff", "payroll"},
	{"/api/v1/contractors", "contractors"},
	{"/api/v1/assets", "assets"},
	{"/api/v1/recurring-bills", "subscriptions"},
	{"/api/v1/estimates", "quotations"},
	{"/api/v1/quotes", "quotations"},
	{"/api/v1/loans", "loans"},
	{"/api/v1/investments", "investments"},
}

func matchModuleForPath(path string) (string, bool) {
	for _, r := range moduleRouteRules {
		if path == r.prefix || strings.HasPrefix(path, r.prefix+"/") || (strings.HasSuffix(r.prefix, "-") && strings.HasPrefix(path, r.prefix)) {
			return r.module, true
		}
	}
	return "", false
}

// moduleWriteGuardMiddleware blocks mutating requests to modules not included in
// the workspace owner's current account plan with 402 PLAN_FEATURE_LOCKED.
// Reads (GET/HEAD/OPTIONS) and export actions are always permitted.
func (h *Handler) moduleWriteGuardMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		switch c.Request.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			c.Next()
			return
		}
		path := c.Request.URL.Path
		if strings.Contains(path, "/export") || strings.Contains(path, "/download") {
			c.Next()
			return
		}
		modKey, ok := matchModuleForPath(path)
		if !ok {
			c.Next()
			return
		}
		wsCtx, err := GetWorkspaceContext(c)
		if err != nil || wsCtx.WorkspaceID <= 0 {
			c.Next()
			return
		}
		allowed, err := h.service.IsModuleAllowedByPlan(c.Request.Context(), wsCtx.WorkspaceID, modKey)
		if err != nil {
			c.Next()
			return
		}
		if !allowed {
			lbl := ModuleLabel(modKey)
			c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{
				"error": gin.H{
					"code":        "PLAN_FEATURE_LOCKED",
					"message":     "Upgrade to use " + lbl + ".",
					"module":      modKey,
					"upgrade_url": "/plans",
				},
			})
			return
		}
		c.Next()
	}
}

// createBusinessWorkspace creates an additional business workspace for the signed-in user,
// enforcing business.owned.max on their account plan (409 PLAN_LIMIT_REACHED).
func (h *Handler) createBusinessWorkspace(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil || wsCtx.UserID <= 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "UNAUTHORIZED", "message": "Authentication required"}})
		return
	}
	var in struct {
		Name         string `json:"name" binding:"required"`
		BaseCurrency string `json:"base_currency"`
		Timezone     string `json:"timezone"`
		BusinessType string `json:"business_type"`
		Country      string `json:"country"`
	}
	if err := c.ShouldBindJSON(&in); err != nil || strings.TrimSpace(in.Name) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": "Workspace name is required"}})
		return
	}

	if err := h.service.CheckCanCreateBusinessWorkspace(c.Request.Context(), wsCtx.UserID); err != nil {
		if err == ErrPlanLimitReached {
			c.JSON(http.StatusConflict, gin.H{"error": gin.H{
				"code":        "PLAN_LIMIT_REACHED",
				"feature":     string(FeatBusinessOwnedMax),
				"message":     "You have reached the maximum number of businesses on your plan. Upgrade or add an extra business.",
				"upgrade_url": "/plans",
			}})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}

	name := strings.TrimSpace(in.Name)
	curr := strings.ToUpper(strings.TrimSpace(in.BaseCurrency))
	if curr == "" {
		curr = "NGN"
	}
	tz := strings.TrimSpace(in.Timezone)
	if tz == "" {
		tz = "Africa/Lagos"
	}
	slug := fmt.Sprintf("biz-%d-%d", wsCtx.UserID, time.Now().UnixNano())

	tx, err := h.service.pool.Begin(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	defer tx.Rollback(c.Request.Context())

	var newWSID int64
	if err := tx.QueryRow(c.Request.Context(), `
		INSERT INTO workspaces (kind, name, slug, base_currency, timezone, owner_user_id, business_type, country_code)
		VALUES ('business', $1, $2, $3, $4, $5, NULLIF($6, ''), NULLIF($7, ''))
		RETURNING id`, name, slug, curr, tz, wsCtx.UserID, strings.TrimSpace(in.BusinessType), strings.TrimSpace(in.Country)).Scan(&newWSID); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "CREATE_FAILED", "message": err.Error()}})
		return
	}

	var ownerRoleID int64
	if err := tx.QueryRow(c.Request.Context(), `
		INSERT INTO roles (workspace_id, code, name) VALUES ($1, 'owner', 'Owner') RETURNING id`, newWSID).Scan(&ownerRoleID); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "CREATE_FAILED", "message": err.Error()}})
		return
	}
	if _, err := tx.Exec(c.Request.Context(), `INSERT INTO role_permissions (role_id, permission_code) VALUES ($1, '*') ON CONFLICT DO NOTHING`, ownerRoleID); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "CREATE_FAILED", "message": err.Error()}})
		return
	}
	if _, err := tx.Exec(c.Request.Context(), `
		INSERT INTO memberships (workspace_id, user_id, role_id, is_owner, status)
		VALUES ($1, $2, $3, true, 'active')`, newWSID, wsCtx.UserID, ownerRoleID); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "CREATE_FAILED", "message": err.Error()}})
		return
	}

	if err := tx.Commit(c.Request.Context()); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "CREATE_FAILED", "message": err.Error()}})
		return
	}

	c.JSON(http.StatusCreated, gin.H{"data": gin.H{
		"workspace": gin.H{
			"id":            newWSID,
			"kind":          "business",
			"name":          name,
			"slug":          slug,
			"base_currency": curr,
			"timezone":      tz,
			"business_type": strings.TrimSpace(in.BusinessType),
			"country_code":  strings.TrimSpace(in.Country),
			"role_code":     "owner",
			"is_owner":      true,
		},
	}})
}
