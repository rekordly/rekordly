package ai

import (
	"strings"
	"sync"
)

type ProviderStatus struct {
	Key        string `json:"key"`
	Name       string `json:"name"`
	Model      string `json:"model"`
	Configured bool   `json:"configured"`
}

// ProviderRegistry manages pluggable AI draft providers (gemini, deepseek, zai, openai, etc.)
// and builds named fallback routes for Orchestrator without duplicating wiring logic.
type ProviderRegistry struct {
	mu        sync.RWMutex
	providers map[string]MoneyDraftProvider
	order     []string
}

func NewProviderRegistry() *ProviderRegistry {
	return &ProviderRegistry{providers: make(map[string]MoneyDraftProvider)}
}

func (r *ProviderRegistry) Register(key string, p MoneyDraftProvider) {
	norm := strings.ToLower(strings.TrimSpace(key))
	if norm == "" || p == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, exists := r.providers[norm]; !exists {
		r.order = append(r.order, norm)
	}
	r.providers[norm] = p
}

func (r *ProviderRegistry) Get(key string) (MoneyDraftProvider, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	p, ok := r.providers[strings.ToLower(strings.TrimSpace(key))]
	return p, ok
}

// Chain returns the ordered slice of registered providers for the given keys.
func (r *ProviderRegistry) Chain(keys ...string) []MoneyDraftProvider {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]MoneyDraftProvider, 0, len(keys))
	for _, k := range keys {
		if p, ok := r.providers[strings.ToLower(strings.TrimSpace(k))]; ok && p != nil {
			out = append(out, p)
		}
	}
	return out
}

func (r *ProviderRegistry) Statuses() []ProviderStatus {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]ProviderStatus, 0, len(r.order))
	for _, k := range r.order {
		p := r.providers[k]
		out = append(out, ProviderStatus{
			Key:        k,
			Name:       p.Name(),
			Model:      p.Model(),
			Configured: p.IsConfigured(),
		})
	}
	return out
}
