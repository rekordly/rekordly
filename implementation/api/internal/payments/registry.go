package payments

import (
	"errors"
	"sort"
	"strings"
	"sync"
)

var ErrProviderNotFound = errors.New("PAYMENT_PROVIDER_NOT_FOUND")

type providerEntry struct {
	provider   Provider
	currencies map[string]struct{}
}

type ProviderStatus struct {
	Key                    string   `json:"key"`
	Currencies             []string `json:"currencies"`
	SupportsVirtualAccount bool     `json:"supports_virtual_account"`
	SupportsCard           bool     `json:"supports_card"`
}

// Registry manages pluggable storefront payment providers (paystack, squad, future flutterwave/stripe).
type Registry struct {
	mu      sync.RWMutex
	entries map[string]providerEntry
	order   []string
}

func NewRegistry() *Registry {
	return &Registry{entries: make(map[string]providerEntry)}
}

func (r *Registry) Register(p Provider, currencies ...string) {
	if p == nil {
		return
	}
	key := strings.ToLower(strings.TrimSpace(p.Key()))
	if key == "" {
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
	if _, exists := r.entries[key]; !exists {
		r.order = append(r.order, key)
	}
	r.entries[key] = providerEntry{provider: p, currencies: currMap}
}

func (r *Registry) Get(key string) (Provider, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	e, ok := r.entries[strings.ToLower(strings.TrimSpace(key))]
	return e.provider, ok
}

func (r *Registry) ForMethod(method, currency string) (Provider, error) {
	uc := strings.ToUpper(strings.TrimSpace(currency))
	r.mu.RLock()
	defer r.mu.RUnlock()
	for _, k := range r.order {
		e := r.entries[k]
		if !ProviderSupportsMethod(e.provider, method) {
			continue
		}
		if len(e.currencies) > 0 && uc != "" {
			if _, ok := e.currencies[uc]; !ok {
				continue
			}
		}
		return e.provider, nil
	}
	return nil, ErrProviderNotFound
}

func (r *Registry) All() map[string]Provider {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make(map[string]Provider, len(r.entries))
	for k, e := range r.entries {
		out[k] = e.provider
	}
	return out
}

func (r *Registry) Statuses() []ProviderStatus {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]ProviderStatus, 0, len(r.order))
	for _, k := range r.order {
		e := r.entries[k]
		currs := make([]string, 0, len(e.currencies))
		for c := range e.currencies {
			currs = append(currs, c)
		}
		sort.Strings(currs)
		out = append(out, ProviderStatus{
			Key:                    k,
			Currencies:             currs,
			SupportsVirtualAccount: ProviderSupportsMethod(e.provider, "virtual_account"),
			SupportsCard:           ProviderSupportsMethod(e.provider, "card"),
		})
	}
	return out
}
