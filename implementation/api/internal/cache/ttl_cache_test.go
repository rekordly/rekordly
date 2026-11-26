package cache

import (
	"testing"
	"time"
)

func TestMemoryStoreSetGetExpireAndDeletePrefix(t *testing.T) {
	store := NewMemoryStore(100)
	store.Set("ent:1", "snap-1", 50*time.Millisecond)
	store.Set("ent:2", "snap-2", time.Minute)
	store.Set("plans:account:false", "plan-list", time.Minute)

	if v, ok := store.Get("ent:1"); !ok || v != "snap-1" {
		t.Fatalf("expected hit for ent:1, got %v %v", v, ok)
	}

	time.Sleep(70 * time.Millisecond)
	if _, ok := store.Get("ent:1"); ok {
		t.Fatalf("expected ent:1 to be expired")
	}

	store.DeletePrefix("ent:")
	if _, ok := store.Get("ent:2"); ok {
		t.Fatalf("expected ent:2 to be cleared by DeletePrefix")
	}
	if v, ok := store.Get("plans:account:false"); !ok || v != "plan-list" {
		t.Fatalf("expected unrelated key plans:account:false to remain")
	}
}
