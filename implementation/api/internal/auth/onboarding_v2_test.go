package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestOnboardingV2PreferencesValidationMatrix(t *testing.T) {
	validCases := []struct {
		name  string
		input OnboardingPreferencesInput
	}{
		{
			name: "personal salary",
			input: OnboardingPreferencesInput{
				FlowVersion:   2,
				SelectedRoles: []string{"personal"},
				SpaceChoice:   "personal",
				Preferences:   map[string]any{"purpose": "personal", "profile": "salary"},
			},
		},
		{
			name: "personal freelance",
			input: OnboardingPreferencesInput{
				FlowVersion:   2,
				SelectedRoles: []string{"freelancer"},
				SpaceChoice:   "personal",
				Preferences:   map[string]any{"purpose": "personal", "profile": "freelance"},
			},
		},
		{
			name: "personal both",
			input: OnboardingPreferencesInput{
				FlowVersion:   2,
				SelectedRoles: []string{"personal", "freelancer"},
				SpaceChoice:   "personal",
				Preferences:   map[string]any{"purpose": "personal", "profile": "both"},
			},
		},
		{
			name: "personal other",
			input: OnboardingPreferencesInput{
				FlowVersion:   2,
				SelectedRoles: []string{"personal"},
				SpaceChoice:   "personal",
				Preferences:   map[string]any{"purpose": "personal", "profile": "other"},
			},
		},
		{
			name: "sole_owner service",
			input: OnboardingPreferencesInput{
				FlowVersion:   2,
				SelectedRoles: []string{"small_business"},
				SpaceChoice:   "all",
				Preferences:   map[string]any{"purpose": "sole_owner", "profile": "service", "business_name": "Emperor Metalworks"},
			},
		},
		{
			name: "sole_owner general_business",
			input: OnboardingPreferencesInput{
				FlowVersion:   2,
				SelectedRoles: []string{"small_business"},
				SpaceChoice:   "all",
				Preferences:   map[string]any{"purpose": "sole_owner", "profile": "general_business", "business_name": "Emperor Ventures"},
			},
		},
		{
			name: "company retail",
			input: OnboardingPreferencesInput{
				FlowVersion:   2,
				SelectedRoles: []string{"general_business"},
				SpaceChoice:   "business",
				Preferences:   map[string]any{"purpose": "company", "profile": "retail", "business_name": "Emperor Mart Ltd"},
			},
		},
		{
			name: "v1 legacy preserved",
			input: OnboardingPreferencesInput{
				FlowVersion:   1,
				SelectedRoles: []string{"personal", "small_business"},
				SpaceChoice:   "all",
				Preferences:   map[string]any{},
			},
		},
	}

	for _, tc := range validCases {
		t.Run(tc.name, func(t *testing.T) {
			require.NoError(t, validatePreferences(tc.input))
		})
	}

	invalidCases := []struct {
		name  string
		input OnboardingPreferencesInput
	}{
		{
			name: "unsupported flow version",
			input: OnboardingPreferencesInput{
				FlowVersion:   3,
				SelectedRoles: []string{"personal"},
				SpaceChoice:   "personal",
				Preferences:   map[string]any{"purpose": "personal", "profile": "salary"},
			},
		},
		{
			name: "personal with business profile",
			input: OnboardingPreferencesInput{
				FlowVersion:   2,
				SelectedRoles: []string{"personal"},
				SpaceChoice:   "personal",
				Preferences:   map[string]any{"purpose": "personal", "profile": "retail"},
			},
		},
		{
			name: "sole_owner with wrong space_choice",
			input: OnboardingPreferencesInput{
				FlowVersion:   2,
				SelectedRoles: []string{"small_business"},
				SpaceChoice:   "business",
				Preferences:   map[string]any{"purpose": "sole_owner", "profile": "retail"},
			},
		},
		{
			name: "company with wrong role",
			input: OnboardingPreferencesInput{
				FlowVersion:   2,
				SelectedRoles: []string{"small_business"},
				SpaceChoice:   "business",
				Preferences:   map[string]any{"purpose": "company", "profile": "wholesale"},
			},
		},
		{
			name: "personal both missing freelancer role",
			input: OnboardingPreferencesInput{
				FlowVersion:   2,
				SelectedRoles: []string{"personal"},
				SpaceChoice:   "personal",
				Preferences:   map[string]any{"purpose": "personal", "profile": "both"},
			},
		},
		{
			name: "company with unknown business profile",
			input: OnboardingPreferencesInput{
				FlowVersion:   2,
				SelectedRoles: []string{"general_business"},
				SpaceChoice:   "business",
				Preferences:   map[string]any{"purpose": "company", "profile": "crypto_farm"},
			},
		},
	}

	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			err := validatePreferences(tc.input)
			require.ErrorIs(t, err, ErrInvalidOnboardingInput)
		})
	}
}

func TestOnboardingV2RejectsScopeAndBusinessTypeMismatchOverHTTP(t *testing.T) {
	fixture := newAuthFixture(t)
	proof := createFullSession(t, fixture, "v2-mismatch-session")

	gin.SetMode(gin.TestMode)
	router := gin.New()
	NewHandler(fixture.service, nil, false).RegisterRoutes(router.Group("/api/v1"))

	doReq := func(method, path string, body any, idemKey string) *httptest.ResponseRecorder {
		raw, err := json.Marshal(body)
		require.NoError(t, err)
		req := httptest.NewRequest(method, path, bytes.NewReader(raw))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-CSRF-Token", proof.CSRFToken)
		if idemKey != "" {
			req.Header.Set("Idempotency-Key", idemKey)
		}
		req.AddCookie(&http.Cookie{Name: "rekordly_session", Value: proof.Token})
		req.AddCookie(&http.Cookie{Name: "rekordly_csrf", Value: proof.CSRFToken})
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}

	// 1. Save valid v2 preferences for company + retail
	w := doReq(http.MethodPut, "/api/v1/me/onboarding/preferences", map[string]any{
		"flow_version":   2,
		"selected_roles": []string{"general_business"},
		"space_choice":   "business",
		"preferences": map[string]any{
			"purpose":       "company",
			"profile":       "retail",
			"business_name": "Emperor Retail Ltd",
		},
	}, "")
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())

	// 2. Reject scope mismatch (sending "all" when saved choice is "business")
	w = doReq(http.MethodPost, "/api/v1/me/onboarding/workspaces", map[string]any{
		"space_choice": "all",
		"personal":     map[string]any{"name": "Personal finance", "base_currency": "NGN", "timezone": "Africa/Lagos"},
		"business":     map[string]any{"name": "Emperor Retail Ltd", "base_currency": "NGN", "timezone": "Africa/Lagos", "business_type": "retail", "country": "NG"},
	}, "v2-mismatch-scope-01")
	require.Equal(t, http.StatusBadRequest, w.Code, w.Body.String())
	require.Contains(t, w.Body.String(), "INVALID_ONBOARDING_INPUT")

	// 3. Reject business_type mismatch (sending "service" when saved profile is "retail")
	w = doReq(http.MethodPost, "/api/v1/me/onboarding/workspaces", map[string]any{
		"space_choice": "business",
		"business":     map[string]any{"name": "Emperor Retail Ltd", "base_currency": "NGN", "timezone": "Africa/Lagos", "business_type": "service", "country": "NG"},
	}, "v2-mismatch-btype-01")
	require.Equal(t, http.StatusBadRequest, w.Code, w.Body.String())
	require.Contains(t, w.Body.String(), "INVALID_ONBOARDING_INPUT")

	// 4. Matching payload succeeds and returns preferred_workspace_id
	w = doReq(http.MethodPost, "/api/v1/me/onboarding/workspaces", map[string]any{
		"space_choice": "business",
		"business":     map[string]any{"name": "Emperor Retail Ltd", "base_currency": "NGN", "timezone": "Africa/Lagos", "business_type": "retail", "country": "NG"},
	}, "v2-match-success-01")
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	var resp struct {
		Data CreateWorkspacesResult `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
	require.Len(t, resp.Data.Workspaces, 1)
	require.Equal(t, "business", resp.Data.Workspaces[0].Kind)
	require.Equal(t, resp.Data.Workspaces[0].ID, resp.Data.PreferredWorkspaceID)
	require.Equal(t, "/dashboard", resp.Data.RecommendedRoute)

	t.Cleanup(func() {
		_, _ = fixture.pool.Exec(context.Background(), `DELETE FROM workspaces WHERE owner_user_id = $1`, fixture.userID)
	})
}

func TestOnboardingV1ResumeStillWorks(t *testing.T) {
	fixture := newAuthFixture(t)
	proof := createFullSession(t, fixture, "v1-resume-session")

	state, err := fixture.service.SaveOnboardingPreferences(context.Background(), proof.Token, proof.CSRFToken, OnboardingPreferencesInput{
		FlowVersion:   1,
		SelectedRoles: []string{"small_business"},
		SpaceChoice:   "all",
		Preferences:   map[string]any{},
	})
	require.NoError(t, err)
	require.Equal(t, int32(1), state.FlowVersion)

	res, err := fixture.service.CreateInitialWorkspaces(context.Background(), proof.Token, proof.CSRFToken, "v1-resume-key-01", CreateWorkspacesInput{
		SpaceChoice: "all",
		Personal:    &WorkspaceSetup{Name: "Personal finance", BaseCurrency: "NGN", Timezone: "Africa/Lagos"},
		Business:    &WorkspaceSetup{Name: "Legacy Shop", BaseCurrency: "NGN", Timezone: "Africa/Lagos", BusinessType: "general_business", Country: "NG"},
	})
	require.NoError(t, err)
	require.Len(t, res.Workspaces, 2)
	var businessID int64
	for _, ws := range res.Workspaces {
		if ws.Kind == "business" {
			businessID = ws.ID
		}
	}
	require.Equal(t, businessID, res.PreferredWorkspaceID)

	t.Cleanup(func() {
		_, _ = fixture.pool.Exec(context.Background(), `DELETE FROM workspaces WHERE owner_user_id = $1`, fixture.userID)
	})
}
