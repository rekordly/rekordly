package finance

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

type PlatformContactDetails struct {
	SupportEmail   string    `json:"support_email"`
	SalesEmail     string    `json:"sales_email"`
	SupportPhone   string    `json:"support_phone"`
	WhatsAppNumber string    `json:"whatsapp_number"`
	OfficeAddress  string    `json:"office_address"`
	BusinessHours  string    `json:"business_hours"`
	TwitterURL     string    `json:"twitter_url"`
	InstagramURL   string    `json:"instagram_url"`
	LinkedInURL    string    `json:"linkedin_url"`
	UpdatedAt      time.Time `json:"updated_at"`
}

func (s *Service) writePlatformAdminAudit(ctx context.Context, actorUserID int64, action, targetType, targetID, reason string, meta map[string]any) {
	if meta == nil {
		meta = map[string]any{}
	}
	raw, _ := json.Marshal(meta)
	var actorUserPtr, actorAdminPtr *int64
	if actorUserID > 0 {
		actorUserPtr = &actorUserID
	}
	if adminID := platformAdminIDFromCtx(ctx); adminID > 0 {
		actorAdminPtr = &adminID
	}
	_, _ = s.pool.Exec(ctx, `
		INSERT INTO platform_admin_audit_logs (actor_user_id, actor_admin_id, action, target_type, target_id, reason, metadata)
		VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		actorUserPtr, actorAdminPtr, action, targetType, targetID, strings.TrimSpace(reason), raw)
}

// GET /api/v1/admin/ops/me
func (h *Handler) getPlatformAdminMe(c *gin.Context) {
	wsCtx, ok := h.requireAdminOps(c)
	if !ok {
		return
	}
	if admin, isAdminSession := getPlatformAdminFromContext(c); isAdminSession {
		c.JSON(http.StatusOK, gin.H{"data": gin.H{
			"admin_id":          admin.ID,
			"user_id":           admin.ID,
			"email":             admin.Email,
			"display_name":      admin.FullName,
			"full_name":         admin.FullName,
			"role":              admin.Role,
			"is_platform_admin": true,
			"csrf_token":        admin.CSRFToken,
		}})
		return
	}
	var displayName, email string
	_ = h.service.pool.QueryRow(c.Request.Context(), `
		SELECT COALESCE(u.display_name, ''), COALESCE((
			SELECT ai.normalized_identifier FROM auth_identities ai
			WHERE ai.user_id = u.id AND ai.provider = 'email' AND ai.status = 'active'
			ORDER BY ai.id ASC LIMIT 1
		), '')
		FROM users u WHERE u.id = $1`, wsCtx.UserID).Scan(&displayName, &email)
	c.JSON(http.StatusOK, gin.H{"data": gin.H{
		"user_id":           wsCtx.UserID,
		"email":             email,
		"display_name":      displayName,
		"is_platform_admin": true,
	}})
}

// GET /api/v1/admin/ops/platform-overview
func (h *Handler) getPlatformOverview(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	ctx := c.Request.Context()
	var (
		totalUsers, newToday, new7d, new30d, disabledUsers   int64
		totalWS, personalWS, businessWS                      int64
		activePaidSubs, mrrMinor                             int64
		aiSpend30d, aiInTokens, aiCachedTokens               int64
		failedJobsCount, pendingBeta, openInquiries          int64
	)
	_ = h.service.pool.QueryRow(ctx, `
		SELECT COUNT(*),
		       COUNT(*) FILTER (WHERE created_at >= date_trunc('day', now())),
		       COUNT(*) FILTER (WHERE created_at >= now() - interval '7 days'),
		       COUNT(*) FILTER (WHERE created_at >= now() - interval '30 days'),
		       COUNT(*) FILTER (WHERE disabled_at IS NOT NULL)
		FROM users`).Scan(&totalUsers, &newToday, &new7d, &new30d, &disabledUsers)

	_ = h.service.pool.QueryRow(ctx, `
		SELECT COUNT(*),
		       COUNT(*) FILTER (WHERE kind = 'personal'),
		       COUNT(*) FILTER (WHERE kind = 'business')
		FROM workspaces`).Scan(&totalWS, &personalWS, &businessWS)

	_ = h.service.pool.QueryRow(ctx, `
		SELECT COUNT(*),
		       COALESCE(SUM(CASE pv.billing_interval
		           WHEN 'quarterly' THEN pv.price_minor / 3
		           WHEN 'half_yearly' THEN pv.price_minor / 6
		           WHEN 'yearly' THEN pv.price_minor / 12
		           ELSE pv.price_minor END), 0)
		FROM subscriptions s
		JOIN plan_versions pv ON pv.id = s.plan_version_id
		WHERE s.state IN ('active', 'trialing') AND pv.price_minor > 0`).Scan(&activePaidSubs, &mrrMinor)

	_ = h.service.pool.QueryRow(ctx, `
		SELECT COALESCE(SUM(estimated_cost_micro_usd), 0),
		       COALESCE(SUM(input_tokens), 0),
		       COALESCE(SUM(cached_tokens), 0)
		FROM ai_provider_usage_logs
		WHERE created_at >= now() - interval '30 days'`).Scan(&aiSpend30d, &aiInTokens, &aiCachedTokens)

	var cacheHitRate float64
	if aiInTokens > 0 {
		cacheHitRate = float64(aiCachedTokens) / float64(aiInTokens)
	}

	_ = h.service.pool.QueryRow(ctx, `
		SELECT (SELECT COUNT(*) FROM outbox_jobs WHERE status = 'failed')
		     + (SELECT COUNT(*) FROM notification_deliveries WHERE status = 'failed')
		     + (SELECT COUNT(*) FROM failed_jobs WHERE status = 'open')`).Scan(&failedJobsCount)

	_ = h.service.pool.QueryRow(ctx, `SELECT COUNT(*) FROM beta_waitlist_entries WHERE status = 'pending'`).Scan(&pendingBeta)
	_ = h.service.pool.QueryRow(ctx, `SELECT COUNT(*) FROM contact_inquiries WHERE status IN ('new', 'in_progress')`).Scan(&openInquiries)

	c.JSON(http.StatusOK, gin.H{"data": gin.H{
		"total_users":               totalUsers,
		"new_users_today":           newToday,
		"new_users_7d":              new7d,
		"new_users_30d":             new30d,
		"disabled_users":            disabledUsers,
		"total_workspaces":          totalWS,
		"personal_workspaces":       personalWS,
		"business_workspaces":       businessWS,
		"active_paid_subscriptions": activePaidSubs,
		"mrr_minor":                 mrrMinor,
		"ai_spend_30d_micro_usd":    aiSpend30d,
		"ai_cache_hit_rate":         cacheHitRate,
		"failed_jobs_count":         failedJobsCount,
		"pending_beta_waitlist":     pendingBeta,
		"open_contact_inquiries":    openInquiries,
	}})
}

// GET /api/v1/admin/ops/users?q=&status=&limit=50&offset=0
func (h *Handler) listPlatformUsers(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	ctx := c.Request.Context()
	q := strings.TrimSpace(c.Query("q"))
	status := strings.ToLower(strings.TrimSpace(c.Query("status")))
	limit, _ := strconv.Atoi(c.Query("limit"))
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	offset, _ := strconv.Atoi(c.Query("offset"))
	if offset < 0 {
		offset = 0
	}
	like := "%" + q + "%"

	var total int64
	_ = h.service.pool.QueryRow(ctx, `
		SELECT COUNT(*)
		FROM users u
		WHERE ($1 = '' OR u.display_name ILIKE $2 OR u.whatsapp_phone ILIKE $2 OR EXISTS (
			SELECT 1 FROM auth_identities ai WHERE ai.user_id = u.id AND ai.normalized_identifier ILIKE $2
		))
		  AND ($3 = '' OR $3 = 'all' OR ($3 = 'disabled' AND u.disabled_at IS NOT NULL) OR ($3 = 'active' AND u.disabled_at IS NULL))`,
		q, like, status).Scan(&total)

	rows, err := h.service.pool.Query(ctx, `
		SELECT u.id, COALESCE(u.display_name, ''),
		       COALESCE((SELECT ai.normalized_identifier FROM auth_identities ai WHERE ai.user_id = u.id AND ai.provider = 'email' AND ai.status = 'active' ORDER BY ai.id ASC LIMIT 1), ''),
		       COALESCE(u.whatsapp_phone, ''), u.is_platform_admin, u.disabled_at, u.disabled_reason,
		       (SELECT COUNT(*) FROM memberships m WHERE m.user_id = u.id AND m.status = 'active'),
		       COALESCE((
		           SELECT pv.plan_code FROM billing_subjects bs
		           JOIN subscriptions s ON s.billing_subject_id = bs.id
		           JOIN plan_versions pv ON pv.id = s.plan_version_id
		           WHERE bs.owner_user_id = u.id
		           ORDER BY s.id DESC LIMIT 1
		       ), 'free'),
		       COALESCE((
		           SELECT s.state FROM billing_subjects bs
		           JOIN subscriptions s ON s.billing_subject_id = bs.id
		           WHERE bs.owner_user_id = u.id
		           ORDER BY s.id DESC LIMIT 1
		       ), 'active'),
		       u.created_at
		FROM users u
		WHERE ($1 = '' OR u.display_name ILIKE $2 OR u.whatsapp_phone ILIKE $2 OR EXISTS (
			SELECT 1 FROM auth_identities ai WHERE ai.user_id = u.id AND ai.normalized_identifier ILIKE $2
		))
		  AND ($3 = '' OR $3 = 'all' OR ($3 = 'disabled' AND u.disabled_at IS NOT NULL) OR ($3 = 'active' AND u.disabled_at IS NULL))
		ORDER BY u.id DESC
		LIMIT $4 OFFSET $5`, q, like, status, limit, offset)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	defer rows.Close()

	users := make([]gin.H, 0)
	for rows.Next() {
		var (
			id, wsCount                                  int64
			name, email, waPhone, disabledReason         string
			planCode, subStatus                          string
			isAdmin                                      bool
			disabledAt                                   *time.Time
			createdAt                                    time.Time
		)
		if rows.Scan(&id, &name, &email, &waPhone, &isAdmin, &disabledAt, &disabledReason, &wsCount, &planCode, &subStatus, &createdAt) == nil {
			users = append(users, gin.H{
				"id":                  id,
				"display_name":        name,
				"email":               email,
				"whatsapp_phone":      waPhone,
				"is_platform_admin":   isAdmin,
				"disabled_at":         disabledAt,
				"disabled_reason":     disabledReason,
				"workspace_count":     wsCount,
				"plan_code":           planCode,
				"subscription_status": subStatus,
				"created_at":          createdAt,
			})
		}
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"total": total, "users": users}})
}

// POST /api/v1/admin/ops/users/:userId/disable
func (h *Handler) disablePlatformUser(c *gin.Context) {
	wsCtx, ok := h.requireAdminOps(c)
	if !ok {
		return
	}
	targetID, err := strconv.ParseInt(c.Param("userId"), 10, 64)
	if err != nil || targetID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_USER_ID", "message": "invalid user id"}})
		return
	}
	if targetID == wsCtx.UserID {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": gin.H{"code": "CANNOT_DISABLE_SELF", "message": "you cannot disable your own admin account"}})
		return
	}
	var in struct {
		Reason string `json:"reason"`
	}
	_ = c.ShouldBindJSON(&in)
	reason := strings.TrimSpace(in.Reason)
	if reason == "" {
		reason = "Disabled by platform administrator"
	}

	tag, err := h.service.pool.Exec(c.Request.Context(), `
		UPDATE users SET disabled_at = now(), disabled_reason = $2 WHERE id = $1`, targetID, reason)
	if err != nil || tag.RowsAffected() == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "user not found"}})
		return
	}
	// Revoke all active sessions immediately.
	_, _ = h.service.pool.Exec(c.Request.Context(), `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, targetID)
	h.service.writePlatformAdminAudit(c.Request.Context(), wsCtx.UserID, "user.disabled", "user", strconv.FormatInt(targetID, 10), reason, nil)
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"user_id": targetID, "disabled": true, "reason": reason}})
}

// POST /api/v1/admin/ops/users/:userId/enable
func (h *Handler) enablePlatformUser(c *gin.Context) {
	wsCtx, ok := h.requireAdminOps(c)
	if !ok {
		return
	}
	targetID, err := strconv.ParseInt(c.Param("userId"), 10, 64)
	if err != nil || targetID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_USER_ID", "message": "invalid user id"}})
		return
	}
	var in struct {
		Reason string `json:"reason"`
	}
	_ = c.ShouldBindJSON(&in)
	tag, err := h.service.pool.Exec(c.Request.Context(), `
		UPDATE users SET disabled_at = NULL, disabled_reason = '' WHERE id = $1`, targetID)
	if err != nil || tag.RowsAffected() == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": gin.H{"code": "NOT_FOUND", "message": "user not found"}})
		return
	}
	h.service.writePlatformAdminAudit(c.Request.Context(), wsCtx.UserID, "user.enabled", "user", strconv.FormatInt(targetID, 10), in.Reason, nil)
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"user_id": targetID, "disabled": false}})
}

// GET /api/v1/admin/ops/billing/subscriptions
func (h *Handler) listPlatformSubscriptions(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	ctx := c.Request.Context()
	status := strings.ToLower(strings.TrimSpace(c.Query("status")))
	limit, _ := strconv.Atoi(c.Query("limit"))
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	offset, _ := strconv.Atoi(c.Query("offset"))
	if offset < 0 {
		offset = 0
	}

	var total int64
	_ = h.service.pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM subscriptions s
		WHERE ($1 = '' OR $1 = 'all' OR s.state = $1)`, status).Scan(&total)

	rows, err := h.service.pool.Query(ctx, `
		SELECT bs.id, COALESCE(bs.owner_user_id, 0), COALESCE(bs.billing_email, ''),
		       pv.plan_code, pv.tier_code, s.state, pv.price_minor, pv.currency,
		       s.paid_through_at, NOT COALESCE(s.cancel_at_period_end, false), s.updated_at
		FROM subscriptions s
		JOIN billing_subjects bs ON bs.id = s.billing_subject_id
		JOIN plan_versions pv ON pv.id = s.plan_version_id
		WHERE ($1 = '' OR $1 = 'all' OR s.state = $1)
		ORDER BY s.updated_at DESC
		LIMIT $2 OFFSET $3`, status, limit, offset)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	defer rows.Close()

	subs := make([]gin.H, 0)
	for rows.Next() {
		var (
			subjectID, ownerID, amountMinor        int64
			email, planCode, tierCode, st, curr    string
			paidThrough                            *time.Time
			autoRenew                              bool
			updatedAt                              time.Time
		)
		if rows.Scan(&subjectID, &ownerID, &email, &planCode, &tierCode, &st, &amountMinor, &curr, &paidThrough, &autoRenew, &updatedAt) == nil {
			subs = append(subs, gin.H{
				"subject_id":      subjectID,
				"owner_user_id":   ownerID,
				"owner_email":     email,
				"plan_code":       planCode,
				"tier_code":       tierCode,
				"status":          st,
				"amount_minor":    amountMinor,
				"currency":        curr,
				"paid_through_at": paidThrough,
				"auto_renew":      autoRenew,
				"updated_at":      updatedAt,
			})
		}
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"total": total, "subscriptions": subs}})
}

// POST /api/v1/admin/ops/billing/subscriptions/:subjectId/resolve
func (h *Handler) resolvePlatformSubscription(c *gin.Context) {
	wsCtx, ok := h.requireAdminOps(c)
	if !ok {
		return
	}
	subjectID, err := strconv.ParseInt(c.Param("subjectId"), 10, 64)
	if err != nil || subjectID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_SUBJECT_ID", "message": "invalid billing subject id"}})
		return
	}
	var in struct {
		PlanCode        string `json:"plan_code"`
		PaidThroughDays int    `json:"paid_through_days"`
		BonusAICredits  int64  `json:"bonus_ai_credits"`
		Reason          string `json:"reason"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	ctx := c.Request.Context()

	if code := strings.TrimSpace(in.PlanCode); code != "" {
		var pvID int64
		if err := h.service.pool.QueryRow(ctx, `SELECT id FROM plan_versions WHERE plan_code = $1 ORDER BY version_number DESC LIMIT 1`, code).Scan(&pvID); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_PLAN", "message": "plan_code not found"}})
			return
		}
		_, err = h.service.pool.Exec(ctx, `
			UPDATE subscriptions
			SET plan_version_id = $2, state = 'active', updated_at = now()
			WHERE billing_subject_id = $1`, subjectID, pvID)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "UPDATE_FAILED", "message": err.Error()}})
			return
		}
	}

	if in.PaidThroughDays > 0 {
		_, _ = h.service.pool.Exec(ctx, `
			UPDATE subscriptions
			SET state = 'active',
			    paid_through_at = GREATEST(COALESCE(paid_through_at, now()), now()) + ($2 || ' days')::interval,
			    updated_at = now()
			WHERE billing_subject_id = $1`, subjectID, strconv.Itoa(in.PaidThroughDays))
	}

	if in.BonusAICredits > 0 {
		_, _ = h.service.pool.Exec(ctx, `
			INSERT INTO entitlement_overrides (billing_subject_id, feature_key, override_mode, numeric_value, reason, expires_at)
			VALUES ($1, 'ai.draft.monthly', 'add', $2, $3, now() + interval '30 days')`,
			subjectID, in.BonusAICredits, strings.TrimSpace(in.Reason))
	}

	h.service.InvalidateSubjectCache(subjectID)
	h.service.writePlatformAdminAudit(ctx, wsCtx.UserID, "billing.subscription_resolved", "billing_subject", strconv.FormatInt(subjectID, 10), in.Reason, map[string]any{
		"plan_code": in.PlanCode, "paid_through_days": in.PaidThroughDays, "bonus_ai_credits": in.BonusAICredits,
	})
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"subject_id": subjectID, "resolved": true}})
}

// GET /api/v1/admin/ops/resources
func (h *Handler) getPlatformResources(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	ctx := c.Request.Context()
	var totalReqs, totalTokens, cacheTokens, totalCost int64
	_ = h.service.pool.QueryRow(ctx, `
		SELECT COUNT(*), COALESCE(SUM(input_tokens + output_tokens), 0),
		       COALESCE(SUM(cached_tokens), 0), COALESCE(SUM(estimated_cost_micro_usd), 0)
		FROM ai_provider_usage_logs
		WHERE created_at >= now() - interval '30 days'`).Scan(&totalReqs, &totalTokens, &cacheTokens, &totalCost)

	byProvider := make([]gin.H, 0)
	pRows, err := h.service.pool.Query(ctx, `
		SELECT provider, COUNT(*), COALESCE(SUM(input_tokens + output_tokens), 0), COALESCE(SUM(estimated_cost_micro_usd), 0)
		FROM ai_provider_usage_logs
		WHERE created_at >= now() - interval '30 days'
		GROUP BY provider ORDER BY SUM(estimated_cost_micro_usd) DESC`)
	if err == nil {
		for pRows.Next() {
			var prov string
			var reqs, toks, cost int64
			if pRows.Scan(&prov, &reqs, &toks, &cost) == nil {
				byProvider = append(byProvider, gin.H{"provider": prov, "requests": reqs, "tokens": toks, "cost_micro_usd": cost})
			}
		}
		pRows.Close()
	}

	topWS := make([]gin.H, 0)
	wRows, err := h.service.pool.Query(ctx, `
		SELECT w.id, w.name, w.kind,
		       (SELECT COUNT(*) FROM money_transactions mt WHERE mt.workspace_id = w.id),
		       (SELECT COUNT(*) FROM ai_provider_usage_logs al WHERE al.workspace_id = w.id AND al.created_at >= now() - interval '30 days'),
		       COALESCE((SELECT SUM(f.byte_size) FROM files f WHERE f.workspace_id = w.id AND f.deletion_status = 'active'), 0)
		FROM workspaces w
		ORDER BY w.id DESC
		LIMIT 20`)
	if err == nil {
		for wRows.Next() {
			var wsID, recCnt, aiCnt, bytes int64
			var name, kind string
			if wRows.Scan(&wsID, &name, &kind, &recCnt, &aiCnt, &bytes) == nil {
				topWS = append(topWS, gin.H{
					"workspace_id": wsID, "name": name, "kind": kind,
					"records_count": recCnt, "ai_requests_30d": aiCnt, "storage_bytes": bytes,
				})
			}
		}
		wRows.Close()
	}

	c.JSON(http.StatusOK, gin.H{"data": gin.H{
		"ai_30d": gin.H{
			"total_requests":           totalReqs,
			"total_tokens":             totalTokens,
			"cache_hit_tokens":         cacheTokens,
			"estimated_cost_micro_usd": totalCost,
			"by_provider":              byProvider,
		},
		"top_workspaces": topWS,
		"providers":      h.service.GetSystemProvidersStatus(),
	}})
}

// Public & Admin Beta Waitlist
func (h *Handler) submitPublicBetaWaitlist(c *gin.Context) {
	var in struct {
		Email        string `json:"email" binding:"required"`
		FullName     string `json:"full_name"`
		Phone        string `json:"phone"`
		BusinessName string `json:"business_name"`
		UseCase      string `json:"use_case"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	email := strings.ToLower(strings.TrimSpace(in.Email))
	if !strings.Contains(email, "@") {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_EMAIL", "message": "valid email is required"}})
		return
	}
	useCase := strings.ToLower(strings.TrimSpace(in.UseCase))
	if useCase == "" {
		useCase = "business"
	}
	var id int64
	err := h.service.pool.QueryRow(c.Request.Context(), `
		INSERT INTO beta_waitlist_entries (email, full_name, phone, business_name, use_case)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (email) DO UPDATE
		SET full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), beta_waitlist_entries.full_name),
		    phone = COALESCE(NULLIF(EXCLUDED.phone, ''), beta_waitlist_entries.phone),
		    business_name = COALESCE(NULLIF(EXCLUDED.business_name, ''), beta_waitlist_entries.business_name),
		    use_case = EXCLUDED.use_case,
		    updated_at = now()
		RETURNING id`, email, strings.TrimSpace(in.FullName), strings.TrimSpace(in.Phone), strings.TrimSpace(in.BusinessName), useCase).Scan(&id)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "WAITLIST_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"id": id, "email": email, "status": "pending"}})
}

func (h *Handler) listBetaWaitlist(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	status := strings.ToLower(strings.TrimSpace(c.Query("status")))
	q := strings.TrimSpace(c.Query("q"))
	like := "%" + q + "%"
	rows, err := h.service.pool.Query(c.Request.Context(), `
		SELECT id, email, full_name, phone, business_name, use_case, status, notes, invited_at, created_at
		FROM beta_waitlist_entries
		WHERE ($1 = '' OR $1 = 'all' OR status = $1)
		  AND ($2 = '' OR email ILIKE $3 OR full_name ILIKE $3 OR business_name ILIKE $3)
		ORDER BY created_at DESC LIMIT 100`, status, q, like)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	defer rows.Close()
	entries := make([]gin.H, 0)
	for rows.Next() {
		var id int64
		var email, name, phone, biz, uc, st, notes string
		var invitedAt *time.Time
		var createdAt time.Time
		if rows.Scan(&id, &email, &name, &phone, &biz, &uc, &st, &notes, &invitedAt, &createdAt) == nil {
			entries = append(entries, gin.H{
				"id": id, "email": email, "full_name": name, "phone": phone, "business_name": biz,
				"use_case": uc, "status": st, "notes": notes, "invited_at": invitedAt, "created_at": createdAt,
			})
		}
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"entries": entries}})
}

func (h *Handler) updateBetaWaitlistEntry(c *gin.Context) {
	wsCtx, ok := h.requireAdminOps(c)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid waitlist id"}})
		return
	}
	var in struct {
		Status string `json:"status" binding:"required"`
		Notes  string `json:"notes"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	st := strings.ToLower(strings.TrimSpace(in.Status))
	tag, err := h.service.pool.Exec(c.Request.Context(), `
		UPDATE beta_waitlist_entries
		SET status = $2,
		    notes = $3,
		    invited_at = CASE WHEN $2 = 'invited' AND invited_at IS NULL THEN now() ELSE invited_at END,
		    updated_at = now()
		WHERE id = $1`, id, st, strings.TrimSpace(in.Notes))
	if err != nil || tag.RowsAffected() == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "UPDATE_FAILED", "message": "invalid status or entry not found"}})
		return
	}
	h.service.writePlatformAdminAudit(c.Request.Context(), wsCtx.UserID, "beta_waitlist.updated", "beta_waitlist", strconv.FormatInt(id, 10), in.Notes, map[string]any{"status": st})
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"id": id, "status": st, "notes": strings.TrimSpace(in.Notes)}})
}

// Public & Admin Contact Details + Contact Inquiries
func (s *Service) getPlatformContactDetails(ctx context.Context) (PlatformContactDetails, error) {
	var d PlatformContactDetails
	err := s.pool.QueryRow(ctx, `
		SELECT support_email, sales_email, support_phone, whatsapp_number, office_address,
		       business_hours, twitter_url, instagram_url, linkedin_url, updated_at
		FROM platform_contact_settings WHERE id = 1`).Scan(
		&d.SupportEmail, &d.SalesEmail, &d.SupportPhone, &d.WhatsAppNumber, &d.OfficeAddress,
		&d.BusinessHours, &d.TwitterURL, &d.InstagramURL, &d.LinkedInURL, &d.UpdatedAt)
	return d, err
}

func (h *Handler) getPublicContactDetails(c *gin.Context) {
	d, err := h.service.getPlatformContactDetails(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": d})
}

func (h *Handler) getAdminContactDetails(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	d, err := h.service.getPlatformContactDetails(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": d})
}

func (h *Handler) updateAdminContactDetails(c *gin.Context) {
	wsCtx, ok := h.requireAdminOps(c)
	if !ok {
		return
	}
	var in PlatformContactDetails
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	var updatedByUserPtr, updatedByAdminPtr *int64
	if wsCtx.UserID > 0 {
		updatedByUserPtr = &wsCtx.UserID
	}
	if adminID := platformAdminIDFromCtx(c.Request.Context()); adminID > 0 {
		updatedByAdminPtr = &adminID
	}
	_, err := h.service.pool.Exec(c.Request.Context(), `
		UPDATE platform_contact_settings
		SET support_email = $1, sales_email = $2, support_phone = $3, whatsapp_number = $4,
		    office_address = $5, business_hours = $6, twitter_url = $7, instagram_url = $8,
		    linkedin_url = $9, updated_by_user_id = $10, updated_by_admin_id = $11, updated_at = now()
		WHERE id = 1`,
		strings.TrimSpace(in.SupportEmail), strings.TrimSpace(in.SalesEmail), strings.TrimSpace(in.SupportPhone),
		strings.TrimSpace(in.WhatsAppNumber), strings.TrimSpace(in.OfficeAddress), strings.TrimSpace(in.BusinessHours),
		strings.TrimSpace(in.TwitterURL), strings.TrimSpace(in.InstagramURL), strings.TrimSpace(in.LinkedInURL), updatedByUserPtr, updatedByAdminPtr)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "UPDATE_FAILED", "message": err.Error()}})
		return
	}
	h.service.writePlatformAdminAudit(c.Request.Context(), wsCtx.UserID, "contacts.details_updated", "platform_contact_settings", "1", "", nil)
	updated, _ := h.service.getPlatformContactDetails(c.Request.Context())
	c.JSON(http.StatusOK, gin.H{"data": updated})
}

func (h *Handler) submitPublicContactInquiry(c *gin.Context) {
	var in struct {
		FullName string `json:"full_name" binding:"required"`
		Email    string `json:"email" binding:"required"`
		Phone    string `json:"phone"`
		Company  string `json:"company"`
		Subject  string `json:"subject"`
		Message  string `json:"message" binding:"required"`
		Source   string `json:"source"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	source := strings.TrimSpace(in.Source)
	if source == "" {
		source = "website"
	}
	var id int64
	err := h.service.pool.QueryRow(c.Request.Context(), `
		INSERT INTO contact_inquiries (full_name, email, phone, company, subject, message, source)
		VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
		strings.TrimSpace(in.FullName), strings.ToLower(strings.TrimSpace(in.Email)), strings.TrimSpace(in.Phone),
		strings.TrimSpace(in.Company), strings.TrimSpace(in.Subject), strings.TrimSpace(in.Message), source).Scan(&id)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INQUIRY_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": gin.H{"id": id, "status": "new"}})
}

func (h *Handler) listContactInquiries(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	status := strings.ToLower(strings.TrimSpace(c.Query("status")))
	q := strings.TrimSpace(c.Query("q"))
	like := "%" + q + "%"
	rows, err := h.service.pool.Query(c.Request.Context(), `
		SELECT id, full_name, email, phone, company, subject, message, source, status, admin_notes, resolved_at, created_at
		FROM contact_inquiries
		WHERE ($1 = '' OR $1 = 'all' OR status = $1)
		  AND ($2 = '' OR full_name ILIKE $3 OR email ILIKE $3 OR subject ILIKE $3 OR message ILIKE $3)
		ORDER BY created_at DESC LIMIT 100`, status, q, like)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	defer rows.Close()
	items := make([]gin.H, 0)
	for rows.Next() {
		var id int64
		var name, email, phone, company, subj, msg, src, st, notes string
		var resolvedAt *time.Time
		var createdAt time.Time
		if rows.Scan(&id, &name, &email, &phone, &company, &subj, &msg, &src, &st, &notes, &resolvedAt, &createdAt) == nil {
			items = append(items, gin.H{
				"id": id, "full_name": name, "email": email, "phone": phone, "company": company,
				"subject": subj, "message": msg, "source": src, "status": st, "admin_notes": notes,
				"resolved_at": resolvedAt, "created_at": createdAt,
			})
		}
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"inquiries": items}})
}

func (h *Handler) updateContactInquiry(c *gin.Context) {
	wsCtx, ok := h.requireAdminOps(c)
	if !ok {
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid inquiry id"}})
		return
	}
	var in struct {
		Status     string `json:"status" binding:"required"`
		AdminNotes string `json:"admin_notes"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	st := strings.ToLower(strings.TrimSpace(in.Status))
	tag, err := h.service.pool.Exec(c.Request.Context(), `
		UPDATE contact_inquiries
		SET status = $2, admin_notes = $3,
		    resolved_at = CASE WHEN $2 = 'resolved' AND resolved_at IS NULL THEN now() ELSE resolved_at END,
		    updated_at = now()
		WHERE id = $1`, id, st, strings.TrimSpace(in.AdminNotes))
	if err != nil || tag.RowsAffected() == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "UPDATE_FAILED", "message": "invalid status or inquiry not found"}})
		return
	}
	h.service.writePlatformAdminAudit(c.Request.Context(), wsCtx.UserID, "contacts.inquiry_updated", "contact_inquiry", strconv.FormatInt(id, 10), in.AdminNotes, map[string]any{"status": st})
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"id": id, "status": st, "admin_notes": strings.TrimSpace(in.AdminNotes)}})
}

// Queues & Audit Log
func (h *Handler) listFailedPlatformQueues(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	ctx := c.Request.Context()
	outbox := make([]gin.H, 0)
	if rows, err := h.service.pool.Query(ctx, `SELECT id, job_type, attempts, COALESCE(last_error_class, ''), updated_at FROM outbox_jobs WHERE status = 'failed' ORDER BY updated_at DESC LIMIT 50`); err == nil {
		for rows.Next() {
			var id int64
			var jt, errCls string
			var att int
			var upd time.Time
			if rows.Scan(&id, &jt, &att, &errCls, &upd) == nil {
				outbox = append(outbox, gin.H{"id": id, "job_type": jt, "attempts": att, "last_error": errCls, "updated_at": upd})
			}
		}
		rows.Close()
	}

	deliveries := make([]gin.H, 0)
	if rows, err := h.service.pool.Query(ctx, `SELECT id, channel, recipient_address, attempts, last_error, updated_at FROM notification_deliveries WHERE status = 'failed' ORDER BY updated_at DESC LIMIT 50`); err == nil {
		for rows.Next() {
			var id int64
			var ch, addr, lastErr string
			var att int
			var upd time.Time
			if rows.Scan(&id, &ch, &addr, &att, &lastErr, &upd) == nil {
				deliveries = append(deliveries, gin.H{"id": id, "channel": ch, "recipient_address": addr, "attempts": att, "last_error": lastErr, "updated_at": upd})
			}
		}
		rows.Close()
	}

	bp12 := make([]gin.H, 0)
	if rows, err := h.service.pool.Query(ctx, `SELECT job_id, job_type, attempts, last_error_class, last_error_message, updated_at FROM failed_jobs WHERE status = 'open' ORDER BY updated_at DESC LIMIT 50`); err == nil {
		for rows.Next() {
			var id int64
			var jt, cls, msg string
			var att int
			var upd time.Time
			if rows.Scan(&id, &jt, &att, &cls, &msg, &upd) == nil {
				bp12 = append(bp12, gin.H{"id": id, "job_type": jt, "attempts": att, "last_error": cls + ": " + msg, "updated_at": upd})
			}
		}
		rows.Close()
	}

	c.JSON(http.StatusOK, gin.H{"data": gin.H{
		"outbox_jobs":             outbox,
		"notification_deliveries": deliveries,
		"failed_jobs":             bp12,
	}})
}

func (h *Handler) retryPlatformQueueItem(c *gin.Context) {
	wsCtx, ok := h.requireAdminOps(c)
	if !ok {
		return
	}
	var in struct {
		Queue string `json:"queue" binding:"required"`
		ID    int64  `json:"id" binding:"required"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	ctx := c.Request.Context()
	switch strings.ToLower(strings.TrimSpace(in.Queue)) {
	case "outbox_jobs":
		_, _ = h.service.pool.Exec(ctx, `UPDATE outbox_jobs SET status = 'pending', attempts = 0, available_at = now(), updated_at = now() WHERE id = $1`, in.ID)
	case "notification_deliveries":
		_, _ = h.service.pool.Exec(ctx, `UPDATE notification_deliveries SET status = 'pending', attempts = 0, next_attempt_at = now(), updated_at = now() WHERE id = $1`, in.ID)
	case "failed_jobs":
		_, _ = h.service.pool.Exec(ctx, `UPDATE jobs SET state = 'queued', attempts = 0, available_at = now(), updated_at = now() WHERE id = $1`, in.ID)
		_, _ = h.service.pool.Exec(ctx, `UPDATE failed_jobs SET status = 'retried', updated_at = now() WHERE job_id = $1`, in.ID)
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_QUEUE", "message": "queue must be outbox_jobs, notification_deliveries, or failed_jobs"}})
		return
	}
	h.service.writePlatformAdminAudit(ctx, wsCtx.UserID, "queue.retried", in.Queue, strconv.FormatInt(in.ID, 10), "", nil)
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"queue": in.Queue, "id": in.ID, "retried": true}})
}

func (h *Handler) listPlatformAdminAuditLogs(c *gin.Context) {
	if _, ok := h.requireAdminOps(c); !ok {
		return
	}
	limit, _ := strconv.Atoi(c.Query("limit"))
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := h.service.pool.Query(c.Request.Context(), `
		SELECT id, COALESCE(actor_user_id, 0), COALESCE(actor_admin_id, 0), action, target_type, target_id, reason, metadata, created_at
		FROM platform_admin_audit_logs
		ORDER BY id DESC LIMIT $1`, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	defer rows.Close()
	logs := make([]gin.H, 0)
	for rows.Next() {
		var id, actorUserID, actorAdminID int64
		var action, targetType, targetID, reason string
		var meta json.RawMessage
		var createdAt time.Time
		if rows.Scan(&id, &actorUserID, &actorAdminID, &action, &targetType, &targetID, &reason, &meta, &createdAt) == nil {
			logs = append(logs, gin.H{
				"id": id, "actor_user_id": actorUserID, "actor_admin_id": actorAdminID, "action": action, "target_type": targetType,
				"target_id": targetID, "reason": reason, "metadata": meta, "created_at": createdAt,
			})
		}
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"logs": logs}})
}
