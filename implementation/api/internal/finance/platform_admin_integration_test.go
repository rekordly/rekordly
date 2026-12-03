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

func TestIsolatedPlatformAdminsAuthAndOps(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)
	router := newFullAccountRouter(pool, svc, authSvc)

	// Seed an isolated platform_admins row (no row in customer users table!)
	email := fmt.Sprintf("isolated-admin-%d@rekordly.com", suffix)
	password := "SuperStrongAdminPass!2026"
	hash, err := auth.NewPasswordHasher(auth.LaunchArgon2idParams()).Hash(password)
	require.NoError(t, err)

	var seededAdminID int64
	err = pool.QueryRow(ctx, `
		INSERT INTO platform_admins (email, full_name, role, password_hash, is_active)
		VALUES ($1, 'Isolated Admin', 'super_admin', $2, true)
		RETURNING id`, email, hash).Scan(&seededAdminID)
	require.NoError(t, err)
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM platform_admin_audit_logs WHERE actor_admin_id = $1`, seededAdminID)
		_, _ = pool.Exec(ctx, `DELETE FROM platform_admins WHERE id = $1`, seededAdminID)
	})

	// 1. Bad password fails with 401
	wBad := httptest.NewRecorder()
	reqBad := httptest.NewRequest(http.MethodPost, "/api/v1/admin/auth/login", strings.NewReader(fmt.Sprintf(`{"email":"%s","password":"wrong-password"}`, email)))
	reqBad.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wBad, reqBad)
	require.Equal(t, http.StatusUnauthorized, wBad.Code)

	// 2. Valid login succeeds and sets rekordly_admin_session + rekordly_admin_csrf cookies
	wLogin := httptest.NewRecorder()
	reqLogin := httptest.NewRequest(http.MethodPost, "/api/v1/admin/auth/login", strings.NewReader(fmt.Sprintf(`{"email":"%s","password":"%s"}`, email, password)))
	reqLogin.Header.Set("Content-Type", "application/json")
	router.ServeHTTP(wLogin, reqLogin)
	require.Equal(t, http.StatusOK, wLogin.Code, wLogin.Body.String())

	var loginResp struct {
		Data struct {
			AdminID   int64  `json:"admin_id"`
			Email     string `json:"email"`
			Role      string `json:"role"`
			CSRFToken string `json:"csrf_token"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(wLogin.Body.Bytes(), &loginResp))
	require.Equal(t, seededAdminID, loginResp.Data.AdminID)
	require.Equal(t, "super_admin", loginResp.Data.Role)
	require.NotEmpty(t, loginResp.Data.CSRFToken)

	var adminSessionCookie *http.Cookie
	for _, ck := range wLogin.Result().Cookies() {
		if ck.Name == "rekordly_admin_session" {
			adminSessionCookie = ck
		}
	}
	require.NotNil(t, adminSessionCookie, "expected rekordly_admin_session cookie")

	// 3. GET /api/v1/admin/ops/me works with ONLY the admin cookie (no customer session!)
	wMe := httptest.NewRecorder()
	reqMe := httptest.NewRequest(http.MethodGet, "/api/v1/admin/ops/me", nil)
	reqMe.AddCookie(adminSessionCookie)
	router.ServeHTTP(wMe, reqMe)
	require.Equal(t, http.StatusOK, wMe.Code, wMe.Body.String())
	require.Contains(t, wMe.Body.String(), email)

	// 4. Mutating request without CSRF is blocked (403)
	wNoCSRF := httptest.NewRecorder()
	reqNoCSRF := httptest.NewRequest(http.MethodPut, "/api/v1/admin/ops/contacts/details", strings.NewReader(`{"support_email":"help@rekordly.com"}`))
	reqNoCSRF.Header.Set("Content-Type", "application/json")
	reqNoCSRF.AddCookie(adminSessionCookie)
	router.ServeHTTP(wNoCSRF, reqNoCSRF)
	require.Equal(t, http.StatusForbidden, wNoCSRF.Code)

	// 5. Mutating request WITH valid CSRF succeeds and records actor_admin_id in audit logs
	wPut := httptest.NewRecorder()
	reqPut := httptest.NewRequest(http.MethodPut, "/api/v1/admin/ops/contacts/details", strings.NewReader(`{"support_email":"help@rekordly.com","sales_email":"sales@rekordly.com"}`))
	reqPut.Header.Set("Content-Type", "application/json")
	reqPut.Header.Set("X-CSRF-Token", loginResp.Data.CSRFToken)
	reqPut.AddCookie(adminSessionCookie)
	router.ServeHTTP(wPut, reqPut)
	require.Equal(t, http.StatusOK, wPut.Code, wPut.Body.String())

	var auditCount int
	err = pool.QueryRow(ctx, `SELECT COUNT(*) FROM platform_admin_audit_logs WHERE actor_admin_id = $1 AND action = 'contacts.details_updated'`, seededAdminID).Scan(&auditCount)
	require.NoError(t, err)
	require.GreaterOrEqual(t, auditCount, 1)

	// 6. Logout revokes session so subsequent /admin/ops/me returns 401
	wLogout := httptest.NewRecorder()
	reqLogout := httptest.NewRequest(http.MethodPost, "/api/v1/admin/auth/logout", nil)
	reqLogout.AddCookie(adminSessionCookie)
	router.ServeHTTP(wLogout, reqLogout)
	require.Equal(t, http.StatusOK, wLogout.Code)

	wAfter := httptest.NewRecorder()
	reqAfter := httptest.NewRequest(http.MethodGet, "/api/v1/admin/ops/me", nil)
	reqAfter.AddCookie(adminSessionCookie)
	router.ServeHTTP(wAfter, reqAfter)
	require.Equal(t, http.StatusUnauthorized, wAfter.Code)
}
