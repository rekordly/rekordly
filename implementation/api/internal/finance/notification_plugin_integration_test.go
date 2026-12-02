package finance_test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rekordly/rekordly-api/internal/auth"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/rekordly/rekordly-api/internal/notify"
	"github.com/stretchr/testify/require"
)

func TestNotificationPlugin_EmitTxRollbackSendsNothing(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()
	ws, user := createTestWorkspace(t, pool, fmt.Sprintf("notif-rb-%d", suffix))
	svc := finance.NewService(pool)

	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	dedupe := fmt.Sprintf("rb-test-%d", suffix)
	_, err = svc.EmitNotificationTx(ctx, tx, notify.Event{
		WorkspaceID:      ws,
		EventType:        "sale.paid",
		Category:         "finance",
		Title:            "Should Never Send",
		Body:             "Rolled back transaction",
		RecipientUserIDs: []int64{user},
		Channels:         notify.AllChannels,
		DedupeKey:        dedupe,
	})
	require.NoError(t, err)
	require.NoError(t, tx.Rollback(ctx))

	var cnt int
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM notification_outbox WHERE dedupe_key = $1`, dedupe).Scan(&cnt))
	require.Zero(t, cnt, "Rolled-back transaction must not leave any notification_outbox row")
}

func TestNotificationPlugin_MultiChannelFanOutPreferencesAndIsolation(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()

	// Mock WhatsApp Cloud API (200 OK)
	var waCalls int32
	waSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&waCalls, 1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"messages":[{"id":"wamid.test123"}]}`))
	}))
	defer waSrv.Close()

	// Mock FCM Push API (500 transient failure to prove per-channel isolation + retry scheduling)
	var fcmCalls int32
	fcmSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&fcmCalls, 1)
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte(`{"error":"upstream timeout"}`))
	}))
	defer fcmSrv.Close()

	emailSpy := &spyEmailProvider{}
	reg := notify.NewRegistry(
		notify.NewEmailChannelPlugin(emailSpy),
		notify.NewWhatsAppCloudPlugin("wa-token", "123456789", waSrv.URL, 5*time.Second),
		notify.NewPushChannelPlugin("proj-1", "fcm-token", fcmSrv.URL, 5*time.Second),
	)

	svc := finance.NewService(pool, finance.WithEmailProvider(emailSpy, "http://localhost:3000/share"), finance.WithNotificationRegistry(reg))
	authSvc, err := auth.NewService(pool, "test-secret-01234567890123456789012345678901", 24*time.Hour)
	require.NoError(t, err)

	ownerID, ownerSess := createTestAuthUserWithSession(t, pool, authSvc, "Notif Owner", fmt.Sprintf("notif-owner-%d@example.com", suffix))
	bizWS, _, _ := createBusinessWorkspaceWithOwner(t, pool, ownerID, "Notif Shop", fmt.Sprintf("notif-shop-%d", suffix))
	_, err = pool.Exec(ctx, `UPDATE users SET whatsapp_phone = '+2348012345678' WHERE id = $1`, ownerID)
	require.NoError(t, err)

	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `DELETE FROM billing_subjects WHERE owner_user_id = $1`, ownerID)
		_, _ = pool.Exec(ctx, `DELETE FROM workspaces WHERE id = $1`, bizWS)
		_, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ownerID)
	})

	router := newFullAccountRouter(pool, svc, authSvc)

	// 1. Check channels status endpoint
	wCh := doJSONReq(router, http.MethodGet, "/api/v1/notifications/channels", ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusOK, wCh.Code, wCh.Body.String())
	require.Contains(t, wCh.Body.String(), `"channel":"whatsapp"`)
	require.Contains(t, wCh.Body.String(), `"channel":"push"`)

	// 2. Register a Web Push endpoint via HTTP API
	wReg := doJSONReq(router, http.MethodPost, "/api/v1/me/push-endpoints", ownerID, bizWS, map[string]any{
		"platform": "web", "provider": "fcm", "endpoint_or_token": fmt.Sprintf("fcm-web-token-%d", suffix), "device_label": "Chrome Desktop",
	}, &ownerSess)
	require.Equal(t, http.StatusCreated, wReg.Code, wReg.Body.String())
	var epResp struct {
		Data struct {
			ID int64 `json:"id"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(wReg.Body.Bytes(), &epResp))
	require.Positive(t, epResp.Data.ID)

	// 3. Emit 1 event across ALL 4 channels (in_app, push, email, whatsapp)
	outboxID, err := svc.EmitNotification(ctx, notify.Event{
		WorkspaceID:      bizWS,
		EventType:        "sale.payment_received",
		Category:         "finance",
		Title:            "Payment received — ₦20,000",
		Body:             "Invoice #INV-104 was paid.",
		ActionURL:        "/sales/104",
		RecipientUserIDs: []int64{ownerID},
		Channels:         notify.AllChannels,
		DedupeKey:        fmt.Sprintf("pay-104-%d", suffix),
	})
	require.NoError(t, err)
	require.Positive(t, outboxID)

	// 4. Fan out & dispatch deliveries
	_, err = svc.FanOutPendingNotificationOutbox(ctx)
	require.NoError(t, err)
	_, err = svc.DispatchPendingNotificationDeliveries(ctx, 50)
	require.NoError(t, err)

	// Verify per-channel outcomes: in_app=sent, email=sent, whatsapp=sent, push=pending retry (isolated failure!)
	statusByChannel := map[string]string{}
	rows, err := pool.Query(ctx, `SELECT channel, status FROM notification_deliveries WHERE outbox_id = $1`, outboxID)
	require.NoError(t, err)
	for rows.Next() {
		var ch, st string
		require.NoError(t, rows.Scan(&ch, &st))
		statusByChannel[ch] = st
	}
	rows.Close()

	require.Equal(t, "sent", statusByChannel["in_app"])
	require.Equal(t, "sent", statusByChannel["email"])
	require.Equal(t, "sent", statusByChannel["whatsapp"])
	require.Equal(t, "pending", statusByChannel["push"], "Transient FCM 500 must schedule retry without failing other channels")
	require.Equal(t, int32(1), atomic.LoadInt32(&waCalls))
	require.Equal(t, int32(1), atomic.LoadInt32(&fcmCalls))
	require.Equal(t, 1, emailSpy.count())

	// 5. Mute finance on whatsapp via notification preferences -> next finance event skips whatsapp
	wPref := doJSONReq(router, http.MethodPut, "/api/v1/me/notification-preferences", ownerID, bizWS, map[string]any{
		"workspace_id": bizWS, "category": "finance", "channel": "whatsapp", "enabled": false,
	}, &ownerSess)
	require.Equal(t, http.StatusOK, wPref.Code, wPref.Body.String())

	outboxID2, err := svc.EmitNotification(ctx, notify.Event{
		WorkspaceID:      bizWS,
		EventType:        "sale.payment_received",
		Category:         "finance",
		Title:            "Payment received — ₦5,000",
		Body:             "Muted on WhatsApp.",
		RecipientUserIDs: []int64{ownerID},
		Channels:         notify.Channels(notify.ChannelInApp, notify.ChannelWhatsApp),
		DedupeKey:        fmt.Sprintf("pay-105-%d", suffix),
	})
	require.NoError(t, err)
	_, err = svc.FanOutPendingNotificationOutbox(ctx)
	require.NoError(t, err)

	var waDelivCount int
	require.NoError(t, pool.QueryRow(ctx, `SELECT COUNT(*) FROM notification_deliveries WHERE outbox_id = $1 AND channel = 'whatsapp'`, outboxID2).Scan(&waDelivCount))
	require.Zero(t, waDelivCount, "Muted whatsapp preference must suppress whatsapp delivery for finance")

	// 6. Unregister push device cleanly
	wDel := doJSONReq(router, http.MethodDelete, fmt.Sprintf("/api/v1/me/push-endpoints/%d", epResp.Data.ID), ownerID, bizWS, nil, &ownerSess)
	require.Equal(t, http.StatusNoContent, wDel.Code)
}

func TestNotificationHooks_PaymentReturnAndLowStockEmitOutbox(t *testing.T) {
	pool := testPool(t)
	ctx := context.Background()
	suffix := time.Now().UnixNano()
	ws, user := createTestWorkspace(t, pool, fmt.Sprintf("notif-hooks-%d", suffix))
	svc := finance.NewService(pool)

	acct, err := svc.CreateAccount(ctx, ws, finance.CreateAccountInput{Name: "Shop Bank", AccountType: "bank", Currency: "NGN", IsActive: true})
	require.NoError(t, err)
	cust, err := svc.CreateCounterparty(ctx, ws, finance.CreateCounterpartyInput{PartyType: "customer", Name: "Ada"})
	require.NoError(t, err)
	inv, err := svc.CreateInvoice(ctx, ws, user, finance.CreateInvoiceInput{
		CustomerID: cust.ID, IssueDate: "2026-12-01", DueDate: "2026-12-15", Currency: "NGN", Status: "finalized",
		Items: []finance.InvoiceItemInput{{Description: "Consulting", Quantity: 1, UnitPrice: "20000"}},
	})
	require.NoError(t, err)
	invID := inv.Invoice.ID

	// 1. Incoming payment triggers payment.received notification (in_app + push)
	pay, err := svc.CreatePayment(ctx, ws, user, finance.CreatePaymentInput{
		Direction: "incoming", Currency: "NGN", PaymentDate: "2026-12-02", TotalAmountMinor: 1000000,
		LinkedRecordType: "invoice", LinkedRecordID: &invID,
		PaymentLegs: []finance.PaymentLegInput{{MoneyAccountID: acct.ID, AmountMinor: 1000000}},
	})
	require.NoError(t, err)

	var payEventType string
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT event_type FROM notification_outbox
		WHERE workspace_id = $1 AND dedupe_key = $2`,
		ws, fmt.Sprintf("payment_received:%d", pay.Payment.ID)).Scan(&payEventType))
	require.Equal(t, "payment.received", payEventType)

	// 2. Sales return triggers sales_return.created notification (in_app + push)
	ret, err := svc.CreateSalesReturn(ctx, ws, user, finance.CreateSalesReturnInput{
		CustomerID: cust.ID, InvoiceID: invID, ReturnDate: "2026-12-02", Currency: "NGN",
		Reason: "Damaged item", ActionTaken: "customer_credit",
		Items: []finance.SalesReturnItemInput{{Description: "Consulting", Quantity: "1", UnitPriceMinor: 500000}},
	})
	require.NoError(t, err)

	var retEventType string
	require.NoError(t, pool.QueryRow(ctx, `
		SELECT event_type FROM notification_outbox
		WHERE workspace_id = $1 AND dedupe_key = $2`,
		ws, fmt.Sprintf("sales_return:%d", ret.SalesReturn.ID)).Scan(&retEventType))
	require.Equal(t, "sales_return.created", retEventType)
}
