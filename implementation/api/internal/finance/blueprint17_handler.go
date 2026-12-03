package finance

import (
	"crypto/subtle"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
)

func (h *Handler) RegisterBlueprint17Routes(group *gin.RouterGroup) {
	// Isolated Platform Admin Auth (platform_admins table — completely separate from customer users)
	adminAuth := group.Group("/admin/auth")
	{
		adminAuth.POST("/login", h.platformAdminLogin)
		adminAuth.POST("/logout", h.platformAdminLogout)
	}

	ops := group.Group("/admin/ops")
	ops.Use(func(c *gin.Context) {
		// If an isolated platform_admins session token is present, handle auth purely in requireAdminOps.
		if rawToken, _ := extractAdminSessionToken(c); rawToken != "" {
			c.Next()
			return
		}
		// Fallback for legacy CLI token or customer-session tests.
		if h.authMiddleware != nil {
			h.authMiddleware(c)
			return
		}
		c.Next()
	})
	{
		ops.GET("/overview", h.getAdminOpsOverview)
		ops.GET("/jobs", h.listAdminOutboxJobs)
		ops.POST("/jobs/:jobId/commands/retry", h.retryAdminOutboxJob)
		ops.GET("/flags", h.listAdminFeatureFlags)
		ops.PUT("/flags/:flagKey", h.updateAdminFeatureFlag)
		ops.GET("/maintenance", h.getAdminMaintenanceMode)
		ops.PUT("/maintenance", h.updateAdminMaintenanceMode)
		ops.POST("/reconcile", h.runAdminReconciliation)
		ops.GET("/deployments", h.listAdminDeployments)
		ops.POST("/deployments", h.createAdminDeployment)
		ops.GET("/backups/rehearsals", h.listAdminBackupRehearsals)
		ops.POST("/backups/rehearse", h.runAdminBackupRehearsal)
		ops.GET("/beta-cohort", h.listAdminBetaCohort)
		ops.POST("/beta-cohort", h.upsertAdminBetaCohort)
		ops.GET("/billing/paystack-plans", h.listPaystackRecurringPlans)
		ops.POST("/billing/sync-paystack-plans", h.syncPaystackRecurringPlans)

		// Platform Super-Admin Portal (admin.rekordly.com)
		ops.GET("/me", h.getPlatformAdminMe)
		ops.GET("/platform-overview", h.getPlatformOverview)
		ops.GET("/users", h.listPlatformUsers)
		ops.POST("/users/:userId/disable", h.disablePlatformUser)
		ops.POST("/users/:userId/enable", h.enablePlatformUser)
		ops.GET("/billing/subscriptions", h.listPlatformSubscriptions)
		ops.POST("/billing/subscriptions/:subjectId/resolve", h.resolvePlatformSubscription)
		ops.GET("/resources", h.getPlatformResources)
		ops.GET("/beta-waitlist", h.listBetaWaitlist)
		ops.PATCH("/beta-waitlist/:id", h.updateBetaWaitlistEntry)
		ops.GET("/contacts/details", h.getAdminContactDetails)
		ops.PUT("/contacts/details", h.updateAdminContactDetails)
		ops.GET("/contacts/inquiries", h.listContactInquiries)
		ops.PATCH("/contacts/inquiries/:id", h.updateContactInquiry)
		ops.GET("/queues/failed", h.listFailedPlatformQueues)
		ops.POST("/queues/retry", h.retryPlatformQueueItem)
		ops.GET("/audit-logs", h.listPlatformAdminAuditLogs)
	}
}

func (h *Handler) requireAdminOps(c *gin.Context) (WorkspaceContext, bool) {
	// 1. Primary path: isolated platform_admins session (rekordly_admin_session cookie or X-Admin-Session header).
	if rawToken, fromCookie := extractAdminSessionToken(c); rawToken != "" {
		if h.service == nil || h.service.pool == nil {
			c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "UNAUTHORIZED", "message": "admin authentication unavailable"}})
			return WorkspaceContext{}, false
		}
		admin, err := h.service.ResolvePlatformAdminSession(c.Request.Context(), rawToken)
		if err != nil {
			c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "UNAUTHORIZED", "message": "admin session expired or invalid"}})
			return WorkspaceContext{}, false
		}
		if fromCookie && isMutatingMethod(c.Request.Method) {
			if !verifyAdminCSRF(admin.CSRFToken, strings.TrimSpace(c.GetHeader("X-CSRF-Token"))) {
				c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "INVALID_CSRF", "message": "invalid or missing admin CSRF token"}})
				return WorkspaceContext{}, false
			}
		}
		c.Set(adminContextKey, admin)
		c.Request = c.Request.WithContext(withPlatformAdminID(c.Request.Context(), admin.ID))
		return WorkspaceContext{UserID: 0}, true
	}

	// 2. Fallback path: X-Admin-Ops-Token header or legacy WorkspaceContext (used by automated tests / ops scripts).
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil || wsCtx.UserID == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "UNAUTHORIZED", "message": "authentication required"}})
		return WorkspaceContext{}, false
	}
	if h.service != nil && h.service.adminOpsToken != "" {
		provided := strings.TrimSpace(c.GetHeader("X-Admin-Ops-Token"))
		if subtle.ConstantTimeCompare([]byte(provided), []byte(h.service.adminOpsToken)) == 1 {
			return wsCtx, true
		}
	}
	if h.service != nil && h.service.pool != nil {
		var isPlatformAdmin bool
		if h.service.pool.QueryRow(c.Request.Context(), `SELECT is_platform_admin FROM users WHERE id = $1 AND disabled_at IS NULL`, wsCtx.UserID).Scan(&isPlatformAdmin) == nil && isPlatformAdmin {
			return wsCtx, true
		}
	}
	for _, p := range wsCtx.Permissions {
		if p == "admin.recovery" {
			return wsCtx, true
		}
	}
	c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "FORBIDDEN", "message": "platform admin operations permission required"}})
	return WorkspaceContext{}, false
}

func (h *Handler) getAdminOpsOverview(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	res, err := h.service.GetAdminOpsOverview(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": res})
}

func (h *Handler) listPaystackRecurringPlans(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	plans, err := h.service.ListPaystackRecurringPlanStatus(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"plans": plans}})
}

func (h *Handler) syncPaystackRecurringPlans(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	synced, err := h.service.SyncPaystackRecurringPlans(c.Request.Context())
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	plans, err := h.service.ListPaystackRecurringPlanStatus(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"synced_count": synced, "plans": plans}})
}

func (h *Handler) listAdminOutboxJobs(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	limit64, _ := strconv.ParseInt(c.Query("limit"), 10, 32)
	items, err := h.service.ListAdminOutboxJobs(c.Request.Context(), int32(limit64))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": items})
}

func (h *Handler) retryAdminOutboxJob(c *gin.Context) {
	wsCtx, ok := h.requireAdminOps(c)
	if !ok {
		return
	}
	jid, _ := strconv.ParseInt(c.Param("jobId"), 10, 64)
	var in struct {
		Reason string `json:"reason" binding:"required"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	row, err := h.service.RetryAdminOutboxJob(c.Request.Context(), wsCtx.UserID, jid, in.Reason)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "RETRY_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": row})
}

func (h *Handler) listAdminFeatureFlags(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	flags, err := h.service.ListFeatureFlags(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": flags})
}

func (h *Handler) updateAdminFeatureFlag(c *gin.Context) {
	wsCtx, ok := h.requireAdminOps(c)
	if !ok {
		return
	}
	var in struct {
		EnabledInEnv     bool   `json:"enabled_in_env"`
		KillSwitchActive bool   `json:"kill_switch_active"`
		Reason           string `json:"reason" binding:"required"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	flag, err := h.service.UpdateFeatureFlag(c.Request.Context(), wsCtx.UserID, c.Param("flagKey"), in.EnabledInEnv, in.KillSwitchActive, in.Reason)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "FLAG_UPDATE_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": flag})
}

func (h *Handler) getAdminMaintenanceMode(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	mm, err := h.service.GetMaintenanceMode(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": mm})
}

func (h *Handler) updateAdminMaintenanceMode(c *gin.Context) {
	wsCtx, ok := h.requireAdminOps(c)
	if !ok {
		return
	}
	var in struct {
		Mode       string `json:"mode" binding:"required"`
		Scope      string `json:"scope"`
		Reason     string `json:"reason" binding:"required"`
		OwnerLabel string `json:"owner_label"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	mm, err := h.service.UpdateMaintenanceMode(c.Request.Context(), wsCtx.UserID, in.Mode, in.Scope, in.Reason, in.OwnerLabel)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "MAINTENANCE_UPDATE_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": mm})
}

func (h *Handler) runAdminReconciliation(c *gin.Context) {
	wsCtx, ok := h.requireAdminOps(c)
	if !ok {
		return
	}
	var in struct {
		WorkspaceID *int64 `json:"workspace_id"`
		Reason      string `json:"reason" binding:"required"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	rep, err := h.service.RunAdminReconciliation(c.Request.Context(), wsCtx.UserID, in.WorkspaceID, in.Reason)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "RECONCILE_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": rep})
}

func (h *Handler) listAdminDeployments(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	items, err := h.service.queries.ListDeploymentRecords(c.Request.Context(), 25)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": items})
}

func (h *Handler) createAdminDeployment(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	var in struct {
		Environment      string `json:"environment" binding:"required"`
		CommitSHA        string `json:"commit_sha" binding:"required"`
		ImageTag         string `json:"image_tag"`
		MigrationVersion string `json:"migration_version"`
		DeployedBy       string `json:"deployed_by"`
		Status           string `json:"status"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	rec, err := h.service.RecordDeployment(c.Request.Context(), in.Environment, in.CommitSHA, in.ImageTag, in.MigrationVersion, in.DeployedBy, in.Status)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "DEPLOYMENT_RECORD_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": rec})
}

func (h *Handler) listAdminBackupRehearsals(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	items, err := h.service.queries.ListBackupRehearsalRecords(c.Request.Context(), 25)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": items})
}

func (h *Handler) runAdminBackupRehearsal(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	var in struct {
		Environment string `json:"environment" binding:"required"`
		BackupID    string `json:"backup_id" binding:"required"`
		Source      string `json:"backup_source"`
		Checksum    string `json:"checksum_sha256" binding:"required"`
		RPOSeconds  int32  `json:"rpo_seconds"`
		RTOSeconds  int32  `json:"rto_seconds"`
		WorkspaceID *int64 `json:"workspace_id"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	rec, err := h.service.RecordBackupRehearsal(c.Request.Context(), in.Environment, in.BackupID, in.Source, in.Checksum, in.RPOSeconds, in.RTOSeconds, in.WorkspaceID)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "REHEARSAL_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": rec})
}

func (h *Handler) listAdminBetaCohort(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	items, err := h.service.queries.ListBetaCohortEntries(c.Request.Context(), 100)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": items})
}

func (h *Handler) upsertAdminBetaCohort(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	var in struct {
		WorkspaceID     int64    `json:"workspace_id" binding:"required"`
		Segment         string   `json:"segment" binding:"required"`
		UseCase         string   `json:"use_case" binding:"required"`
		ConsentAccepted bool     `json:"consent_accepted"`
		EnabledModules  []string `json:"enabled_modules"`
		PlanIntent      string   `json:"plan_intent"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	rec, err := h.service.UpsertBetaCohort(c.Request.Context(), in.WorkspaceID, in.Segment, in.UseCase, in.ConsentAccepted, in.EnabledModules, in.PlanIntent)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "BETA_COHORT_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": rec})
}
