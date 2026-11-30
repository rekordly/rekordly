package finance_test

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rekordly/rekordly-api/internal/ai"
	"github.com/rekordly/rekordly-api/internal/auth"
	"github.com/rekordly/rekordly-api/internal/billing"
	"github.com/rekordly/rekordly-api/internal/exports"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/rekordly/rekordly-api/internal/notify"
	"github.com/rekordly/rekordly-api/internal/payments"
	"github.com/rekordly/rekordly-api/internal/shipping"
	"github.com/rekordly/rekordly-api/internal/storage"
	"github.com/stretchr/testify/require"
)

func signWhatsAppPayload(body []byte, secret string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

func TestWhatsAppBridge_LinkCodeWebhookIdempotencyAndSystemProviders(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	t.Setenv("WHATSAPP_WEBHOOK_VERIFY_TOKEN", "test-verify-tok")
	t.Setenv("WHATSAPP_APP_SECRET", "test-wa-app-secret")
	t.Setenv("WHATSAPP_DISPLAY_NUMBER", "2348099998888")

	var waReplies int32
	waSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&waReplies, 1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"messages":[{"id":"wamid.reply1"}]}`))
	}))
	defer waSrv.Close()

	notifyReg := notify.NewRegistry(
		notify.NewWhatsAppCloudPlugin("wa-tok", "phone-id", waSrv.URL, 5*time.Second),
	)
	billReg := billing.NewRegistry()
	payReg := payments.NewRegistry()
	shipReg := shipping.NewRegistry()
	shipReg.Register("manual", shipping.NewManualClient())
	aiReg := ai.NewProviderRegistry()
	storeReg := storage.NewRegistry()
	storeReg.Register("local", storage.NewLocalStore(t.TempDir(), ""))
	expReg := exports.NewRegistry(exports.NewCSVExporter(), exports.NewJSONExporter())

	svc := finance.NewService(pool,
		finance.WithNotificationRegistry(notifyReg),
		finance.WithBillingRegistry(billReg),
		finance.WithPaymentRegistry(payReg),
		finance.WithShippingRegistry(shipReg),
		finance.WithAIRegistry(aiReg),
		finance.WithStorageRegistry(storeReg),
		finance.WithExporterRegistry(expReg),
	)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)

	ownerID, ownerSess := createTestAuthUserWithSession(t, pool, authSvc, "WA Owner", fmt.Sprintf("wa-owner-%d@example.com", suffix))
	bizWS, _, _ := createBusinessWorkspaceWithOwner(t, pool, ownerID, "WA Shop", fmt.Sprintf("wa-shop-%d", suffix))

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id = $1`, ownerID)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ownerID)
	})

	router := newFullAccountRouter(pool, svc, authSvc)

	// 1. Meta webhook verification handshake
	wVerify := httptest.NewRecorder()
	reqVerify := httptest.NewRequest(http.MethodGet, "/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=test-verify-tok&hub.challenge=CHALLENGE123", nil)
	router.ServeHTTP(wVerify, reqVerify)
	require.Equal(t, http.StatusOK, wVerify.Code)
	require.Equal(t, "CHALLENGE123", wVerify.Body.String())

	// 2. Generate free user-initiated wa.me link code
	wCode := doJSONReq(router, http.MethodPost, "/api/v1/me/whatsapp/link-code", ownerID, bizWS, map[string]any{}, &ownerSess)
	require.Equal(t, http.StatusCreated, wCode.Code, wCode.Body.String())
	var codeResp struct {
		Data struct {
			Code    string `json:"code"`
			WaMeURL string `json:"wa_me_url"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(wCode.Body.Bytes(), &codeResp))
	require.Len(t, codeResp.Data.Code, 6)
	require.Contains(t, codeResp.Data.WaMeURL, "https://wa.me/2348099998888?text=LINK+")

	// 3. Inbound webhook with invalid signature must be rejected (401)
	webhookBody, _ := json.Marshal(map[string]any{
		"entry": []any{map[string]any{
			"changes": []any{map[string]any{
				"value": map[string]any{
					"messages": []any{map[string]any{
						"id":   fmt.Sprintf("wamid.in.%d", suffix),
						"from": "2348011122233",
						"type": "text",
						"text": map[string]any{"body": "LINK " + codeResp.Data.Code},
					}},
				},
			}},
		}},
	})
	wBadSig := httptest.NewRecorder()
	reqBad := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/whatsapp", bytes.NewReader(webhookBody))
	reqBad.Header.Set("X-Hub-Signature-256", "sha256=deadbeef")
	router.ServeHTTP(wBadSig, reqBad)
	require.Equal(t, http.StatusUnauthorized, wBadSig.Code)

	// 4. Valid signed inbound LINK webhook binds users.whatsapp_phone and sends free 24h reply
	sig := signWhatsAppPayload(webhookBody, "test-wa-app-secret")
	wGood := httptest.NewRecorder()
	reqGood := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/whatsapp", bytes.NewReader(webhookBody))
	reqGood.Header.Set("X-Hub-Signature-256", sig)
	router.ServeHTTP(wGood, reqGood)
	require.Equal(t, http.StatusOK, wGood.Code, wGood.Body.String())
	require.Contains(t, wGood.Body.String(), `"action_taken":"linked"`)

	var savedPhone string
	require.NoError(t, pool.QueryRow(ctx, `SELECT whatsapp_phone FROM users WHERE id = $1`, ownerID).Scan(&savedPhone))
	require.Equal(t, "2348011122233", savedPhone)
	require.Equal(t, int32(1), atomic.LoadInt32(&waReplies))

	// 5. Duplicate webhook delivery with same provider_message_id must be idempotent (no second reply)
	wDup := httptest.NewRecorder()
	reqDup := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/whatsapp", bytes.NewReader(webhookBody))
	reqDup.Header.Set("X-Hub-Signature-256", sig)
	router.ServeHTTP(wDup, reqDup)
	require.Equal(t, http.StatusOK, wDup.Code)
	require.Contains(t, wDup.Body.String(), `"duplicate":true`)
	require.Equal(t, int32(1), atomic.LoadInt32(&waReplies))

	// 6. GET /api/v1/system/providers returns all 7 pluggable layers
	wSys := doJSONReq(router, http.MethodGet, "/api/v1/system/providers", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, wSys.Code, wSys.Body.String())
	for _, key := range []string{"notifications", "billing_gateways", "storefront_payments", "shipping_couriers", "ai_providers", "object_storage", "report_exporters"} {
		require.Contains(t, wSys.Body.String(), `"`+key+`"`)
	}
}
