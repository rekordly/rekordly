package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// WhatsAppCloudPlugin sends outbound notifications via Meta WhatsApp Cloud API (no SMS).
// Supports both approved template messages (business-initiated outside 24h window) and
// session text messages (inside 24h customer-initiated window, e.g., WhatsApp-to-AI replies).
type WhatsAppCloudPlugin struct {
	accessToken   string
	phoneNumberID string
	baseURL       string
	httpClient    *http.Client
}

func NewWhatsAppCloudPlugin(accessToken, phoneNumberID, baseURL string, timeout time.Duration) *WhatsAppCloudPlugin {
	if strings.TrimSpace(baseURL) == "" {
		baseURL = "https://graph.facebook.com/v21.0"
	}
	if timeout <= 0 {
		timeout = 15 * time.Second
	}
	return &WhatsAppCloudPlugin{
		accessToken:   strings.TrimSpace(accessToken),
		phoneNumberID: strings.TrimSpace(phoneNumberID),
		baseURL:       strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		httpClient:    &http.Client{Timeout: timeout},
	}
}

func (w *WhatsAppCloudPlugin) Channel() Channel     { return ChannelWhatsApp }
func (w *WhatsAppCloudPlugin) ProviderName() string { return "meta_whatsapp_cloud" }
func (w *WhatsAppCloudPlugin) IsEnabled() bool {
	return w.accessToken != "" && w.phoneNumberID != ""
}

// NormalizeWhatsAppPhone strips non-digits and leading '+' for Meta Cloud API recipient format.
func NormalizeWhatsAppPhone(raw string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(raw) {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func (w *WhatsAppCloudPlugin) Deliver(ctx context.Context, msg DeliveryMessage) (DeliveryReceipt, error) {
	if !w.IsEnabled() {
		return DeliveryReceipt{}, ErrChannelDisabled
	}
	to := NormalizeWhatsAppPhone(msg.RecipientAddress)
	if len(to) < 8 || len(to) > 15 {
		return DeliveryReceipt{}, fmt.Errorf("%w: invalid whatsapp phone", ErrPermanentDelivery)
	}

	payload := map[string]any{
		"messaging_product": "whatsapp",
		"recipient_type":    "individual",
		"to":                to,
	}

	if tmpl := strings.TrimSpace(msg.WhatsAppTemplate); tmpl != "" {
		templateObj := map[string]any{
			"name":     tmpl,
			"language": map[string]any{"code": "en"},
		}
		if len(msg.TemplateParams) > 0 {
			params := make([]map[string]any, 0, len(msg.TemplateParams))
			for _, p := range msg.TemplateParams {
				params = append(params, map[string]any{"type": "text", "text": p})
			}
			templateObj["components"] = []map[string]any{
				{"type": "body", "parameters": params},
			}
		}
		payload["type"] = "template"
		payload["template"] = templateObj
	} else {
		bodyText := strings.TrimSpace(msg.Title)
		if b := strings.TrimSpace(msg.Body); b != "" {
			if bodyText != "" {
				bodyText += "\n" + b
			} else {
				bodyText = b
			}
		}
		payload["type"] = "text"
		payload["text"] = map[string]any{
			"preview_url": strings.TrimSpace(msg.ActionURL) != "",
			"body":        bodyText,
		}
	}

	raw, err := json.Marshal(payload)
	if err != nil {
		return DeliveryReceipt{}, err
	}
	endpoint := fmt.Sprintf("%s/%s/messages", w.baseURL, w.phoneNumberID)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return DeliveryReceipt{}, err
	}
	req.Header.Set("Authorization", "Bearer "+w.accessToken)
	req.Header.Set("Content-Type", "application/json")

	resp, err := w.httpClient.Do(req)
	if err != nil {
		return DeliveryReceipt{}, fmt.Errorf("%w: %v", ErrTransientDelivery, err)
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 8192))

	if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
		return DeliveryReceipt{}, fmt.Errorf("%w: whatsapp status %d: %s", ErrTransientDelivery, resp.StatusCode, strings.TrimSpace(string(respBody)))
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return DeliveryReceipt{}, fmt.Errorf("%w: whatsapp status %d: %s", ErrPermanentDelivery, resp.StatusCode, strings.TrimSpace(string(respBody)))
	}

	var parsed struct {
		Messages []struct {
			ID string `json:"id"`
		} `json:"messages"`
	}
	_ = json.Unmarshal(respBody, &parsed)
	msgID := ""
	if len(parsed.Messages) > 0 {
		msgID = parsed.Messages[0].ID
	}
	return DeliveryReceipt{
		Provider:          w.ProviderName(),
		ProviderMessageID: msgID,
		Status:            "sent",
	}, nil
}
