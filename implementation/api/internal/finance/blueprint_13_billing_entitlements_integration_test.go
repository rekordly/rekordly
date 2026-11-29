package finance_test

import (
	"context"
	"crypto/hmac"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rekordly/rekordly-api/internal/billing"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func createBlueprint13Env(t *testing.T, prefix string) (*pgxpool.Pool, int64, int64, int64, int64) {
	t.Helper()
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	var ownerID, staffID, personalWS, businessWS int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO users (display_name) VALUES ($1) RETURNING id`, fmt.Sprintf("%s-owner-%d", prefix, suffix)).Scan(&ownerID))
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO users (display_name) VALUES ($1) RETURNING id`, fmt.Sprintf("%s-staff-%d", prefix, suffix)).Scan(&staffID))
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO workspaces (kind, name, slug, base_currency, owner_user_id) VALUES ('personal', $1, $2, 'NGN', $3) RETURNING id`,
		prefix+" Personal", fmt.Sprintf("%s-pers-%d", prefix, suffix), ownerID).Scan(&personalWS))
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO workspaces (kind, name, slug, base_currency, owner_user_id) VALUES ('business', $1, $2, 'NGN', $3) RETURNING id`,
		prefix+" Biz", fmt.Sprintf("%s-biz-%d", prefix, suffix), ownerID).Scan(&businessWS))

	t.Cleanup(func() {
		for _, wsID := range []int64{personalWS, businessWS} {
			_, _ = pool.Exec(ctx, `DELETE FROM audit_events WHERE workspace_id = $1`, wsID)
			_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE workspace_id = $1`, wsID)
			_, _ = pool.Exec(ctx, `DELETE FROM money_accounts WHERE workspace_id = $1`, wsID)
			_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, wsID)
		}
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id IN ($1, $2)`, ownerID, staffID)
		_, _ = pool.Exec(ctx, `UPDATE commercial_mode_config SET mode = 'controlled_beta' WHERE id = 1`)
	})

	return pool, personalWS, businessWS, ownerID, staffID
}

func signPaystack(secret string, body []byte) string {
	mac := hmac.New(sha512.New, []byte(secret))
	_, _ = mac.Write(body)
	return hex.EncodeToString(mac.Sum(nil))
}

func TestBlueprint13_ControlledBetaEntitlementsAndConcurrency(t *testing.T) {
	pool, personalWS, businessWS, _, _ := createBlueprint13Env(t, "bp13-ent")
	ctx := context.Background()
	svc := finance.NewService(pool)

	// 1. Default commercial_mode is controlled_beta; checkout must be blocked.
	mode, err := svc.GetCommercialMode(ctx)
	require.NoError(t, err)
	require.Equal(t, "controlled_beta", mode.Mode)
	require.False(t, mode.CheckoutEnabled)

	pSubj, _, err := svc.ResolveSubjectForWorkspace(ctx, personalWS)
	require.NoError(t, err)

	plans, err := svc.ListPlans(ctx, "account", nil)
	require.NoError(t, err)
	var plusMonthlyID int64
	for _, p := range plans {
		if p.PlanCode == "plus_monthly" {
			plusMonthlyID = p.ID
		}
	}
	require.NotZero(t, plusMonthlyID)

	_, err = svc.CreateCheckoutIntent(ctx, pSubj.ID, pSubj.OwnerUserID, "chk-beta-1", finance.CreateCheckoutInput{
		PlanVersionID: plusMonthlyID,
	})
	require.ErrorIs(t, err, finance.ErrCheckoutNotAvailable)

	// 2. On Business tier (default controlled_beta for owners with a business), Business features are unlocked.
	bDec, err := svc.CheckFeature(ctx, businessWS, finance.FeatBusinessInventory, 0)
	require.NoError(t, err)
	require.True(t, bDec.Allowed)

	// 3. On Free tier, Business inventory is not included.
	setWorkspacePlan(t, pool, svc, personalWS, "free")
	dec, err := svc.CheckFeature(ctx, personalWS, finance.FeatBusinessInventory, 0)
	require.NoError(t, err)
	require.False(t, dec.Allowed)
	require.Equal(t, "FEATURE_NOT_INCLUDED", dec.ReasonCode)

	// 4. Atomic concurrent reservation: Free has 100 monthly records; reserve 98, then 5 concurrent requests compete for final 2.
	_, _, err = svc.ReserveUsage(ctx, personalWS, finance.FeatRecordsConfirmedMonthly, "test", "bulk-98", 98)
	require.NoError(t, err)

	var wg sync.WaitGroup
	var okCnt int32
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			_, _, rErr := svc.ReserveUsage(ctx, personalWS, finance.FeatRecordsConfirmedMonthly, "test", fmt.Sprintf("race-%d", idx), 1)
			if rErr == nil {
				atomic.AddInt32(&okCnt, 1)
			}
		}(i)
	}
	wg.Wait()
	require.Equal(t, int32(2), okCnt)

	// 5. Expired reservation release
	_, err = pool.Exec(ctx, `UPDATE usage_reservations SET expires_at = now() - interval '1 minute' WHERE billing_subject_id = $1 AND status = 'reserved'`, pSubj.ID)
	require.NoError(t, err)
	released, err := svc.ReleaseExpiredUsageReservations(ctx)
	require.NoError(t, err)
	require.GreaterOrEqual(t, released, 3)
	var stillReserved int
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM usage_reservations WHERE billing_subject_id = $1 AND status = 'reserved'`, pSubj.ID).Scan(&stillReserved))
	require.Zero(t, stillReserved)
}

func TestBlueprint13_CheckoutWebhooksDowngradeAndRefunds(t *testing.T) {
	pool, personalWS, businessWS, ownerID, _ := createBlueprint13Env(t, "bp13-pay")
	ctx := context.Background()

	secret := "sk_test_bp13_secret"
	paystackMock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/transaction/initialize":
			_, _ = w.Write([]byte(`{"status":true,"message":"Authorization URL created","data":{"authorization_url":"https://checkout.paystack.test/abc","access_code":"acc_123","reference":"rk_chk_mock"}}`))
		case "/refund":
			_, _ = w.Write([]byte(`{"status":true,"message":"Refund queued","data":{"id":"rf_123","status":"pending"}}`))
		default:
			_, _ = w.Write([]byte(`{"status":true,"data":{"reference":"rk_chk_mock","status":"success","amount":300000,"currency":"NGN"}}`))
		}
	}))
	defer paystackMock.Close()

	provider := billing.NewPaystackProvider(secret, secret, paystackMock.URL, 5*time.Second)
	svc := finance.NewService(pool, finance.WithPaymentProvider(provider))

	// Temporarily switch to public_paid for webhook & checkout verification test (restored in t.Cleanup)
	_, err := svc.SetCommercialMode(ctx, "public_paid", ownerID)
	require.NoError(t, err)

	pSubj, _, err := svc.ResolveSubjectForWorkspace(ctx, personalWS)
	require.NoError(t, err)
	bSubj, _, err := svc.ResolveSubjectForWorkspace(ctx, businessWS)
	require.NoError(t, err)

	plans, err := svc.ListPlans(ctx, "account", nil)
	require.NoError(t, err)
	var plusMonthlyID, freeID int64
	for _, p := range plans {
		if p.PlanCode == "plus_monthly" {
			plusMonthlyID = p.ID
		} else if p.PlanCode == "free" {
			freeID = p.ID
		}
	}

	// 1. Checkout uses authoritative server price (300000 kobo = NGN 3,000)
	intent, err := svc.CreateCheckoutIntent(ctx, pSubj.ID, ownerID, "idemp-chk-1", finance.CreateCheckoutInput{
		PlanVersionID: plusMonthlyID,
	})
	require.NoError(t, err)
	require.Equal(t, int64(300000), intent.AmountMinor)
	require.Equal(t, "pending", intent.Status)

	// 2. Invalid webhook signature rejected
	badBody := []byte(fmt.Sprintf(`{"event":"charge.success","data":{"id":101,"reference":%q,"amount":300000,"currency":"NGN"}}`, intent.Reference))
	_, err = svc.ProcessPaystackWebhook(ctx, badBody, "invalid-sig")
	require.ErrorIs(t, err, billing.ErrInvalidWebhookSig)

	// 3. Valid webhook activates subscription + creates billing transaction & receipt document
	nowStr := time.Now().UTC().Format(time.RFC3339)
	goodBody := []byte(fmt.Sprintf(`{"event":"charge.success","data":{"id":102,"reference":%q,"amount":300000,"currency":"NGN","paid_at":%q}}`, intent.Reference, nowStr))
	outcome, err := svc.ProcessPaystackWebhook(ctx, goodBody, signPaystack(secret, goodBody))
	require.NoError(t, err)
	require.Equal(t, "processed", outcome)

	// 4. Duplicate webhook is idempotent
	dupOutcome, err := svc.ProcessPaystackWebhook(ctx, goodBody, signPaystack(secret, goodBody))
	require.NoError(t, err)
	require.Equal(t, "duplicate_ignored", dupOutcome)

	// 5. Out-of-order older webhook cannot regress active paid-through state
	oldTime := time.Now().UTC().Add(-48 * time.Hour).Format(time.RFC3339)
	oldBody := []byte(fmt.Sprintf(`{"event":"invoice.payment_failed","data":{"id":103,"reference":%q,"amount":300000,"currency":"NGN","created_at":%q}}`, intent.Reference, oldTime))
	_, err = svc.ProcessPaystackWebhook(ctx, oldBody, signPaystack(secret, oldBody))
	require.NoError(t, err)
	snap, err := svc.ResolveEntitlements(ctx, pSubj.ID)
	require.NoError(t, err)
	require.Equal(t, "active", snap.Subscription.State)

	// 6. Cancel at period end & resume
	cancelled, err := svc.CancelSubscription(ctx, pSubj.ID, "testing cancel")
	require.NoError(t, err)
	require.Equal(t, "cancel_at_period_end", cancelled.State)
	resumed, err := svc.ResumeSubscription(ctx, pSubj.ID)
	require.NoError(t, err)
	require.Equal(t, "active", resumed.State)

	// 7. Refund limits: cannot exceed captured payment (300000)
	txs, err := svc.ListBillingTransactions(ctx, pSubj.ID)
	require.NoError(t, err)
	require.Len(t, txs, 1)
	_, err = svc.RequestRefund(ctx, pSubj.ID, ownerID, "ref-over", finance.RequestRefundInput{
		BillingTransactionID: txs[0].ID, AmountMinor: 400000, Reason: "too high",
	})
	require.Error(t, err)
	ref, err := svc.RequestRefund(ctx, pSubj.ID, ownerID, "ref-ok", finance.RequestRefundInput{
		BillingTransactionID: txs[0].ID, AmountMinor: 50000, Reason: "partial refund",
	})
	require.NoError(t, err)
	require.Equal(t, int64(50000), ref.AmountMinor)

	// 8. Downgrade impact: create 6 active accounts on businessWS (> Free limit of 5) and verify impact + preservation
	for i := 0; i < 6; i++ {
		_, err = pool.Exec(ctx, `INSERT INTO money_accounts (workspace_id, name, account_type, currency) VALUES ($1, $2, 'bank', 'NGN')`,
			businessWS, fmt.Sprintf("Acct-%d", i))
		require.NoError(t, err)
	}
	impact, err := svc.GetDowngradeImpact(ctx, pSubj.ID, freeID)
	require.NoError(t, err)
	require.True(t, impact.RequiresSelection)
	require.NotEmpty(t, impact.ExcessItems)

	_, err = svc.ChangePlan(ctx, pSubj.ID, ownerID, "chg-blocked", finance.ChangePlanInput{TargetPlanVersionID: freeID, AcceptDowngrade: false})
	require.ErrorIs(t, err, finance.ErrDowngradeRequiresSelect)

	// 9. Personal and Business workspaces of one owner share the unified account billing subject
	require.Equal(t, pSubj.ID, bSubj.ID)
	require.Equal(t, "account", pSubj.SubjectType)
}

// Paystack can publish a charge before the subscription appears. Webhook
// redelivery and later invoice events must not create duplicate charges.
func TestBlueprint13_RecurringInvoiceDelivery(t *testing.T) {
	pool, workspaceID, _, ownerID, _ := createBlueprint13Env(t, "bp13-recurring")
	ctx := context.Background()
	const secret = "sk_test_bp13_recurring"
	suffix := time.Now().UnixNano()
	planCode := fmt.Sprintf("PLN_fixture_%d", suffix)
	subscriptionCode := fmt.Sprintf("SUB_fixture_%d", suffix)
	paidAt := time.Now().UTC().Truncate(time.Second)
	var disableCalls, enableCalls, initializeCalls, discoveryCalls atomic.Int32
	paystackMock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/plan/" + planCode:
			_, _ = fmt.Fprintf(w, `{"status":true,"data":{"plan_code":%q,"amount":300000,"currency":"NGN","interval":"monthly"}}`, planCode)
		case "/transaction/initialize":
			var request billing.InitializeCheckoutRequest
			if err := json.NewDecoder(r.Body).Decode(&request); err != nil || request.PlanCode != planCode || request.AmountMinor != 300000 {
				http.Error(w, `{"status":false,"message":"invalid recurring checkout"}`, http.StatusBadRequest)
				return
			}
			initializeCalls.Add(1)
			_, _ = fmt.Fprintf(w, `{"status":true,"data":{"authorization_url":"https://checkout.paystack.test/recurring","access_code":"fixture","reference":%q}}`, request.Reference)
		case "/subscription":
			if discoveryCalls.Add(1) == 1 {
				_, _ = w.Write([]byte(`{"status":true,"data":[],"meta":{"pageCount":0}}`))
				return
			}
			_, _ = fmt.Fprintf(w, `{"status":true,"data":[{"subscription_code":%q,"createdAt":%q,"amount":300000,"customer":{"customer_code":"CUS_fixture"},"authorization":{"authorization_code":"AUTH_fixture"},"plan":{"plan_code":%q,"currency":"NGN"}}],"meta":{"pageCount":1}}`,
				subscriptionCode, paidAt.Format(time.RFC3339), planCode)
		case "/subscription/disable":
			disableCalls.Add(1)
			_, _ = w.Write([]byte(`{"status":true}`))
		case "/subscription/enable":
			if enableCalls.Add(1) == 1 {
				http.Error(w, `{"status":false,"message":"temporarily unavailable"}`, http.StatusServiceUnavailable)
				return
			}
			_, _ = w.Write([]byte(`{"status":true}`))
		default:
			if reference, ok := strings.CutPrefix(r.URL.Path, "/transaction/verify/"); ok {
				_, _ = fmt.Fprintf(w, `{"status":true,"data":{"status":"success","reference":%q,"amount":300000,"currency":"NGN","paid_at":%q,"customer":{"id":11,"customer_code":"CUS_fixture"},"authorization":{"authorization_code":"AUTH_fixture"},"plan_object":{"id":22,"plan_code":%q}}}`,
					reference, paidAt.Format(time.RFC3339), planCode)
				return
			}
			if r.Method != http.MethodGet {
				http.NotFound(w, r)
				return
			}
			code := r.URL.Path[len("/subscription/"):]
			_, _ = fmt.Fprintf(w, `{"status":true,"data":{"subscription_code":%q,"email_token":"fixture-token","next_payment_date":%q}}`, code, paidAt.AddDate(0, 2, 0).Format(time.RFC3339))
		}
	}))
	defer paystackMock.Close()
	provider := billing.NewPaystackProvider(secret, secret, paystackMock.URL, 5*time.Second)
	svc := finance.NewService(pool, finance.WithPaymentProvider(provider))
	subject, _, err := svc.ResolveSubjectForWorkspace(ctx, workspaceID)
	require.NoError(t, err)

	_, err = svc.SetCommercialMode(ctx, "paid_pilot", ownerID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `UPDATE billing_subjects SET billing_email = 'billing-test@example.test' WHERE id = $1`, subject.ID)
	require.NoError(t, err)
	var planID int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM plan_versions WHERE plan_code = 'plus_monthly' AND version = 1`).Scan(&planID))
	renewalReference := fmt.Sprintf("rk_fixture_renewal_%d", suffix)
	_, err = pool.Exec(ctx, `INSERT INTO paystack_billing_plans (plan_version_id, provider_plan_code) VALUES ($1, $2)`, planID, planCode)
	require.NoError(t, err)
	var intentID int64
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM paystack_billing_subscriptions WHERE checkout_intent_id = $1`, intentID)
		_, _ = pool.Exec(ctx, `DELETE FROM paystack_recurring_checkouts WHERE checkout_intent_id = $1`, intentID)
		_, _ = pool.Exec(ctx, `DELETE FROM paystack_billing_plans WHERE provider_plan_code = $1`, planCode)
	})
	input := finance.CreateCheckoutInput{PlanVersionID: planID, AutoRenew: true}
	intent, err := svc.CreateCheckoutIntent(ctx, subject.ID, ownerID, "recurring-checkout", input)
	require.NoError(t, err)
	intentID, initialReference := intent.ID, intent.Reference
	replayed, err := svc.CreateCheckoutIntent(ctx, subject.ID, ownerID, "recurring-checkout", input)
	require.NoError(t, err)
	require.Equal(t, intentID, replayed.ID)
	require.EqualValues(t, 1, initializeCalls.Load())
	_, err = svc.CreateCheckoutIntent(ctx, subject.ID, ownerID, "second-checkout", finance.CreateCheckoutInput{PlanVersionID: planID})
	require.ErrorIs(t, err, finance.ErrRecurringPlanChange)

	router := gin.New()
	finance.NewHandler(svc, nil).RegisterBlueprint13Routes(router.Group("/api/v1"), router.Group("/protected"))

	deliver := func(event, invoice, reference string, paidAt, nextPayment time.Time) string {
		t.Helper()
		body := []byte(fmt.Sprintf(`{"event":%q,"data":{"invoice_code":%q,"paid":true,"paid_at":%q,"subscription":{"subscription_code":%q,"next_payment_date":%q},"customer":{"customer_code":"CUS_fixture"},"transaction":{"status":"success","reference":%q,"currency":"NGN","amount":300000}}}`,
			event, invoice, paidAt.Format(time.RFC3339), subscriptionCode, nextPayment.Format(time.RFC3339), reference))
		req := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/paystack", strings.NewReader(string(body)))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("x-paystack-signature", signPaystack(secret, body))
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		var result struct {
			Data struct {
				Status string `json:"status"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(response.Body.Bytes(), &result))
		return result.Data.Status
	}

	charge := []byte(fmt.Sprintf(`{"event":"charge.success","data":{"id":101,"reference":%q,"amount":300000,"currency":"NGN","paid_at":%q}}`,
		initialReference, paidAt.Format(time.RFC3339)))
	_, err = svc.ProcessPaystackWebhook(ctx, charge, signPaystack(secret, charge))
	require.ErrorIs(t, err, finance.ErrRecurringLinkPending)
	outcome, err := svc.ProcessPaystackWebhook(ctx, charge, signPaystack(secret, charge))
	require.NoError(t, err)
	require.Equal(t, "processed", outcome)
	require.EqualValues(t, 2, discoveryCalls.Load())

	renewedThrough := paidAt.AddDate(0, 2, 0)
	require.Equal(t, "recurring_checkout_linked", deliver("invoice.create", initialReference, initialReference, paidAt, paidAt.AddDate(0, 1, 0)))
	require.Equal(t, "duplicate_ignored", deliver("invoice.create", initialReference, initialReference, paidAt, paidAt.AddDate(0, 1, 0)))
	require.Equal(t, "renewal_processed", deliver("invoice.update", renewalReference, renewalReference, paidAt.AddDate(0, 1, 0), time.Time{}))
	require.Equal(t, "duplicate_renewal", deliver("invoice.create", renewalReference, renewalReference, paidAt.AddDate(0, 1, 0), renewedThrough))

	snapshot, err := svc.ResolveEntitlements(ctx, subject.ID)
	require.NoError(t, err)
	require.Equal(t, planID, snapshot.Plan.ID)
	require.True(t, renewedThrough.Equal(snapshot.Subscription.PaidThroughAt.Time))
	transactions, err := svc.ListBillingTransactions(ctx, subject.ID)
	require.NoError(t, err)
	require.Len(t, transactions, 2)
	documents, err := svc.ListBillingDocuments(ctx, subject.ID)
	require.NoError(t, err)
	require.Len(t, documents, 2)

	cancelled, err := svc.CancelSubscription(ctx, subject.ID, "test")
	require.NoError(t, err)
	require.True(t, cancelled.CancelAtPeriodEnd)
	require.EqualValues(t, 1, disableCalls.Load())

	_, err = svc.ResumeSubscription(ctx, subject.ID)
	require.ErrorIs(t, err, billing.ErrProviderUnavailable)
	snapshot, err = svc.ResolveEntitlements(ctx, subject.ID)
	require.NoError(t, err)
	require.True(t, snapshot.Subscription.CancelAtPeriodEnd)

	resumed, err := svc.ResumeSubscription(ctx, subject.ID)
	require.NoError(t, err)
	require.False(t, resumed.CancelAtPeriodEnd)
	require.EqualValues(t, 2, enableCalls.Load())

	_, err = svc.CancelSubscription(ctx, subject.ID, "end the paid period")
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `UPDATE subscriptions SET paid_through_at = now() - interval '1 minute' WHERE id = $1`, resumed.ID)
	require.NoError(t, err)
	snapshot, err = svc.ResolveEntitlements(ctx, subject.ID)
	require.NoError(t, err)
	require.Equal(t, "free", snapshot.Plan.PlanCode)
	var linkRetired bool
	require.NoError(t, pool.QueryRow(ctx, `SELECT replaced_at IS NOT NULL FROM paystack_billing_subscriptions
		WHERE provider_subscription_code = $1`, subscriptionCode).Scan(&linkRetired))
	require.True(t, linkRetired)

}

func TestBlueprint13_PlanCatalogHTTP(t *testing.T) {
	pool := testPool(t)
	router := gin.New()
	handler := finance.NewHandler(finance.NewService(pool), nil)
	handler.RegisterBlueprint13Routes(router.Group("/public"), router.Group("/api/v1"))
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/public/plans?subject_type=account&is_addon=false", nil))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	var result struct {
		Data []struct {
			Code       string           `json:"plan_code"`
			PriceMinor string           `json:"price_minor"`
			Limits     map[string]int64 `json:"limits"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(response.Body.Bytes(), &result))
	for _, plan := range result.Data {
		if plan.Code != "account_business_monthly" {
			continue
		}
		require.Equal(t, "800000", plan.PriceMinor)
		require.EqualValues(t, 500, plan.Limits["ai.draft.monthly"])
		require.Positive(t, plan.Limits["business.staff.active.max"])
		require.Positive(t, plan.Limits["business.outlets.active.max"])
		return
	}
	t.Fatal("Business Monthly is missing from the account plan catalog")
}

func TestBlueprint13_BetaGrantEndsInPaidMode(t *testing.T) {
	pool, _, businessWS, ownerID, _ := createBlueprint13Env(t, "bp13-beta-exit")
	ctx := context.Background()
	svc := finance.NewService(pool)
	_, err := svc.SetCommercialMode(ctx, "controlled_beta", ownerID)
	require.NoError(t, err)
	subject, _, err := svc.ResolveSubjectForWorkspace(ctx, businessWS)
	require.NoError(t, err)
	beta, err := svc.ResolveEntitlements(ctx, subject.ID)
	require.NoError(t, err)
	require.Equal(t, "account_business_monthly", beta.Plan.PlanCode)
	require.EqualValues(t, 500, beta.Features[finance.FeatAIDraftMonthly].IntValue)

	_, err = svc.SetCommercialMode(ctx, "paid_pilot", ownerID)
	require.NoError(t, err)
	paidMode, err := svc.ResolveEntitlements(ctx, subject.ID)
	require.NoError(t, err)
	require.Equal(t, "free", paidMode.Plan.PlanCode)
	require.Equal(t, "beta_grant_ended", paidMode.Subscription.StateReason)
	require.False(t, paidMode.Subscription.PaidThroughAt.Valid)
	require.EqualValues(t, 10, paidMode.Features[finance.FeatAIDraftMonthly].IntValue)
	require.Greater(t, paidMode.EntitlementRevision, beta.EntitlementRevision)

	_, freshBusiness, _, freshOwner, _ := createBlueprint12Env(t, "bp13-new-paid")
	fresh, freshSubscription, err := svc.ResolveSubjectForWorkspace(ctx, freshBusiness)
	require.NoError(t, err)
	require.Equal(t, freshOwner, fresh.OwnerUserID)
	require.Equal(t, paidMode.Plan.ID, freshSubscription.PlanVersionID)
	require.False(t, freshSubscription.PaidThroughAt.Valid)
}

func TestBlueprint13_ActiveAccountLimit(t *testing.T) {
	pool, personalWS, _, _, _ := createBlueprint13Env(t, "bp13-account-limit")
	svc := finance.NewService(pool)
	ctx := context.Background()
	setWorkspacePlan(t, pool, svc, personalWS, "free")

	var firstID int64
	for i := 1; i <= 5; i++ {
		account, err := svc.CreatePersonalAccount(ctx, personalWS, finance.CreateAccountInput{
			Name: fmt.Sprintf("Account %d", i), AccountType: "bank",
		})
		require.NoError(t, err)
		if i == 1 {
			firstID = account.ID
		}
	}
	newAccount := finance.CreateAccountInput{Name: "Replacement account", AccountType: "bank"}
	_, err := svc.CreatePersonalAccount(ctx, personalWS, newAccount)
	require.ErrorIs(t, err, finance.ErrPlanLimitReached)

	archived, err := svc.ArchivePersonalAccount(ctx, personalWS, firstID, true)
	require.NoError(t, err)
	require.False(t, archived.Account.IsActive)
	replacement, err := svc.CreatePersonalAccount(ctx, personalWS, newAccount)
	require.NoError(t, err)
	_, err = svc.ArchivePersonalAccount(ctx, personalWS, firstID, false)
	require.ErrorIs(t, err, finance.ErrPlanLimitReached)

	_, err = svc.ArchivePersonalAccount(ctx, personalWS, replacement.ID, true)
	require.NoError(t, err)
	restored, err := svc.ArchivePersonalAccount(ctx, personalWS, firstID, false)
	require.NoError(t, err)
	require.True(t, restored.Account.IsActive)
	require.Equal(t, firstID, restored.Account.ID)
}

func TestBlueprint13_MonthlyRecordLimit(t *testing.T) {
	pool, workspaceID, _, ownerID, _ := createBlueprint13Env(t, "bp13-record-limit")
	ctx := context.Background()
	svc := finance.NewService(pool)
	setWorkspacePlan(t, pool, svc, workspaceID, "free")
	account, err := svc.CreatePersonalAccount(ctx, workspaceID, finance.CreateAccountInput{Name: "Main account", AccountType: "bank"})
	require.NoError(t, err)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM ledger_lines WHERE workspace_id = $1`, workspaceID)
		_, _ = pool.Exec(ctx, `DELETE FROM ledger_entries WHERE workspace_id = $1`, workspaceID)
		_, _ = pool.Exec(ctx, `DELETE FROM money_transactions WHERE workspace_id = $1`, workspaceID)
	})
	_, err = pool.Exec(ctx, `INSERT INTO money_transactions
		(workspace_id, direction, status, amount_minor, currency, effective_date, money_account_id, posted_at)
		SELECT $1, 'money_in', 'posted', 100, 'NGN', current_date, $2, now() FROM generate_series(1, 99)`,
		workspaceID, account.ID)
	require.NoError(t, err)

	input := finance.CreateTransactionInput{
		Direction: "money_in", Status: "posted", AmountMinor: 100, Currency: "NGN",
		EffectiveDate: time.Now().UTC().Format("2006-01-02"), MoneyAccountID: account.ID, IdempotencyKey: "last-slot",
	}
	posted, err := svc.CreateTransaction(ctx, workspaceID, ownerID, input)
	require.NoError(t, err)
	replay, err := svc.CreateTransaction(ctx, workspaceID, ownerID, input)
	require.NoError(t, err)
	require.Equal(t, posted.Transaction.ID, replay.Transaction.ID)

	input.IdempotencyKey = "over-limit"
	_, err = svc.CreateTransaction(ctx, workspaceID, ownerID, input)
	require.ErrorIs(t, err, finance.ErrPlanLimitReached)
	input.Status, input.IdempotencyKey = "draft", "draft-over-limit"
	_, err = svc.CreateTransaction(ctx, workspaceID, ownerID, input)
	require.NoError(t, err)

	subject, _, err := svc.ResolveSubjectForWorkspace(ctx, workspaceID)
	require.NoError(t, err)
	meters, err := svc.GetUsageSummary(ctx, subject.ID)
	require.NoError(t, err)
	for _, meter := range meters {
		if meter.FeatureKey == finance.FeatRecordsConfirmedMonthly {
			require.EqualValues(t, 100, meter.Consumed)
			require.EqualValues(t, 100, meter.Limit)
			return
		}
	}
	t.Fatal("monthly record meter missing")
}

func TestBlueprint13_BillingPermissionsHTTP(t *testing.T) {
	pool, _, workspaceID, _, staffID := createBlueprint13Env(t, "bp13-billing-perms")
	ctx := context.Background()
	svc := finance.NewService(pool)
	subject, _, err := svc.ResolveSubjectForWorkspace(ctx, workspaceID)
	require.NoError(t, err)
	var roleID, freeID int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO roles (workspace_id, code, name)
		VALUES ($1, 'billing_reader', 'Billing reader') RETURNING id`, workspaceID).Scan(&roleID))
	_, err = pool.Exec(ctx, `INSERT INTO memberships (workspace_id, user_id, role_id) VALUES ($1,$2,$3)`, workspaceID, staffID, roleID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `INSERT INTO role_permissions (role_id, permission_code) VALUES ($1,'billing.view')`, roleID)
	require.NoError(t, err)
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM plan_versions WHERE plan_code = 'free' AND version = 1`).Scan(&freeID))

	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set(finance.ContextWorkspaceKey, finance.WorkspaceContext{WorkspaceID: workspaceID, UserID: staffID, Kind: "business"})
	})
	finance.NewHandler(svc, nil).RegisterBlueprint13Routes(router.Group("/public"), router.Group("/api/v1"))
	subjectPath := fmt.Sprintf("/api/v1/billing-subjects/%d", subject.ID)
	request := func(method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, subjectPath+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		return response
	}
	view := request(http.MethodGet, fmt.Sprintf("/downgrade-impact?target_plan_version=%d", freeID), "")
	require.Equal(t, http.StatusOK, view.Code, view.Body.String())
	payload := fmt.Sprintf(`{"target_plan_version_id":%d}`, freeID)
	denied := request(http.MethodPost, "/subscription-change-quotes", payload)
	require.Equal(t, http.StatusForbidden, denied.Code, denied.Body.String())

	_, err = pool.Exec(ctx, `INSERT INTO role_permissions (role_id, permission_code) VALUES ($1,'billing.manage_plan')`, roleID)
	require.NoError(t, err)
	allowed := request(http.MethodPost, "/subscription-change-quotes", payload)
	require.Equal(t, http.StatusOK, allowed.Code, allowed.Body.String())
}

func TestBlueprint13_AIPackRequiresDraftAccess(t *testing.T) {
	pool, _, workspaceID, ownerID, _ := createBlueprint13Env(t, "bp13-pack-eligibility")
	ctx := context.Background()
	svc := finance.NewService(pool)
	_, err := svc.SetCommercialMode(ctx, "paid_pilot", ownerID)
	require.NoError(t, err)
	subject, _, err := svc.ResolveSubjectForWorkspace(ctx, workspaceID)
	require.NoError(t, err)
	var planID int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM plan_versions WHERE plan_code = 'account_addon_ai_pack' AND version = 1`).Scan(&planID))
	_, err = pool.Exec(ctx, `INSERT INTO entitlement_overrides (billing_subject_id, feature_key, grant_source, int_value, reason)
		VALUES ($1, $2, 'incident', 0, 'Disable AI drafts for this test')`, subject.ID, finance.FeatAIDraftMonthly)
	require.NoError(t, err)

	_, err = svc.CreateCheckoutIntent(ctx, subject.ID, ownerID, "ineligible-ai-pack", finance.CreateCheckoutInput{PlanVersionID: planID})
	require.ErrorIs(t, err, finance.ErrFeatureNotIncluded)
	var count int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT count(*) FROM checkout_intents WHERE billing_subject_id = $1`, subject.ID).Scan(&count))
	require.Zero(t, count)
}
