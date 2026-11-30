package finance

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
	"github.com/rekordly/rekordly-api/internal/notify"
)

// PushEndpoint represents a registered Web Push subscription or Mobile FCM/APNs token.
type PushEndpoint struct {
	ID              int64     `json:"id"`
	UserID          int64     `json:"user_id"`
	WorkspaceID     *int64    `json:"workspace_id,omitempty"`
	Platform        string    `json:"platform"`
	Provider        string    `json:"provider"`
	EndpointOrToken string    `json:"endpoint_or_token"`
	DeviceLabel     string    `json:"device_label"`
	IsActive        bool      `json:"is_active"`
	LastUsedAt      time.Time `json:"last_used_at"`
}

type RegisterPushEndpointInput struct {
	WorkspaceID     *int64 `json:"workspace_id"`
	Platform        string `json:"platform" binding:"required"` // web, android, ios
	Provider        string `json:"provider"`                    // fcm (default), webpush, apns
	EndpointOrToken string `json:"endpoint_or_token" binding:"required"`
	P256DHKey       string `json:"p256dh_key"`
	AuthSecret      string `json:"auth_secret"`
	DeviceLabel     string `json:"device_label"`
}

func (s *Service) effectiveNotifyRegistry() *notify.Registry {
	if s.notifyRegistry != nil {
		return s.notifyRegistry
	}
	reg := notify.NewRegistry()
	if s.emailProvider != nil {
		reg.Register(notify.NewEmailChannelPlugin(s.emailProvider))
	}
	return reg
}

// GetNotificationChannelsStatus returns registered notification plugins and whether each is enabled.
func (s *Service) GetNotificationChannelsStatus() []notify.ChannelStatus {
	statuses := s.effectiveNotifyRegistry().Statuses()
	for i := range statuses {
		if statuses[i].Channel == notify.ChannelInApp {
			statuses[i].Provider = "postgres_in_app"
			statuses[i].Enabled = true
		}
	}
	return statuses
}

// EmitNotificationTx writes a multi-channel notification event into notification_outbox inside
// the caller's Postgres transaction. If the transaction rolls back, no notification is ever sent.
func (s *Service) EmitNotificationTx(ctx context.Context, tx pgx.Tx, ev notify.Event) (int64, error) {
	return insertNotificationOutbox(ctx, tx, ev)
}

// EmitNotification writes a multi-channel notification event outside an explicit transaction.
func (s *Service) EmitNotification(ctx context.Context, ev notify.Event) (int64, error) {
	return insertNotificationOutbox(ctx, s.pool, ev)
}

type pgxQueryRower interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func insertNotificationOutbox(ctx context.Context, dbExec pgxQueryRower, ev notify.Event) (int64, error) {
	if strings.TrimSpace(ev.Title) == "" {
		return 0, errors.New("notification title is required")
	}
	if strings.TrimSpace(ev.Category) == "" {
		ev.Category = "system"
	}
	if strings.TrimSpace(ev.EventType) == "" {
		ev.EventType = "notification"
	}
	if strings.TrimSpace(ev.TemplateKey) == "" {
		ev.TemplateKey = ev.EventType
	}
	if strings.TrimSpace(ev.TemplateVersion) == "" {
		ev.TemplateVersion = "v1"
	}
	if strings.TrimSpace(ev.Severity) == "" {
		ev.Severity = "info"
	}
	recJSON, _ := json.Marshal(ev.RecipientUserIDs)
	if len(recJSON) == 0 || string(recJSON) == "null" {
		recJSON = []byte("[]")
	}
	extJSON, _ := json.Marshal(ev.ExternalRecipients)
	if len(extJSON) == 0 || string(extJSON) == "null" {
		extJSON = []byte("[]")
	}
	meta := ev.SafeMetadata
	if meta == nil {
		meta = map[string]any{}
	}
	if strings.TrimSpace(ev.HTMLBody) != "" {
		meta["html_body"] = ev.HTMLBody
	}
	metaJSON, _ := json.Marshal(meta)
	channels := notify.ChannelStrings(ev.Channels)

	var id int64
	err := dbExec.QueryRow(ctx, `
		INSERT INTO notification_outbox (
			workspace_id, event_type, category, template_key, template_version, severity,
			resource_type, resource_id, action_key, action_url, title, body,
			recipient_user_ids, external_recipients, safe_metadata, dedupe_key, channels, whatsapp_template
		) VALUES (
			$1, $2, $3, $4, $5, $6,
			$7, $8, $9, $10, $11, $12,
			$13, $14, $15, $16, $17, $18
		) RETURNING id`,
		ev.WorkspaceID, ev.EventType, ev.Category, ev.TemplateKey, ev.TemplateVersion, ev.Severity,
		ev.ResourceType, ev.ResourceID, ev.ActionKey, ev.ActionURL, ev.Title, ev.Body,
		recJSON, extJSON, metaJSON, ev.DedupeKey, channels, ev.WhatsAppTemplate,
	).Scan(&id)
	return id, err
}

// FanOutPendingNotificationOutbox claims pending notification_outbox events, enforces per-channel
// user preferences (security/billing bypass mute), writes in_app notifications immediately, and
// queues per-channel notification_deliveries rows for push, email, and whatsapp.
func (s *Service) FanOutPendingNotificationOutbox(ctx context.Context) (int, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)

	rows, err := tx.Query(ctx, `
		SELECT id, workspace_id, event_type, category, template_key, template_version, severity,
		       resource_type, resource_id, action_key, action_url, title, body,
		       recipient_user_ids, external_recipients, safe_metadata, dedupe_key, channels, whatsapp_template
		FROM notification_outbox
		WHERE status = 'pending'
		ORDER BY id ASC
		LIMIT 50
		FOR UPDATE SKIP LOCKED`)
	if err != nil {
		return 0, err
	}

	type outboxRow struct {
		id                 int64
		workspaceID        int64
		eventType          string
		category           string
		templateKey        string
		templateVersion    string
		severity           string
		resourceType       string
		resourceID         int64
		actionKey          string
		actionURL          string
		title              string
		body               string
		recipientUserIDs   []byte
		externalRecipients []byte
		safeMetadata       []byte
		dedupeKey          string
		channels           []string
		whatsappTemplate   string
	}

	var batch []outboxRow
	for rows.Next() {
		var r outboxRow
		if scanErr := rows.Scan(
			&r.id, &r.workspaceID, &r.eventType, &r.category, &r.templateKey, &r.templateVersion, &r.severity,
			&r.resourceType, &r.resourceID, &r.actionKey, &r.actionURL, &r.title, &r.body,
			&r.recipientUserIDs, &r.externalRecipients, &r.safeMetadata, &r.dedupeKey, &r.channels, &r.whatsappTemplate,
		); scanErr != nil {
			rows.Close()
			return 0, scanErr
		}
		batch = append(batch, r)
	}
	rows.Close()

	for _, ob := range batch {
		var recipients []int64
		_ = json.Unmarshal(ob.recipientUserIDs, &recipients)
		var externals []notify.ExternalRecipient
		_ = json.Unmarshal(ob.externalRecipients, &externals)
		var meta map[string]any
		_ = json.Unmarshal(ob.safeMetadata, &meta)
		htmlBody, _ := meta["html_body"].(string)

		channels := ob.channels
		if len(channels) == 0 {
			channels = []string{string(notify.ChannelInApp)}
		}

		for _, chStr := range channels {
			ch := notify.Channel(chStr)
			for _, uid := range recipients {
				if isChannelMuted(ctx, tx, uid, ob.workspaceID, ob.category, chStr) {
					continue
				}
				switch ch {
				case notify.ChannelInApp:
					_ = qtx.InsertProjectedNotification(ctx, db.InsertProjectedNotificationParams{
						WorkspaceID:     pgtype.Int8{Int64: ob.workspaceID, Valid: true},
						UserID:          uid,
						Category:        ob.category,
						TemplateKey:     ob.templateKey,
						TemplateVersion: ob.templateVersion,
						Severity:        ob.severity,
						ResourceType:    ob.resourceType,
						ResourceID:      ob.resourceID,
						ActionKey:       ob.actionKey,
						ActionUrl:       pgtype.Text{String: ob.actionURL, Valid: ob.actionURL != ""},
						Title:           ob.title,
						Body:            ob.body,
						DedupeKey:       pgtype.Text{String: ob.dedupeKey, Valid: ob.dedupeKey != ""},
						Metadata:        ob.safeMetadata,
					})
					_, _ = tx.Exec(ctx, `
						INSERT INTO notification_deliveries (outbox_id, workspace_id, recipient_user_id, channel, status, provider, sent_at)
						VALUES ($1, $2, $3, 'in_app', 'sent', 'postgres_in_app', now())`,
						ob.id, ob.workspaceID, uid)

				case notify.ChannelEmail:
					var email string
					_ = tx.QueryRow(ctx, `
						SELECT COALESCE(normalized_identifier, '') FROM auth_identities
						WHERE user_id = $1 AND provider = 'email' AND status = 'active'
						ORDER BY id ASC LIMIT 1`, uid).Scan(&email)
					if strings.TrimSpace(email) != "" {
						_ = queueDeliveryRow(ctx, tx, ob.id, ob.workspaceID, &uid, email, ch, notify.DeliveryMessage{
							WorkspaceID: ob.workspaceID, RecipientUserID: uid, RecipientAddress: email,
							Title: ob.title, Body: ob.body, HTMLBody: htmlBody, ActionURL: ob.actionURL,
							IdempotencyKey: fmt.Sprintf("%s:email:%d", ob.dedupeKey, uid),
						})
					}

				case notify.ChannelWhatsApp:
					var phone string
					_ = tx.QueryRow(ctx, `SELECT whatsapp_phone FROM users WHERE id = $1`, uid).Scan(&phone)
					if strings.TrimSpace(phone) != "" {
						_ = queueDeliveryRow(ctx, tx, ob.id, ob.workspaceID, &uid, phone, ch, notify.DeliveryMessage{
							WorkspaceID: ob.workspaceID, RecipientUserID: uid, RecipientAddress: phone,
							Title: ob.title, Body: ob.body, ActionURL: ob.actionURL, WhatsAppTemplate: ob.whatsappTemplate,
							IdempotencyKey: fmt.Sprintf("%s:wa:%d", ob.dedupeKey, uid),
						})
					}

				case notify.ChannelPush:
					epRows, epErr := tx.Query(ctx, `
						SELECT platform, endpoint_or_token, p256dh_key, auth_secret
						FROM user_push_endpoints
						WHERE user_id = $1 AND is_active = true`, uid)
					if epErr == nil {
						type ep struct{ platform, token, p256, auth string }
						var eps []ep
						for epRows.Next() {
							var e ep
							if epRows.Scan(&e.platform, &e.token, &e.p256, &e.auth) == nil {
								eps = append(eps, e)
							}
						}
						epRows.Close()
						for _, e := range eps {
							_ = queueDeliveryRow(ctx, tx, ob.id, ob.workspaceID, &uid, e.token, ch, notify.DeliveryMessage{
								WorkspaceID: ob.workspaceID, RecipientUserID: uid, RecipientAddress: e.token,
								Platform: e.platform, P256DH: e.p256, AuthSecret: e.auth,
								Title: ob.title, Body: ob.body, ActionURL: ob.actionURL,
							})
						}
					}
				}
			}

			// External recipients (e.g., customers on email / WhatsApp)
			for _, ext := range externals {
				if ch == notify.ChannelEmail && strings.TrimSpace(ext.Email) != "" {
					_ = queueDeliveryRow(ctx, tx, ob.id, ob.workspaceID, nil, ext.Email, ch, notify.DeliveryMessage{
						WorkspaceID: ob.workspaceID, RecipientAddress: ext.Email,
						Title: ob.title, Body: ob.body, HTMLBody: htmlBody, ActionURL: ob.actionURL,
					})
				}
				if ch == notify.ChannelWhatsApp && strings.TrimSpace(ext.WhatsAppPhone) != "" {
					_ = queueDeliveryRow(ctx, tx, ob.id, ob.workspaceID, nil, ext.WhatsAppPhone, ch, notify.DeliveryMessage{
						WorkspaceID: ob.workspaceID, RecipientAddress: ext.WhatsAppPhone,
						Title: ob.title, Body: ob.body, ActionURL: ob.actionURL, WhatsAppTemplate: ob.whatsappTemplate,
					})
				}
			}
		}

		if _, err := tx.Exec(ctx, `UPDATE notification_outbox SET status = 'projected', projected_at = now() WHERE id = $1`, ob.id); err != nil {
			return 0, err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return len(batch), nil
}

func isChannelMuted(ctx context.Context, tx pgx.Tx, userID, workspaceID int64, category, channel string) bool {
	if category == "security" || category == "billing" {
		return false
	}
	var disabled bool
	_ = tx.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM notification_preferences
			WHERE user_id = $1 AND (workspace_id = $2 OR workspace_id IS NULL)
			  AND category = $3 AND channel = $4 AND enabled = false
		)`, userID, workspaceID, category, channel).Scan(&disabled)
	return disabled
}

func queueDeliveryRow(ctx context.Context, tx pgx.Tx, outboxID, workspaceID int64, userID *int64, addr string, ch notify.Channel, msg notify.DeliveryMessage) error {
	payload, _ := json.Marshal(msg)
	_, err := tx.Exec(ctx, `
		INSERT INTO notification_deliveries (outbox_id, workspace_id, recipient_user_id, recipient_address, channel, status, payload)
		VALUES ($1, $2, $3, $4, $5, 'pending', $6)`,
		outboxID, workspaceID, userID, addr, string(ch), payload)
	return err
}

// DispatchPendingNotificationDeliveries claims pending per-channel deliveries and executes them
// through the registered notify.Registry plugins with independent retry backoff (1m -> 5m -> 15m).
func (s *Service) DispatchPendingNotificationDeliveries(ctx context.Context, limit int) (int, error) {
	if limit <= 0 || limit > 100 {
		limit = 25
	}
	reg := s.effectiveNotifyRegistry()

	type deliveryJob struct {
		id       int64
		channel  notify.Channel
		attempts int
		payload  []byte
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	rows, err := tx.Query(ctx, `
		SELECT id, channel, attempts, payload
		FROM notification_deliveries
		WHERE status = 'pending' AND next_attempt_at <= now()
		ORDER BY id ASC
		LIMIT $1
		FOR UPDATE SKIP LOCKED`, limit)
	if err != nil {
		tx.Rollback(ctx)
		return 0, err
	}
	var jobs []deliveryJob
	for rows.Next() {
		var j deliveryJob
		var chStr string
		if scanErr := rows.Scan(&j.id, &chStr, &j.attempts, &j.payload); scanErr != nil {
			rows.Close()
			tx.Rollback(ctx)
			return 0, scanErr
		}
		j.channel = notify.Channel(chStr)
		jobs = append(jobs, j)
	}
	rows.Close()
	for _, j := range jobs {
		_, _ = tx.Exec(ctx, `UPDATE notification_deliveries SET status = 'processing', attempts = attempts + 1, updated_at = now() WHERE id = $1`, j.id)
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}

	// Execute external network I/O outside any DB transaction!
	processed := 0
	for _, j := range jobs {
		var msg notify.DeliveryMessage
		if err := json.Unmarshal(j.payload, &msg); err != nil {
			_, _ = s.pool.Exec(ctx, `UPDATE notification_deliveries SET status = 'failed', last_error = $2, updated_at = now() WHERE id = $1`, j.id, "invalid payload: "+err.Error())
			processed++
			continue
		}
		receipt, err := reg.Deliver(ctx, j.channel, msg)
		if err == nil {
			_, _ = s.pool.Exec(ctx, `
				UPDATE notification_deliveries
				SET status = 'sent', provider = $2, provider_message_id = $3, sent_at = now(), last_error = '', updated_at = now()
				WHERE id = $1`, j.id, receipt.Provider, receipt.ProviderMessageID)
			processed++
			continue
		}
		if errors.Is(err, notify.ErrChannelDisabled) || errors.Is(err, notify.ErrChannelNotRegistered) {
			_, _ = s.pool.Exec(ctx, `
				UPDATE notification_deliveries
				SET status = 'skipped', last_error = $2, updated_at = now()
				WHERE id = $1`, j.id, err.Error())
			processed++
			continue
		}
		nextAttempts := j.attempts + 1
		if errors.Is(err, notify.ErrTransientDelivery) && nextAttempts < 3 {
			delay := time.Minute
			if nextAttempts == 2 {
				delay = 5 * time.Minute
			}
			_, _ = s.pool.Exec(ctx, `
				UPDATE notification_deliveries
				SET status = 'pending', next_attempt_at = now() + $2::interval, last_error = $3, updated_at = now()
				WHERE id = $1`, j.id, fmt.Sprintf("%d seconds", int(delay.Seconds())), err.Error())
		} else {
			_, _ = s.pool.Exec(ctx, `
				UPDATE notification_deliveries
				SET status = 'failed', last_error = $2, updated_at = now()
				WHERE id = $1`, j.id, err.Error())
		}
		processed++
	}
	return processed, nil
}

// RegisterPushEndpoint registers or updates a Web Push subscription or mobile FCM/APNs device token.
func (s *Service) RegisterPushEndpoint(ctx context.Context, userID int64, in RegisterPushEndpointInput) (PushEndpoint, error) {
	platform := strings.ToLower(strings.TrimSpace(in.Platform))
	switch platform {
	case "web", "android", "ios":
	default:
		return PushEndpoint{}, errors.New("platform must be web, android, or ios")
	}
	provider := strings.ToLower(strings.TrimSpace(in.Provider))
	if provider == "" {
		provider = "fcm"
	}
	token := strings.TrimSpace(in.EndpointOrToken)
	if token == "" {
		return PushEndpoint{}, errors.New("endpoint_or_token is required")
	}

	var ep PushEndpoint
	err := s.pool.QueryRow(ctx, `
		INSERT INTO user_push_endpoints (
			user_id, workspace_id, platform, provider, endpoint_or_token, p256dh_key, auth_secret, device_label, is_active, last_used_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, now())
		ON CONFLICT (user_id, endpoint_or_token) DO UPDATE
		SET workspace_id = EXCLUDED.workspace_id,
		    platform = EXCLUDED.platform,
		    provider = EXCLUDED.provider,
		    p256dh_key = EXCLUDED.p256dh_key,
		    auth_secret = EXCLUDED.auth_secret,
		    device_label = EXCLUDED.device_label,
		    is_active = true,
		    last_used_at = now(),
		    updated_at = now()
		RETURNING id, user_id, workspace_id, platform, provider, endpoint_or_token, device_label, is_active, last_used_at`,
		userID, in.WorkspaceID, platform, provider, token, strings.TrimSpace(in.P256DHKey), strings.TrimSpace(in.AuthSecret), strings.TrimSpace(in.DeviceLabel),
	).Scan(&ep.ID, &ep.UserID, &ep.WorkspaceID, &ep.Platform, &ep.Provider, &ep.EndpointOrToken, &ep.DeviceLabel, &ep.IsActive, &ep.LastUsedAt)
	return ep, err
}

func (s *Service) ListPushEndpoints(ctx context.Context, userID int64) ([]PushEndpoint, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, user_id, workspace_id, platform, provider, endpoint_or_token, device_label, is_active, last_used_at
		FROM user_push_endpoints
		WHERE user_id = $1 AND is_active = true
		ORDER BY last_used_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]PushEndpoint, 0)
	for rows.Next() {
		var ep PushEndpoint
		if err := rows.Scan(&ep.ID, &ep.UserID, &ep.WorkspaceID, &ep.Platform, &ep.Provider, &ep.EndpointOrToken, &ep.DeviceLabel, &ep.IsActive, &ep.LastUsedAt); err != nil {
			return nil, err
		}
		out = append(out, ep)
	}
	return out, rows.Err()
}

func (s *Service) DeletePushEndpoint(ctx context.Context, userID, endpointID int64) error {
	tag, err := s.pool.Exec(ctx, `UPDATE user_push_endpoints SET is_active = false, updated_at = now() WHERE id = $1 AND user_id = $2`, endpointID, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// HTTP handlers for push endpoints & notification channels status
func (h *Handler) registerPushEndpoint(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil || wsCtx.UserID == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "UNAUTHORIZED", "message": "authentication required"}})
		return
	}
	var in RegisterPushEndpointInput
	if err := c.ShouldBindJSON(&in); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_REQUEST", "message": err.Error()}})
		return
	}
	if in.WorkspaceID == nil && wsCtx.WorkspaceID > 0 {
		wsID := wsCtx.WorkspaceID
		in.WorkspaceID = &wsID
	}
	ep, err := h.service.RegisterPushEndpoint(c.Request.Context(), wsCtx.UserID, in)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_PUSH_ENDPOINT", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": ep})
}

func (h *Handler) listPushEndpoints(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil || wsCtx.UserID == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "UNAUTHORIZED", "message": "authentication required"}})
		return
	}
	eps, err := h.service.ListPushEndpoints(c.Request.Context(), wsCtx.UserID)
	if err != nil {
		writeBlueprint14Error(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": eps})
}

func (h *Handler) deletePushEndpoint(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil || wsCtx.UserID == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "UNAUTHORIZED", "message": "authentication required"}})
		return
	}
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_ID", "message": "invalid push endpoint id"}})
		return
	}
	if err := h.service.DeletePushEndpoint(c.Request.Context(), wsCtx.UserID, id); err != nil {
		writeBlueprint14Error(c, err)
		return
	}
	c.Status(http.StatusNoContent)
}

func (h *Handler) getNotificationChannelsStatus(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"data": h.service.GetNotificationChannelsStatus()})
}

func (h *Handler) getSystemProvidersStatus(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"data": h.service.GetSystemProvidersStatus()})
}
