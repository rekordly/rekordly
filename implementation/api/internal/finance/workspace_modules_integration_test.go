package finance_test

import (
	"bytes"
	"context"
	"crypto/sha256"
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

func newTestAuthService(t *testing.T, pool *pgxpool.Pool) *auth.Service {
	t.Helper()
	svc, err := auth.NewService(pool, "test-onboarding-digest-key-0123456789", 24*time.Hour)
	require.NoError(t, err)
	return svc
}

func createAuthTestUserWithSession(t *testing.T, pool *pgxpool.Pool, authSvc *auth.Service, label string) (int64, string, string) {
	t.Helper()
	ctx := context.Background()
	var userID int64
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO users (display_name, onboarding_status) VALUES ($1, 'identity_verified') RETURNING id`, label).Scan(&userID))
	email := fmt.Sprintf("%s-%d@rekordly.test", label, time.Now().UnixNano())
	_, err := pool.Exec(ctx, `INSERT INTO auth_identities (user_id, provider, normalized_identifier, verified_at) VALUES ($1, 'email', $2, now())`, userID, email)
	require.NoError(t, err)

	rawToken := fmt.Sprintf("sess-%s-%d", label, time.Now().UnixNano())
	rawCSRF := fmt.Sprintf("csrf-%s-%d", label, time.Now().UnixNano())
	tokHash := sha256.Sum256([]byte(rawToken))
	csrfHash := sha256.Sum256([]byte(rawCSRF))
	_, err = pool.Exec(ctx, `
		INSERT INTO sessions (user_id, family_id, refresh_digest, csrf_digest, session_kind, expires_at)
		VALUES ($1, gen_random_uuid(), $2, $3, 'full', now() + interval '24 hours')`,
		userID, tokHash[:], csrfHash[:],
	)
	require.NoError(t, err)

	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM workspaces WHERE owner_user_id = $1`, userID)
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id = $1`, userID)
	})
	return userID, rawToken, rawCSRF
}

func enabledModuleSet(view finance.WorkspaceModulesView) map[string]bool {
	out := make(map[string]bool, len(view.Modules))
	for _, m := range view.Modules {
		if m.Enabled {
			out[m.Key] = true
		}
	}
	return out
}

func TestOnboardingV2ProvisioningMatrixAndModuleDefaults(t *testing.T) {
	pool := testPool(t)
	authSvc := newTestAuthService(t, pool)
	finSvc := finance.NewService(pool)
	ctx := context.Background()

	cases := []struct {
		name               string
		purpose            string
		profile            string
		selectedRoles      []string
		spaceChoice        string
		wantWorkspaceKinds []string
		wantPreferredKind  string
		wantPersonalOn     []string
		wantBusinessOn     []string
		wantBusinessOff    []string
	}{
		{
			name:               "personal salary",
			purpose:            "personal",
			profile:            "salary",
			selectedRoles:      []string{"personal"},
			spaceChoice:        "personal",
			wantWorkspaceKinds: []string{"personal"},
			wantPreferredKind:  "personal",
			wantPersonalOn:     []string{"salary"},
		},
		{
			name:               "personal freelance",
			purpose:            "personal",
			profile:            "freelance",
			selectedRoles:      []string{"freelancer"},
			spaceChoice:        "personal",
			wantWorkspaceKinds: []string{"personal"},
			wantPreferredKind:  "personal",
			wantPersonalOn:     []string{"gigs"},
		},
		{
			name:               "personal both",
			purpose:            "personal",
			profile:            "both",
			selectedRoles:      []string{"personal", "freelancer"},
			spaceChoice:        "personal",
			wantWorkspaceKinds: []string{"personal"},
			wantPreferredKind:  "personal",
			wantPersonalOn:     []string{"salary", "gigs"},
		},
		{
			name:               "personal other basic menu",
			purpose:            "personal",
			profile:            "other",
			selectedRoles:      []string{"personal"},
			spaceChoice:        "personal",
			wantWorkspaceKinds: []string{"personal"},
			wantPreferredKind:  "personal",
			wantPersonalOn:     []string{},
		},
		{
			name:               "sole_owner service gets quotations+jobs and basic personal",
			purpose:            "sole_owner",
			profile:            "service",
			selectedRoles:      []string{"small_business"},
			spaceChoice:        "all",
			wantWorkspaceKinds: []string{"personal", "business"},
			wantPreferredKind:  "business",
			wantPersonalOn:     []string{},
			wantBusinessOn:     []string{"quotations", "jobs", "purchases", "budgets", "ai_capture", "contractors", "assets", "subscriptions"},
			wantBusinessOff:    []string{"pos", "store", "stock", "procurement", "wallets", "accounting", "automation", "payroll"},
		},
		{
			name:               "company retail gets stock+pos without quotations",
			purpose:            "company",
			profile:            "retail",
			selectedRoles:      []string{"general_business"},
			spaceChoice:        "business",
			wantWorkspaceKinds: []string{"business"},
			wantPreferredKind:  "business",
			wantBusinessOn:     []string{"pos", "stock", "purchases", "budgets", "ai_capture", "contractors", "payroll", "subscriptions"},
			wantBusinessOff:    []string{"quotations", "store", "jobs", "procurement", "wallets", "accounting", "automation", "assets"},
		},
		{
			name:               "company general_business starts with basic menu",
			purpose:            "company",
			profile:            "general_business",
			selectedRoles:      []string{"general_business"},
			spaceChoice:        "business",
			wantWorkspaceKinds: []string{"business"},
			wantPreferredKind:  "business",
			wantBusinessOn:     []string{},
			wantBusinessOff:    []string{"pos", "store", "stock", "purchases", "procurement", "budgets", "wallets", "accounting", "ai_capture", "automation", "jobs", "payroll", "contractors", "assets", "subscriptions", "quotations"},
		},
	}

	for i, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, tok, csrf := createAuthTestUserWithSession(t, pool, authSvc, fmt.Sprintf("v2-matrix-%d", i))
			prefs := map[string]any{"purpose": tc.purpose, "profile": tc.profile}
			if tc.purpose != "personal" {
				prefs["business_name"] = fmt.Sprintf("Matrix Biz %d", i)
			}
			_, err := authSvc.SaveOnboardingPreferences(ctx, tok, csrf, auth.OnboardingPreferencesInput{
				FlowVersion:   2,
				SelectedRoles: tc.selectedRoles,
				SpaceChoice:   tc.spaceChoice,
				Preferences:   prefs,
			})
			require.NoError(t, err)

			createIn := auth.CreateWorkspacesInput{SpaceChoice: tc.spaceChoice}
			if tc.spaceChoice == "personal" || tc.spaceChoice == "all" {
				createIn.Personal = &auth.WorkspaceSetup{Name: "Personal finance", BaseCurrency: "NGN", Timezone: "Africa/Lagos"}
			}
			if tc.spaceChoice == "business" || tc.spaceChoice == "all" {
				createIn.Business = &auth.WorkspaceSetup{
					Name: fmt.Sprintf("Matrix Biz %d", i), BaseCurrency: "NGN", Timezone: "Africa/Lagos",
					BusinessType: tc.profile, Country: "NG",
				}
			}

			idemKey := fmt.Sprintf("matrix-idem-key-%d", i)
			res, err := authSvc.CreateInitialWorkspaces(ctx, tok, csrf, idemKey, createIn)
			require.NoError(t, err)
			require.Len(t, res.Workspaces, len(tc.wantWorkspaceKinds))

			// Repeated submission with same key returns identical result without duplicating.
			repeat, err := authSvc.CreateInitialWorkspaces(ctx, tok, csrf, idemKey, createIn)
			require.NoError(t, err)
			require.Equal(t, res, repeat)

			byKind := map[string]int64{}
			for _, ws := range res.Workspaces {
				byKind[ws.Kind] = ws.ID
			}
			require.Equal(t, byKind[tc.wantPreferredKind], res.PreferredWorkspaceID)

			if personalID, ok := byKind["personal"]; ok {
				modView, err := finSvc.GetWorkspaceModules(ctx, personalID)
				require.NoError(t, err)
				on := enabledModuleSet(modView)
				require.Len(t, on, len(tc.wantPersonalOn), "personal enabled modules mismatch: got %v", on)
				for _, key := range tc.wantPersonalOn {
					require.True(t, on[key], "expected personal module %q enabled", key)
				}
			}

			if businessID, ok := byKind["business"]; ok {
				modView, err := finSvc.GetWorkspaceModules(ctx, businessID)
				require.NoError(t, err)
				on := enabledModuleSet(modView)
				for _, key := range tc.wantBusinessOn {
					require.True(t, on[key], "expected business module %q enabled", key)
				}
				for _, key := range tc.wantBusinessOff {
					require.False(t, on[key], "expected business module %q disabled", key)
				}
			}
		})
	}
}

func TestOnboardingV2RetailCanEnableQuotationsLater(t *testing.T) {
	pool := testPool(t)
	authSvc := newTestAuthService(t, pool)
	finSvc := finance.NewService(pool)
	ctx := context.Background()

	userID, tok, csrf := createAuthTestUserWithSession(t, pool, authSvc, "v2-retail-quotes")
	_, err := authSvc.SaveOnboardingPreferences(ctx, tok, csrf, auth.OnboardingPreferencesInput{
		FlowVersion: 2, SelectedRoles: []string{"general_business"}, SpaceChoice: "business",
		Preferences: map[string]any{"purpose": "company", "profile": "retail", "business_name": "Retail Shop"},
	})
	require.NoError(t, err)

	res, err := authSvc.CreateInitialWorkspaces(ctx, tok, csrf, "retail-quotes-key-1", auth.CreateWorkspacesInput{
		SpaceChoice: "business",
		Business:    &auth.WorkspaceSetup{Name: "Retail Shop", BaseCurrency: "NGN", Timezone: "Africa/Lagos", BusinessType: "retail", Country: "NG"},
	})
	require.NoError(t, err)
	bizID := res.PreferredWorkspaceID

	before, err := finSvc.GetWorkspaceModules(ctx, bizID)
	require.NoError(t, err)
	require.False(t, enabledModuleSet(before)["quotations"])

	after, err := finSvc.SetWorkspaceModule(ctx, bizID, userID, "quotations", true)
	require.NoError(t, err)
	require.True(t, enabledModuleSet(after)["quotations"])
}

func TestOnboardingV2PreservesExistingOwnerSavedToggle(t *testing.T) {
	pool := testPool(t)
	authSvc := newTestAuthService(t, pool)
	finSvc := finance.NewService(pool)
	ctx := context.Background()

	userID, tok, csrf := createAuthTestUserWithSession(t, pool, authSvc, "v2-preserve-toggle")

	// Pre-create an existing active Personal workspace for this owner with a saved custom toggle.
	var personalID, ownerRoleID int64
	require.NoError(t, pool.QueryRow(ctx, `
		INSERT INTO workspaces (kind, name, slug, base_currency, timezone, owner_user_id)
		VALUES ('personal', 'Existing Personal', $1, 'NGN', 'Africa/Lagos', $2) RETURNING id`,
		fmt.Sprintf("existing-personal-%d", userID), userID,
	).Scan(&personalID))
	require.NoError(t, pool.QueryRow(ctx, `INSERT INTO roles (workspace_id, code, name) VALUES ($1, 'owner', 'Owner') RETURNING id`, personalID).Scan(&ownerRoleID))
	_, err := pool.Exec(ctx, `INSERT INTO role_permissions (role_id, permission_code) VALUES ($1, '*')`, ownerRoleID)
	require.NoError(t, err)
	_, err = pool.Exec(ctx, `INSERT INTO memberships (workspace_id, user_id, role_id, is_owner) VALUES ($1, $2, $3, true)`, personalID, userID, ownerRoleID)
	require.NoError(t, err)

	// Owner explicitly disabled loans on their existing Personal workspace, leaving salary/budgets on.
	_, err = finSvc.SetWorkspaceModule(ctx, personalID, userID, "loans", false)
	require.NoError(t, err)

	// Now owner completes v2 sole_owner onboarding (which reuses existing Personal and creates Business).
	_, err = authSvc.SaveOnboardingPreferences(ctx, tok, csrf, auth.OnboardingPreferencesInput{
		FlowVersion: 2, SelectedRoles: []string{"small_business"}, SpaceChoice: "all",
		Preferences: map[string]any{"purpose": "sole_owner", "profile": "service", "business_name": "Emperor Workshop"},
	})
	require.NoError(t, err)
	res, err := authSvc.CreateInitialWorkspaces(ctx, tok, csrf, "preserve-toggle-key-1", auth.CreateWorkspacesInput{
		SpaceChoice: "all",
		Personal:    &auth.WorkspaceSetup{Name: "Personal finance", BaseCurrency: "NGN", Timezone: "Africa/Lagos"},
		Business:    &auth.WorkspaceSetup{Name: "Emperor Workshop", BaseCurrency: "NGN", Timezone: "Africa/Lagos", BusinessType: "service", Country: "NG"},
	})
	require.NoError(t, err)
	require.Len(t, res.Workspaces, 2)

	// Existing Personal workspace must be reused with its saved toggles untouched (not overwritten to basic menu!).
	setWorkspacePlan(t, pool, finSvc, personalID, "plus_monthly")
	personalMods, err := finSvc.GetWorkspaceModules(ctx, personalID)
	require.NoError(t, err)
	pOn := enabledModuleSet(personalMods)
	require.False(t, pOn["loans"], "saved loans=false toggle must be preserved")
	require.True(t, pOn["salary"], "existing personal salary=true must not be overwritten")
	require.True(t, pOn["budgets"], "existing personal budgets=true must not be overwritten")

	// Newly created Business workspace gets service defaults (quotations + jobs on).
	bizMods, err := finSvc.GetWorkspaceModules(ctx, res.PreferredWorkspaceID)
	require.NoError(t, err)
	bOn := enabledModuleSet(bizMods)
	require.True(t, bOn["quotations"])
	require.True(t, bOn["jobs"])
	require.False(t, bOn["pos"])
}

func TestOnboardingV1LegacyGeneralBusinessPreservesAllModules(t *testing.T) {
	pool := testPool(t)
	authSvc := newTestAuthService(t, pool)
	finSvc := finance.NewService(pool)
	ctx := context.Background()

	_, tok, csrf := createAuthTestUserWithSession(t, pool, authSvc, "v1-legacy-mods")
	_, err := authSvc.SaveOnboardingPreferences(ctx, tok, csrf, auth.OnboardingPreferencesInput{
		FlowVersion: 1, SelectedRoles: []string{"general_business"}, SpaceChoice: "business", Preferences: map[string]any{},
	})
	require.NoError(t, err)

	res, err := authSvc.CreateInitialWorkspaces(ctx, tok, csrf, "v1-legacy-mods-key", auth.CreateWorkspacesInput{
		SpaceChoice: "business",
		Business:    &auth.WorkspaceSetup{Name: "Legacy General Co", BaseCurrency: "NGN", Timezone: "Africa/Lagos", BusinessType: "general_business", Country: "NG"},
	})
	require.NoError(t, err)

	setWorkspacePlan(t, pool, finSvc, res.PreferredWorkspaceID, "pro_monthly")
	mods, err := finSvc.GetWorkspaceModules(ctx, res.PreferredWorkspaceID)
	require.NoError(t, err)
	on := enabledModuleSet(mods)
	require.True(t, on["pos"])
	require.True(t, on["quotations"])
	require.True(t, on["accounting"])
	require.True(t, on["jobs"])
}

func TestBusinessMemberCannotAccessOwnersPersonalWorkspaceModules(t *testing.T) {
	pool := testPool(t)
	authSvc := newTestAuthService(t, pool)
	finSvc := finance.NewService(pool)
	ctx := context.Background()

	_, ownerTok, ownerCSRF := createAuthTestUserWithSession(t, pool, authSvc, "owner-privacy")
	memberID, memberTok, memberCSRF := createAuthTestUserWithSession(t, pool, authSvc, "member-privacy")

	_, err := authSvc.SaveOnboardingPreferences(ctx, ownerTok, ownerCSRF, auth.OnboardingPreferencesInput{
		FlowVersion: 2, SelectedRoles: []string{"small_business"}, SpaceChoice: "all",
		Preferences: map[string]any{"purpose": "sole_owner", "profile": "service", "business_name": "Owner Service Co"},
	})
	require.NoError(t, err)
	res, err := authSvc.CreateInitialWorkspaces(ctx, ownerTok, ownerCSRF, "privacy-owner-key-1", auth.CreateWorkspacesInput{
		SpaceChoice: "all",
		Personal:    &auth.WorkspaceSetup{Name: "Owner Personal", BaseCurrency: "NGN", Timezone: "Africa/Lagos"},
		Business:    &auth.WorkspaceSetup{Name: "Owner Service Co", BaseCurrency: "NGN", Timezone: "Africa/Lagos", BusinessType: "service", Country: "NG"},
	})
	require.NoError(t, err)

	var personalID, businessID int64
	for _, ws := range res.Workspaces {
		if ws.Kind == "personal" {
			personalID = ws.ID
		} else if ws.Kind == "business" {
			businessID = ws.ID
		}
	}
	require.NotZero(t, personalID)
	require.NotZero(t, businessID)

	// Add member as "sales" on the Business workspace only.
	var salesRoleID int64
	require.NoError(t, pool.QueryRow(ctx, `SELECT id FROM roles WHERE workspace_id = $1 AND code = 'sales'`, businessID).Scan(&salesRoleID))
	_, err = pool.Exec(ctx, `INSERT INTO memberships (workspace_id, user_id, role_id) VALUES ($1, $2, $3)`, businessID, memberID, salesRoleID)
	require.NoError(t, err)

	// Member sees only the Business workspace in /me.
	memberUser, err := authSvc.CurrentUser(ctx, memberTok)
	require.NoError(t, err)
	require.Len(t, memberUser.Workspaces, 1)
	require.Equal(t, businessID, memberUser.Workspaces[0].ID)

	// Wire Finance middleware + module routes and verify HTTP authorization.
	gin.SetMode(gin.TestMode)
	r := gin.New()
	v1 := r.Group("/api/v1")
	v1.Use(finance.AuthAndWorkspaceMiddleware(pool, authSvc))
	h := finance.NewHandler(finSvc, nil)
	h.RegisterWorkspaceOpsRoutes(v1)

	// 1. Member can read modules on the Business workspace they belong to (service -> quotations & jobs enabled).
	req := httptest.NewRequest(http.MethodGet, "/api/v1/settings/modules", nil)
	req.Header.Set("X-Workspace-ID", fmt.Sprintf("%d", businessID))
	req.AddCookie(&http.Cookie{Name: "rekordly_session", Value: memberTok})
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	var modResp struct {
		Data finance.WorkspaceModulesView `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &modResp))
	require.Equal(t, "business", modResp.Data.Kind)
	require.Equal(t, "service", modResp.Data.BusinessType)
	require.True(t, enabledModuleSet(modResp.Data)["quotations"])
	require.True(t, enabledModuleSet(modResp.Data)["jobs"])
	require.False(t, enabledModuleSet(modResp.Data)["pos"])

	// Get-started checklist reports the tailored steps (e.g. suppliers).
	checklist := func() map[string]bool {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/onboarding/checklist", nil)
		req.Header.Set("X-Workspace-ID", fmt.Sprintf("%d", businessID))
		req.AddCookie(&http.Cookie{Name: "rekordly_session", Value: ownerTok})
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		require.Equal(t, http.StatusOK, w.Code, w.Body.String())
		var body struct {
			Data struct {
				Checklist map[string]bool `json:"checklist"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
		return body.Data.Checklist
	}
	before := checklist()
	require.False(t, before["has_supplier"])
	require.Contains(t, before, "has_product")
	require.Contains(t, before, "store_published")
	_, err = pool.Exec(ctx, `INSERT INTO counterparties (workspace_id, name, party_type) VALUES ($1, 'Paper Supplier', 'supplier')`, businessID)
	require.NoError(t, err)
	require.True(t, checklist()["has_supplier"])

	// 2. Member (sales role, no settings.manage) cannot toggle modules on Business workspace.
	req = httptest.NewRequest(http.MethodPut, "/api/v1/settings/modules/pos", bytes.NewBufferString(`{"enabled":true}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Workspace-ID", fmt.Sprintf("%d", businessID))
	req.Header.Set("X-CSRF-Token", memberCSRF)
	req.AddCookie(&http.Cookie{Name: "rekordly_session", Value: memberTok})
	req.AddCookie(&http.Cookie{Name: "rekordly_csrf", Value: memberCSRF})
	w = httptest.NewRecorder()
	r.ServeHTTP(w, req)
	require.Equal(t, http.StatusForbidden, w.Code, w.Body.String())

	// 3. Member attempting to read owner's Personal workspace modules is rejected (403).
	req = httptest.NewRequest(http.MethodGet, "/api/v1/settings/modules", nil)
	req.Header.Set("X-Workspace-ID", fmt.Sprintf("%d", personalID))
	req.AddCookie(&http.Cookie{Name: "rekordly_session", Value: memberTok})
	w = httptest.NewRecorder()
	r.ServeHTTP(w, req)
	require.Equal(t, http.StatusForbidden, w.Code, w.Body.String())

	// 4. Member attempting to mutate owner's Personal workspace modules is rejected (403).
	req = httptest.NewRequest(http.MethodPut, "/api/v1/settings/modules/salary", bytes.NewBufferString(`{"enabled":true}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Workspace-ID", fmt.Sprintf("%d", personalID))
	req.Header.Set("X-CSRF-Token", memberCSRF)
	req.AddCookie(&http.Cookie{Name: "rekordly_session", Value: memberTok})
	req.AddCookie(&http.Cookie{Name: "rekordly_csrf", Value: memberCSRF})
	w = httptest.NewRecorder()
	r.ServeHTTP(w, req)
	require.Equal(t, http.StatusForbidden, w.Code, w.Body.String())
}
