package finance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rekordly/rekordly-api/internal/auth"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func newFullAccountRouter(pool *pgxpool.Pool, svc *finance.Service, authSvc *auth.Service) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	authMW := finance.AuthAndWorkspaceMiddleware(pool, authSvc)
	h := finance.NewHandler(svc, authMW)
	v1 := r.Group("/api/v1")
	h.RegisterRoutes(v1)
	authHandler := auth.NewHandler(authSvc, nil, false)
	authHandler.RegisterRoutes(v1)
	return r
}

func TestAccountPlansCatalogueAndSubscriptionModules(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)
	ownerID, ownerSess := createTestAuthUserWithSession(t, pool, authSvc, "Cat Owner", fmt.Sprintf("cat-owner-%d@example.com", suffix))
	bizWS, _, _ := createBusinessWorkspaceWithOwner(t, pool, ownerID, "Cat Biz", fmt.Sprintf("cat-biz-%d", suffix))

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id = $1`, ownerID)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ownerID)
	})

	router := newFullAccountRouter(pool, svc, authSvc)
	w := doJSONReq(router, http.MethodGet, "/api/v1/plans", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code)

	var resp struct {
		Data []struct {
			PlanCode        string           `json:"plan_code"`
			SubjectType     string           `json:"subject_type"`
			BillingInterval string           `json:"billing_interval"`
			PriceMinor      json.Number      `json:"price_minor"`
			TierCode        string           `json:"tier_code"`
			TierRank        int32            `json:"tier_rank"`
			Description     string           `json:"description"`
			IsPopular       bool             `json:"is_popular"`
			IsAddon         bool             `json:"is_addon"`
			Limits          map[string]int64 `json:"limits"`
			Features        map[string]bool  `json:"features"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))

	type planCheck struct {
		price    int64
		tier     string
		rank     int32
		interval string
		popular  bool
		desc     string
	}
	expected := map[string]planCheck{
		"free":                         {0, "free", 0, "monthly", false, "For getting started."},
		"plus_monthly":                 {300000, "plus", 10, "monthly", false, "For freelancers and solo businesses."},
		"plus_quarterly":               {855000, "plus", 10, "quarterly", false, "For freelancers and solo businesses."},
		"plus_half_yearly":             {1620000, "plus", 10, "half_yearly", false, "For freelancers and solo businesses."},
		"plus_yearly":                  {2880000, "plus", 10, "yearly", false, "For freelancers and solo businesses."},
		"account_business_monthly":     {800000, "business", 20, "monthly", true, "For shops with stock and staff."},
		"account_business_quarterly":   {2280000, "business", 20, "quarterly", true, "For shops with stock and staff."},
		"account_business_half_yearly": {4320000, "business", 20, "half_yearly", true, "For shops with stock and staff."},
		"account_business_yearly":      {7680000, "business", 20, "yearly", true, "For shops with stock and staff."},
		"pro_monthly":                  {2000000, "pro", 30, "monthly", false, "For growing teams and branches."},
		"pro_quarterly":                {5700000, "pro", 30, "quarterly", false, "For growing teams and branches."},
		"pro_half_yearly":              {10800000, "pro", 30, "half_yearly", false, "For growing teams and branches."},
		"pro_yearly":                   {19200000, "pro", 30, "yearly", false, "For growing teams and branches."},
	}

	byCode := map[string]struct {
		subjectType string
		price       int64
		tier        string
		rank        int32
		interval    string
		popular     bool
		desc        string
		isAddon     bool
		limits      map[string]int64
		features    map[string]bool
	}{}
	for _, p := range resp.Data {
		pv, pErr := p.PriceMinor.Int64()
		require.NoError(t, pErr)
		byCode[p.PlanCode] = struct {
			subjectType string
			price       int64
			tier        string
			rank        int32
			interval    string
			popular     bool
			desc        string
			isAddon     bool
			limits      map[string]int64
			features    map[string]bool
		}{
			subjectType: p.SubjectType, price: pv, tier: p.TierCode, rank: p.TierRank,
			interval: p.BillingInterval, popular: p.IsPopular, desc: p.Description,
			isAddon: p.IsAddon, limits: p.Limits, features: p.Features,
		}
	}

	for code, exp := range expected {
		got, ok := byCode[code]
		require.True(t, ok, "missing account plan %s", code)
		require.Equal(t, "account", got.subjectType)
		require.Equal(t, exp.price, got.price, "price for %s", code)
		require.Equal(t, exp.tier, got.tier, "tier for %s", code)
		require.Equal(t, exp.rank, got.rank, "rank for %s", code)
		require.Equal(t, exp.interval, got.interval, "interval for %s", code)
		require.Equal(t, exp.popular, got.popular, "popular for %s", code)
		require.Equal(t, exp.desc, got.desc, "description for %s", code)
	}

	// Verify old plans are not returned as available.
	for _, oldCode := range []string{"personal_plus_monthly", "business_monthly", "business_growth_monthly", "business_pro_monthly"} {
		_, found := byCode[oldCode]
		require.False(t, found, "old plan %s must be unavailable", oldCode)
	}

	// Verify module booleans per tier match the spec table.
	require.True(t, byCode["free"].features["module.ai_capture.enabled"])
	require.True(t, byCode["free"].features["module.quotations.enabled"])
	require.False(t, byCode["free"].features["module.budgets.enabled"])
	require.False(t, byCode["free"].features["module.pos.enabled"])
	require.False(t, byCode["free"].features["module.procurement.enabled"])

	require.True(t, byCode["plus_monthly"].features["module.budgets.enabled"])
	require.True(t, byCode["plus_monthly"].features["module.jobs.enabled"])
	require.True(t, byCode["plus_monthly"].features["module.loans.enabled"])
	require.True(t, byCode["plus_monthly"].features["csv.import.enabled"])
	require.False(t, byCode["plus_monthly"].features["module.pos.enabled"])
	require.False(t, byCode["plus_monthly"].features["module.stock.enabled"])

	require.True(t, byCode["account_business_monthly"].features["module.pos.enabled"])
	require.True(t, byCode["account_business_monthly"].features["module.store.enabled"])
	require.True(t, byCode["account_business_monthly"].features["module.stock.enabled"])
	require.True(t, byCode["account_business_monthly"].features["module.payroll.enabled"])
	require.False(t, byCode["account_business_monthly"].features["module.procurement.enabled"])
	require.False(t, byCode["account_business_monthly"].features["module.accounting.enabled"])

	require.True(t, byCode["pro_monthly"].features["module.procurement.enabled"])
	require.True(t, byCode["pro_monthly"].features["module.accounting.enabled"])
	require.True(t, byCode["pro_monthly"].features["business.tax_readiness.enabled"])
	require.Equal(t, int64(-1), byCode["pro_monthly"].limits["records.confirmed.monthly"])
	require.Equal(t, int64(3), byCode["pro_monthly"].limits["business.owned.max"])
	require.Equal(t, int64(1), byCode["pro_monthly"].limits["business.custom_domain.active.max"])

	// Verify GET /api/v1/billing-subjects/:id/subscription exposes every module.<key>.enabled.
	subj, _, err := svc.ResolveSubjectForWorkspace(ctx, bizWS)
	require.NoError(t, err)
	require.Equal(t, "account", subj.SubjectType)

	w = doJSONReq(router, http.MethodGet, fmt.Sprintf("/api/v1/billing-subjects/%d/subscription", subj.ID), ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code)
	var subResp struct {
		Data struct {
			Features map[string]struct {
				GrantType string `json:"grant_type"`
				BoolValue bool   `json:"bool_value"`
			} `json:"features"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &subResp))
	for _, key := range []string{"pos", "store", "stock", "purchases", "procurement", "budgets", "wallets", "accounting", "ai_capture", "automation", "jobs", "payroll", "contractors", "assets", "subscriptions", "quotations", "loans", "investments", "salary", "gigs"} {
		_, ok := subResp.Data.Features["module."+key+".enabled"]
		require.True(t, ok, "subscription features missing module.%s.enabled", key)
	}
}

func TestAccountSubjectSharedAcrossWorkspacesAndStaff(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)

	ownerID, ownerSess := createTestAuthUserWithSession(t, pool, authSvc, "Shared Owner", fmt.Sprintf("sh-owner-%d@example.com", suffix))
	staffID, staffSess := createTestAuthUserWithSession(t, pool, authSvc, "Shared Staff", fmt.Sprintf("sh-staff-%d@example.com", suffix))

	bizWS, ownerRoleID, _ := createBusinessWorkspaceWithOwner(t, pool, ownerID, "Owner Biz", fmt.Sprintf("sh-biz-%d", suffix))
	var personalWS int64
	require.NoError(t, pool.QueryRow(ctx, `
		INSERT INTO workspaces (kind, name, slug, base_currency, owner_user_id)
		VALUES ('personal', 'Owner Personal', $1, 'NGN', $2) RETURNING id`, fmt.Sprintf("sh-pers-%d", suffix), ownerID).Scan(&personalWS))
	_, err = pool.Exec(ctx, `INSERT INTO memberships (workspace_id, user_id, role_id, is_owner, status) VALUES ($1, $2, $3, true, 'active')`, personalWS, ownerID, ownerRoleID)
	require.NoError(t, err)

	// Give staff member a role with billing.view in owner's business.
	var billingViewerRoleID int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO roles (workspace_id, code, name, is_system) VALUES ($1, 'billing_viewer', 'Billing Viewer', false) RETURNING id`, bizWS).Scan(&billingViewerRoleID))
	_, err = pool.Exec(ctx, `INSERT INTO role_permissions (role_id, permission_code) VALUES ($1, 'billing.view')`, billingViewerRoleID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `INSERT INTO memberships (workspace_id, user_id, role_id, is_owner, status) VALUES ($1, $2, $3, false, 'active')`, bizWS, staffID, billingViewerRoleID)
	require.NoError(t, err)

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id IN ($1, $2)`, ownerID, staffID)
		_, _ = pool.Exec(ctx, `DELETE FROM memberships WHERE workspace_id IN ($1, $2)`, bizWS, personalWS)
		_, _ = pool.Exec(ctx, `DELETE FROM roles WHERE workspace_id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id IN ($1, $2)`, bizWS, personalWS)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id IN ($1, $2)`, ownerID, staffID)
	})

	setWorkspacePlan(t, pool, svc, bizWS, "pro_monthly")
	router := newFullAccountRouter(pool, svc, authSvc)

	// Owner's personal and business workspaces resolve the exact same account subject & plan.
	subjBiz, subBiz, err := svc.ResolveSubjectForWorkspace(ctx, bizWS)
	require.NoError(t, err)
	subjPers, subPers, err := svc.ResolveSubjectForWorkspace(ctx, personalWS)
	require.NoError(t, err)
	require.Equal(t, "account", subjBiz.SubjectType)
	require.Equal(t, subjBiz.ID, subjPers.ID)
	require.Equal(t, subBiz.PlanVersionID, subPers.PlanVersionID)

	// Staff member (on no plan of their own) sees owner's Pro plan in owner's business workspace.
	w := doJSONReq(router, http.MethodGet, fmt.Sprintf("/api/v1/workspaces/%d/billing-subject", bizWS), staffID, bizWS, nil, &staffSess)
	require.Equal(t, http.StatusOK, w.Code)
	var subjResp struct {
		Data struct {
			Subject struct {
				ID          int64  `json:"id"`
				SubjectType string `json:"subject_type"`
			} `json:"subject"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &subjResp))
	require.Equal(t, subjBiz.ID, subjResp.Data.Subject.ID)
	require.Equal(t, "account", subjResp.Data.Subject.SubjectType)

	// Staff with billing.view can view subscription, but cannot create checkout (needs billing.manage_plan).
	w = doJSONReq(router, http.MethodGet, fmt.Sprintf("/api/v1/billing-subjects/%d/subscription", subjBiz.ID), staffID, bizWS, nil, &staffSess)
	require.Equal(t, http.StatusOK, w.Code)
	w = doJSONReq(router, http.MethodPost, fmt.Sprintf("/api/v1/billing-subjects/%d/checkout-intents", subjBiz.ID), staffID, bizWS, map[string]any{"plan_version_id": 1}, &staffSess)
	require.Equal(t, http.StatusForbidden, w.Code)

	// Owner can view via personal workspace too.
	w = doJSONReq(router, http.MethodGet, fmt.Sprintf("/api/v1/workspaces/%d/billing-subject", personalWS), ownerID, personalWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code)
}

func TestPooledMetersAndBusinessOwnedLimit(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)
	authSvc.SetInvitationSeatLimit(svc.InvitationSeatLimit)

	ownerID, ownerSess := createTestAuthUserWithSession(t, pool, authSvc, "Pool Owner", fmt.Sprintf("pool-owner-%d@example.com", suffix))
	biz1, ownerRoleID, _ := createBusinessWorkspaceWithOwner(t, pool, ownerID, "Pool Biz 1", fmt.Sprintf("pool-b1-%d", suffix))
	var persWS int64
	require.NoError(t, pool.QueryRow(ctx, `
		INSERT INTO workspaces (kind, name, slug, base_currency, owner_user_id)
		VALUES ('personal', 'Pool Personal', $1, 'NGN', $2) RETURNING id`, fmt.Sprintf("pool-p-%d", suffix), ownerID).Scan(&persWS))
	_, err = pool.Exec(ctx, `INSERT INTO memberships (workspace_id, user_id, role_id, is_owner, status) VALUES ($1, $2, $3, true, 'active')`, persWS, ownerID, ownerRoleID)
	require.NoError(t, err)

	var biz2Created int64
	t.Cleanup(func() {
		for _, ws := range []int64{biz1, persWS, biz2Created} {
			if ws <= 0 {
				continue
			}
			_, _ = pool.Exec(ctx, `DELETE FROM money_transactions WHERE workspace_id = $1`, ws)
			_, _ = pool.Exec(ctx, `DELETE FROM money_accounts WHERE workspace_id = $1`, ws)
			_, _ = pool.Exec(ctx, `DELETE FROM invitations WHERE workspace_id = $1`, ws)
			_, _ = pool.Exec(ctx, `DELETE FROM memberships WHERE workspace_id = $1`, ws)
			_, _ = pool.Exec(ctx, `DELETE FROM roles WHERE workspace_id = $1`, ws)
			_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, ws)
		}
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id = $1`, ownerID)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ownerID)
	})

	// Put owner on Business tier: 1 business max, 3 staff seats, 5000 records/mo.
	subjID := setWorkspacePlan(t, pool, svc, biz1, "account_business_monthly")
	router := newFullAccountRouter(pool, svc, authSvc)

	// 1. Creating a 2nd business on Business tier -> 409 PLAN_LIMIT_REACHED.
	w := doJSONReq(router, http.MethodPost, "/api/v1/workspaces", ownerID, biz1, map[string]any{"name": "Second Biz"}, &ownerSess)
	require.Equal(t, http.StatusConflict, w.Code)
	require.Contains(t, w.Body.String(), "PLAN_LIMIT_REACHED")

	// 2. Pooled confirmed records across personal + business add up.
	accP, err := svc.CreateAccount(ctx, persWS, finance.CreateAccountInput{Name: "Personal Cash", AccountType: "cash", Currency: "NGN"})
	require.NoError(t, err)
	accB, err := svc.CreateAccount(ctx, biz1, finance.CreateAccountInput{Name: "Biz Cash", AccountType: "cash", Currency: "NGN"})
	require.NoError(t, err)

	today := time.Now().UTC().Format("2006-01-02")
	_, err = svc.CreateTransaction(ctx, persWS, ownerID, finance.CreateTransactionInput{
		Direction: "money_out", Status: "posted", AmountMinor: 100000, EffectiveDate: today,
		MoneyAccountID: accP.ID, Purpose: "Personal lunch", IdempotencyKey: fmt.Sprintf("pool-rec-p-%d", suffix),
	})
	require.NoError(t, err)
	_, err = svc.CreateTransaction(ctx, biz1, ownerID, finance.CreateTransactionInput{
		Direction: "money_out", Status: "posted", AmountMinor: 200000, EffectiveDate: today,
		MoneyAccountID: accB.ID, Purpose: "Biz paper", IdempotencyKey: fmt.Sprintf("pool-rec-b-%d", suffix),
	})
	require.NoError(t, err)

	meters, err := svc.GetUsageSummaryForWorkspace(ctx, subjID, biz1)
	require.NoError(t, err)
	for _, m := range meters {
		if m.FeatureKey == finance.FeatRecordsConfirmedMonthly {
			require.Equal(t, int64(2), m.Consumed, "personal + business records must pool")
		}
	}

	// 3. Upgrade to Pro (3 businesses, 10 seats) -> creating 2nd business succeeds (201) and seats span both businesses!
	setWorkspacePlan(t, pool, svc, biz1, "pro_monthly")
	w = doJSONReq(router, http.MethodPost, "/api/v1/workspaces", ownerID, biz1, map[string]any{"name": "Second Biz"}, &ownerSess)
	require.Equal(t, http.StatusCreated, w.Code)
	var wsResp struct {
		Data struct {
			Workspace struct{ ID int64 } `json:"workspace"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &wsResp))
	biz2Created = wsResp.Data.Workspace.ID
	require.NotZero(t, biz2Created)

	// Send 1 invite in biz1 and 1 invite in biz2 -> pooled seat usage = 2.
	w = doJSONReq(router, http.MethodPost, fmt.Sprintf("/api/v1/workspaces/%d/invitations", biz1), ownerID, biz1, map[string]any{
		"email": fmt.Sprintf("seat1-%d@example.com", suffix), "role_code": "staff",
	}, &ownerSess)
	require.Equal(t, http.StatusCreated, w.Code)
	w = doJSONReq(router, http.MethodPost, fmt.Sprintf("/api/v1/workspaces/%d/invitations", biz2Created), ownerID, biz2Created, map[string]any{
		"email": fmt.Sprintf("seat2-%d@example.com", suffix), "role_code": "staff",
	}, &ownerSess)
	require.Equal(t, http.StatusCreated, w.Code)

	meters, err = svc.GetUsageSummaryForWorkspace(ctx, subjID, biz1)
	require.NoError(t, err)
	for _, m := range meters {
		if m.FeatureKey == finance.FeatBusinessStaffMax {
			require.Equal(t, int64(2), m.Consumed, "seats must pool across owner's businesses")
		}
		if m.FeatureKey == finance.FeatBusinessOwnedMax {
			require.Equal(t, int64(2), m.Consumed)
			require.Equal(t, int64(3), m.Limit)
		}
	}
}

func TestModulesFollowPlanAndPreserveReadsAfterDowngrade(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)

	ownerID, ownerSess := createTestAuthUserWithSession(t, pool, authSvc, "Mod Owner", fmt.Sprintf("mod-owner-%d@example.com", suffix))
	bizWS, _, _ := createBusinessWorkspaceWithOwner(t, pool, ownerID, "Mod Biz", fmt.Sprintf("mod-biz-%d", suffix))

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM workspace_modules WHERE workspace_id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id = $1`, ownerID)
		_, _ = pool.Exec(ctx, `DELETE FROM memberships WHERE workspace_id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ownerID)
	})

	router := newFullAccountRouter(pool, svc, authSvc)

	// 1. Start on Free tier: POS is locked (allowed=false, enabled=false).
	setWorkspacePlan(t, pool, svc, bizWS, "free")
	w := doJSONReq(router, http.MethodGet, "/api/v1/settings/modules", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code)
	var modResp struct {
		Data struct {
			Modules []struct {
				Key     string `json:"key"`
				Enabled bool   `json:"enabled"`
				Allowed bool   `json:"allowed"`
			} `json:"modules"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &modResp))
	for _, m := range modResp.Data.Modules {
		if m.Key == "pos" {
			require.False(t, m.Allowed)
			require.False(t, m.Enabled)
		}
		if m.Key == "quotations" || m.Key == "ai_capture" {
			require.True(t, m.Allowed)
		}
	}

	// 2. PUT /api/v1/settings/modules/pos with enabled=true -> 402 PLAN_FEATURE_LOCKED.
	w = doJSONReq(router, http.MethodPut, "/api/v1/settings/modules/pos", ownerID, bizWS, map[string]any{"enabled": true}, &ownerSess)
	require.Equal(t, http.StatusPaymentRequired, w.Code)
	require.Contains(t, w.Body.String(), "PLAN_FEATURE_LOCKED")
	require.Contains(t, w.Body.String(), "Upgrade to use Point of sale.")

	// 3. POST to a POS write endpoint on Free -> 402 PLAN_FEATURE_LOCKED.
	w = doJSONReq(router, http.MethodPost, "/api/v1/pos/sessions/open", ownerID, bizWS, map[string]any{"opening_float_minor": 0}, &ownerSess)
	require.Equal(t, http.StatusPaymentRequired, w.Code)
	require.Contains(t, w.Body.String(), "PLAN_FEATURE_LOCKED")

	// 4. Upgrade to Business -> POS allowed; downgrade back to Free -> GET POS reads STILL work (200), writes blocked (402).
	setWorkspacePlan(t, pool, svc, bizWS, "account_business_monthly")
	w = doJSONReq(router, http.MethodPut, "/api/v1/settings/modules/pos", ownerID, bizWS, map[string]any{"enabled": true}, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code)

	setWorkspacePlan(t, pool, svc, bizWS, "free")
	w = doJSONReq(router, http.MethodGet, "/api/v1/pos/catalogue", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code, "existing POS data must remain readable after downgrade")
	w = doJSONReq(router, http.MethodPost, "/api/v1/pos/sales", ownerID, bizWS, map[string]any{}, &ownerSess)
	require.Equal(t, http.StatusPaymentRequired, w.Code)
}

func TestAccountMigrationMergesLegacySubscriptionsAndGrandfathersPrice(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	var ownerID, persWS, bizWS int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO users (display_name) VALUES ($1) RETURNING id`, fmt.Sprintf("mig-owner-%d", suffix)).Scan(&ownerID))
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO workspaces (kind, name, slug, base_currency, owner_user_id) VALUES ('personal', 'Mig Pers', $1, 'NGN', $2) RETURNING id`, fmt.Sprintf("mig-p-%d", suffix), ownerID).Scan(&persWS))
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO workspaces (kind, name, slug, base_currency, owner_user_id) VALUES ('business', 'Mig Biz', $1, 'NGN', $2) RETURNING id`, fmt.Sprintf("mig-b-%d", suffix), ownerID).Scan(&bizWS))

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM audit_events WHERE actor_user_id = $1`, ownerID)
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id = $1`, ownerID)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id IN ($1, $2)`, persWS, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ownerID)
	})

	// Seed legacy personal_plus_monthly (paid_through = +10d) and business_growth_monthly (paid_through = +40d, ₦12,000).
	var persSubjID, bizSubjID, ppID, bgID int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM plan_versions WHERE plan_code = 'personal_plus_monthly' AND version = 1`).Scan(&ppID))
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM plan_versions WHERE plan_code = 'business_growth_monthly' AND version = 1`).Scan(&bgID))
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO billing_subjects (subject_type, workspace_id, owner_user_id, billing_name) VALUES ('personal', $1, $2, 'Mig Pers') RETURNING id`, persWS, ownerID).Scan(&persSubjID))
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO billing_subjects (subject_type, workspace_id, owner_user_id, billing_name) VALUES ('business', $1, $2, 'Mig Biz') RETURNING id`, bizWS, ownerID).Scan(&bizSubjID))

	t10 := time.Now().UTC().AddDate(0, 0, 10).Truncate(time.Second)
	t40 := time.Now().UTC().AddDate(0, 0, 40).Truncate(time.Second)
	_, err := pool.Exec(ctx, `INSERT INTO subscriptions (billing_subject_id, plan_version_id, state, billing_interval, paid_through_at, state_reason) VALUES ($1, $2, 'active', 'monthly', $3, 'checkout_verified')`, persSubjID, ppID, t10)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `INSERT INTO subscriptions (billing_subject_id, plan_version_id, state, billing_interval, paid_through_at, state_reason) VALUES ($1, $2, 'active', 'monthly', $3, 'checkout_verified')`, bizSubjID, bgID, t40)
	require.NoError(t, err)

	// Run the exact migration 000119 backfill + merge logic for this owner.
	_, err = pool.Exec(ctx, `
		INSERT INTO billing_subjects (subject_type, workspace_id, owner_user_id, billing_name, billing_email)
		VALUES ('account', NULL, $1, 'Mig Owner', '')
		ON CONFLICT DO NOTHING`, ownerID)
	require.NoError(t, err)

	_, err = pool.Exec(ctx, `
		DO $$
		DECLARE
			acc RECORD;
			winner RECORD;
			max_paid TIMESTAMPTZ;
			target_pv_id BIGINT;
			merged_codes TEXT[];
			merged_ids BIGINT[];
		BEGIN
			SELECT bs.id AS account_subject_id, bs.owner_user_id INTO acc
			FROM billing_subjects bs WHERE bs.subject_type = 'account' AND bs.owner_user_id = `+fmt.Sprintf("%d", ownerID)+`;

			SELECT array_agg(pv.plan_code ORDER BY s.id), array_agg(bs.id ORDER BY s.id), MAX(s.paid_through_at)
			INTO merged_codes, merged_ids, max_paid
			FROM billing_subjects bs
			JOIN subscriptions s ON s.billing_subject_id = bs.id
			JOIN plan_versions pv ON pv.id = s.plan_version_id
			WHERE bs.owner_user_id = acc.owner_user_id AND bs.subject_type IN ('personal', 'business');

			SELECT s.state, s.billing_interval, pv.price_minor,
				CASE
					WHEN pv.tier_code = 'business_pro' OR pv.plan_code LIKE 'business_pro%' THEN 'pro'
					WHEN pv.tier_code IN ('business_growth', 'business_starter') OR pv.plan_code LIKE 'business_%' THEN 'business'
					WHEN pv.tier_code = 'personal_plus' OR pv.plan_code LIKE 'personal_plus%' THEN 'plus'
					ELSE 'free'
				END AS target_tier,
				CASE
					WHEN pv.tier_code = 'business_pro' OR pv.plan_code LIKE 'business_pro%' THEN 30
					WHEN pv.tier_code IN ('business_growth', 'business_starter') OR pv.plan_code LIKE 'business_%' THEN 20
					WHEN pv.tier_code = 'personal_plus' OR pv.plan_code LIKE 'personal_plus%' THEN 10
					ELSE 0
				END AS target_rank
			INTO winner
			FROM billing_subjects bs
			JOIN subscriptions s ON s.billing_subject_id = bs.id
			JOIN plan_versions pv ON pv.id = s.plan_version_id
			WHERE bs.owner_user_id = acc.owner_user_id AND bs.subject_type IN ('personal', 'business')
			ORDER BY target_rank DESC, s.paid_through_at DESC NULLS LAST, pv.price_minor DESC, s.id DESC
			LIMIT 1;

			SELECT id INTO target_pv_id FROM plan_versions
			WHERE subject_type = 'account' AND is_addon = false AND version = 1
			  AND tier_code = winner.target_tier AND billing_interval = winner.billing_interval LIMIT 1;

			INSERT INTO subscriptions (billing_subject_id, plan_version_id, state, billing_interval, paid_through_at, state_reason, grandfathered_price_minor)
			VALUES (acc.account_subject_id, target_pv_id, winner.state, winner.billing_interval, max_paid, 'account_migration_merged', winner.price_minor);

			INSERT INTO audit_events (workspace_id, actor_user_id, event_type, subject_type, subject_id, metadata)
			VALUES (`+fmt.Sprintf("%d", bizWS)+`, acc.owner_user_id, 'account_billing_migration_merged', 'billing_subject', acc.account_subject_id::text,
				jsonb_build_object('merged_legacy_subject_ids', merged_ids, 'merged_legacy_plan_codes', merged_codes, 'grandfathered_price_minor', winner.price_minor));
		END $$;`)
	require.NoError(t, err)

	// Verify result: 1 account subscription on business tier, grandfathered at 1,200,000 kobo, paid_through_at = t40.
	var gotTier, gotCode string
	var gotGrandfather int64
	var gotPaid time.Time
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT pv.tier_code, pv.plan_code, s.grandfathered_price_minor, s.paid_through_at
		FROM billing_subjects bs
		JOIN subscriptions s ON s.billing_subject_id = bs.id
		JOIN plan_versions pv ON pv.id = s.plan_version_id
		WHERE bs.subject_type = 'account' AND bs.owner_user_id = $1`, ownerID).
		Scan(&gotTier, &gotCode, &gotGrandfather, &gotPaid))
	require.Equal(t, "business", gotTier)
	require.Equal(t, "account_business_monthly", gotCode)
	require.Equal(t, int64(1200000), gotGrandfather)
	require.WithinDuration(t, t40, gotPaid, 2*time.Second)

	var auditCount int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM audit_events WHERE actor_user_id = $1 AND event_type = 'account_billing_migration_merged'`, ownerID).Scan(&auditCount))
	require.Equal(t, int64(1), auditCount)
}

func TestPaystackAdminSyncAndFullCheckoutUpgradeDowngradeCycle(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	stub := &stubRecurringPaystack{}
	const testAdminToken = "test-admin-ops-secret-token"
	svc := finance.NewService(pool, finance.WithPaymentProvider(stub), finance.WithAdminOpsToken(testAdminToken))
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)

	ownerID, ownerSess := createTestAuthUserWithSession(t, pool, authSvc, "PS Owner", fmt.Sprintf("ps-owner-%d@example.com", suffix))
	bizWS, _, _ := createBusinessWorkspaceWithOwner(t, pool, ownerID, "PS Biz", fmt.Sprintf("ps-biz-%d", suffix))

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM paystack_billing_plans`)
		_, _ = pool.Exec(ctx, `UPDATE commercial_mode_config SET mode = 'controlled_beta' WHERE id = 1`)
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id = $1`, ownerID)
		_, _ = pool.Exec(ctx, `DELETE FROM memberships WHERE workspace_id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ownerID)
	})

	_, err = svc.SetCommercialMode(ctx, "public_paid", ownerID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `DELETE FROM paystack_billing_plans`)
	require.NoError(t, err)

	router := newFullAccountRouter(pool, svc, authSvc)

	// 0. Regular workspace owner WITHOUT X-Admin-Ops-Token is rejected with 403 FORBIDDEN!
	w := doJSONReq(router, http.MethodGet, "/api/v1/admin/ops/billing/paystack-plans", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusForbidden, w.Code)

	doAdminReq := func(method, path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, nil)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Workspace-Id", fmt.Sprintf("%d", bizWS))
		req.Header.Set("X-Admin-Ops-Token", testAdminToken)
		req.AddCookie(&http.Cookie{Name: "rekordly_session", Value: ownerSess.Token})
		req.AddCookie(&http.Cookie{Name: "rekordly_csrf", Value: ownerSess.CSRFToken})
		req.Header.Set("X-CSRF-Token", ownerSess.CSRFToken)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}

	// 1. Admin GET lists all 12 unmapped paid recurring account plans.
	w = doAdminReq(http.MethodGet, "/api/v1/admin/ops/billing/paystack-plans")
	require.Equal(t, http.StatusOK, w.Code)
	var statusResp struct {
		Data struct {
			SyncedCount int `json:"synced_count"`
			Plans       []struct {
				PlanCode         string `json:"plan_code"`
				PaystackInterval string `json:"paystack_interval"`
				ProviderPlanCode string `json:"provider_plan_code"`
			} `json:"plans"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &statusResp))
	require.Len(t, statusResp.Data.Plans, 12)
	for _, p := range statusResp.Data.Plans {
		require.Empty(t, p.ProviderPlanCode)
	}

	// 2. Admin POST syncs all 12 paid recurring plans to Paystack.
	w = doAdminReq(http.MethodPost, "/api/v1/admin/ops/billing/sync-paystack-plans")
	require.Equal(t, http.StatusOK, w.Code)
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &statusResp))
	require.Equal(t, 12, statusResp.Data.SyncedCount)
	for _, p := range statusResp.Data.Plans {
		require.NotEmpty(t, p.ProviderPlanCode, "plan %s must have Paystack code", p.PlanCode)
	}

	// 3. GET /api/v1/plans now reports auto_renew_available = true for paid recurring account plans.
	w = doJSONReq(router, http.MethodGet, "/api/v1/plans", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code)
	var plansResp struct {
		Data []struct {
			ID                 int64  `json:"id"`
			PlanCode           string `json:"plan_code"`
			AutoRenewAvailable bool   `json:"auto_renew_available"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &plansResp))
	var bizMonthlyID, freeID int64
	for _, p := range plansResp.Data {
		if p.PlanCode == "account_business_monthly" {
			require.True(t, p.AutoRenewAvailable)
			bizMonthlyID = p.ID
		}
		if p.PlanCode == "free" {
			freeID = p.ID
		}
	}
	require.NotZero(t, bizMonthlyID)
	require.NotZero(t, freeID)

	// 4. Start on Free: POS write returns 402 PLAN_FEATURE_LOCKED with upgrade_url = "/plans".
	subj, _, err := svc.ResolveSubjectForWorkspace(ctx, bizWS)
	require.NoError(t, err)
	w = doJSONReq(router, http.MethodPost, "/api/v1/pos/sessions/open", ownerID, bizWS, map[string]any{"opening_float_minor": 0}, &ownerSess)
	require.Equal(t, http.StatusPaymentRequired, w.Code)
	require.Contains(t, w.Body.String(), `"upgrade_url":"/plans"`)

	// 5. Checkout Business Monthly -> verify -> subscription activates -> POS module allowed.
	intent, err := svc.CreateCheckoutIntent(ctx, subj.ID, ownerID, fmt.Sprintf("ps-chk-%d", suffix), finance.CreateCheckoutInput{
		PlanVersionID: bizMonthlyID,
	})
	require.NoError(t, err)
	require.Equal(t, int64(800000), intent.AmountMinor)

	_, err = svc.VerifyCheckoutIntent(ctx, intent.ID)
	require.NoError(t, err)

	allowed, err := svc.IsModuleAllowedByPlan(ctx, bizWS, "pos")
	require.NoError(t, err)
	require.True(t, allowed)

	// 6. Schedule downgrade back to Free -> succeeds and preserves paid period.
	_, err = svc.ChangePlan(ctx, subj.ID, ownerID, fmt.Sprintf("ps-down-%d", suffix), finance.ChangePlanInput{
		TargetPlanVersionID: freeID,
		AcceptDowngrade:     true,
	})
	require.NoError(t, err)
}
