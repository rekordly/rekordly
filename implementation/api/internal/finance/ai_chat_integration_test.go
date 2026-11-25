package finance_test

import (
	"context"
	"fmt"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rekordly/rekordly-api/internal/ai"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func createAIChatEnv(t *testing.T, prefix string) (int64, int64, int64, *finance.Service, func(mock ai.MoneyDraftProvider) *finance.Service) {
	t.Helper()
	pool, wsID, otherWS, ownerID, _ := createBlueprint12Env(t, prefix)
	ctx := context.Background()

	// Ensure billing + chat tables are cleaned before createBlueprint12Env removes workspaces.
	t.Cleanup(func() {
		for _, id := range []int64{wsID, otherWS} {
			_, _ = pool.Exec(ctx, `DELETE FROM ai_messages WHERE workspace_id = $1`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM ai_conversations WHERE workspace_id = $1`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM workspace_modules WHERE workspace_id = $1`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM usage_reservations WHERE billing_subject_id IN (SELECT id FROM billing_subjects WHERE workspace_id = $1)`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM usage_counters WHERE billing_subject_id IN (SELECT id FROM billing_subjects WHERE workspace_id = $1)`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM add_on_instances WHERE billing_subject_id IN (SELECT id FROM billing_subjects WHERE workspace_id = $1)`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM subscription_changes WHERE subscription_id IN (SELECT id FROM subscriptions WHERE billing_subject_id IN (SELECT id FROM billing_subjects WHERE workspace_id = $1))`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM subscriptions WHERE billing_subject_id IN (SELECT id FROM billing_subjects WHERE workspace_id = $1)`, id)
			_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE workspace_id = $1`, id)
		}
	})

	var bankID int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO money_accounts (workspace_id, name, account_type, currency) VALUES ($1, 'GTBank Business', 'bank', 'NGN') RETURNING id`, wsID).Scan(&bankID))

	baseSvc := finance.NewService(pool)
	_, err := baseSvc.SeedDefaultChartOfAccounts(ctx, wsID, "business")
	require.NoError(t, err)
	require.NoError(t, baseSvc.SeedDefaultCategories(ctx, wsID, "business"))

	withMock := func(mock ai.MoneyDraftProvider) *finance.Service {
		return finance.NewService(pool, finance.WithAIOrchestrator(ai.NewOrchestrator(mock, nil, 10*time.Second, 2000, 1500)))
	}
	return wsID, ownerID, bankID, baseSvc, withMock
}

func TestAIChat_PrinterPaperHappyPathAndDuplicateConfirmation(t *testing.T) {
	wsID, ownerID, bankID, _, withMock := createAIChatEnv(t, "aichat-paper")
	pool := testPool(t)
	ctx := context.Background()

	var capturedReq ai.ParseMoneyDraftRequest
	var providerCalls int32
	mock := &bp12MockProvider{
		name: "gemini",
		fn: func(ctx context.Context, req ai.ParseMoneyDraftRequest) (ai.StructuredDraftResponse, error) {
			atomic.AddInt32(&providerCalls, 1)
			capturedReq = req
			return ai.StructuredDraftResponse{
				SchemaVersion: ai.SchemaVersionV1,
				Meta: ai.ProviderMetadata{
					Provider:        "gemini",
					Model:           "gemini-2.5-flash",
					LatencyMs:       145,
					InputTokens:     420,
					OutputTokens:    115,
					StructuredValid: true,
				},
				Records: []ai.DraftRecord{{
					Scope:            "business",
					Direction:        "money_out",
					Purpose:          "business_direct_expense",
					AmountMajor:      "12000",
					Currency:         "NGN",
					EffectiveDate:    req.CurrentDate,
					SupplierName:     "OfficeMart",
					ItemSummary:      "printer paper",
					MatchedModule:    "purchases",
					Description:      "Printer paper from OfficeMart",
					AssistantSummary: "I drafted a ₦12,000 business expense for printer paper from OfficeMart.",
					Fields: map[string]ai.FieldSignal{
						"amount": {Confidence: "explicit", Source: "explicit"},
					},
				}},
			}, nil
		},
	}

	svc := withMock(mock)

	conv, err := svc.CreateAIConversation(ctx, wsID, ownerID, finance.CreateAIConversationInput{})
	require.NoError(t, err)

	turn, err := svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "paper-turn-1", finance.SendAIChatMessageInput{
		Message:    "I bought printer paper for ₦12,000 from OfficeMart",
		ScopeHint:  "business",
		CanConfirm: true,
	})
	require.NoError(t, err)
	require.Equal(t, int32(1), atomic.LoadInt32(&providerCalls))

	// Verify rich domain context reached the provider (enabled modules + >20 categories including Office supplies).
	require.Equal(t, "business", capturedReq.WorkspaceKind)
	require.Contains(t, capturedReq.EnabledModules, "ai_capture")
	require.Greater(t, len(capturedReq.CategoryAliases), 20)

	// Verify draft: deterministic category matcher picked Stationery/Office supplies, single active account pre-selected, supplier preserved.
	require.Len(t, turn.Drafts, 1)
	draft := turn.Drafts[0]
	require.Equal(t, "draft", draft.Status)
	require.Equal(t, int32(1), draft.Revision)
	require.Equal(t, "1200000", draft.AmountMinor) // JSON-string money contract
	require.Equal(t, "OfficeMart", draft.SupplierName)
	require.NotNil(t, draft.AccountID)
	require.Equal(t, bankID, *draft.AccountID)
	require.NotNil(t, draft.CategoryID)
	require.Contains(t, draft.CategoryPath, "Office")

	// Verify token telemetry captured on request, assistant message metadata, and usage summary.
	require.NotNil(t, turn.Request)
	require.Equal(t, int32(420), turn.Request.InputTokens)
	require.Equal(t, int32(115), turn.Request.OutputTokens)
	require.Equal(t, int32(535), turn.Request.TotalTokens)
	require.Equal(t, int32(535), turn.AssistantMessage.Metadata.TotalTokens)

	usage, err := svc.GetAIUsage(ctx, wsID, ownerID)
	require.NoError(t, err)
	require.Equal(t, int64(420), usage.PeriodInputTokens)
	require.Equal(t, int64(115), usage.PeriodOutputTokens)
	require.Equal(t, int64(535), usage.PeriodTotalTokens)
	require.Equal(t, int64(1), usage.RecurringUsed)

	// Zero posted transactions before confirmation!
	var txCount int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM money_transactions WHERE workspace_id = $1`, wsID).Scan(&txCount))
	require.Equal(t, int64(0), txCount)

	// Confirm through chat bound to draft ID + revision (consumes ZERO extra LLM calls / credits!).
	rev := draft.Revision
	confirmTurn, err := svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "paper-confirm-1", finance.SendAIChatMessageInput{
		Message:          "Confirm and record",
		ExpectedDraftID:  &draft.ID,
		ExpectedRevision: &rev,
		CanConfirm:       true,
	})
	require.NoError(t, err)
	require.Equal(t, int32(1), atomic.LoadInt32(&providerCalls), "chat confirmation must not invoke LLM")
	require.NotNil(t, confirmTurn.Confirmed)
	require.Equal(t, "1200000", confirmTurn.Confirmed.AmountMinor)
	require.Equal(t, "OfficeMart", confirmTurn.Confirmed.CounterpartyName)
	require.Equal(t, fmt.Sprintf("/expenses/%d", confirmTurn.Confirmed.ID), confirmTurn.Confirmed.Route)

	// Duplicate confirmation (both direct command and chat) replays idempotently without creating a 2nd transaction.
	dupDetail, err := svc.ConfirmAIDraftWithOptions(ctx, wsID, ownerID, draft.ID, "paper-confirm-dup-btn", finance.ConfirmAIDraftInput{
		ExpectedRevision: &rev,
	})
	require.NoError(t, err)
	require.Equal(t, confirmTurn.Confirmed.ID, dupDetail.Transaction.ID)

	dupChat, err := svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "paper-confirm-dup-chat", finance.SendAIChatMessageInput{
		Message:          "confirm",
		ExpectedDraftID:  &draft.ID,
		ExpectedRevision: &rev,
		CanConfirm:       true,
	})
	require.NoError(t, err)
	require.NotNil(t, dupChat.Confirmed)
	require.Equal(t, confirmTurn.Confirmed.ID, dupChat.Confirmed.ID)

	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM money_transactions WHERE workspace_id = $1`, wsID).Scan(&txCount))
	require.Equal(t, int64(1), txCount)
}

func TestAIChat_EditInvalidatesStaleConfirmationAndAmbiguousConfirm(t *testing.T) {
	wsID, ownerID, _, _, withMock := createAIChatEnv(t, "aichat-rev")
	ctx := context.Background()

	mock := &bp12MockProvider{
		name: "gemini",
		fn: func(ctx context.Context, req ai.ParseMoneyDraftRequest) (ai.StructuredDraftResponse, error) {
			return ai.StructuredDraftResponse{
				SchemaVersion: ai.SchemaVersionV1,
				Records: []ai.DraftRecord{{
					Scope: "business", Direction: "money_out", Purpose: "business_direct_expense",
					AmountMajor: "12000", Currency: "NGN", EffectiveDate: req.CurrentDate,
					SupplierName: "OfficeMart", Description: "Printer paper",
				}},
			}, nil
		},
	}
	svc := withMock(mock)

	conv, err := svc.CreateAIConversation(ctx, wsID, ownerID, finance.CreateAIConversationInput{})
	require.NoError(t, err)

	t1, err := svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "rev-1", finance.SendAIChatMessageInput{
		Message: "Bought printer paper for 12000 from OfficeMart", CanConfirm: true,
	})
	require.NoError(t, err)
	d1 := t1.Drafts[0]
	require.Equal(t, int32(1), d1.Revision)

	// Edit draft -> revision bumps to 2.
	newAmt := "15000"
	edited, err := svc.UpdateAIDraft(ctx, wsID, d1.ID, finance.UpdateAIDraftInput{AmountMajor: &newAmt})
	require.NoError(t, err)
	require.Equal(t, int32(2), edited.Revision)

	// Stale confirmation with rev 1 is rejected.
	staleRev := int32(1)
	_, err = svc.ConfirmAIDraftWithOptions(ctx, wsID, ownerID, d1.ID, "stale-confirm", finance.ConfirmAIDraftInput{
		ExpectedRevision: &staleRev,
	})
	require.ErrorIs(t, err, finance.ErrAIDraftRevisionMismatch)

	_, err = svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "stale-chat-confirm", finance.SendAIChatMessageInput{
		Message: "confirm", ExpectedDraftID: &d1.ID, ExpectedRevision: &staleRev, CanConfirm: true,
	})
	require.ErrorIs(t, err, finance.ErrAIDraftRevisionMismatch)

	// Create a second open draft in the same conversation -> untargeted chat "confirm" is rejected as ambiguous.
	_, err = svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "rev-2", finance.SendAIChatMessageInput{
		Message: "Bought toner for 18000", CanConfirm: true,
	})
	require.NoError(t, err)

	_, err = svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "ambig-confirm", finance.SendAIChatMessageInput{
		Message: "confirm", CanConfirm: true,
	})
	require.ErrorIs(t, err, finance.ErrAIConfirmationAmbiguous)

	// Confirming d1 with current revision 2 succeeds with updated ₦15,000 amount.
	freshRev := int32(2)
	confirmed, err := svc.ConfirmAIDraftWithOptions(ctx, wsID, ownerID, d1.ID, "fresh-confirm", finance.ConfirmAIDraftInput{
		ExpectedRevision: &freshRev,
	})
	require.NoError(t, err)
	require.Equal(t, int64(1500000), confirmed.Transaction.AmountMinor)
}

func TestAIChat_ScopeMismatchCategoryDirectionAndModuleGate(t *testing.T) {
	wsID, ownerID, bankID, _, withMock := createAIChatEnv(t, "aichat-domain")
	ctx := context.Background()

	// 1. Scope mismatch + wrong-direction category alias returned by provider.
	mock := &bp12MockProvider{
		name: "gemini",
		fn: func(ctx context.Context, req ai.ParseMoneyDraftRequest) (ai.StructuredDraftResponse, error) {
			var incomeCatAlias *string
			for _, c := range req.CategoryAliases {
				if c.Kind == "money_in" || c.Kind == "income" {
					al := c.Alias
					incomeCatAlias = &al
					break
				}
			}
			return ai.StructuredDraftResponse{
				SchemaVersion: ai.SchemaVersionV1,
				Records: []ai.DraftRecord{{
					Scope:         "personal",
					Direction:     "money_out",
					Purpose:       "personal_expense",
					AmountMajor:   "25000",
					Currency:      "NGN",
					EffectiveDate: req.CurrentDate,
					CategoryAlias: incomeCatAlias,
					Description:   "Family groceries for home",
				}},
			}, nil
		},
	}
	svc := withMock(mock)

	conv, err := svc.CreateAIConversation(ctx, wsID, ownerID, finance.CreateAIConversationInput{})
	require.NoError(t, err)

	turn, err := svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "scope-1", finance.SendAIChatMessageInput{
		Message: "Bought family groceries for home ₦25,000", CanConfirm: true,
	})
	require.NoError(t, err)
	d := turn.Drafts[0]
	require.Equal(t, "needs_review", d.Status)
	require.Contains(t, d.Warnings, "scope_mismatch_with_workspace")
	require.Contains(t, d.Warnings, "category_direction_mismatch_cleared")
	require.NotEmpty(t, d.ClarificationQuestion)

	// Blocked from blind confirmation until user resolves scope.
	_, err = svc.ConfirmAIDraft(ctx, wsID, ownerID, d.ID, "scope-confirm-fail")
	require.ErrorIs(t, err, finance.ErrAIDraftRequiresReview)

	// 2. Disable ai_capture module -> AI chat blocked, manual entry stays working.
	_, err = svc.SetWorkspaceModule(ctx, wsID, ownerID, "ai_capture", false)
	require.NoError(t, err)

	_, err = svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "mod-disabled", finance.SendAIChatMessageInput{
		Message: "Spent 5000 on fuel", CanConfirm: true,
	})
	require.ErrorIs(t, err, finance.ErrAIModuleDisabled)

	usage, err := svc.GetAIUsage(ctx, wsID, ownerID)
	require.NoError(t, err)
	require.False(t, usage.ModuleEnabled)

	// Manual entry still works cleanly.
	manualTx, err := svc.CreateTransaction(ctx, wsID, ownerID, finance.CreateTransactionInput{
		Direction: "money_out", Status: "posted", AmountMinor: 500000, Currency: "NGN",
		EffectiveDate: time.Now().UTC().Format("2006-01-02"), MoneyAccountID: bankID, Notes: "Manual fuel fallback",
	})
	require.NoError(t, err)
	require.Equal(t, int64(500000), manualTx.Transaction.AmountMinor)
}

func TestAIChat_ProviderFailureReleasesCredit(t *testing.T) {
	wsID, ownerID, bankID, _, withMock := createAIChatEnv(t, "aichat-fail")
	ctx := context.Background()

	failingMock := &bp12MockProvider{
		name: "gemini",
		fn: func(ctx context.Context, req ai.ParseMoneyDraftRequest) (ai.StructuredDraftResponse, error) {
			return ai.StructuredDraftResponse{
				Meta: ai.ProviderMetadata{Provider: "gemini", Model: "gemini-2.5-flash", LatencyMs: 90, FailureClass: ai.FailureTimeout},
			}, &ai.ProviderError{Provider: "gemini", Class: ai.FailureTimeout, Retryable: true, Message: "timeout"}
		},
	}
	svc := withMock(failingMock)

	before, err := svc.GetAIUsage(ctx, wsID, ownerID)
	require.NoError(t, err)

	conv, err := svc.CreateAIConversation(ctx, wsID, ownerID, finance.CreateAIConversationInput{})
	require.NoError(t, err)

	_, err = svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "fail-1", finance.SendAIChatMessageInput{
		Message: "I bought printer paper for 12000 from OfficeMart", CanConfirm: true,
	})
	require.ErrorIs(t, err, finance.ErrAIProviderTimeout)

	after, err := svc.GetAIUsage(ctx, wsID, ownerID)
	require.NoError(t, err)
	require.Equal(t, before.TotalCreditsRemaining, after.TotalCreditsRemaining, "failed provider call must release credit")
	require.Equal(t, int64(0), after.RecurringReserved)
	require.Equal(t, int64(0), after.RecurringUsed)

	// Manual entry still works during provider outage.
	tx, err := svc.CreateTransaction(ctx, wsID, ownerID, finance.CreateTransactionInput{
		Direction: "money_out", Status: "posted", AmountMinor: 1200000, Currency: "NGN",
		EffectiveDate: time.Now().UTC().Format("2006-01-02"), MoneyAccountID: bankID, CounterpartyName: "OfficeMart", Notes: "Printer paper manual fallback",
	})
	require.NoError(t, err)
	require.Equal(t, int64(1200000), tx.Transaction.AmountMinor)
}

func TestAIChat_ExhaustedAllowancePackUpgradeAndDowngrade(t *testing.T) {
	wsID, ownerID, bankID, _, withMock := createAIChatEnv(t, "aichat-billing")
	pool := testPool(t)
	ctx := context.Background()

	var providerCalls int32
	mock := &bp12MockProvider{
		name: "gemini",
		fn: func(ctx context.Context, req ai.ParseMoneyDraftRequest) (ai.StructuredDraftResponse, error) {
			atomic.AddInt32(&providerCalls, 1)
			return ai.StructuredDraftResponse{
				SchemaVersion: ai.SchemaVersionV1,
				Meta: ai.ProviderMetadata{
					Provider: "gemini", Model: "gemini-2.5-flash", InputTokens: 100, OutputTokens: 50, StructuredValid: true,
				},
				Records: []ai.DraftRecord{{
					Scope: "business", Direction: "money_out", Purpose: "business_direct_expense",
					AmountMajor: "4000", Currency: "NGN", EffectiveDate: req.CurrentDate,
					SupplierName: "OfficeMart", Description: "Stationery",
				}},
			}, nil
		},
	}
	svc := withMock(mock)

	// Place workspace on Free v1 (10 monthly credits) so we can test exhaustion -> pack -> upgrade -> downgrade.
	subj, sub, err := svc.ResolveSubjectForWorkspace(ctx, wsID)
	require.NoError(t, err)
	var freePlanID, bizPlanID, packPlanID int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM plan_versions WHERE plan_code = 'free' AND version = 1`).Scan(&freePlanID))
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM plan_versions WHERE plan_code = 'business_monthly' AND version = 1`).Scan(&bizPlanID))
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM plan_versions WHERE plan_code = 'addon_ai_pack' AND version = 1`).Scan(&packPlanID))
	_, err = pool.Exec(ctx, `UPDATE subscriptions SET plan_version_id = $1, state = 'active' WHERE id = $2`, freePlanID, sub.ID)
	require.NoError(t, err)

	// Consume all 10 monthly credits on Free v1.
	conv, err := svc.CreateAIConversation(ctx, wsID, ownerID, finance.CreateAIConversationInput{})
	require.NoError(t, err)

	for i := 0; i < 10; i++ {
		_, err := svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, fmt.Sprintf("free-msg-%d", i), finance.SendAIChatMessageInput{
			Message: fmt.Sprintf("Bought item %d for 4000", i), CanConfirm: true,
		})
		require.NoError(t, err)
	}
	require.Equal(t, int32(10), atomic.LoadInt32(&providerCalls))

	// 11th message is blocked with ErrAICreditLimitReached and ZERO provider call.
	_, err = svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "free-msg-10", finance.SendAIChatMessageInput{
		Message: "Bought item 11 for 4000", CanConfirm: true,
	})
	require.ErrorIs(t, err, finance.ErrAICreditLimitReached)
	require.Equal(t, int32(10), atomic.LoadInt32(&providerCalls), "exhausted allowance must not call provider")

	usage, err := svc.GetAIUsage(ctx, wsID, ownerID)
	require.NoError(t, err)
	require.Equal(t, int64(0), usage.RecurringRemaining)
	require.Equal(t, int64(0), usage.TotalCreditsRemaining)
	require.True(t, usage.CanBuyPack)

	// Add 1 purchased AI credit pack (+100 pack credits) -> unblocks using pack bucket!
	_, err = pool.Exec(ctx, `INSERT INTO add_on_instances (billing_subject_id, addon_plan_version_id, quantity, state, idempotency_key) VALUES ($1, $2, 1, 'active', $3)`,
		subj.ID, packPlanID, fmt.Sprintf("pack-test-%d", wsID))
	require.NoError(t, err)

	packTurn, err := svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "pack-msg-1", finance.SendAIChatMessageInput{
		Message: "Bought paper from OfficeMart for 4000", CanConfirm: true,
	})
	require.NoError(t, err)
	require.Len(t, packTurn.Drafts, 1)

	usageAfterPack, err := svc.GetAIUsage(ctx, wsID, ownerID)
	require.NoError(t, err)
	require.Equal(t, int64(0), usageAfterPack.RecurringRemaining)
	require.Equal(t, int64(1), usageAfterPack.PackUsed)
	require.Equal(t, int64(99), usageAfterPack.PackRemaining)
	meters, err := svc.GetUsageSummary(ctx, subj.ID)
	require.NoError(t, err)
	var matchingMeters int
	for _, meter := range meters {
		if meter.FeatureKey != finance.FeatAIDraftMonthly {
			continue
		}
		matchingMeters++
		require.Equal(t, usageAfterPack.RecurringUsed, meter.Consumed)
		require.Equal(t, usageAfterPack.RecurringLimit, meter.Limit)
		require.NotNil(t, meter.PurchasedCreditsRemaining)
		require.Equal(t, usageAfterPack.PackRemaining, *meter.PurchasedCreditsRemaining)
	}
	require.Equal(t, 1, matchingMeters)

	// Upgrade to business_monthly (300 monthly credits) -> immediately raises recurring allowance.
	_, err = pool.Exec(ctx, `UPDATE subscriptions SET plan_version_id = $1, state = 'active', entitlement_revision = entitlement_revision + 1 WHERE id = $2`, bizPlanID, sub.ID)
	require.NoError(t, err)

	usageAfterUpgrade, err := svc.GetAIUsage(ctx, wsID, ownerID)
	require.NoError(t, err)
	require.Equal(t, "business_monthly", usageAfterUpgrade.PlanCode)
	require.Equal(t, int64(300), usageAfterUpgrade.RecurringLimit)
	require.Equal(t, int64(290), usageAfterUpgrade.RecurringRemaining)

	upgradeTurn, err := svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "upgrade-msg-1", finance.SendAIChatMessageInput{
		Message: "Bought printer ink for 4000", CanConfirm: true,
	})
	require.NoError(t, err)
	require.Len(t, upgradeTurn.Drafts, 1)

	// Confirm the draft created on business_monthly before downgrade.
	savedBeforeDowngrade, err := svc.ConfirmAIDraft(ctx, wsID, ownerID, upgradeTurn.Drafts[0].ID, "confirm-before-dg")
	require.NoError(t, err)
	require.Equal(t, int64(400000), savedBeforeDowngrade.Transaction.AmountMinor)

	// Schedule downgrade back to free whose effective_at has passed mid-conversation (and remove pack addon).
	_, err = pool.Exec(ctx, `DELETE FROM add_on_instances WHERE billing_subject_id = $1`, subj.ID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `INSERT INTO subscription_changes (billing_subject_id, subscription_id, source_plan_version_id, target_plan_version_id, status, effective_at, idempotency_key) VALUES ($1, $2, $3, $4, 'scheduled', $5, $6)`,
		subj.ID, sub.ID, bizPlanID, freePlanID, time.Now().UTC().Add(-2*time.Minute), fmt.Sprintf("dg-test-%d", wsID))
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `UPDATE subscriptions SET paid_through_at = now() - interval '2 minutes' WHERE id = $1`, sub.ID)
	require.NoError(t, err)

	// Mid-conversation downgrade takes effect immediately: 11 recurring used > 10 free limit -> blocked!
	usageAfterDowngrade, err := svc.GetAIUsage(ctx, wsID, ownerID)
	require.NoError(t, err)
	require.Equal(t, "free", usageAfterDowngrade.PlanCode)
	require.Equal(t, int64(10), usageAfterDowngrade.RecurringLimit)
	require.Equal(t, int64(0), usageAfterDowngrade.RecurringRemaining)

	_, err = svc.SendAIChatMessage(ctx, wsID, ownerID, conv.ID, "after-downgrade-msg", finance.SendAIChatMessageInput{
		Message: "Bought markers for 2000", CanConfirm: true,
	})
	require.ErrorIs(t, err, finance.ErrAICreditLimitReached)

	// Prior conversation, drafts, saved transaction, and manual entry remain completely intact!
	detail, err := svc.GetAIConversation(ctx, wsID, ownerID, conv.ID)
	require.NoError(t, err)
	require.NotEmpty(t, detail.Messages)
	require.NotEmpty(t, detail.Drafts)

	gotTx, err := svc.GetTransaction(ctx, wsID, savedBeforeDowngrade.Transaction.ID)
	require.NoError(t, err)
	require.Equal(t, int64(400000), gotTx.Transaction.AmountMinor)

	manualAfterDowngrade, err := svc.CreateTransaction(ctx, wsID, ownerID, finance.CreateTransactionInput{
		Direction: "money_out", Status: "posted", AmountMinor: 200000, Currency: "NGN",
		EffectiveDate: time.Now().UTC().Format("2006-01-02"), MoneyAccountID: bankID, Notes: "Manual markers after downgrade",
	})
	require.NoError(t, err)
	require.Equal(t, int64(200000), manualAfterDowngrade.Transaction.AmountMinor)
}
