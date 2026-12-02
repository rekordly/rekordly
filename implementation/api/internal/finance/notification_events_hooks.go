package finance

import (
	"context"
	"fmt"
	"time"

	"github.com/rekordly/rekordly-api/internal/db"
	"github.com/rekordly/rekordly-api/internal/notify"
)

func (s *Service) workspaceAdminUserIDs(ctx context.Context, workspaceID int64, fallbackUserID ...int64) []int64 {
	rows, err := s.pool.Query(ctx, `
		SELECT DISTINCT m.user_id
		FROM memberships m
		LEFT JOIN roles r ON r.id = m.role_id
		WHERE m.workspace_id = $1 AND m.status = 'active'
		  AND (m.is_owner = true OR r.code IN ('owner', 'admin', 'manager'))
		ORDER BY m.user_id ASC`, workspaceID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var uid int64
		if rows.Scan(&uid) == nil && uid > 0 {
			ids = append(ids, uid)
		}
	}
	if len(ids) == 0 {
		var ownerID int64
		if s.pool.QueryRow(ctx, `SELECT user_id FROM memberships WHERE workspace_id = $1 AND status = 'active' ORDER BY id ASC LIMIT 1`, workspaceID).Scan(&ownerID) == nil && ownerID > 0 {
			ids = append(ids, ownerID)
		}
	}
	if len(ids) == 0 && len(fallbackUserID) > 0 && fallbackUserID[0] > 0 {
		ids = append(ids, fallbackUserID[0])
	}
	return ids
}

func (s *Service) notifyPaymentReceived(ctx context.Context, workspaceID, actorUserID int64, p db.Payment) {
	if p.Direction != "incoming" {
		return
	}
	recipients := s.workspaceAdminUserIDs(ctx, workspaceID, actorUserID)
	if len(recipients) == 0 {
		return
	}
	amount := FormatMinorToMajor(p.TotalAmountMinor, int(p.CurrencyExponent))
	_, _ = s.EmitNotification(ctx, notify.Event{
		WorkspaceID:      workspaceID,
		EventType:        "payment.received",
		Category:         "finance",
		Severity:         "info",
		ResourceType:     "payment",
		ResourceID:       p.ID,
		ActionURL:        "/payments",
		Title:            fmt.Sprintf("Payment received — %s %s", p.Currency, amount),
		Body:             fmt.Sprintf("Received %s %s from %s.", p.Currency, amount, p.CounterpartyName),
		RecipientUserIDs: recipients,
		Channels:         notify.Channels(notify.ChannelInApp, notify.ChannelPush),
		DedupeKey:        fmt.Sprintf("payment_received:%d", p.ID),
	})
}

func (s *Service) notifyStorefrontOrderEvent(ctx context.Context, workspaceID, orderID int64, orderRef, eventType, title, body string) {
	recipients := s.workspaceAdminUserIDs(ctx, workspaceID)
	if len(recipients) == 0 {
		return
	}
	_, _ = s.EmitNotification(ctx, notify.Event{
		WorkspaceID:      workspaceID,
		EventType:        eventType,
		Category:         "delivery",
		Severity:         "info",
		ResourceType:     "storefront_order",
		ResourceID:       orderID,
		ActionURL:        fmt.Sprintf("/store/orders/%d", orderID),
		Title:            title,
		Body:             body,
		RecipientUserIDs: recipients,
		Channels:         notify.Channels(notify.ChannelInApp, notify.ChannelPush, notify.ChannelEmail),
		DedupeKey:        fmt.Sprintf("sf_order:%s:%d", eventType, orderID),
	})
}

func (s *Service) notifySalesReturnCreated(ctx context.Context, workspaceID, actorUserID int64, ret db.SalesReturn) {
	recipients := s.workspaceAdminUserIDs(ctx, workspaceID, actorUserID)
	if len(recipients) == 0 {
		return
	}
	amount := FormatMinorToMajor(ret.TotalAmountMinor, 2)
	_, _ = s.EmitNotification(ctx, notify.Event{
		WorkspaceID:      workspaceID,
		EventType:        "sales_return.created",
		Category:         "finance",
		Severity:         "warning",
		ResourceType:     "sales_return",
		ResourceID:       ret.ID,
		ActionURL:        "/sales",
		Title:            fmt.Sprintf("Sales return recorded — %s %s", ret.Currency, amount),
		Body:             fmt.Sprintf("Return %s (%s %s) was issued.", ret.ReturnNumber, ret.Currency, amount),
		RecipientUserIDs: recipients,
		Channels:         notify.Channels(notify.ChannelInApp, notify.ChannelPush),
		DedupeKey:        fmt.Sprintf("sales_return:%d", ret.ID),
	})
}

func (s *Service) notifyBillingEvent(ctx context.Context, subjectID int64, eventType, title, body, severity, dedupeKey string) {
	var ownerID, wsID int64
	if err := s.pool.QueryRow(ctx, `
		SELECT COALESCE(bs.owner_user_id, 0),
		       COALESCE(bs.workspace_id, (SELECT m.workspace_id FROM memberships m WHERE m.user_id = bs.owner_user_id AND m.status = 'active' ORDER BY m.id ASC LIMIT 1), 0)
		FROM billing_subjects bs
		WHERE bs.id = $1`, subjectID).Scan(&ownerID, &wsID); err != nil || ownerID == 0 || wsID == 0 {
		return
	}
	_, _ = s.EmitNotification(ctx, notify.Event{
		WorkspaceID:      wsID,
		EventType:        eventType,
		Category:         "billing",
		Severity:         severity,
		ResourceType:     "billing_subject",
		ResourceID:       subjectID,
		ActionURL:        "/billing",
		Title:            title,
		Body:             body,
		RecipientUserIDs: []int64{ownerID},
		Channels:         notify.Channels(notify.ChannelInApp, notify.ChannelEmail, notify.ChannelPush),
		DedupeKey:        dedupeKey,
	})
}

func (s *Service) notifyTeamMemberEvent(ctx context.Context, workspaceID, targetUserID int64, eventType, title, body, dedupeKey string) {
	if targetUserID <= 0 || workspaceID <= 0 {
		return
	}
	_, _ = s.EmitNotification(ctx, notify.Event{
		WorkspaceID:      workspaceID,
		EventType:        eventType,
		Category:         "team",
		Severity:         "info",
		ResourceType:     "membership",
		ResourceID:       targetUserID,
		ActionURL:        "/settings/team",
		Title:            title,
		Body:             body,
		RecipientUserIDs: []int64{targetUserID},
		Channels:         notify.Channels(notify.ChannelInApp, notify.ChannelEmail),
		DedupeKey:        dedupeKey,
	})
}

func (s *Service) notifyLowStockAfterSale(ctx context.Context, workspaceID int64) {
	recipients := s.workspaceAdminUserIDs(ctx, workspaceID)
	if len(recipients) == 0 {
		return
	}
	today := time.Now().UTC().Format("2006-01-02")
	rows, err := s.pool.Query(ctx, `
		SELECT ci.id, ci.name, COALESCE(SUM(ib.quantity_on_hand), 0)::float8 AS qty
		FROM catalogue_items ci
		LEFT JOIN inventory_balances ib ON ib.catalogue_item_id = ci.id AND ib.workspace_id = ci.workspace_id
		WHERE ci.workspace_id = $1
		  AND ci.kind = 'stock_tracked'
		  AND ci.is_active = true
		GROUP BY ci.id, ci.name, ci.reorder_point
		HAVING COALESCE(SUM(ib.quantity_on_hand), 0) <= COALESCE(NULLIF(ci.reorder_point, 0), 5)
		LIMIT 5`, workspaceID)
	if err != nil {
		return
	}
	defer rows.Close()
	for rows.Next() {
		var prodID int64
		var name string
		var qty float64
		if rows.Scan(&prodID, &name, &qty) != nil {
			continue
		}
		_, _ = s.EmitNotification(ctx, notify.Event{
			WorkspaceID:      workspaceID,
			EventType:        "inventory.low_stock",
			Category:         "inventory",
			Severity:         "warning",
			ResourceType:     "product",
			ResourceID:       prodID,
			ActionURL:        fmt.Sprintf("/products/%d", prodID),
			Title:            fmt.Sprintf("Low stock: %s", name),
			Body:             fmt.Sprintf("%s has %.0f left in stock.", name, qty),
			RecipientUserIDs: recipients,
			Channels:         notify.Channels(notify.ChannelInApp, notify.ChannelPush),
			DedupeKey:        fmt.Sprintf("low_stock:%d:%s", prodID, today),
		})
	}
}
