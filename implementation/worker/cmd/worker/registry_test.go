package main

import (
	"context"
	"errors"
	"testing"
)

func TestJobRegistry_ExactPrefixAndBP12Dispatch(t *testing.T) {
	reg := NewJobRegistry()

	var called string
	reg.RegisterOutbox(func(_ context.Context, j job) error {
		called = "exact:" + j.JobType
		return nil
	}, "send_custom_whatsapp")
	reg.RegisterOutboxPrefix("domain_", func(_ context.Context, j job) error {
		called = "prefix:" + j.JobType
		return nil
	})
	reg.RegisterBP12(func(_ context.Context, j bp12Job) error {
		called = "bp12:" + j.JobType
		return nil
	}, "sync_courier")

	if err := reg.DispatchOutbox(context.Background(), job{JobType: "send_custom_whatsapp"}); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if called != "exact:send_custom_whatsapp" {
		t.Fatalf("expected exact handler, got %q", called)
	}

	if err := reg.DispatchOutbox(context.Background(), job{JobType: "domain_sale_posted"}); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if called != "prefix:domain_sale_posted" {
		t.Fatalf("expected prefix handler, got %q", called)
	}

	if err := reg.DispatchOutbox(context.Background(), job{JobType: "unknown_job"}); !errors.Is(err, ErrUnsupportedOutboxJob) {
		t.Fatalf("expected ErrUnsupportedOutboxJob, got %v", err)
	}

	if err := reg.DispatchBP12(context.Background(), bp12Job{JobType: "sync_courier"}); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if called != "bp12:sync_courier" {
		t.Fatalf("expected bp12 handler, got %q", called)
	}

	if err := reg.DispatchBP12(context.Background(), bp12Job{JobType: "unknown_bp12"}); !errors.Is(err, ErrUnsupportedBP12Job) {
		t.Fatalf("expected ErrUnsupportedBP12Job, got %v", err)
	}
}
