package finance

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/rekordly/rekordly-api/internal/db"
)

// isChatGreetingOrHelp catches casual greetings, thanks, and help prompts before calling
// any LLM so Rekordly responds instantly with 0 tokens and 0 credits used.
func isChatGreetingOrHelp(msg string) bool {
	norm := strings.ToLower(strings.TrimSpace(msg))
	norm = strings.TrimRight(norm, ".!?")
	norm = strings.Join(strings.Fields(norm), " ")
	switch norm {
	case "hi", "hello", "hey", "hiya", "yo", "sup", "start",
		"good morning", "good afternoon", "good evening", "good day",
		"how are you", "how far", "what's up", "whats up",
		"help", "what can you do", "menu", "options",
		"thanks", "thank you", "ok", "okay", "cool", "got it", "great":
		return true
	default:
		return false
	}
}

func (s *Service) handleZeroTokenGreetingTurn(
	ctx context.Context,
	workspaceID int64,
	conv db.AiConversation,
	userMsgRow db.AiMessage,
	cleanedMsg, scopeHint string,
) (AIChatTurnResult, error) {
	wsKind := strings.ToLower(strings.TrimSpace(scopeHint))
	if wsKind != "business" && wsKind != "personal" {
		_ = s.pool.QueryRow(ctx, `SELECT kind FROM workspaces WHERE id = $1`, workspaceID).Scan(&wsKind)
	}

	norm := strings.ToLower(strings.TrimRight(strings.TrimSpace(cleanedMsg), ".!?"))
	var reply string
	var suggestions []string

	switch norm {
	case "thanks", "thank you", "ok", "okay", "cool", "got it", "great":
		reply = "You're welcome. Tell me whenever you'd like to record another expense, income, or sale."
	default:
		reply = "Hi! Tell me what happened in plain words and I'll draft it for you — nothing is recorded until you confirm."
	}

	if wsKind == "personal" {
		suggestions = []string{
			"Spent ₦12,000 on groceries",
			"Paid ₦8,000 for data",
			"Received my salary today",
		}
	} else {
		suggestions = []string{
			"Bought office supplies ₦12,000",
			"Paid ₦45,000 for diesel",
			"Received ₦150,000 from customer",
		}
	}

	meta := AIMessageMetadata{
		Action:         "greeting",
		CreditsCharged: 0,
		Suggestions:    suggestions,
	}
	metaBytes, _ := json.Marshal(meta)

	assistRow, err := s.queries.CreateAIMessage(ctx, db.CreateAIMessageParams{
		ConversationID: conv.ID,
		WorkspaceID:    workspaceID,
		Role:           "assistant",
		Content:        reply,
		Metadata:       metaBytes,
	})
	if err != nil {
		return AIChatTurnResult{}, err
	}
	_ = s.queries.TouchAIConversation(ctx, db.TouchAIConversationParams{ID: conv.ID, WorkspaceID: workspaceID})

	return AIChatTurnResult{
		Conversation:     toAIConversationDTO(conv),
		UserMessage:      toAIMessageDTO(userMsgRow, nil),
		AssistantMessage: toAIMessageDTO(assistRow, nil),
		Drafts:           []AIDraftDTO{},
	}, nil
}

// tryZeroTokenClarificationTurn handles short clarification replies against an open draft
// (for example selecting an account like "Cash" or "GTBank", or picking a category chip)
// directly in Go without calling the LLM or consuming an AI credit.
func (s *Service) tryZeroTokenClarificationTurn(
	ctx context.Context,
	workspaceID int64,
	conv db.AiConversation,
	userMsgRow db.AiMessage,
	activeDraft db.AiDraft,
	cleanedMsg string,
) (AIChatTurnResult, bool, error) {
	// Only intercept short single-intent replies (avoid intercepting full new transactions).
	if len([]rune(cleanedMsg)) > 60 {
		return AIChatTurnResult{}, false, nil
	}
	low := strings.ToLower(strings.TrimSpace(cleanedMsg))
	low = strings.TrimPrefix(low, "paid from ")
	low = strings.TrimPrefix(low, "from ")
	low = strings.TrimPrefix(low, "use ")
	low = strings.TrimPrefix(low, "account ")
	low = strings.TrimPrefix(low, "category ")
	low = strings.TrimSpace(low)
	if low == "" {
		return AIChatTurnResult{}, false, nil
	}

	var patch UpdateAIDraftInput
	matchedField := ""
	matchedLabel := ""

	// 1. Check active workspace money accounts by exact name match.
	if !activeDraft.AccountID.Valid {
		accounts, _ := s.queries.ListMoneyAccounts(ctx, db.ListMoneyAccountsParams{WorkspaceID: workspaceID})
		for _, a := range accounts {
			if !a.IsActive {
				continue
			}
			if strings.ToLower(strings.TrimSpace(a.Name)) == low {
				id := a.ID
				patch.AccountID = &id
				matchedField = "account"
				matchedLabel = a.Name
				break
			}
		}
	}

	// 2. Check active workspace categories by exact name or "Parent > Sub" path match.
	if matchedField == "" && !activeDraft.CategoryID.Valid {
		cats, _ := s.queries.ListCategories(ctx, db.ListCategoriesParams{WorkspaceID: workspaceID})
		parentNames := make(map[int64]string, len(cats))
		for _, c := range cats {
			if c.IsActive && !c.ParentID.Valid {
				parentNames[c.ID] = c.Name
			}
		}
		for _, c := range cats {
			if !c.IsActive {
				continue
			}
			path := c.Name
			if c.ParentID.Valid && parentNames[c.ParentID.Int64] != "" {
				path = parentNames[c.ParentID.Int64] + " > " + c.Name
			}
			if strings.ToLower(strings.TrimSpace(c.Name)) == low || strings.ToLower(strings.TrimSpace(path)) == low {
				id := c.ID
				patch.CategoryID = &id
				matchedField = "category"
				matchedLabel = path
				break
			}
		}
	}

	if matchedField == "" {
		return AIChatTurnResult{}, false, nil
	}

	updatedRow, err := s.UpdateAIDraft(ctx, workspaceID, activeDraft.ID, patch)
	if err != nil {
		return AIChatTurnResult{}, true, err
	}
	dto := s.BuildAIDraftDTO(ctx, workspaceID, updatedRow)

	stepTitle := fmt.Sprintf("Set %s to %s", matchedField, matchedLabel)
	tasks := []AITaskDTO{{
		ID:    fmt.Sprintf("draft-%d-r%d", dto.ID, dto.Revision),
		Title: "Updated the draft",
		Steps: []AITaskStepDTO{
			{Title: stepTitle, Status: "done"},
		},
	}}

	reply := fmt.Sprintf("Updated %s to %s. Review the draft below and click Confirm & record when ready.", matchedField, matchedLabel)
	action := "draft_updated"
	if dto.Status == "needs_review" {
		action = "clarification_needed"
		reply = fmt.Sprintf("Updated %s to %s. Please check the remaining highlighted field below before confirming.", matchedField, matchedLabel)
	}

	meta := AIMessageMetadata{
		Action:         action,
		CreditsCharged: 0,
		Scope:          dto.Scope,
		Direction:      dto.Direction,
		CategoryPath:   dto.CategoryPath,
		MatchedModule:  dto.MatchedModule,
		SupplierName:   dto.SupplierName,
		Warnings:       dto.Warnings,
		Tasks:          tasks,
	}
	metaBytes, _ := json.Marshal(meta)

	assistRow, err := s.queries.CreateAIMessage(ctx, db.CreateAIMessageParams{
		ConversationID: conv.ID,
		WorkspaceID:    workspaceID,
		Role:           "assistant",
		Content:        reply,
		AiDraftID:      pgtype.Int8{Int64: updatedRow.ID, Valid: true},
		DraftRevision:  pgtype.Int4{Int32: updatedRow.Revision, Valid: true},
		Metadata:       metaBytes,
	})
	if err != nil {
		return AIChatTurnResult{}, true, err
	}
	_ = s.queries.TouchAIConversation(ctx, db.TouchAIConversationParams{ID: conv.ID, WorkspaceID: workspaceID})

	draftByID := map[int64]AIDraftDTO{dto.ID: dto}
	return AIChatTurnResult{
		Conversation:     toAIConversationDTO(conv),
		UserMessage:      toAIMessageDTO(userMsgRow, draftByID),
		AssistantMessage: toAIMessageDTO(assistRow, draftByID),
		Drafts:           []AIDraftDTO{dto},
	}, true, nil
}

// buildDraftTasks builds concise past-tense structured task steps for the TaskList UI.
func buildDraftTasks(dto AIDraftDTO, isUpdate bool) []AITaskDTO {
	steps := make([]AITaskStepDTO, 0, 5)
	if dto.AmountMajor != "" {
		steps = append(steps, AITaskStepDTO{
			Title:  fmt.Sprintf("Found amount: %s %s", strings.TrimSpace(dto.Currency), dto.AmountMajor),
			Status: "done",
		})
	}
	if dto.CategoryPath != "" {
		steps = append(steps, AITaskStepDTO{
			Title:  fmt.Sprintf("Matched category: %s", dto.CategoryPath),
			Status: "done",
		})
	}
	if dto.SupplierName != "" {
		steps = append(steps, AITaskStepDTO{
			Title:  fmt.Sprintf("Matched contact: %s", dto.SupplierName),
			Status: "done",
		})
	}
	if dto.AccountName != "" {
		steps = append(steps, AITaskStepDTO{
			Title:  fmt.Sprintf("Matched account: %s", dto.AccountName),
			Status: "done",
		})
	}
	if len(dto.MissingFields) > 0 {
		steps = append(steps, AITaskStepDTO{
			Title:  fmt.Sprintf("Needs choosing: %s", strings.Join(dto.MissingFields, ", ")),
			Status: "done",
		})
	} else {
		steps = append(steps, AITaskStepDTO{
			Title:  "Draft ready to confirm",
			Status: "done",
		})
	}

	title := "Read your message"
	if isUpdate {
		title = "Updated the draft"
	}
	return []AITaskDTO{{
		ID:    fmt.Sprintf("draft-%d-r%d", dto.ID, dto.Revision),
		Title: title,
		Steps: steps,
	}}
}
