package storage

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

var (
	ErrStoreNotFound      = errors.New("OBJECT_STORE_NOT_FOUND")
	ErrObjectNotFound     = errors.New("OBJECT_NOT_FOUND")
	ErrInvalidObjectKey   = errors.New("INVALID_OBJECT_KEY")
	ErrStoreNotConfigured = errors.New("OBJECT_STORE_NOT_CONFIGURED")
)

type PutObjectInput struct {
	Key         string
	ContentType string
	Data        []byte
}

type StoredObject struct {
	Key         string
	ContentType string
	Size        int64
	URL         string
}

// ObjectStore is the pluggable interface for file storage (local disk in dev, Cloudflare R2 / S3 / GCS in prod).
type ObjectStore interface {
	Name() string
	IsConfigured() bool
	Put(ctx context.Context, in PutObjectInput) (StoredObject, error)
	Get(ctx context.Context, key string) ([]byte, error)
	Delete(ctx context.Context, key string) error
	SignedURL(ctx context.Context, key string, ttl time.Duration) (string, error)
}

type StoreStatus struct {
	Key        string `json:"key"`
	Provider   string `json:"provider"`
	Configured bool   `json:"configured"`
}

// Registry manages pluggable object storage adapters.
type Registry struct {
	mu         sync.RWMutex
	defaultKey string
	stores     map[string]ObjectStore
	order      []string
}

func NewRegistry() *Registry {
	return &Registry{stores: make(map[string]ObjectStore)}
}

func (r *Registry) Register(key string, store ObjectStore) {
	norm := strings.ToLower(strings.TrimSpace(key))
	if norm == "" || store == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, exists := r.stores[norm]; !exists {
		r.order = append(r.order, norm)
	}
	if r.defaultKey == "" && store.IsConfigured() {
		r.defaultKey = norm
	}
	r.stores[norm] = store
}

func (r *Registry) Get(key string) (ObjectStore, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	s, ok := r.stores[strings.ToLower(strings.TrimSpace(key))]
	return s, ok
}

func (r *Registry) Default() (ObjectStore, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if s, ok := r.stores[r.defaultKey]; ok && s.IsConfigured() {
		return s, nil
	}
	for _, k := range r.order {
		if s := r.stores[k]; s.IsConfigured() {
			return s, nil
		}
	}
	return nil, ErrStoreNotFound
}

func (r *Registry) Statuses() []StoreStatus {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]StoreStatus, 0, len(r.order))
	for _, k := range r.order {
		s := r.stores[k]
		out = append(out, StoreStatus{Key: k, Provider: s.Name(), Configured: s.IsConfigured()})
	}
	return out
}

func sanitizeKey(raw string) (string, error) {
	clean := filepath.Clean(strings.TrimLeft(strings.TrimSpace(raw), "/"))
	if clean == "" || clean == "." || strings.HasPrefix(clean, "..") || strings.Contains(clean, ".."+string(os.PathSeparator)) {
		return "", ErrInvalidObjectKey
	}
	return clean, nil
}

// LocalStore stores objects safely under a configured base directory (ideal for local dev & tests).
type LocalStore struct {
	baseDir string
	baseURL string
}

func NewLocalStore(baseDir, baseURL string) *LocalStore {
	return &LocalStore{
		baseDir: strings.TrimSpace(baseDir),
		baseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"),
	}
}

func (l *LocalStore) Name() string       { return "local_fs" }
func (l *LocalStore) IsConfigured() bool { return l.baseDir != "" }

func (l *LocalStore) Put(_ context.Context, in PutObjectInput) (StoredObject, error) {
	if !l.IsConfigured() {
		return StoredObject{}, ErrStoreNotConfigured
	}
	key, err := sanitizeKey(in.Key)
	if err != nil {
		return StoredObject{}, err
	}
	fullPath := filepath.Join(l.baseDir, key)
	if err := os.MkdirAll(filepath.Dir(fullPath), 0o750); err != nil {
		return StoredObject{}, err
	}
	if err := os.WriteFile(fullPath, in.Data, 0o600); err != nil {
		return StoredObject{}, err
	}
	url := ""
	if l.baseURL != "" {
		url = l.baseURL + "/" + filepath.ToSlash(key)
	}
	return StoredObject{Key: key, ContentType: in.ContentType, Size: int64(len(in.Data)), URL: url}, nil
}

func (l *LocalStore) Get(_ context.Context, rawKey string) ([]byte, error) {
	if !l.IsConfigured() {
		return nil, ErrStoreNotConfigured
	}
	key, err := sanitizeKey(rawKey)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(filepath.Join(l.baseDir, key))
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrObjectNotFound
	}
	return data, err
}

func (l *LocalStore) Delete(_ context.Context, rawKey string) error {
	if !l.IsConfigured() {
		return ErrStoreNotConfigured
	}
	key, err := sanitizeKey(rawKey)
	if err != nil {
		return err
	}
	err = os.Remove(filepath.Join(l.baseDir, key))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

func (l *LocalStore) SignedURL(_ context.Context, rawKey string, _ time.Duration) (string, error) {
	key, err := sanitizeKey(rawKey)
	if err != nil {
		return "", err
	}
	if l.baseURL == "" {
		return fmt.Sprintf("file://%s", filepath.Join(l.baseDir, key)), nil
	}
	return l.baseURL + "/" + filepath.ToSlash(key), nil
}

// S3ConfigStore is a ready-to-plug adapter stub for Cloudflare R2 / AWS S3 credentials.
type S3ConfigStore struct {
	provider  string
	bucket    string
	endpoint  string
	accessKey string
}

func NewS3ConfigStore(provider, endpoint, bucket, accessKey string) *S3ConfigStore {
	if strings.TrimSpace(provider) == "" {
		provider = "cloudflare_r2"
	}
	return &S3ConfigStore{
		provider:  provider,
		endpoint:  strings.TrimSpace(endpoint),
		bucket:    strings.TrimSpace(bucket),
		accessKey: strings.TrimSpace(accessKey),
	}
}

func (s *S3ConfigStore) Name() string       { return s.provider }
func (s *S3ConfigStore) IsConfigured() bool { return s.bucket != "" && s.accessKey != "" }
func (s *S3ConfigStore) Put(_ context.Context, _ PutObjectInput) (StoredObject, error) {
	return StoredObject{}, ErrStoreNotConfigured
}
func (s *S3ConfigStore) Get(_ context.Context, _ string) ([]byte, error) {
	return nil, ErrStoreNotConfigured
}
func (s *S3ConfigStore) Delete(_ context.Context, _ string) error { return ErrStoreNotConfigured }
func (s *S3ConfigStore) SignedURL(_ context.Context, _ string, _ time.Duration) (string, error) {
	return "", ErrStoreNotConfigured
}
