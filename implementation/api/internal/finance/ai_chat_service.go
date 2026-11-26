package finance

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/ai"
	"github.com/rekordly/rekordly-api/internal/db"
)

var (
	ErrAIModuleDisabled        = errors.New("AI_MODULE_DISABLED")
	ErrAIDraftRevisionMismatch = errors.New("AI_DRAFT_REVISION_MISMATCH")
	ErrAIConfirmationAmbiguous = errors.New("AI_CONFIRMATION_AMBIGUOUS")
)

// AIDraftDTO is the HTTP wire representation of an AI draft.
// Money amounts are serialized as decimal strings (AGENT_RULES.md §2.1).
type AIDraftDTO struct {
	ID                    int64                     `json:"id"`
	WorkspaceID           int64                     `json:"workspace_id"`
	ConversationID        *int64                    `json:"conversation_id"`
	AIRequestID           int64                     `json:"ai_request_id"`
	Revision              int32                     `json:"revision"`
	SchemaVersion         string                    `json:"schema_version"`
	Scope                 string                    `json:"scope"`
	Direction             string                    `json:"direction"`
	Purpose               string                    `json:"purpose"`
	AmountMajor           string                    `json:"amount_major"`
	AmountMinor           string                    `json:"amount_minor"`
	Currency              string                    `json:"currency"`
	CurrencyExponent      int16                     `json:"currency_exponent"`
	EffectiveDate         *string                   `json:"effective_date"`
	AccountID             *int64                    `json:"account_id"`
	AccountAlias          *string                   `json:"account_alias"`
	AccountName           string                    `json:"account_name,omitempty"`
	CategoryID            *int64                    `json:"category_id"`
	CategoryAlias         *string                   `json:"category_alias"`
	CategoryName          string                    `json:"category_name,omitempty"`
	CategoryPath          string                    `json:"category_path,omitempty"`
	CounterpartyID        *int64                    `json:"counterparty_id"`
	CounterpartyAlias     *string                   `json:"counterparty_alias"`
	SupplierName          string                    `json:"supplier_name,omitempty"`
	MatchedModule         string                    `json:"matched_module,omitempty"`
	Description           string                    `json:"description"`
	AssistantSummary      string                    `json:"assistant_summary,omitempty"`
	ClarificationQuestion string                    `json:"clarification_question,omitempty"`
	FieldConfidence       map[string]ai.FieldSignal `json:"field_confidence"`
	MissingFields         []string                  `json:"missing_fields"`
	Warnings              []string                  `json:"warnings"`
	ClarificationOptions  []string                  `json:"clarification_options"`
	RouteToManualFlow     *string                   `json:"route_to_manual_flow"`
	Status                string                    `json:"status"`
	ConfirmedRecordType   *string                   `json:"confirmed_record_type"`
	ConfirmedRecordID     *int64                    `json:"confirmed_record_id"`
	ConfirmedRecordRoute  string                    `json:"confirmed_record_route,omitempty"`
	CreatedAt             time.Time                 `json:"created_at"`
	UpdatedAt             time.Time                 `json:"updated_at"`
}

type AIRequestDTO struct {
	ID              int64     `json:"id"`
	WorkspaceID     int64     `json:"workspace_id"`
	UserID          int64     `json:"user_id"`
	Mode            string    `json:"mode"`
	Status          string    `json:"status"`
	Provider        *string   `json:"provider"`
	Model           *string   `json:"model"`
	LatencyMs       int32     `json:"latency_ms"`
	InputTokens     int32     `json:"input_tokens"`
	OutputTokens    int32     `json:"output_tokens"`
	TotalTokens     int32     `json:"total_tokens"`
	StructuredValid bool      `json:"structured_valid"`
	FailureClass    *string   `json:"failure_class"`
	JobID           *int64    `json:"job_id"`
	CreatedAt       time.Time `json:"created_at"`
}

type AIMoneyDraftHTTPResult struct {
	Request AIRequestDTO `json:"request"`
	Drafts  []AIDraftDTO `json:"drafts"`
	Job     *db.Job      `json:"job,omitempty"`
}

type AIConversationDTO struct {
	ID            int64     `json:"id"`
	WorkspaceID   int64     `json:"workspace_id"`
	UserID        int64     `json:"user_id"`
	Title         string    `json:"title"`
	Status        string    `json:"status"`
	ActiveDraftID *int64    `json:"active_draft_id"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
}

type AITaskStepDTO struct {
	Title  string `json:"title"`
	Status string `json:"status"` // "done" | "running" | "error"
	Href   string `json:"href,omitempty"`
}

type AITaskDTO struct {
	ID    string          `json:"id"`
	Title string          `json:"title"`
	Steps []AITaskStepDTO `json:"steps"`
}

type AIMessageMetadata struct {
	Provider             string      `json:"provider,omitempty"`
	Model                string      `json:"model,omitempty"`
	ModelTier            string      `json:"model_tier,omitempty"`
	Effort               string      `json:"effort,omitempty"`
	CreditsCharged       int64       `json:"credits_charged,omitempty"`
	InputTokens          int32       `json:"input_tokens,omitempty"`
	OutputTokens         int32       `json:"output_tokens,omitempty"`
	TotalTokens          int32       `json:"total_tokens,omitempty"`
	LatencyMs            int32       `json:"latency_ms,omitempty"`
	Scope                string      `json:"scope,omitempty"`
	Direction            string      `json:"direction,omitempty"`
	CategoryPath         string      `json:"category_path,omitempty"`
	MatchedModule        string      `json:"matched_module,omitempty"`
	SupplierName         string      `json:"supplier_name,omitempty"`
	Warnings             []string    `json:"warnings,omitempty"`
	Suggestions          []string    `json:"suggestions,omitempty"`
	Tasks                []AITaskDTO `json:"tasks,omitempty"`
	Action               string      `json:"action,omitempty"` // draft_created, draft_updated, draft_confirmed, clarification_needed, greeting, error
	ConfirmedRecordID    *int64      `json:"confirmed_record_id,omitempty"`
	ConfirmedRecordRoute string      `json:"confirmed_record_route,omitempty"`
	// DraftIDs lists every draft made from one message (the card shows each).
	DraftIDs []int64 `json:"draft_ids,omitempty"`
}

type AIMessageDTO struct {
	ID             int64             `json:"id"`
	ConversationID int64             `json:"conversation_id"`
	WorkspaceID    int64             `json:"workspace_id"`
	Role           string            `json:"role"`
	Content        string            `json:"content"`
	AIRequestID    *int64            `json:"ai_request_id"`
	AIDraftID      *int64            `json:"ai_draft_id"`
	DraftRevision  *int32            `json:"draft_revision"`
	Metadata       AIMessageMetadata `json:"metadata"`
	Draft          *AIDraftDTO       `json:"draft,omitempty"`
	CreatedAt      time.Time         `json:"created_at"`
}

type AIConversationDetail struct {
	Conversation AIConversationDTO `json:"conversation"`
	Messages     []AIMessageDTO    `json:"messages"`
	Drafts       []AIDraftDTO      `json:"drafts"`
}

type CreateAIConversationInput struct {
	Title string `json:"title"`
}

type SendAIChatMessageInput struct {
	Message          string `json:"message" binding:"required"`
	ScopeHint        string `json:"scope_hint"`
	DirectionHint    string `json:"direction_hint"`
	Model            string `json:"model"`  // "fast" | "smart"
	Effort           string `json:"effort"` // "low" | "medium" | "high"
	ExpectedDraftID  *int64 `json:"expected_draft_id"`
	ExpectedRevision *int32 `json:"expected_revision"`
	CanConfirm       bool   `json:"-"` // Populated strictly by server handler from workspace permissions.
}

type ConfirmedRecordSummary struct {
	ID               int64  `json:"id"`
	Direction        string `json:"direction"`
	AmountMinor      string `json:"amount_minor"`
	Currency         string `json:"currency"`
	EffectiveDate    string `json:"effective_date"`
	CounterpartyName string `json:"counterparty_name,omitempty"`
	Notes            string `json:"notes,omitempty"`
	Route            string `json:"route"`
}

type AIChatTurnResult struct {
	Conversation     AIConversationDTO       `json:"conversation"`
	UserMessage      AIMessageDTO            `json:"user_message"`
	AssistantMessage AIMessageDTO            `json:"assistant_message"`
	Request          *AIRequestDTO           `json:"request,omitempty"`
	Drafts           []AIDraftDTO            `json:"drafts"`
	Confirmed        *ConfirmedRecordSummary `json:"confirmed,omitempty"`
}

type catContextEntry struct {
	ID        int64
	Name      string
	Path      string
	Direction string // income | expense
	ParentID  int64
}

type domainContextResult struct {
	Req             ai.ParseMoneyDraftRequest
	AccMap          map[string]int64
	AccNames        map[int64]string
	SingleActiveAcc *db.MoneyAccount
	CatMap          map[string]int64
	CatEntries      map[int64]catContextEntry
	AllActiveCats   []catContextEntry
	CPMap           map[string]int64
	CPNames         map[int64]string
	CPByLowerName   map[string]int64
	EnabledModules  map[string]bool
	WorkspaceMeta   wsContextMeta
}

func confirmedTransactionRoute(direction string, recordID int64) string {
	switch strings.ToLower(strings.TrimSpace(direction)) {
	case "money_out":
		return fmt.Sprintf("/expenses/%d", recordID)
	case "money_in":
		return fmt.Sprintf("/income/%d", recordID)
	default:
		return "/transactions"
	}
}

func toAIRequestDTO(r db.AiRequest) AIRequestDTO {
	dto := AIRequestDTO{
		ID:              r.ID,
		WorkspaceID:     r.WorkspaceID,
		UserID:          r.UserID,
		Mode:            r.Mode,
		Status:          r.Status,
		LatencyMs:       r.LatencyMs,
		InputTokens:     r.InputTokens,
		OutputTokens:    r.OutputTokens,
		TotalTokens:     r.InputTokens + r.OutputTokens,
		StructuredValid: r.StructuredValid,
		CreatedAt:       r.CreatedAt.Time,
	}
	if r.Provider.Valid {
		v := r.Provider.String
		dto.Provider = &v
	}
	if r.Model.Valid {
		v := r.Model.String
		dto.Model = &v
	}
	if r.FailureClass.Valid {
		v := r.FailureClass.String
		dto.FailureClass = &v
	}
	if r.JobID.Valid {
		v := r.JobID.Int64
		dto.JobID = &v
	}
	return dto
}

func toAIConversationDTO(c db.AiConversation) AIConversationDTO {
	dto := AIConversationDTO{
		ID:          c.ID,
		WorkspaceID: c.WorkspaceID,
		UserID:      c.UserID,
		Title:       c.Title,
		Status:      c.Status,
		CreatedAt:   c.CreatedAt.Time,
		UpdatedAt:   c.UpdatedAt.Time,
	}
	if c.ActiveDraftID.Valid {
		v := c.ActiveDraftID.Int64
		dto.ActiveDraftID = &v
	}
	return dto
}

func (s *Service) BuildAIDraftDTO(ctx context.Context, workspaceID int64, d db.AiDraft) AIDraftDTO {
	dtos := s.BuildAIDraftDTOs(ctx, workspaceID, []db.AiDraft{d})
	if len(dtos) == 0 {
		return AIDraftDTO{}
	}
	return dtos[0]
}

func (s *Service) BuildAIDraftDTOs(ctx context.Context, workspaceID int64, drafts []db.AiDraft) []AIDraftDTO {
	if len(drafts) == 0 {
		return []AIDraftDTO{}
	}
	accounts, _ := s.queries.ListMoneyAccounts(ctx, db.ListMoneyAccountsParams{WorkspaceID: workspaceID})
	accNames := make(map[int64]string, len(accounts))
	for _, a := range accounts {
		accNames[a.ID] = a.Name
	}

	cats, _ := s.queries.ListCategories(ctx, db.ListCategoriesParams{WorkspaceID: workspaceID})
	catNames := make(map[int64]string, len(cats))
	catParents := make(map[int64]int64, len(cats))
	for _, c := range cats {
		catNames[c.ID] = c.Name
		if c.ParentID.Valid {
			catParents[c.ID] = c.ParentID.Int64
		}
	}

	cps, _ := s.queries.ListCounterparties(ctx, db.ListCounterpartiesParams{WorkspaceID: workspaceID})
	cpNames := make(map[int64]string, len(cps))
	for _, cp := range cps {
		cpNames[cp.ID] = cp.Name
	}

	out := make([]AIDraftDTO, 0, len(drafts))
	for _, d := range drafts {
		dto := AIDraftDTO{
			ID:                    d.ID,
			WorkspaceID:           d.WorkspaceID,
			AIRequestID:           d.AiRequestID,
			Revision:              d.Revision,
			SchemaVersion:         d.SchemaVersion,
			Scope:                 d.Scope,
			Direction:             d.Direction,
			Purpose:               d.Purpose,
			AmountMajor:           d.AmountMajor,
			AmountMinor:           strconv.FormatInt(d.AmountMinor, 10),
			Currency:              strings.TrimSpace(d.Currency),
			CurrencyExponent:      d.CurrencyExponent,
			SupplierName:          d.SupplierName,
			CategoryPath:          d.CategoryPath,
			MatchedModule:         d.MatchedModule,
			Description:           d.Description,
			AssistantSummary:      d.AssistantSummary,
			ClarificationQuestion: d.ClarificationQuestion,
			FieldConfidence:       map[string]ai.FieldSignal{},
			MissingFields:         []string{},
			Warnings:              []string{},
			ClarificationOptions:  []string{},
			Status:                d.Status,
			CreatedAt:             d.CreatedAt.Time,
			UpdatedAt:             d.UpdatedAt.Time,
		}
		if d.ConversationID.Valid {
			v := d.ConversationID.Int64
			dto.ConversationID = &v
		}
		if d.EffectiveDate.Valid {
			v := d.EffectiveDate.Time.Format("2006-01-02")
			dto.EffectiveDate = &v
		}
		if d.AccountID.Valid {
			v := d.AccountID.Int64
			dto.AccountID = &v
			dto.AccountName = accNames[v]
		}
		if d.AccountAlias.Valid {
			v := d.AccountAlias.String
			dto.AccountAlias = &v
		}
		if d.CategoryID.Valid {
			v := d.CategoryID.Int64
			dto.CategoryID = &v
			dto.CategoryName = catNames[v]
			if dto.CategoryPath == "" {
				if pID, ok := catParents[v]; ok && catNames[pID] != "" {
					dto.CategoryPath = catNames[pID] + " > " + catNames[v]
				} else {
					dto.CategoryPath = catNames[v]
				}
			}
		}
		if d.CategoryAlias.Valid {
			v := d.CategoryAlias.String
			dto.CategoryAlias = &v
		}
		if d.CounterpartyID.Valid {
			v := d.CounterpartyID.Int64
			dto.CounterpartyID = &v
			if dto.SupplierName == "" {
				dto.SupplierName = cpNames[v]
			}
		}
		if d.CounterpartyAlias.Valid {
			v := d.CounterpartyAlias.String
			dto.CounterpartyAlias = &v
		}
		if d.RouteToManualFlow.Valid && strings.TrimSpace(d.RouteToManualFlow.String) != "" {
			v := d.RouteToManualFlow.String
			dto.RouteToManualFlow = &v
		}
		if d.ConfirmedRecordType.Valid {
			v := d.ConfirmedRecordType.String
			dto.ConfirmedRecordType = &v
		}
		if d.ConfirmedRecordID.Valid {
			v := d.ConfirmedRecordID.Int64
			dto.ConfirmedRecordID = &v
			dto.ConfirmedRecordRoute = confirmedTransactionRoute(d.Direction, v)
		}
		_ = json.Unmarshal(d.FieldConfidence, &dto.FieldConfidence)
		_ = json.Unmarshal(d.MissingFields, &dto.MissingFields)
		_ = json.Unmarshal(d.Warnings, &dto.Warnings)
		_ = json.Unmarshal(d.ClarificationOptions, &dto.ClarificationOptions)
		if dto.FieldConfidence == nil {
			dto.FieldConfidence = map[string]ai.FieldSignal{}
		}
		if dto.MissingFields == nil {
			dto.MissingFields = []string{}
		}
		if dto.Warnings == nil {
			dto.Warnings = []string{}
		}
		if dto.ClarificationOptions == nil {
			dto.ClarificationOptions = []string{}
		}
		out = append(out, dto)
	}
	return out
}

func (s *Service) buildDomainAIContext(
	ctx context.Context,
	workspaceID int64,
	narration, scopeHint, directionHint string,
	history []ai.ConversationTurn,
	activeDraft *ai.ActiveDraftContext,
) (domainContextResult, error) {
	var wsKind, wsCurrency, wsTimezone string
	var wsBusinessType pgtype.Text
	if err := s.pool.QueryRow(ctx, `SELECT kind, base_currency, timezone, business_type FROM workspaces WHERE id = $1`, workspaceID).
		Scan(&wsKind, &wsCurrency, &wsTimezone, &wsBusinessType); err != nil {
		return domainContextResult{}, err
	}
	loc := time.UTC
	if tz := strings.TrimSpace(wsTimezone); tz != "" {
		if loaded, err := time.LoadLocation(tz); err == nil {
			loc = loaded
		}
	}
	today := time.Now().In(loc).Format("2006-01-02")

	// Enabled modules from authoritative workspace module policy.
	enabledMap := map[string]bool{}
	enabledList := make([]string, 0, 12)
	if modView, err := s.GetWorkspaceModules(ctx, workspaceID); err == nil {
		for _, m := range modView.Modules {
			if m.Enabled {
				enabledMap[m.Key] = true
				enabledList = append(enabledList, m.Key)
			}
		}
	}

	// Money accounts (up to 20 active).
	accounts, _ := s.queries.ListMoneyAccounts(ctx, db.ListMoneyAccountsParams{WorkspaceID: workspaceID})
	accAliases := make([]ai.AliasOption, 0, 20)
	accMap := make(map[string]int64)
	accNames := make(map[int64]string)
	activeAccounts := make([]db.MoneyAccount, 0, len(accounts))
	for _, a := range accounts {
		if !a.IsActive {
			continue
		}
		activeAccounts = append(activeAccounts, a)
		accNames[a.ID] = a.Name
		if len(accAliases) >= 20 {
			continue
		}
		alias := fmt.Sprintf("acc_%d", len(accAliases)+1)
		accMap[alias] = a.ID
		accAliases = append(accAliases, ai.AliasOption{Alias: alias, Label: a.Name, Kind: a.AccountType})
	}
	var singleAcc *db.MoneyAccount
	if len(activeAccounts) == 1 {
		a := activeAccounts[0]
		singleAcc = &a
	}

	// Full category tree (parent + sub-categories with income/expense direction).
	cats, _ := s.queries.ListCategories(ctx, db.ListCategoriesParams{WorkspaceID: workspaceID})
	parentNames := make(map[int64]string, len(cats))
	for _, c := range cats {
		if c.IsActive && !c.ParentID.Valid {
			parentNames[c.ID] = c.Name
		}
	}
	allActiveCats := make([]catContextEntry, 0, len(cats))
	catEntriesByID := make(map[int64]catContextEntry, len(cats))
	for _, c := range cats {
		if !c.IsActive {
			continue
		}
		var pID int64
		path := c.Name
		if c.ParentID.Valid {
			pID = c.ParentID.Int64
			if pn := parentNames[pID]; pn != "" {
				path = pn + " > " + c.Name
			}
		}
		entry := catContextEntry{
			ID:        c.ID,
			Name:      c.Name,
			Path:      path,
			Direction: strings.ToLower(strings.TrimSpace(c.Direction)),
			ParentID:  pID,
		}
		allActiveCats = append(allActiveCats, entry)
		catEntriesByID[c.ID] = entry
	}

	// Select up to 35 categories: prioritize matches to narration + all top-level categories.
	// Keeping the list compact and stably ordered by ID saves ~60% input tokens and improves prefix cache hits.
	selectedCats := selectRelevantCategories(allActiveCats, narration, 35)
	sort.SliceStable(selectedCats, func(i, j int) bool { return selectedCats[i].ID < selectedCats[j].ID })
	catAliases := make([]ai.AliasOption, 0, len(selectedCats))
	catMap := make(map[string]int64, len(selectedCats))
	for i, c := range selectedCats {
		alias := fmt.Sprintf("cat_%d", i+1)
		catMap[alias] = c.ID
		parent := ""
		if c.ParentID != 0 {
			parent = parentNames[c.ParentID]
		}
		catAliases = append(catAliases, ai.AliasOption{
			Alias:  alias,
			Label:  c.Name,
			Kind:   c.Direction,
			Parent: parent,
		})
	}

	// Counterparties (prioritize ones mentioned in narration, up to 25).
	cps, _ := s.queries.ListCounterparties(ctx, db.ListCounterpartiesParams{WorkspaceID: workspaceID})
	cpMap := make(map[string]int64)
	cpNames := make(map[int64]string)
	cpByLower := make(map[string]int64)
	activeCPs := make([]db.Counterparty, 0, len(cps))
	for _, cp := range cps {
		if !cp.IsActive {
			continue
		}
		activeCPs = append(activeCPs, cp)
		cpNames[cp.ID] = cp.Name
		cpByLower[strings.ToLower(strings.TrimSpace(cp.Name))] = cp.ID
	}
	lowerNarr := strings.ToLower(narration)
	sort.SliceStable(activeCPs, func(i, j int) bool {
		mi := strings.Contains(lowerNarr, strings.ToLower(activeCPs[i].Name))
		mj := strings.Contains(lowerNarr, strings.ToLower(activeCPs[j].Name))
		if mi != mj {
			return mi
		}
		return activeCPs[i].ID < activeCPs[j].ID
	})
	cpAliases := make([]ai.AliasOption, 0, 25)
	for i, cp := range activeCPs {
		if i >= 25 {
			break
		}
		alias := fmt.Sprintf("cp_%d", i+1)
		cpMap[alias] = cp.ID
		cpAliases = append(cpAliases, ai.AliasOption{Alias: alias, Label: cp.Name, Kind: cp.PartyType})
	}

	meta := wsContextMeta{
		Kind:         wsKind,
		BusinessType: strings.TrimSpace(wsBusinessType.String),
		BaseCurrency: strings.TrimSpace(wsCurrency),
		Today:        today,
	}

	return domainContextResult{
		Req: ai.ParseMoneyDraftRequest{
			WorkspaceKind:       wsKind,
			BusinessType:        meta.BusinessType,
			EnabledModules:      enabledList,
			BaseCurrency:        meta.BaseCurrency,
			Timezone:            wsTimezone,
			CurrentDate:         today,
			Narration:           narration,
			ScopeHint:           scopeHint,
			DirectionHint:       directionHint,
			ConversationHistory: history,
			ActiveDraft:         activeDraft,
			AccountAliases:      accAliases,
			CategoryAliases:     catAliases,
			CounterpartyAliases: cpAliases,
		},
		AccMap:          accMap,
		AccNames:        accNames,
		SingleActiveAcc: singleAcc,
		CatMap:          catMap,
		CatEntries:      catEntriesByID,
		AllActiveCats:   allActiveCats,
		CPMap:           cpMap,
		CPNames:         cpNames,
		CPByLowerName:   cpByLower,
		EnabledModules:  enabledMap,
		WorkspaceMeta:   meta,
	}, nil
}

// selectRelevantCategories preserves all top-level categories and adds the highest-scoring
// sub-categories for the narration so the provider sees the real classification hierarchy.
func selectRelevantCategories(cats []catContextEntry, narration string, limit int) []catContextEntry {
	if len(cats) <= limit {
		return cats
	}
	tokens := extractSearchTokens(narration)
	type scored struct {
		entry catContextEntry
		score int
	}
	list := make([]scored, 0, len(cats))
	for _, c := range cats {
		sc := scoreCategoryMatch(c, tokens)
		if c.ParentID == 0 {
			sc += 2 // keep main categories visible
		}
		list = append(list, scored{entry: c, score: sc})
	}
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].score != list[j].score {
			return list[i].score > list[j].score
		}
		return list[i].entry.ID < list[j].entry.ID
	})
	out := make([]catContextEntry, 0, limit)
	for i := 0; i < limit && i < len(list); i++ {
		out = append(out, list[i].entry)
	}
	return out
}

var domainSynonymMap = map[string][]string{
	"printer":     {"stationery"},
	"paper":       {"stationery"},
	"photocopy":   {"printing"},
	"flyer":       {"printing", "promotional"},
	"toner":       {"stationery"},
	"ink":         {"stationery"},
	"pen":         {"stationery"},
	"notebook":    {"stationery"},
	"fuel":        {"fuel", "diesel", "petrol", "generator", "transport"},
	"diesel":      {"fuel", "diesel", "generator", "power", "utilities"},
	"petrol":      {"fuel", "petrol", "transport"},
	"data":        {"internet", "data", "airtime", "telecom", "utilities"},
	"airtime":     {"internet", "data", "airtime", "telecom"},
	"wifi":        {"internet", "data", "utilities"},
	"uber":        {"transport", "delivery", "ride", "commute"},
	"bolt":        {"transport", "delivery", "ride", "commute"},
	"groceries":   {"groceries", "foodstuff", "food"},
	"foodstuff":   {"foodstuff", "groceries", "food"},
	"yam":         {"foodstuff", "groceries", "food"},
	"rice":        {"foodstuff", "groceries", "food"},
	"beans":       {"foodstuff", "groceries", "food"},
	"garri":       {"foodstuff", "groceries", "food"},
	"supermarket": {"groceries", "foodstuff", "food"},
	"drugs":       {"drugs", "medication", "health"},
	"medicine":    {"drugs", "medication", "health"},
	"medication":  {"drugs", "medication", "health"},
	"paracetamol": {"drugs", "medication", "health"},
	"clinic":      {"hospital", "clinic", "health"},
	"dentist":     {"dental", "optical", "health"},
	"rent":        {"rent", "housing", "workspace"},
	"salary":      {"salary", "payroll", "wages", "staff", "employment"},
	"school":      {"education", "school", "tuition"},
	"tuition":     {"education", "school", "tuition"},
	"books":       {"books", "supplies", "education"},
	"hospital":    {"health", "hospital", "clinic"},
	"pharmacy":    {"drugs", "medication", "health"},
	"delivery":    {"delivery", "logistics", "shipping", "dispatch"},
	"dispatch":    {"delivery", "logistics", "shipping"},
	"electricity": {"electricity", "power", "utilities", "nepa", "phcn"},
	"nepa":        {"electricity", "power", "utilities"},
}

var tokenCleanRe = regexp.MustCompile(`[^a-z0-9]+`)
var fromSupplierRe = regexp.MustCompile(`(?i)\b(?:from|at|to)\s+([A-Z][A-Za-z0-9&'.-]*(?:\s+[A-Z][A-Za-z0-9&'.-]*){0,3})`)

var searchStopWords = map[string]struct{}{
	"for": {}, "from": {}, "the": {}, "and": {}, "with": {}, "into": {}, "onto": {},
	"this": {}, "that": {}, "was": {}, "were": {}, "are": {}, "bought": {}, "buy": {},
	"paid": {}, "pay": {}, "spent": {}, "spend": {}, "received": {}, "got": {}, "get": {},
	"today": {}, "yesterday": {}, "ngn": {}, "usd": {}, "naira": {}, "item": {}, "items": {},
}

func extractSearchTokens(text string) []string {
	parts := tokenCleanRe.Split(strings.ToLower(text), -1)
	seen := make(map[string]struct{}, len(parts))
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if len(p) < 3 {
			continue
		}
		if _, stop := searchStopWords[p]; stop {
			continue
		}
		if _, ok := seen[p]; !ok {
			seen[p] = struct{}{}
			out = append(out, p)
		}
		if syns, ok := domainSynonymMap[p]; ok {
			for _, s := range syns {
				if _, exists := seen[s]; !exists {
					seen[s] = struct{}{}
					out = append(out, s)
				}
			}
		}
	}
	return out
}

func scoreCategoryMatch(c catContextEntry, tokens []string) int {
	if len(tokens) == 0 {
		return 0
	}
	lowerName := strings.ToLower(c.Name)
	lowerPath := strings.ToLower(c.Path)
	score := 0
	for _, tok := range tokens {
		if strings.Contains(lowerName, tok) {
			score += 5
			if c.ParentID != 0 {
				score += 2 // prefer specific sub-category over generic parent
			}
		} else if strings.Contains(lowerPath, tok) {
			score += 2
		}
	}
	return score
}

func normalizeCategoryDirection(dir string) string {
	switch strings.ToLower(strings.TrimSpace(dir)) {
	case "money_in", "income":
		return "money_in"
	case "money_out", "expense":
		return "money_out"
	default:
		return ""
	}
}

// matchDeterministicCategory attempts to match a workspace category matching the draft direction
// when the provider omitted a category. Returns matched entry (if clear winner) and candidate labels if ambiguous.
func matchDeterministicCategory(cats []catContextEntry, direction, narration, itemSummary string) (*catContextEntry, []string) {
	wantDir := normalizeCategoryDirection(direction)
	if wantDir == "" {
		return nil, nil
	}
	tokens := extractSearchTokens(narration + " " + itemSummary)
	if len(tokens) == 0 {
		return nil, nil
	}
	type cand struct {
		entry catContextEntry
		score int
	}
	var matches []cand
	for _, c := range cats {
		cDir := normalizeCategoryDirection(c.Direction)
		if cDir != "" && cDir != wantDir {
			continue
		}
		sc := scoreCategoryMatch(c, tokens)
		if sc >= 5 {
			matches = append(matches, cand{entry: c, score: sc})
		}
	}
	if len(matches) == 0 {
		return nil, nil
	}
	sort.SliceStable(matches, func(i, j int) bool {
		if matches[i].score != matches[j].score {
			return matches[i].score > matches[j].score
		}
		return matches[i].entry.ParentID > matches[j].entry.ParentID
	})
	// Clear single winner, dominant top score, or top child beating its own parent category.
	if len(matches) == 1 || matches[0].score >= matches[1].score+3 ||
		(matches[0].entry.ParentID != 0 && matches[0].entry.ParentID == matches[1].entry.ID) {
		winner := matches[0].entry
		return &winner, nil
	}
	// Ambiguous between top candidates
	opts := make([]string, 0, 3)
	for i := 0; i < len(matches) && i < 3; i++ {
		opts = append(opts, matches[i].entry.Path)
	}
	return nil, opts
}

func extractSupplierFallback(narration string) string {
	m := fromSupplierRe.FindStringSubmatch(narration)
	if len(m) >= 2 {
		cand := strings.TrimSpace(m[1])
		// Exclude common non-vendor trailing words
		low := strings.ToLower(cand)
		if low != "today" && low != "yesterday" && low != "cash" && low != "bank" {
			return cand
		}
	}
	return ""
}

func inferMatchedModule(wsKind, direction, purpose string, enabled map[string]bool) string {
	switch purpose {
	case "invoice_allocation":
		return "invoices"
	case "bill_allocation":
		if enabled["procurement"] {
			return "procurement"
		}
		if enabled["purchases"] {
			return "purchases"
		}
		return "money"
	case "inventory":
		if enabled["stock"] {
			return "stock"
		}
		return "purchases"
	case "loan_split":
		if enabled["loans"] {
			return "loans"
		}
		return "money"
	}
	if wsKind == "business" {
		if direction == "money_out" && enabled["purchases"] {
			return "purchases"
		}
		return "money"
	}
	if direction == "money_in" {
		if enabled["salary"] && strings.Contains(purpose, "salary") {
			return "salary"
		}
		if enabled["gigs"] && strings.Contains(purpose, "gig") {
			return "gigs"
		}
	}
	return "money"
}

func detectScopeMismatch(wsKind, draftScope, narration string) (bool, string) {
	if wsKind == "business" && draftScope == "personal" {
		return true, "This looks like a personal transaction, but you're in a Business workspace. Would you like to record it here anyway or switch to your Personal workspace?"
	}
	if wsKind == "personal" && draftScope == "business" {
		return true, "This looks like a business transaction, but you're in a Personal workspace. Would you like to record it here anyway or switch to your Business workspace?"
	}
	low := strings.ToLower(narration)
	if wsKind == "business" {
		personalCues := []string{"my personal", "for home", "family groceries", "school fees", "my child", "personal rent", "house groceries"}
		for _, cue := range personalCues {
			if strings.Contains(low, cue) {
				return true, "This sounds like a personal expense inside your Business workspace. Confirm if it should stay in Business or switch to your Personal workspace."
			}
		}
	}
	return false, ""
}

func buildAssistantReply(draft db.AiDraft, dto AIDraftDTO) string {
	if strings.TrimSpace(draft.ClarificationQuestion) != "" {
		if strings.TrimSpace(draft.AssistantSummary) != "" {
			return strings.TrimSpace(draft.AssistantSummary) + " " + strings.TrimSpace(draft.ClarificationQuestion)
		}
		return strings.TrimSpace(draft.ClarificationQuestion)
	}
	if strings.TrimSpace(draft.AssistantSummary) != "" {
		return strings.TrimSpace(draft.AssistantSummary)
	}
	dirLabel := "expense"
	if draft.Direction == "money_in" {
		dirLabel = "income"
	} else if draft.Direction == "transfer" {
		dirLabel = "transfer"
	}
	parts := []string{fmt.Sprintf("I prepared a %s %s draft", draft.Scope, dirLabel)}
	if draft.AmountMajor != "" {
		parts = append(parts, fmt.Sprintf("for %s %s", strings.TrimSpace(draft.Currency), draft.AmountMajor))
	}
	if draft.SupplierName != "" {
		parts = append(parts, fmt.Sprintf("(%s)", draft.SupplierName))
	}
	if dto.CategoryPath != "" {
		parts = append(parts, fmt.Sprintf("under %s", dto.CategoryPath))
	}
	summary := strings.Join(parts, " ") + "."
	if draft.Status == "draft" {
		return summary + " Review the details below and click Confirm & record when ready."
	}
	return summary + " Please review the highlighted fields below before confirming."
}

// ---------------- Conversations Service ----------------

func (s *Service) CreateAIConversation(ctx context.Context, workspaceID, userID int64, in CreateAIConversationInput) (AIConversationDTO, error) {
	title := strings.TrimSpace(in.Title)
	if title == "" {
		title = "New conversation"
	}
	if len([]rune(title)) > 80 {
		title = string([]rune(title)[:80])
	}
	row, err := s.queries.CreateAIConversation(ctx, db.CreateAIConversationParams{
		WorkspaceID: workspaceID,
		UserID:      userID,
		Title:       title,
	})
	if err != nil {
		return AIConversationDTO{}, err
	}
	return toAIConversationDTO(row), nil
}

func (s *Service) ListAIConversations(ctx context.Context, workspaceID, userID int64) ([]AIConversationDTO, error) {
	rows, err := s.queries.ListAIConversations(ctx, db.ListAIConversationsParams{
		WorkspaceID: workspaceID,
		UserID:      userID,
		Limit:       25,
	})
	if err != nil {
		return nil, err
	}
	out := make([]AIConversationDTO, 0, len(rows))
	for _, r := range rows {
		out = append(out, toAIConversationDTO(r))
	}
	return out, nil
}

func (s *Service) GetAIConversation(ctx context.Context, workspaceID, userID, conversationID int64) (AIConversationDetail, error) {
	conv, err := s.queries.GetAIConversationByID(ctx, db.GetAIConversationByIDParams{
		ID:          conversationID,
		WorkspaceID: workspaceID,
	})
	if isNoRows(err) {
		return AIConversationDetail{}, ErrNotFound
	}
	if err != nil {
		return AIConversationDetail{}, err
	}
	if conv.UserID != userID {
		return AIConversationDetail{}, ErrNotFound
	}

	msgs, err := s.queries.ListAIMessagesByConversation(ctx, db.ListAIMessagesByConversationParams{
		WorkspaceID:    workspaceID,
		ConversationID: conv.ID,
		Limit:          100,
	})
	if err != nil {
		return AIConversationDetail{}, err
	}
	draftRows, err := s.queries.ListAIDraftsByConversation(ctx, db.ListAIDraftsByConversationParams{
		WorkspaceID:    workspaceID,
		ConversationID: pgtype.Int8{Int64: conv.ID, Valid: true},
	})
	if err != nil {
		return AIConversationDetail{}, err
	}
	draftDTOs := s.BuildAIDraftDTOs(ctx, workspaceID, draftRows)
	draftByID := make(map[int64]AIDraftDTO, len(draftDTOs))
	for _, d := range draftDTOs {
		draftByID[d.ID] = d
	}

	msgDTOs := make([]AIMessageDTO, 0, len(msgs))
	for _, m := range msgs {
		msgDTOs = append(msgDTOs, toAIMessageDTO(m, draftByID))
	}

	return AIConversationDetail{
		Conversation: toAIConversationDTO(conv),
		Messages:     msgDTOs,
		Drafts:       draftDTOs,
	}, nil
}

func toAIMessageDTO(m db.AiMessage, draftByID map[int64]AIDraftDTO) AIMessageDTO {
	dto := AIMessageDTO{
		ID:             m.ID,
		ConversationID: m.ConversationID,
		WorkspaceID:    m.WorkspaceID,
		Role:           m.Role,
		Content:        m.Content,
		CreatedAt:      m.CreatedAt.Time,
	}
	if m.AiRequestID.Valid {
		v := m.AiRequestID.Int64
		dto.AIRequestID = &v
	}
	if m.AiDraftID.Valid {
		v := m.AiDraftID.Int64
		dto.AIDraftID = &v
		if d, ok := draftByID[v]; ok {
			cp := d
			dto.Draft = &cp
		}
	}
	if m.DraftRevision.Valid {
		v := m.DraftRevision.Int32
		dto.DraftRevision = &v
	}
	_ = json.Unmarshal(m.Metadata, &dto.Metadata)
	return dto
}

func (s *Service) SendAIChatMessage(
	ctx context.Context,
	workspaceID, userID, conversationID int64,
	idempKey string,
	in SendAIChatMessageInput,
) (AIChatTurnResult, error) {
	conv, err := s.queries.GetAIConversationByID(ctx, db.GetAIConversationByIDParams{
		ID:          conversationID,
		WorkspaceID: workspaceID,
	})
	if isNoRows(err) {
		return AIChatTurnResult{}, ErrNotFound
	}
	if err != nil {
		return AIChatTurnResult{}, err
	}
	if conv.UserID != userID {
		return AIChatTurnResult{}, ErrNotFound
	}

	cleanedMsg, err := ai.SanitizePromptInput(in.Message, 2000)
	if err != nil {
		if ai.ClassifyError(err) == ai.FailureInputTooLarge {
			return AIChatTurnResult{}, ErrAIInputTooLarge
		}
		return AIChatTurnResult{}, err
	}

	// Build recent conversation turns for context before persisting this turn.
	priorMsgs, _ := s.queries.ListAIMessagesByConversation(ctx, db.ListAIMessagesByConversationParams{
		WorkspaceID:    workspaceID,
		ConversationID: conv.ID,
		Limit:          20,
	})
	history := make([]ai.ConversationTurn, 0, 6)
	startIdx := 0
	if len(priorMsgs) > 6 {
		startIdx = len(priorMsgs) - 6
	}
	for _, pm := range priorMsgs[startIdx:] {
		if pm.Role == "user" || pm.Role == "assistant" {
			history = append(history, ai.ConversationTurn{Role: pm.Role, Content: pm.Content})
		}
	}

	// Load active draft if still open (unconfirmed & not discarded).
	var activeDraftRow *db.AiDraft
	var activeDraftCtx *ai.ActiveDraftContext
	if conv.ActiveDraftID.Valid {
		if d, dErr := s.queries.GetAIDraftByID(ctx, db.GetAIDraftByIDParams{ID: conv.ActiveDraftID.Int64, WorkspaceID: workspaceID}); dErr == nil {
			if d.Status == "draft" || d.Status == "needs_review" {
				activeDraftRow = &d
				var miss []string
				_ = json.Unmarshal(d.MissingFields, &miss)
				eff := ""
				if d.EffectiveDate.Valid {
					eff = d.EffectiveDate.Time.Format("2006-01-02")
				}
				activeDraftCtx = &ai.ActiveDraftContext{
					Scope:             d.Scope,
					Direction:         d.Direction,
					Purpose:           d.Purpose,
					AmountMajor:       d.AmountMajor,
					Currency:          strings.TrimSpace(d.Currency),
					EffectiveDate:     eff,
					AccountAlias:      d.AccountAlias.String,
					CategoryAlias:     d.CategoryAlias.String,
					CounterpartyAlias: d.CounterpartyAlias.String,
					SupplierName:      d.SupplierName,
					Description:       d.Description,
					MissingFields:     miss,
				}
			}
		}
	}

	// Persist user message.
	userMsgRow, err := s.queries.CreateAIMessage(ctx, db.CreateAIMessageParams{
		ConversationID: conv.ID,
		WorkspaceID:    workspaceID,
		UserID:         pgtype.Int8{Int64: userID, Valid: true},
		Role:           "user",
		Content:        cleanedMsg,
		Metadata:       []byte(`{}`),
	})
	if err != nil {
		return AIChatTurnResult{}, err
	}

	// Handle explicit confirmation sent through chat deterministically (no LLM call or AI credit consumed).
	if isChatConfirmationPhrase(cleanedMsg) {
		return s.handleChatConfirmationTurn(ctx, workspaceID, userID, conv, userMsgRow, idempKey, in)
	}

	// Layer 0: Handle greetings, thanks, and help deterministically (0 tokens, 0 credits, instant reply + quick suggestions).
	if isChatGreetingOrHelp(cleanedMsg) {
		return s.handleZeroTokenGreetingTurn(ctx, workspaceID, conv, userMsgRow, cleanedMsg, in.ScopeHint)
	}

	// Layer 0b: Off-topic & coming-soon guardrail (0 tokens, 0 credits, never loads accounts/categories or calls LLM).
	// Only applied when there is no open draft awaiting a follow-up reply.
	if activeDraftRow == nil {
		if guard := classifyZeroTokenGuardrail(cleanedMsg); guard != "" {
			return s.handleZeroTokenGuardrailTurn(ctx, workspaceID, conv, userMsgRow, guard, in.ScopeHint)
		}
	}

	// Layer 1: If there is an open draft missing an account or category and the user replied with an exact
	// account/category name (e.g. clicking a suggestion chip or typing "Cash" / "GTBank"), update the draft
	// directly in Go without spending an LLM call or AI credit.
	if activeDraftRow != nil {
		if fastRes, handled, fastErr := s.tryZeroTokenClarificationTurn(ctx, workspaceID, conv, userMsgRow, *activeDraftRow, cleanedMsg); handled {
			return fastRes, fastErr
		}
	}

	// Parse message through domain-aware AI pipeline.
	selectedModel := strings.ToLower(strings.TrimSpace(in.Model))
	if selectedModel == "" {
		selectedModel = "fast"
	}
	selectedEffort := strings.ToLower(strings.TrimSpace(in.Effort))
	if selectedEffort == "" {
		selectedEffort = "medium"
	}
	parseRes, parseErr := s.parseAIMoneyDraftWithContext(
		ctx,
		workspaceID,
		userID,
		idempKey,
		CreateAIMoneyDraftInput{
			Narration:     cleanedMsg,
			ScopeHint:     in.ScopeHint,
			DirectionHint: in.DirectionHint,
			Model:         selectedModel,
			Effort:        selectedEffort,
		},
		&conv.ID,
		history,
		activeDraftCtx,
	)
	if parseErr != nil {
		// Record a helpful assistant failure message in the transcript without claiming anything was saved.
		errMetaBytes, _ := json.Marshal(AIMessageMetadata{Action: "error"})
		errText := "I couldn't process that right now. Your credit was not consumed—you can retry or switch to manual entry."
		if errors.Is(parseErr, ErrAICreditLimitReached) || errors.Is(parseErr, ErrAINotEntitled) || errors.Is(parseErr, ErrAIModuleDisabled) || errors.Is(parseErr, ErrAIRateLimited) {
			errText = parseErr.Error()
		}
		_, _ = s.queries.CreateAIMessage(ctx, db.CreateAIMessageParams{
			ConversationID: conv.ID,
			WorkspaceID:    workspaceID,
			Role:           "assistant",
			Content:        errText,
			Metadata:       errMetaBytes,
		})
		_ = s.queries.TouchAIConversation(ctx, db.TouchAIConversationParams{ID: conv.ID, WorkspaceID: workspaceID})
		return AIChatTurnResult{}, parseErr
	}

	draftDTOs := s.BuildAIDraftDTOs(ctx, workspaceID, parseRes.Drafts)
	draftByID := make(map[int64]AIDraftDTO, len(draftDTOs))
	for _, d := range draftDTOs {
		draftByID[d.ID] = d
	}

	var primaryDraft *db.AiDraft
	var primaryDTO *AIDraftDTO
	if len(parseRes.Drafts) > 0 {
		primaryDraft = &parseRes.Drafts[0]
		primaryDTO = &draftDTOs[0]
	}

	// Build assistant transcript response & trace metadata.
	reqDTO := toAIRequestDTO(parseRes.Request)
	meta := AIMessageMetadata{
		Provider:       parseRes.Request.Provider.String,
		Model:          parseRes.Request.Model.String,
		ModelTier:      selectedModel,
		Effort:         selectedEffort,
		CreditsCharged: aiCreditCostForSelection(selectedModel, selectedEffort),
		InputTokens:    parseRes.Request.InputTokens,
		OutputTokens:   parseRes.Request.OutputTokens,
		TotalTokens:    parseRes.Request.InputTokens + parseRes.Request.OutputTokens,
		LatencyMs:      parseRes.Request.LatencyMs,
		Action:         "draft_created",
	}
	var assistantContent string
	var linkedDraftID pgtype.Int8
	var linkedRevision pgtype.Int4
	if primaryDraft != nil && primaryDTO != nil {
		linkedDraftID = pgtype.Int8{Int64: primaryDraft.ID, Valid: true}
		linkedRevision = pgtype.Int4{Int32: primaryDraft.Revision, Valid: true}
		meta.Scope = primaryDTO.Scope
		meta.Direction = primaryDTO.Direction
		meta.CategoryPath = primaryDTO.CategoryPath
		meta.MatchedModule = primaryDTO.MatchedModule
		meta.SupplierName = primaryDTO.SupplierName
		meta.Warnings = primaryDTO.Warnings
		meta.Tasks = buildDraftTasks(*primaryDTO, activeDraftRow != nil)
		if primaryDTO.Status == "needs_review" {
			meta.Action = "clarification_needed"
		} else if activeDraftRow != nil {
			meta.Action = "draft_updated"
		}
		assistantContent = buildAssistantReply(*primaryDraft, *primaryDTO)
		if len(draftDTOs) > 1 {
			for _, d := range draftDTOs {
				meta.DraftIDs = append(meta.DraftIDs, d.ID)
			}
			assistantContent = fmt.Sprintf("I made %d drafts from your message. Check each one below.", len(draftDTOs))
		}
	} else {
		assistantContent = "I couldn't find a clear transaction to draft. Could you share the amount, what it was for, and whether money came in or went out?"
		meta.Action = "clarification_needed"
	}
	metaBytes, _ := json.Marshal(meta)

	assistantMsgRow, err := s.queries.CreateAIMessage(ctx, db.CreateAIMessageParams{
		ConversationID: conv.ID,
		WorkspaceID:    workspaceID,
		Role:           "assistant",
		Content:        assistantContent,
		AiRequestID:    pgtype.Int8{Int64: parseRes.Request.ID, Valid: true},
		AiDraftID:      linkedDraftID,
		DraftRevision:  linkedRevision,
		Metadata:       metaBytes,
	})
	if err != nil {
		return AIChatTurnResult{}, err
	}

	newTitle := ""
	if conv.Title == "New conversation" || conv.Title == "" {
		newTitle = cleanedMsg
		if len([]rune(newTitle)) > 56 {
			newTitle = string([]rune(newTitle)[:56]) + "…"
		}
	}
	nextActive := conv.ActiveDraftID
	if linkedDraftID.Valid {
		nextActive = linkedDraftID
	}
	updatedConv, err := s.queries.UpdateAIConversationState(ctx, db.UpdateAIConversationStateParams{
		ID:            conv.ID,
		WorkspaceID:   workspaceID,
		Column3:       newTitle,
		ActiveDraftID: nextActive,
	})
	if err == nil {
		conv = updatedConv
	}

	return AIChatTurnResult{
		Conversation:     toAIConversationDTO(conv),
		UserMessage:      toAIMessageDTO(userMsgRow, draftByID),
		AssistantMessage: toAIMessageDTO(assistantMsgRow, draftByID),
		Request:          &reqDTO,
		Drafts:           draftDTOs,
	}, nil
}

func isChatConfirmationPhrase(msg string) bool {
	norm := strings.ToLower(strings.TrimSpace(msg))
	norm = strings.TrimRight(norm, ".!?")
	switch norm {
	case "confirm", "confirm it", "confirm and record", "confirm & record",
		"yes", "yes confirm", "yes, confirm", "yes record", "yes, record",
		"yes save", "yes, save", "yes save it", "yes, save it",
		"record it", "save it", "approve", "post it":
		return true
	default:
		return false
	}
}

func (s *Service) handleChatConfirmationTurn(
	ctx context.Context,
	workspaceID, userID int64,
	conv db.AiConversation,
	userMsgRow db.AiMessage,
	idempKey string,
	in SendAIChatMessageInput,
) (AIChatTurnResult, error) {
	if !in.CanConfirm {
		return AIChatTurnResult{}, ErrForbiddenAccount
	}

	convDrafts, err := s.queries.ListAIDraftsByConversation(ctx, db.ListAIDraftsByConversationParams{
		WorkspaceID:    workspaceID,
		ConversationID: pgtype.Int8{Int64: conv.ID, Valid: true},
	})
	if err != nil {
		return AIChatTurnResult{}, err
	}

	var openDrafts []db.AiDraft
	var target *db.AiDraft
	for i := range convDrafts {
		d := convDrafts[i]
		if in.ExpectedDraftID != nil && d.ID == *in.ExpectedDraftID {
			cp := d
			target = &cp
		}
		if d.Status == "draft" || d.Status == "needs_review" {
			openDrafts = append(openDrafts, d)
		}
	}

	if target == nil {
		if len(openDrafts) > 1 {
			metaBytes, _ := json.Marshal(AIMessageMetadata{Action: "clarification_needed"})
			_, _ = s.queries.CreateAIMessage(ctx, db.CreateAIMessageParams{
				ConversationID: conv.ID,
				WorkspaceID:    workspaceID,
				Role:           "assistant",
				Content:        fmt.Sprintf("There are %d open drafts in this conversation. Please click Confirm & record on the specific draft card you want to save.", len(openDrafts)),
				Metadata:       metaBytes,
			})
			return AIChatTurnResult{}, ErrAIConfirmationAmbiguous
		}
		if len(openDrafts) == 1 {
			cp := openDrafts[0]
			target = &cp
		} else if conv.ActiveDraftID.Valid {
			if d, dErr := s.queries.GetAIDraftByID(ctx, db.GetAIDraftByIDParams{ID: conv.ActiveDraftID.Int64, WorkspaceID: workspaceID}); dErr == nil {
				target = &d
			}
		}
	}

	if target == nil {
		metaBytes, _ := json.Marshal(AIMessageMetadata{Action: "clarification_needed"})
		assistRow, _ := s.queries.CreateAIMessage(ctx, db.CreateAIMessageParams{
			ConversationID: conv.ID,
			WorkspaceID:    workspaceID,
			Role:           "assistant",
			Content:        "There is no open draft to confirm yet. Describe a purchase or income first and I will prepare a draft for you to review.",
			Metadata:       metaBytes,
		})
		return AIChatTurnResult{
			Conversation:     toAIConversationDTO(conv),
			UserMessage:      toAIMessageDTO(userMsgRow, nil),
			AssistantMessage: toAIMessageDTO(assistRow, nil),
			Drafts:           []AIDraftDTO{},
		}, nil
	}

	// Idempotent replay when confirming an already confirmed draft.
	if target.Status == "confirmed" && target.ConfirmedRecordID.Valid {
		txDetail, gErr := s.GetTransaction(ctx, workspaceID, target.ConfirmedRecordID.Int64)
		if gErr != nil {
			return AIChatTurnResult{}, gErr
		}
		dto := s.BuildAIDraftDTO(ctx, workspaceID, *target)
		route := confirmedTransactionRoute(txDetail.Transaction.Direction, txDetail.Transaction.ID)
		recID := txDetail.Transaction.ID
		metaBytes, _ := json.Marshal(AIMessageMetadata{
			Action:               "draft_confirmed",
			ConfirmedRecordID:    &recID,
			ConfirmedRecordRoute: route,
		})
		assistRow, _ := s.queries.CreateAIMessage(ctx, db.CreateAIMessageParams{
			ConversationID: conv.ID,
			WorkspaceID:    workspaceID,
			Role:           "assistant",
			Content:        fmt.Sprintf("That draft was already recorded as record #%d — no duplicate entry was created.", txDetail.Transaction.ID),
			AiDraftID:      pgtype.Int8{Int64: target.ID, Valid: true},
			DraftRevision:  pgtype.Int4{Int32: target.Revision, Valid: true},
			Metadata:       metaBytes,
		})
		return AIChatTurnResult{
			Conversation:     toAIConversationDTO(conv),
			UserMessage:      toAIMessageDTO(userMsgRow, map[int64]AIDraftDTO{dto.ID: dto}),
			AssistantMessage: toAIMessageDTO(assistRow, map[int64]AIDraftDTO{dto.ID: dto}),
			Drafts:           []AIDraftDTO{dto},
			Confirmed:        toConfirmedRecordSummary(txDetail),
		}, nil
	}

	// Bind strictly to revision if provided; reject stale confirmation after edits.
	if in.ExpectedRevision != nil && *in.ExpectedRevision != target.Revision {
		metaBytes, _ := json.Marshal(AIMessageMetadata{Action: "clarification_needed"})
		_, _ = s.queries.CreateAIMessage(ctx, db.CreateAIMessageParams{
			ConversationID: conv.ID,
			WorkspaceID:    workspaceID,
			Role:           "assistant",
			Content:        fmt.Sprintf("This draft was updated to revision %d since your last review. Please check the latest details before confirming.", target.Revision),
			AiDraftID:      pgtype.Int8{Int64: target.ID, Valid: true},
			DraftRevision:  pgtype.Int4{Int32: target.Revision, Valid: true},
			Metadata:       metaBytes,
		})
		return AIChatTurnResult{}, ErrAIDraftRevisionMismatch
	}

	confirmKey := strings.TrimSpace(idempKey)
	if confirmKey == "" {
		confirmKey = fmt.Sprintf("confirm-ai-draft-%d-%d-r%d", workspaceID, target.ID, target.Revision)
	}
	txDetail, err := s.ConfirmAIDraftWithOptions(ctx, workspaceID, userID, target.ID, confirmKey, ConfirmAIDraftInput{
		ExpectedRevision: &target.Revision,
	})
	if err != nil {
		if errors.Is(err, ErrAIDraftRequiresReview) {
			metaBytes, _ := json.Marshal(AIMessageMetadata{Action: "clarification_needed"})
			_, _ = s.queries.CreateAIMessage(ctx, db.CreateAIMessageParams{
				ConversationID: conv.ID,
				WorkspaceID:    workspaceID,
				Role:           "assistant",
				Content:        "I can't record this draft yet because some required or flagged fields still need review on the card above.",
				AiDraftID:      pgtype.Int8{Int64: target.ID, Valid: true},
				DraftRevision:  pgtype.Int4{Int32: target.Revision, Valid: true},
				Metadata:       metaBytes,
			})
		}
		return AIChatTurnResult{}, err
	}

	refreshedDraft, _ := s.queries.GetAIDraftByID(ctx, db.GetAIDraftByIDParams{ID: target.ID, WorkspaceID: workspaceID})
	dto := s.BuildAIDraftDTO(ctx, workspaceID, refreshedDraft)
	// ConfirmAIDraftWithOptions already persisted the assistant confirmation message; fetch latest message for response.
	msgs, _ := s.queries.ListAIMessagesByConversation(ctx, db.ListAIMessagesByConversationParams{
		WorkspaceID:    workspaceID,
		ConversationID: conv.ID,
		Limit:          100,
	})
	var latestAssist db.AiMessage
	if len(msgs) > 0 {
		latestAssist = msgs[len(msgs)-1]
	}

	return AIChatTurnResult{
		Conversation:     toAIConversationDTO(conv),
		UserMessage:      toAIMessageDTO(userMsgRow, map[int64]AIDraftDTO{dto.ID: dto}),
		AssistantMessage: toAIMessageDTO(latestAssist, map[int64]AIDraftDTO{dto.ID: dto}),
		Drafts:           []AIDraftDTO{dto},
		Confirmed:        toConfirmedRecordSummary(txDetail),
	}, nil
}

func toConfirmedRecordSummary(detail TransactionDetail) *ConfirmedRecordSummary {
	t := detail.Transaction
	eff := ""
	if t.EffectiveDate.Valid {
		eff = t.EffectiveDate.Time.Format("2006-01-02")
	}
	return &ConfirmedRecordSummary{
		ID:               t.ID,
		Direction:        t.Direction,
		AmountMinor:      strconv.FormatInt(t.AmountMinor, 10),
		Currency:         strings.TrimSpace(t.Currency),
		EffectiveDate:    eff,
		CounterpartyName: t.CounterpartyName.String,
		Notes:            t.Notes.String,
		Route:            confirmedTransactionRoute(t.Direction, t.ID),
	}
}
