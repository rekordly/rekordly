package storage

import (
	"context"
	"errors"
	"testing"
)

func TestLocalStoreAndRegistry(t *testing.T) {
	dir := t.TempDir()
	reg := NewRegistry()
	reg.Register("r2", NewS3ConfigStore("cloudflare_r2", "", "", ""))
	reg.Register("local", NewLocalStore(dir, "https://cdn.rekordly.test"))

	store, err := reg.Default()
	if err != nil || store.Name() != "local_fs" {
		t.Fatalf("expected local_fs default store, got %v (%v)", store, err)
	}

	ctx := context.Background()
	obj, err := store.Put(ctx, PutObjectInput{Key: "receipts/inv-1.txt", ContentType: "text/plain", Data: []byte("paid")})
	if err != nil || obj.Size != 4 {
		t.Fatalf("put failed: %+v (%v)", obj, err)
	}
	got, err := store.Get(ctx, "receipts/inv-1.txt")
	if err != nil || string(got) != "paid" {
		t.Fatalf("get failed: %q (%v)", string(got), err)
	}
	if _, err := store.Get(ctx, "../escape.txt"); !errors.Is(err, ErrInvalidObjectKey) {
		t.Fatalf("expected ErrInvalidObjectKey for traversal, got %v", err)
	}
	if err := store.Delete(ctx, "receipts/inv-1.txt"); err != nil {
		t.Fatalf("delete failed: %v", err)
	}
	if _, err := store.Get(ctx, "receipts/inv-1.txt"); !errors.Is(err, ErrObjectNotFound) {
		t.Fatalf("expected ErrObjectNotFound after delete, got %v", err)
	}
}
