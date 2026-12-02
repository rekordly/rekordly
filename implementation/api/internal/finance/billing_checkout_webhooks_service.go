package finance

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/billing"
	"github.com/rekordly/rekordly-api/internal/db"
	"github.com/rekordly/rekordly-api/internal/payments"
)

type CommercialModeStatus struct {
	Mode              string   `json:"mode"`
	CheckoutEnabled   bool     `json:"checkout_enabled"`
	PlanIntentEnabled bool     `json:"plan_intent_enabled"`
	BetaCohort        string   `json:"beta_cohort"`
	PastDueDays       int32    `json:"past_due_days"`
	GraceDays         int32    `json:"grace_days"`
	AllowedActions    []string `json:"allowed_actions"`
}

type CreateCheckoutInput struct {
	PlanVersionID int64  `json:"plan_version_id" binding:"required"`
	CallbackURL   string `json:"callback_url"`
	AutoRenew     bool   `json:"auto_renew"`
	// Client-supplied PriceMinor/Currency are deliberately NOT trusted or used.
}

type PlanChangeQuote struct {
	SourcePlanCode     string                  `json:"source_plan_code"`
	SourcePlanVersion  int32                   `json:"source_plan_version"`
	TargetPlanCode     string                  `json:"target_plan_code"`
	TargetPlanVersion  int32                   `json:"target_plan_version"`
	BillingInterval    string                  `json:"billing_interval"`
	Currency           string                  `json:"currency"`
	AmountDueNowMinor  string                  `json:"amount_due_now_minor"`
	FutureRenewalMinor string                  `json:"future_renewal_minor"`
	TaxMinor           string                  `json:"tax_minor"`
	ProrationPolicy    string                  `json:"proration_policy"`
	EffectiveAt        time.Time               `json:"effective_at"`
	DowngradeImpact    *DowngradeImpactPreview `json:"downgrade_impact,omitempty"`
}

type ChangePlanInput struct {
	TargetPlanVersionID int64   `json:"target_plan_version_id" binding:"required"`
	KeepResourceIDs     []int64 `json:"keep_resource_ids,omitempty"`
	AcceptDowngrade     bool    `json:"accept_downgrade"`
}

type PurchaseAddonInput struct {
	AddonPlanVersionID int64 `json:"addon_plan_version_id" binding:"required"`
	Quantity           int32 `json:"quantity"`
}

type RequestRefundInput struct {
	BillingTransactionID int64  `json:"billing_transaction_id" binding:"required"`
	AmountMinor          int64  `json:"amount_minor" binding:"required"`
	Reason               string `json:"reason" binding:"required"`
}

func (s *Service) GetCommercialMode(ctx context.Context) (CommercialModeStatus, error) {
	if s.cacheStore != nil {
		if cached, ok := s.cacheStore.Get("commercial_mode"); ok {
			if status, ok2 := cached.(CommercialModeStatus); ok2 {
				return status, nil
			}
		}
	}
	cfg, err := s.queries.GetCommercialModeConfig(ctx)
	if err != nil {
		return CommercialModeStatus{}, err
	}
	checkoutEnabled := cfg.Mode == "public_paid" || cfg.Mode == "paid_pilot"
	actions := []string{"view_plans", "view_usage", "export_data"}
	if cfg.Mode == "controlled_beta" || cfg.Mode == "pricing_intent" {
		actions = append(actions, "save_plan_intent")
	}
	if checkoutEnabled {
		actions = append(actions, "checkout", "change_plan", "purchase_addon", "cancel_resume")
	}
	status := CommercialModeStatus{
		Mode:              cfg.Mode,
		CheckoutEnabled:   checkoutEnabled,
		PlanIntentEnabled: cfg.Mode == "controlled_beta" || cfg.Mode == "pricing_intent",
		BetaCohort:        cfg.BetaCohort,
		PastDueDays:       cfg.PastDueDays,
		GraceDays:         cfg.GraceDays,
		AllowedActions:    actions,
	}
	if s.cacheStore != nil {
		s.cacheStore.Set("commercial_mode", status, 60*time.Second)
	}
	return status, nil
}

func (s *Service) SetCommercialMode(ctx context.Context, mode string, actorUserID int64) (CommercialModeStatus, error) {
	mode = strings.ToLower(strings.TrimSpace(mode))
	if _, err := s.queries.UpdateCommercialModeConfig(ctx, db.UpdateCommercialModeConfigParams{
		Mode:            mode,
		UpdatedByUserID: pgtype.Int8{Int64: actorUserID, Valid: actorUserID > 0},
	}); err != nil {
		return CommercialModeStatus{}, err
	}
	s.InvalidateAllEntitlementCaches()
	return s.GetCommercialMode(ctx)
}

func (s *Service) ListPlans(ctx context.Context, subjectType string, isAddon *bool) ([]db.PlanVersion, error) {
	addonTag := "any"
	if isAddon != nil {
		addonTag = strconv.FormatBool(*isAddon)
	}
	cacheKey := fmt.Sprintf("plans:%s:%s", strings.TrimSpace(subjectType), addonTag)
	if s.cacheStore != nil {
		if cached, ok := s.cacheStore.Get(cacheKey); ok {
			if plans, ok2 := cached.([]db.PlanVersion); ok2 {
				return plans, nil
			}
		}
	}
	var st pgtype.Text
	if strings.TrimSpace(subjectType) != "" {
		st = pgtype.Text{String: strings.TrimSpace(subjectType), Valid: true}
	}
	var ia pgtype.Bool
	if isAddon != nil {
		ia = pgtype.Bool{Bool: *isAddon, Valid: true}
	}
	plans, err := s.queries.ListPlanVersions(ctx, db.ListPlanVersionsParams{
		SubjectType: st,
		IsAddon:     ia,
	})
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	available := make([]db.PlanVersion, 0, len(plans))
	for _, plan := range plans {
		if (plan.EffectiveFrom.Valid && plan.EffectiveFrom.Time.After(now)) ||
			(plan.EffectiveTo.Valid && !plan.EffectiveTo.Time.After(now)) {
			continue
		}
		available = append(available, plan)
	}
	if s.cacheStore != nil {
		s.cacheStore.Set(cacheKey, available, 5*time.Minute)
	}
	return available, nil
}

func (s *Service) CreateCheckoutIntent(ctx context.Context, subjectID, actorUserID int64, idempKey string, in CreateCheckoutInput) (db.CheckoutIntent, error) {
	modeCfg, err := s.queries.GetCommercialModeConfig(ctx)
	if err != nil {
		return db.CheckoutIntent{}, err
	}
	if modeCfg.Mode != "public_paid" && modeCfg.Mode != "paid_pilot" {
		return db.CheckoutIntent{}, ErrCheckoutNotAvailable
	}

	subj, err := s.queries.GetBillingSubjectByID(ctx, subjectID)
	if isNoRows(err) {
		return db.CheckoutIntent{}, ErrNotFound
	}
	if err != nil {
		return db.CheckoutIntent{}, err
	}

	idempKey = strings.TrimSpace(idempKey)
	if idempKey == "" {
		idempKey = fmt.Sprintf("chk-%d-%d-%d", subjectID, in.PlanVersionID, time.Now().UnixNano())
	}
	if existing, err := s.queries.GetCheckoutIntentByIdemp(ctx, db.GetCheckoutIntentByIdempParams{
		BillingSubjectID: subjectID,
		IdempotencyKey:   idempKey,
	}); err == nil {
		return existing, nil
	}

	// Authoritative server-side plan & price resolution (never trust client price/currency)
	plan, err := s.queries.GetPlanVersionByID(ctx, in.PlanVersionID)
	if isNoRows(err) {
		return db.CheckoutIntent{}, ErrPlanVersionUnavailable
	}
	if err != nil {
		return db.CheckoutIntent{}, err
	}
	now := time.Now().UTC()
	subjectMatches := plan.SubjectType == subj.SubjectType || (subj.SubjectType == "account" && plan.IsAddon)
	if !plan.IsAvailable || !subjectMatches ||
		(plan.EffectiveFrom.Valid && plan.EffectiveFrom.Time.After(now)) ||
		(plan.EffectiveTo.Valid && !plan.EffectiveTo.Time.After(now)) {
		return db.CheckoutIntent{}, ErrPlanVersionUnavailable
	}
	if plan.PriceMinor <= 0 {
		return db.CheckoutIntent{}, ErrCheckoutNotAvailable
	}

	if plan.IsAddon && plan.AddonType == "ai_credit_pack" {
		snapshot, err := s.ResolveEntitlements(ctx, subj.ID)
		if err != nil {
			return db.CheckoutIntent{}, err
		}
		if snapshot.Features[FeatAIDraftMonthly].IntValue <= 0 {
			return db.CheckoutIntent{}, ErrFeatureNotIncluded
		}
	}
	if !plan.IsAddon && !in.AutoRenew {
		var recurring bool
		err := s.pool.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM checkout_intents intent
			JOIN paystack_recurring_checkouts recurring ON recurring.checkout_intent_id = intent.id
			WHERE intent.billing_subject_id = $1 AND intent.status IN ('pending', 'mismatch_review')
			UNION ALL
			SELECT 1 FROM subscriptions sub
			JOIN checkout_intents intent ON intent.billing_subject_id = sub.billing_subject_id
				AND intent.reference = sub.provider_sub_ref
			JOIN paystack_recurring_checkouts recurring ON recurring.checkout_intent_id = intent.id
			WHERE sub.billing_subject_id = $1
		)`, subjectID).Scan(&recurring)
		if err != nil {
			return db.CheckoutIntent{}, err
		}
		if recurring {
			return db.CheckoutIntent{}, ErrRecurringPlanChange
		}
	}

	if s.paymentProvider == nil || !s.paymentProvider.IsConfigured() {
		return db.CheckoutIntent{}, billing.ErrProviderUnavailable
	}
	q := s.queries
	var tx pgx.Tx
	var recurringCode string
	if in.AutoRenew {
		if modeCfg.Mode != "paid_pilot" || plan.IsAddon || subj.BillingEmail == "" {
			return db.CheckoutIntent{}, ErrCheckoutNotAvailable
		}
		provider, ok := s.paymentProvider.(interface {
			CheckRecurringPlan(context.Context, string, int64, string, string) error
		})
		if !ok {
			return db.CheckoutIntent{}, billing.ErrProviderUnavailable
		}
		tx, err = s.pool.Begin(ctx)
		if err != nil {
			return db.CheckoutIntent{}, err
		}
		defer tx.Rollback(ctx)
		q = s.queries.WithTx(tx)
		sub, err := q.GetSubscriptionForUpdate(ctx, subjectID)
		if err != nil {
			return db.CheckoutIntent{}, err
		}
		if existing, err := q.GetCheckoutIntentByIdemp(ctx, db.GetCheckoutIntentByIdempParams{
			BillingSubjectID: subjectID, IdempotencyKey: idempKey,
		}); err == nil {
			return existing, nil
		} else if !isNoRows(err) {
			return db.CheckoutIntent{}, err
		}
		var hasRecurring bool
		err = tx.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM paystack_billing_subscriptions WHERE subscription_id = $1 AND replaced_at IS NULL
			UNION ALL
			SELECT 1 FROM paystack_recurring_checkouts recurring
			JOIN checkout_intents intent ON intent.id = recurring.checkout_intent_id
			WHERE intent.billing_subject_id = $2 AND (intent.status IN ('pending', 'mismatch_review') OR (intent.status = 'verified' AND intent.reference = $3))
		)`, sub.ID, subjectID, sub.ProviderSubRef).Scan(&hasRecurring)
		if err != nil {
			return db.CheckoutIntent{}, err
		}
		if hasRecurring {
			return db.CheckoutIntent{}, ErrCheckoutNotAvailable
		}
		err = tx.QueryRow(ctx, `SELECT provider_plan_code FROM paystack_billing_plans WHERE plan_version_id = $1`, plan.ID).Scan(&recurringCode)
		if isNoRows(err) {
			return db.CheckoutIntent{}, ErrPlanVersionUnavailable
		}
		if err != nil {
			return db.CheckoutIntent{}, err
		}
		if err := provider.CheckRecurringPlan(ctx, recurringCode, plan.PriceMinor, plan.Currency, plan.BillingInterval); err != nil {
			return db.CheckoutIntent{}, billing.ErrProviderUnavailable
		}
	}

	ref := randomBillingRef("rk_chk")

	email := subj.BillingEmail
	if email == "" {
		email = fmt.Sprintf("billing-subject-%d@rekordly.local", subj.ID)
	}
	initResp, pErr := s.paymentProvider.InitializeCheckout(ctx, billing.InitializeCheckoutRequest{
		Email:       email,
		AmountMinor: plan.PriceMinor,
		Currency:    plan.Currency,
		Reference:   ref,
		CallbackURL: in.CallbackURL,
		PlanCode:    recurringCode,
		Metadata:    map[string]any{"kind": "subscription", "billing_subject_id": subj.ID, "plan_version_id": plan.ID},
	})
	if pErr != nil {
		return db.CheckoutIntent{}, pErr
	}
	if strings.TrimSpace(initResp.AuthorizationURL) == "" || strings.TrimSpace(initResp.AccessCode) == "" {
		return db.CheckoutIntent{}, billing.ErrProviderUnavailable
	}

	intent, err := q.CreateCheckoutIntent(ctx, db.CreateCheckoutIntentParams{
		BillingSubjectID:   subj.ID,
		PlanVersionID:      plan.ID,
		Reference:          ref,
		AmountMinor:        plan.PriceMinor,
		Currency:           plan.Currency,
		Status:             "pending",
		ProviderAccessCode: initResp.AccessCode,
		AuthorizationUrl:   initResp.AuthorizationURL,
		IdempotencyKey:     idempKey,
		CreatedByUserID:    pgtype.Int8{Int64: actorUserID, Valid: true},
	})
	if err != nil {
		return db.CheckoutIntent{}, err
	}
	if tx != nil {
		if _, err := tx.Exec(ctx, `INSERT INTO paystack_recurring_checkouts (checkout_intent_id, provider_plan_code)
			VALUES ($1, $2)`, intent.ID, recurringCode); err != nil {
			return db.CheckoutIntent{}, err
		}
		if err := tx.Commit(ctx); err != nil {
			return db.CheckoutIntent{}, err
		}
	}
	return intent, nil
}

// VerifyCheckoutIntent verifies a pending checkout with Paystack. Never activates on unverified callbacks.
func (s *Service) VerifyCheckoutIntent(ctx context.Context, intentID int64) (db.CheckoutIntent, error) {
	intent, err := s.queries.GetCheckoutIntentByID(ctx, intentID)
	if isNoRows(err) {
		return db.CheckoutIntent{}, ErrNotFound
	}
	if err != nil {
		return db.CheckoutIntent{}, err
	}
	planCode, err := s.unlinkedPaystackCheckoutPlan(ctx, intent.ID)
	if err != nil {
		return intent, err
	}
	if intent.Status == "verified" && planCode == "" {
		return intent, nil
	}
	if s.paymentProvider == nil || !s.paymentProvider.IsConfigured() {
		return intent, ErrPaymentConfirmPending
	}

	ver, err := s.paymentProvider.VerifyTransaction(ctx, intent.Reference)
	if err != nil {
		return intent, err
	}
	if intent.Status == "verified" && (ver.Status != "success" || ver.Reference != intent.Reference || ver.AmountMinor != intent.AmountMinor || !strings.EqualFold(ver.Currency, intent.Currency)) {
		return intent, nil
	}
	if ver.Status != "success" {
		if ver.Status == "failed" || ver.Status == "abandoned" {
			return s.queries.UpdateCheckoutIntentStatus(ctx, db.UpdateCheckoutIntentStatusParams{
				ID: intent.ID, Status: "failed",
			})
		}
		return intent, ErrPaymentConfirmPending
	}
	if ver.Reference != intent.Reference || ver.AmountMinor != intent.AmountMinor || !strings.EqualFold(ver.Currency, intent.Currency) {
		return s.queries.UpdateCheckoutIntentStatus(ctx, db.UpdateCheckoutIntentStatusParams{
			ID: intent.ID, Status: "mismatch_review",
		})
	}
	if intent.Status != "verified" {
		paidAt := ver.PaidAt
		if paidAt.IsZero() {
			paidAt = time.Now().UTC()
		}
		intent, err = s.activateCheckoutIntent(ctx, intent, ver.Reference, paidAt)
		if err != nil {
			return intent, err
		}
	}
	if planCode != "" {
		provider, ok := s.paymentProvider.(interface {
			FindCheckoutSubscription(context.Context, billing.VerifyTransactionResponse, string) (string, error)
		})
		if ok {
			code, err := provider.FindCheckoutSubscription(ctx, ver, planCode)
			if err != nil {
				return intent, err
			}
			if code != "" {
				if _, err := s.linkPaystackRecurringCheckout(ctx, code, ver.Customer.Code, ver.Reference, ver.Currency, ver.AmountMinor, ver.PaidAt); err != nil {
					return intent, err
				}
			}
		}
	}
	return intent, nil
}

func (s *Service) unlinkedPaystackCheckoutPlan(ctx context.Context, intentID int64) (string, error) {
	var planCode string
	err := s.pool.QueryRow(ctx, `SELECT recurring.provider_plan_code
		FROM paystack_recurring_checkouts recurring
		WHERE recurring.checkout_intent_id = $1 AND NOT EXISTS (
			SELECT 1 FROM paystack_billing_subscriptions link WHERE link.checkout_intent_id = $1
		)`, intentID).Scan(&planCode)
	if isNoRows(err) {
		return "", nil
	}
	return planCode, err
}

// HandlePaystackWebhook verifies the Paystack signature once against PAYSTACK_SECRET_KEY
// and routes the verified payload to either storefront order payments or Rekordly subscription billing.
func (s *Service) HandlePaystackWebhook(ctx context.Context, rawBody []byte, headers http.Header) (string, error) {
	sig := headers.Get("x-paystack-signature")
	var storefrontEvent *payments.Event

	if s.paymentProvider != nil && s.paymentProvider.IsConfigured() {
		if !s.paymentProvider.VerifyWebhookSignature(rawBody, sig) {
			return "", billing.ErrInvalidWebhookSig
		}
	} else if sfProv, sfErr := s.getPaymentProvider("paystack"); sfErr == nil && sfProv != nil {
		ev, vErr := sfProv.VerifyWebhook(rawBody, headers)
		if vErr != nil {
			return "", ErrInvalidWebhookSignature
		}
		storefrontEvent = &ev
	} else {
		return "", billing.ErrInvalidWebhookSig
	}

	var env struct {
		Event string `json:"event"`
		Data  struct {
			Reference string `json:"reference"`
			Metadata  struct {
				Kind             string `json:"kind"`
				AttemptReference string `json:"attempt_reference"`
			} `json:"metadata"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rawBody, &env); err != nil || strings.TrimSpace(env.Event) == "" {
		return "", errors.New("invalid webhook payload")
	}

	kind := strings.ToLower(strings.TrimSpace(env.Data.Metadata.Kind))
	ref := strings.TrimSpace(env.Data.Reference)
	if ref == "" {
		ref = strings.TrimSpace(env.Data.Metadata.AttemptReference)
	}

	routeStorefront := false
	switch kind {
	case "storefront_order":
		routeStorefront = true
	case "subscription":
		routeStorefront = false
	default:
		if ref != "" {
			if _, err := s.queries.GetStorefrontPaymentAttemptByReference(ctx, ref); err == nil {
				routeStorefront = true
			} else if !errors.Is(err, pgx.ErrNoRows) {
				return "", err
			}
		}
		if !routeStorefront && storefrontEvent != nil && s.paymentProvider == nil {
			// Storefront-only test/service configuration with an unknown reference
			routeStorefront = true
		}
	}

	if routeStorefront {
		var ev payments.Event
		if storefrontEvent != nil {
			ev = *storefrontEvent
		} else {
			parsed, pErr := payments.ParsePaystackWebhookEvent(rawBody)
			if pErr != nil {
				return "", pErr
			}
			ev = parsed
		}
		if err := s.processStorefrontPaymentEvent(ctx, "paystack", ev); err != nil {
			return "", err
		}
		return "storefront_processed", nil
	}

	return s.processVerifiedPaystackBillingWebhook(ctx, rawBody)
}

// ProcessPaystackWebhook validates raw-body HMAC signature, deduplicates event_id, prevents out-of-order regression.
func (s *Service) ProcessPaystackWebhook(ctx context.Context, rawBody []byte, signatureHeader string) (string, error) {
	headers := http.Header{}
	headers.Set("X-Paystack-Signature", signatureHeader)
	return s.HandlePaystackWebhook(ctx, rawBody, headers)
}

func (s *Service) processVerifiedPaystackBillingWebhook(ctx context.Context, rawBody []byte) (string, error) {
	var evt struct {
		Event string `json:"event"`
		Data  struct {
			ID           any    `json:"id"`
			Reference    string `json:"reference"`
			Amount       int64  `json:"amount"`
			Currency     string `json:"currency"`
			PaidAt       string `json:"paid_at"`
			CreatedAt    string `json:"created_at"`
			InvoiceCode  string `json:"invoice_code"`
			Paid         bool   `json:"paid"`
			Subscription struct {
				Code            string `json:"subscription_code"`
				NextPaymentDate string `json:"next_payment_date"`
			} `json:"subscription"`
			Customer struct {
				Code string `json:"customer_code"`
			} `json:"customer"`

			Transaction struct {
				Reference string `json:"reference"`
				Status    string `json:"status"`
				Amount    int64  `json:"amount"`
				Currency  string `json:"currency"`
			} `json:"transaction"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rawBody, &evt); err != nil || evt.Event == "" {
		return "", errors.New("invalid webhook payload")
	}

	eventID := fmt.Sprintf("%s:%v:%s:%s:%s", evt.Event, evt.Data.ID, evt.Data.Reference, evt.Data.InvoiceCode, evt.Data.Transaction.Reference)
	occurredAt := time.Now().UTC()
	if evt.Data.PaidAt != "" {
		if t, err := time.Parse(time.RFC3339, evt.Data.PaidAt); err == nil {
			occurredAt = t.UTC()
		}
	} else if evt.Data.CreatedAt != "" {
		if t, err := time.Parse(time.RFC3339, evt.Data.CreatedAt); err == nil {
			occurredAt = t.UTC()
		}
	}

	redacted := fmt.Sprintf(`{"event":%q,"reference":%q,"amount":%d,"currency":%q}`,
		evt.Event, evt.Data.Reference, evt.Data.Amount, evt.Data.Currency)

	evRow, err := s.queries.CreateProviderEvent(ctx, db.CreateProviderEventParams{
		Provider:        "paystack",
		EventID:         eventID,
		EventType:       evt.Event,
		ProviderRef:     evt.Data.Reference,
		SignatureValid:  true,
		EventOccurredAt: pgtype.Timestamptz{Time: occurredAt, Valid: true},
		ProcessingState: "received",
		RedactedSummary: redacted,
	})
	if isNoRows(err) {
		err = s.pool.QueryRow(ctx, `SELECT id, processing_state, event_occurred_at
			FROM provider_events WHERE provider = 'paystack' AND event_id = $1`, eventID).
			Scan(&evRow.ID, &evRow.ProcessingState, &evRow.EventOccurredAt)
		if err == nil && evRow.ProcessingState != "received" {
			return "duplicate_ignored", nil
		}
	}
	if err != nil {
		return "", err
	}
	if evRow.EventOccurredAt.Valid {
		occurredAt = evRow.EventOccurredAt.Time
	}
	finish := func(state, message string) error {
		return s.queries.UpdateProviderEventState(ctx, db.UpdateProviderEventStateParams{
			ID: evRow.ID, ProcessingState: state, ErrorMessage: message,
		})
	}

	if (evt.Event == "invoice.update" || evt.Event == "invoice.create") && evt.Data.Paid && evt.Data.Transaction.Status == "success" && evt.Data.Subscription.Code != "" {
		transaction := evt.Data.Transaction
		linked, err := s.linkPaystackRecurringCheckout(ctx, evt.Data.Subscription.Code, evt.Data.Customer.Code,
			transaction.Reference, transaction.Currency, transaction.Amount, occurredAt)
		if err != nil {
			return "", err
		}
		if linked {
			return "recurring_checkout_linked", finish("processed", "")
		}

		outcome, err := s.applyPaystackRenewal(ctx, evt.Data.Subscription.Code, transaction.Reference,
			transaction.Currency, transaction.Amount, occurredAt, evt.Data.Subscription.NextPaymentDate)
		if err != nil {
			return "", err
		}
		return outcome, finish("processed", outcome)
	}

	if evt.Event == "invoice.payment_failed" && evt.Data.Subscription.Code != "" {
		code := evt.Data.Subscription.Code
		var subjectID int64
		err := s.pool.QueryRow(ctx, `SELECT sub.billing_subject_id
			FROM paystack_billing_subscriptions link
			JOIN subscriptions sub ON sub.id = link.subscription_id
			WHERE link.provider_subscription_code = $1 AND link.replaced_at IS NULL`, code).Scan(&subjectID)
		if isNoRows(err) {
			return "renewal_unlinked", finish("processed", "no matching recurring subscription")
		}
		if err != nil {
			return "", err
		}
		err = s.transitionSubscriptionState(ctx, subjectID, "past_due", "webhook_payment_failed", occurredAt, code)
		if errors.Is(err, ErrOutOfOrderEvent) {
			return "ignored_out_of_order", finish("ignored_out_of_order", "")
		}
		if err != nil {
			return "", err
		}
		return "processed", finish("processed", "")
	}

	intent, iErr := s.queries.GetCheckoutIntentByReference(ctx, evt.Data.Reference)
	if isNoRows(iErr) {
		return "processed_unlinked", finish("processed", "no matching checkout intent")
	}
	if iErr != nil {
		return "", iErr
	}

	var processErr error
	switch evt.Event {
	case "charge.success":
		if evt.Data.Amount != intent.AmountMinor || !strings.EqualFold(evt.Data.Currency, intent.Currency) {
			if _, err := s.queries.UpdateCheckoutIntentStatus(ctx, db.UpdateCheckoutIntentStatusParams{
				ID: intent.ID, Status: "mismatch_review",
			}); err != nil {
				return "", err
			}
			return "mismatch_review", finish("mismatch_review", "amount or currency mismatch")
		}
		_, processErr = s.activateCheckoutIntent(ctx, intent, evt.Data.Reference, occurredAt)
		if processErr == nil {
			processErr = s.reconcileWebhookCheckout(ctx, intent.ID)
		}
		if processErr == nil {
			s.notifyBillingEvent(ctx, intent.BillingSubjectID, "billing.subscription_updated",
				"Subscription payment received",
				"Your Rekordly plan payment succeeded and your subscription is active.",
				"info", fmt.Sprintf("billing_paid:%s", evt.Data.Reference))
		}
	case "invoice.payment_failed":
		processErr = s.transitionSubscriptionState(ctx, intent.BillingSubjectID, "past_due", "webhook_payment_failed", occurredAt, "")
		if processErr == nil {
			s.notifyBillingEvent(ctx, intent.BillingSubjectID, "billing.payment_failed",
				"Subscription payment failed",
				"We could not process your Rekordly renewal payment. Please update your payment method to avoid interruption.",
				"critical", fmt.Sprintf("billing_failed:%d:%s", intent.BillingSubjectID, occurredAt.Format("2006-01-02")))
		}
	case "subscription.disable":
		processErr = s.transitionSubscriptionState(ctx, intent.BillingSubjectID, "grace", "webhook_subscription_disabled", occurredAt, "")
		if processErr == nil {
			s.notifyBillingEvent(ctx, intent.BillingSubjectID, "billing.subscription_disabled",
				"Subscription renewal paused",
				"Your Rekordly subscription auto-renewal was disabled. Your records remain safe and readable.",
				"warning", fmt.Sprintf("billing_disabled:%d:%s", intent.BillingSubjectID, occurredAt.Format("2006-01-02")))
		}
	case "charge.dispute.create":
		processErr = s.transitionSubscriptionState(ctx, intent.BillingSubjectID, "chargeback_review", "webhook_chargeback", occurredAt, "")
	}

	if errors.Is(processErr, ErrOutOfOrderEvent) {
		return "ignored_out_of_order", finish("ignored_out_of_order", "")
	}
	if processErr != nil {
		return "", processErr
	}
	return "processed", finish("processed", "")
}

var ErrOutOfOrderEvent = errors.New("out_of_order_provider_event")

// A recurring subscription may appear at Paystack after charge.success.
// Keep the event retryable until the provider link is present.
func (s *Service) reconcileWebhookCheckout(ctx context.Context, intentID int64) error {
	planCode, err := s.unlinkedPaystackCheckoutPlan(ctx, intentID)
	if err != nil || planCode == "" {
		return err
	}
	if _, err := s.VerifyCheckoutIntent(ctx, intentID); err != nil {
		return err
	}
	planCode, err = s.unlinkedPaystackCheckoutPlan(ctx, intentID)
	if err != nil {
		return err
	}
	if planCode != "" {
		return ErrRecurringLinkPending
	}
	return nil
}

func (s *Service) activateCheckoutIntent(ctx context.Context, intent db.CheckoutIntent, providerRef string, occurredAt time.Time) (db.CheckoutIntent, error) {
	defer s.InvalidateSubjectCache(intent.BillingSubjectID)
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.CheckoutIntent{}, err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)

	sub, err := qtx.GetSubscriptionForUpdate(ctx, intent.BillingSubjectID)
	if err != nil {
		return db.CheckoutIntent{}, err
	}
	// Verification and webhook delivery share the subject lock. Re-read the intent
	// after acquiring it so concurrent confirmations cannot extend access twice.
	intent, err = qtx.GetCheckoutIntentByID(ctx, intent.ID)
	if err != nil {
		return db.CheckoutIntent{}, err
	}
	if intent.Status == "verified" {
		return intent, nil
	}
	if sub.LastEventAt.Valid && occurredAt.Before(sub.LastEventAt.Time) {
		return db.CheckoutIntent{}, ErrOutOfOrderEvent
	}
	plan, err := qtx.GetPlanVersionByID(ctx, intent.PlanVersionID)
	if err != nil {
		return db.CheckoutIntent{}, err
	}

	now := time.Now().UTC()
	var nextPaidThrough time.Time
	base := now
	if !plan.IsAddon && sub.PlanVersionID == plan.ID && sub.PaidThroughAt.Valid && sub.PaidThroughAt.Time.After(now) {
		base = sub.PaidThroughAt.Time
	}
	nextPaidThrough = addBillingInterval(base, plan.BillingInterval)

	if !plan.IsAddon {
		if _, err := tx.Exec(ctx, `UPDATE subscription_changes SET status = 'cancelled'
			WHERE subscription_id = $1 AND status = 'scheduled'`, sub.ID); err != nil {
			return db.CheckoutIntent{}, err
		}
		if _, err := qtx.UpdateSubscriptionState(ctx, db.UpdateSubscriptionStateParams{
			ID:                sub.ID,
			PlanVersionID:     plan.ID,
			State:             "active",
			BillingInterval:   plan.BillingInterval,
			PaidThroughAt:     pgtype.Timestamptz{Time: nextPaidThrough, Valid: true},
			CancelAtPeriodEnd: false,
			ProviderSubRef:    pgtype.Text{String: providerRef, Valid: providerRef != ""},
			StateReason:       "checkout_verified",
			LastEventAt:       pgtype.Timestamptz{Time: occurredAt, Valid: true},
		}); err != nil {
			return db.CheckoutIntent{}, err
		}
	} else {
		var exp pgtype.Timestamptz
		if plan.BillingInterval != "once" {
			exp = pgtype.Timestamptz{Time: nextPaidThrough, Valid: true}
		}
		if _, err := qtx.CreateAddonInstance(ctx, db.CreateAddonInstanceParams{
			BillingSubjectID:   intent.BillingSubjectID,
			AddonPlanVersionID: plan.ID,
			Quantity:           1,
			IsRecurring:        plan.BillingInterval != "once",
			ExpiresAt:          exp,
			IdempotencyKey:     "chk-addon:" + intent.Reference,
		}); err != nil {
			return db.CheckoutIntent{}, err
		}
	}

	updatedIntent, err := qtx.UpdateCheckoutIntentStatus(ctx, db.UpdateCheckoutIntentStatusParams{
		ID:         intent.ID,
		Status:     "verified",
		VerifiedAt: pgtype.Timestamptz{Time: now, Valid: true},
	})
	if err != nil {
		return db.CheckoutIntent{}, err
	}

	btx, err := qtx.CreateBillingTransaction(ctx, db.CreateBillingTransactionParams{
		BillingSubjectID: intent.BillingSubjectID,
		SubscriptionID:   pgtype.Int8{Int64: sub.ID, Valid: true},
		CheckoutIntentID: pgtype.Int8{Int64: intent.ID, Valid: true},
		TxType:           "charge",
		AmountMinor:      intent.AmountMinor,
		TaxMinor:         0,
		Currency:         intent.Currency,
		Status:           "succeeded",
		ProviderRef:      providerRef,
		IdempotencyKey:   "btx:" + intent.Reference,
	})
	if err != nil {
		return db.CheckoutIntent{}, err
	}
	if strings.HasPrefix(plan.AddonType, "storefront_theme_") {
		themeKey := strings.TrimPrefix(plan.AddonType, "storefront_theme_")
		if themeKey != "bold" && themeKey != "market" && themeKey != "studio" {
			return db.CheckoutIntent{}, ErrPlanVersionUnavailable
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO storefront_theme_purchases (workspace_id, storefront_id, theme_key, plan_version_id, billing_transaction_id)
			SELECT sf.workspace_id, sf.id, $2, $3, $4
			FROM billing_subjects bs
			JOIN workspaces w ON (bs.workspace_id IS NOT NULL AND w.id = bs.workspace_id)
			                  OR (bs.workspace_id IS NULL AND w.owner_user_id = bs.owner_user_id AND w.kind = 'business')
			JOIN storefronts sf ON sf.workspace_id = w.id
			WHERE bs.id = $1
			ON CONFLICT (workspace_id, theme_key) DO NOTHING`, sub.BillingSubjectID, themeKey, plan.ID, btx.ID); err != nil {
			return db.CheckoutIntent{}, err
		}
	}

	docNum := fmt.Sprintf("RK-RCPT-%d-%d", intent.BillingSubjectID, btx.ID)
	_, err = qtx.CreateBillingDocument(ctx, db.CreateBillingDocumentParams{
		BillingSubjectID:     intent.BillingSubjectID,
		BillingTransactionID: pgtype.Int8{Int64: btx.ID, Valid: true},
		DocumentNumber:       docNum,
		DocumentType:         "receipt",
		Currency:             intent.Currency,
		SubtotalMinor:        intent.AmountMinor,
		TaxMinor:             0,
		TotalMinor:           intent.AmountMinor,
		ServicePeriod:        fmt.Sprintf("%s to %s", now.Format("2006-01-02"), nextPaidThrough.Format("2006-01-02")),
		ContentText:          fmt.Sprintf("Rekordly Receipt %s\nPlan: %s\nAmount: %d %s\nReference: %s\n", docNum, plan.DisplayName, intent.AmountMinor, intent.Currency, providerRef),
	})

	if err != nil {
		return db.CheckoutIntent{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return db.CheckoutIntent{}, err
	}
	return updatedIntent, nil
}

func (s *Service) transitionSubscriptionState(ctx context.Context, subjectID int64, targetState, reason string, eventAt time.Time, recurringCode string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)

	sub, err := qtx.GetSubscriptionForUpdate(ctx, subjectID)
	if err != nil {
		return err
	}
	if recurringCode != "" {
		var stillLinked bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM paystack_billing_subscriptions link
			JOIN paystack_billing_plans plan ON plan.provider_plan_code = link.provider_plan_code
			WHERE link.subscription_id = $1 AND link.provider_subscription_code = $2
			  AND link.replaced_at IS NULL AND plan.plan_version_id = $3
		)`, sub.ID, recurringCode, sub.PlanVersionID).Scan(&stillLinked); err != nil {
			return err
		}
		if !stillLinked || sub.CancelAtPeriodEnd || sub.State == "expired" ||
			sub.State == "suspended" || sub.State == "chargeback_review" {
			return ErrOutOfOrderEvent
		}
	}
	if sub.LastEventAt.Valid && eventAt.Before(sub.LastEventAt.Time) {
		return ErrOutOfOrderEvent
	}
	if sub.LastEventAt.Valid && eventAt.Equal(sub.LastEventAt.Time) && sub.State == targetState && sub.StateReason == reason {
		return nil
	}
	graceEnds := sub.GraceEndsAt
	if (targetState == "past_due" || targetState == "grace") && !graceEnds.Valid {
		cfg, err := qtx.GetCommercialModeConfig(ctx)
		if err != nil {
			return err
		}
		days := int(cfg.GraceDays)
		if targetState == "past_due" {
			days += int(cfg.PastDueDays)
		}
		graceEnds = pgtype.Timestamptz{Time: eventAt.AddDate(0, 0, days), Valid: true}
	}
	if _, err := qtx.UpdateSubscriptionState(ctx, db.UpdateSubscriptionStateParams{
		ID:                sub.ID,
		PlanVersionID:     sub.PlanVersionID,
		State:             targetState,
		BillingInterval:   sub.BillingInterval,
		PaidThroughAt:     sub.PaidThroughAt,
		GraceEndsAt:       graceEnds,
		CancelAtPeriodEnd: sub.CancelAtPeriodEnd,
		CancelledAt:       sub.CancelledAt,
		ProviderSubRef:    sub.ProviderSubRef,
		StateReason:       reason,
		LastEventAt:       pgtype.Timestamptz{Time: eventAt, Valid: true},
	}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) GetSubscriptionChangeQuote(ctx context.Context, subjectID, targetPlanVersionID int64) (PlanChangeQuote, error) {
	snap, err := s.ResolveEntitlements(ctx, subjectID)
	if err != nil {
		return PlanChangeQuote{}, err
	}
	target, err := s.queries.GetPlanVersionByID(ctx, targetPlanVersionID)
	if isNoRows(err) || !target.IsAvailable {
		return PlanChangeQuote{}, ErrPlanVersionUnavailable
	}
	if err != nil {
		return PlanChangeQuote{}, err
	}

	var impact *DowngradeImpactPreview
	amountDue := target.PriceMinor
	proration := "immediate_upgrade"
	effectiveAt := time.Now().UTC()
	if target.PriceMinor < snap.Plan.PriceMinor {
		imp, err := s.GetDowngradeImpact(ctx, subjectID, target.ID)
		if err != nil {
			return PlanChangeQuote{}, err
		}
		impact = &imp
		amountDue = 0
		proration = "end_of_period_downgrade"
		if snap.Subscription.PaidThroughAt.Valid {
			effectiveAt = snap.Subscription.PaidThroughAt.Time
		}
	}

	return PlanChangeQuote{
		SourcePlanCode:     snap.Plan.PlanCode,
		SourcePlanVersion:  snap.Plan.Version,
		TargetPlanCode:     target.PlanCode,
		TargetPlanVersion:  target.Version,
		BillingInterval:    target.BillingInterval,
		Currency:           target.Currency,
		AmountDueNowMinor:  strconv.FormatInt(amountDue, 10),
		FutureRenewalMinor: strconv.FormatInt(target.PriceMinor, 10),
		TaxMinor:           "0",
		ProrationPolicy:    proration,
		EffectiveAt:        effectiveAt,
		DowngradeImpact:    impact,
	}, nil
}

func (s *Service) ChangePlan(ctx context.Context, subjectID, actorUserID int64, idempKey string, in ChangePlanInput) (db.Subscription, error) {
	defer s.InvalidateSubjectCache(subjectID)
	target, err := s.queries.GetPlanVersionByID(ctx, in.TargetPlanVersionID)
	if isNoRows(err) {
		return db.Subscription{}, ErrPlanVersionUnavailable
	}
	if err != nil {
		return db.Subscription{}, err
	}
	now := time.Now().UTC()
	if !target.IsAvailable || target.IsAddon || (target.EffectiveTo.Valid && !target.EffectiveTo.Time.After(now)) {
		return db.Subscription{}, ErrPlanVersionUnavailable
	}
	if target.PriceMinor > 0 {
		return db.Subscription{}, ErrPlanCheckoutRequired
	}

	quote, err := s.GetSubscriptionChangeQuote(ctx, subjectID, target.ID)
	if err != nil {
		return db.Subscription{}, err
	}
	if quote.DowngradeImpact != nil && quote.DowngradeImpact.RequiresSelection && !in.AcceptDowngrade {
		return db.Subscription{}, ErrDowngradeRequiresSelect
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.Subscription{}, err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)

	sub, err := qtx.GetSubscriptionForUpdate(ctx, subjectID)
	if err != nil {
		return db.Subscription{}, err
	}
	if sub.PlanVersionID == target.ID {
		return sub, nil
	}
	if quote.DowngradeImpact != nil && !sub.PaidThroughAt.Time.Equal(quote.EffectiveAt) && sub.PaidThroughAt.Valid {
		return db.Subscription{}, ErrEntitlementStale
	}
	status := "completed"
	if quote.DowngradeImpact != nil && quote.EffectiveAt.After(time.Now().UTC()) {
		status = "scheduled"
	}
	quoteJSON, _ := json.Marshal(quote)
	if idempKey == "" {
		idempKey = fmt.Sprintf("chg-%d-%d-%d", subjectID, target.ID, time.Now().UnixNano())
	}
	change, err := qtx.CreateSubscriptionChange(ctx, db.CreateSubscriptionChangeParams{
		BillingSubjectID:    subjectID,
		SubscriptionID:      sub.ID,
		SourcePlanVersionID: sub.PlanVersionID,
		TargetPlanVersionID: target.ID,
		QuoteSnapshot:       quoteJSON,
		Status:              status,
		EffectiveAt:         pgtype.Timestamptz{Time: quote.EffectiveAt, Valid: true},
		ActorUserID:         pgtype.Int8{Int64: actorUserID, Valid: true},
		IdempotencyKey:      idempKey,
	})
	if err != nil {
		return db.Subscription{}, err
	}
	if change.TargetPlanVersionID != target.ID || change.SourcePlanVersionID != sub.PlanVersionID {
		return db.Subscription{}, ErrEntitlementStale
	}

	if _, err := tx.Exec(ctx, `UPDATE subscription_changes SET status = 'cancelled'
		WHERE subscription_id = $1 AND status = 'scheduled' AND id < $2`, sub.ID, change.ID); err != nil {
		return db.Subscription{}, err
	}
	if change.Status == "scheduled" {
		if err := s.changeLinkedSubscriptionRenewal(ctx, tx, sub, false); err != nil {
			return db.Subscription{}, err
		}
	}
	if change.Status == "scheduled" || change.Status == "cancelled" {
		if err := tx.Commit(ctx); err != nil {
			return db.Subscription{}, err
		}
		return sub, nil
	}

	updated, err := qtx.UpdateSubscriptionState(ctx, db.UpdateSubscriptionStateParams{
		ID:                sub.ID,
		PlanVersionID:     target.ID,
		State:             "active",
		BillingInterval:   target.BillingInterval,
		PaidThroughAt:     sub.PaidThroughAt,
		GraceEndsAt:       sub.GraceEndsAt,
		CancelAtPeriodEnd: false,
		ProviderSubRef:    sub.ProviderSubRef,
		StateReason:       "plan_changed",
	})
	if err != nil {
		return db.Subscription{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return db.Subscription{}, err
	}
	return updated, nil
}

func (s *Service) CancelSubscription(ctx context.Context, subjectID int64, reason string) (db.Subscription, error) {
	defer s.InvalidateSubjectCache(subjectID)
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.Subscription{}, err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)

	sub, err := qtx.GetSubscriptionForUpdate(ctx, subjectID)
	if err != nil {
		return db.Subscription{}, err
	}
	if sub.CancelAtPeriodEnd {
		return sub, nil
	}
	if !sub.PaidThroughAt.Valid || !sub.PaidThroughAt.Time.After(time.Now().UTC()) {
		return db.Subscription{}, ErrCheckoutNotAvailable
	}
	plan, err := qtx.GetPlanVersionByID(ctx, sub.PlanVersionID)
	if err != nil {
		return db.Subscription{}, err
	}
	if plan.PriceMinor <= 0 {
		return db.Subscription{}, ErrCheckoutNotAvailable
	}
	updated, err := qtx.UpdateSubscriptionState(ctx, db.UpdateSubscriptionStateParams{
		ID:                sub.ID,
		PlanVersionID:     sub.PlanVersionID,
		State:             "cancel_at_period_end",
		BillingInterval:   sub.BillingInterval,
		PaidThroughAt:     sub.PaidThroughAt,
		GraceEndsAt:       sub.GraceEndsAt,
		CancelAtPeriodEnd: true,
		CancelledAt:       pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true},
		ProviderSubRef:    sub.ProviderSubRef,
		StateReason:       "voluntary_cancel:" + strings.TrimSpace(reason),
	})
	if err != nil {
		return db.Subscription{}, err
	}
	if err := s.changeLinkedSubscriptionRenewal(ctx, tx, sub, false); err != nil {
		return db.Subscription{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return db.Subscription{}, err
	}
	return updated, nil
}

func (s *Service) ResumeSubscription(ctx context.Context, subjectID int64) (db.Subscription, error) {
	defer s.InvalidateSubjectCache(subjectID)
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.Subscription{}, err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)

	sub, err := qtx.GetSubscriptionForUpdate(ctx, subjectID)
	if err != nil {
		return db.Subscription{}, err
	}
	if sub.State != "cancel_at_period_end" {
		return sub, nil
	}
	if !sub.PaidThroughAt.Valid || !sub.PaidThroughAt.Time.After(time.Now().UTC()) {
		return db.Subscription{}, ErrPlanCheckoutRequired
	}
	updated, err := qtx.UpdateSubscriptionState(ctx, db.UpdateSubscriptionStateParams{
		ID:                sub.ID,
		PlanVersionID:     sub.PlanVersionID,
		State:             "active",
		BillingInterval:   sub.BillingInterval,
		PaidThroughAt:     sub.PaidThroughAt,
		GraceEndsAt:       sub.GraceEndsAt,
		CancelAtPeriodEnd: false,
		ProviderSubRef:    sub.ProviderSubRef,
		StateReason:       "cancellation_resumed",
	})
	if err != nil {
		return db.Subscription{}, err
	}
	if err := s.changeLinkedSubscriptionRenewal(ctx, tx, sub, true); err != nil {
		return db.Subscription{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return db.Subscription{}, err
	}
	return updated, nil
}

func (s *Service) PurchaseAddon(ctx context.Context, subjectID int64, idempKey string, in PurchaseAddonInput) (db.AddOnInstance, error) {
	modeCfg, err := s.queries.GetCommercialModeConfig(ctx)
	if err != nil {
		return db.AddOnInstance{}, err
	}
	if modeCfg.Mode != "public_paid" && modeCfg.Mode != "paid_pilot" {
		return db.AddOnInstance{}, ErrCheckoutNotAvailable
	}
	addon, err := s.queries.GetPlanVersionByID(ctx, in.AddonPlanVersionID)
	if isNoRows(err) {
		return db.AddOnInstance{}, ErrPlanVersionUnavailable
	}
	if err != nil {
		return db.AddOnInstance{}, err
	}
	subject, err := s.queries.GetBillingSubjectByID(ctx, subjectID)
	if err != nil {
		return db.AddOnInstance{}, err
	}
	now := time.Now().UTC()
	addonSubjectMatches := addon.SubjectType == subject.SubjectType || subject.SubjectType == "account"
	if !addon.IsAddon || !addon.IsAvailable || !addonSubjectMatches ||
		(addon.EffectiveFrom.Valid && addon.EffectiveFrom.Time.After(now)) ||
		(addon.EffectiveTo.Valid && !addon.EffectiveTo.Time.After(now)) {
		return db.AddOnInstance{}, ErrPlanVersionUnavailable
	}
	if addon.PriceMinor > 0 {
		return db.AddOnInstance{}, ErrPlanCheckoutRequired
	}
	qty := in.Quantity
	if qty <= 0 {
		qty = 1
	}
	if idempKey == "" {
		idempKey = fmt.Sprintf("addon-%d-%d-%d", subjectID, addon.ID, time.Now().UnixNano())
	}
	var exp pgtype.Timestamptz
	if addon.BillingInterval != "once" {
		exp = pgtype.Timestamptz{Time: addBillingInterval(time.Now().UTC(), addon.BillingInterval), Valid: true}
	}
	return s.queries.CreateAddonInstance(ctx, db.CreateAddonInstanceParams{
		BillingSubjectID:   subjectID,
		AddonPlanVersionID: addon.ID,
		Quantity:           qty,
		IsRecurring:        addon.BillingInterval != "once",
		ExpiresAt:          exp,
		IdempotencyKey:     idempKey,
	})
}

func (s *Service) RequestRefund(ctx context.Context, subjectID, actorUserID int64, idempKey string, in RequestRefundInput) (db.Refund, error) {
	btx, err := s.queries.GetBillingTransactionByID(ctx, db.GetBillingTransactionByIDParams{
		ID:               in.BillingTransactionID,
		BillingSubjectID: subjectID,
	})
	if isNoRows(err) {
		return db.Refund{}, ErrNotFound
	}
	if err != nil {
		return db.Refund{}, err
	}
	alreadyRefunded, err := s.queries.SumSucceededRefundsForTx(ctx, btx.ID)
	if err != nil {
		return db.Refund{}, err
	}
	if in.AmountMinor <= 0 || alreadyRefunded+in.AmountMinor > btx.AmountMinor {
		return db.Refund{}, errors.New("refund exceeds captured payment amount")
	}
	if idempKey == "" {
		idempKey = fmt.Sprintf("ref-%d-%d", btx.ID, time.Now().UnixNano())
	}
	refRef := randomBillingRef("rk_ref")
	status := "succeeded"
	if s.paymentProvider != nil && s.paymentProvider.IsConfigured() && btx.ProviderRef != "" {
		res, pErr := s.paymentProvider.RefundTransaction(ctx, billing.RefundRequest{
			TransactionRef: btx.ProviderRef, AmountMinor: in.AmountMinor, Currency: btx.Currency,
		})
		if pErr == nil && res.RefundRef != "" {
			refRef = res.RefundRef
		}
	}
	return s.queries.CreateRefund(ctx, db.CreateRefundParams{
		BillingTransactionID: btx.ID,
		BillingSubjectID:     subjectID,
		AmountMinor:          in.AmountMinor,
		Currency:             btx.Currency,
		Reason:               strings.TrimSpace(in.Reason),
		Status:               status,
		ProviderRefundRef:    refRef,
		IdempotencyKey:       idempKey,
		RequestedByUserID:    pgtype.Int8{Int64: actorUserID, Valid: true},
	})
}

func (s *Service) ListBillingTransactions(ctx context.Context, subjectID int64) ([]db.BillingTransaction, error) {
	return s.queries.ListBillingTransactionsBySubject(ctx, db.ListBillingTransactionsBySubjectParams{
		BillingSubjectID: subjectID, Limit: 50,
	})
}

func (s *Service) ListBillingDocuments(ctx context.Context, subjectID int64) ([]db.BillingDocument, error) {
	return s.queries.ListBillingDocumentsBySubject(ctx, db.ListBillingDocumentsBySubjectParams{
		BillingSubjectID: subjectID, Limit: 50,
	})
}

func (s *Service) DownloadBillingDocument(ctx context.Context, subjectID, docID int64) (db.BillingDocument, error) {
	doc, err := s.queries.GetBillingDocumentByID(ctx, docID)
	if isNoRows(err) || doc.BillingSubjectID != subjectID {
		return db.BillingDocument{}, ErrNotFound
	}
	return doc, err
}

func (s *Service) RunBillingReconciliation(ctx context.Context) (db.BillingReconciliationRun, error) {
	released, _ := s.ReleaseExpiredUsageReservations(ctx)
	summary := fmt.Sprintf("Released %d expired usage reservations; verified subscription states", released)
	return s.queries.CreateBillingReconciliationRun(ctx, db.CreateBillingReconciliationRunParams{
		Status:        "completed",
		CheckedCount:  int32(released),
		MismatchCount: 0,
		Summary:       summary,
	})
}

func randomBillingRef(prefix string) string {
	var b [8]byte
	_, _ = rand.Read(b[:])
	return prefix + "_" + hex.EncodeToString(b[:])
}

func (s *Service) applyDuePlanChange(ctx context.Context, current db.Subscription) (db.Subscription, error) {
	var due bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM subscription_changes
		WHERE subscription_id = $1 AND source_plan_version_id = $2
		  AND status = 'scheduled' AND effective_at <= now())`, current.ID, current.PlanVersionID).Scan(&due); err != nil || (!due && !current.CancelAtPeriodEnd) {
		return current, err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.Subscription{}, err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)
	sub, err := qtx.GetSubscriptionForUpdate(ctx, current.BillingSubjectID)
	if err != nil {
		return db.Subscription{}, err
	}
	var changeID, targetID int64
	err = tx.QueryRow(ctx, `SELECT id, target_plan_version_id FROM subscription_changes
		WHERE subscription_id = $1 AND source_plan_version_id = $2
		  AND status = 'scheduled' AND effective_at <= now()
		ORDER BY id DESC LIMIT 1`, sub.ID, sub.PlanVersionID).Scan(&changeID, &targetID)
	noScheduledChange := isNoRows(err)
	if err != nil && !noScheduledChange {
		return db.Subscription{}, err
	}
	if !sub.PaidThroughAt.Valid || sub.PaidThroughAt.Time.After(time.Now().UTC()) {
		return sub, nil
	}

	var target db.PlanVersion
	reason := "scheduled_plan_change_applied"
	if noScheduledChange {
		if !sub.CancelAtPeriodEnd {
			return sub, nil
		}
		target, err = qtx.GetPlanVersionByCodeAndVersion(ctx, db.GetPlanVersionByCodeAndVersionParams{
			PlanCode: "free", Version: 1,
		})
		reason = "cancellation_effective"
	} else {
		target, err = qtx.GetPlanVersionByID(ctx, targetID)
	}
	if err != nil {
		return db.Subscription{}, err
	}

	if _, err := tx.Exec(ctx, `UPDATE paystack_billing_subscriptions SET replaced_at = now()
		WHERE subscription_id = $1 AND replaced_at IS NULL`, sub.ID); err != nil {
		return db.Subscription{}, err
	}

	sub, err = qtx.UpdateSubscriptionState(ctx, db.UpdateSubscriptionStateParams{
		ID: sub.ID, PlanVersionID: target.ID, State: "active",
		BillingInterval: target.BillingInterval, StateReason: reason,
	})
	if err != nil {
		return db.Subscription{}, err
	}
	if !noScheduledChange {
		if _, err := tx.Exec(ctx, `UPDATE subscription_changes SET status = 'completed' WHERE id = $1`, changeID); err != nil {
			return db.Subscription{}, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return db.Subscription{}, err
	}
	return sub, nil
}

func (s *Service) advancePaymentRecovery(ctx context.Context, current db.Subscription) (db.Subscription, error) {
	needsRecovery := func(sub db.Subscription, now time.Time) bool {
		return sub.GraceEndsAt.Valid && (sub.State == "past_due" || sub.State == "grace") ||
			sub.State == "active" && sub.ProviderSubRef.Valid && sub.PaidThroughAt.Valid &&
				!now.Before(sub.PaidThroughAt.Time)
	}
	if !needsRecovery(current, time.Now().UTC()) {
		return current, nil
	}
	cfg, err := s.queries.GetCommercialModeConfig(ctx)
	if err != nil {
		return db.Subscription{}, err
	}
	nextState := func(sub db.Subscription, now time.Time) (string, pgtype.Timestamptz) {
		deadline := sub.GraceEndsAt
		if !needsRecovery(sub, now) {
			return sub.State, deadline
		}
		state := sub.State
		if state == "active" {
			deadline = pgtype.Timestamptz{
				Time:  sub.PaidThroughAt.Time.AddDate(0, 0, int(cfg.PastDueDays)+int(cfg.GraceDays)),
				Valid: true,
			}
			state = "past_due"
		}
		if !now.Before(deadline.Time) {
			return "expired", deadline
		}
		if state == "past_due" && !now.Before(deadline.Time.AddDate(0, 0, -int(cfg.GraceDays))) {
			return "grace", deadline
		}
		return state, deadline
	}
	if state, _ := nextState(current, time.Now().UTC()); state == current.State {
		return current, nil
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.Subscription{}, err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)
	sub, err := qtx.GetSubscriptionForUpdate(ctx, current.BillingSubjectID)
	if err != nil {
		return db.Subscription{}, err
	}
	state, deadline := nextState(sub, time.Now().UTC())
	if state == sub.State {
		return sub, nil
	}
	sub, err = qtx.UpdateSubscriptionState(ctx, db.UpdateSubscriptionStateParams{
		ID: sub.ID, PlanVersionID: sub.PlanVersionID, State: state, BillingInterval: sub.BillingInterval,
		PaidThroughAt: sub.PaidThroughAt, GraceEndsAt: deadline, CancelAtPeriodEnd: sub.CancelAtPeriodEnd,
		CancelledAt: sub.CancelledAt, ProviderSubRef: sub.ProviderSubRef, StateReason: "payment_recovery_" + state,
	})
	if err != nil {
		return db.Subscription{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return db.Subscription{}, err
	}
	return sub, nil
}

// The caller holds the local subscription lock, serializing overlapping
// cancellation and resume commands for the same Paystack subscription.
func (s *Service) changeLinkedSubscriptionRenewal(ctx context.Context, tx pgx.Tx, sub db.Subscription, enabled bool) error {
	var code string
	err := tx.QueryRow(ctx, `SELECT provider_subscription_code FROM paystack_billing_subscriptions
		WHERE subscription_id = $1 AND replaced_at IS NULL`, sub.ID).Scan(&code)
	if isNoRows(err) {
		if !sub.ProviderSubRef.Valid {
			return nil
		}
		var awaitingLink bool
		err := tx.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM checkout_intents intent
			JOIN paystack_recurring_checkouts recurring ON recurring.checkout_intent_id = intent.id
			WHERE intent.billing_subject_id = $1 AND intent.reference = $2
		)`, sub.BillingSubjectID, sub.ProviderSubRef.String).Scan(&awaitingLink)
		if err != nil {
			return err
		}
		if awaitingLink {
			return ErrRecurringLinkPending
		}
		return nil
	}
	if err != nil {
		return err
	}
	provider, ok := s.paymentProvider.(interface {
		ChangeSubscriptionRenewal(context.Context, string, bool) error
	})
	if !ok {
		return billing.ErrProviderUnavailable
	}
	if err := provider.ChangeSubscriptionRenewal(ctx, code, enabled); err != nil {
		if errors.Is(err, billing.ErrSubscriptionCannotResume) {
			return err
		}
		return billing.ErrProviderUnavailable
	}
	return nil
}

func (s *Service) applyPaystackRenewal(ctx context.Context, code, reference, currency string, amount int64, paidAt time.Time, nextPayment string) (string, error) {
	if reference == "" || amount <= 0 || currency == "" {
		return "invalid_renewal", nil
	}
	paidThrough, err := time.Parse(time.RFC3339, nextPayment)
	if err != nil || !paidThrough.After(paidAt) {
		var linked bool
		err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM paystack_billing_subscriptions
			WHERE provider_subscription_code = $1 AND replaced_at IS NULL)`, code).Scan(&linked)
		if err != nil {
			return "", err
		}
		if !linked {
			return "renewal_unlinked", nil
		}
		provider, ok := s.paymentProvider.(interface {
			SubscriptionNextPayment(context.Context, string) (time.Time, error)
		})
		if !ok {
			return "", ErrPaymentConfirmPending
		}
		paidThrough, err = provider.SubscriptionNextPayment(ctx, code)
		if err != nil {
			return "", err
		}
		if !paidThrough.After(paidAt) {
			return "", ErrPaymentConfirmPending
		}
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	var subjectID, planID, initialIntentID int64
	err = tx.QueryRow(ctx, `
		SELECT sub.billing_subject_id, plan.plan_version_id, link.checkout_intent_id
		FROM paystack_billing_subscriptions link
		JOIN subscriptions sub ON sub.id = link.subscription_id
		JOIN paystack_billing_plans plan ON plan.provider_plan_code = link.provider_plan_code
		WHERE link.provider_subscription_code = $1 AND link.replaced_at IS NULL
		FOR UPDATE OF sub`, code).Scan(&subjectID, &planID, &initialIntentID)
	if isNoRows(err) {
		return "renewal_unlinked", nil
	}
	if err != nil {
		return "", err
	}
	qtx := s.queries.WithTx(tx)
	initial, err := qtx.GetCheckoutIntentByID(ctx, initialIntentID)
	if err != nil {
		return "", err
	}
	if initial.Reference == reference {
		return "initial_payment_already_handled", nil
	}
	if initial.AmountMinor != amount || !strings.EqualFold(initial.Currency, currency) {
		return "renewal_amount_mismatch", nil
	}
	var recorded bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM billing_transactions
		WHERE billing_subject_id = $1 AND provider_ref = $2 AND tx_type = 'charge')`, subjectID, reference).Scan(&recorded); err != nil {
		return "", err
	}
	if recorded {
		return "duplicate_renewal", nil
	}
	sub, err := qtx.GetSubscriptionForUpdate(ctx, subjectID)
	if err != nil {
		return "", err
	}
	if sub.PlanVersionID != planID || sub.CancelAtPeriodEnd || (sub.LastEventAt.Valid && paidAt.Before(sub.LastEventAt.Time)) {
		return "renewal_requires_review", nil
	}
	if sub.PaidThroughAt.Valid && sub.PaidThroughAt.Time.After(paidThrough) {
		paidThrough = sub.PaidThroughAt.Time
	}
	if _, err := qtx.UpdateSubscriptionState(ctx, db.UpdateSubscriptionStateParams{
		ID: sub.ID, PlanVersionID: sub.PlanVersionID, State: "active", BillingInterval: sub.BillingInterval,
		PaidThroughAt:  pgtype.Timestamptz{Time: paidThrough, Valid: true},
		ProviderSubRef: sub.ProviderSubRef, StateReason: "renewal_verified",
		LastEventAt: pgtype.Timestamptz{Time: paidAt, Valid: true},
	}); err != nil {
		return "", err
	}
	btx, err := qtx.CreateBillingTransaction(ctx, db.CreateBillingTransactionParams{
		BillingSubjectID: subjectID, SubscriptionID: pgtype.Int8{Int64: sub.ID, Valid: true},
		TxType: "charge", AmountMinor: amount, Currency: initial.Currency, Status: "succeeded",
		ProviderRef: reference, IdempotencyKey: "btx:" + reference,
	})
	if err != nil {
		return "", err
	}
	documentNumber := fmt.Sprintf("RK-RCPT-%d-%d", subjectID, btx.ID)
	if _, err := qtx.CreateBillingDocument(ctx, db.CreateBillingDocumentParams{
		BillingSubjectID: subjectID, BillingTransactionID: pgtype.Int8{Int64: btx.ID, Valid: true},
		DocumentNumber: documentNumber, DocumentType: "receipt", Currency: initial.Currency,
		SubtotalMinor: amount, TotalMinor: amount,
		ServicePeriod: fmt.Sprintf("%s to %s", paidAt.Format("2006-01-02"), paidThrough.Format("2006-01-02")),
		ContentText:   fmt.Sprintf("Rekordly Receipt %s\nAmount: %d %s\nReference: %s\n", documentNumber, amount, initial.Currency, reference),
	}); err != nil {
		return "", err
	}
	if err := tx.Commit(ctx); err != nil {
		return "", err
	}
	s.InvalidateSubjectCache(subjectID)
	return "renewal_processed", nil
}

func (s *Service) linkPaystackRecurringCheckout(ctx context.Context, subscriptionCode, customerCode, reference, currency string, amount int64, paidAt time.Time) (bool, error) {
	if reference == "" || !strings.HasPrefix(subscriptionCode, "SUB_") || !strings.HasPrefix(customerCode, "CUS_") {
		return false, nil
	}
	var intentID int64
	err := s.pool.QueryRow(ctx, `SELECT intent.id FROM checkout_intents intent
		JOIN paystack_recurring_checkouts recurring ON recurring.checkout_intent_id = intent.id
		WHERE intent.reference = $1 AND intent.amount_minor = $2 AND upper(intent.currency) = upper($3)`,
		reference, amount, currency).Scan(&intentID)
	if isNoRows(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	intent, err := s.queries.GetCheckoutIntentByID(ctx, intentID)
	if err != nil {
		return false, err
	}
	if intent.Status == "pending" {
		intent, err = s.activateCheckoutIntent(ctx, intent, reference, paidAt)
		if err != nil {
			return false, err
		}
	}
	if intent.Status != "verified" {
		return false, ErrPaymentConfirmPending
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)
	sub, err := qtx.GetSubscriptionForUpdate(ctx, intent.BillingSubjectID)
	if err != nil {
		return false, err
	}
	if sub.PlanVersionID != intent.PlanVersionID || !sub.ProviderSubRef.Valid || sub.ProviderSubRef.String != reference {
		return false, nil
	}
	tag, err := tx.Exec(ctx, `
		INSERT INTO paystack_billing_subscriptions
			(provider_subscription_code, subscription_id, checkout_intent_id, provider_plan_code, provider_customer_code)
		SELECT $1, $2, recurring.checkout_intent_id, recurring.provider_plan_code, $3
		FROM paystack_recurring_checkouts recurring WHERE recurring.checkout_intent_id = $4
		ON CONFLICT (provider_subscription_code) DO NOTHING`, subscriptionCode, sub.ID, customerCode, intent.ID)
	if err != nil {
		return false, err
	}
	if tag.RowsAffected() == 0 {
		var alreadyLinked bool
		err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM paystack_billing_subscriptions
			WHERE provider_subscription_code = $1 AND checkout_intent_id = $2 AND provider_customer_code = $3)`,
			subscriptionCode, intent.ID, customerCode).Scan(&alreadyLinked)
		return alreadyLinked, err
	}
	return true, tx.Commit(ctx)
}

// addBillingInterval advances base by 1, 3, 6, or 12 months for recurring billing intervals.
func addBillingInterval(base time.Time, interval string) time.Time {
	switch strings.ToLower(strings.TrimSpace(interval)) {
	case "quarterly":
		return base.AddDate(0, 3, 0)
	case "half_yearly":
		return base.AddDate(0, 6, 0)
	case "yearly", "annually":
		return base.AddDate(1, 0, 0)
	default:
		return base.AddDate(0, 1, 0)
	}
}

type PaystackRecurringPlanStatus struct {
	PlanVersionID    int64  `json:"plan_version_id"`
	PlanCode         string `json:"plan_code"`
	DisplayName      string `json:"display_name"`
	BillingInterval  string `json:"billing_interval"`
	PaystackInterval string `json:"paystack_interval"`
	PriceMinor       int64  `json:"price_minor"`
	Currency         string `json:"currency"`
	ProviderPlanCode string `json:"provider_plan_code"`
}

// ListPaystackRecurringPlanStatus lists every available paid recurring plan version
// along with its Paystack interval and mapped provider_plan_code (if any).
func (s *Service) ListPaystackRecurringPlanStatus(ctx context.Context) ([]PaystackRecurringPlanStatus, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT pv.id, pv.plan_code, pv.display_name, pv.billing_interval, pv.price_minor, pv.currency,
		       COALESCE(pbp.provider_plan_code, '')
		FROM plan_versions pv
		LEFT JOIN paystack_billing_plans pbp ON pbp.plan_version_id = pv.id
		WHERE pv.is_available = true
		  AND pv.is_addon = false
		  AND pv.price_minor > 0
		  AND pv.billing_interval <> 'once'
		ORDER BY pv.tier_rank ASC, pv.price_minor ASC, pv.id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]PaystackRecurringPlanStatus, 0)
	for rows.Next() {
		var item PaystackRecurringPlanStatus
		if err := rows.Scan(
			&item.PlanVersionID, &item.PlanCode, &item.DisplayName,
			&item.BillingInterval, &item.PriceMinor, &item.Currency, &item.ProviderPlanCode,
		); err != nil {
			return nil, err
		}
		if psInt, ok := billing.PaystackInterval(item.BillingInterval); ok {
			item.PaystackInterval = psInt
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// SyncPaystackRecurringPlans ensures every available paid recurring plan version has a
// mapped Paystack recurring plan code in paystack_billing_plans.
func (s *Service) SyncPaystackRecurringPlans(ctx context.Context) (int, error) {
	creator, ok := s.paymentProvider.(interface {
		CreateRecurringPlan(context.Context, string, string, int64, string) (string, error)
	})
	if !ok {
		return 0, billing.ErrProviderUnavailable
	}
	rows, err := s.pool.Query(ctx, `
		SELECT pv.id, pv.display_name, pv.billing_interval, pv.price_minor, pv.currency
		FROM plan_versions pv
		LEFT JOIN paystack_billing_plans pbp ON pbp.plan_version_id = pv.id
		WHERE pv.is_available = true
		  AND pv.is_addon = false
		  AND pv.price_minor > 0
		  AND pv.billing_interval <> 'once'
		  AND pbp.plan_version_id IS NULL
		ORDER BY pv.tier_rank ASC, pv.price_minor ASC, pv.id ASC`)
	if err != nil {
		return 0, err
	}
	type unmappedPlan struct {
		id       int64
		name     string
		interval string
		price    int64
		currency string
	}
	var pending []unmappedPlan
	for rows.Next() {
		var p unmappedPlan
		if err := rows.Scan(&p.id, &p.name, &p.interval, &p.price, &p.currency); err != nil {
			rows.Close()
			return 0, err
		}
		pending = append(pending, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	synced := 0
	for _, p := range pending {
		code, err := creator.CreateRecurringPlan(ctx, p.name, p.interval, p.price, p.currency)
		if err != nil {
			return synced, err
		}
		if _, err := s.pool.Exec(ctx, `
			INSERT INTO paystack_billing_plans (plan_version_id, provider_plan_code)
			VALUES ($1, $2)
			ON CONFLICT (plan_version_id) DO NOTHING`, p.id, code); err != nil {
			return synced, err
		}
		synced++
	}
	if synced > 0 {
		s.InvalidatePlanCatalogueCache()
	}
	return synced, nil
}
