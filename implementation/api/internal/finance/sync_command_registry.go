package finance

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/rekordly/rekordly-api/internal/db"
)

type SyncCommandExecContext struct {
	WorkspaceCtx    WorkspaceContext
	Receipt         db.ClientCommandReceipt
	InstallID       string
	ClientCommandID string
	IdempotencyKey  string
	Started         time.Time
	Payload         json.RawMessage
}

type SyncCommandHandler func(ctx context.Context, s *Service, ec SyncCommandExecContext) SyncCommandResult

// SyncCommandRegistry is the pluggable command registry for POST /api/v1/sync/commands:batch.
// Any offline-capable module registers its command handler here without growing a central switch.
type SyncCommandRegistry struct {
	mu       sync.RWMutex
	handlers map[string]SyncCommandHandler
}

func NewSyncCommandRegistry() *SyncCommandRegistry {
	return &SyncCommandRegistry{handlers: make(map[string]SyncCommandHandler)}
}

func (r *SyncCommandRegistry) Register(cmdType string, h SyncCommandHandler) {
	norm := strings.ToLower(strings.TrimSpace(cmdType))
	if norm == "" || h == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.handlers[norm] = h
}

func (r *SyncCommandRegistry) Get(cmdType string) (SyncCommandHandler, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	h, ok := r.handlers[strings.ToLower(strings.TrimSpace(cmdType))]
	return h, ok
}

func defaultSyncCommandRegistry() *SyncCommandRegistry {
	reg := NewSyncCommandRegistry()

	reg.Register("money_draft.create", func(ctx context.Context, s *Service, ec SyncCommandExecContext) SyncCommandResult {
		var in MoneyRecordDraftInput
		if err := json.Unmarshal(ec.Payload, &in); err != nil {
			return s.finalizeReceiptConflict(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
				"failed_permanent", "INVALID_PAYLOAD", "Invalid money draft payload.", nil, []string{"save_draft", "discard_local_intent"}, nil, 400)
		}
		in.ClientCommandID = ec.ClientCommandID
		in.EntryMethod = "offline"
		draft, err := s.CreateMoneyRecordDraft(ctx, ec.WorkspaceCtx.WorkspaceID, ec.WorkspaceCtx.UserID, ec.WorkspaceCtx.Kind, in)
		if err != nil {
			return s.mapDomainErrorToReceipt(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started, err)
		}
		_, _ = s.RecordWorkspaceChange(ctx, ec.WorkspaceCtx.WorkspaceID, "money_draft", draft.ID, "created", nil)
		resBytes, _ := json.Marshal(draft)
		mappings := map[string]string{ec.ClientCommandID: strconv.FormatInt(draft.ID, 10)}
		return s.finalizeReceiptConfirmed(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
			"money_record_draft", strconv.FormatInt(draft.ID, 10), strconv.FormatInt(int64(draft.Version), 10), mappings, resBytes)
	})

	reg.Register("money_entry.confirm", func(ctx context.Context, s *Service, ec SyncCommandExecContext) SyncCommandResult {
		var in ConfirmMoneyRecordInput
		if err := json.Unmarshal(ec.Payload, &in); err != nil {
			return s.finalizeReceiptConflict(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
				"failed_permanent", "INVALID_PAYLOAD", "Invalid money entry confirmation payload.", nil, []string{"save_draft", "discard_local_intent"}, nil, 400)
		}
		confirmed, err := s.ConfirmMoneyRecord(ctx, ec.WorkspaceCtx.WorkspaceID, ec.WorkspaceCtx.UserID, ec.WorkspaceCtx.Kind, ec.IdempotencyKey, in)
		if err != nil {
			return s.mapDomainErrorToReceipt(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started, err)
		}
		_, _ = s.RecordWorkspaceChange(ctx, ec.WorkspaceCtx.WorkspaceID, "transaction", confirmed.Record.ID, "created", nil)
		resBytes, _ := json.Marshal(confirmed)
		mappings := map[string]string{ec.ClientCommandID: strconv.FormatInt(confirmed.Record.ID, 10)}
		return s.finalizeReceiptConfirmed(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
			"money_record", strconv.FormatInt(confirmed.Record.ID, 10), strconv.FormatInt(confirmed.Record.SyncVersion, 10), mappings, resBytes)
	})

	reg.Register("notification.mark_read", func(ctx context.Context, s *Service, ec SyncCommandExecContext) SyncCommandResult {
		var in struct {
			NotificationID int64 `json:"notification_id"`
		}
		if err := json.Unmarshal(ec.Payload, &in); err != nil || in.NotificationID <= 0 {
			return s.finalizeReceiptConflict(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
				"failed_permanent", "INVALID_PAYLOAD", "notification_id is required.", nil, []string{"discard_local_intent"}, nil, 400)
		}
		n, err := s.MarkMeNotificationRead(ctx, ec.WorkspaceCtx.UserID, in.NotificationID)
		if err != nil {
			return s.mapDomainErrorToReceipt(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started, err)
		}
		_, _ = s.RecordWorkspaceChange(ctx, ec.WorkspaceCtx.WorkspaceID, "notification", n.ID, "updated", nil)
		resBytes, _ := json.Marshal(n)
		return s.finalizeReceiptConfirmed(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
			"notification", strconv.FormatInt(n.ID, 10), "1", nil, resBytes)
	})

	reg.Register("transaction.create", func(ctx context.Context, s *Service, ec SyncCommandExecContext) SyncCommandResult {
		var in CreateTransactionInput
		if err := json.Unmarshal(ec.Payload, &in); err != nil {
			return s.finalizeReceiptConflict(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
				"failed_permanent", "INVALID_PAYLOAD", "Invalid transaction payload.", nil, []string{"save_draft", "discard_local_intent"}, nil, 400)
		}
		if in.IdempotencyKey == "" {
			in.IdempotencyKey = ec.IdempotencyKey
		}
		created, err := s.CreateTransaction(ctx, ec.WorkspaceCtx.WorkspaceID, ec.WorkspaceCtx.UserID, in)
		if err != nil {
			return s.mapDomainErrorToReceipt(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started, err)
		}
		_, _ = s.RecordWorkspaceChange(ctx, ec.WorkspaceCtx.WorkspaceID, "transaction", created.Transaction.ID, "created", nil)
		resBytes, _ := json.Marshal(created)
		mappings := map[string]string{ec.ClientCommandID: strconv.FormatInt(created.Transaction.ID, 10)}
		return s.finalizeReceiptConfirmed(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
			"transaction", strconv.FormatInt(created.Transaction.ID, 10), "1", mappings, resBytes)
	})

	reg.Register("catalogue.product.create", func(ctx context.Context, s *Service, ec SyncCommandExecContext) SyncCommandResult {
		var in CreateCatalogueItemInput
		if err := json.Unmarshal(ec.Payload, &in); err != nil {
			return s.finalizeReceiptConflict(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
				"failed_permanent", "INVALID_PAYLOAD", "Invalid product payload.", nil, []string{"save_draft", "discard_local_intent"}, nil, 400)
		}
		if in.IdempotencyKey == "" {
			in.IdempotencyKey = ec.IdempotencyKey
		}
		item, err := s.CreateCatalogueItem(ctx, ec.WorkspaceCtx.WorkspaceID, ec.WorkspaceCtx.UserID, in)
		if err != nil {
			return s.mapDomainErrorToReceipt(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started, err)
		}
		_, _ = s.RecordWorkspaceChange(ctx, ec.WorkspaceCtx.WorkspaceID, "product", item.ID, "created", nil)
		resBytes, _ := json.Marshal(item)
		mappings := map[string]string{ec.ClientCommandID: strconv.FormatInt(item.ID, 10)}
		return s.finalizeReceiptConfirmed(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
			"product", strconv.FormatInt(item.ID, 10), "1", mappings, resBytes)
	})

	reg.Register("counterparty.create", func(ctx context.Context, s *Service, ec SyncCommandExecContext) SyncCommandResult {
		var in CreateCounterpartyInput
		if err := json.Unmarshal(ec.Payload, &in); err != nil {
			return s.finalizeReceiptConflict(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
				"failed_permanent", "INVALID_PAYLOAD", "Invalid counterparty payload.", nil, []string{"save_draft", "discard_local_intent"}, nil, 400)
		}
		cp, err := s.CreateCounterparty(ctx, ec.WorkspaceCtx.WorkspaceID, in)
		if err != nil {
			return s.mapDomainErrorToReceipt(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started, err)
		}
		_, _ = s.RecordWorkspaceChange(ctx, ec.WorkspaceCtx.WorkspaceID, "counterparty", cp.ID, "created", nil)
		resBytes, _ := json.Marshal(cp)
		mappings := map[string]string{ec.ClientCommandID: strconv.FormatInt(cp.ID, 10)}
		return s.finalizeReceiptConfirmed(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
			"counterparty", strconv.FormatInt(cp.ID, 10), "1", mappings, resBytes)
	})

	reg.Register("sale.create", func(ctx context.Context, s *Service, ec SyncCommandExecContext) SyncCommandResult {
		var in CreateSaleInput
		if err := json.Unmarshal(ec.Payload, &in); err != nil {
			return s.finalizeReceiptConflict(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
				"failed_permanent", "INVALID_PAYLOAD", "Invalid sale payload.", nil, []string{"save_draft", "discard_local_intent"}, nil, 400)
		}
		if in.IdempotencyKey == "" {
			in.IdempotencyKey = ec.IdempotencyKey
		}
		sale, err := s.CreateSale(ctx, ec.WorkspaceCtx.WorkspaceID, ec.WorkspaceCtx.UserID, in)
		if err != nil {
			return s.mapDomainErrorToReceipt(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started, err)
		}
		_, _ = s.RecordWorkspaceChange(ctx, ec.WorkspaceCtx.WorkspaceID, "sale", sale.Sale.ID, "created", nil)
		_, _ = s.RecordWorkspaceChange(ctx, ec.WorkspaceCtx.WorkspaceID, "stock", sale.Sale.ID, "stock_changed", nil)
		resBytes, _ := json.Marshal(sale)
		mappings := map[string]string{ec.ClientCommandID: strconv.FormatInt(sale.Sale.ID, 10)}
		return s.finalizeReceiptConfirmed(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
			"sale", strconv.FormatInt(sale.Sale.ID, 10), "1", mappings, resBytes)
	})

	reg.Register("pos.sale.create", func(ctx context.Context, s *Service, ec SyncCommandExecContext) SyncCommandResult {
		var in CreatePosSaleInput
		if err := json.Unmarshal(ec.Payload, &in); err != nil {
			return s.finalizeReceiptConflict(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
				"failed_permanent", "INVALID_PAYLOAD", "Invalid POS sale payload.", nil, []string{"save_draft", "discard_local_intent"}, nil, 400)
		}
		if in.IdempotencyKey == "" {
			in.IdempotencyKey = ec.IdempotencyKey
		}
		res, err := s.CreatePosSale(ctx, ec.WorkspaceCtx.WorkspaceID, ec.WorkspaceCtx.UserID, in)
		if err != nil {
			return s.mapDomainErrorToReceipt(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started, err)
		}
		resBytes, _ := json.Marshal(res)
		mappings := map[string]string{ec.ClientCommandID: strconv.FormatInt(res.Sale.Sale.ID, 10)}
		return s.finalizeReceiptConfirmed(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
			"pos_sale", strconv.FormatInt(res.Sale.Sale.ID, 10), "1", mappings, resBytes)
	})

	reg.Register("invoice.create", func(ctx context.Context, s *Service, ec SyncCommandExecContext) SyncCommandResult {
		var in CreateInvoiceInput
		if err := json.Unmarshal(ec.Payload, &in); err != nil {
			return s.finalizeReceiptConflict(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
				"failed_permanent", "INVALID_PAYLOAD", "Invalid invoice payload.", nil, []string{"save_draft", "discard_local_intent"}, nil, 400)
		}
		if in.IdempotencyKey == "" {
			in.IdempotencyKey = ec.IdempotencyKey
		}
		inv, err := s.CreateInvoice(ctx, ec.WorkspaceCtx.WorkspaceID, ec.WorkspaceCtx.UserID, in)
		if err != nil {
			return s.mapDomainErrorToReceipt(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started, err)
		}
		_, _ = s.RecordWorkspaceChange(ctx, ec.WorkspaceCtx.WorkspaceID, "invoice", inv.Invoice.ID, "created", nil)
		resBytes, _ := json.Marshal(inv)
		mappings := map[string]string{ec.ClientCommandID: strconv.FormatInt(inv.Invoice.ID, 10)}
		return s.finalizeReceiptConfirmed(ctx, ec.WorkspaceCtx, ec.Receipt, ec.InstallID, ec.Started,
			"invoice", strconv.FormatInt(inv.Invoice.ID, 10), "1", mappings, resBytes)
	})

	return reg
}

var sharedSyncCommandRegistry = defaultSyncCommandRegistry()

func (s *Service) effectiveSyncCommandRegistry() *SyncCommandRegistry {
	if s.syncCommandRegistry != nil {
		return s.syncCommandRegistry
	}
	return sharedSyncCommandRegistry
}
