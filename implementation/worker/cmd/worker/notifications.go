package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

type notifDeliveryPayload struct {
	WorkspaceID      int64             `json:"workspace_id"`
	RecipientUserID  int64             `json:"recipient_user_id,omitempty"`
	RecipientAddress string            `json:"recipient_address"`
	Platform         string            `json:"platform,omitempty"`
	Title            string            `json:"title"`
	Body             string            `json:"body"`
	HTMLBody         string            `json:"html_body,omitempty"`
	ActionURL        string            `json:"action_url,omitempty"`
	WhatsAppTemplate string            `json:"whatsapp_template,omitempty"`
	Data             map[string]string `json:"data,omitempty"`
}

type notifExternalRecipient struct {
	Email         string `json:"email,omitempty"`
	WhatsAppPhone string `json:"whatsapp_phone,omitempty"`
}

func (w *worker) runNotificationDispatcher(ctx context.Context) {
	httpClient := &http.Client{Timeout: 15 * time.Second}
	for ctx.Err() == nil {
		fanned, err := w.fanOutNotificationOutbox(ctx)
		if err != nil && ctx.Err() == nil {
			w.logger.Error("notification outbox fan-out failed", "error", err)
		}
		delivered, err := w.dispatchNotificationDeliveries(ctx, httpClient)
		if err != nil && ctx.Err() == nil {
			w.logger.Error("notification delivery dispatch failed", "error", err)
		}
		if fanned == 0 && delivered == 0 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(1500 * time.Millisecond):
			}
		}
	}
}

func (w *worker) fanOutNotificationOutbox(ctx context.Context) (int, error) {
	tx, err := w.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)

	rows, err := tx.Query(ctx, `
		SELECT id, workspace_id, category, template_key, template_version, severity,
		       resource_type, resource_id, action_key, action_url, title, body,
		       recipient_user_ids, external_recipients, safe_metadata, dedupe_key, channels, whatsapp_template
		FROM notification_outbox
		WHERE status = 'pending'
		ORDER BY id ASC
		LIMIT 25
		FOR UPDATE SKIP LOCKED`)
	if err != nil {
		return 0, err
	}

	type obRow struct {
		id, workspaceID, resourceID                                           int64
		category, templateKey, templateVersion, severity, resourceType        string
		actionKey, actionURL, title, body, dedupeKey, whatsappTemplate        string
		recipientUserIDs, externalRecipients, safeMetadata                    []byte
		channels                                                              []string
	}
	var batch []obRow
	for rows.Next() {
		var r obRow
		if err := rows.Scan(
			&r.id, &r.workspaceID, &r.category, &r.templateKey, &r.templateVersion, &r.severity,
			&r.resourceType, &r.resourceID, &r.actionKey, &r.actionURL, &r.title, &r.body,
			&r.recipientUserIDs, &r.externalRecipients, &r.safeMetadata, &r.dedupeKey, &r.channels, &r.whatsappTemplate,
		); err != nil {
			rows.Close()
			return 0, err
		}
		batch = append(batch, r)
	}
	rows.Close()
	if len(batch) == 0 {
		return 0, nil
	}

	for _, ob := range batch {
		var recipients []int64
		_ = json.Unmarshal(ob.recipientUserIDs, &recipients)
		var externals []notifExternalRecipient
		_ = json.Unmarshal(ob.externalRecipients, &externals)
		var meta map[string]any
		_ = json.Unmarshal(ob.safeMetadata, &meta)
		htmlBody, _ := meta["html_body"].(string)

		channels := ob.channels
		if len(channels) == 0 {
			channels = []string{"in_app"}
		}

		for _, ch := range channels {
			for _, uid := range recipients {
				if ob.category != "security" && ob.category != "billing" {
					var disabled bool
					_ = tx.QueryRow(ctx, `
						SELECT EXISTS(
							SELECT 1 FROM notification_preferences
							WHERE user_id = $1 AND (workspace_id = $2 OR workspace_id IS NULL)
							  AND category = $3 AND channel = $4 AND enabled = false
						)`, uid, ob.workspaceID, ob.category, ch).Scan(&disabled)
					if disabled {
						continue
					}
				}
				switch ch {
				case "in_app":
					_, _ = tx.Exec(ctx, `
						INSERT INTO notifications (
							workspace_id, user_id, category, template_key, template_version, severity,
							resource_type, resource_id, action_key, action_url, title, body, dedupe_key, metadata
						) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NULLIF($13,''),$14)
						ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL AND dedupe_key <> '' DO NOTHING`,
						ob.workspaceID, uid, ob.category, ob.templateKey, ob.templateVersion, ob.severity,
						ob.resourceType, ob.resourceID, ob.actionKey, ob.actionURL, ob.title, ob.body, ob.dedupeKey, ob.safeMetadata)
					_, _ = tx.Exec(ctx, `
						INSERT INTO notification_deliveries (outbox_id, workspace_id, recipient_user_id, channel, status, provider, sent_at)
						VALUES ($1, $2, $3, 'in_app', 'sent', 'postgres_in_app', now())`,
						ob.id, ob.workspaceID, uid)
				case "email":
					var email string
					_ = tx.QueryRow(ctx, `SELECT COALESCE(normalized_identifier, '') FROM auth_identities WHERE user_id = $1 AND provider = 'email' AND status = 'active' ORDER BY id ASC LIMIT 1`, uid).Scan(&email)
					if strings.TrimSpace(email) != "" {
						p, _ := json.Marshal(notifDeliveryPayload{
							WorkspaceID: ob.workspaceID, RecipientUserID: uid, RecipientAddress: email,
							Title: ob.title, Body: ob.body, HTMLBody: htmlBody, ActionURL: ob.actionURL,
						})
						_, _ = tx.Exec(ctx, `INSERT INTO notification_deliveries (outbox_id, workspace_id, recipient_user_id, recipient_address, channel, status, payload) VALUES ($1,$2,$3,$4,'email','pending',$5)`, ob.id, ob.workspaceID, uid, email, p)
					}
				case "whatsapp":
					var phone string
					_ = tx.QueryRow(ctx, `SELECT whatsapp_phone FROM users WHERE id = $1`, uid).Scan(&phone)
					if strings.TrimSpace(phone) != "" {
						p, _ := json.Marshal(notifDeliveryPayload{
							WorkspaceID: ob.workspaceID, RecipientUserID: uid, RecipientAddress: phone,
							Title: ob.title, Body: ob.body, ActionURL: ob.actionURL, WhatsAppTemplate: ob.whatsappTemplate,
						})
						_, _ = tx.Exec(ctx, `INSERT INTO notification_deliveries (outbox_id, workspace_id, recipient_user_id, recipient_address, channel, status, payload) VALUES ($1,$2,$3,$4,'whatsapp','pending',$5)`, ob.id, ob.workspaceID, uid, phone, p)
					}
				case "push":
					epRows, epErr := tx.Query(ctx, `SELECT platform, endpoint_or_token FROM user_push_endpoints WHERE user_id = $1 AND is_active = true`, uid)
					if epErr == nil {
						type ep struct{ platform, token string }
						var eps []ep
						for epRows.Next() {
							var e ep
							if epRows.Scan(&e.platform, &e.token) == nil {
								eps = append(eps, e)
							}
						}
						epRows.Close()
						for _, e := range eps {
							p, _ := json.Marshal(notifDeliveryPayload{
								WorkspaceID: ob.workspaceID, RecipientUserID: uid, RecipientAddress: e.token, Platform: e.platform,
								Title: ob.title, Body: ob.body, ActionURL: ob.actionURL,
							})
							_, _ = tx.Exec(ctx, `INSERT INTO notification_deliveries (outbox_id, workspace_id, recipient_user_id, recipient_address, channel, status, payload) VALUES ($1,$2,$3,$4,'push','pending',$5)`, ob.id, ob.workspaceID, uid, e.token, p)
						}
					}
				}
			}
			for _, ext := range externals {
				if ch == "email" && strings.TrimSpace(ext.Email) != "" {
					p, _ := json.Marshal(notifDeliveryPayload{WorkspaceID: ob.workspaceID, RecipientAddress: ext.Email, Title: ob.title, Body: ob.body, HTMLBody: htmlBody, ActionURL: ob.actionURL})
					_, _ = tx.Exec(ctx, `INSERT INTO notification_deliveries (outbox_id, workspace_id, recipient_address, channel, status, payload) VALUES ($1,$2,$3,'email','pending',$4)`, ob.id, ob.workspaceID, ext.Email, p)
				}
				if ch == "whatsapp" && strings.TrimSpace(ext.WhatsAppPhone) != "" {
					p, _ := json.Marshal(notifDeliveryPayload{WorkspaceID: ob.workspaceID, RecipientAddress: ext.WhatsAppPhone, Title: ob.title, Body: ob.body, ActionURL: ob.actionURL, WhatsAppTemplate: ob.whatsappTemplate})
					_, _ = tx.Exec(ctx, `INSERT INTO notification_deliveries (outbox_id, workspace_id, recipient_address, channel, status, payload) VALUES ($1,$2,$3,'whatsapp','pending',$4)`, ob.id, ob.workspaceID, ext.WhatsAppPhone, p)
				}
			}
		}
		_, _ = tx.Exec(ctx, `UPDATE notification_outbox SET status = 'projected', projected_at = now() WHERE id = $1`, ob.id)
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return len(batch), nil
}

var errWorkerChannelDisabled = errors.New("channel disabled")

func (w *worker) dispatchNotificationDeliveries(ctx context.Context, client *http.Client) (int, error) {
	tx, err := w.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	rows, err := tx.Query(ctx, `
		SELECT id, channel, attempts, payload
		FROM notification_deliveries
		WHERE status = 'pending' AND next_attempt_at <= now()
		ORDER BY id ASC
		LIMIT 20
		FOR UPDATE SKIP LOCKED`)
	if err != nil {
		tx.Rollback(ctx)
		return 0, err
	}
	type delRow struct {
		id       int64
		channel  string
		attempts int
		payload  []byte
	}
	var batch []delRow
	for rows.Next() {
		var r delRow
		if err := rows.Scan(&r.id, &r.channel, &r.attempts, &r.payload); err != nil {
			rows.Close()
			tx.Rollback(ctx)
			return 0, err
		}
		batch = append(batch, r)
	}
	rows.Close()
	if len(batch) == 0 {
		tx.Rollback(ctx)
		return 0, nil
	}
	for _, r := range batch {
		_, _ = tx.Exec(ctx, `UPDATE notification_deliveries SET status = 'processing', attempts = attempts + 1, updated_at = now() WHERE id = $1`, r.id)
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}

	for _, r := range batch {
		var msg notifDeliveryPayload
		if err := json.Unmarshal(r.payload, &msg); err != nil {
			w.finishDelivery(r.id, r.attempts+1, "", "", fmt.Errorf("invalid payload: %w", err), false)
			continue
		}
		var provider, providerID string
		var sendErr error
		retryable := false
		switch r.channel {
		case "email":
			provider = "smtp"
			sendErr = w.sendRich(ctx, msg.RecipientAddress, msg.Title, msg.Body, msg.HTMLBody)
			retryable = sendErr != nil
		case "whatsapp":
			provider = "meta_whatsapp_cloud"
			providerID, retryable, sendErr = sendWorkerWhatsApp(ctx, client, msg)
		case "push":
			provider = "fcm_v1"
			providerID, retryable, sendErr = sendWorkerFCM(ctx, client, msg)
		default:
			sendErr = errWorkerChannelDisabled
		}
		w.finishDelivery(r.id, r.attempts+1, provider, providerID, sendErr, retryable)
	}
	return len(batch), nil
}

func (w *worker) finishDelivery(id int64, attempts int, provider, providerID string, err error, retryable bool) {
	dbCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err == nil {
		_, _ = w.pool.Exec(dbCtx, `UPDATE notification_deliveries SET status = 'sent', provider = $2, provider_message_id = $3, sent_at = now(), last_error = '', updated_at = now() WHERE id = $1`, id, provider, providerID)
		return
	}
	if errors.Is(err, errWorkerChannelDisabled) {
		_, _ = w.pool.Exec(dbCtx, `UPDATE notification_deliveries SET status = 'skipped', last_error = $2, updated_at = now() WHERE id = $1`, id, err.Error())
		return
	}
	if retryable && attempts < 3 {
		delaySec := 60
		if attempts == 2 {
			delaySec = 300
		}
		_, _ = w.pool.Exec(dbCtx, `UPDATE notification_deliveries SET status = 'pending', next_attempt_at = now() + $2::interval, last_error = $3, updated_at = now() WHERE id = $1`, id, fmt.Sprintf("%d seconds", delaySec), err.Error())
		return
	}
	_, _ = w.pool.Exec(dbCtx, `UPDATE notification_deliveries SET status = 'failed', last_error = $2, updated_at = now() WHERE id = $1`, id, err.Error())
}

func sendWorkerWhatsApp(ctx context.Context, client *http.Client, msg notifDeliveryPayload) (string, bool, error) {
	token := strings.TrimSpace(os.Getenv("WHATSAPP_ACCESS_TOKEN"))
	phoneID := strings.TrimSpace(os.Getenv("WHATSAPP_PHONE_NUMBER_ID"))
	if token == "" || phoneID == "" {
		return "", false, errWorkerChannelDisabled
	}
	baseURL := strings.TrimRight(strings.TrimSpace(os.Getenv("WHATSAPP_API_BASE_URL")), "/")
	if baseURL == "" {
		baseURL = "https://graph.facebook.com/v21.0"
	}
	var digits strings.Builder
	for _, r := range msg.RecipientAddress {
		if r >= '0' && r <= '9' {
			digits.WriteRune(r)
		}
	}
	payload := map[string]any{
		"messaging_product": "whatsapp",
		"recipient_type":    "individual",
		"to":                digits.String(),
		"type":              "text",
		"text":              map[string]any{"body": strings.TrimSpace(msg.Title + "\n" + msg.Body)},
	}
	if tmpl := strings.TrimSpace(msg.WhatsAppTemplate); tmpl != "" {
		payload["type"] = "template"
		delete(payload, "text")
		payload["template"] = map[string]any{"name": tmpl, "language": map[string]any{"code": "en"}}
	}
	raw, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, fmt.Sprintf("%s/%s/messages", baseURL, phoneID), bytes.NewReader(raw))
	if err != nil {
		return "", false, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return "", true, err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode == 429 || resp.StatusCode >= 500 {
		return "", true, fmt.Errorf("whatsapp %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", false, fmt.Errorf("whatsapp %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	var parsed struct {
		Messages []struct{ ID string `json:"id"` } `json:"messages"`
	}
	_ = json.Unmarshal(body, &parsed)
	if len(parsed.Messages) > 0 {
		return parsed.Messages[0].ID, false, nil
	}
	return "", false, nil
}

func sendWorkerFCM(ctx context.Context, client *http.Client, msg notifDeliveryPayload) (string, bool, error) {
	projectID := strings.TrimSpace(os.Getenv("FCM_PROJECT_ID"))
	token := strings.TrimSpace(os.Getenv("FCM_ACCESS_TOKEN"))
	if projectID == "" || token == "" {
		return "", false, errWorkerChannelDisabled
	}
	baseURL := strings.TrimRight(strings.TrimSpace(os.Getenv("FCM_API_BASE_URL")), "/")
	if baseURL == "" {
		baseURL = "https://fcm.googleapis.com/v1"
	}
	raw, _ := json.Marshal(map[string]any{
		"message": map[string]any{
			"token":        msg.RecipientAddress,
			"notification": map[string]any{"title": msg.Title, "body": msg.Body},
		},
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, fmt.Sprintf("%s/projects/%s/messages:send", baseURL, projectID), bytes.NewReader(raw))
	if err != nil {
		return "", false, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return "", true, err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode == 429 || resp.StatusCode >= 500 {
		return "", true, fmt.Errorf("fcm %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", false, fmt.Errorf("fcm %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	var parsed struct{ Name string `json:"name"` }
	_ = json.Unmarshal(body, &parsed)
	return parsed.Name, false, nil
}
