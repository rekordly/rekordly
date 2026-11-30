package finance

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/rekordly/rekordly-api/internal/notify"
)

type WhatsAppLinkCodeResult struct {
	Code      string    `json:"code"`
	WaMeURL   string    `json:"wa_me_url"`
	ExpiresAt time.Time `json:"expires_at"`
}

type WhatsAppInboundResult struct {
	Duplicate   bool   `json:"duplicate"`
	ActionTaken string `json:"action_taken"`
	ReplyText   string `json:"reply_text"`
}

// VerifyWhatsAppWebhookSignature verifies Meta's X-Hub-Signature-256 header ("sha256=<hex>").
func VerifyWhatsAppWebhookSignature(rawBody []byte, sigHeader, appSecret string) bool {
	secret := strings.TrimSpace(appSecret)
	if secret == "" {
		return true // allow unsigned only when WHATSAPP_APP_SECRET is unset (local dev/tests)
	}
	sig := strings.TrimSpace(sigHeader)
	if !strings.HasPrefix(sig, "sha256=") {
		return false
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(rawBody)
	expected := "sha256=" + hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(sig), []byte(expected))
}

func generateShortLinkCode() (string, error) {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	buf := make([]byte, 6)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	out := make([]byte, 6)
	for i, b := range buf {
		out[i] = alphabet[int(b)%len(alphabet)]
	}
	return string(out), nil
}

// GenerateWhatsAppLinkCode creates a 15-minute one-time code and a wa.me deep link so the user
// initiates the chat (opening Meta's free 24-hour customer service window).
func (s *Service) GenerateWhatsAppLinkCode(ctx context.Context, userID, workspaceID int64, requestedPhone string) (WhatsAppLinkCodeResult, error) {
	code, err := generateShortLinkCode()
	if err != nil {
		return WhatsAppLinkCodeResult{}, err
	}
	expiresAt := time.Now().UTC().Add(15 * time.Minute)
	normPhone := notify.NormalizeWhatsAppPhone(requestedPhone)
	_, err = s.pool.Exec(ctx, `
		INSERT INTO whatsapp_link_codes (user_id, workspace_id, code, requested_phone, expires_at)
		VALUES ($1, $2, $3, $4, $5)`,
		userID, workspaceID, code, normPhone, expiresAt)
	if err != nil {
		return WhatsAppLinkCodeResult{}, err
	}
	displayNum := notify.NormalizeWhatsAppPhone(os.Getenv("WHATSAPP_DISPLAY_NUMBER"))
	waURL := fmt.Sprintf("https://wa.me/%s?text=%s", displayNum, url.QueryEscape("LINK "+code))
	return WhatsAppLinkCodeResult{Code: code, WaMeURL: waURL, ExpiresAt: expiresAt}, nil
}

// HandleInboundWhatsAppMessage processes an inbound Meta WhatsApp message idempotently:
// 1. "LINK <CODE>" links the sender's verified WhatsApp number to their Rekordly user.
// 2. "YES" / "CONFIRM" confirms the user's latest pending AI draft (strictly explicit confirmation).
// 3. Any other text routes into Rekordly AI chat to create an unposted draft and replies inside the free 24h window.
func (s *Service) HandleInboundWhatsAppMessage(ctx context.Context, providerMsgID, fromPhone, rawText string) (WhatsAppInboundResult, error) {
	msgID := strings.TrimSpace(providerMsgID)
	phone := notify.NormalizeWhatsAppPhone(fromPhone)
	text := strings.TrimSpace(rawText)
	if msgID == "" || phone == "" {
		return WhatsAppInboundResult{}, errors.New("provider_message_id and from_phone are required")
	}

	// Idempotent deduplication on Meta's message ID
	var existingID int64
	err := s.pool.QueryRow(ctx, `
		INSERT INTO whatsapp_inbound_events (provider_message_id, from_phone, message_text, action_taken)
		VALUES ($1, $2, $3, 'received')
		ON CONFLICT (provider_message_id) DO NOTHING
		RETURNING id`, msgID, phone, text).Scan(&existingID)
	if isNoRows(err) {
		return WhatsAppInboundResult{Duplicate: true, ActionTaken: "duplicate_ignored"}, nil
	}
	if err != nil {
		return WhatsAppInboundResult{}, err
	}

	reply := func(action, body string, uid, wsID *int64) WhatsAppInboundResult {
		_, _ = s.pool.Exec(ctx, `
			UPDATE whatsapp_inbound_events
			SET user_id = $2, workspace_id = $3, action_taken = $4, reply_text = $5
			WHERE id = $1`, existingID, uid, wsID, action, body)
		if strings.TrimSpace(body) != "" {
			_, _ = s.effectiveNotifyRegistry().Deliver(ctx, notify.ChannelWhatsApp, notify.DeliveryMessage{
				RecipientAddress: phone,
				Body:             body,
			})
		}
		return WhatsAppInboundResult{ActionTaken: action, ReplyText: body}
	}

	upper := strings.ToUpper(text)

	// Flow 1: User-initiated free phone linking ("LINK <CODE>")
	if strings.HasPrefix(upper, "LINK ") {
		code := strings.TrimSpace(strings.TrimPrefix(upper, "LINK "))
		var codeID, userID, wsID int64
		var reqPhone string
		qErr := s.pool.QueryRow(ctx, `
			SELECT id, user_id, workspace_id, requested_phone
			FROM whatsapp_link_codes
			WHERE code = $1 AND used_at IS NULL AND expires_at > now()`, code).Scan(&codeID, &userID, &wsID, &reqPhone)
		if qErr != nil {
			return reply("link_invalid", "That link code is invalid or expired. Please generate a new link from Rekordly.", nil, nil), nil
		}
		if reqPhone != "" && reqPhone != phone {
			return reply("link_phone_mismatch", "This code was requested for a different phone number.", &userID, &wsID), nil
		}
		_, _ = s.pool.Exec(ctx, `UPDATE users SET whatsapp_phone = $1 WHERE id = $2`, phone, userID)
		_, _ = s.pool.Exec(ctx, `UPDATE whatsapp_link_codes SET used_at = now() WHERE id = $1`, codeID)
		return reply("linked", "Your WhatsApp is now linked to Rekordly! You can text expenses or sales anytime (e.g. \"I bought fuel for 15,000\") and reply YES to post.", &userID, &wsID), nil
	}

	// Resolve verified user & default active workspace
	var userID, wsID int64
	uErr := s.pool.QueryRow(ctx, `
		SELECT u.id, m.workspace_id
		FROM users u
		JOIN memberships m ON m.user_id = u.id AND m.status = 'active'
		WHERE u.whatsapp_phone = $1
		ORDER BY m.id ASC LIMIT 1`, phone).Scan(&userID, &wsID)
	if uErr != nil {
		return reply("unlinked", "This WhatsApp number is not linked to a Rekordly account yet. Open Rekordly Settings to link your WhatsApp.", nil, nil), nil
	}

	// Flow 2: Explicit confirmation ("YES" / "CONFIRM") of latest pending AI draft
	if upper == "YES" || upper == "CONFIRM" {
		var draftID int64
		dErr := s.pool.QueryRow(ctx, `
			SELECT id FROM ai_drafts
			WHERE workspace_id = $1 AND created_by_user_id = $2 AND status IN ('draft', 'needs_review')
			ORDER BY id DESC LIMIT 1`, wsID, userID).Scan(&draftID)
		if dErr != nil {
			return reply("confirm_none_pending", "You have no pending draft to confirm. Send a message like \"Sold shoes for 25,000\" to create one.", &userID, &wsID), nil
		}
		txDetail, cErr := s.ConfirmAIDraft(ctx, wsID, userID, draftID, "wa-confirm-"+msgID)
		if cErr != nil {
			return reply("confirm_failed", fmt.Sprintf("Could not post draft #%d: %s. Please review it in Rekordly.", draftID, cErr.Error()), &userID, &wsID), nil
		}
		return reply("draft_confirmed", fmt.Sprintf("Confirmed and posted! Record #%d saved to your Rekordly ledger.", txDetail.Transaction.ID), &userID, &wsID), nil
	}

	// Flow 3: Route natural-language message into Rekordly AI Chat (creates unposted draft)
	var convID int64
	if err := s.pool.QueryRow(ctx, `
		SELECT id FROM ai_conversations
		WHERE workspace_id = $1 AND user_id = $2 AND title = 'WhatsApp Assistant'
		ORDER BY id DESC LIMIT 1`, wsID, userID).Scan(&convID); err != nil {
		conv, cErr := s.CreateAIConversation(ctx, wsID, userID, CreateAIConversationInput{Title: "WhatsApp Assistant"})
		if cErr != nil {
			return reply("ai_conv_error", "Sorry, I could not start your AI session right now. Please try again in Rekordly.", &userID, &wsID), nil
		}
		convID = conv.ID
	}

	turn, aiErr := s.SendAIChatMessage(ctx, wsID, userID, convID, "wa-msg-"+msgID, SendAIChatMessageInput{
		Message:    text,
		Model:      "fast",
		CanConfirm: true,
	})
	if aiErr != nil {
		return reply("ai_error", fmt.Sprintf("Could not process that right now: %s", aiErr.Error()), &userID, &wsID), nil
	}
	replyMsg := strings.TrimSpace(turn.AssistantMessage.Content)
	if replyMsg == "" {
		replyMsg = "Draft created in Rekordly. Reply YES to confirm and post, or edit it in the app."
	} else {
		replyMsg += "\n\nReply YES to confirm and post."
	}
	return reply("ai_draft_created", replyMsg, &userID, &wsID), nil
}

// HTTP Handlers for WhatsApp Linking & Meta Cloud API Webhook

func (h *Handler) createWhatsAppLinkCode(c *gin.Context) {
	wsCtx, err := GetWorkspaceContext(c)
	if err != nil || wsCtx.UserID == 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "UNAUTHORIZED", "message": "authentication required"}})
		return
	}
	var body struct {
		Phone string `json:"phone"`
	}
	_ = c.ShouldBindJSON(&body)
	res, err := h.service.GenerateWhatsAppLinkCode(c.Request.Context(), wsCtx.UserID, wsCtx.WorkspaceID, body.Phone)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": gin.H{"code": "LINK_CODE_FAILED", "message": err.Error()}})
		return
	}
	c.JSON(http.StatusCreated, gin.H{"data": res})
}

func (h *Handler) verifyWhatsAppWebhook(c *gin.Context) {
	mode := c.Query("hub.mode")
	token := c.Query("hub.verify_token")
	challenge := c.Query("hub.challenge")
	expected := strings.TrimSpace(os.Getenv("WHATSAPP_WEBHOOK_VERIFY_TOKEN"))
	if mode == "subscribe" && expected != "" && hmac.Equal([]byte(token), []byte(expected)) {
		c.String(http.StatusOK, challenge)
		return
	}
	c.JSON(http.StatusForbidden, gin.H{"error": gin.H{"code": "WEBHOOK_VERIFY_FAILED", "message": "invalid verify token"}})
}

func (h *Handler) handleWhatsAppWebhook(c *gin.Context) {
	raw, err := io.ReadAll(io.LimitReader(c.Request.Body, 1<<20))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_BODY", "message": "failed to read webhook body"}})
		return
	}
	if !VerifyWhatsAppWebhookSignature(raw, c.GetHeader("X-Hub-Signature-256"), os.Getenv("WHATSAPP_APP_SECRET")) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": gin.H{"code": "INVALID_SIGNATURE", "message": "invalid whatsapp webhook signature"}})
		return
	}
	var payload struct {
		Entry []struct {
			Changes []struct {
				Value struct {
					Messages []struct {
						ID   string `json:"id"`
						From string `json:"from"`
						Type string `json:"type"`
						Text struct {
							Body string `json:"body"`
						} `json:"text"`
					} `json:"messages"`
				} `json:"value"`
			} `json:"changes"`
		} `json:"entry"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": gin.H{"code": "INVALID_JSON", "message": err.Error()}})
		return
	}

	results := make([]WhatsAppInboundResult, 0)
	for _, entry := range payload.Entry {
		for _, ch := range entry.Changes {
			for _, m := range ch.Value.Messages {
				if m.Type != "text" || strings.TrimSpace(m.Text.Body) == "" {
					continue
				}
				res, _ := h.service.HandleInboundWhatsAppMessage(c.Request.Context(), m.ID, m.From, m.Text.Body)
				results = append(results, res)
			}
		}
	}
	c.JSON(http.StatusOK, gin.H{"data": gin.H{"processed": len(results), "results": results}})
}
