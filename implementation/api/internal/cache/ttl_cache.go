package cache

import (
	"strings"
	"sync"
	"time"
)

// Store defines a minimal key-value TTL cache interface that can be backed by
// an in-process MemoryStore on a single node or swapped for Redis horizontally.
type Store interface {
	Get(key string) (any, bool)
	Set(key string, value any, ttl time.Duration)
	Delete(key string)
	DeletePrefix(prefix string)
}

type entry struct {
	value     any
	expiresAt time.Time
}

// MemoryStore is a concurrency-safe, bounded in-process TTL cache.
type MemoryStore struct {
	mu         sync.RWMutex
	items      map[string]entry
	maxEntries int
}

// NewMemoryStore creates a bounded in-memory TTL cache.
func NewMemoryStore(maxEntries int) *MemoryStore {
	if maxEntries <= 0 {
		maxEntries = 10000
	}
	return &MemoryStore{
		items:      make(map[string]entry, 256),
		maxEntries: maxEntries,
	}
}

func (m *MemoryStore) Get(key string) (any, bool) {
	now := time.Now()
	m.mu.RLock()
	it, ok := m.items[key]
	m.mu.RUnlock()
	if !ok {
		return nil, false
	}
	if now.After(it.expiresAt) {
		m.mu.Lock()
		if cur, exists := m.items[key]; exists && now.After(cur.expiresAt) {
			delete(m.items, key)
		}
		m.mu.Unlock()
		return nil, false
	}
	return it.value, true
}

func (m *MemoryStore) Set(key string, value any, ttl time.Duration) {
	if ttl <= 0 {
		return
	}
	now := time.Now()
	m.mu.Lock()
	if len(m.items) >= m.maxEntries {
		// Evict expired entries first; if still full, clear half to keep memory bounded.
		for k, v := range m.items {
			if now.After(v.expiresAt) {
				delete(m.items, k)
			}
		}
		if len(m.items) >= m.maxEntries {
			removed := 0
			target := m.maxEntries / 2
			for k := range m.items {
				delete(m.items, k)
				removed++
				if removed >= target {
					break
				}
			}
		}
	}
	m.items[key] = entry{value: value, expiresAt: now.Add(ttl)}
	m.mu.Unlock()
}

func (m *MemoryStore) Delete(key string) {
	m.mu.Lock()
	delete(m.items, key)
	m.mu.Unlock()
}

func (m *MemoryStore) DeletePrefix(prefix string) {
	m.mu.Lock()
	for k := range m.items {
		if strings.HasPrefix(k, prefix) {
			delete(m.items, k)
		}
	}
	m.mu.Unlock()
}
