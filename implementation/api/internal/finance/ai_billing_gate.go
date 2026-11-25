package finance

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

var (
	aiPackPeriodStart = time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)
	aiPackPeriodEnd   = time.Date(2099, 12, 31, 23, 59, 59, 0, time.UTC)
)

type aiBillingReservation struct {
	SubjectID            int64
	BillingReservationID int64
	Bucket               string // "recurring" | "pack"
}

type resolvedAIAllowance struct {
	SubjectID         int64
	SubjectType       string
	PlanCode          string
	SubscriptionState string
	ModuleEnabled     bool
	PlanEntitled      bool
	RecurringLimit    int64
	RecurringUsed     int64
	RecurringReserved int64
	PackLimit         int64
	PackUsed          int64
	PackReserved      int64
	PerUserDailyLimit int32
	PeriodStart       time.Time
	ResetAt           time.Time
	CanBuyPack        bool
	UpgradeOptions    []string
}

func currentAIMonthPeriod(now time.Time) (time.Time, time.Time) {
	u := now.UTC()
	pStart := time.Date(u.Year(), u.Month(), 1, 0, 0, 0, 0, time.UTC)
	pEnd := pStart.AddDate(0, 1, 0).Add(-time.Second)
	return pStart, pEnd
}

// resolveEffectiveAIAllowance evaluates the workspace's AI capture module toggle,
// Billing subject & effective subscription entitlements (including due scheduled
// downgrades and active ai_credit_pack add-ons), and current period usage counters.
func (s *Service) resolveEffectiveAIAllowance(ctx context.Context, workspaceID int64) (resolvedAIAllowance, error) {
	now := time.Now().UTC()
	pStart, pEnd := currentAIMonthPeriod(now)

	// 1. Check workspace module toggle (ai_capture).
	moduleEnabled := true
	if modView, err := s.GetWorkspaceModules(ctx, workspaceID); err == nil {
		for _, m := range modView.Modules {
			if m.Key == "ai_capture" {
				moduleEnabled = m.Enabled
				break
			}
		}
	}

	// 2. Ensure workspace operational quota row exists (used for daily rate limit & explicit ceiling overrides).
	quota, err := s.queries.EnsureWorkspaceAIQuota(ctx, workspaceID)
	if err != nil {
		return resolvedAIAllowance{}, err
	}

	// 3. Resolve Billing subject & effective entitlements.
	subj, _, err := s.ResolveSubjectForWorkspace(ctx, workspaceID)
	if err != nil {
		return resolvedAIAllowance{}, err
	}
	snap, err := s.ResolveEntitlements(ctx, subj.ID)
	if err != nil {
		return resolvedAIAllowance{}, err
	}

	effectivePlan := snap.Plan
	effectiveFeatures := snap.Features

	// Honor any due scheduled downgrade/plan change whose effective_at has passed
	// even if Billing's background applier has not flipped subscriptions.plan_version_id yet.
	var dueTargetPlanID int64
	dueErr := s.pool.QueryRow(ctx, `
		SELECT target_plan_version_id
		FROM subscription_changes
		WHERE subscription_id = $1 AND status = 'scheduled' AND effective_at <= $2
		ORDER BY effective_at DESC, id DESC
		LIMIT 1`, snap.Subscription.ID, now).Scan(&dueTargetPlanID)
	if dueErr == nil && dueTargetPlanID > 0 && dueTargetPlanID != snap.Plan.ID {
		if targetPlan, pErr := s.queries.GetPlanVersionByID(ctx, dueTargetPlanID); pErr == nil {
			if targetDefs, dErr := s.queries.ListPlanEntitlementDefinitions(ctx, targetPlan.ID); dErr == nil {
				effectivePlan = targetPlan
				updatedFeatures := make(map[FeatureKey]ResolvedEntitlement, len(effectiveFeatures))
				for k, v := range effectiveFeatures {
					updatedFeatures[k] = v
				}
				for _, td := range targetDefs {
					fk := FeatureKey(td.FeatureKey)
					if fk == FeatAIDraftMonthly {
						updatedFeatures[fk] = ResolvedEntitlement{
							FeatureKey:  fk,
							GrantType:   td.GrantType,
							BoolValue:   td.BoolValue.Bool,
							IntValue:    td.IntValue.Int64,
							TextValue:   td.TextValue.String,
							PeriodModel: td.PeriodModel,
							Source:      fmt.Sprintf("scheduled_plan:%s:v%d", targetPlan.PlanCode, targetPlan.Version),
						}
					}
				}
				effectiveFeatures = updatedFeatures
			}
		}
	}

	subState := strings.ToLower(strings.TrimSpace(snap.Subscription.State))
	recurringLimit := effectiveFeatures[FeatAIDraftMonthly].IntValue
	packLimit := effectiveFeatures[FeatAIDraftPackBalance].IntValue

	// Expired / suspended / chargeback_review subscriptions revert recurring allowance to Free
	// and chargeback_review freezes AI completely until resolved.
	if subState == "chargeback_review" {
		recurringLimit = 0
		packLimit = 0
	} else if subState == "expired" || subState == "suspended" {
		if freePlan, fErr := s.queries.GetPlanVersionByCodeAndVersion(ctx, db.GetPlanVersionByCodeAndVersionParams{
			PlanCode: "free", Version: 1,
		}); fErr == nil {
			if freeDefs, dErr := s.queries.ListPlanEntitlementDefinitions(ctx, freePlan.ID); dErr == nil {
				recurringLimit = 0
				for _, fd := range freeDefs {
					if FeatureKey(fd.FeatureKey) == FeatAIDraftMonthly {
						recurringLimit = fd.IntValue.Int64
						break
					}
				}
			}
		}
	}

	// Operational quota override (e.g. explicit admin/workspace ceiling < default 100 or plan_entitled = false).
	if !quota.PlanEntitled {
		recurringLimit = 0
		packLimit = 0
	} else if quota.MonthlyCreditLimit < 100 && int64(quota.MonthlyCreditLimit) < recurringLimit {
		recurringLimit = int64(quota.MonthlyCreditLimit)
	}

	// Read current usage counters from Billing's usage_counters table.
	var recUsed, recReserved, packUsed, packReserved int64
	_ = s.pool.QueryRow(ctx, `
		SELECT COALESCE(consumed + manual_adjustment, 0), COALESCE(reserved, 0)
		FROM usage_counters
		WHERE billing_subject_id = $1 AND feature_key = $2 AND period_start = $3`,
		subj.ID, string(FeatAIDraftMonthly), pStart).Scan(&recUsed, &recReserved)
	_ = s.pool.QueryRow(ctx, `
		SELECT COALESCE(consumed + manual_adjustment, 0), COALESCE(reserved, 0)
		FROM usage_counters
		WHERE billing_subject_id = $1 AND feature_key = $2 AND period_start = $3`,
		subj.ID, string(FeatAIDraftPackBalance), aiPackPeriodStart).Scan(&packUsed, &packReserved)

	planEntitled := recurringLimit > 0 || packLimit > 0

	// Check whether Billing offers addon_ai_pack and whether buying a pack would help this workspace.
	var packAvailable bool
	_ = s.pool.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM plan_versions
			WHERE is_addon = true AND addon_type = 'ai_credit_pack' AND is_available = true
		)`).Scan(&packAvailable)
	canBuyPack := packAvailable && planEntitled && subState != "chargeback_review" && subj.SubjectType == "business"

	upgradeOpts := []string{}
	if subj.SubjectType == "personal" {
		if effectivePlan.PlanCode == "free" {
			upgradeOpts = []string{"personal_plus_monthly", "personal_plus_yearly"}
		}
	} else {
		if effectivePlan.PlanCode == "free" {
			upgradeOpts = []string{"business_monthly", "business_yearly"}
		}
		if canBuyPack {
			upgradeOpts = append(upgradeOpts, "addon_ai_pack")
		}
	}

	return resolvedAIAllowance{
		SubjectID:         subj.ID,
		SubjectType:       subj.SubjectType,
		PlanCode:          effectivePlan.PlanCode,
		SubscriptionState: subState,
		ModuleEnabled:     moduleEnabled,
		PlanEntitled:      planEntitled,
		RecurringLimit:    recurringLimit,
		RecurringUsed:     recUsed,
		RecurringReserved: recReserved,
		PackLimit:         packLimit,
		PackUsed:          packUsed,
		PackReserved:      packReserved,
		PerUserDailyLimit: quota.PerUserDailyLimit,
		PeriodStart:       pStart,
		ResetAt:           pEnd,
		CanBuyPack:        canBuyPack,
		UpgradeOptions:    upgradeOpts,
	}, nil
}

// reserveAICreditThroughBilling is the single authoritative server-side gate before any chargeable AI call.
// It checks module toggle, plan entitlement, per-user daily limit, then atomically locks and reserves 1 unit
// from monthly recurring credits first, falling back to purchased credit packs if recurring is exhausted.
// aiCreditCostForSelection returns the credit weight for the chosen model tier + effort.
// Zero-token greetings and deterministic follow-ups bypass billing completely (0 credits).
func aiCreditCostForSelection(model, effort string) int64 {
	var cost int64 = 1
	switch strings.ToLower(strings.TrimSpace(model)) {
	case "smart":
		cost = 2
	}
	if strings.ToLower(strings.TrimSpace(effort)) == "high" {
		cost++
	}
	return cost
}

func (s *Service) reserveAICreditThroughBilling(ctx context.Context, workspaceID, userID int64, idempKey string, units int64) (aiBillingReservation, error) {
	if units <= 0 {
		units = 1
	}
	al, err := s.resolveEffectiveAIAllowance(ctx, workspaceID)
	if err != nil {
		return aiBillingReservation{}, err
	}
	if !al.ModuleEnabled {
		return aiBillingReservation{}, ErrAIModuleDisabled
	}
	if !al.PlanEntitled {
		return aiBillingReservation{}, ErrAINotEntitled
	}

	dailyUsed, err := s.queries.CountUserDailyAIRequests(ctx, db.CountUserDailyAIRequestsParams{
		WorkspaceID: workspaceID,
		UserID:      userID,
	})
	if err != nil {
		return aiBillingReservation{}, err
	}
	if al.PerUserDailyLimit > 0 && dailyUsed >= int64(al.PerUserDailyLimit) {
		return aiBillingReservation{}, ErrAIRateLimited
	}

	// Atomically lock usage counter(s) and reserve 1 credit from recurring first, then pack balance.
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return aiBillingReservation{}, err
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)

	now := time.Now().UTC()

	tryReserveBucket := func(feature FeatureKey, pStart, pEnd time.Time, limit int64, bucket string) (aiBillingReservation, bool, error) {
		if limit <= 0 {
			return aiBillingReservation{}, false, nil
		}
		if _, err := qtx.UpsertAndLockUsageCounter(ctx, db.UpsertAndLockUsageCounterParams{
			BillingSubjectID: al.SubjectID,
			FeatureKey:       string(feature),
			PeriodStart:      pgtype.Timestamptz{Time: pStart, Valid: true},
			PeriodEnd:        pgtype.Timestamptz{Time: pEnd, Valid: true},
		}); err != nil {
			return aiBillingReservation{}, false, err
		}
		counter, err := qtx.GetUsageCounterForUpdate(ctx, db.GetUsageCounterForUpdateParams{
			BillingSubjectID: al.SubjectID,
			FeatureKey:       string(feature),
			PeriodStart:      pgtype.Timestamptz{Time: pStart, Valid: true},
		})
		if err != nil {
			return aiBillingReservation{}, false, err
		}
		used := counter.Consumed + counter.Reserved + counter.ManualAdjustment
		if used+units > limit {
			return aiBillingReservation{}, false, nil
		}
		if _, err := qtx.AddUsageReservationUnits(ctx, db.AddUsageReservationUnitsParams{
			ID:       counter.ID,
			Reserved: units,
		}); err != nil {
			return aiBillingReservation{}, false, err
		}
		resRow, err := qtx.CreateUsageReservation(ctx, db.CreateUsageReservationParams{
			UsageCounterID:   counter.ID,
			BillingSubjectID: al.SubjectID,
			FeatureKey:       string(feature),
			CommandType:      "ai_chat_parse",
			IdempotencyKey:   "ai-bill:" + idempKey,
			Units:            units,
			ExpiresAt:        pgtype.Timestamptz{Time: now.Add(15 * time.Minute), Valid: true},
		})
		if err != nil {
			return aiBillingReservation{}, false, err
		}
		return aiBillingReservation{
			SubjectID:            al.SubjectID,
			BillingReservationID: resRow.ID,
			Bucket:               bucket,
		}, true, nil
	}

	res, ok, err := tryReserveBucket(FeatAIDraftMonthly, al.PeriodStart, al.ResetAt, al.RecurringLimit, "recurring")
	if err != nil {
		return aiBillingReservation{}, err
	}
	if !ok {
		res, ok, err = tryReserveBucket(FeatAIDraftPackBalance, aiPackPeriodStart, aiPackPeriodEnd, al.PackLimit, "pack")
		if err != nil {
			return aiBillingReservation{}, err
		}
	}
	if !ok {
		return aiBillingReservation{}, ErrAICreditLimitReached
	}

	if err := tx.Commit(ctx); err != nil {
		return aiBillingReservation{}, err
	}
	return res, nil
}

func (s *Service) consumeAIBillingReservation(ctx context.Context, workspaceID, aiReservationID int64, billRes aiBillingReservation) {
	if billRes.BillingReservationID > 0 {
		_ = s.ConsumeUsageReservation(ctx, billRes.SubjectID, billRes.BillingReservationID)
	}
	if aiReservationID > 0 {
		_, _ = s.queries.SettleAIUsageReservation(ctx, db.SettleAIUsageReservationParams{
			ID:          aiReservationID,
			WorkspaceID: workspaceID,
			Status:      "consumed",
		})
	}
}

func (s *Service) releaseAIBillingReservation(ctx context.Context, workspaceID, aiReservationID int64, billRes aiBillingReservation, reason string) {
	if billRes.BillingReservationID > 0 {
		_ = s.ReleaseUsageReservation(ctx, billRes.SubjectID, billRes.BillingReservationID, reason)
	}
	if aiReservationID > 0 {
		_, _ = s.queries.SettleAIUsageReservation(ctx, db.SettleAIUsageReservationParams{
			ID:          aiReservationID,
			WorkspaceID: workspaceID,
			Status:      "released",
		})
	}
}
