package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
)

var (
	ErrUnsupportedOutboxJob = errors.New("unsupported outbox job type")
	ErrUnsupportedBP12Job   = errors.New("unsupported bp12 job type")
)

type OutboxHandler func(ctx context.Context, claimed job) error
type BP12Handler func(ctx context.Context, j bp12Job) error

type prefixHandler struct {
	prefix  string
	handler OutboxHandler
}

// JobRegistry is the pluggable handler registry for rekordly-worker.
// New background job types register here without modifying the core worker polling loop.
type JobRegistry struct {
	mu             sync.RWMutex
	outboxHandlers map[string]OutboxHandler
	outboxPrefixes []prefixHandler
	bp12Handlers   map[string]BP12Handler
}

func NewJobRegistry() *JobRegistry {
	return &JobRegistry{
		outboxHandlers: make(map[string]OutboxHandler),
		bp12Handlers:   make(map[string]BP12Handler),
	}
}

func (r *JobRegistry) RegisterOutbox(handler OutboxHandler, jobTypes ...string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, jt := range jobTypes {
		r.outboxHandlers[strings.TrimSpace(jt)] = handler
	}
}

func (r *JobRegistry) RegisterOutboxPrefix(prefix string, handler OutboxHandler) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.outboxPrefixes = append(r.outboxPrefixes, prefixHandler{prefix: prefix, handler: handler})
}

func (r *JobRegistry) RegisterBP12(handler BP12Handler, jobTypes ...string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, jt := range jobTypes {
		r.bp12Handlers[strings.TrimSpace(jt)] = handler
	}
}

func (r *JobRegistry) DispatchOutbox(ctx context.Context, claimed job) error {
	r.mu.RLock()
	h, ok := r.outboxHandlers[claimed.JobType]
	var prefixMatch OutboxHandler
	if !ok {
		for _, p := range r.outboxPrefixes {
			if strings.HasPrefix(claimed.JobType, p.prefix) {
				prefixMatch = p.handler
				break
			}
		}
	}
	r.mu.RUnlock()
	if ok {
		return h(ctx, claimed)
	}
	if prefixMatch != nil {
		return prefixMatch(ctx, claimed)
	}
	return fmt.Errorf("%w: %s", ErrUnsupportedOutboxJob, claimed.JobType)
}

func (r *JobRegistry) DispatchBP12(ctx context.Context, j bp12Job) error {
	r.mu.RLock()
	h, ok := r.bp12Handlers[j.JobType]
	r.mu.RUnlock()
	if !ok {
		return fmt.Errorf("%w: %s", ErrUnsupportedBP12Job, j.JobType)
	}
	return h(ctx, j)
}

func (r *JobRegistry) Counts() (outboxExact, outboxPrefix, bp12 int) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return len(r.outboxHandlers), len(r.outboxPrefixes), len(r.bp12Handlers)
}

func (r *JobRegistry) BP12Types() []string {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make([]string, 0, len(r.bp12Handlers))
	for k := range r.bp12Handlers {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func registerDefaultJobHandlers(w *worker) *JobRegistry {
	reg := NewJobRegistry()

	// Outbox job handlers
	reg.RegisterOutbox(w.sendOTP, "send_auth_otp")
	reg.RegisterOutbox(w.sendMagicLink, "send_auth_magic_link", "prepare_password_reset")
	reg.RegisterOutbox(w.sendSecurityNotice, "security_session_replay", "security_sessions_revoked")
	reg.RegisterOutbox(w.sendOnboardingWelcome, "onboarding_welcome")
	reg.RegisterOutbox(w.sendTransactionalEmail, "send_transactional_email")

	// Domain audit/projection events acknowledged cleanly
	ackDomainEvent := func(ctx context.Context, claimed job) error {
		_, err := w.pool.Exec(ctx, `UPDATE outbox_jobs SET status = 'completed', completed_at = now(), locked_at = NULL, locked_by = NULL, updated_at = now() WHERE id = $1`, claimed.ID)
		return err
	}
	reg.RegisterOutboxPrefix("money_record_", ackDomainEvent)
	reg.RegisterOutboxPrefix("mixed_money_group_", ackDomainEvent)
	reg.RegisterOutboxPrefix("workspace_", ackDomainEvent)

	// Blueprint 12/14 background job handlers
	noopBP12 := func(_ context.Context, _ bp12Job) error { return nil }
	reg.RegisterBP12(noopBP12,
		"automation_evaluate",
		"document_delivery_retry",
		"domain_verification_poll",
		"reconciliation_run",
		"report_export",
		"billing_expire_beta_grants",
		"billing_reconcile_subscriptions",
		"billing_storefront_grace_check",
		"bp14_render_pdf",
		"bp14_delete_asset",
		"bp14_storage_reconcile",
	)
	reg.RegisterBP12(func(ctx context.Context, _ bp12Job) error {
		_, err := w.pool.Exec(ctx, `
			WITH exp AS (
				UPDATE usage_reservations
				SET status = 'expired', settled_at = now(), terminal_reason = 'expired'
				WHERE status = 'reserved' AND expires_at < now()
				RETURNING usage_counter_id, units
			)
			UPDATE usage_counters uc
			SET reserved = GREATEST(uc.reserved - exp.units, 0), updated_at = now()
			FROM exp WHERE uc.id = exp.usage_counter_id`)
		return err
	}, "billing_release_expired_reservations")
	reg.RegisterBP12(func(ctx context.Context, _ bp12Job) error {
		_, err := w.pool.Exec(ctx, `UPDATE share_grants SET revoked_at = now() WHERE revoked_at IS NULL AND expires_at < now()`)
		return err
	}, "bp14_expire_shares")
	reg.RegisterBP12(func(ctx context.Context, j bp12Job) error {
		var payload transactionalEmailJob
		if err := json.Unmarshal(j.Payload, &payload); err == nil && strings.TrimSpace(payload.To) != "" && strings.TrimSpace(payload.Subject) != "" {
			return w.sendRich(ctx, strings.TrimSpace(payload.To), strings.TrimSpace(payload.Subject), payload.TextBody, payload.HTMLBody)
		}
		return nil
	}, "bp14_send_email")
	reg.RegisterBP12(func(ctx context.Context, _ bp12Job) error {
		_, err := w.fanOutNotificationOutbox(ctx)
		return err
	}, "bp14_project_outbox")

	return reg
}
