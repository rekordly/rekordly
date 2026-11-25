package finance_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rekordly/rekordly-api/internal/auth"
	"github.com/rekordly/rekordly-api/internal/billing"
	"github.com/rekordly/rekordly-api/internal/db"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

type stubRecurringPaystack struct {
	createdPlans map[string]string
	intervals    map[string]string
	amounts      map[string]int64
	nextPayment  time.Time
}

func (s *stubRecurringPaystack) IsConfigured() bool { return true }

func (s *stubRecurringPaystack) InitializeCheckout(_ context.Context, req billing.InitializeCheckoutRequest) (billing.InitializeCheckoutResponse, error) {
	if s.amounts == nil {
		s.amounts = map[string]int64{}
	}
	s.amounts[req.Reference] = req.AmountMinor
	return billing.InitializeCheckoutResponse{
		AuthorizationURL: "https://paystack.test/pay/" + req.Reference,
		AccessCode:       "acc_" + req.Reference,
		Reference:        req.Reference,
	}, nil
}

func (s *stubRecurringPaystack) VerifyTransaction(_ context.Context, reference string) (billing.VerifyTransactionResponse, error) {
	return billing.VerifyTransactionResponse{
		Reference:   reference,
		Status:      "success",
		AmountMinor: s.amounts[reference],
		Currency:    "NGN",
		PaidAt:      time.Now().UTC(),
	}, nil
}

func (s *stubRecurringPaystack) RefundTransaction(_ context.Context, _ billing.RefundRequest) (billing.RefundResponse, error) {
	return billing.RefundResponse{RefundRef: "ref_1", Status: "processed"}, nil
}

func (s *stubRecurringPaystack) VerifyWebhookSignature(_ []byte, _ string) bool { return true }

func (s *stubRecurringPaystack) CreateRecurringPlan(_ context.Context, name, interval string, _ int64, _ string) (string, error) {
	if s.createdPlans == nil {
		s.createdPlans = map[string]string{}
	}
	if s.intervals == nil {
		s.intervals = map[string]string{}
	}
	psInterval, ok := billing.PaystackInterval(interval)
	if !ok {
		return "", fmt.Errorf("unsupported interval %q", interval)
	}
	code := fmt.Sprintf("PLN_%s_%d", psInterval, len(s.createdPlans)+1)
	s.createdPlans[name] = code
	s.intervals[name] = psInterval
	return code, nil
}

func (s *stubRecurringPaystack) SubscriptionNextPayment(_ context.Context, _ string) (time.Time, error) {
	return s.nextPayment, nil
}

func newTeamAndBillingRouter(pool *pgxpool.Pool, svc *finance.Service, authSvc *auth.Service) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	authMW := finance.AuthAndWorkspaceMiddleware(pool, authSvc)
	h := finance.NewHandler(svc, authMW)
	v1 := r.Group("/api/v1")
	protected := v1.Group("")
	protected.Use(authMW)
	h.RegisterWorkspaceOpsRoutes(protected)
	h.RegisterBlueprint13Routes(v1, protected)
	authHandler := auth.NewHandler(authSvc, nil, false)
	authHandler.RegisterRoutes(v1)
	return r
}

func doJSONReq(r http.Handler, method, path string, _ int64, workspaceID int64, body any, session *auth.SessionProof) *httptest.ResponseRecorder {
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if workspaceID > 0 {
		req.Header.Set("X-Workspace-Id", strconv.FormatInt(workspaceID, 10))
	}
	if session != nil {
		req.AddCookie(&http.Cookie{Name: "rekordly_session", Value: session.Token})
		req.AddCookie(&http.Cookie{Name: "rekordly_csrf", Value: session.CSRFToken})
		req.Header.Set("X-CSRF-Token", session.CSRFToken)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func createSessionForUser(t *testing.T, pool *pgxpool.Pool, userID int64) auth.SessionProof {
	t.Helper()
	ctx := context.Background()
	var fam [16]byte
	_, _ = rand.Read(fam[:])
	token := fmt.Sprintf("sess-%d-%d", userID, time.Now().UnixNano())
	csrf := fmt.Sprintf("csrf-%d-%d", userID, time.Now().UnixNano())
	tokSum := sha256.Sum256([]byte(token))
	csrfSum := sha256.Sum256([]byte(csrf))
	_, err := db.New(pool).CreateSession(ctx, db.CreateSessionParams{
		UserID:        userID,
		FamilyID:      pgtype.UUID{Bytes: fam, Valid: true},
		RefreshDigest: tokSum[:],
		CsrfDigest:    csrfSum[:],
		SessionKind:   "full",
		ExpiresAt:     pgtype.Timestamptz{Time: time.Now().Add(24 * time.Hour), Valid: true},
	})
	require.NoError(t, err)
	return auth.SessionProof{UserID: userID, Token: token, CSRFToken: csrf}
}

func createTestAuthUserWithSession(t *testing.T, pool *pgxpool.Pool, _ *auth.Service, name, email string) (int64, auth.SessionProof) {
	t.Helper()
	ctx := context.Background()
	var uid int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO users (display_name) VALUES ($1) RETURNING id`, name).Scan(&uid))
	require.NoError(t, pool.QueryRow(ctx, `
		INSERT INTO auth_identities (user_id, provider, normalized_identifier, display_identifier, verified_at, status)
		VALUES ($1, 'email', lower($2), $2, now(), 'active') RETURNING user_id`, uid, email).Scan(&uid))
	return uid, createSessionForUser(t, pool, uid)
}

func ensureSystemOwnerRole(t *testing.T, pool *pgxpool.Pool) int64 {
	t.Helper()
	ctx := context.Background()
	var id int64
	err := pool.QueryRow(ctx, `SELECT id FROM roles WHERE code = 'owner' AND is_system = true AND workspace_id IS NULL LIMIT 1`).Scan(&id)
	if err == nil {
		return id
	}
	require.NoError(t, pool.QueryRow(ctx, `
		INSERT INTO roles (workspace_id, code, name, is_system)
		VALUES (NULL, 'owner', 'Owner', true) RETURNING id`).Scan(&id))
	return id
}

func createBusinessWorkspaceWithOwner(t *testing.T, pool *pgxpool.Pool, ownerID int64, name, slug string) (int64, int64, int64) {
	t.Helper()
	ctx := context.Background()
	var wsID int64
	require.NoError(t, pool.QueryRow(ctx, `
		INSERT INTO workspaces (kind, name, slug, base_currency, owner_user_id)
		VALUES ('business', $1, $2, 'NGN', $3) RETURNING id`, name, slug, ownerID).Scan(&wsID))
	ownerRoleID := ensureSystemOwnerRole(t, pool)
	var ownerMemID int64
	require.NoError(t, pool.QueryRow(ctx, `
		INSERT INTO memberships (workspace_id, user_id, role_id, is_owner, status)
		VALUES ($1, $2, $3, true, 'active') RETURNING id`, wsID, ownerID, ownerRoleID).Scan(&ownerMemID))
	return wsID, ownerRoleID, ownerMemID
}

func setWorkspacePlan(t *testing.T, pool *pgxpool.Pool, svc *finance.Service, workspaceID int64, planCode string) int64 {
	t.Helper()
	ctx := context.Background()
	subj, sub, err := svc.ResolveSubjectForWorkspace(ctx, workspaceID)
	require.NoError(t, err)
	var pvID int64
	var interval string
	require.NoError(t, pool.QueryRow(ctx, `SELECT id, billing_interval FROM plan_versions WHERE plan_code = $1 AND version = 1`, planCode).Scan(&pvID, &interval))
	_, err = pool.Exec(ctx, `UPDATE subscriptions SET plan_version_id = $1, billing_interval = $2, state = 'active', state_reason = 'test_plan', paid_through_at = now() + interval '30 days' WHERE id = $3`, pvID, interval, sub.ID)
	require.NoError(t, err)
	return subj.ID
}

func TestPlansCataloguePeriodsAndUnlimited(t *testing.T) {
	pool, _, businessWS, ownerID, _ := createBlueprint13Env(t, "plans-cat")
	ctx := context.Background()
	ownerRoleID := ensureSystemOwnerRole(t, pool)
	_, err := pool.Exec(ctx, `INSERT INTO memberships (workspace_id, user_id, role_id, is_owner, status) VALUES ($1, $2, $3, true, 'active')`, businessWS, ownerID, ownerRoleID)
	require.NoError(t, err)

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)
	ownerSess := createSessionForUser(t, pool, ownerID)
	router := newTeamAndBillingRouter(pool, svc, authSvc)

	// 1. GET /api/v1/plans returns all 5 tiers across 4 periods with exact prices, limits, and features.
	w := doJSONReq(router, http.MethodGet, "/api/v1/plans", ownerID, businessWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code)

	var resp struct {
		Data []struct {
			PlanCode        string           `json:"plan_code"`
			DisplayName     string           `json:"display_name"`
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

	byCode := map[string]struct {
		price    int64
		tier     string
		rank     int32
		interval string
		popular  bool
		limits   map[string]int64
		features map[string]bool
	}{}
	for _, p := range resp.Data {
		priceInt, pErr := p.PriceMinor.Int64()
		require.NoError(t, pErr)
		byCode[p.PlanCode] = struct {
			price    int64
			tier     string
			rank     int32
			interval string
			popular  bool
			limits   map[string]int64
			features map[string]bool
		}{
			price: priceInt, tier: p.TierCode, rank: p.TierRank,
			interval: p.BillingInterval, popular: p.IsPopular,
			limits: p.Limits, features: p.Features,
		}
	}

	expected := map[string]struct {
		price    int64
		tier     string
		rank     int32
		interval string
		popular  bool
	}{
		"free":                         {0, "free", 0, "monthly", false},
		"personal_plus_monthly":        {150000, "personal_plus", 10, "monthly", false},
		"personal_plus_quarterly":      {427500, "personal_plus", 10, "quarterly", false},
		"personal_plus_half_yearly":    {810000, "personal_plus", 10, "half_yearly", false},
		"personal_plus_yearly":         {1440000, "personal_plus", 10, "yearly", false},
		"business_monthly":             {500000, "business_starter", 20, "monthly", false},
		"business_starter_quarterly":   {1425000, "business_starter", 20, "quarterly", false},
		"business_starter_half_yearly": {2700000, "business_starter", 20, "half_yearly", false},
		"business_yearly":              {4800000, "business_starter", 20, "yearly", false},
		"business_growth_monthly":      {1200000, "business_growth", 30, "monthly", true},
		"business_growth_quarterly":    {3420000, "business_growth", 30, "quarterly", true},
		"business_growth_half_yearly":  {6480000, "business_growth", 30, "half_yearly", true},
		"business_growth_yearly":       {11520000, "business_growth", 30, "yearly", true},
		"business_pro_monthly":         {2500000, "business_pro", 40, "monthly", false},
		"business_pro_quarterly":       {7125000, "business_pro", 40, "quarterly", false},
		"business_pro_half_yearly":     {13500000, "business_pro", 40, "half_yearly", false},
		"business_pro_yearly":          {24000000, "business_pro", 40, "yearly", false},
	}
	for code, exp := range expected {
		got, ok := byCode[code]
		require.True(t, ok, "missing plan_code %s", code)
		require.Equal(t, exp.price, got.price, "price mismatch for %s", code)
		require.Equal(t, exp.tier, got.tier, "tier mismatch for %s", code)
		require.Equal(t, exp.rank, got.rank, "rank mismatch for %s", code)
		require.Equal(t, exp.interval, got.interval, "interval mismatch for %s", code)
		require.Equal(t, exp.popular, got.popular, "is_popular mismatch for %s", code)
	}

	// Verify limits and features are exposed on business tiers.
	require.Equal(t, int64(2), byCode["business_monthly"].limits[string(finance.FeatBusinessStaffMax)])
	require.Equal(t, int64(5), byCode["business_growth_monthly"].limits[string(finance.FeatBusinessStaffMax)])
	require.Equal(t, int64(15), byCode["business_pro_monthly"].limits[string(finance.FeatBusinessStaffMax)])
	require.Equal(t, int64(-1), byCode["business_pro_monthly"].limits[string(finance.FeatRecordsConfirmedMonthly)])
	require.Equal(t, int64(1), byCode["business_growth_monthly"].limits["business.custom_domain.active.max"])
	require.Equal(t, int64(3), byCode["business_pro_monthly"].limits["business.custom_domain.active.max"])
	require.Equal(t, int64(3), byCode["business_pro_monthly"].limits["business.owned.max"])
	require.True(t, byCode["business_growth_monthly"].features[string(finance.FeatBusinessInventory)])
	require.True(t, byCode["business_pro_monthly"].features[string(finance.FeatBusinessStorefront)])

	// 2. -1 unlimited passes CheckFeature and ReserveUsage.
	_ = setWorkspacePlan(t, pool, svc, businessWS, "business_pro_monthly")
	dec, err := svc.CheckFeature(ctx, businessWS, finance.FeatRecordsConfirmedMonthly, 999999)
	require.NoError(t, err)
	require.True(t, dec.Allowed)
	require.Equal(t, "-1", dec.Limit)

	res, _, err := svc.ReserveUsage(ctx, businessWS, finance.FeatRecordsConfirmedMonthly, "unlim-req-1", "test-unlim", 50000)
	require.NoError(t, err)
	require.NotZero(t, res.ID)
}

func TestCheckoutRenewalIntervalsAndPaystackSync(t *testing.T) {
	pool, _, businessWS, ownerID, _ := createBlueprint13Env(t, "chk-int")
	ctx := context.Background()

	stub := &stubRecurringPaystack{}
	svc := finance.NewService(pool, finance.WithPaymentProvider(stub))
	_, err := svc.SetCommercialMode(ctx, "public_paid", ownerID)
	require.NoError(t, err)

	subj, _, err := svc.ResolveSubjectForWorkspace(ctx, businessWS)
	require.NoError(t, err)

	// Checkout quarterly -> paid_through_at = +3 months.
	var qPlanID, hPlanID int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM plan_versions WHERE plan_code = 'business_growth_quarterly' AND version = 1`).Scan(&qPlanID))
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM plan_versions WHERE plan_code = 'business_growth_half_yearly' AND version = 1`).Scan(&hPlanID))

	beforeQ := time.Now().UTC()
	qIntent, err := svc.CreateCheckoutIntent(ctx, subj.ID, ownerID, "idemp-q-1", finance.CreateCheckoutInput{PlanVersionID: qPlanID})
	require.NoError(t, err)
	_, err = svc.VerifyCheckoutIntent(ctx, qIntent.ID)
	require.NoError(t, err)

	_, subQ, err := svc.ResolveSubjectForWorkspace(ctx, businessWS)
	require.NoError(t, err)
	require.Equal(t, "quarterly", subQ.BillingInterval)
	require.True(t, subQ.PaidThroughAt.Valid)
	expectedQ := beforeQ.AddDate(0, 3, 0)
	require.WithinDuration(t, expectedQ, subQ.PaidThroughAt.Time, 5*time.Minute)

	// Checkout half_yearly -> paid_through_at = +6 months.
	beforeH := time.Now().UTC()
	hIntent, err := svc.CreateCheckoutIntent(ctx, subj.ID, ownerID, "idemp-h-1", finance.CreateCheckoutInput{PlanVersionID: hPlanID})
	require.NoError(t, err)
	_, err = svc.VerifyCheckoutIntent(ctx, hIntent.ID)
	require.NoError(t, err)

	_, subH, err := svc.ResolveSubjectForWorkspace(ctx, businessWS)
	require.NoError(t, err)
	require.Equal(t, "half_yearly", subH.BillingInterval)
	require.True(t, subH.PaidThroughAt.Valid)
	expectedH := beforeH.AddDate(0, 6, 0)
	require.WithinDuration(t, expectedH, subH.PaidThroughAt.Time, 5*time.Minute)

	// SyncPaystackRecurringPlans creates Paystack plans for every unmapped paid recurring plan version.
	_, err = pool.Exec(ctx, `DELETE FROM paystack_billing_plans`)
	require.NoError(t, err)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM paystack_billing_plans`)
	})
	synced, err := svc.SyncPaystackRecurringPlans(ctx)
	require.NoError(t, err)
	require.GreaterOrEqual(t, synced, 16)
	require.Equal(t, "biannually", stub.intervals["Business Growth (6 months)"])
	require.Equal(t, "quarterly", stub.intervals["Business Growth (Quarterly)"])
	require.Equal(t, "annually", stub.intervals["Business Growth (Yearly)"])
	require.Equal(t, "monthly", stub.intervals["Business Growth (Monthly)"])

	// Re-running sync is idempotent (0 new plans).
	syncedAgain, err := svc.SyncPaystackRecurringPlans(ctx)
	require.NoError(t, err)
	require.Equal(t, 0, syncedAgain)
}

func TestCustomRolesMembersSeatsStaffLinkAndExistingUser(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)
	authSvc.SetInvitationSeatLimit(svc.InvitationSeatLimit)

	ownerID, ownerSess := createTestAuthUserWithSession(t, pool, authSvc, "Biz Owner", fmt.Sprintf("owner-%d@example.com", suffix))
	staffUser1, staff1Sess := createTestAuthUserWithSession(t, pool, authSvc, "Staff One", fmt.Sprintf("staff1-%d@example.com", suffix))
	staffUser2, staff2Sess := createTestAuthUserWithSession(t, pool, authSvc, "Staff Two", fmt.Sprintf("staff2-%d@example.com", suffix))
	staffUser3, _ := createTestAuthUserWithSession(t, pool, authSvc, "Staff Three", fmt.Sprintf("staff3-%d@example.com", suffix))
	wrongUser, wrongSess := createTestAuthUserWithSession(t, pool, authSvc, "Wrong User", fmt.Sprintf("wrong-%d@example.com", suffix))

	bizWS, ownerRoleID, ownerMemID := createBusinessWorkspaceWithOwner(t, pool, ownerID, "Main Biz", fmt.Sprintf("main-biz-%d", suffix))

	// Give staffUser1 their own Personal and Business workspaces to test existing-user multi-workspace isolation.
	var staff1PersonalWS, staff1BizWS int64
	require.NoError(t, pool.QueryRow(ctx, `
		INSERT INTO workspaces (kind, name, slug, base_currency, owner_user_id)
		VALUES ('personal', 'Staff1 Personal', $1, 'NGN', $2) RETURNING id`, fmt.Sprintf("s1-pers-%d", suffix), staffUser1).Scan(&staff1PersonalWS))
	_, err = pool.Exec(ctx, `
		INSERT INTO memberships (workspace_id, user_id, role_id, is_owner, status)
		VALUES ($1, $2, $3, true, 'active')`, staff1PersonalWS, staffUser1, ownerRoleID)
	require.NoError(t, err)
	staff1BizWS, _, _ = createBusinessWorkspaceWithOwner(t, pool, staffUser1, "Staff1 Own Biz", fmt.Sprintf("s1-biz-%d", suffix))

	t.Cleanup(func() {
		for _, wsID := range []int64{bizWS, staff1PersonalWS, staff1BizWS} {
			_, _ = pool.Exec(ctx, `DELETE FROM audit_events WHERE workspace_id = $1`, wsID)
			_, _ = pool.Exec(ctx, `DELETE FROM invitations WHERE workspace_id = $1`, wsID)
			_, _ = pool.Exec(ctx, `DELETE FROM staff_members WHERE workspace_id = $1`, wsID)
			_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE workspace_id = $1`, wsID)
			_, _ = pool.Exec(ctx, `DELETE FROM money_accounts WHERE workspace_id = $1`, wsID)
			_, _ = pool.Exec(ctx, `DELETE FROM memberships WHERE workspace_id = $1`, wsID)
			_, _ = pool.Exec(ctx, `DELETE FROM roles WHERE workspace_id = $1`, wsID)
			_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, wsID)
		}
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id IN ($1, $2, $3, $4, $5)`, ownerID, staffUser1, staffUser2, staffUser3, wrongUser)
	})

	router := newTeamAndBillingRouter(pool, svc, authSvc)

	// Put Main Biz on Business Starter (staff seat limit = 2).
	subjID := setWorkspacePlan(t, pool, svc, bizWS, "business_monthly")

	// ── PART 2: Custom Roles CRUD ──────────────────────────────────────────────
	w := doJSONReq(router, http.MethodPost, "/api/v1/settings/team/roles", ownerID, bizWS, map[string]any{
		"name": "Bad Role", "permissions": []string{"*"},
	}, &ownerSess)
	require.Equal(t, http.StatusUnprocessableEntity, w.Code)

	w = doJSONReq(router, http.MethodPost, "/api/v1/settings/team/roles", ownerID, bizWS, map[string]any{
		"name": "Bad Role 2", "permissions": []string{"not.a.real.permission"},
	}, &ownerSess)
	require.Equal(t, http.StatusUnprocessableEntity, w.Code)

	w = doJSONReq(router, http.MethodPost, "/api/v1/settings/team/roles", ownerID, bizWS, map[string]any{
		"name":        "Cashier Lead",
		"description": "Handles front-desk sales",
		"permissions": []string{"sales.create", "sales.view"},
	}, &ownerSess)
	require.Equal(t, http.StatusCreated, w.Code)
	var createdRole struct {
		Data struct {
			Role struct {
				ID          int64    `json:"id"`
				Code        string   `json:"code"`
				Name        string   `json:"name"`
				Description string   `json:"description"`
				IsSystem    bool     `json:"is_system"`
				Permissions []string `json:"permissions"`
			} `json:"role"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &createdRole))
	customRoleID := createdRole.Data.Role.ID
	require.NotZero(t, customRoleID)
	require.Equal(t, "cashier_lead", createdRole.Data.Role.Code)
	require.False(t, createdRole.Data.Role.IsSystem)

	// Duplicate name returns 409.
	w = doJSONReq(router, http.MethodPost, "/api/v1/settings/team/roles", ownerID, bizWS, map[string]any{
		"name": "Cashier Lead", "permissions": []string{"sales.view"},
	}, &ownerSess)
	require.Equal(t, http.StatusConflict, w.Code)

	// Rename custom role (200).
	w = doJSONReq(router, http.MethodPatch, fmt.Sprintf("/api/v1/settings/team/roles/%d", customRoleID), ownerID, bizWS, map[string]any{
		"name": "Front Desk Lead", "description": "Updated desc",
	}, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code)

	// Rename system role fails with 422.
	w = doJSONReq(router, http.MethodPatch, fmt.Sprintf("/api/v1/settings/team/roles/%d", ownerRoleID), ownerID, bizWS, map[string]any{
		"name": "Super Owner",
	}, &ownerSess)
	require.Equal(t, http.StatusUnprocessableEntity, w.Code)

	// Permissions update rejects owner role & unknown codes.
	w = doJSONReq(router, http.MethodPatch, fmt.Sprintf("/api/v1/settings/team/roles/%d/permissions", ownerRoleID), ownerID, bizWS, map[string]any{
		"permissions": []string{"sales.view"},
	}, &ownerSess)
	require.Equal(t, http.StatusForbidden, w.Code)

	w = doJSONReq(router, http.MethodPatch, fmt.Sprintf("/api/v1/settings/team/roles/%d/permissions", customRoleID), ownerID, bizWS, map[string]any{
		"permissions": []string{"*"},
	}, &ownerSess)
	require.Equal(t, http.StatusUnprocessableEntity, w.Code)

	w = doJSONReq(router, http.MethodPatch, fmt.Sprintf("/api/v1/settings/team/roles/%d/permissions", customRoleID), ownerID, bizWS, map[string]any{
		"permissions": []string{"sales.view", "settings.manage"},
	}, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code)

	// Create a second custom role for switching later.
	w = doJSONReq(router, http.MethodPost, "/api/v1/settings/team/roles", ownerID, bizWS, map[string]any{
		"name": "View Only", "permissions": []string{"sales.view"},
	}, &ownerSess)
	require.Equal(t, http.StatusCreated, w.Code)
	var viewOnlyResp struct {
		Data struct {
			Role struct {
				ID   int64  `json:"id"`
				Code string `json:"code"`
			} `json:"role"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &viewOnlyResp))
	viewOnlyRoleID := viewOnlyResp.Data.Role.ID

	// ── PART 4 & PART 3: Payroll Staff (doesn't count as seat), Staff Link, Invites & Seats ──
	var linkedStaffID int64
	for i := 1; i <= 3; i++ {
		var sid int64
		require.NoError(t, pool.QueryRow(ctx, `
			INSERT INTO staff_members (workspace_id, full_name, role, email, pay_type, base_pay_minor, currency, status)
			VALUES ($1, $2, 'Cashier', $3, 'monthly', 15000000, 'NGN', 'active') RETURNING id`,
			bizWS, fmt.Sprintf("Payroll Staff %d", i), fmt.Sprintf("payroll%d-%d@example.com", i, suffix)).Scan(&sid))
		if i == 1 {
			linkedStaffID = sid
		}
	}

	// Usage shows 0 seats consumed out of 2 (owner + 3 payroll staff don't count).
	w = doJSONReq(router, http.MethodGet, fmt.Sprintf("/api/v1/billing-subjects/%d/usage", subjID), ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code)
	var usageResp struct {
		Data []struct {
			FeatureKey string `json:"feature_key"`
			Consumed   int64  `json:"consumed"`
			Limit      int64  `json:"limit"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &usageResp))
	foundSeatUsage := false
	for _, u := range usageResp.Data {
		if u.FeatureKey == string(finance.FeatBusinessStaffMax) {
			foundSeatUsage = true
			require.Equal(t, int64(0), u.Consumed)
			require.Equal(t, int64(2), u.Limit)
		}
	}
	require.True(t, foundSeatUsage)

	// Invalid staff_member_id rejected with 422.
	w = doJSONReq(router, http.MethodPost, fmt.Sprintf("/api/v1/workspaces/%d/invitations", bizWS), ownerID, bizWS, map[string]any{
		"email":           fmt.Sprintf("staff1-%d@example.com", suffix),
		"role_code":       "front_desk_lead",
		"staff_member_id": 999999999,
	}, &ownerSess)
	require.Equal(t, http.StatusUnprocessableEntity, w.Code)

	// Invite 1 (staffUser1, linked to linkedStaffID) -> 201.
	w = doJSONReq(router, http.MethodPost, fmt.Sprintf("/api/v1/workspaces/%d/invitations", bizWS), ownerID, bizWS, map[string]any{
		"email":           fmt.Sprintf("staff1-%d@example.com", suffix),
		"role_code":       "front_desk_lead",
		"staff_member_id": linkedStaffID,
	}, &ownerSess)
	require.Equal(t, http.StatusCreated, w.Code)
	var inv1Resp struct {
		Data struct {
			ID    int64  `json:"id"`
			Token string `json:"token"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &inv1Resp))
	require.NotEmpty(t, inv1Resp.Data.Token)

	// Role in use by pending invitation cannot be deleted -> 409.
	w = doJSONReq(router, http.MethodDelete, fmt.Sprintf("/api/v1/settings/team/roles/%d", customRoleID), ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusConflict, w.Code)

	// Invite 2 (staffUser2) -> 201 (fills 2nd seat).
	w = doJSONReq(router, http.MethodPost, fmt.Sprintf("/api/v1/workspaces/%d/invitations", bizWS), ownerID, bizWS, map[string]any{
		"email":     fmt.Sprintf("staff2-%d@example.com", suffix),
		"role_code": "view_only",
	}, &ownerSess)
	require.Equal(t, http.StatusCreated, w.Code)
	var inv2Resp struct {
		Data struct {
			ID    int64  `json:"id"`
			Token string `json:"token"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &inv2Resp))
	require.NotEmpty(t, inv2Resp.Data.Token)

	// Invite 3 (staffUser3) -> 409 SEAT_LIMIT_REACHED with exact message!
	w = doJSONReq(router, http.MethodPost, fmt.Sprintf("/api/v1/workspaces/%d/invitations", bizWS), ownerID, bizWS, map[string]any{
		"email":     fmt.Sprintf("staff3-%d@example.com", suffix),
		"role_code": "view_only",
	}, &ownerSess)
	require.Equal(t, http.StatusConflict, w.Code)
	require.Contains(t, w.Body.String(), "SEAT_LIMIT_REACHED")
	require.Contains(t, w.Body.String(), "All 2 login seats are in use. Add seats or remove a member.")

	// Wrong signed-in user cannot accept staffUser1's invite.
	w = doJSONReq(router, http.MethodPost, fmt.Sprintf("/api/v1/invitations/%s/accept", inv1Resp.Data.Token), wrongUser, 0, nil, &wrongSess)
	require.NotEqual(t, http.StatusOK, w.Code)

	// StaffUser1 (existing user with Personal + Business A) accepts invite -> gets 3rd workspace + staff link!
	w = doJSONReq(router, http.MethodPost, fmt.Sprintf("/api/v1/invitations/%s/accept", inv1Resp.Data.Token), staffUser1, 0, nil, &staff1Sess)
	require.Equal(t, http.StatusOK, w.Code)

	var mem1ID int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM memberships WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'`, bizWS, staffUser1).Scan(&mem1ID))

	// Verify staffUser1 now has 3 active workspaces and own workspaces untouched/isolated.
	var wsCount int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM memberships WHERE user_id = $1 AND status = 'active'`, staffUser1).Scan(&wsCount))
	require.Equal(t, int64(3), wsCount)
	var ownerInStaff1 int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM memberships WHERE user_id = $1 AND workspace_id IN ($2, $3)`, ownerID, staff1PersonalWS, staff1BizWS).Scan(&ownerInStaff1))
	require.Equal(t, int64(0), ownerInStaff1)

	// Verify staff_members.membership_id is linked & returned by GET /api/v1/settings/team.
	var linkedMemID int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT membership_id FROM staff_members WHERE id = $1`, linkedStaffID).Scan(&linkedMemID))
	require.Equal(t, mem1ID, linkedMemID)

	w = doJSONReq(router, http.MethodGet, "/api/v1/settings/team", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code)
	var teamResp struct {
		Data struct {
			Members []struct {
				ID            int64  `json:"id"`
				Email         string `json:"email"`
				StaffMemberID *int64 `json:"staff_member_id"`
			} `json:"members"`
			Roles []struct {
				ID          int64  `json:"id"`
				Description string `json:"description"`
				MemberCount int64  `json:"member_count"`
			} `json:"roles"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &teamResp))
	foundLinked := false
	for _, m := range teamResp.Data.Members {
		if m.ID == mem1ID {
			foundLinked = true
			require.Equal(t, fmt.Sprintf("staff1-%d@example.com", suffix), m.Email)
			require.NotNil(t, m.StaffMemberID)
			require.Equal(t, linkedStaffID, *m.StaffMemberID)
		}
	}
	require.True(t, foundLinked)

	// StaffUser2 accepts invite 2 -> both seats now active.
	w = doJSONReq(router, http.MethodPost, fmt.Sprintf("/api/v1/invitations/%s/accept", inv2Resp.Data.Token), staffUser2, 0, nil, &staff2Sess)
	require.Equal(t, http.StatusOK, w.Code)
	var mem2ID int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM memberships WHERE workspace_id = $1 AND user_id = $2 AND status = 'active'`, bizWS, staffUser2).Scan(&mem2ID))

	// Role in use by active member cannot be deleted -> 409.
	w = doJSONReq(router, http.MethodDelete, fmt.Sprintf("/api/v1/settings/team/roles/%d", customRoleID), ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusConflict, w.Code)

	// ── PART 3: Change Member Role (immediate effect) & Remove Member ─────────
	w = doJSONReq(router, http.MethodPatch, fmt.Sprintf("/api/v1/settings/team/members/%d/role", ownerMemID), ownerID, bizWS, map[string]any{
		"role_id": viewOnlyRoleID,
	}, &ownerSess)
	require.Equal(t, http.StatusUnprocessableEntity, w.Code)

	w = doJSONReq(router, http.MethodPatch, fmt.Sprintf("/api/v1/settings/team/members/%d/role", mem1ID), ownerID, bizWS, map[string]any{
		"role_id": viewOnlyRoleID,
	}, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code)

	// Next request by staffUser1 immediately sees new role (no settings.manage -> 403).
	w = doJSONReq(router, http.MethodPost, "/api/v1/settings/team/roles", staffUser1, bizWS, map[string]any{
		"name": "Should Fail", "permissions": []string{"sales.view"},
	}, &staff1Sess)
	require.Equal(t, http.StatusForbidden, w.Code)

	// Now customRoleID has 0 active members and 0 pending invites -> DELETE succeeds (204)!
	w = doJSONReq(router, http.MethodDelete, fmt.Sprintf("/api/v1/settings/team/roles/%d", customRoleID), ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusNoContent, w.Code)

	// Cannot remove owner -> 422.
	w = doJSONReq(router, http.MethodDelete, fmt.Sprintf("/api/v1/settings/team/members/%d", ownerMemID), ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusUnprocessableEntity, w.Code)

	// Remove staffUser2 -> 204.
	w = doJSONReq(router, http.MethodDelete, fmt.Sprintf("/api/v1/settings/team/members/%d", mem2ID), ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusNoContent, w.Code)

	// Removed member's next request is immediately denied (403).
	w = doJSONReq(router, http.MethodGet, "/api/v1/settings/team", staffUser2, bizWS, nil, &staff2Sess)
	require.Equal(t, http.StatusForbidden, w.Code)

	// Removing staffUser2 freed 1 seat -> inviting staffUser3 now succeeds (201)!
	w = doJSONReq(router, http.MethodPost, fmt.Sprintf("/api/v1/workspaces/%d/invitations", bizWS), ownerID, bizWS, map[string]any{
		"email":     fmt.Sprintf("staff3-%d@example.com", suffix),
		"role_code": "view_only",
	}, &ownerSess)
	require.Equal(t, http.StatusCreated, w.Code)

	// Adding an addon_staff instance raises seat limit from 2 to 3.
	var addonStaffID int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM plan_versions WHERE plan_code = 'addon_staff' AND is_addon = true LIMIT 1`).Scan(&addonStaffID))
	_, err = pool.Exec(ctx, `
		INSERT INTO add_on_instances (billing_subject_id, addon_plan_version_id, quantity, is_recurring, state, idempotency_key)
		VALUES ($1, $2, 1, true, 'active', $3)`, subjID, addonStaffID, fmt.Sprintf("addon-staff-%d", suffix))
	require.NoError(t, err)

	w = doJSONReq(router, http.MethodGet, fmt.Sprintf("/api/v1/billing-subjects/%d/usage", subjID), ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code)
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &usageResp))
	for _, u := range usageResp.Data {
		if u.FeatureKey == string(finance.FeatBusinessStaffMax) {
			require.Equal(t, int64(2), u.Consumed) // mem1 active + staff3 pending
			require.Equal(t, int64(3), u.Limit)    // 2 base + 1 addon_staff
		}
	}

	// Verify audit_events were recorded for role & member actions.
	var auditCount int64
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM audit_events
		WHERE workspace_id = $1 AND event_type IN ('role_created','role_updated','role_permissions_updated','role_deleted','member_role_changed','member_removed')`,
		bizWS).Scan(&auditCount))
	require.GreaterOrEqual(t, auditCount, int64(6))

	// Verify payroll staff_members row is still intact.
	var staffStillThere int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM staff_members WHERE workspace_id = $1`, bizWS).Scan(&staffStillThere))
	require.Equal(t, int64(3), staffStillThere)
}
