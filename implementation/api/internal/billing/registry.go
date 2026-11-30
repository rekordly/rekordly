package billing

import (
	"errors"
	"sort"
	"strings"
	"sync"
)

var ErrGatewayNotFound = errors.New("BILLING_GATEWAY_NOT_FOUND")

type gatewayEntry struct {
	key        string
	provider   PaymentProvider
	currencies map[string]struct{}
}

type GatewayStatus struct {
	Key        string   `json:"key"`
	Configured bool     `json:"configured"`
	Currencies []string `json:"currencies"`
}

// Registry manages pluggable SaaS subscription billing gateways (e.g., paystack, stripe, flutterwave)
// with currency-aware routing and zero changes to checkout/subscription services when adding gateways.
type Registry struct {
	mu         sync.RWMutex
	defaultKey string
	entries    map[string]gatewayEntry
	order      []string
}

func NewRegistry() *Registry {
	return &Registry{entries: make(map[string]gatewayEntry)}
}

func (r *Registry) Register(key string, provider PaymentProvider, currencies ...string) {
	norm := strings.ToLower(strings.TrimSpace(key))
	if norm == "" || provider == nil {
		return
	}
	currMap := make(map[string]struct{}, len(currencies))
	for _, c := range currencies {
		if uc := strings.ToUpper(strings.TrimSpace(c)); uc != "" {
			currMap[uc] = struct{}{}
		}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, exists := r.entries[norm]; !exists {
		r.order = append(r.order, norm)
	}
	if r.defaultKey == "" {
		r.defaultKey = norm
	}
	r.entries[norm] = gatewayEntry{key: norm, provider: provider, currencies: currMap}
}

func (r *Registry) SetDefault(key string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.defaultKey = strings.ToLower(strings.TrimSpace(key))
}

func (r *Registry) Get(key string) (PaymentProvider, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	e, ok := r.entries[strings.ToLower(strings.TrimSpace(key))]
	return e.provider, ok
}

func (r *Registry) Default() (string, PaymentProvider, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if e, ok := r.entries[r.defaultKey]; ok {
		return e.key, e.provider, nil
	}
	for _, k := range r.order {
		if e, ok := r.entries[k]; ok {
			return e.key, e.provider, nil
		}
	}
	return "", nil, ErrGatewayNotFound
}

// ForCurrency selects the first configured gateway supporting currency (e.g., NGN -> paystack, USD -> stripe),
// falling back to an unconfigured matching gateway or the default gateway.
func (r *Registry) ForCurrency(currency string) (string, PaymentProvider, error) {
	uc := strings.ToUpper(strings.TrimSpace(currency))
	r.mu.RLock()
	defer r.mu.RUnlock()
	var fallbackKey string
	var fallbackProv PaymentProvider
	for _, k := range r.order {
		e := r.entries[k]
		if len(e.currencies) > 0 {
			if _, ok := e.currencies[uc]; !ok {
				continue
			}
		}
		if e.provider.IsConfigured() {
			return e.key, e.provider, nil
		}
		if fallbackProv == nil {
			fallbackKey, fallbackProv = e.key, e.provider
		}
	}
	if fallbackProv != nil {
		return fallbackKey, fallbackProv, nil
	}
	if e, ok := r.entries[r.defaultKey]; ok {
		return e.key, e.provider, nil
	}
	return "", nil, ErrGatewayNotFound
}

func (r *Registry) Statuses() []GatewayStatus {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]GatewayStatus, 0, len(r.order))
	for _, k := range r.order {
		e := r.entries[k]
		currs := make([]string, 0, len(e.currencies))
		for c := range e.currencies {
			currs = append(currs, c)
		}
		sort.Strings(currs)
		out = append(out, GatewayStatus{
			Key:        e.key,
			Configured: e.provider.IsConfigured(),
			Currencies: currs,
		})
	}
	return out
}
