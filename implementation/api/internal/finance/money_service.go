package finance

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rekordly/rekordly-api/internal/ai"
	"github.com/rekordly/rekordly-api/internal/billing"
	"github.com/rekordly/rekordly-api/internal/cache"
	"github.com/rekordly/rekordly-api/internal/crypto"
	"github.com/rekordly/rekordly-api/internal/db"
	"github.com/rekordly/rekordly-api/internal/exports"
	"github.com/rekordly/rekordly-api/internal/notify"
	"github.com/rekordly/rekordly-api/internal/payments"
	"github.com/rekordly/rekordly-api/internal/shipping"
	"github.com/rekordly/rekordly-api/internal/storage"
)

var (
	ErrNotFound            = errors.New("record not found")
	ErrForbiddenAccount    = errors.New("account does not belong to workspace")
	ErrForbiddenCategory   = errors.New("category does not belong to workspace")
	ErrInvalidDirection    = errors.New("invalid transaction direction")
	ErrInvalidStatus       = errors.New("invalid transaction status")
	ErrCannotVoidNonPosted = errors.New("only posted transactions can be voided")
	ErrAlreadyVoided       = errors.New("transaction is already voided")
	ErrTransferSameAccount = errors.New("transfer destination must differ from source account")
	ErrLedgerUnbalanced    = errors.New("double-entry ledger postings do not balance")
	ErrDuplicateIdempotent = errors.New("duplicate request with different payload")
)

type Service struct {
	pool                       *pgxpool.Pool
	queries                    *db.Queries
	planLimitChecker           PlanLimitChecker
	evidenceUploader           EvidenceUploadAuthorizer
	dnsLookupTXT               func(string) ([]string, error)
	aiOrchestrator             *ai.Orchestrator
	paymentProvider            billing.PaymentProvider
	emailProvider              notify.EmailProvider
	guestShareBaseURL          string
	storefrontPaymentProviders map[string]payments.Provider
	shippingClient             shipping.Client
	platformCommissionPercent  float64
	beforeMarkPaidCommitHook   func(ctx context.Context, orderID int64) error
	dataEncryptionKey          string
	publicAPIBaseURL           string
	cacheStore                 cache.Store
	adminOpsToken              string
	notifyRegistry             *notify.Registry
	billingRegistry            *billing.Registry
	paymentRegistry            *payments.Registry
	shippingRegistry           *shipping.Registry
	aiRegistry                 *ai.ProviderRegistry
	storageRegistry            *storage.Registry
	exporterRegistry           *exports.Registry
	changeBroker               *changeBroker
	syncCommandRegistry        *SyncCommandRegistry
}

type ServiceOption func(*Service)

func WithNotificationRegistry(reg *notify.Registry) ServiceOption {
	return func(service *Service) {
		service.notifyRegistry = reg
	}
}

func WithBillingRegistry(reg *billing.Registry) ServiceOption {
	return func(service *Service) {
		service.billingRegistry = reg
		if reg != nil && service.paymentProvider == nil {
			if _, p, err := reg.Default(); err == nil {
				service.paymentProvider = p
			}
		}
	}
}

func WithPaymentRegistry(reg *payments.Registry) ServiceOption {
	return func(service *Service) {
		service.paymentRegistry = reg
		if reg != nil {
			if service.storefrontPaymentProviders == nil {
				service.storefrontPaymentProviders = make(map[string]payments.Provider)
			}
			for k, p := range reg.All() {
				service.storefrontPaymentProviders[k] = p
			}
		}
	}
}

func WithShippingRegistry(reg *shipping.Registry) ServiceOption {
	return func(service *Service) {
		service.shippingRegistry = reg
		if reg != nil && service.shippingClient == nil {
			if _, c, err := reg.Default(); err == nil {
				service.shippingClient = c
			}
		}
	}
}

func WithAIRegistry(reg *ai.ProviderRegistry) ServiceOption {
	return func(service *Service) { service.aiRegistry = reg }
}

func WithStorageRegistry(reg *storage.Registry) ServiceOption {
	return func(service *Service) { service.storageRegistry = reg }
}

func WithExporterRegistry(reg *exports.Registry) ServiceOption {
	return func(service *Service) { service.exporterRegistry = reg }
}

// GetSystemProvidersStatus returns active plugin status across all pluggable backend registries.
func (s *Service) GetSystemProvidersStatus() map[string]any {
	var billingStatuses []billing.GatewayStatus
	if s.billingRegistry != nil {
		billingStatuses = s.billingRegistry.Statuses()
	}
	var paymentStatuses []payments.ProviderStatus
	if s.paymentRegistry != nil {
		paymentStatuses = s.paymentRegistry.Statuses()
	}
	var shippingStatuses []shipping.ProviderStatus
	if s.shippingRegistry != nil {
		shippingStatuses = s.shippingRegistry.Statuses()
	}
	var aiStatuses []ai.ProviderStatus
	if s.aiRegistry != nil {
		aiStatuses = s.aiRegistry.Statuses()
	}
	var storageStatuses []storage.StoreStatus
	if s.storageRegistry != nil {
		storageStatuses = s.storageRegistry.Statuses()
	}
	var exportStatuses []exports.FormatStatus
	if s.exporterRegistry != nil {
		exportStatuses = s.exporterRegistry.Statuses()
	}
	return map[string]any{
		"notifications":       s.GetNotificationChannelsStatus(),
		"billing_gateways":    billingStatuses,
		"storefront_payments": paymentStatuses,
		"shipping_couriers":   shippingStatuses,
		"ai_providers":        aiStatuses,
		"object_storage":      storageStatuses,
		"report_exporters":    exportStatuses,
	}
}

func WithCacheStore(store cache.Store) ServiceOption {
	return func(service *Service) {
		service.cacheStore = store
	}
}

func WithAdminOpsToken(token string) ServiceOption {
	return func(service *Service) {
		service.adminOpsToken = strings.TrimSpace(token)
	}
}

// InvalidateSubjectCache clears cached entitlements for a billing subject.
func (s *Service) InvalidateSubjectCache(subjectID int64) {
	if s.cacheStore != nil && subjectID > 0 {
		s.cacheStore.Delete(fmt.Sprintf("ent:%d", subjectID))
	}
}

// InvalidateAllEntitlementCaches clears all cached entitlements and commercial mode.
func (s *Service) InvalidateAllEntitlementCaches() {
	if s.cacheStore != nil {
		s.cacheStore.DeletePrefix("ent:")
		s.cacheStore.Delete("commercial_mode")
	}
}

// InvalidatePlanCatalogueCache clears cached plan catalogue entries.
func (s *Service) InvalidatePlanCatalogueCache() {
	if s.cacheStore != nil {
		s.cacheStore.DeletePrefix("plans:")
	}
}

func WithDataEncryptionKey(key string) ServiceOption {
	return func(service *Service) {
		service.dataEncryptionKey = strings.TrimSpace(key)
	}
}

func WithPublicAPIBaseURL(baseURL string) ServiceOption {
	return func(service *Service) {
		service.publicAPIBaseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	}
}

func WithBeforeMarkPaidCommitHook(fn func(ctx context.Context, orderID int64) error) ServiceOption {
	return func(service *Service) {
		service.beforeMarkPaidCommitHook = fn
	}
}

func WithShippingClient(client shipping.Client) ServiceOption {
	return func(service *Service) {
		service.shippingClient = client
	}
}

func WithStorefrontPaymentProvider(provider payments.Provider) ServiceOption {
	return func(service *Service) {
		if service.storefrontPaymentProviders == nil {
			service.storefrontPaymentProviders = make(map[string]payments.Provider)
		}
		if provider != nil {
			service.storefrontPaymentProviders[provider.Key()] = provider
		}
	}
}

func WithPlatformCommissionPercent(pct float64) ServiceOption {
	return func(service *Service) {
		service.platformCommissionPercent = pct
	}
}

func WithEmailProvider(provider notify.EmailProvider, guestShareBaseURL string) ServiceOption {
	return func(service *Service) {
		service.emailProvider = provider
		service.guestShareBaseURL = strings.TrimRight(strings.TrimSpace(guestShareBaseURL), "/")
	}
}

func WithPaymentProvider(provider billing.PaymentProvider) ServiceOption {
	return func(service *Service) { service.paymentProvider = provider }
}

func WithAIOrchestrator(orch *ai.Orchestrator) ServiceOption {
	return func(service *Service) { service.aiOrchestrator = orch }
}

func WithCloudinaryEvidence(config CloudinaryEvidenceConfig) ServiceOption {
	return func(service *Service) { service.evidenceUploader = NewCloudinaryEvidenceAuthorizer(config) }
}

func WithStorefrontDNSLookup(fn func(string) ([]string, error)) ServiceOption {
	return func(service *Service) { service.dnsLookupTXT = fn }
}

func NewService(pool *pgxpool.Pool, options ...ServiceOption) *Service {
	service := &Service{
		pool:    pool,
		queries: db.New(pool),
	}
	for _, option := range options {
		option(service)
	}
	if service.dataEncryptionKey != "" {
		_ = crypto.SetKey(service.dataEncryptionKey)
	} else if crypto.ActiveKey() == "" {
		_ = crypto.SetKey(crypto.LocalDevDefaultKey)
	}
	return service
}

// ReencryptSecrets re-encrypts any legacy unprefixed or old-key-encrypted rows in
// merchant_payout_accounts.subaccount_ref, storefront_settings.shipbubble_api_key, and
// storefront_orders.public_token_enc using newKey (with the v1: prefix) inside a single transaction.
func ReencryptSecrets(ctx context.Context, pool *pgxpool.Pool, oldKey, newKey string) (int, error) {
	if _, err := crypto.EncryptSecret("probe", newKey); err != nil {
		return 0, fmt.Errorf("invalid new encryption key: %w", err)
	}
	if _, err := crypto.DecryptLegacySecret("", oldKey); err != nil {
		return 0, fmt.Errorf("invalid old encryption key: %w", err)
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := db.New(pool).WithTx(tx)

	updatedCount := 0
	reencryptValue := func(cipherVal string) (string, bool, error) {
		trimmed := strings.TrimSpace(cipherVal)
		if trimmed == "" {
			return "", false, nil
		}
		if strings.HasPrefix(trimmed, crypto.CiphertextVersionPrefix) {
			if _, err := crypto.DecryptSecret(trimmed, newKey); err == nil {
				return trimmed, false, nil // already encrypted with newKey and v1: prefix
			}
		}
		plain, err := crypto.DecryptLegacySecret(trimmed, oldKey)
		if err != nil {
			return "", false, err
		}
		reenc, err := crypto.EncryptSecret(plain, newKey)
		if err != nil {
			return "", false, err
		}
		return reenc, true, nil
	}

	payouts, err := q.ListAllMerchantPayoutAccountsForReencrypt(ctx)
	if err != nil {
		return 0, err
	}
	for _, p := range payouts {
		reenc, changed, rErr := reencryptValue(p.SubaccountRef)
		if rErr != nil {
			return 0, fmt.Errorf("reencrypt merchant_payout_accounts id=%d: %w", p.ID, rErr)
		}
		if changed {
			if err := q.UpdateMerchantPayoutAccountSubaccountRef(ctx, db.UpdateMerchantPayoutAccountSubaccountRefParams{
				WorkspaceID:   p.WorkspaceID,
				ID:            p.ID,
				SubaccountRef: reenc,
			}); err != nil {
				return 0, err
			}
			updatedCount++
		}
	}

	settings, err := q.ListAllStorefrontSettingsShipbubbleKeysForReencrypt(ctx)
	if err != nil {
		return 0, err
	}
	for _, st := range settings {
		if !st.ShipbubbleApiKey.Valid {
			continue
		}
		reenc, changed, rErr := reencryptValue(st.ShipbubbleApiKey.String)
		if rErr != nil {
			return 0, fmt.Errorf("reencrypt storefront_settings storefront_id=%d: %w", st.StorefrontID, rErr)
		}
		if changed {
			if err := q.UpdateStorefrontSettingsShipbubbleKeyOnly(ctx, db.UpdateStorefrontSettingsShipbubbleKeyOnlyParams{
				WorkspaceID:      st.WorkspaceID,
				StorefrontID:     st.StorefrontID,
				ShipbubbleApiKey: pgtype.Text{String: reenc, Valid: true},
			}); err != nil {
				return 0, err
			}
			updatedCount++
		}
	}

	orders, err := q.ListAllStorefrontOrdersPublicTokensForReencrypt(ctx)
	if err != nil {
		return 0, err
	}
	for _, ord := range orders {
		if !ord.PublicTokenEnc.Valid {
			continue
		}
		reenc, changed, rErr := reencryptValue(ord.PublicTokenEnc.String)
		if rErr != nil {
			return 0, fmt.Errorf("reencrypt storefront_orders id=%d: %w", ord.ID, rErr)
		}
		if changed {
			if err := q.UpdateStorefrontOrderPublicTokenEnc(ctx, db.UpdateStorefrontOrderPublicTokenEncParams{
				WorkspaceID:    ord.WorkspaceID,
				ID:             ord.ID,
				PublicTokenEnc: pgtype.Text{String: reenc, Valid: true},
			}); err != nil {
				return 0, err
			}
			updatedCount++
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return updatedCount, nil
}

// ---------------- Money Accounts ----------------

type CreateAccountInput struct {
	Name           string `json:"name" binding:"required"`
	AccountType    string `json:"account_type" binding:"required"` // cash, bank, mobile_wallet, clearing, other
	Currency       string `json:"currency"`
	OpeningBalance int64  `json:"opening_balance_minor"`
	OpeningAmount  string `json:"opening_balance"` // optional major decimal string
	IsActive       bool   `json:"is_active"`
}

func (s *Service) CreateAccount(ctx context.Context, workspaceID int64, in CreateAccountInput) (db.MoneyAccount, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return db.MoneyAccount{}, errors.New("account name is required")
	}
	accType := strings.ToLower(strings.TrimSpace(in.AccountType))
	switch accType {
	case "cash", "bank", "mobile_wallet", "card", "credit", "clearing", "other":
	default:
		return db.MoneyAccount{}, errors.New("invalid account type")
	}

	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "NGN"
	}
	exponent := int32(CurrencyExponent(currency))

	if in.OpeningAmount != "" {
		parsed, err := ParseMajorToMinor(in.OpeningAmount, int(exponent))
		if err != nil {
			return db.MoneyAccount{}, err
		}
		in.OpeningBalance = parsed
	}

	limit, err := s.activeResourceLimit(ctx, workspaceID, FeatAccountsActiveMax)
	if err != nil {
		return db.MoneyAccount{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.MoneyAccount{}, err
	}
	defer tx.Rollback(ctx)
	if err := checkMoneyAccountCapacity(ctx, tx, workspaceID, limit); err != nil {
		return db.MoneyAccount{}, err
	}
	account, err := s.queries.WithTx(tx).CreateMoneyAccount(ctx, db.CreateMoneyAccountParams{
		WorkspaceID:         workspaceID,
		Name:                name,
		AccountType:         accType,
		Currency:            currency,
		CurrencyExponent:    exponent,
		OpeningBalanceMinor: in.OpeningBalance,
		CurrentBalanceMinor: in.OpeningBalance,
		IsActive:            true,
	})
	if err != nil {
		return db.MoneyAccount{}, err
	}
	return account, tx.Commit(ctx)
}

func (s *Service) ListAccounts(ctx context.Context, workspaceID int64) ([]db.MoneyAccount, error) {
	return s.queries.ListMoneyAccounts(ctx, db.ListMoneyAccountsParams{
		WorkspaceID: workspaceID,
		IsActive:    pgtype.Bool{Valid: false},
	})
}

func (s *Service) GetAccount(ctx context.Context, workspaceID, accountID int64) (db.MoneyAccount, error) {
	acc, err := s.queries.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{
		ID:          accountID,
		WorkspaceID: workspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return db.MoneyAccount{}, ErrNotFound
	}
	return acc, err
}

// ---------------- Categories ----------------

type CreateCategoryInput struct {
	Name         string `json:"name" binding:"required"`
	Direction    string `json:"direction" binding:"required"` // money_in, money_out, both
	Scope        string `json:"scope"`                        // personal, business, both
	AccountClass string `json:"account_class"`                // income, expense, asset, liability, equity
	// ParentID files the new category as a sub-category. It takes the parent's
	// direction, scope and accounting class.
	ParentID *int64 `json:"parent_id"`
}

func (s *Service) CreateCategory(ctx context.Context, workspaceID int64, in CreateCategoryInput) (db.Category, error) {
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return db.Category{}, errors.New("category name is required")
	}
	dir := strings.ToLower(strings.TrimSpace(in.Direction))
	switch dir {
	case "money_in", "money_out", "both":
	default:
		return db.Category{}, ErrInvalidDirection
	}

	scope := strings.ToLower(strings.TrimSpace(in.Scope))
	if scope == "" {
		scope = "both"
	}

	accClass := strings.ToLower(strings.TrimSpace(in.AccountClass))
	if accClass == "" {
		if dir == "money_in" {
			accClass = "income"
		} else {
			accClass = "expense"
		}
	}

	limit, err := s.activeResourceLimit(ctx, workspaceID, FeatCategoriesCustomMax)
	if err != nil {
		return db.Category{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return db.Category{}, err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `SELECT id FROM workspaces WHERE id = $1 FOR UPDATE`, workspaceID); err != nil {
		return db.Category{}, err
	}
	q := s.queries.WithTx(tx)
	if in.ParentID != nil && *in.ParentID > 0 {
		category, err := s.createSubCategory(ctx, tx, q, workspaceID, name, *in.ParentID, limit)
		if err != nil {
			return db.Category{}, err
		}
		return category, tx.Commit(ctx)
	}
	if err := checkCustomCategoryCapacity(ctx, tx, workspaceID, limit); err != nil {
		return db.Category{}, err
	}

	category, err := q.CreateCategory(ctx, db.CreateCategoryParams{
		WorkspaceID:  workspaceID,
		Name:         name,
		Direction:    dir,
		Scope:        scope,
		AccountClass: accClass,
		IsSystem:     false,
		IsActive:     true,
	})
	if err != nil {
		return db.Category{}, err
	}
	return category, tx.Commit(ctx)
}

// createSubCategory adds a user-typed sub-category under a main category. Typing a
// name that already exists under the same parent returns that sub-category.
func (s *Service) createSubCategory(ctx context.Context, tx pgx.Tx, q *db.Queries, workspaceID int64, name string, parentID, limit int64) (db.Category, error) {
	parent, err := q.GetCategoryByID(ctx, db.GetCategoryByIDParams{ID: parentID, WorkspaceID: workspaceID})
	if isNoRows(err) {
		return db.Category{}, ErrForbiddenCategory
	}
	if err != nil {
		return db.Category{}, err
	}
	if parent.ParentID.Valid {
		return db.Category{}, errors.New("choose a main category for this sub-category")
	}
	if found, err := q.GetCategoryByNameAndDirection(ctx, db.GetCategoryByNameAndDirectionParams{
		WorkspaceID: workspaceID,
		Lower:       strings.ToLower(name),
		Direction:   parent.Direction,
	}); err == nil {
		if found.ParentID.Valid && found.ParentID.Int64 == parent.ID {
			return found, nil
		}
		return db.Category{}, fmt.Errorf("%q is already a category. Pick it from the list instead", found.Name)
	} else if !isNoRows(err) {
		return db.Category{}, err
	}
	if err := checkCustomCategoryCapacity(ctx, tx, workspaceID, limit); err != nil {
		return db.Category{}, err
	}
	return q.CreateChildCategory(ctx, db.CreateChildCategoryParams{
		WorkspaceID:  workspaceID,
		Name:         name,
		Direction:    parent.Direction,
		Scope:        parent.Scope,
		AccountClass: parent.AccountClass,
		IsSystem:     false,
		DisplayOrder: 1000,
		ParentID:     pgtype.Int8{Int64: parent.ID, Valid: true},
	})
}

func (s *Service) ListCategories(ctx context.Context, workspaceID int64, direction, scope string) ([]db.Category, error) {
	var dirParam pgtype.Text
	if direction != "" {
		dirParam = pgtype.Text{String: direction, Valid: true}
	}
	var scopeParam pgtype.Text
	if scope != "" {
		scopeParam = pgtype.Text{String: scope, Valid: true}
	}
	return s.queries.ListCategories(ctx, db.ListCategoriesParams{
		WorkspaceID: workspaceID,
		Direction:   dirParam,
		Scope:       scopeParam,
		IsActive:    pgtype.Bool{Bool: true, Valid: true},
	})
}

func (s *Service) SeedDefaultCategories(ctx context.Context, workspaceID int64, spaceKind string) error {
	if spaceKind != "personal" && spaceKind != "business" {
		return errors.New("default categories require a personal or business workspace")
	}
	return s.ensureDefaultCategories(ctx, workspaceID, spaceKind)
}

// ---------------- Money Transactions ----------------

type AttachmentInput struct {
	StorageKey string `json:"storage_key" binding:"required"`
	FileName   string `json:"file_name" binding:"required"`
	SizeBytes  int64  `json:"size_bytes" binding:"required"`
	MimeType   string `json:"mime_type" binding:"required"`
	SHA256Hash string `json:"sha256_hash" binding:"required"`
}

type CreateTransactionInput struct {
	Direction            string            `json:"direction" binding:"required"` // money_in, money_out, transfer
	Status               string            `json:"status"`                       // draft or posted (default posted)
	AmountMinor          int64             `json:"amount_minor"`
	AmountMajor          string            `json:"amount"` // optional major string e.g. "100.50"
	Currency             string            `json:"currency"`
	EffectiveDate        string            `json:"effective_date" binding:"required"` // YYYY-MM-DD
	MoneyAccountID       int64             `json:"money_account_id" binding:"required"`
	DestinationAccountID *int64            `json:"destination_account_id"` // required for transfer
	CategoryID           *int64            `json:"category_id"`
	CounterpartyID       *int64            `json:"counterparty_id"`
	CounterpartyName     string            `json:"counterparty_name"`
	Purpose              string            `json:"purpose"`
	Notes                string            `json:"notes"`
	Reference            string            `json:"reference"`
	IdempotencyKey       string            `json:"idempotency_key"`
	Attachments          []AttachmentInput `json:"attachments"`
	// Optional non-stock itemized rows (e.g. "3 x Yam @ 2500"). Never alters inventory/stock.
	Items []MoneyTransactionItemInput `json:"items"`
	// Charges kept on the form (bank fee, stamp duty…). Posted only with a posted record.
	Charges []PaymentChargeInput `json:"charges"`
}

type TransactionDetail struct {
	Transaction db.MoneyTransaction       `json:"transaction"`
	Items       []MoneyTransactionItemDTO `json:"items"`
	Attachments []db.AttachmentsMetadatum `json:"attachments"`
	LedgerEntry *db.LedgerEntry           `json:"ledger_entry,omitempty"`
	LedgerLines []db.LedgerLine           `json:"ledger_lines,omitempty"`
	Charges     []db.PaymentCharge        `json:"charges"`
}

func (s *Service) CreateTransaction(ctx context.Context, workspaceID, userID int64, in CreateTransactionInput) (TransactionDetail, error) {
	// Idempotency check
	idempKey := strings.TrimSpace(in.IdempotencyKey)
	if idempKey != "" {
		existing, err := s.queries.GetMoneyTransactionByIdempotency(ctx, db.GetMoneyTransactionByIdempotencyParams{
			WorkspaceID:    workspaceID,
			IdempotencyKey: pgtype.Text{String: idempKey, Valid: true},
		})
		if err == nil {
			return s.GetTransaction(ctx, workspaceID, existing.ID)
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return TransactionDetail{}, err
		}
	}

	status := strings.ToLower(strings.TrimSpace(in.Status))
	posting := status == "" || status == "posted"
	var limit int64
	if posting {
		var err error
		limit, err = s.activeResourceLimit(ctx, workspaceID, FeatRecordsConfirmedMonthly)
		if err != nil {
			return TransactionDetail{}, err
		}
	}

	// Execute within database transaction
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return TransactionDetail{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	q := s.queries.WithTx(tx)
	if posting {
		if err := checkRecordCapacity(ctx, tx, q, workspaceID, limit); err != nil {
			return TransactionDetail{}, err
		}
	}
	detail, err := s.createTransactionInTx(ctx, q, workspaceID, userID, in)
	if err != nil {
		return TransactionDetail{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return TransactionDetail{}, fmt.Errorf("commit transaction: %w", err)
	}

	return detail, nil
}

// createTransactionInTx shares normal Records posting with workflows that also
// need to commit their own state in the same database transaction.
func (s *Service) createTransactionInTx(ctx context.Context, qtx *db.Queries, workspaceID, userID int64, in CreateTransactionInput) (TransactionDetail, error) {
	idempKey := strings.TrimSpace(in.IdempotencyKey)
	// Validate direction
	dir := strings.ToLower(strings.TrimSpace(in.Direction))
	switch dir {
	case "money_in", "money_out", "transfer":
	default:
		return TransactionDetail{}, ErrInvalidDirection
	}

	status := strings.ToLower(strings.TrimSpace(in.Status))
	if status == "" {
		status = "posted"
	}
	if status != "draft" && status != "posted" {
		return TransactionDetail{}, ErrInvalidStatus
	}

	currency := strings.ToUpper(strings.TrimSpace(in.Currency))
	if currency == "" {
		currency = "NGN"
	}
	exponent := CurrencyExponent(currency)

	// Normalize optional non-stock itemized rows first so their sum can supply amountMinor.
	normItems, itemsTotalMinor, err := normalizeTransactionItems(in.Items, exponent)
	if err != nil {
		return TransactionDetail{}, err
	}

	// Validate amount
	amountMinor := in.AmountMinor
	if in.AmountMajor != "" {
		parsed, err := ParseMajorToMinor(in.AmountMajor, exponent)
		if err != nil {
			return TransactionDetail{}, err
		}
		amountMinor = parsed
	}
	if amountMinor <= 0 && itemsTotalMinor > 0 {
		amountMinor = itemsTotalMinor
	}
	if amountMinor <= 0 {
		return TransactionDetail{}, ErrNegativeAmount
	}
	charges, _, err := normalizePaymentCharges(in.Charges, exponent)
	if err != nil {
		return TransactionDetail{}, err
	}

	// Validate date
	effDate, err := time.Parse("2006-01-02", strings.TrimSpace(in.EffectiveDate))
	if err != nil {
		return TransactionDetail{}, fmt.Errorf("invalid effective date (expected YYYY-MM-DD): %w", err)
	}

	// Validate money account ownership
	sourceAcc, err := qtx.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{
		ID:          in.MoneyAccountID,
		WorkspaceID: workspaceID,
	})
	if err != nil {
		return TransactionDetail{}, ErrForbiddenAccount
	}

	var destAccID pgtype.Int8
	if dir == "transfer" {
		if in.DestinationAccountID == nil || *in.DestinationAccountID <= 0 {
			if status != "draft" {
				return TransactionDetail{}, errors.New("destination account is required for transfer")
			}
		} else {
			if *in.DestinationAccountID == in.MoneyAccountID {
				return TransactionDetail{}, ErrTransferSameAccount
			}
			destAcc, err := qtx.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{
				ID:          *in.DestinationAccountID,
				WorkspaceID: workspaceID,
			})
			if err != nil {
				return TransactionDetail{}, errors.New("destination account does not belong to workspace")
			}
			destAccID = pgtype.Int8{Int64: destAcc.ID, Valid: true}
		}
	}

	var catID pgtype.Int8
	if in.CategoryID != nil && *in.CategoryID > 0 {
		cat, err := qtx.GetCategoryByID(ctx, db.GetCategoryByIDParams{
			ID:          *in.CategoryID,
			WorkspaceID: workspaceID,
		})
		if err != nil {
			return TransactionDetail{}, ErrForbiddenCategory
		}
		catID = pgtype.Int8{Int64: cat.ID, Valid: true}
	}

	var counterpartyID pgtype.Int8
	counterpartyName := strings.TrimSpace(in.CounterpartyName)
	if in.CounterpartyID != nil && *in.CounterpartyID > 0 {
		cp, err := qtx.GetCounterpartyByID(ctx, db.GetCounterpartyByIDParams{
			ID:          *in.CounterpartyID,
			WorkspaceID: workspaceID,
		})
		if err != nil {
			return TransactionDetail{}, ErrForbiddenParty
		}
		counterpartyID = pgtype.Int8{Int64: cp.ID, Valid: true}
		if counterpartyName == "" {
			counterpartyName = cp.Name
		}
	}

	purpose := strings.TrimSpace(in.Purpose)
	if purpose == "" {
		purpose = "other"
	}

	var postedAt pgtype.Timestamptz
	if status == "posted" {
		postedAt = pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true}
	}

	var idempParam pgtype.Text
	if idempKey != "" {
		idempParam = pgtype.Text{String: idempKey, Valid: true}
	}

	txnRecord, err := qtx.CreateMoneyTransaction(ctx, db.CreateMoneyTransactionParams{
		WorkspaceID:          workspaceID,
		Direction:            dir,
		Status:               status,
		AmountMinor:          amountMinor,
		Currency:             currency,
		CurrencyExponent:     int32(exponent),
		EffectiveDate:        pgtype.Date{Time: effDate, Valid: true},
		MoneyAccountID:       pgtype.Int8{Int64: sourceAcc.ID, Valid: true},
		DestinationAccountID: destAccID,
		CategoryID:           catID,
		CounterpartyID:       counterpartyID,
		CounterpartyName:     optionalPgText(counterpartyName),
		Purpose:              purpose,
		Notes:                optionalPgText(in.Notes),
		Reference:            optionalPgText(in.Reference),
		IdempotencyKey:       idempParam,
		CreatedByUserID:      pgtype.Int8{Int64: userID, Valid: true},
		PostedAt:             postedAt,
	})
	if err != nil {
		return TransactionDetail{}, fmt.Errorf("create transaction record: %w", err)
	}

	var ledgerEntry *db.LedgerEntry
	var ledgerLines []db.LedgerLine

	// If posted, perform balance changes and double-entry ledger postings atomically
	if status == "posted" {
		entry, lines, err := s.createBalancedLedger(ctx, qtx, workspaceID, txnRecord, sourceAcc)
		if err != nil {
			return TransactionDetail{}, err
		}
		ledgerEntry = entry
		ledgerLines = lines
	}
	savedCharges := []db.PaymentCharge{}
	if status == "posted" && len(charges) > 0 {
		if savedCharges, err = postTransactionCharges(ctx, qtx, workspaceID, txnRecord, sourceAcc, charges); err != nil {
			return TransactionDetail{}, err
		}
	}

	// Attachments metadata
	var attachments []db.AttachmentsMetadatum
	for _, att := range in.Attachments {
		savedAtt, err := qtx.CreateAttachmentMetadata(ctx, db.CreateAttachmentMetadataParams{
			WorkspaceID:   workspaceID,
			TransactionID: pgtype.Int8{Int64: txnRecord.ID, Valid: true},
			StorageKey:    att.StorageKey,
			FileName:      att.FileName,
			FileSizeBytes: att.SizeBytes,
			MimeType:      att.MimeType,
			Sha256Hash:    att.SHA256Hash,
		})
		if err != nil {
			return TransactionDetail{}, fmt.Errorf("record attachment metadata: %w", err)
		}
		attachments = append(attachments, savedAtt)
	}

	// Persist optional non-stock itemized rows atomically with the transaction.
	savedItemRows := make([]db.MoneyTransactionItem, 0, len(normItems))
	for _, it := range normItems {
		row, iErr := qtx.CreateMoneyTransactionItem(ctx, db.CreateMoneyTransactionItemParams{
			WorkspaceID:        workspaceID,
			MoneyTransactionID: txnRecord.ID,
			Position:           it.Position,
			ItemName:           it.ItemName,
			Quantity:           it.Quantity,
			UnitRateMinor:      it.UnitRateMinor,
			LineTotalMinor:     it.LineTotalMinor,
		})
		if iErr != nil {
			return TransactionDetail{}, fmt.Errorf("record transaction item: %w", iErr)
		}
		savedItemRows = append(savedItemRows, row)
	}

	return TransactionDetail{
		Transaction: txnRecord,
		Items:       toMoneyTransactionItemDTOs(savedItemRows),
		Attachments: attachments,
		LedgerEntry: ledgerEntry,
		LedgerLines: ledgerLines,
		Charges:     savedCharges,
	}, nil
}

// createBalancedLedger creates balanced double-entry ledger postings for a posted money transaction.
func (s *Service) createBalancedLedger(ctx context.Context, qtx *db.Queries, workspaceID int64, txn db.MoneyTransaction, sourceAcc db.MoneyAccount) (*db.LedgerEntry, []db.LedgerLine, error) {
	entry, err := qtx.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
		WorkspaceID:      workspaceID,
		SourceType:       "money_transaction",
		SourceID:         txn.ID,
		EntryDate:        txn.EffectiveDate,
		Currency:         txn.Currency,
		CurrencyExponent: txn.CurrencyExponent,
		Description:      optionalPgText(txn.Notes.String),
	})
	if err != nil {
		return nil, nil, fmt.Errorf("create ledger entry: %w", err)
	}

	var lines []db.LedgerLine

	switch txn.Direction {
	case "money_in":
		// Debit: Money Account (Asset)
		line1, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID,
			WorkspaceID:   workspaceID,
			AccountID:     pgtype.Int8{Int64: sourceAcc.ID, Valid: true},
			AccountClass:  "asset",
			DebitMinor:    txn.AmountMinor,
			CreditMinor:   0,
			Description:   optionalPgText("Deposit to " + sourceAcc.Name),
		})
		if err != nil {
			return nil, nil, err
		}
		lines = append(lines, line1)

		// Credit: Revenue / Income Category
		line2, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID,
			WorkspaceID:   workspaceID,
			AccountID:     pgtype.Int8{Valid: false},
			AccountClass:  "revenue",
			DebitMinor:    0,
			CreditMinor:   txn.AmountMinor,
			Description:   optionalPgText("Income category: " + txn.Purpose),
		})
		if err != nil {
			return nil, nil, err
		}
		lines = append(lines, line2)

		// Update money account balance (+ amount)
		_, err = qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  sourceAcc.ID,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: txn.AmountMinor,
		})
		if err != nil {
			return nil, nil, err
		}

	case "money_out":
		// Debit: Expense Category
		line1, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID,
			WorkspaceID:   workspaceID,
			AccountID:     pgtype.Int8{Valid: false},
			AccountClass:  "expense",
			DebitMinor:    txn.AmountMinor,
			CreditMinor:   0,
			Description:   optionalPgText("Expense category: " + txn.Purpose),
		})
		if err != nil {
			return nil, nil, err
		}
		lines = append(lines, line1)

		// Credit: Money Account (Asset)
		line2, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID,
			WorkspaceID:   workspaceID,
			AccountID:     pgtype.Int8{Int64: sourceAcc.ID, Valid: true},
			AccountClass:  "asset",
			DebitMinor:    0,
			CreditMinor:   txn.AmountMinor,
			Description:   optionalPgText("Disbursement from " + sourceAcc.Name),
		})
		if err != nil {
			return nil, nil, err
		}
		lines = append(lines, line2)

		// Update money account balance (- amount)
		_, err = qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  sourceAcc.ID,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: -txn.AmountMinor,
		})
		if err != nil {
			return nil, nil, err
		}

	case "transfer":
		if !txn.DestinationAccountID.Valid {
			return nil, nil, errors.New("destination account is required for transfer")
		}
		destAcc, err := qtx.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{
			ID:          txn.DestinationAccountID.Int64,
			WorkspaceID: workspaceID,
		})
		if err != nil {
			return nil, nil, err
		}

		// Debit: Destination Account (Asset)
		line1, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID,
			WorkspaceID:   workspaceID,
			AccountID:     pgtype.Int8{Int64: destAcc.ID, Valid: true},
			AccountClass:  "asset",
			DebitMinor:    txn.AmountMinor,
			CreditMinor:   0,
			Description:   optionalPgText("Transfer to " + destAcc.Name),
		})
		if err != nil {
			return nil, nil, err
		}
		lines = append(lines, line1)

		// Credit: Source Account (Asset)
		line2, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: entry.ID,
			WorkspaceID:   workspaceID,
			AccountID:     pgtype.Int8{Int64: sourceAcc.ID, Valid: true},
			AccountClass:  "asset",
			DebitMinor:    0,
			CreditMinor:   txn.AmountMinor,
			Description:   optionalPgText("Transfer from " + sourceAcc.Name),
		})
		if err != nil {
			return nil, nil, err
		}
		lines = append(lines, line2)

		// Update source account (- amount)
		_, err = qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  sourceAcc.ID,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: -txn.AmountMinor,
		})
		if err != nil {
			return nil, nil, err
		}

		// Update destination account (+ amount)
		_, err = qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  destAcc.ID,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: txn.AmountMinor,
		})
		if err != nil {
			return nil, nil, err
		}
	}

	// Verify ledger balance atomically
	var totalDebit, totalCredit int64
	for _, l := range lines {
		totalDebit += l.DebitMinor
		totalCredit += l.CreditMinor
	}
	if totalDebit != totalCredit || totalDebit != txn.AmountMinor {
		return nil, nil, fmt.Errorf("%w: debit %d != credit %d", ErrLedgerUnbalanced, totalDebit, totalCredit)
	}

	return &entry, lines, nil
}

// VoidTransaction marks an existing posted transaction as voided, creates an opposite reversal transaction,
// reverses money account balance changes, and records balanced reversal ledger lines.
func (s *Service) VoidTransaction(ctx context.Context, workspaceID, userID, transactionID int64, reason string) (TransactionDetail, error) {
	reason = strings.TrimSpace(reason)
	if reason == "" {
		return TransactionDetail{}, errors.New("void reason is required")
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return TransactionDetail{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	qtx := s.queries.WithTx(tx)

	// Fetch transaction
	origTxn, err := qtx.GetMoneyTransactionByID(ctx, db.GetMoneyTransactionByIDParams{
		ID:          transactionID,
		WorkspaceID: workspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return TransactionDetail{}, ErrNotFound
	} else if err != nil {
		return TransactionDetail{}, err
	}

	if origTxn.Status == "voided" || origTxn.IsVoid {
		return TransactionDetail{}, ErrAlreadyVoided
	}
	if origTxn.Status != "posted" {
		return TransactionDetail{}, ErrCannotVoidNonPosted
	}

	// 1. Mark original transaction voided
	voidedTxn, err := qtx.VoidMoneyTransaction(ctx, db.VoidMoneyTransactionParams{
		ID:          origTxn.ID,
		WorkspaceID: workspaceID,
		VoidReason:  pgtype.Text{String: reason, Valid: true},
	})
	if err != nil {
		return TransactionDetail{}, fmt.Errorf("void original transaction: %w", err)
	}

	// 2. Create reversal transaction
	reversalTxn, err := qtx.CreateReversalTransaction(ctx, db.CreateReversalTransactionParams{
		WorkspaceID:          workspaceID,
		Direction:            origTxn.Direction,
		AmountMinor:          origTxn.AmountMinor,
		Currency:             origTxn.Currency,
		CurrencyExponent:     origTxn.CurrencyExponent,
		EffectiveDate:        pgtype.Date{Time: time.Now().UTC(), Valid: true},
		MoneyAccountID:       origTxn.MoneyAccountID,
		DestinationAccountID: origTxn.DestinationAccountID,
		CategoryID:           origTxn.CategoryID,
		CounterpartyID:       origTxn.CounterpartyID,
		CounterpartyName:     origTxn.CounterpartyName,
		Purpose:              "reversal",
		Notes:                pgtype.Text{String: "Reversal of txn #" + fmt.Sprint(origTxn.ID) + ": " + reason, Valid: true},
		Reference:            origTxn.Reference,
		ReversalOfID:         pgtype.Int8{Int64: origTxn.ID, Valid: true},
		CreatedByUserID:      pgtype.Int8{Int64: userID, Valid: true},
	})
	if err != nil {
		return TransactionDetail{}, fmt.Errorf("create reversal transaction: %w", err)
	}

	// 3. Create reversal ledger entry with swapped debits and credits
	revEntry, err := qtx.CreateLedgerEntry(ctx, db.CreateLedgerEntryParams{
		WorkspaceID:      workspaceID,
		SourceType:       "reversal",
		SourceID:         reversalTxn.ID,
		EntryDate:        pgtype.Date{Time: time.Now().UTC(), Valid: true},
		Currency:         origTxn.Currency,
		CurrencyExponent: origTxn.CurrencyExponent,
		Description:      pgtype.Text{String: "Reversal of entry for txn #" + fmt.Sprint(origTxn.ID), Valid: true},
	})
	if err != nil {
		return TransactionDetail{}, fmt.Errorf("create reversal ledger entry: %w", err)
	}

	var revLines []db.LedgerLine

	// Reverse balance changes & ledger lines based on direction
	switch origTxn.Direction {
	case "money_in":
		// Original: Debit Bank, Credit Income.
		// Reversal: Debit Income, Credit Bank.
		line1, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: revEntry.ID,
			WorkspaceID:   workspaceID,
			AccountID:     pgtype.Int8{Valid: false},
			AccountClass:  "revenue",
			DebitMinor:    origTxn.AmountMinor,
			CreditMinor:   0,
			Description:   optionalPgText("Reversal of income"),
		})
		if err != nil {
			return TransactionDetail{}, err
		}
		revLines = append(revLines, line1)

		line2, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: revEntry.ID,
			WorkspaceID:   workspaceID,
			AccountID:     origTxn.MoneyAccountID,
			AccountClass:  "asset",
			DebitMinor:    0,
			CreditMinor:   origTxn.AmountMinor,
			Description:   optionalPgText("Reversal bank deduction"),
		})
		if err != nil {
			return TransactionDetail{}, err
		}
		revLines = append(revLines, line2)

		// Deduct from bank balance
		_, err = qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  origTxn.MoneyAccountID.Int64,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: -origTxn.AmountMinor,
		})
		if err != nil {
			return TransactionDetail{}, err
		}

	case "money_out":
		// Original: Debit Expense, Credit Bank.
		// Reversal: Debit Bank, Credit Expense.
		line1, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: revEntry.ID,
			WorkspaceID:   workspaceID,
			AccountID:     origTxn.MoneyAccountID,
			AccountClass:  "asset",
			DebitMinor:    origTxn.AmountMinor,
			CreditMinor:   0,
			Description:   optionalPgText("Reversal refund to bank"),
		})
		if err != nil {
			return TransactionDetail{}, err
		}
		revLines = append(revLines, line1)

		line2, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: revEntry.ID,
			WorkspaceID:   workspaceID,
			AccountID:     pgtype.Int8{Valid: false},
			AccountClass:  "expense",
			DebitMinor:    0,
			CreditMinor:   origTxn.AmountMinor,
			Description:   optionalPgText("Reversal of expense"),
		})
		if err != nil {
			return TransactionDetail{}, err
		}
		revLines = append(revLines, line2)

		// Add back to bank balance
		_, err = qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  origTxn.MoneyAccountID.Int64,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: origTxn.AmountMinor,
		})
		if err != nil {
			return TransactionDetail{}, err
		}

	case "transfer":
		// Original: Debit Dest, Credit Source.
		// Reversal: Debit Source, Credit Dest.
		line1, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: revEntry.ID,
			WorkspaceID:   workspaceID,
			AccountID:     origTxn.MoneyAccountID,
			AccountClass:  "asset",
			DebitMinor:    origTxn.AmountMinor,
			CreditMinor:   0,
			Description:   optionalPgText("Reversal refund to source account"),
		})
		if err != nil {
			return TransactionDetail{}, err
		}
		revLines = append(revLines, line1)

		line2, err := qtx.CreateLedgerLine(ctx, db.CreateLedgerLineParams{
			LedgerEntryID: revEntry.ID,
			WorkspaceID:   workspaceID,
			AccountID:     origTxn.DestinationAccountID,
			AccountClass:  "asset",
			DebitMinor:    0,
			CreditMinor:   origTxn.AmountMinor,
			Description:   optionalPgText("Reversal deduction from dest account"),
		})
		if err != nil {
			return TransactionDetail{}, err
		}
		revLines = append(revLines, line2)

		// Source account balance +
		_, err = qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  origTxn.MoneyAccountID.Int64,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: origTxn.AmountMinor,
		})
		if err != nil {
			return TransactionDetail{}, err
		}

		// Destination account balance -
		_, err = qtx.UpdateMoneyAccountBalance(ctx, db.UpdateMoneyAccountBalanceParams{
			ID:                  origTxn.DestinationAccountID.Int64,
			WorkspaceID:         workspaceID,
			CurrentBalanceMinor: -origTxn.AmountMinor,
		})
		if err != nil {
			return TransactionDetail{}, err
		}
	}

	// Verify balanced reversal lines
	var totalDebit, totalCredit int64
	for _, l := range revLines {
		totalDebit += l.DebitMinor
		totalCredit += l.CreditMinor
	}
	if totalDebit != totalCredit || totalDebit != origTxn.AmountMinor {
		return TransactionDetail{}, fmt.Errorf("%w: reversal debit %d != credit %d", ErrLedgerUnbalanced, totalDebit, totalCredit)
	}
	// Charges taken with the record go back too.
	if err := reverseTransactionCharges(ctx, qtx, workspaceID, origTxn, reversalTxn.ID); err != nil {
		return TransactionDetail{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return TransactionDetail{}, fmt.Errorf("commit void transaction: %w", err)
	}

	return TransactionDetail{
		Transaction: voidedTxn,
		LedgerEntry: &revEntry,
		LedgerLines: revLines,
	}, nil
}

func (s *Service) GetTransaction(ctx context.Context, workspaceID, transactionID int64) (TransactionDetail, error) {
	txn, err := s.queries.GetMoneyTransactionByID(ctx, db.GetMoneyTransactionByIDParams{
		ID:          transactionID,
		WorkspaceID: workspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return TransactionDetail{}, ErrNotFound
	} else if err != nil {
		return TransactionDetail{}, err
	}

	attachments, err := s.queries.ListAttachmentsByTransactionID(ctx, db.ListAttachmentsByTransactionIDParams{
		TransactionID: pgtype.Int8{Int64: txn.ID, Valid: true},
		WorkspaceID:   workspaceID,
	})
	if err != nil {
		return TransactionDetail{}, err
	}
	charges, err := s.queries.ListPaymentChargesByTransaction(ctx, db.ListPaymentChargesByTransactionParams{
		WorkspaceID: workspaceID, MoneyTransactionID: pgtype.Int8{Int64: txn.ID, Valid: true},
	})
	if err != nil {
		return TransactionDetail{}, err
	}

	var ledgerEntry *db.LedgerEntry
	var ledgerLines []db.LedgerLine
	entry, err := s.queries.GetLedgerEntryBySource(ctx, db.GetLedgerEntryBySourceParams{
		WorkspaceID: workspaceID,
		SourceType:  "money_transaction",
		SourceID:    txn.ID,
	})
	if err == nil {
		ledgerEntry = &entry
		lines, err := s.queries.GetLedgerLinesByEntryID(ctx, db.GetLedgerLinesByEntryIDParams{
			LedgerEntryID: entry.ID,
			WorkspaceID:   workspaceID,
		})
		if err != nil {
			return TransactionDetail{}, err
		}
		ledgerLines = lines
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return TransactionDetail{}, err
	}

	itemRows, err := s.queries.ListMoneyTransactionItems(ctx, db.ListMoneyTransactionItemsParams{
		WorkspaceID:        workspaceID,
		MoneyTransactionID: txn.ID,
	})
	if err != nil {
		return TransactionDetail{}, err
	}

	return TransactionDetail{
		Transaction: txn,
		Items:       toMoneyTransactionItemDTOs(itemRows),
		Attachments: attachments,
		LedgerEntry: ledgerEntry,
		LedgerLines: ledgerLines,
		Charges:     charges,
	}, nil
}

type ListTransactionsFilter struct {
	Search    string `form:"search"`
	FromDate  string `form:"from"`
	ToDate    string `form:"to"`
	Status    string `form:"status"`
	Direction string `form:"direction"`
	BeforeID  int64  `form:"before_id"`
	Limit     int32  `form:"limit"`
}

func (s *Service) ListTransactions(ctx context.Context, workspaceID int64, f ListTransactionsFilter) ([]db.MoneyTransaction, error) {
	limit := f.Limit
	if limit <= 0 || limit > 100 {
		limit = 50
	}

	var fromDateParam, toDateParam pgtype.Date
	if f.FromDate != "" {
		if t, err := time.Parse("2006-01-02", f.FromDate); err == nil {
			fromDateParam = pgtype.Date{Time: t, Valid: true}
		}
	}
	if f.ToDate != "" {
		if t, err := time.Parse("2006-01-02", f.ToDate); err == nil {
			toDateParam = pgtype.Date{Time: t, Valid: true}
		}
	}

	var statusParam, dirParam pgtype.Text
	if f.Status != "" {
		statusParam = pgtype.Text{String: f.Status, Valid: true}
	}
	if f.Direction != "" {
		dirParam = pgtype.Text{String: f.Direction, Valid: true}
	}

	var beforeIDParam pgtype.Int8
	if f.BeforeID > 0 {
		beforeIDParam = pgtype.Int8{Int64: f.BeforeID, Valid: true}
	}

	return s.queries.ListMoneyTransactions(ctx, db.ListMoneyTransactionsParams{
		Search:      searchParam(f.Search),
		WorkspaceID: workspaceID,
		Limit:       limit,
		FromDate:    fromDateParam,
		ToDate:      toDateParam,
		Status:      statusParam,
		Direction:   dirParam,
		BeforeID:    beforeIDParam,
	})
}

func optionalPgText(val string) pgtype.Text {
	val = strings.TrimSpace(val)
	if val == "" {
		return pgtype.Text{Valid: false}
	}
	return pgtype.Text{String: val, Valid: true}
}

func (s *Service) activeResourceLimit(ctx context.Context, workspaceID int64, feature FeatureKey) (int64, error) {
	subject, _, err := s.ResolveSubjectForWorkspace(ctx, workspaceID)
	if err != nil {
		return 0, err
	}
	snapshot, err := s.ResolveEntitlements(ctx, subject.ID)
	if err != nil {
		return 0, err
	}
	return snapshot.Features[feature].IntValue, nil
}

func checkMoneyAccountCapacity(ctx context.Context, tx pgx.Tx, workspaceID, limit int64) error {
	if limit < 0 {
		return nil
	}
	if _, err := tx.Exec(ctx, `SELECT id FROM workspaces WHERE id = $1 FOR UPDATE`, workspaceID); err != nil {
		return err
	}
	var count int64
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM money_accounts WHERE workspace_id = $1 AND is_active`, workspaceID).Scan(&count); err != nil {
		return err
	}
	if count >= limit {
		return ErrPlanLimitReached
	}
	return nil
}

func checkCustomCategoryCapacity(ctx context.Context, tx pgx.Tx, workspaceID, limit int64) error {
	if limit < 0 {
		return nil
	}
	var count int64
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM categories WHERE workspace_id = $1 AND is_active AND NOT is_system`, workspaceID).Scan(&count); err != nil {
		return err
	}
	if count >= limit {
		return ErrPlanLimitReached
	}
	return nil
}
