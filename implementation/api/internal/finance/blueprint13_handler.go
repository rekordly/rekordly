package finance

import (
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/rekordly/rekordly-api/internal/billing"
	"github.com/rekordly/rekordly-api/internal/db"
)

func (h *Handler) RegisterBlueprint13Routes(publicV1, protected *gin.RouterGroup) {
	// Paystack webhook uses raw-body HMAC signature verification (not user session)
	publicV1.POST("/webhooks/paystack", h.paystackWebhook)

	// The plan catalogue and commercial mode are public: onboarding shows plans
	// before the user has a workspace, and neither reveals account data.
	publicV1.GET("/commercial-mode", h.getCommercialMode)
	publicV1.GET("/plans", h.listPlans)

	// Authenticated billing & entitlement endpoints
	protected.GET("/workspaces/:id/billing-subject", h.getWorkspaceBillingSubject)

	bs := protected.Group("/billing-subjects/:subjectId")
	{
		bs.GET("/subscription", h.getSubscription)
		bs.GET("/entitlements", h.getEntitlements)
		bs.GET("/usage", h.getUsage)
		bs.GET("/downgrade-impact", h.getDowngradeImpact)
		bs.POST("/checkout-intents", h.createCheckoutIntent)
		bs.POST("/subscription-change-quotes", h.createChangeQuote)
		bs.POST("/commands/change-plan", h.changePlan)
		bs.POST("/commands/cancel-subscription", h.cancelSubscription)
		bs.POST("/commands/resume-subscription", h.resumeSubscription)
		bs.POST("/commands/purchase-addon", h.purchaseAddon)
		bs.POST("/commands/transfer-ownership", h.transferBillingOwnership)
		bs.POST("/commands/refund", h.requestBillingRefund)
		bs.GET("/transactions", h.listBillingTransactions)
		bs.GET("/billing-documents", h.listBillingDocuments)
	}
	protected.GET("/checkout-intents/:intentId", h.verifyCheckoutIntent)
	protected.GET("/checkout-intents", h.verifyCheckoutByReference)
	protected.GET("/billing-documents/:docId/download", h.downloadBillingDocument)
}

func (h *Handler) requireSubjectAccess(c *gin.Context, requiredPerms ...string) (int64, int64, bool) {
	subjectID, err := strconv.ParseInt(c.Param("subjectId"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid billing subject id"}})
		return 0, 0, false
	}
	return h.requireBillingSubjectAccess(c, subjectID, requiredPerms...)
}

func (h *Handler) requireBillingSubjectAccess(c *gin.Context, subjectID int64, requiredPerms ...string) (int64, int64, bool) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil || wsCtx.UserID == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "UNAUTHORIZED", "message": "authentication required"}})
		return 0, 0, false
	}
	userID := wsCtx.UserID
	subj, err := h.service.queries.GetBillingSubjectByID(c.Request.Context(), subjectID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "billing subject not found"}})
		return 0, 0, false
	}
	if subj.OwnerUserID != userID {
		var allowed bool
		var qErr error
		if subj.SubjectType == "account" {
			// Member must hold requiredPerms in an active workspace owned by this account owner
			// (preferring the active X-Workspace-Id if it belongs to this owner).
			qErr = h.service.pool.QueryRow(c.Request.Context(), `
				SELECT EXISTS (
					SELECT 1
					FROM memberships wm
					JOIN workspaces w ON w.id = wm.workspace_id
					JOIN role_permissions rp ON rp.role_id = wm.role_id
					WHERE w.owner_user_id = $1 AND w.status = 'active'
					  AND wm.user_id = $2 AND wm.status = 'active'
					  AND ($4::bigint <= 0 OR w.id = $4)
					GROUP BY wm.id
					HAVING COALESCE(bool_or(rp.permission_code = '*'), false)
					    OR count(DISTINCT rp.permission_code) FILTER (WHERE rp.permission_code <> '*' AND rp.permission_code = ANY($3::text[])) = cardinality($3::text[])
				)`, subj.OwnerUserID, userID, requiredPerms, wsCtx.WorkspaceID).Scan(&allowed)
		} else {
			qErr = h.service.pool.QueryRow(c.Request.Context(), `
				SELECT COALESCE(bool_or(rp.permission_code = '*'), false)
				    OR count(DISTINCT rp.permission_code) FILTER (WHERE rp.permission_code <> '*') = cardinality($3::text[])
				FROM memberships wm
				JOIN role_permissions rp ON rp.role_id = wm.role_id
				WHERE wm.workspace_id = $1 AND wm.user_id = $2 AND wm.status = 'active'
				  AND (rp.permission_code = '*' OR rp.permission_code = ANY($3::text[]))`, subj.WorkspaceID.Int64, userID, requiredPerms).Scan(&allowed)
		}
		if qErr != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "BILLING_ACCESS_UNAVAILABLE", "message": "Unable to verify billing access."}})
			return 0, 0, false
		}
		if !allowed {
			c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "BILLING_PERMISSION_REQUIRED", "message": "billing permission required"}})
			return 0, 0, false
		}
	}
	return subjectID, userID, true
}

func (h *Handler) getCommercialMode(c *gin.Context) {
	res, err := h.service.GetCommercialMode(c.Request.Context())
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": res})
}

func (h *Handler) listPlans(c *gin.Context) {
	var isAddon *bool
	if raw := c.Query("is_addon"); raw != "" {
		b := raw == "true"
		isAddon = &b
	}
	res, err := h.service.ListPlans(c.Request.Context(), c.Query("subject_type"), isAddon)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	planIDs := make([]int64, 0, len(res))
	for _, plan := range res {
		planIDs = append(planIDs, plan.ID)
	}
	rows, err := h.service.pool.Query(c.Request.Context(), `
		SELECT plan.id, mapping.plan_version_id IS NOT NULL,
		       definition.feature_key, definition.grant_type, definition.bool_value, definition.int_value
		FROM plan_versions plan
		LEFT JOIN paystack_billing_plans mapping ON mapping.plan_version_id = plan.id
		LEFT JOIN plan_entitlement_definitions definition ON definition.plan_version_id = plan.id
		WHERE plan.id = ANY($1::bigint[])`, planIDs)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	defer rows.Close()
	mapped := make(map[int64]bool)
	limits := make(map[int64]map[string]int64)
	features := make(map[int64]map[string]bool)
	for rows.Next() {
		var id int64
		var recurring bool
		var feature, grantType *string
		var boolVal *bool
		var intVal *int64
		if err := rows.Scan(&id, &recurring, &feature, &grantType, &boolVal, &intVal); err != nil {
			writeBlueprint13Error(c, err)
			return
		}
		mapped[id] = recurring
		if feature == nil || grantType == nil {
			continue
		}
		switch *grantType {
		case "boolean":
			if boolVal != nil {
				if features[id] == nil {
					features[id] = make(map[string]bool)
				}
				features[id][*feature] = *boolVal
			}
		case "integer", "metered", "config":
			if intVal != nil {
				if limits[id] == nil {
					limits[id] = make(map[string]int64)
				}
				limits[id][*feature] = *intVal
			}
		}
	}
	if err := rows.Err(); err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	type planView struct {
		db.PlanVersion
		PriceMinor         string           `json:"price_minor"`
		AutoRenewAvailable bool             `json:"auto_renew_available"`
		Limits             map[string]int64 `json:"limits,omitempty"`
		Features           map[string]bool  `json:"features,omitempty"`
	}
	plans := make([]planView, 0, len(res))
	for _, plan := range res {
		plans = append(plans, planView{
			PlanVersion:        plan,
			PriceMinor:         strconv.FormatInt(plan.PriceMinor, 10),
			AutoRenewAvailable: !plan.IsAddon && plan.PriceMinor > 0 && mapped[plan.ID],
			Limits:             limits[plan.ID],
			Features:           features[plan.ID],
		})
	}
	c.JSON(http.StatusOK, gin.H{"data": plans})
}

func (h *Handler) getWorkspaceBillingSubject(c *gin.Context) {
	wsCtx, ok := requirePermission(c, "billing.view", "money.view")
	if !ok {
		return
	}
	subj, sub, err := h.service.ResolveSubjectForWorkspace(c.Request.Context(), wsCtx.WorkspaceID)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"subject": subj, "subscription": sub}})
}

func (h *Handler) getSubscription(c *gin.Context) {
	subjID, _, ok := h.requireSubjectAccess(c, "billing.view")
	if !ok {
		return
	}
	snap, err := h.service.ResolveEntitlements(c.Request.Context(), subjID)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	scheduled, err := h.service.getScheduledPlanChange(c.Request.Context(), snap.Subscription)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": struct {
		SubjectEntitlementSnapshot
		ScheduledChange *ScheduledPlanChange `json:"scheduled_change,omitempty"`
	}{SubjectEntitlementSnapshot: snap, ScheduledChange: scheduled}})
}

func (h *Handler) getEntitlements(c *gin.Context) {
	subjID, _, ok := h.requireSubjectAccess(c, "billing.view")
	if !ok {
		return
	}
	snap, err := h.service.ResolveEntitlements(c.Request.Context(), subjID)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{
		"commercial_mode":      snap.CommercialMode,
		"plan_code":            snap.Plan.PlanCode,
		"plan_version":         snap.Plan.Version,
		"entitlement_revision": snap.EntitlementRevision,
		"features":             snap.Features,
	}})
}

func (h *Handler) getUsage(c *gin.Context) {
	subjID, _, ok := h.requireSubjectAccess(c, "billing.view")
	if !ok {
		return
	}
	var wsID int64
	if wsCtx, err := GetWorkspaceContext(c); err == nil {
		wsID = wsCtx.WorkspaceID
	}
	res, err := h.service.GetUsageSummaryForWorkspace(c.Request.Context(), subjID, wsID)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": res})
}

func (h *Handler) getDowngradeImpact(c *gin.Context) {
	subjID, _, ok := h.requireSubjectAccess(c, "billing.view")
	if !ok {
		return
	}
	targetID, err := strconv.ParseInt(c.Query("target_plan_version"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "target_plan_version is required"}})
		return
	}
	res, err := h.service.GetDowngradeImpact(c.Request.Context(), subjID, targetID)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": res})
}

func (h *Handler) createCheckoutIntent(c *gin.Context) {
	subjID, userID, ok := h.requireSubjectAccess(c, "billing.manage_plan")
	if !ok {
		return
	}
	var in CreateCheckoutInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "VALIDATION_ERROR", "message": err.Error()}})
		return
	}
	res, err := h.service.CreateCheckoutIntent(c.Request.Context(), subjID, userID, c.GetHeader("Idempotency-Key"), in)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": res})
}

func (h *Handler) verifyCheckoutIntent(c *gin.Context) {
	intentID, err := strconv.ParseInt(c.Param("intentId"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid checkout intent id"}})
		return
	}
	intent, err := h.service.queries.GetCheckoutIntentByID(c.Request.Context(), intentID)
	h.verifyAuthorizedCheckout(c, intent, err)
}

func (h *Handler) verifyCheckoutByReference(c *gin.Context) {
	reference := c.Query("reference")
	if reference == "" || len(reference) > 128 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REFERENCE", "message": "A valid checkout reference is required."}})
		return
	}
	intent, err := h.service.queries.GetCheckoutIntentByReference(c.Request.Context(), reference)
	h.verifyAuthorizedCheckout(c, intent, err)
}

func (h *Handler) verifyAuthorizedCheckout(c *gin.Context, intent db.CheckoutIntent, err error) {
	if isNoRows(err) {
		writeBlueprint13Error(c, ErrNotFound)
		return
	}
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	if _, _, ok := h.requireBillingSubjectAccess(c, intent.BillingSubjectID, "billing.manage_plan"); !ok {
		return
	}
	res, err := h.service.VerifyCheckoutIntent(c.Request.Context(), intent.ID)
	if err == ErrPaymentConfirmPending {
		c.JSON(http.StatusAccepted, gin.H{"data": res})
		return
	}
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": res})
}

func (h *Handler) createChangeQuote(c *gin.Context) {
	subjID, _, ok := h.requireSubjectAccess(c, "billing.view", "billing.manage_plan")
	if !ok {
		return
	}
	var body struct {
		TargetPlanVersionID int64 `json:"target_plan_version_id" binding:"required"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "VALIDATION_ERROR", "message": err.Error()}})
		return
	}
	res, err := h.service.GetSubscriptionChangeQuote(c.Request.Context(), subjID, body.TargetPlanVersionID)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": res})
}

func (h *Handler) changePlan(c *gin.Context) {
	subjID, userID, ok := h.requireSubjectAccess(c, "billing.manage_plan")
	if !ok {
		return
	}
	var in ChangePlanInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "VALIDATION_ERROR", "message": err.Error()}})
		return
	}
	res, err := h.service.ChangePlan(c.Request.Context(), subjID, userID, c.GetHeader("Idempotency-Key"), in)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": res})
}

func (h *Handler) cancelSubscription(c *gin.Context) {
	subjID, _, ok := h.requireSubjectAccess(c, "billing.cancel_resume")
	if !ok {
		return
	}
	var body struct {
		Reason string `json:"reason"`
	}
	_ = c.ShouldBindJSON(&body)
	res, err := h.service.CancelSubscription(c.Request.Context(), subjID, body.Reason)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": res})
}

func (h *Handler) resumeSubscription(c *gin.Context) {
	subjID, _, ok := h.requireSubjectAccess(c, "billing.cancel_resume")
	if !ok {
		return
	}
	res, err := h.service.ResumeSubscription(c.Request.Context(), subjID)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": res})
}

func (h *Handler) purchaseAddon(c *gin.Context) {
	subjID, _, ok := h.requireSubjectAccess(c, "billing.purchase_addon")
	if !ok {
		return
	}
	var in PurchaseAddonInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "VALIDATION_ERROR", "message": err.Error()}})
		return
	}
	res, err := h.service.PurchaseAddon(c.Request.Context(), subjID, c.GetHeader("Idempotency-Key"), in)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": res})
}

func (h *Handler) transferBillingOwnership(c *gin.Context) {
	subjID, _, ok := h.requireSubjectAccess(c, "billing.manage_subjects")
	if !ok {
		return
	}
	var body struct {
		NewOwnerUserID int64  `json:"new_owner_user_id" binding:"required"`
		BillingName    string `json:"billing_name"`
		BillingEmail   string `json:"billing_email"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "VALIDATION_ERROR", "message": err.Error()}})
		return
	}
	res, err := h.service.OwnershipTransferBillingSubject(c.Request.Context(), subjID, body.NewOwnerUserID, body.BillingName, body.BillingEmail)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": res})
}

func (h *Handler) requestBillingRefund(c *gin.Context) {
	subjID, userID, ok := h.requireSubjectAccess(c, "billing.request_refund")
	if !ok {
		return
	}
	var in RequestRefundInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "VALIDATION_ERROR", "message": err.Error()}})
		return
	}
	res, err := h.service.RequestRefund(c.Request.Context(), subjID, userID, c.GetHeader("Idempotency-Key"), in)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": res})
}

func (h *Handler) listBillingTransactions(c *gin.Context) {
	subjID, _, ok := h.requireSubjectAccess(c, "billing.view_documents")
	if !ok {
		return
	}
	res, err := h.service.ListBillingTransactions(c.Request.Context(), subjID)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": res})
}

func (h *Handler) listBillingDocuments(c *gin.Context) {
	subjID, _, ok := h.requireSubjectAccess(c, "billing.view_documents")
	if !ok {
		return
	}
	res, err := h.service.ListBillingDocuments(c.Request.Context(), subjID)
	if err != nil {
		writeBlueprint13Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": res})
}

func (h *Handler) downloadBillingDocument(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil || wsCtx.UserID == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "UNAUTHORIZED", "message": "authentication required"}})
		return
	}
	userID := wsCtx.UserID
	docID, err := strconv.ParseInt(c.Param("docId"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid document id"}})
		return
	}
	doc, err := h.service.queries.GetBillingDocumentByID(c.Request.Context(), docID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "billing document not found"}})
		return
	}
	subj, err := h.service.queries.GetBillingSubjectByID(c.Request.Context(), doc.BillingSubjectID)
	if err != nil || subj.OwnerUserID != userID {
		c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "BILLING_PERMISSION_REQUIRED", "message": "only the billing owner can download billing documents"}})
		return
	}
	c.Header("Content-Type", "text/plain; charset=utf-8")
	c.Header("Content-Disposition", "attachment; filename="+doc.DocumentNumber+".txt")
	c.String(http.StatusOK, doc.ContentText)
}

func (h *Handler) paystackWebhook(c *gin.Context) {
	rawBody, err := io.ReadAll(io.LimitReader(c.Request.Body, 512*1024))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "BAD_REQUEST", "message": "unable to read request body"}})
		return
	}
	outcome, err := h.service.HandlePaystackWebhook(c.Request.Context(), rawBody, c.Request.Header)
	if err != nil {
		if errors.Is(err, billing.ErrInvalidWebhookSig) || errors.Is(err, ErrInvalidWebhookSignature) {
			c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "INVALID_SIGNATURE", "message": "invalid webhook signature"}})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "WEBHOOK_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"status": outcome}})
}

func writeBlueprint13Error(c *gin.Context, err error) {
	switch err {
	case billing.ErrSubscriptionCannotResume:
		c.JSON(http.StatusConflict, gin.H{"error": gin.H{"code": err.Error(), "message": "Paystack cannot restart this subscription. Your access continues through the paid period. You can choose a new plan when it ends."}})
	case ErrRecurringPlanChange:
		c.JSON(http.StatusConflict, gin.H{"error": gin.H{"code": err.Error(), "message": "Finish the current checkout or wait for the current recurring plan to end before starting another checkout."}})
	case ErrRecurringLinkPending:
		c.JSON(http.StatusConflict, gin.H{"error": gin.H{"code": err.Error(), "message": "Paystack is still linking this subscription. Try the change again shortly."}})
	case ErrPlanCheckoutRequired:
		c.JSON(http.StatusConflict, gin.H{"error": gin.H{"code": err.Error(), "message": "Use checkout to activate this paid plan or add-on."}})
	case ErrNotFound:
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": err.Error()}})
	case ErrFeatureNotIncluded, ErrPlanLimitReached, ErrEntitlementStale, ErrSubscriptionPastDue,
		ErrCheckoutNotAvailable, ErrPlanVersionUnavailable, ErrBillingPermissionRequired,
		ErrPaymentConfirmPending, ErrDowngradeRequiresSelect, billing.ErrProviderUnavailable:
		status := http.StatusForbidden
		if err == ErrCheckoutNotAvailable || err == ErrDowngradeRequiresSelect || err == ErrPlanVersionUnavailable {
			status = http.StatusConflict
		} else if err == ErrPaymentConfirmPending {
			status = http.StatusAccepted
		} else if err == billing.ErrProviderUnavailable {
			status = http.StatusServiceUnavailable
		}
		payload := gin.H{"code": err.Error(), "message": err.Error()}
		if err == ErrFeatureNotIncluded || err == ErrPlanLimitReached {
			payload["upgrade_url"] = "/plans"
		}
		c.JSON(status, gin.H{"error": payload})
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "BAD_REQUEST", "message": err.Error()}})
	}
}
