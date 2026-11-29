package finance_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/rekordly/rekordly-api/internal/auth"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/rekordly/rekordly-api/internal/notify"
	"github.com/stretchr/testify/require"
)

type failingEmailProvider struct{}

func (f failingEmailProvider) Name() string       { return "failing-test" }
func (f failingEmailProvider) IsConfigured() bool { return true }
func (f failingEmailProvider) SendEmail(_ context.Context, _ notify.SendEmailRequest) (notify.SendEmailResult, error) {
	return notify.SendEmailResult{}, errors.New("smtp connection refused")
}
func (f failingEmailProvider) GetEmailStatus(_ context.Context, _ string) (string, error) {
	return "failed", nil
}
func (f failingEmailProvider) VerifyWebhookSignature(_ []byte, _ string) bool { return false }

func TestWorkspaceBootstrapReturnsMergedShellData(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)
	ownerID, ownerSess := createTestAuthUserWithSession(t, pool, authSvc, "Bootstrap Owner", fmt.Sprintf("boot-owner-%d@example.com", suffix))
	bizWS, _, _ := createBusinessWorkspaceWithOwner(t, pool, ownerID, "Bootstrap Biz", fmt.Sprintf("boot-biz-%d", suffix))

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id = $1`, ownerID)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ownerID)
	})

	router := newFullAccountRouter(pool, svc, authSvc)
	w := doJSONReq(router, http.MethodGet, "/api/v1/workspace/bootstrap", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())

	var resp struct {
		Data struct {
			Workspace struct {
				ID int64 `json:"id"`
			} `json:"workspace"`
			Modules struct {
				Modules []struct {
					Key     string `json:"key"`
					Enabled bool   `json:"enabled"`
					Allowed bool   `json:"allowed"`
				} `json:"modules"`
			} `json:"modules"`
			Billing struct {
				Subject struct {
					SubjectType string `json:"subject_type"`
				} `json:"subject"`
				Plan struct {
					PlanCode string `json:"plan_code"`
				} `json:"plan"`
				Features map[string]any `json:"features"`
			} `json:"billing"`
			UnreadNotifications int64 `json:"unread_notifications"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
	require.Equal(t, bizWS, resp.Data.Workspace.ID)
	require.NotEmpty(t, resp.Data.Modules.Modules)
	require.Equal(t, "account", resp.Data.Billing.Subject.SubjectType)
	require.NotEmpty(t, resp.Data.Billing.Plan.PlanCode)
	require.NotEmpty(t, resp.Data.Billing.Features)
}

func TestDeliverOrQueueEmailFallsBackToOutbox(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()
	aggID := fmt.Sprintf("test-email-%d", suffix)

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM outbox_jobs WHERE aggregate_id = $1`, aggID)
	})

	// 1) When no email provider is configured, DeliverOrQueueEmail must enqueue into outbox_jobs.
	svc := finance.NewService(pool)
	svc.DeliverOrQueueEmail(ctx, 1, "test_receipt", aggID, notify.SendEmailRequest{
		To:       "buyer@example.com",
		Subject:  "Receipt #1",
		TextBody: "Thanks for your order",
		HTMLBody: "<p>Thanks for your order</p>",
	})

	// 2) When the configured provider fails transiently, DeliverOrQueueEmail must also enqueue into outbox_jobs.
	svcFail := finance.NewService(pool, finance.WithEmailProvider(failingEmailProvider{}, "http://localhost:3000/share"))
	svcFail.DeliverOrQueueEmail(ctx, 1, "test_receipt", aggID, notify.SendEmailRequest{
		To:       "buyer2@example.com",
		Subject:  "Receipt #2",
		TextBody: "Retry me via worker",
		HTMLBody: "<p>Retry me via worker</p>",
	})

	var count int
	err := pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM outbox_jobs
		WHERE job_type = 'send_transactional_email'
		  AND aggregate_id = $1
		  AND status = 'pending'`, aggID).Scan(&count)
	require.NoError(t, err)
	require.Equal(t, 2, count)
}

func TestRetiredLegacyRoutesReturn404AndV2RoutesWork(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)
	ownerID, ownerSess := createTestAuthUserWithSession(t, pool, authSvc, "Dep Owner", fmt.Sprintf("dep-owner-%d@example.com", suffix))
	bizWS, _, _ := createBusinessWorkspaceWithOwner(t, pool, ownerID, "Dep Biz", fmt.Sprintf("dep-biz-%d", suffix))

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id = $1`, ownerID)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ownerID)
	})

	router := newFullAccountRouter(pool, svc, authSvc)

	// Retired legacy routes must return 404.
	for _, path := range []string{
		"/api/v1/catalogue/items",
		"/api/v1/budgets",
		"/api/v1/catalogue/products/999999/price-history",
		"/api/v1/catalogue/products/999999/events",
	} {
		w := doJSONReq(router, http.MethodGet, path, ownerID, bizWS, nil, &ownerSess)
		require.Equal(t, http.StatusNotFound, w.Code, path)
	}

	// Active canonical routes & V2 product option/variant parity routes must keep working.
	wTx := doJSONReq(router, http.MethodGet, "/api/v1/transactions", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, wTx.Code, wTx.Body.String())

	wOpt := doJSONReq(router, http.MethodGet, "/api/v1/catalogue/products/999999/options", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusNotFound, wOpt.Code, wOpt.Body.String())
	require.Contains(t, wOpt.Body.String(), "Product not found")

	wVar := doJSONReq(router, http.MethodGet, "/api/v1/catalogue/products/999999/variants", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusNotFound, wVar.Code, wVar.Body.String())
	require.Contains(t, wVar.Body.String(), "Product not found")
}
