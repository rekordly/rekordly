package notify

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
)

// Channel represents a supported notification delivery channel (no SMS).
type Channel string

const (
	ChannelInApp    Channel = "in_app"
	ChannelPush     Channel = "push"
	ChannelEmail    Channel = "email"
	ChannelWhatsApp Channel = "whatsapp"
)

var (
	// AllChannels dispatches to every supported channel (in_app, push, email, whatsapp).
	AllChannels = []Channel{ChannelInApp, ChannelPush, ChannelEmail, ChannelWhatsApp}

	ErrChannelNotRegistered = errors.New("notification channel not registered")
	ErrChannelDisabled      = errors.New("notification channel disabled")
	ErrTransientDelivery    = errors.New("transient notification delivery error")
	ErrPermanentDelivery    = errors.New("permanent notification delivery error")
)

// Channels builds a deduplicated, normalized slice of valid channels.
func Channels(list ...Channel) []Channel {
	seen := make(map[Channel]struct{}, len(list))
	out := make([]Channel, 0, len(list))
	for _, ch := range list {
		norm := Channel(strings.ToLower(strings.TrimSpace(string(ch))))
		switch norm {
		case ChannelInApp, ChannelPush, ChannelEmail, ChannelWhatsApp:
			if _, ok := seen[norm]; !ok {
				seen[norm] = struct{}{}
				out = append(out, norm)
			}
		}
	}
	if len(out) == 0 {
		return []Channel{ChannelInApp}
	}
	return out
}

// ChannelStrings converts typed channels into Postgres text[] strings.
func ChannelStrings(list []Channel) []string {
	norm := Channels(list...)
	res := make([]string, len(norm))
	for i, c := range norm {
		res[i] = string(c)
	}
	return res
}

// ExternalRecipient targets a non-user recipient (e.g., customer email or WhatsApp phone).
type ExternalRecipient struct {
	Email         string `json:"email,omitempty"`
	WhatsAppPhone string `json:"whatsapp_phone,omitempty"`
	Name          string `json:"name,omitempty"`
}

// Event is the single unified payload any transaction or service passes to EmitNotificationTx / EmitNotification.
type Event struct {
	WorkspaceID        int64
	EventType          string
	Category           string // finance, invoice, inventory, team, approval, security, billing, delivery, operations, system
	TemplateKey        string
	TemplateVersion    string
	Severity           string // info, warning, critical
	ResourceType       string
	ResourceID         int64
	ActionKey          string
	ActionURL          string
	Title              string
	Body               string
	HTMLBody           string
	WhatsAppTemplate   string // optional Meta WhatsApp template name; if empty, sends session text
	RecipientUserIDs   []int64
	ExternalRecipients []ExternalRecipient
	Channels           []Channel
	SafeMetadata       map[string]any
	DedupeKey          string
}

// DeliveryMessage is the normalized per-channel payload delivered by a ChannelPlugin.
type DeliveryMessage struct {
	WorkspaceID      int64             `json:"workspace_id"`
	RecipientUserID  int64             `json:"recipient_user_id,omitempty"`
	RecipientAddress string            `json:"recipient_address"` // email, E.164 phone, FCM token, or Web Push endpoint
	Platform         string            `json:"platform,omitempty"` // web, android, ios (for push)
	P256DH           string            `json:"p256dh,omitempty"`   // Web Push key
	AuthSecret       string            `json:"auth_secret,omitempty"`
	Title            string            `json:"title"`
	Body             string            `json:"body"`
	HTMLBody         string            `json:"html_body,omitempty"`
	ActionURL        string            `json:"action_url,omitempty"`
	WhatsAppTemplate string            `json:"whatsapp_template,omitempty"`
	TemplateParams   []string          `json:"template_params,omitempty"`
	Data             map[string]string `json:"data,omitempty"`
	IdempotencyKey   string            `json:"idempotency_key,omitempty"`
}

// DeliveryReceipt records the external provider's response.
type DeliveryReceipt struct {
	Provider          string `json:"provider"`
	ProviderMessageID string `json:"provider_message_id"`
	Status            string `json:"status"` // sent, accepted
}

// ChannelPlugin is the Ports & Adapters interface implemented by each channel (in_app, push, email, whatsapp).
type ChannelPlugin interface {
	Channel() Channel
	ProviderName() string
	IsEnabled() bool
	Deliver(ctx context.Context, msg DeliveryMessage) (DeliveryReceipt, error)
}

// Registry holds registered notification channel plugins and dispatches per-channel deliveries.
type Registry struct {
	mu      sync.RWMutex
	plugins map[Channel]ChannelPlugin
}

func NewRegistry(plugins ...ChannelPlugin) *Registry {
	r := &Registry{plugins: make(map[Channel]ChannelPlugin)}
	for _, p := range plugins {
		if p != nil {
			r.Register(p)
		}
	}
	return r
}

func (r *Registry) Register(p ChannelPlugin) {
	if p == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.plugins[p.Channel()] = p
}

func (r *Registry) Get(ch Channel) (ChannelPlugin, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	p, ok := r.plugins[ch]
	return p, ok
}

// ChannelStatus describes whether each channel is registered and enabled.
type ChannelStatus struct {
	Channel  Channel `json:"channel"`
	Provider string  `json:"provider"`
	Enabled  bool    `json:"enabled"`
}

func (r *Registry) Statuses() []ChannelStatus {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]ChannelStatus, 0, len(AllChannels))
	for _, ch := range AllChannels {
		if p, ok := r.plugins[ch]; ok {
			out = append(out, ChannelStatus{Channel: ch, Provider: p.ProviderName(), Enabled: p.IsEnabled()})
		} else {
			out = append(out, ChannelStatus{Channel: ch, Provider: "unconfigured", Enabled: false})
		}
	}
	return out
}

func (r *Registry) Deliver(ctx context.Context, ch Channel, msg DeliveryMessage) (DeliveryReceipt, error) {
	p, ok := r.Get(ch)
	if !ok {
		return DeliveryReceipt{}, fmt.Errorf("%w: %s", ErrChannelNotRegistered, ch)
	}
	if !p.IsEnabled() {
		return DeliveryReceipt{}, fmt.Errorf("%w: %s", ErrChannelDisabled, ch)
	}
	return p.Deliver(ctx, msg)
}
