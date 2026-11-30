package shipping

import (
	"errors"
	"strings"
	"sync"
)

var ErrCourierNotFound = errors.New("SHIPPING_PROVIDER_NOT_FOUND")

type ProviderStatus struct {
	Key     string `json:"key"`
	Enabled bool   `json:"enabled"`
}

// Registry manages pluggable shipping/courier providers (shipbubble, manual, future gigl/dhl/sendbox).
type Registry struct {
	mu         sync.RWMutex
	defaultKey string
	clients    map[string]Client
	order      []string
}

func NewRegistry() *Registry {
	return &Registry{clients: make(map[string]Client)}
}

func (r *Registry) Register(key string, client Client) {
	norm := strings.ToLower(strings.TrimSpace(key))
	if norm == "" || client == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, exists := r.clients[norm]; !exists {
		r.order = append(r.order, norm)
	}
	if r.defaultKey == "" {
		r.defaultKey = norm
	}
	r.clients[norm] = client
}

func (r *Registry) SetDefault(key string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.defaultKey = strings.ToLower(strings.TrimSpace(key))
}

func (r *Registry) Get(key string) (Client, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	c, ok := r.clients[strings.ToLower(strings.TrimSpace(key))]
	return c, ok
}

func (r *Registry) Default() (string, Client, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if c, ok := r.clients[r.defaultKey]; ok {
		return r.defaultKey, c, nil
	}
	for _, k := range r.order {
		if c, ok := r.clients[k]; ok {
			return k, c, nil
		}
	}
	return "", nil, ErrCourierNotFound
}

func (r *Registry) Statuses() []ProviderStatus {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]ProviderStatus, 0, len(r.order))
	for _, k := range r.order {
		out = append(out, ProviderStatus{Key: k, Enabled: r.clients[k] != nil})
	}
	return out
}
