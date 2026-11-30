package notify

import (
	"context"
	"errors"
	"fmt"
	"html"
	"strings"
)

// EmailChannelPlugin adapts any EmailProvider (e.g., Resend) to the unified ChannelPlugin interface.
type EmailChannelPlugin struct {
	provider EmailProvider
}

func NewEmailChannelPlugin(provider EmailProvider) *EmailChannelPlugin {
	return &EmailChannelPlugin{provider: provider}
}

func (e *EmailChannelPlugin) Channel() Channel { return ChannelEmail }

func (e *EmailChannelPlugin) ProviderName() string {
	if e.provider == nil {
		return "none"
	}
	return e.provider.Name()
}

func (e *EmailChannelPlugin) IsEnabled() bool {
	return e.provider != nil && e.provider.IsConfigured()
}

func (e *EmailChannelPlugin) Deliver(ctx context.Context, msg DeliveryMessage) (DeliveryReceipt, error) {
	if !e.IsEnabled() {
		return DeliveryReceipt{}, ErrChannelDisabled
	}
	htmlBody := strings.TrimSpace(msg.HTMLBody)
	if htmlBody == "" {
		safeTitle := html.EscapeString(msg.Title)
		safeBody := html.EscapeString(msg.Body)
		actionHTML := ""
		if strings.TrimSpace(msg.ActionURL) != "" {
			actionHTML = fmt.Sprintf(`<p><a href="%s">Open in Rekordly</a></p>`, html.EscapeString(msg.ActionURL))
		}
		htmlBody = fmt.Sprintf(`<!doctype html><html><body><h3>%s</h3><p>%s</p>%s</body></html>`, safeTitle, safeBody, actionHTML)
	}
	res, err := e.provider.SendEmail(ctx, SendEmailRequest{
		To:             msg.RecipientAddress,
		Subject:        msg.Title,
		TextBody:       msg.Body,
		HTMLBody:       htmlBody,
		IdempotencyKey: msg.IdempotencyKey,
	})
	if err != nil {
		if errors.Is(err, ErrEmailTransient) {
			return DeliveryReceipt{}, fmt.Errorf("%w: %v", ErrTransientDelivery, err)
		}
		return DeliveryReceipt{}, fmt.Errorf("%w: %v", ErrPermanentDelivery, err)
	}
	return DeliveryReceipt{
		Provider:          res.Provider,
		ProviderMessageID: res.ProviderMessageID,
		Status:            "sent",
	}, nil
}
