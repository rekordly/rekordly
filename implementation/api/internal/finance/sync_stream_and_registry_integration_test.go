package finance_test

import (
	"bufio"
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

func TestSyncDeltaFeedAndLiveSSEStream(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)

	ownerID, ownerSess := createTestAuthUserWithSession(t, pool, authSvc, "SSE Owner", fmt.Sprintf("sse-owner-%d@example.com", suffix))
	bizWS, _, _ := createBusinessWorkspaceWithOwner(t, pool, ownerID, "SSE Shop", fmt.Sprintf("sse-shop-%d", suffix))

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id = $1`, ownerID)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ownerID)
	})

	// 1. Record an initial change event (simulating an event that happened while client was offline).
	ev1, err := svc.RecordWorkspaceChange(ctx, bizWS, "stock", 42, "stock_changed", map[string]any{"qty": 8})
	require.NoError(t, err)
	require.Positive(t, ev1.Seq)

	// 2. Verify GET /api/v1/sync/changes?since_seq=0 returns the missed event.
	router := newFullAccountRouter(pool, svc, authSvc)
	wDelta := doJSONReq(router, http.MethodGet, "/api/v1/sync/changes?since_seq=0&limit=50", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, wDelta.Code, wDelta.Body.String())
	require.Contains(t, wDelta.Body.String(), `"entity_type":"stock"`)
	require.Contains(t, wDelta.Body.String(), fmt.Sprintf(`"seq":%d`, ev1.Seq))

	// 3. Open a real live SSE stream over HTTP and confirm both replay + instant live push!
	srv := httptest.NewServer(router)
	defer srv.Close()

	streamCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(streamCtx, http.MethodGet, fmt.Sprintf("%s/api/v1/sync/stream?since_seq=0", srv.URL), nil)
	require.NoError(t, err)
	req.Header.Set("X-Workspace-ID", fmt.Sprintf("%d", bizWS))
	req.AddCookie(&http.Cookie{Name: "rekordly_session", Value: ownerSess.Token})

	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	defer resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.Contains(t, resp.Header.Get("Content-Type"), "text/event-stream")

	reader := bufio.NewReader(resp.Body)
	readUntil := func(needle string) string {
		var buf strings.Builder
		for {
			line, rErr := reader.ReadString('\n')
			require.NoError(t, rErr)
			buf.WriteString(line)
			if strings.Contains(buf.String(), needle) {
				return buf.String()
			}
		}
	}

	// Replay of ev1 + ready frame
	replayed := readUntil("event: ready")
	require.Contains(t, replayed, `"entity_type":"stock"`)

	// Publish live ev2 while SSE is connected -> must arrive immediately!
	go func() {
		time.Sleep(50 * time.Millisecond)
		_, _ = svc.RecordWorkspaceChange(context.Background(), bizWS, "sale", 99, "created", map[string]any{"total": 25000})
	}()
	live := readUntil(`"entity_type":"sale"`)
	require.Contains(t, live, `"entity_id":99`)
}

func TestSyncCommandRegistry_OfflineProductCounterpartyAndTransactionBatch(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()
	t.Setenv("REKORDLY_OFFLINE_MAX_MODE", "queued_commands")

	svc := finance.NewService(pool)
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)

	ownerID, ownerSess := createTestAuthUserWithSession(t, pool, authSvc, "Batch Owner", fmt.Sprintf("batch-owner-%d@example.com", suffix))
	bizWS, _, _ := createBusinessWorkspaceWithOwner(t, pool, ownerID, "Batch Shop", fmt.Sprintf("batch-shop-%d", suffix))
	setWorkspacePlan(t, pool, svc, bizWS, "pro_monthly")

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id = $1`, ownerID)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ownerID)
	})

	acct, err := svc.CreateAccount(ctx, bizWS, finance.CreateAccountInput{Name: "Till Cash", AccountType: "cash", Currency: "NGN", IsActive: true})
	require.NoError(t, err)

	router := newFullAccountRouter(pool, svc, authSvc)

	prodCmdID := fmt.Sprintf("cmd-prod-%d", suffix)
	cpCmdID := fmt.Sprintf("cmd-cp-%d", suffix)
	txCmdID := fmt.Sprintf("cmd-tx-%d", suffix)
	batchBody := map[string]any{
		"installation_id": fmt.Sprintf("till-%d", suffix),
		"commands": []map[string]any{
			{
				"client_command_id": prodCmdID,
				"command_type":      "catalogue.product.create",
				"schema_version":    1,
				"idempotency_key":   prodCmdID,
				"payload": map[string]any{
					"name": "Offline Sneakers", "kind": "stock_tracked", "unit_name": "pair", "selling_price": "15000", "currency": "NGN",
				},
			},
			{
				"client_command_id": cpCmdID,
				"command_type":      "counterparty.create",
				"schema_version":    1,
				"idempotency_key":   cpCmdID,
				"payload": map[string]any{
					"name": "Walk-in Ada", "party_type": "customer",
				},
			},
			{
				"client_command_id": txCmdID,
				"command_type":      "transaction.create",
				"schema_version":    1,
				"idempotency_key":   txCmdID,
				"payload": map[string]any{
					"direction": "money_in", "amount": "15000", "currency": "NGN",
					"money_account_id": acct.ID, "effective_date": "2026-11-30", "purpose": "Offline cash sale",
				},
			},
		},
	}

	w1 := doJSONReq(router, http.MethodPost, "/api/v1/sync/commands:batch", ownerID, bizWS, batchBody, &ownerSess)
	require.Equal(t, http.StatusOK, w1.Code, w1.Body.String())

	var resp struct {
		Data struct {
			Results []struct {
				ClientCommandID  string `json:"client_command_id"`
				Status           string `json:"status"`
				ServerResourceID string `json:"server_resource_id"`
			} `json:"results"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w1.Body.Bytes(), &resp))
	require.Len(t, resp.Data.Results, 3)
	for _, r := range resp.Data.Results {
		require.Equal(t, "confirmed", r.Status, r.ClientCommandID)
		require.NotEmpty(t, r.ServerResourceID, r.ClientCommandID)
	}

	// Verify all 3 delta change events were written to workspace_change_events!
	delta, err := svc.ListWorkspaceChanges(ctx, bizWS, 0, 50)
	require.NoError(t, err)
	require.GreaterOrEqual(t, len(delta.Events), 3)

	// Verify pos.sale.create is exposed in GET /api/v1/offline/capabilities
	wCap := doJSONReq(router, http.MethodGet, "/api/v1/offline/capabilities", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, wCap.Code, wCap.Body.String())
	require.Contains(t, wCap.Body.String(), `"pos.sale.create"`)

	// Verify an ordinary online CreateSale also emits sale + stock change events for live SSE!
	beforeSeq := delta.LatestSeq
	_, err = svc.CreateSale(ctx, bizWS, ownerID, finance.CreateSaleInput{
		SaleDate: "2026-11-30", Currency: "NGN", TotalAmount: "5000", IdempotencyKey: fmt.Sprintf("online-sale-%d", suffix),
	})
	require.NoError(t, err)
	afterOnline, err := svc.ListWorkspaceChanges(ctx, bizWS, beforeSeq, 20)
	require.NoError(t, err)
	require.GreaterOrEqual(t, len(afterOnline.Events), 2, "Online CreateSale must emit sale + stock events")
}
