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

// PushChannelPlugin delivers Web + Mobile push notifications via Firebase Cloud Messaging (FCM HTTP v1).
// Works across Android, iOS (via APNs bridge), and Web (Firebase Web Push tokens).
type PushChannelPlugin struct {
	projectID   string
	accessToken string
	baseURL     string
	httpClient  *http.Client
}

func NewPushChannelPlugin(projectID, accessToken, baseURL string, timeout time.Duration) *PushChannelPlugin {
	if strings.TrimSpace(baseURL) == "" {
		baseURL = "https://fcm.googleapis.com/v1"
	}
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	return &PushChannelPlugin{
		projectID:   strings.TrimSpace(projectID),
		accessToken: strings.TrimSpace(accessToken),
		baseURL:     strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		httpClient:  &http.Client{Timeout: timeout},
	}
}

func (p *PushChannelPlugin) Channel() Channel     { return ChannelPush }
func (p *PushChannelPlugin) ProviderName() string { return "fcm_v1" }
func (p *PushChannelPlugin) IsEnabled() bool {
	return p.projectID != "" && p.accessToken != ""
}

func (p *PushChannelPlugin) Deliver(ctx context.Context, msg DeliveryMessage) (DeliveryReceipt, error) {
	if !p.IsEnabled() {
		return DeliveryReceipt{}, ErrChannelDisabled
	}
	token := strings.TrimSpace(msg.RecipientAddress)
	if token == "" {
		return DeliveryReceipt{}, fmt.Errorf("%w: empty push token", ErrPermanentDelivery)
	}

	data := make(map[string]string, len(msg.Data)+1)
	for k, v := range msg.Data {
		data[k] = v
	}
	if strings.TrimSpace(msg.ActionURL) != "" {
		data["action_url"] = strings.TrimSpace(msg.ActionURL)
	}

	fcmMessage := map[string]any{
		"token": token,
		"notification": map[string]any{
			"title": msg.Title,
			"body":  msg.Body,
		},
		"data": data,
	}
	if msg.Platform == "web" && strings.TrimSpace(msg.ActionURL) != "" {
		fcmMessage["webpush"] = map[string]any{
			"fcm_options": map[string]any{"link": strings.TrimSpace(msg.ActionURL)},
		}
	}

	raw, err := json.Marshal(map[string]any{"message": fcmMessage})
	if err != nil {
		return DeliveryReceipt{}, err
	}
	endpoint := fmt.Sprintf("%s/projects/%s/messages:send", p.baseURL, p.projectID)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return DeliveryReceipt{}, err
	}
	req.Header.Set("Authorization", "Bearer "+p.accessToken)
	req.Header.Set("Content-Type", "application/json")

	resp, err := p.httpClient.Do(req)
	if err != nil {
		return DeliveryReceipt{}, fmt.Errorf("%w: %v", ErrTransientDelivery, err)
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 8192))

	if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
		return DeliveryReceipt{}, fmt.Errorf("%w: fcm status %d: %s", ErrTransientDelivery, resp.StatusCode, strings.TrimSpace(string(respBody)))
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return DeliveryReceipt{}, fmt.Errorf("%w: fcm status %d: %s", ErrPermanentDelivery, resp.StatusCode, strings.TrimSpace(string(respBody)))
	}

	var parsed struct {
		Name string `json:"name"`
	}
	_ = json.Unmarshal(respBody, &parsed)
	return DeliveryReceipt{
		Provider:          p.ProviderName(),
		ProviderMessageID: parsed.Name,
		Status:            "sent",
	}, nil
}
