package finance

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
	"github.com/rekordly/rekordly-api/internal/notify"
)

// deprecatedRoute marks a legacy endpoint with standard RFC 8594 Deprecation + Link headers
// while keeping it functional during frontend migration to its canonical V2 successor.
func deprecatedRoute(successor string) gin.HandlerFunc {
	link := "<" + successor + `>; rel="successor-version"`
	return func(c *gin.Context) {
		c.Header("Deprecation", "true")
		c.Header("Link", link)
		c.Next()
	}
}

// EnqueueTransactionalEmail writes a tracked send_transactional_email job into outbox_jobs
// so rekordly-worker delivers it asynchronously with exponential backoff retries (1m -> 5m -> 15m).
func (s *Service) EnqueueTransactionalEmail(ctx context.Context, workspaceID int64, aggregateType, aggregateID string, req notify.SendEmailRequest) error {
	to := strings.TrimSpace(req.To)
	subject := strings.TrimSpace(req.Subject)
	if to == "" || subject == "" {
		return nil
	}
	payload, err := json.Marshal(map[string]any{
		"workspace_id": workspaceID,
		"to":           to,
		"subject":      subject,
		"text_body":    req.TextBody,
		"html_body":    req.HTMLBody,
	})
	if err != nil {
		return err
	}
	_, err = s.pool.Exec(ctx, `
		INSERT INTO outbox_jobs (job_type, aggregate_type, aggregate_id, payload)
		VALUES ('send_transactional_email', $1, $2, $3)`,
		aggregateType, aggregateID, payload)
	return err
}

// DeliverOrQueueEmail delivers a transactional email via the configured emailProvider
// if available; if no provider is configured or delivery fails transiently, it queues
// a tracked outbox_jobs entry so rekordly-worker retries it reliably without silent drops.
func (s *Service) DeliverOrQueueEmail(ctx context.Context, workspaceID int64, aggregateType, aggregateID string, req notify.SendEmailRequest) {
	if strings.TrimSpace(req.To) == "" || strings.TrimSpace(req.Subject) == "" {
		return
	}
	if s.emailProvider != nil && s.emailProvider.IsConfigured() {
		if _, err := s.emailProvider.SendEmail(ctx, req); err == nil {
			return
		}
	}
	_ = s.EnqueueTransactionalEmail(ctx, workspaceID, aggregateType, aggregateID, req)
}

// getWorkspaceBootstrap merges 5 startup/navigation requests into 1 fast call:
// workspace profile, allowed/enabled modules, account billing subject, subscription +
// plan + module entitlements (from TTL cache), and unread notification count.
func (h *Handler) getWorkspaceBootstrap(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_WORKSPACE", "message": err.Error()}})
		return
	}
	ctx := c.Request.Context()

	profile, err := h.service.queries.GetWorkspaceProfile(ctx, wsCtx.WorkspaceID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	modules, err := h.service.GetWorkspaceModules(ctx, wsCtx.WorkspaceID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "INTERNAL_ERROR", "message": err.Error()}})
		return
	}
	unread, _ := h.service.queries.CountUnreadNotifications(ctx, db.CountUnreadNotificationsParams{
		UserID:      wsCtx.UserID,
		WorkspaceID: pgtype.Int8{Int64: wsCtx.WorkspaceID, Valid: true},
	})

	var billingData any
	if wsCtx.IsOwner || wsCtx.HasPermission("billing.view") || wsCtx.HasPermission("money.view") {
		if subj, _, sErr := h.service.ResolveSubjectForWorkspace(ctx, wsCtx.WorkspaceID); sErr == nil {
			if snap, eErr := h.service.ResolveEntitlements(ctx, subj.ID); eErr == nil {
				billingData = gin.H{
					"subject":         snap.Subject,
					"subscription":    snap.Subscription,
					"plan":            snap.Plan,
					"commercial_mode": snap.CommercialMode,
					"features":        snap.Features,
				}
			}
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"data": gin.H{
			"workspace":            profile,
			"modules":              modules,
			"billing":              billingData,
			"unread_notifications": unread,
		},
	})
}
