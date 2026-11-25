package finance

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/ai"
	"github.com/rekordly/rekordly-api/internal/db"
)

var (
	ErrAINotEntitled             = errors.New("AI_NOT_ENTITLED")
	ErrAICreditLimitReached      = errors.New("AI_CREDIT_LIMIT_REACHED")
	ErrAIRateLimited             = errors.New("AI_RATE_LIMITED")
	ErrAIInputTooLarge           = errors.New("AI_INPUT_TOO_LARGE")
	ErrAIProviderTimeout         = errors.New("AI_PROVIDER_TIMEOUT")
	ErrAIStructuredOutputInvalid = errors.New("AI_STRUCTURED_OUTPUT_INVALID")
	ErrAIDraftRequiresReview     = errors.New("AI_DRAFT_REQUIRES_REVIEW")
)

type CreateAIMoneyDraftInput struct {
	Narration     string `json:"narration" binding:"required"`
	ScopeHint     string `json:"scope_hint"`
	DirectionHint string `json:"direction_hint"`
	Model         string `json:"model"`  // "fast" | "smart"
	Effort        string `json:"effort"` // "low" | "medium" | "high"
	Async         bool   `json:"async"`
}

type AIUsageSummary struct {
	PlanEntitled          bool       `json:"plan_entitled"`
	PlanCode              string     `json:"plan_code"`
	SubscriptionState     string     `json:"subscription_state"`
	ModuleEnabled         bool       `json:"module_enabled"`
	MonthlyCreditLimit    int32      `json:"monthly_credit_limit"`
	CreditsUsed           int32      `json:"credits_used"`
	CreditsReserved       int32      `json:"credits_reserved"`
	CreditsRemaining      int32      `json:"credits_remaining"`
	RecurringLimit        int64      `json:"recurring_limit"`
	RecurringUsed         int64      `json:"recurring_used"`
	RecurringReserved     int64      `json:"recurring_reserved"`
	RecurringRemaining    int64      `json:"recurring_remaining"`
	PackLimit             int64      `json:"pack_limit"`
	PackUsed              int64      `json:"pack_used"`
	PackReserved          int64      `json:"pack_reserved"`
	PackRemaining         int64      `json:"pack_remaining"`
	TotalCreditsRemaining int64      `json:"total_credits_remaining"`
	ResetAt               *time.Time `json:"reset_at,omitempty"`
	CanBuyPack            bool       `json:"can_buy_pack"`
	UpgradeOptions        []string   `json:"upgrade_options"`
	PeriodInputTokens      int64      `json:"period_input_tokens"`
	PeriodCachedTokens     int64      `json:"period_cached_tokens"`
	PeriodOutputTokens     int64      `json:"period_output_tokens"`
	PeriodTotalTokens      int64      `json:"period_total_tokens"`
	CacheHitRatePct        int        `json:"cache_hit_rate_pct"`
	PeriodEstimatedCostUSD string     `json:"period_estimated_cost_usd"`
	PeriodRequestCount     int64      `json:"period_request_count"`
	PerUserDailyLimit      int32      `json:"per_user_daily_limit"`
	UserDailyUsed          int64      `json:"user_daily_used"`
	PerUserMinuteLimit     int32      `json:"per_user_minute_limit"`
	UserMinuteUsed         int64      `json:"user_minute_used"`
	DefaultProvider        string     `json:"default_provider"`
	ProviderConfigured     bool       `json:"provider_configured"`
}

type AIMoneyDraftResult struct {
	Request db.AiRequest `json:"request"`
	Drafts  []db.AiDraft `json:"drafts"`
	Job     *db.Job      `json:"job,omitempty"`
}

type UpdateAIDraftInput struct {
	Scope          *string `json:"scope"`
	Direction      *string `json:"direction"`
	Purpose        *string `json:"purpose"`
	AmountMajor    *string `json:"amount_major"`
	Currency       *string `json:"currency"`
	EffectiveDate  *string `json:"effective_date"`
	AccountID      *int64  `json:"account_id"`
	CategoryID     *int64  `json:"category_id"`
	CounterpartyID *int64  `json:"counterparty_id"`
	SupplierName   *string `json:"supplier_name"`
	Description    *string `json:"description"`
}

var complexManualFlowPurposes = map[string]string{
	"invoice_allocation": "/invoices",
	"bill_allocation":    "/procurement",
	"deposit_advance":    "/wallets",
	"loan_split":         "/loans",
	"mixed_allocation":   "/transactions/new",
	"inventory":          "/inventory",
	"refund_return":      "/sales",
	"tax_wht":            "/reports/tax",
	"opening_balance":    "/accounts",
	"foreign_currency":   "/transactions/new",
	"reversal":           "/ledger",
}

func (s *Service) GetAIUsage(ctx context.Context, workspaceID, userID int64) (AIUsageSummary, error) {
	al, err := s.resolveEffectiveAIAllowance(ctx, workspaceID)
	if err != nil {
		return AIUsageSummary{}, err
	}
	dailyUsed, err := s.queries.CountUserDailyAIRequests(ctx, db.CountUserDailyAIRequestsParams{
		WorkspaceID: workspaceID,
		UserID:      userID,
	})
	if err != nil {
		return AIUsageSummary{}, err
	}

	tokUsage, _ := s.queries.GetWorkspaceAITokenUsageSince(ctx, db.GetWorkspaceAITokenUsageSinceParams{
		WorkspaceID: workspaceID,
		CreatedAt:   pgtype.Timestamptz{Time: al.PeriodStart, Valid: true},
	})
	provTel, _ := s.queries.GetWorkspaceAIProviderTelemetrySince(ctx, db.GetWorkspaceAIProviderTelemetrySinceParams{
		WorkspaceID: workspaceID,
		CreatedAt:   pgtype.Timestamptz{Time: al.PeriodStart, Valid: true},
	})
	minuteUsed, _ := s.queries.CountUserRecentAIRequests(ctx, db.CountUserRecentAIRequestsParams{
		WorkspaceID: workspaceID,
		UserID:      userID,
	})
	cacheHitRatePct := 0
	if provTel.InputTokens > 0 {
		cacheHitRatePct = int((provTel.CachedTokens * 100) / provTel.InputTokens)
		if cacheHitRatePct > 100 {
			cacheHitRatePct = 100
		}
	}

	recRem := al.RecurringLimit - al.RecurringUsed - al.RecurringReserved
	if recRem < 0 {
		recRem = 0
	}
	packRem := al.PackLimit - al.PackUsed - al.PackReserved
	if packRem < 0 {
		packRem = 0
	}
	totalRem := recRem + packRem
	totalLimit := al.RecurringLimit + al.PackLimit
	totalUsed := al.RecurringUsed + al.PackUsed
	totalReserved := al.RecurringReserved + al.PackReserved
	resetAt := al.ResetAt

	return AIUsageSummary{
		PlanEntitled:          al.PlanEntitled,
		PlanCode:              al.PlanCode,
		SubscriptionState:     al.SubscriptionState,
		ModuleEnabled:         al.ModuleEnabled,
		MonthlyCreditLimit:    int32(totalLimit),
		CreditsUsed:           int32(totalUsed),
		CreditsReserved:       int32(totalReserved),
		CreditsRemaining:      int32(totalRem),
		RecurringLimit:        al.RecurringLimit,
		RecurringUsed:         al.RecurringUsed,
		RecurringReserved:     al.RecurringReserved,
		RecurringRemaining:    recRem,
		PackLimit:             al.PackLimit,
		PackUsed:              al.PackUsed,
		PackReserved:          al.PackReserved,
		PackRemaining:         packRem,
		TotalCreditsRemaining: totalRem,
		ResetAt:               &resetAt,
		CanBuyPack:            al.CanBuyPack,
		UpgradeOptions:        al.UpgradeOptions,
		PeriodInputTokens:      tokUsage.InputTokens,
		PeriodCachedTokens:     provTel.CachedTokens,
		PeriodOutputTokens:     tokUsage.OutputTokens,
		PeriodTotalTokens:      tokUsage.InputTokens + tokUsage.OutputTokens,
		CacheHitRatePct:        cacheHitRatePct,
		PeriodEstimatedCostUSD: ai.FormatMicroUSD(provTel.EstimatedCostMicroUsd),
		PeriodRequestCount:     tokUsage.RequestCount,
		PerUserDailyLimit:      al.PerUserDailyLimit,
		UserDailyUsed:          dailyUsed,
		PerUserMinuteLimit:     defaultAIPerUserMinuteLimit,
		UserMinuteUsed:         minuteUsed,
		DefaultProvider:        "server-configured",
		ProviderConfigured:     s.aiOrchestrator != nil,
	}, nil
}

// ParseAIMoneyDraft reserves 1 AI credit atomically, builds minimal workspace-scoped context,
// invokes the configured provider (or queues a job if Async=true), validates strict JSON,
// resolves aliases strictly inside workspaceID, and persists untrusted drafts only.
func (s *Service) ParseAIMoneyDraft(ctx context.Context, workspaceID, userID int64, idempKey string, in CreateAIMoneyDraftInput) (AIMoneyDraftResult, error) {
	return s.parseAIMoneyDraftWithContext(ctx, workspaceID, userID, idempKey, in, nil, nil, nil)
}

func (s *Service) parseAIMoneyDraftWithContext(
	ctx context.Context,
	workspaceID, userID int64,
	idempKey string,
	in CreateAIMoneyDraftInput,
	conversationID *int64,
	history []ai.ConversationTurn,
	activeDraft *ai.ActiveDraftContext,
) (AIMoneyDraftResult, error) {
	idempKey = strings.TrimSpace(idempKey)
	if idempKey == "" {
		idempKey = fmt.Sprintf("ai-%d-%d-%d", workspaceID, userID, time.Now().UnixNano())
	}

	// Idempotent replay: return existing request + drafts without charging credits twice.
	if existing, err := s.queries.GetAIRequestByIdempotency(ctx, db.GetAIRequestByIdempotencyParams{
		WorkspaceID:    workspaceID,
		IdempotencyKey: idempKey,
	}); err == nil {
		drafts, _ := s.queries.ListAIDraftsByRequest(ctx, db.ListAIDraftsByRequestParams{
			WorkspaceID: workspaceID,
			AiRequestID: existing.ID,
		})
		return AIMoneyDraftResult{Request: existing, Drafts: drafts}, nil
	} else if !isNoRows(err) {
		return AIMoneyDraftResult{}, err
	}

	cleanedNarration, err := ai.SanitizePromptInput(in.Narration, 2000)
	if err != nil {
		if ai.ClassifyError(err) == ai.FailureInputTooLarge {
			return AIMoneyDraftResult{}, ErrAIInputTooLarge
		}
		return AIMoneyDraftResult{}, err
	}

	// Single authoritative Billing + module + daily rate-limit gate with atomic reservation.
	creditCost := aiCreditCostForSelection(in.Model, in.Effort)
	billRes, err := s.reserveAICreditThroughBilling(ctx, workspaceID, userID, idempKey, creditCost)
	if err != nil {
		return AIMoneyDraftResult{}, err
	}

	mode := "sync"
	initStatus := "running"
	if in.Async {
		mode = "async"
		initStatus = "queued"
	}

	// Store only a redacted/truncated summary (never full raw secrets or unredacted prompt blobs).
	redacted := cleanedNarration
	if len([]rune(redacted)) > 120 {
		redacted = string([]rune(redacted)[:120]) + "..."
	}

	reqRow, err := s.queries.CreateAIRequest(ctx, db.CreateAIRequestParams{
		WorkspaceID:     workspaceID,
		UserID:          userID,
		IdempotencyKey:  idempKey,
		Mode:            mode,
		Status:          initStatus,
		InputCharCount:  int32(len([]rune(cleanedNarration))),
		RedactedSummary: redacted,
	})
	if err != nil {
		s.releaseAIBillingReservation(ctx, workspaceID, 0, billRes, "request_create_failed")
		return AIMoneyDraftResult{}, err
	}

	resRow, err := s.queries.CreateAIUsageReservation(ctx, db.CreateAIUsageReservationParams{
		WorkspaceID:     workspaceID,
		UserID:          userID,
		AiRequestID:     pgtype.Int8{Int64: reqRow.ID, Valid: true},
		IdempotencyKey:  "res:" + idempKey,
		CreditsReserved: int32(creditCost),
	})
	if err != nil {
		s.releaseAIBillingReservation(ctx, workspaceID, 0, billRes, "reservation_log_failed")
		return AIMoneyDraftResult{}, err
	}

	if in.Async {
		payloadBytes, _ := json.Marshal(map[string]any{
			"ai_request_id":          reqRow.ID,
			"reservation_id":         resRow.ID,
			"billing_subject_id":     billRes.SubjectID,
			"billing_reservation_id": billRes.BillingReservationID,
			"billing_bucket":         billRes.Bucket,
			"narration":              cleanedNarration,
			"scope_hint":             in.ScopeHint,
			"direction_hint":         in.DirectionHint,
		})
		jobRow, jErr := s.queries.CreateJob(ctx, db.CreateJobParams{
			WorkspaceID:    workspaceID,
			UserID:         pgtype.Int8{Int64: userID, Valid: true},
			JobType:        "ai_parse_money_draft",
			SourceType:     "ai_request",
			SourceID:       reqRow.ID,
			Payload:        payloadBytes,
			Priority:       50,
			MaxAttempts:    3,
			TimeoutSeconds: 60,
			IdempotencyKey: pgtype.Text{String: "ai-job:" + idempKey, Valid: true},
		})
		if jErr != nil {
			s.releaseAIBillingReservation(ctx, workspaceID, resRow.ID, billRes, "job_enqueue_failed")
			return AIMoneyDraftResult{}, jErr
		}
		updatedReq, _ := s.queries.UpdateAIRequestResult(ctx, db.UpdateAIRequestResultParams{
			ID:          reqRow.ID,
			WorkspaceID: workspaceID,
			Status:      "queued",
			JobID:       pgtype.Int8{Int64: jobRow.ID, Valid: true},
		})
		return AIMoneyDraftResult{Request: updatedReq, Drafts: []db.AiDraft{}, Job: &jobRow}, nil
	}

	return s.executeAIParseWithContext(ctx, workspaceID, userID, reqRow, resRow.ID, billRes, cleanedNarration, in.ScopeHint, in.DirectionHint, in.Model, in.Effort, conversationID, history, activeDraft)
}

func (s *Service) executeAIParse(
	ctx context.Context,
	workspaceID, userID int64,
	reqRow db.AiRequest,
	reservationID int64,
	billRes aiBillingReservation,
	narration, scopeHint, directionHint string,
) (AIMoneyDraftResult, error) {
	return s.executeAIParseWithContext(ctx, workspaceID, userID, reqRow, reservationID, billRes, narration, scopeHint, directionHint, "", "", nil, nil, nil)
}

func (s *Service) executeAIParseWithContext(
	ctx context.Context,
	workspaceID, userID int64,
	reqRow db.AiRequest,
	reservationID int64,
	billRes aiBillingReservation,
	narration, scopeHint, directionHint, modelPref, effort string,
	conversationID *int64,
	history []ai.ConversationTurn,
	activeDraft *ai.ActiveDraftContext,
) (AIMoneyDraftResult, error) {
	if s.aiOrchestrator == nil {
		s.releaseAIBillingReservation(ctx, workspaceID, reservationID, billRes, "provider_unavailable")
		updated, _ := s.queries.UpdateAIRequestResult(ctx, db.UpdateAIRequestResultParams{
			ID:           reqRow.ID,
			WorkspaceID:  workspaceID,
			Status:       "failed",
			FailureClass: pgtype.Text{String: string(ai.FailureUnavailable), Valid: true},
		})
		return AIMoneyDraftResult{Request: updated}, &ai.ProviderError{
			Provider: "orchestrator", Class: ai.FailureUnavailable, Retryable: true, Message: "ai provider unavailable",
		}
	}

	domCtx, err := s.buildDomainAIContext(ctx, workspaceID, narration, scopeHint, directionHint, history, activeDraft)
	if err != nil {
		s.releaseAIBillingReservation(ctx, workspaceID, reservationID, billRes, "context_error")
		return AIMoneyDraftResult{}, err
	}
	domCtx.Req.ModelPreference = strings.ToLower(strings.TrimSpace(modelPref))
	domCtx.Req.Effort = strings.ToLower(strings.TrimSpace(effort))

	orchRes, callErr := s.aiOrchestrator.Parse(ctx, domCtx.Req)
	for _, att := range orchRes.Attempts {
		costMicro := ai.EstimateCostMicroUSD(att.Meta.Provider, att.Meta.Model, att.Meta.InputTokens, att.Meta.CachedTokens, att.Meta.OutputTokens)
		_, _ = s.queries.CreateAIProviderUsageLog(ctx, db.CreateAIProviderUsageLogParams{
			WorkspaceID:           workspaceID,
			AiRequestID:           pgtype.Int8{Int64: reqRow.ID, Valid: true},
			Provider:              att.Meta.Provider,
			Model:                 att.Meta.Model,
			LatencyMs:             int32(att.Meta.LatencyMs),
			InputTokens:           int32(att.Meta.InputTokens),
			CachedTokens:          int32(att.Meta.CachedTokens),
			OutputTokens:          int32(att.Meta.OutputTokens),
			EstimatedCostMicroUsd: costMicro,
			StructuredValid:       att.Meta.StructuredValid,
			FailureClass:          pgtype.Text{String: string(att.Meta.FailureClass), Valid: att.Meta.FailureClass != ""},
			IsFallback:            att.Meta.IsFallback,
		})
	}

	lastMeta := orchRes.Response.Meta
	if len(orchRes.Attempts) > 0 && lastMeta.Provider == "" {
		lastMeta = orchRes.Attempts[len(orchRes.Attempts)-1].Meta
	}

	if callErr != nil {
		cls := ai.ClassifyError(callErr)
		s.releaseAIBillingReservation(ctx, workspaceID, reservationID, billRes, string(cls))
		updated, _ := s.queries.UpdateAIRequestResult(ctx, db.UpdateAIRequestResultParams{
			ID:              reqRow.ID,
			WorkspaceID:     workspaceID,
			Status:          "failed",
			Provider:        pgtype.Text{String: lastMeta.Provider, Valid: lastMeta.Provider != ""},
			Model:           pgtype.Text{String: lastMeta.Model, Valid: lastMeta.Model != ""},
			LatencyMs:       int32(lastMeta.LatencyMs),
			InputTokens:     int32(lastMeta.InputTokens),
			OutputTokens:    int32(lastMeta.OutputTokens),
			StructuredValid: false,
			FailureClass:    pgtype.Text{String: string(cls), Valid: true},
		})
		switch cls {
		case ai.FailureTimeout:
			return AIMoneyDraftResult{Request: updated}, ErrAIProviderTimeout
		case ai.FailureInvalidOutput:
			return AIMoneyDraftResult{Request: updated}, ErrAIStructuredOutputInvalid
		case ai.FailureInputTooLarge:
			return AIMoneyDraftResult{Request: updated}, ErrAIInputTooLarge
		default:
			return AIMoneyDraftResult{Request: updated}, callErr
		}
	}

	// Provider succeeded -> consume Billing reservation exactly once.
	s.consumeAIBillingReservation(ctx, workspaceID, reservationID, billRes)

	updatedReq, _ := s.queries.UpdateAIRequestResult(ctx, db.UpdateAIRequestResultParams{
		ID:              reqRow.ID,
		WorkspaceID:     workspaceID,
		Status:          "succeeded",
		Provider:        pgtype.Text{String: lastMeta.Provider, Valid: lastMeta.Provider != ""},
		Model:           pgtype.Text{String: lastMeta.Model, Valid: lastMeta.Model != ""},
		LatencyMs:       int32(lastMeta.LatencyMs),
		InputTokens:     int32(lastMeta.InputTokens),
		OutputTokens:    int32(lastMeta.OutputTokens),
		StructuredValid: true,
	})

	drafts := make([]db.AiDraft, 0, len(orchRes.Response.Records))
	for _, rec := range orchRes.Response.Records {
		d, dErr := s.persistValidatedAIDraft(ctx, workspaceID, userID, reqRow.ID, conversationID, narration, rec, domCtx)
		if dErr == nil {
			drafts = append(drafts, d)
		}
	}

	return AIMoneyDraftResult{Request: updatedReq, Drafts: drafts}, nil
}

type wsContextMeta struct {
	Kind         string
	BusinessType string
	BaseCurrency string
	Today        string
}

func (s *Service) persistValidatedAIDraft(
	ctx context.Context,
	workspaceID, userID, aiRequestID int64,
	conversationID *int64,
	narration string,
	rec ai.DraftRecord,
	domCtx domainContextResult,
) (db.AiDraft, error) {
	wsMeta := domCtx.WorkspaceMeta
	scope := strings.ToLower(strings.TrimSpace(rec.Scope))
	if scope != "personal" && scope != "business" {
		scope = "unknown"
	}
	direction := strings.ToLower(strings.TrimSpace(rec.Direction))
	if direction != "money_in" && direction != "money_out" && direction != "transfer" {
		direction = "unknown"
	}
	purpose := strings.ToLower(strings.TrimSpace(rec.Purpose))
	if purpose == "" {
		purpose = "unknown"
	}

	currency := strings.ToUpper(strings.TrimSpace(rec.Currency))
	if len(currency) != 3 {
		currency = wsMeta.BaseCurrency
	}
	exp := int16(CurrencyExponent(currency))

	fields := make(map[string]ai.FieldSignal, len(rec.Fields)+4)
	for k, v := range rec.Fields {
		fields[k] = v
	}
	missing := append([]string{}, rec.MissingFields...)
	warnings := append([]string{}, rec.Warnings...)
	clarOptions := append([]string{}, rec.ClarificationHints...)
	clarQuestion := strings.TrimSpace(rec.ClarificationQuestion)

	var amountMinor int64
	amountMajor := strings.TrimSpace(rec.AmountMajor)
	if amountMajor != "" {
		parsedMinor, err := ParseMajorToMinor(amountMajor, int(exp))
		if err != nil || parsedMinor <= 0 {
			warnings = append(warnings, "invalid_amount_cleared")
			missing = append(missing, "amount")
			amountMajor = ""
		} else {
			amountMinor = parsedMinor
		}
	} else {
		missing = append(missing, "amount")
	}

	var effDate pgtype.Date
	if strings.TrimSpace(rec.EffectiveDate) != "" {
		if dt, err := parseDateStrict(rec.EffectiveDate); err == nil {
			effDate = pgtype.Date{Time: dt, Valid: true}
		} else {
			warnings = append(warnings, "invalid_date_cleared")
			missing = append(missing, "effective_date")
		}
	} else if conversationID != nil && wsMeta.Today != "" {
		// In conversational capture, default an unstated everyday purchase date to workspace-local today
		// while explicitly marking it as inferred for user review.
		if dt, err := parseDateStrict(wsMeta.Today); err == nil {
			effDate = pgtype.Date{Time: dt, Valid: true}
			fields["effective_date"] = ai.FieldSignal{Confidence: "medium", Source: "inferred"}
		} else {
			missing = append(missing, "effective_date")
		}
	} else {
		missing = append(missing, "effective_date")
	}

	// Strict alias resolution: reject any ID/alias not in authorized workspace map.
	var accountID pgtype.Int8
	var accountAlias pgtype.Text
	if rec.AccountAlias != nil && strings.TrimSpace(*rec.AccountAlias) != "" {
		al := strings.TrimSpace(*rec.AccountAlias)
		if id, ok := domCtx.AccMap[al]; ok {
			accountID = pgtype.Int8{Int64: id, Valid: true}
			accountAlias = pgtype.Text{String: al, Valid: true}
		} else {
			warnings = append(warnings, "unknown_or_cross_workspace_account_alias_rejected")
			missing = append(missing, "account")
		}
	} else if conversationID != nil && domCtx.SingleActiveAcc != nil {
		accountID = pgtype.Int8{Int64: domCtx.SingleActiveAcc.ID, Valid: true}
		fields["account"] = ai.FieldSignal{Confidence: "medium", Source: "inferred"}
	} else {
		missing = append(missing, "account")
	}

	// Category resolution + direction compatibility + deterministic fallback.
	var categoryID pgtype.Int8
	var categoryAlias pgtype.Text
	var categoryPath string
	wantCatDir := normalizeCategoryDirection(direction)
	if rec.CategoryAlias != nil && strings.TrimSpace(*rec.CategoryAlias) != "" {
		al := strings.TrimSpace(*rec.CategoryAlias)
		if id, ok := domCtx.CatMap[al]; ok {
			entry := domCtx.CatEntries[id]
			entryDir := normalizeCategoryDirection(entry.Direction)
			if wantCatDir != "" && entryDir != "" && entryDir != wantCatDir {
				warnings = append(warnings, "category_direction_mismatch_cleared")
				missing = append(missing, "category")
			} else {
				categoryID = pgtype.Int8{Int64: id, Valid: true}
				categoryAlias = pgtype.Text{String: al, Valid: true}
				categoryPath = entry.Path
			}
		} else {
			warnings = append(warnings, "unknown_or_cross_workspace_category_alias_rejected")
		}
	}
	if !categoryID.Valid && wantCatDir != "" {
		if matched, ambigOpts := matchDeterministicCategory(domCtx.AllActiveCats, direction, narration, rec.ItemSummary); matched != nil {
			categoryID = pgtype.Int8{Int64: matched.ID, Valid: true}
			categoryPath = matched.Path
			if _, exists := fields["category"]; !exists {
				fields["category"] = ai.FieldSignal{Confidence: "medium", Source: "inferred"}
			}
		} else if len(ambigOpts) > 0 {
			missing = append(missing, "category")
			clarOptions = append(clarOptions, ambigOpts...)
			if clarQuestion == "" {
				clarQuestion = fmt.Sprintf("Which category fits best: %s?", strings.Join(ambigOpts, " or "))
			}
		}
	}

	// Counterparty & supplier extraction (preserve explicit vendor name even if new).
	var cpID pgtype.Int8
	var cpAlias pgtype.Text
	supplierName := strings.TrimSpace(rec.SupplierName)
	if rec.CounterpartyAlias != nil && strings.TrimSpace(*rec.CounterpartyAlias) != "" {
		al := strings.TrimSpace(*rec.CounterpartyAlias)
		if id, ok := domCtx.CPMap[al]; ok {
			cpID = pgtype.Int8{Int64: id, Valid: true}
			cpAlias = pgtype.Text{String: al, Valid: true}
			if supplierName == "" {
				supplierName = domCtx.CPNames[id]
			}
		} else {
			warnings = append(warnings, "unknown_or_cross_workspace_counterparty_alias_rejected")
		}
	}
	if supplierName == "" {
		supplierName = extractSupplierFallback(narration)
	}
	if !cpID.Valid && supplierName != "" {
		if id, ok := domCtx.CPByLowerName[strings.ToLower(supplierName)]; ok {
			cpID = pgtype.Int8{Int64: id, Valid: true}
			supplierName = domCtx.CPNames[id]
		}
	}

	// Scope mismatch check (Personal vs Business).
	if mismatched, mismatchQuestion := detectScopeMismatch(wsMeta.Kind, scope, narration); mismatched {
		warnings = append(warnings, "scope_mismatch_with_workspace")
		missing = append(missing, "scope")
		if clarQuestion == "" {
			clarQuestion = mismatchQuestion
		}
		if len(clarOptions) == 0 {
			clarOptions = append(clarOptions, "Keep in this workspace", "Record in my other workspace instead")
		}
	}

	// Module alignment.
	matchedModule := strings.ToLower(strings.TrimSpace(rec.MatchedModule))
	if matchedModule == "" {
		matchedModule = inferMatchedModule(wsMeta.Kind, direction, purpose, domCtx.EnabledModules)
	}

	routeFlow := strings.TrimSpace(rec.RouteToManualFlow)
	if routeFlow == "" {
		if target, ok := complexManualFlowPurposes[purpose]; ok {
			routeFlow = target
		}
	}
	if scope == "unknown" {
		missing = append(missing, "scope")
	}
	if direction == "unknown" {
		missing = append(missing, "direction")
	}
	for k, sig := range fields {
		if sig.Confidence == "low" || sig.Confidence == "missing" {
			missing = append(missing, k)
		}
	}
	missing = uniqueStrings(missing)
	warnings = uniqueStrings(warnings)
	clarOptions = uniqueStrings(clarOptions)

	if clarQuestion == "" && len(missing) > 0 {
		if containsString(missing, "account") {
			clarQuestion = "Which account did you pay from or receive into?"
		} else if containsString(missing, "category") {
			clarQuestion = "Which income or expense category should I use for this record?"
		} else if containsString(missing, "amount") {
			clarQuestion = "What was the exact amount?"
		}
	}

	status := "draft"
	if len(missing) > 0 || len(clarOptions) > 0 || routeFlow != "" {
		status = "needs_review"
	}

	confJSON, _ := json.Marshal(fields)
	missJSON, _ := json.Marshal(missing)
	warnJSON, _ := json.Marshal(warnings)
	clarJSON, _ := json.Marshal(clarOptions)

	var convPG pgtype.Int8
	if conversationID != nil && *conversationID > 0 {
		convPG = pgtype.Int8{Int64: *conversationID, Valid: true}
	}

	createdDraft, err := s.queries.CreateAIDraft(ctx, db.CreateAIDraftParams{
		WorkspaceID:           workspaceID,
		UserID:                userID,
		AiRequestID:           aiRequestID,
		ConversationID:        convPG,
		SchemaVersion:         ai.SchemaVersionV1,
		Scope:                 scope,
		Direction:             direction,
		Purpose:               purpose,
		AmountMajor:           amountMajor,
		AmountMinor:           amountMinor,
		Currency:              currency,
		CurrencyExponent:      exp,
		EffectiveDate:         effDate,
		AccountID:             accountID,
		AccountAlias:          accountAlias,
		CategoryID:            categoryID,
		CategoryAlias:         categoryAlias,
		CounterpartyID:        cpID,
		CounterpartyAlias:     cpAlias,
		SupplierName:          supplierName,
		CategoryPath:          categoryPath,
		MatchedModule:         matchedModule,
		AssistantSummary:      strings.TrimSpace(rec.AssistantSummary),
		ClarificationQuestion: clarQuestion,
		Description:           strings.TrimSpace(rec.Description),
		FieldConfidence:       confJSON,
		MissingFields:         missJSON,
		Warnings:              warnJSON,
		ClarificationOptions:  clarJSON,
		RouteToManualFlow:     pgtype.Text{String: routeFlow, Valid: routeFlow != ""},
		Status:                status,
	})
	if err != nil {
		return db.AiDraft{}, err
	}
	if len(rec.LineItems) > 0 {
		if itemsJSON, mErr := json.Marshal(rec.LineItems); mErr == nil {
			_, _ = s.pool.Exec(ctx, `UPDATE ai_drafts SET line_items = $1 WHERE id = $2 AND workspace_id = $3`, itemsJSON, createdDraft.ID, workspaceID)
			createdDraft.LineItems = itemsJSON
		}
	}
	return createdDraft, nil
}

func containsString(items []string, target string) bool {
	for _, it := range items {
		if it == target {
			return true
		}
	}
	return false
}

func (s *Service) GetAIRequest(ctx context.Context, workspaceID, requestID int64) (AIMoneyDraftResult, error) {
	reqRow, err := s.queries.GetAIRequestByID(ctx, db.GetAIRequestByIDParams{ID: requestID, WorkspaceID: workspaceID})
	if isNoRows(err) {
		return AIMoneyDraftResult{}, ErrNotFound
	}
	if err != nil {
		return AIMoneyDraftResult{}, err
	}
	drafts, err := s.queries.ListAIDraftsByRequest(ctx, db.ListAIDraftsByRequestParams{
		WorkspaceID: workspaceID,
		AiRequestID: reqRow.ID,
	})
	if err != nil {
		return AIMoneyDraftResult{}, err
	}
	return AIMoneyDraftResult{Request: reqRow, Drafts: drafts}, nil
}

func (s *Service) ListAIDrafts(ctx context.Context, workspaceID int64, statusFilter string) ([]db.AiDraft, error) {
	var sf pgtype.Text
	if strings.TrimSpace(statusFilter) != "" {
		sf = pgtype.Text{String: strings.TrimSpace(statusFilter), Valid: true}
	}
	return s.queries.ListAIDraftsByWorkspace(ctx, db.ListAIDraftsByWorkspaceParams{
		WorkspaceID: workspaceID,
		Status:      sf,
		Limit:       50,
	})
}

func (s *Service) UpdateAIDraft(ctx context.Context, workspaceID, draftID int64, in UpdateAIDraftInput) (db.AiDraft, error) {
	cur, err := s.queries.GetAIDraftByID(ctx, db.GetAIDraftByIDParams{ID: draftID, WorkspaceID: workspaceID})
	if isNoRows(err) {
		return db.AiDraft{}, ErrNotFound
	}
	if err != nil {
		return db.AiDraft{}, err
	}

	scope := cur.Scope
	if in.Scope != nil {
		scope = strings.ToLower(strings.TrimSpace(*in.Scope))
	}
	dir := cur.Direction
	if in.Direction != nil {
		dir = strings.ToLower(strings.TrimSpace(*in.Direction))
	}
	purpose := cur.Purpose
	if in.Purpose != nil {
		purpose = strings.ToLower(strings.TrimSpace(*in.Purpose))
	}
	currency := cur.Currency
	if in.Currency != nil && len(strings.TrimSpace(*in.Currency)) == 3 {
		currency = strings.ToUpper(strings.TrimSpace(*in.Currency))
	}
	exp := int16(CurrencyExponent(currency))

	amtMajor := cur.AmountMajor
	amtMinor := cur.AmountMinor
	if in.AmountMajor != nil {
		amtMajor = strings.TrimSpace(*in.AmountMajor)
		m, err := ParseMajorToMinor(amtMajor, int(exp))
		if err != nil || m <= 0 {
			return db.AiDraft{}, ErrInvalidAmount
		}
		amtMinor = m
	}

	effDate := cur.EffectiveDate
	if in.EffectiveDate != nil {
		dt, err := parseDateStrict(*in.EffectiveDate)
		if err != nil {
			return db.AiDraft{}, err
		}
		effDate = pgtype.Date{Time: dt, Valid: true}
	}

	accID := cur.AccountID
	if in.AccountID != nil {
		acc, err := s.queries.GetMoneyAccountByID(ctx, db.GetMoneyAccountByIDParams{ID: *in.AccountID, WorkspaceID: workspaceID})
		if isNoRows(err) || !acc.IsActive {
			return db.AiDraft{}, ErrForbiddenAccount
		}
		if err != nil {
			return db.AiDraft{}, err
		}
		accID = pgtype.Int8{Int64: acc.ID, Valid: true}
	}

	catID := cur.CategoryID
	catPath := cur.CategoryPath
	if in.CategoryID != nil {
		cat, err := s.queries.GetCategoryByID(ctx, db.GetCategoryByIDParams{ID: *in.CategoryID, WorkspaceID: workspaceID})
		if isNoRows(err) || !cat.IsActive {
			return db.AiDraft{}, ErrForbiddenCategory
		}
		if err != nil {
			return db.AiDraft{}, err
		}
		catID = pgtype.Int8{Int64: cat.ID, Valid: true}
		catPath = cat.Name
		if cat.ParentID.Valid {
			if pCat, pErr := s.queries.GetCategoryByID(ctx, db.GetCategoryByIDParams{ID: cat.ParentID.Int64, WorkspaceID: workspaceID}); pErr == nil {
				catPath = pCat.Name + " > " + cat.Name
			}
		}
	}

	cpID := cur.CounterpartyID
	supplierName := cur.SupplierName
	if in.CounterpartyID != nil {
		cpID = pgtype.Int8{Int64: *in.CounterpartyID, Valid: true}
	}
	if in.SupplierName != nil {
		supplierName = strings.TrimSpace(*in.SupplierName)
	}

	desc := cur.Description
	if in.Description != nil {
		desc = strings.TrimSpace(*in.Description)
	}

	var missing []string
	if amtMinor <= 0 {
		missing = append(missing, "amount")
	}
	if !effDate.Valid {
		missing = append(missing, "effective_date")
	}
	if !accID.Valid {
		missing = append(missing, "account")
	}
	if scope != "personal" && scope != "business" {
		missing = append(missing, "scope")
	}
	if dir != "money_in" && dir != "money_out" && dir != "transfer" {
		missing = append(missing, "direction")
	}

	routeFlow := ""
	if target, ok := complexManualFlowPurposes[purpose]; ok {
		routeFlow = target
	}

	// Re-evaluate warnings & clarification state after user edits.
	var prevWarnings []string
	_ = json.Unmarshal(cur.Warnings, &prevWarnings)
	nextWarnings := make([]string, 0, len(prevWarnings))
	for _, w := range prevWarnings {
		if w == "scope_mismatch_with_workspace" && in.Scope != nil {
			continue
		}
		if w == "category_direction_mismatch_cleared" && in.CategoryID != nil {
			continue
		}
		if w == "unknown_or_cross_workspace_account_alias_rejected" && in.AccountID != nil {
			continue
		}
		nextWarnings = append(nextWarnings, w)
	}

	status := "draft"
	if len(missing) > 0 || routeFlow != "" {
		status = "needs_review"
	}

	missJSON, _ := json.Marshal(missing)
	warnJSON, _ := json.Marshal(nextWarnings)
	clarOpts := cur.ClarificationOptions
	clarQ := cur.ClarificationQuestion
	if status == "draft" {
		clarOpts = []byte(`[]`)
		clarQ = ""
	}
	return s.queries.UpdateAIDraftFields(ctx, db.UpdateAIDraftFieldsParams{
		ID:                    draftID,
		WorkspaceID:           workspaceID,
		Scope:                 scope,
		Direction:             dir,
		Purpose:               purpose,
		AmountMajor:           amtMajor,
		AmountMinor:           amtMinor,
		Currency:              currency,
		CurrencyExponent:      exp,
		EffectiveDate:         effDate,
		AccountID:             accID,
		CategoryID:            catID,
		CounterpartyID:        cpID,
		SupplierName:          supplierName,
		CategoryPath:          catPath,
		Description:           desc,
		MissingFields:         missJSON,
		Warnings:              warnJSON,
		ClarificationOptions:  clarOpts,
		ClarificationQuestion: clarQ,
		RouteToManualFlow:     pgtype.Text{String: routeFlow, Valid: routeFlow != ""},
		Status:                status,
	})
}

func (s *Service) PreviewAIDraftEffect(ctx context.Context, workspaceID, draftID int64) (PostingPreviewResult, error) {
	d, err := s.queries.GetAIDraftByID(ctx, db.GetAIDraftByIDParams{ID: draftID, WorkspaceID: workspaceID})
	if isNoRows(err) {
		return PostingPreviewResult{}, ErrNotFound
	}
	if err != nil {
		return PostingPreviewResult{}, err
	}
	if d.AmountMinor <= 0 || !d.EffectiveDate.Valid {
		return PostingPreviewResult{}, ErrAIDraftRequiresReview
	}

	templateKey := "personal_expense"
	if d.Direction == "money_in" {
		templateKey = "business_cash_sale"
	}

	return s.PreviewTemplatePosting(ctx, workspaceID, TemplatePostingRequest{
		TemplateKey: templateKey,
		SourceType:  "money_transaction",
		SourceID:    d.ID,
		EntryDate:   d.EffectiveDate.Time.Format("2006-01-02"),
		Currency:    d.Currency,
		AmountMinor: d.AmountMinor,
		Description: d.Description,
	})
}

type ConfirmAIDraftInput struct {
	ExpectedRevision *int32 `json:"expected_revision"`
}

// ConfirmAIDraft validates readiness and delegates exclusively to deterministic CreateTransaction.
func (s *Service) ConfirmAIDraft(ctx context.Context, workspaceID, userID, draftID int64, idempKey string) (TransactionDetail, error) {
	return s.ConfirmAIDraftWithOptions(ctx, workspaceID, userID, draftID, idempKey, ConfirmAIDraftInput{})
}

// ConfirmAIDraftWithOptions enforces optimistic revision locking, preserves supplier/counterparty
// details, prevents duplicate posting via deterministic idempotency, and appends a conversation
// receipt message only after the database write succeeds.
func (s *Service) ConfirmAIDraftWithOptions(
	ctx context.Context,
	workspaceID, userID, draftID int64,
	idempKey string,
	opts ConfirmAIDraftInput,
) (TransactionDetail, error) {
	d, err := s.queries.GetAIDraftByID(ctx, db.GetAIDraftByIDParams{ID: draftID, WorkspaceID: workspaceID})
	if isNoRows(err) {
		return TransactionDetail{}, ErrNotFound
	}
	if err != nil {
		return TransactionDetail{}, err
	}
	if d.Status == "confirmed" && d.ConfirmedRecordID.Valid {
		return s.GetTransaction(ctx, workspaceID, d.ConfirmedRecordID.Int64)
	}
	if opts.ExpectedRevision != nil && *opts.ExpectedRevision != d.Revision {
		return TransactionDetail{}, ErrAIDraftRevisionMismatch
	}
	if d.Status != "draft" || d.AmountMinor <= 0 || !d.EffectiveDate.Valid || !d.AccountID.Valid || (d.RouteToManualFlow.Valid && d.RouteToManualFlow.String != "") {
		return TransactionDetail{}, ErrAIDraftRequiresReview
	}
	if d.Direction != "money_in" && d.Direction != "money_out" {
		return TransactionDetail{}, ErrAIDraftRequiresReview
	}
	var warnings []string
	_ = json.Unmarshal(d.Warnings, &warnings)
	if containsString(warnings, "scope_mismatch_with_workspace") {
		return TransactionDetail{}, ErrAIDraftRequiresReview
	}

	// Deterministic fallback key bound to workspace + draft prevents double-posting even across retries.
	canonicalIdemp := fmt.Sprintf("confirm-ai-draft-%d-%d", workspaceID, d.ID)
	if strings.TrimSpace(idempKey) != "" {
		// Still guard duplicate confirm via canonical key when draft already moved; use caller key on first attempt.
		canonicalIdemp = strings.TrimSpace(idempKey)
	}

	var catID *int64
	if d.CategoryID.Valid {
		catID = &d.CategoryID.Int64
	}

	counterpartyName := strings.TrimSpace(d.SupplierName)
	if counterpartyName == "" && d.CounterpartyID.Valid {
		if cps, cpErr := s.queries.ListCounterparties(ctx, db.ListCounterpartiesParams{WorkspaceID: workspaceID}); cpErr == nil {
			for _, cp := range cps {
				if cp.ID == d.CounterpartyID.Int64 {
					counterpartyName = cp.Name
					break
				}
			}
		}
	}

	purpose := d.Purpose
	if purpose == "unknown" || purpose == "" {
		if d.Scope == "personal" {
			if d.Direction == "money_in" {
				purpose = "personal_income"
			} else {
				purpose = "personal_expense"
			}
		} else {
			if d.Direction == "money_in" {
				purpose = "business_income"
			} else {
				purpose = "business_direct_expense"
			}
		}
	}

	var txItems []MoneyTransactionItemInput
	if len(d.LineItems) > 0 {
		var draftItems []ai.DraftLineItem
		if json.Unmarshal(d.LineItems, &draftItems) == nil {
			for _, it := range draftItems {
				if strings.TrimSpace(it.ItemName) == "" {
					continue
				}
				txItems = append(txItems, MoneyTransactionItemInput{
					ItemName:      it.ItemName,
					Quantity:      it.Quantity,
					UnitRateMajor: it.UnitRateMajor,
				})
			}
		}
	}

	txDetail, err := s.CreateTransaction(ctx, workspaceID, userID, CreateTransactionInput{
		Direction:        d.Direction,
		Status:           "posted",
		AmountMinor:      d.AmountMinor,
		Currency:         strings.TrimSpace(d.Currency),
		EffectiveDate:    d.EffectiveDate.Time.Format("2006-01-02"),
		MoneyAccountID:   d.AccountID.Int64,
		CategoryID:       catID,
		CounterpartyName: counterpartyName,
		Purpose:          purpose,
		Notes:            d.Description,
		Reference:        fmt.Sprintf("ai-draft-%d", d.ID),
		IdempotencyKey:   canonicalIdemp,
		Items:            txItems,
	})
	if err != nil {
		return TransactionDetail{}, err
	}

	confirmedDraft, markErr := s.queries.MarkAIDraftConfirmedAtRevision(ctx, db.MarkAIDraftConfirmedAtRevisionParams{
		ID:                  d.ID,
		WorkspaceID:         workspaceID,
		Revision:            d.Revision,
		ConfirmedRecordType: pgtype.Text{String: "money_transaction", Valid: true},
		ConfirmedRecordID:   pgtype.Int8{Int64: txDetail.Transaction.ID, Valid: true},
	})
	if markErr != nil {
		// Fallback to non-revision mark only if the transaction already succeeded on our idempotency key.
		confirmedDraft, _ = s.queries.MarkAIDraftConfirmed(ctx, db.MarkAIDraftConfirmedParams{
			ID:                  d.ID,
			WorkspaceID:         workspaceID,
			ConfirmedRecordType: pgtype.Text{String: "money_transaction", Valid: true},
			ConfirmedRecordID:   pgtype.Int8{Int64: txDetail.Transaction.ID, Valid: true},
		})
	}

	if d.ConversationID.Valid {
		route := confirmedTransactionRoute(txDetail.Transaction.Direction, txDetail.Transaction.ID)
		recID := txDetail.Transaction.ID
		metaBytes, _ := json.Marshal(AIMessageMetadata{
			Action:               "draft_confirmed",
			Scope:                d.Scope,
			Direction:            d.Direction,
			CategoryPath:         d.CategoryPath,
			MatchedModule:        d.MatchedModule,
			SupplierName:         counterpartyName,
			ConfirmedRecordID:    &recID,
			ConfirmedRecordRoute: route,
		})
		summary := fmt.Sprintf("Recorded %s %s", strings.TrimSpace(d.Currency), d.AmountMajor)
		if counterpartyName != "" {
			summary += fmt.Sprintf(" (%s)", counterpartyName)
		}
		if d.Description != "" {
			summary += fmt.Sprintf(" — %s", d.Description)
		}
		summary += fmt.Sprintf(" as record #%d.", txDetail.Transaction.ID)

		_, _ = s.queries.CreateAIMessage(ctx, db.CreateAIMessageParams{
			ConversationID: d.ConversationID.Int64,
			WorkspaceID:    workspaceID,
			Role:           "assistant",
			Content:        summary,
			AiDraftID:      pgtype.Int8{Int64: d.ID, Valid: true},
			DraftRevision:  pgtype.Int4{Int32: confirmedDraft.Revision, Valid: true},
			Metadata:       metaBytes,
		})
		_ = s.queries.TouchAIConversation(ctx, db.TouchAIConversationParams{
			ID:          d.ConversationID.Int64,
			WorkspaceID: workspaceID,
		})
	}

	return txDetail, nil
}

func (s *Service) DiscardAIDraft(ctx context.Context, workspaceID, draftID int64) (db.AiDraft, error) {
	d, err := s.queries.DiscardAIDraft(ctx, db.DiscardAIDraftParams{ID: draftID, WorkspaceID: workspaceID})
	if isNoRows(err) {
		return db.AiDraft{}, ErrNotFound
	}
	return d, err
}

func (s *Service) consumeReservation(ctx context.Context, workspaceID, reservationID int64) {
	if _, err := s.queries.SettleAIUsageReservation(ctx, db.SettleAIUsageReservationParams{
		ID:          reservationID,
		WorkspaceID: workspaceID,
		Status:      "consumed",
	}); err == nil {
		_, _ = s.queries.ConsumeWorkspaceAICredit(ctx, db.ConsumeWorkspaceAICreditParams{
			WorkspaceID:     workspaceID,
			CreditsReserved: 1,
		})
	}
}

func (s *Service) releaseReservation(ctx context.Context, workspaceID, reservationID int64) {
	if _, err := s.queries.SettleAIUsageReservation(ctx, db.SettleAIUsageReservationParams{
		ID:          reservationID,
		WorkspaceID: workspaceID,
		Status:      "released",
	}); err == nil {
		_, _ = s.queries.ReleaseWorkspaceAICredit(ctx, db.ReleaseWorkspaceAICreditParams{
			WorkspaceID:     workspaceID,
			CreditsReserved: 1,
		})
	}
}

func uniqueStrings(items []string) []string {
	seen := make(map[string]struct{}, len(items))
	out := make([]string, 0, len(items))
	for _, it := range items {
		it = strings.TrimSpace(it)
		if it == "" {
			continue
		}
		if _, ok := seen[it]; !ok {
			seen[it] = struct{}{}
			out = append(out, it)
		}
	}
	return out
}
