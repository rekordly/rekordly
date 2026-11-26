package finance

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

// Stable Blueprint 13 error codes
var (
	ErrFeatureNotIncluded        = errors.New("FEATURE_NOT_INCLUDED")
	ErrPlanLimitReached          = errors.New("PLAN_LIMIT_REACHED")
	ErrEntitlementStale          = errors.New("ENTITLEMENT_STALE")
	ErrSubscriptionPastDue       = errors.New("SUBSCRIPTION_PAST_DUE")
	ErrRecurringPlanChange       = errors.New("RECURRING_PLAN_CHANGE_REQUIRED")
	ErrRecurringLinkPending      = errors.New("RECURRING_LINK_PENDING")
	ErrPlanCheckoutRequired      = errors.New("PLAN_CHECKOUT_REQUIRED")
	ErrCheckoutNotAvailable      = errors.New("CHECKOUT_NOT_AVAILABLE")
	ErrPlanVersionUnavailable    = errors.New("PLAN_VERSION_UNAVAILABLE")
	ErrBillingPermissionRequired = errors.New("BILLING_PERMISSION_REQUIRED")
	ErrPaymentConfirmPending     = errors.New("PAYMENT_CONFIRMATION_PENDING")
	ErrDowngradeRequiresSelect   = errors.New("DOWNGRADE_REQUIRES_SELECTION")
)

type FeatureKey string

const (
	FeatRecordsConfirmedMonthly FeatureKey = "records.confirmed.monthly"
	FeatHistoryInteractiveMonth FeatureKey = "history.interactive.months"
	FeatAccountsActiveMax       FeatureKey = "accounts.active.max"
	FeatCategoriesCustomMax     FeatureKey = "categories.custom.active.max"
	FeatBudgetsActiveMax        FeatureKey = "budgets.active.max"
	FeatAttachmentsStorageBytes FeatureKey = "attachments.storage.bytes"
	FeatAIDraftMonthly          FeatureKey = "ai.draft.monthly"
	FeatAIDraftPackBalance      FeatureKey = "ai.draft.pack_balance"
	FeatCSVImportEnabled        FeatureKey = "csv.import.enabled"
	FeatExportsFullCooldownDays FeatureKey = "exports.full.cooldown_days"
	FeatOfflineMode             FeatureKey = "offline.mode"
	FeatReportsPersonalAdv      FeatureKey = "reports.personal.advanced"

	FeatPersonalLoans       FeatureKey = "personal.loans.enabled"
	FeatPersonalAssets      FeatureKey = "personal.assets.enabled"
	FeatPersonalInvestments FeatureKey = "personal.investments.enabled"
	FeatPersonalInsights    FeatureKey = "personal.insights.enabled"
	FeatPersonalAlerts      FeatureKey = "personal.alerts.enabled"
	FeatPersonalMixedSplit  FeatureKey = "personal.mixed_split.enabled"

	FeatBusinessOwnedMax        FeatureKey = "business.owned.max"
	FeatBusinessStaffMax        FeatureKey = "business.staff.active.max"
	FeatBusinessAccountantMax   FeatureKey = "business.accountant.active.max"
	FeatBusinessOutletsMax      FeatureKey = "business.outlets.active.max"
	FeatBusinessInventory       FeatureKey = "business.inventory.enabled"
	FeatBusinessProcurement     FeatureKey = "business.procurement.enabled"
	FeatBusinessReportsFin      FeatureKey = "business.reports.financial"
	FeatBusinessTaxReadiness    FeatureKey = "business.tax_readiness.enabled"
	FeatBusinessStorefront      FeatureKey = "business.storefront.enabled"
	FeatBusinessStorefrontMax   FeatureKey = "business.storefront.active.max"
	FeatBusinessCustomDomainMax FeatureKey = "business.custom_domain.active.max"
	FeatBusinessAIDocDraft      FeatureKey = "business.ai_document_draft.enabled"
)

type EntitlementDecision struct {
	Allowed         bool       `json:"allowed"`
	Feature         FeatureKey `json:"feature"`
	ReasonCode      string     `json:"reason_code"`
	PlanCode        string     `json:"plan_code"`
	Current         string     `json:"current"`
	Limit           string     `json:"limit"`
	ResetAt         *time.Time `json:"reset_at"`
	GraceEndsAt     *time.Time `json:"grace_ends_at"`
	UpgradeOptions  []string   `json:"upgrade_options"`
	DecisionVersion string     `json:"decision_version"`
}

type ResolvedEntitlement struct {
	FeatureKey  FeatureKey `json:"feature_key"`
	GrantType   string     `json:"grant_type"`
	BoolValue   bool       `json:"bool_value"`
	IntValue    int64      `json:"int_value"`
	TextValue   string     `json:"text_value"`
	PeriodModel string     `json:"period_model"`
	Source      string     `json:"source"`
}

type SubjectEntitlementSnapshot struct {
	Subject             db.BillingSubject                  `json:"subject"`
	Subscription        db.Subscription                    `json:"subscription"`
	Plan                db.PlanVersion                     `json:"plan"`
	CommercialMode      string                             `json:"commercial_mode"`
	EntitlementRevision int64                              `json:"entitlement_revision"`
	Addons              []db.ListActiveAddonsBySubjectRow  `json:"addons"`
	Features            map[FeatureKey]ResolvedEntitlement `json:"features"`
}

type UsageMeter struct {
	FeatureKey                FeatureKey `json:"feature_key"`
	Consumed                  int64      `json:"consumed"`
	Reserved                  int64      `json:"reserved"`
	ManualAdjustment          int64      `json:"manual_adjustment"`
	Limit                     int64      `json:"limit"`
	PercentUsed               int        `json:"percent_used"`
	WarningLevel              string     `json:"warning_level"` // ok, warn_70, warn_90, reached_100
	PeriodStart               time.Time  `json:"period_start"`
	PeriodEnd                 time.Time  `json:"period_end"`
	PurchasedCreditsRemaining *int64     `json:"purchased_credits_remaining,omitempty"`
}

type DowngradeExcessItem struct {
	ResourceType string `json:"resource_type"`
	CurrentCount int64  `json:"current_count"`
	TargetLimit  int64  `json:"target_limit"`
	ExcessCount  int64  `json:"excess_count"`
	Preservation string `json:"preservation"`
}

type DowngradeImpactPreview struct {
	SubjectID          int64                 `json:"subject_id"`
	CurrentPlanCode    string                `json:"current_plan_code"`
	TargetPlanCode     string                `json:"target_plan_code"`
	TargetPlanVersion  int32                 `json:"target_plan_version"`
	RequiresSelection  bool                  `json:"requires_selection"`
	ExcessItems        []DowngradeExcessItem `json:"excess_items"`
	RestrictedFeatures []string              `json:"restricted_features"`
	PreservedGuarantee string                `json:"preserved_guarantee"`
}

// ModuleFeatureKey returns the entitlement key for a workspace module (e.g. "module.pos.enabled").
func ModuleFeatureKey(key string) FeatureKey {
	return FeatureKey("module." + strings.TrimSpace(key) + ".enabled")
}

// ResolveAccountSubjectForUser ensures an owner has exactly one account-level billing subject and subscription.
func (s *Service) ResolveAccountSubjectForUser(ctx context.Context, ownerUserID int64) (db.BillingSubject, db.Subscription, error) {
	subj, err := s.queries.GetAccountBillingSubjectByOwner(ctx, ownerUserID)
	if isNoRows(err) {
		var displayName, email string
		_ = s.pool.QueryRow(ctx, `SELECT COALESCE(NULLIF(display_name, ''), 'Account') FROM users WHERE id = $1`, ownerUserID).Scan(&displayName)
		if displayName == "" {
			displayName = "Account"
		}
		_ = s.pool.QueryRow(ctx, `SELECT COALESCE(normalized_identifier, '') FROM auth_identities WHERE user_id = $1 AND provider = 'email' AND status = 'active' ORDER BY id ASC LIMIT 1`, ownerUserID).Scan(&email)
		subj, err = s.queries.UpsertAccountBillingSubject(ctx, db.UpsertAccountBillingSubjectParams{
			OwnerUserID:  ownerUserID,
			BillingName:  displayName,
			BillingEmail: email,
		})
		if err != nil {
			return db.BillingSubject{}, db.Subscription{}, err
		}
	} else if err != nil {
		return db.BillingSubject{}, db.Subscription{}, err
	}

	sub, err := s.queries.GetSubscriptionBySubject(ctx, subj.ID)
	if isNoRows(err) {
		mode, modeErr := s.queries.GetCommercialModeConfig(ctx)
		if modeErr != nil {
			return db.BillingSubject{}, db.Subscription{}, modeErr
		}
		defaultCode := "free"
		if mode.Mode == "controlled_beta" {
			var hasBusiness bool
			_ = s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM workspaces WHERE owner_user_id = $1 AND kind = 'business' AND status = 'active')`, ownerUserID).Scan(&hasBusiness)
			if hasBusiness {
				defaultCode = "account_business_monthly"
			}
		}
		pv, pErr := s.queries.GetPlanVersionByCodeAndVersion(ctx, db.GetPlanVersionByCodeAndVersionParams{
			PlanCode: defaultCode,
			Version:  1,
		})
		if pErr != nil {
			return db.BillingSubject{}, db.Subscription{}, pErr
		}
		var paidThrough pgtype.Timestamptz
		if pv.PriceMinor > 0 {
			paidThrough = pgtype.Timestamptz{Time: addBillingInterval(time.Now().UTC(), pv.BillingInterval), Valid: true}
		}
		sub, err = s.queries.CreateSubscription(ctx, db.CreateSubscriptionParams{
			BillingSubjectID: subj.ID,
			PlanVersionID:    pv.ID,
			State:            "active",
			BillingInterval:  pv.BillingInterval,
			PaidThroughAt:    paidThrough,
			StateReason:      "initial_workspace_grant",
		})
		if isNoRows(err) {
			sub, err = s.queries.GetSubscriptionBySubject(ctx, subj.ID)
		}
		if err != nil {
			return db.BillingSubject{}, db.Subscription{}, err
		}
	} else if err != nil {
		return db.BillingSubject{}, db.Subscription{}, err
	}
	return subj, sub, nil
}

// ResolveSubjectForWorkspace resolves the account-level billing subject of the workspace's owner.
// Any workspace (personal or business, whether accessed by owner or staff) inherits its owner's account plan.
func (s *Service) ResolveSubjectForWorkspace(ctx context.Context, workspaceID int64) (db.BillingSubject, db.Subscription, error) {
	var ownerID int64
	if err := s.pool.QueryRow(ctx, `SELECT owner_user_id FROM workspaces WHERE id = $1`, workspaceID).Scan(&ownerID); err != nil {
		return db.BillingSubject{}, db.Subscription{}, err
	}
	return s.ResolveAccountSubjectForUser(ctx, ownerID)
}

func (s *Service) ResolveEntitlements(ctx context.Context, subjectID int64) (SubjectEntitlementSnapshot, error) {
	cacheKey := fmt.Sprintf("ent:%d", subjectID)
	if s.cacheStore != nil {
		if cached, ok := s.cacheStore.Get(cacheKey); ok {
			if snap, ok2 := cached.(SubjectEntitlementSnapshot); ok2 {
				return snap, nil
			}
		}
	}
	subj, err := s.queries.GetBillingSubjectByID(ctx, subjectID)
	if isNoRows(err) {
		return SubjectEntitlementSnapshot{}, ErrNotFound
	}
	if err != nil {
		return SubjectEntitlementSnapshot{}, err
	}
	sub, err := s.queries.GetSubscriptionBySubject(ctx, subj.ID)
	if isNoRows(err) {
		if subj.SubjectType == "account" {
			_, sub, err = s.ResolveAccountSubjectForUser(ctx, subj.OwnerUserID)
		} else if subj.WorkspaceID.Valid {
			_, sub, err = s.ResolveSubjectForWorkspace(ctx, subj.WorkspaceID.Int64)
		}
	}
	if err != nil {
		return SubjectEntitlementSnapshot{}, err
	}
	if sub.PaidThroughAt.Valid && !sub.PaidThroughAt.Time.After(time.Now().UTC()) {
		sub, err = s.applyDuePlanChange(ctx, sub)
		if err != nil {
			return SubjectEntitlementSnapshot{}, err
		}
	}
	sub, err = s.advancePaymentRecovery(ctx, sub)
	if err != nil {
		return SubjectEntitlementSnapshot{}, err
	}
	plan, err := s.queries.GetPlanVersionByID(ctx, sub.PlanVersionID)
	if err != nil {
		return SubjectEntitlementSnapshot{}, err
	}
	modeCfg, err := s.queries.GetCommercialModeConfig(ctx)
	if err != nil {
		return SubjectEntitlementSnapshot{}, err
	}

	if sub.StateReason == "initial_workspace_grant" && plan.PriceMinor > 0 &&
		(modeCfg.Mode == "public_paid" || modeCfg.Mode == "paid_pilot") {
		free, err := s.queries.GetPlanVersionByCodeAndVersion(ctx, db.GetPlanVersionByCodeAndVersionParams{
			PlanCode: "free", Version: 1,
		})
		if err != nil {
			return SubjectEntitlementSnapshot{}, err
		}
		// Compare the revision so a parallel verified payment cannot be
		// overwritten by the transition out of the initial beta grant.
		if _, err := s.pool.Exec(ctx, `UPDATE subscriptions SET plan_version_id = $1, billing_interval = $2,
			paid_through_at = NULL, entitlement_revision = entitlement_revision + 1,
			state_reason = 'beta_grant_ended', updated_at = now()
			WHERE id = $3 AND entitlement_revision = $4 AND state_reason = 'initial_workspace_grant'`,
			free.ID, free.BillingInterval, sub.ID, sub.EntitlementRevision); err != nil {
			return SubjectEntitlementSnapshot{}, err
		}
		sub, err = s.queries.GetSubscriptionBySubject(ctx, subjectID)
		if err != nil {
			return SubjectEntitlementSnapshot{}, err
		}
		plan, err = s.queries.GetPlanVersionByID(ctx, sub.PlanVersionID)
		if err != nil {
			return SubjectEntitlementSnapshot{}, err
		}
	}

	grantPlan := plan
	if sub.State == "expired" || sub.State == "suspended" || sub.State == "chargeback_review" {
		grantPlan, err = s.queries.GetPlanVersionByCodeAndVersion(ctx, db.GetPlanVersionByCodeAndVersionParams{
			PlanCode: "free", Version: 1,
		})
		if err != nil {
			return SubjectEntitlementSnapshot{}, err
		}
	}

	defs, err := s.queries.ListPlanEntitlementDefinitions(ctx, grantPlan.ID)
	if err != nil {
		return SubjectEntitlementSnapshot{}, err
	}
	features := make(map[FeatureKey]ResolvedEntitlement, len(defs))
	for _, d := range defs {
		fk := FeatureKey(d.FeatureKey)
		features[fk] = ResolvedEntitlement{
			FeatureKey:  fk,
			GrantType:   d.GrantType,
			BoolValue:   d.BoolValue.Bool,
			IntValue:    d.IntValue.Int64,
			TextValue:   d.TextValue.String,
			PeriodModel: d.PeriodModel,
			Source:      fmt.Sprintf("plan:%s:v%d", grantPlan.PlanCode, grantPlan.Version),
		}
	}

	// Apply active add-ons additively
	addons, err := s.queries.ListActiveAddonsBySubject(ctx, subj.ID)
	if err != nil {
		return SubjectEntitlementSnapshot{}, err
	}
	for _, ad := range addons {
		if grantPlan.ID != plan.ID && ad.AddonType != "ai_credit_pack" {
			continue
		}
		qty := int64(ad.Quantity)
		switch ad.AddonType {
		case "extra_staff":
			f := features[FeatBusinessStaffMax]
			if f.IntValue >= 0 {
				f.IntValue += qty
				features[FeatBusinessStaffMax] = f
			}
		case "extra_outlet":
			f := features[FeatBusinessOutletsMax]
			if f.IntValue >= 0 {
				f.IntValue += qty
				features[FeatBusinessOutletsMax] = f
			}
		case "additional_business":
			f := features[FeatBusinessOwnedMax]
			if f.IntValue >= 0 {
				f.IntValue += qty
				features[FeatBusinessOwnedMax] = f
			}
		case "custom_domain":
			f := features[FeatBusinessCustomDomainMax]
			if f.IntValue >= 0 {
				f.IntValue += qty
				features[FeatBusinessCustomDomainMax] = f
			}
		case "ai_credit_pack":
			f := features[FeatAIDraftPackBalance]
			f.IntValue += 100 * qty
			features[FeatAIDraftPackBalance] = f
		case "storage_pack":
			f := features[FeatAttachmentsStorageBytes]
			if f.IntValue >= 0 {
				f.IntValue += 10 * 1024 * 1024 * 1024 * qty
				features[FeatAttachmentsStorageBytes] = f
			}
		}
	}

	// Apply controlled_beta bounded grant if in controlled_beta and subscription is active
	if modeCfg.Mode == "controlled_beta" && sub.State == "active" && subj.SubjectType == "personal" {
		// Beta participants on personal workspaces receive bounded Personal Plus capabilities
		for _, fk := range []FeatureKey{FeatCSVImportEnabled, FeatReportsPersonalAdv, FeatPersonalLoans, FeatPersonalAssets, FeatPersonalInvestments, FeatPersonalInsights, FeatPersonalAlerts, FeatPersonalMixedSplit} {
			f := features[fk]
			f.FeatureKey = fk
			f.GrantType = "boolean"
			f.BoolValue = true
			f.Source = "controlled_beta:" + modeCfg.BetaCohort
			features[fk] = f
		}
	}

	// Apply explicit entitlement overrides (support remediation, founding offers, incident overrides)
	overrides, err := s.queries.ListActiveEntitlementOverrides(ctx, subj.ID)
	if err != nil {
		return SubjectEntitlementSnapshot{}, err
	}
	for _, ov := range overrides {
		fk := FeatureKey(ov.FeatureKey)
		f := features[fk]
		f.FeatureKey = fk
		if ov.BoolValue.Valid {
			f.GrantType = "boolean"
			f.BoolValue = ov.BoolValue.Bool
		}
		if ov.IntValue.Valid {
			f.GrantType = "integer"
			f.IntValue = ov.IntValue.Int64
		}
		if ov.TextValue.Valid {
			f.GrantType = "enum"
			f.TextValue = ov.TextValue.String
		}
		f.Source = ov.GrantSource + ":" + ov.GrantVersion
		features[fk] = f
	}

	// If subscription is expired/suspended/chargeback_review, block paid-only writes while preserving read/export
	if sub.State == "expired" || sub.State == "suspended" || sub.State == "chargeback_review" {
		for _, fk := range []FeatureKey{FeatBusinessStorefront, FeatCSVImportEnabled, FeatBusinessAIDocDraft} {
			f := features[fk]
			f.BoolValue = false
			features[fk] = f
		}
	}

	snap := SubjectEntitlementSnapshot{
		Subject:             subj,
		Subscription:        sub,
		Plan:                plan,
		CommercialMode:      modeCfg.Mode,
		EntitlementRevision: sub.EntitlementRevision,
		Addons:              addons,
		Features:            features,
	}
	if s.cacheStore != nil {
		s.cacheStore.Set(cacheKey, snap, 60*time.Second)
	}
	return snap, nil
}

func (s *Service) CheckFeature(ctx context.Context, workspaceID int64, feature FeatureKey, currentCount int64) (EntitlementDecision, error) {
	subj, _, err := s.ResolveSubjectForWorkspace(ctx, workspaceID)
	if err != nil {
		return EntitlementDecision{}, err
	}
	snap, err := s.ResolveEntitlements(ctx, subj.ID)
	if err != nil {
		return EntitlementDecision{}, err
	}
	def, ok := snap.Features[feature]
	decVer := fmt.Sprintf("ent_rev_%d", snap.EntitlementRevision)
	var gracePtr *time.Time
	if snap.Subscription.GraceEndsAt.Valid {
		t := snap.Subscription.GraceEndsAt.Time
		gracePtr = &t
	}

	if snap.Subscription.State == "grace" || snap.Subscription.State == "chargeback_review" {
		if feature == FeatBusinessStorefront || feature == FeatCSVImportEnabled {
			return EntitlementDecision{
				Allowed: false, Feature: feature, ReasonCode: "SUBSCRIPTION_PAST_DUE",
				PlanCode: snap.Plan.PlanCode, GraceEndsAt: gracePtr, DecisionVersion: decVer,
			}, nil
		}
	}

	if !ok {
		return EntitlementDecision{
			Allowed: false, Feature: feature, ReasonCode: "FEATURE_NOT_INCLUDED",
			PlanCode: snap.Plan.PlanCode, UpgradeOptions: upgradeOptionsFor(feature), DecisionVersion: decVer,
		}, nil
	}

	if def.GrantType == "boolean" {
		if !def.BoolValue {
			return EntitlementDecision{
				Allowed: false, Feature: feature, ReasonCode: "FEATURE_NOT_INCLUDED",
				PlanCode: snap.Plan.PlanCode, UpgradeOptions: upgradeOptionsFor(feature), DecisionVersion: decVer,
			}, nil
		}
		return EntitlementDecision{
			Allowed: true, Feature: feature, ReasonCode: "ALLOWED",
			PlanCode: snap.Plan.PlanCode, DecisionVersion: decVer,
		}, nil
	}

	limit := def.IntValue
	if limit >= 0 && currentCount >= limit {
		return EntitlementDecision{
			Allowed: false, Feature: feature, ReasonCode: "LIMIT_REACHED",
			PlanCode: snap.Plan.PlanCode, Current: strconv.FormatInt(currentCount, 10), Limit: strconv.FormatInt(limit, 10),
			GraceEndsAt: gracePtr, UpgradeOptions: upgradeOptionsFor(feature), DecisionVersion: decVer,
		}, nil
	}
	return EntitlementDecision{
		Allowed: true, Feature: feature, ReasonCode: "ALLOWED",
		PlanCode: snap.Plan.PlanCode, Current: strconv.FormatInt(currentCount, 10), Limit: strconv.FormatInt(limit, 10),
		GraceEndsAt: gracePtr, DecisionVersion: decVer,
	}, nil
}

// ReserveUsage atomically locks the period usage counter and reserves units only if consumed + reserved + units <= limit.
func (s *Service) ReserveUsage(ctx context.Context, workspaceID int64, feature FeatureKey, commandType, idempKey string, units int64) (db.UsageReservation, EntitlementDecision, error) {
	if units <= 0 {
		units = 1
	}
	subj, _, err := s.ResolveSubjectForWorkspace(ctx, workspaceID)
	if err != nil {
		return db.UsageReservation{}, EntitlementDecision{}, err
	}
	if idempKey != "" {
		if existing, rErr := s.queries.GetUsageReservationByIdemp(ctx, db.GetUsageReservationByIdempParams{
			BillingSubjectID: subj.ID,
			IdempotencyKey:   idempKey,
		}); rErr == nil {
			return existing, EntitlementDecision{Allowed: true, Feature: feature, ReasonCode: "IDEMPOTENT_REPLAY"}, nil
		}
	}

	snap, err := s.ResolveEntitlements(ctx, subj.ID)
	if err != nil {
		return db.UsageReservation{}, EntitlementDecision{}, err
	}
	def, ok := snap.Features[feature]
	if !ok {
		return db.UsageReservation{}, EntitlementDecision{
			Allowed: false, Feature: feature, ReasonCode: "FEATURE_NOT_INCLUDED", PlanCode: snap.Plan.PlanCode,
		}, ErrFeatureNotIncluded
	}

	now := time.Now().UTC()
	pStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	pEnd := pStart.AddDate(0, 1, 0).Add(-time.Second)

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.UsageReservation{}, EntitlementDecision{}, err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)

	counter, err := qtx.UpsertAndLockUsageCounter(ctx, db.UpsertAndLockUsageCounterParams{
		BillingSubjectID: subj.ID,
		FeatureKey:       string(feature),
		PeriodStart:      pgtype.Timestamptz{Time: pStart, Valid: true},
		PeriodEnd:        pgtype.Timestamptz{Time: pEnd, Valid: true},
	})
	if err != nil {
		return db.UsageReservation{}, EntitlementDecision{}, err
	}
	counter, err = qtx.GetUsageCounterForUpdate(ctx, db.GetUsageCounterForUpdateParams{
		BillingSubjectID: subj.ID,
		FeatureKey:       string(feature),
		PeriodStart:      pgtype.Timestamptz{Time: pStart, Valid: true},
	})
	if err != nil {
		return db.UsageReservation{}, EntitlementDecision{}, err
	}

	used := counter.Consumed + counter.Reserved + counter.ManualAdjustment
	if def.IntValue >= 0 && used+units > def.IntValue {
		return db.UsageReservation{}, EntitlementDecision{
			Allowed: false, Feature: feature, ReasonCode: "LIMIT_REACHED", PlanCode: snap.Plan.PlanCode,
			Current: strconv.FormatInt(used, 10), Limit: strconv.FormatInt(def.IntValue, 10),
			ResetAt: &pEnd, UpgradeOptions: upgradeOptionsFor(feature),
			DecisionVersion: fmt.Sprintf("ent_rev_%d", snap.EntitlementRevision),
		}, ErrPlanLimitReached
	}

	if _, err := qtx.AddUsageReservationUnits(ctx, db.AddUsageReservationUnitsParams{
		ID:       counter.ID,
		Reserved: units,
	}); err != nil {
		return db.UsageReservation{}, EntitlementDecision{}, err
	}

	if idempKey == "" {
		idempKey = fmt.Sprintf("res-%d-%s-%d", subj.ID, feature, time.Now().UnixNano())
	}
	resRow, err := qtx.CreateUsageReservation(ctx, db.CreateUsageReservationParams{
		UsageCounterID:   counter.ID,
		BillingSubjectID: subj.ID,
		FeatureKey:       string(feature),
		CommandType:      commandType,
		IdempotencyKey:   idempKey,
		Units:            units,
		ExpiresAt:        pgtype.Timestamptz{Time: now.Add(15 * time.Minute), Valid: true},
	})
	if err != nil {
		return db.UsageReservation{}, EntitlementDecision{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return db.UsageReservation{}, EntitlementDecision{}, err
	}
	return resRow, EntitlementDecision{
		Allowed: true, Feature: feature, ReasonCode: "RESERVED", PlanCode: snap.Plan.PlanCode,
		Current: strconv.FormatInt(used+units, 10), Limit: strconv.FormatInt(def.IntValue, 10), ResetAt: &pEnd,
	}, nil
}

func (s *Service) ConsumeUsageReservation(ctx context.Context, subjectID, reservationID int64) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)

	res, err := qtx.SettleUsageReservation(ctx, db.SettleUsageReservationParams{
		ID:               reservationID,
		BillingSubjectID: subjectID,
		Status:           "consumed",
		TerminalReason:   "completed",
	})
	if isNoRows(err) {
		return nil // already settled idempotently
	}
	if err != nil {
		return err
	}
	if _, err := qtx.ConsumeUsageCounterUnits(ctx, db.ConsumeUsageCounterUnitsParams{
		ID:       res.UsageCounterID,
		Reserved: res.Units,
	}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) ReleaseUsageReservation(ctx context.Context, subjectID, reservationID int64, reason string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)

	status := "released"
	if reason == "expired" {
		status = "expired"
	}
	res, err := qtx.SettleUsageReservation(ctx, db.SettleUsageReservationParams{
		ID:               reservationID,
		BillingSubjectID: subjectID,
		Status:           status,
		TerminalReason:   reason,
	})
	if isNoRows(err) {
		return nil // idempotent
	}
	if err != nil {
		return err
	}
	if _, err := qtx.ReleaseUsageCounterUnits(ctx, db.ReleaseUsageCounterUnitsParams{
		ID:       res.UsageCounterID,
		Reserved: res.Units,
	}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) ReleaseExpiredUsageReservations(ctx context.Context) (int, error) {
	expired, err := s.queries.ListExpiredUsageReservations(ctx)
	if err != nil {
		return 0, err
	}
	released := 0
	for _, r := range expired {
		if err := s.ReleaseUsageReservation(ctx, r.BillingSubjectID, r.ID, "expired"); err == nil {
			released++
		}
	}
	return released, nil
}

func (s *Service) GetUsageSummary(ctx context.Context, subjectID int64) ([]UsageMeter, error) {
	return s.GetUsageSummaryForWorkspace(ctx, subjectID, 0)
}

func (s *Service) GetUsageSummaryForWorkspace(ctx context.Context, subjectID, workspaceID int64) ([]UsageMeter, error) {
	snap, err := s.ResolveEntitlements(ctx, subjectID)
	if err != nil {
		return nil, err
	}
	counters, err := s.queries.ListUsageCountersBySubject(ctx, subjectID)
	if err != nil {
		return nil, err
	}
	byKey := make(map[string]db.UsageCounter, len(counters))
	for _, c := range counters {
		byKey[c.FeatureKey] = c
	}

	now := time.Now().UTC()
	pStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	pEnd := pStart.AddDate(0, 1, 0).Add(-time.Second)

	primaryWS := workspaceID
	if primaryWS <= 0 && snap.Subject.WorkspaceID.Valid {
		primaryWS = snap.Subject.WorkspaceID.Int64
	}
	if primaryWS <= 0 {
		_ = s.pool.QueryRow(ctx, `SELECT id FROM workspaces WHERE owner_user_id = $1 AND status = 'active' ORDER BY (kind = 'business') DESC, id ASC LIMIT 1`, snap.Subject.OwnerUserID).Scan(&primaryWS)
	}

	metered := []FeatureKey{
		FeatRecordsConfirmedMonthly, FeatAIDraftMonthly, FeatAccountsActiveMax,
		FeatCategoriesCustomMax, FeatBudgetsActiveMax, FeatBusinessStaffMax,
		FeatBusinessOutletsMax, FeatBusinessOwnedMax,
	}
	var out []UsageMeter
	for _, fk := range metered {
		def, ok := snap.Features[fk]
		if !ok {
			continue
		}
		c := byKey[string(fk)]
		used := c.Consumed + c.Reserved + c.ManualAdjustment
		limit := def.IntValue
		var purchased *int64
		meterStart, meterEnd := pStart, pEnd
		switch fk {
		case FeatRecordsConfirmedMonthly:
			tz := "UTC"
			if primaryWS > 0 {
				if profile, pErr := s.queries.GetWorkspaceProfile(ctx, primaryWS); pErr == nil && profile.Timezone != "" {
					tz = profile.Timezone
				}
			}
			monthStart, monthEnd := recordUsageMonth(now, tz)
			meterStart, meterEnd = monthStart, monthEnd.Add(-time.Second)
			used, err = countConfirmedRecordsForOwner(ctx, s.pool, snap.Subject.OwnerUserID, monthStart, monthEnd)
			if err != nil {
				return nil, err
			}
			c.Reserved, c.ManualAdjustment = 0, 0
		case FeatAIDraftMonthly:
			if primaryWS > 0 {
				usage, uErr := s.GetAIUsage(ctx, primaryWS, 0)
				if uErr != nil {
					return nil, uErr
				}
				c.Consumed, c.Reserved, c.ManualAdjustment = usage.RecurringUsed, usage.RecurringReserved, 0
				used = c.Consumed + c.Reserved
				limit = usage.RecurringLimit
				purchased = &usage.PackRemaining
			}
		case FeatAccountsActiveMax:
			if primaryWS > 0 {
				_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM money_accounts WHERE workspace_id = $1 AND is_active = true`, primaryWS).Scan(&used)
			}
		case FeatCategoriesCustomMax:
			if primaryWS > 0 {
				_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM categories WHERE workspace_id = $1 AND is_active = true AND is_system = false`, primaryWS).Scan(&used)
			}
		case FeatBudgetsActiveMax:
			if primaryWS > 0 {
				_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM budgets WHERE workspace_id = $1 AND is_active = true`, primaryWS).Scan(&used)
			}
		case FeatBusinessStaffMax:
			// Login seats pooled across all active business workspaces owned by this owner.
			// Payroll staff_members never count as login seats.
			_ = s.pool.QueryRow(ctx, `
				SELECT (
					SELECT COUNT(*) FROM memberships wm
					JOIN workspaces w ON w.id = wm.workspace_id
					WHERE w.owner_user_id = $1 AND w.kind = 'business' AND w.status = 'active'
					  AND wm.status = 'active' AND NOT wm.is_owner
				) + (
					SELECT COUNT(*) FROM invitations inv
					JOIN workspaces w ON w.id = inv.workspace_id
					WHERE w.owner_user_id = $1 AND w.kind = 'business' AND w.status = 'active'
					  AND inv.status = 'pending' AND inv.expires_at > now()
				)`, snap.Subject.OwnerUserID).Scan(&used)
		case FeatBusinessOutletsMax:
			if workspaceID > 0 {
				_ = s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM inventory_locations WHERE workspace_id = $1 AND is_active = true`, workspaceID).Scan(&used)
			} else {
				_ = s.pool.QueryRow(ctx, `
					SELECT COALESCE(MAX(cnt), 0) FROM (
						SELECT COUNT(*) AS cnt
						FROM inventory_locations il
						JOIN workspaces w ON w.id = il.workspace_id
						WHERE w.owner_user_id = $1 AND w.kind = 'business' AND w.status = 'active' AND il.is_active = true
						GROUP BY il.workspace_id
					) t`, snap.Subject.OwnerUserID).Scan(&used)
			}
		case FeatBusinessOwnedMax:
			_ = s.pool.QueryRow(ctx, `
				SELECT COUNT(*) FROM workspaces
				WHERE owner_user_id = $1 AND kind = 'business' AND status = 'active'`,
				snap.Subject.OwnerUserID).Scan(&used)
		}

		pct := 0
		if limit > 0 {
			pct = int((used * 100) / limit)
		}
		warn := "ok"
		if pct >= 100 {
			warn = "reached_100"
		} else if pct >= 90 {
			warn = "warn_90"
		} else if pct >= 70 {
			warn = "warn_70"
		}
		reportedUsed := used
		if fk == FeatAIDraftMonthly {
			reportedUsed = c.Consumed
		}
		out = append(out, UsageMeter{
			FeatureKey: fk, Consumed: reportedUsed, Reserved: c.Reserved, ManualAdjustment: c.ManualAdjustment,
			Limit: limit, PercentUsed: pct, WarningLevel: warn, PeriodStart: meterStart, PeriodEnd: meterEnd,
			PurchasedCreditsRemaining: purchased,
		})
	}
	return out, nil
}

func (s *Service) GetDowngradeImpact(ctx context.Context, subjectID, targetPlanVersionID int64) (DowngradeImpactPreview, error) {
	snap, err := s.ResolveEntitlements(ctx, subjectID)
	if err != nil {
		return DowngradeImpactPreview{}, err
	}
	targetPlan, err := s.queries.GetPlanVersionByID(ctx, targetPlanVersionID)
	if isNoRows(err) {
		return DowngradeImpactPreview{}, ErrPlanVersionUnavailable
	}
	if err != nil {
		return DowngradeImpactPreview{}, err
	}
	targetDefs, err := s.queries.ListPlanEntitlementDefinitions(ctx, targetPlan.ID)
	if err != nil {
		return DowngradeImpactPreview{}, err
	}
	targetMap := make(map[FeatureKey]db.PlanEntitlementDefinition, len(targetDefs))
	for _, d := range targetDefs {
		targetMap[FeatureKey(d.FeatureKey)] = d
	}

	meters, err := s.GetUsageSummary(ctx, subjectID)
	if err != nil {
		return DowngradeImpactPreview{}, err
	}
	var excess []DowngradeExcessItem
	requiresSelect := false
	for _, m := range meters {
		tDef, ok := targetMap[m.FeatureKey]
		limit := tDef.IntValue.Int64
		preservation := "Existing records and audit history remain intact; excess items become restricted/archived without deletion."
		if m.FeatureKey == FeatBusinessOutletsMax {
			preservation = "Existing outlets and stock are preserved. Creating or reactivating outlets is restricted at the new limit."
		} else if m.FeatureKey == FeatBusinessStaffMax {
			preservation = "Existing staff access is shown here so you can review seats before changing plans."
		} else if !ok {
			continue
		}
		if (tDef.GrantType == "integer" || !ok) && limit >= 0 && m.Consumed > limit {
			requiresSelect = true
			excess = append(excess, DowngradeExcessItem{
				ResourceType: string(m.FeatureKey),
				CurrentCount: m.Consumed,
				TargetLimit:  limit,
				ExcessCount:  m.Consumed - limit,
				Preservation: preservation,
			})
		}
	}

	var restricted []string
	for fk, cur := range snap.Features {
		if cur.GrantType == "boolean" && cur.BoolValue {
			if td, ok := targetMap[fk]; !ok || !td.BoolValue.Bool {
				restricted = append(restricted, string(fk))
			}
		}
	}

	return DowngradeImpactPreview{
		SubjectID:          subjectID,
		CurrentPlanCode:    snap.Plan.PlanCode,
		TargetPlanCode:     targetPlan.PlanCode,
		TargetPlanVersion:  targetPlan.Version,
		RequiresSelection:  requiresSelect,
		ExcessItems:        excess,
		RestrictedFeatures: restricted,
		PreservedGuarantee: "Downgrade never deletes journals, transactions, invoices, customers, inventory history, attachments, or personal records. Ownership export remains available.",
	}, nil
}

func (s *Service) OwnershipTransferBillingSubject(ctx context.Context, subjectID, newOwnerUserID int64, billingName, billingEmail string) (db.BillingSubject, error) {
	subj, err := s.queries.GetBillingSubjectByID(ctx, subjectID)
	if isNoRows(err) {
		return db.BillingSubject{}, ErrNotFound
	}
	if err != nil {
		return db.BillingSubject{}, err
	}
	updated, err := s.queries.TransferBillingSubjectOwner(ctx, db.TransferBillingSubjectOwnerParams{
		ID:           subj.ID,
		OwnerUserID:  newOwnerUserID,
		BillingName:  strings.TrimSpace(billingName),
		BillingEmail: strings.TrimSpace(billingEmail),
	})
	if err != nil {
		return db.BillingSubject{}, err
	}
	var auditWS pgtype.Int8 = subj.WorkspaceID
	if !auditWS.Valid {
		var firstWS int64
		if qErr := s.pool.QueryRow(ctx, `SELECT id FROM workspaces WHERE owner_user_id = $1 ORDER BY id ASC LIMIT 1`, newOwnerUserID).Scan(&firstWS); qErr == nil && firstWS > 0 {
			auditWS = pgtype.Int8{Int64: firstWS, Valid: true}
		}
	}
	_, _ = s.pool.Exec(ctx, `INSERT INTO audit_events (workspace_id, actor_user_id, event_type, subject_type, subject_id, metadata) VALUES ($1, $2, 'billing_ownership_transferred', 'billing_subject', $3, $4)`,
		auditWS, newOwnerUserID, strconv.FormatInt(subj.ID, 10), fmt.Sprintf(`{"new_owner_user_id":%d}`, newOwnerUserID))
	return updated, nil
}

func upgradeOptionsFor(feature FeatureKey) []string {
	switch feature {
	case FeatBusinessStaffMax:
		return []string{"account_addon_staff", "account_business_monthly", "pro_monthly"}
	case FeatBusinessOutletsMax:
		return []string{"account_addon_outlet", "account_business_monthly", "pro_monthly"}
	case FeatBusinessOwnedMax:
		return []string{"account_addon_business", "pro_monthly"}
	case FeatBusinessCustomDomainMax:
		return []string{"account_addon_custom_domain", "pro_monthly"}
	case FeatAIDraftMonthly, FeatAIDraftPackBalance:
		return []string{"account_addon_ai_pack", "plus_monthly", "account_business_monthly", "pro_monthly"}
	case FeatAttachmentsStorageBytes:
		return []string{"account_addon_storage_pack", "plus_monthly", "account_business_monthly", "pro_monthly"}
	default:
		return []string{"plus_monthly", "account_business_monthly", "pro_monthly"}
	}
}

type ScheduledPlanChange struct {
	PlanName    string    `json:"plan_name"`
	EffectiveAt time.Time `json:"effective_at"`
}

func (s *Service) getScheduledPlanChange(ctx context.Context, sub db.Subscription) (*ScheduledPlanChange, error) {
	var change ScheduledPlanChange
	err := s.pool.QueryRow(ctx, `SELECT plan.display_name, change.effective_at
		FROM subscription_changes change
		JOIN plan_versions plan ON plan.id = change.target_plan_version_id
		WHERE change.subscription_id = $1 AND change.source_plan_version_id = $2 AND change.status = 'scheduled'
		ORDER BY change.id DESC LIMIT 1`, sub.ID, sub.PlanVersionID).Scan(&change.PlanName, &change.EffectiveAt)
	if isNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &change, nil
}

// effectiveAIDraftLimit applies the subscription allowance to the existing AI
// workspace meter. The workspace quota remains an operational ceiling.
func (s *Service) effectiveAIDraftLimit(ctx context.Context, quota db.WorkspaceAiQuota) (int32, error) {
	if !quota.PlanEntitled {
		return 0, nil
	}
	subject, _, err := s.ResolveSubjectForWorkspace(ctx, quota.WorkspaceID)
	if err != nil {
		return 0, err
	}
	snapshot, err := s.ResolveEntitlements(ctx, subject.ID)
	if err != nil {
		return 0, err
	}
	limit := snapshot.Features[FeatAIDraftMonthly].IntValue
	if limit < 0 {
		return quota.MonthlyCreditLimit, nil
	}
	if limit == 0 {
		return 0, nil
	}
	if limit >= int64(quota.MonthlyCreditLimit) {
		return quota.MonthlyCreditLimit, nil
	}
	return int32(limit), nil
}

// InvitationSeatLimit returns the effective login seat capacity (business.staff.active.max).
// -1 means unlimited.
func (s *Service) InvitationSeatLimit(ctx context.Context, workspaceID int64, _ string) (int64, error) {
	return s.activeResourceLimit(ctx, workspaceID, FeatBusinessStaffMax)
}

func recordUsageMonth(now time.Time, timezone string) (time.Time, time.Time) {
	location, err := time.LoadLocation(timezone)
	if err != nil {
		location = time.UTC
	}
	local := now.In(location)
	start := time.Date(local.Year(), local.Month(), 1, 0, 0, 0, 0, location)
	return start.UTC(), start.AddDate(0, 1, 0).UTC()
}

func countConfirmedRecordsForOwner(ctx context.Context, conn interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, ownerUserID int64, start, end time.Time) (int64, error) {
	var count int64
	err := conn.QueryRow(ctx, `
		SELECT (
			SELECT count(*) FROM money_records record
			JOIN workspaces w ON w.id = record.workspace_id
			WHERE w.owner_user_id = $1 AND w.status = 'active'
			  AND record.confirmed_at >= $2 AND record.confirmed_at < $3
		) + (
			SELECT count(*) FROM money_transactions txn
			JOIN workspaces w ON w.id = txn.workspace_id
			WHERE w.owner_user_id = $1 AND w.status = 'active'
			  AND txn.posted_at >= $2 AND txn.posted_at < $3
			  AND txn.reversal_of_id IS NULL
			  AND NOT EXISTS (SELECT 1 FROM money_records record
				WHERE record.workspace_id = txn.workspace_id AND record.transaction_id = txn.id)
		)`, ownerUserID, start, end).Scan(&count)
	return count, err
}

func checkRecordCapacity(ctx context.Context, tx pgx.Tx, q *db.Queries, workspaceID, limit int64) error {
	if limit < 0 {
		return nil
	}
	profile, err := q.GetWorkspaceProfile(ctx, workspaceID)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `SELECT id FROM users WHERE id = $1 FOR UPDATE`, profile.OwnerUserID); err != nil {
		return err
	}
	start, end := recordUsageMonth(time.Now(), profile.Timezone)
	count, err := countConfirmedRecordsForOwner(ctx, tx, profile.OwnerUserID, start, end)
	if err != nil {
		return err
	}
	if count >= limit {
		return ErrPlanLimitReached
	}
	return nil
}

// CheckCanCreateBusinessWorkspace enforces business.owned.max on the owner's account plan.
func (s *Service) CheckCanCreateBusinessWorkspace(ctx context.Context, ownerUserID int64) error {
	subj, _, err := s.ResolveAccountSubjectForUser(ctx, ownerUserID)
	if err != nil {
		return err
	}
	snap, err := s.ResolveEntitlements(ctx, subj.ID)
	if err != nil {
		return err
	}
	limit := snap.Features[FeatBusinessOwnedMax].IntValue
	if limit < 0 {
		return nil
	}
	var owned int64
	if err := s.pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM workspaces
		WHERE owner_user_id = $1 AND kind = 'business' AND status = 'active'`, ownerUserID).Scan(&owned); err != nil {
		return err
	}
	if owned >= limit {
		return ErrPlanLimitReached
	}
	return nil
}
