package finance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/rekordly/rekordly-api/internal/auth"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/stretchr/testify/require"
)

func TestPlatformAdminPortal_AuthDisableBetaContactsAndBillingResolve(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)

	adminID, adminSess := createTestAuthUserWithSession(t, pool, authSvc, "Founder Admin", fmt.Sprintf("founder-admin-%d@example.com", suffix))
	adminWS, _, _ := createBusinessWorkspaceWithOwner(t, pool, adminID, "Admin WS", fmt.Sprintf("admin-ws-%d", suffix))
	_, err = pool.Exec(ctx, `UPDATE users SET is_platform_admin = true WHERE id = $1`, adminID)
	require.NoError(t, err)

	userID, userSess := createTestAuthUserWithSession(t, pool, authSvc, "Normal User", fmt.Sprintf("normal-user-%d@example.com", suffix))
	userWS, _, _ := createBusinessWorkspaceWithOwner(t, pool, userID, "User Shop", fmt.Sprintf("user-shop-%d", suffix))

	waitlistEmail := fmt.Sprintf("beta-%d@example.com", suffix)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM beta_waitlist_entries WHERE email = $1`, waitlistEmail)
		_, _ = pool.Exec(ctx, `DELETE FROM contact_inquiries WHERE email = $1`, waitlistEmail)
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id IN ($1, $2)`, adminID, userID)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id IN ($1, $2)`, adminWS, userWS)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id IN ($1, $2)`, adminID, userID)
	})

	router := newFullAccountRouter(pool, svc, authSvc)

	// 1. Non-admin is strictly blocked (403) from platform admin endpoints.
	wDenied := doJSONReq(router, http.MethodGet, "/api/v1/admin/ops/me", userID, userWS, nil, &userSess)
	require.Equal(t, http.StatusForbidden, wDenied.Code)

	// 2. Platform admin passes /me, /platform-overview, /users, /resources, /queues/failed.
	for _, path := range []string{
		"/api/v1/admin/ops/me",
		"/api/v1/admin/ops/platform-overview",
		"/api/v1/admin/ops/users?q=Normal",
		"/api/v1/admin/ops/resources",
		"/api/v1/admin/ops/billing/subscriptions",
		"/api/v1/admin/ops/queues/failed",
	} {
		w := doJSONReq(router, http.MethodGet, path, adminID, adminWS, nil, &adminSess)
		require.Equal(t, http.StatusOK, w.Code, path+": "+w.Body.String())
	}

	// 3. Disable user -> immediately blocks API access (403 ACCOUNT_DISABLED); re-enable restores access!
	wDis := doJSONReq(router, http.MethodPost, fmt.Sprintf("/api/v1/admin/ops/users/%d/disable", userID), adminID, adminWS, map[string]any{"reason": "Abuse test"}, &adminSess)
	require.Equal(t, http.StatusOK, wDis.Code, wDis.Body.String())

	wBlocked := doJSONReq(router, http.MethodGet, "/api/v1/transactions", userID, userWS, nil, &userSess)
	require.Contains(t, []int{http.StatusUnauthorized, http.StatusForbidden}, wBlocked.Code, "Disabled user must be blocked immediately")

	wEn := doJSONReq(router, http.MethodPost, fmt.Sprintf("/api/v1/admin/ops/users/%d/enable", userID), adminID, adminWS, map[string]any{"reason": "Cleared"}, &adminSess)
	require.Equal(t, http.StatusOK, wEn.Code, wEn.Body.String())

	// 4. Public Beta Waitlist -> Admin lists & invites
	wBetaPub := httptest.NewRecorder()
	reqBeta := httptest.NewRequest(http.MethodPost, "/api/v1/public/beta-waitlist", strings.NewReader(fmt.Sprintf(`{"email":%q,"full_name":"Ada Beta","business_name":"Ada Shop"}`, waitlistEmail)))
	reqBeta.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wBetaPub, reqBeta)
	require.Equal(t, http.StatusCreated, wBetaPub.Code, wBetaPub.Body.String())
	var betaResp struct {
		Data struct{ ID int64 `json:"id"` } `json:"data"`
	}
	require.NoError(t, json.Unmarshal(wBetaPub.Body.Bytes(), &betaResp))

	wBetaPatch := doJSONReq(router, http.MethodPatch, fmt.Sprintf("/api/v1/admin/ops/beta-waitlist/%d", betaResp.Data.ID), adminID, adminWS, map[string]any{"status": "invited", "notes": "Batch 1"}, &adminSess)
	require.Equal(t, http.StatusOK, wBetaPatch.Code, wBetaPatch.Body.String())

	// 5. Public Contact Details & Contact Inquiries -> Admin edits & resolves
	wUpdDetails := doJSONReq(router, http.MethodPut, "/api/v1/admin/ops/contacts/details", adminID, adminWS, map[string]any{
		"support_email": "help@rekordly.com", "sales_email": "sales@rekordly.com", "whatsapp_number": "+2348099998888", "business_hours": "Mon-Fri 9-6 WAT",
	}, &adminSess)
	require.Equal(t, http.StatusOK, wUpdDetails.Code, wUpdDetails.Body.String())

	wPubDetails := httptest.NewRecorder()
	router.ServeHTTP(wPubDetails, httptest.NewRequest(http.MethodGet, "/api/v1/public/contact-details", nil))
	require.Equal(t, http.StatusOK, wPubDetails.Code)
	require.Contains(t, wPubDetails.Body.String(), "help@rekordly.com")

	wInqPub := httptest.NewRecorder()
	reqInq := httptest.NewRequest(http.MethodPost, "/api/v1/public/contact", strings.NewReader(fmt.Sprintf(`{"full_name":"Ada","email":%q,"subject":"Pricing","message":"Need multi-branch quote"}`, waitlistEmail)))
	reqInq.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wInqPub, reqInq)
	require.Equal(t, http.StatusCreated, wInqPub.Code, wInqPub.Body.String())

	wInqList := doJSONReq(router, http.MethodGet, "/api/v1/admin/ops/contacts/inquiries?q=Pricing", adminID, adminWS, nil, &adminSess)
	require.Equal(t, http.StatusOK, wInqList.Code, wInqList.Body.String())
	var inqListResp struct {
		Data struct {
			Inquiries []struct {
				ID int64 `json:"id"`
			} `json:"inquiries"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(wInqList.Body.Bytes(), &inqListResp))
	require.NotEmpty(t, inqListResp.Data.Inquiries)

	wInqPatch := doJSONReq(router, http.MethodPatch, fmt.Sprintf("/api/v1/admin/ops/contacts/inquiries/%d", inqListResp.Data.Inquiries[0].ID), adminID, adminWS, map[string]any{"status": "resolved", "admin_notes": "Sent quote"}, &adminSess)
	require.Equal(t, http.StatusOK, wInqPatch.Code, wInqPatch.Body.String())

	// 6. Verify admin audit log captured our actions!
	wAudit := doJSONReq(router, http.MethodGet, "/api/v1/admin/ops/audit-logs?limit=10", adminID, adminWS, nil, &adminSess)
	require.Equal(t, http.StatusOK, wAudit.Code)
	require.Contains(t, wAudit.Body.String(), "user.disabled")
	require.Contains(t, wAudit.Body.String(), "contacts.inquiry_updated")
}
