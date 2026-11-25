package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

type GeminiProvider struct {
	apiKey     string
	model      string
	baseURL    string
	httpClient *http.Client
}

func NewGeminiProvider(apiKey, model string, timeout time.Duration) *GeminiProvider {
	if strings.TrimSpace(model) == "" {
		model = "gemini-3.5-flash"
	}
	if timeout <= 0 {
		timeout = 45 * time.Second
	}
	return &GeminiProvider{
		apiKey:     strings.TrimSpace(apiKey),
		model:      strings.TrimSpace(model),
		baseURL:    "https://generativelanguage.googleapis.com/v1beta/models",
		httpClient: &http.Client{Timeout: timeout},
	}
}

func (g *GeminiProvider) Name() string       { return "gemini" }
func (g *GeminiProvider) Model() string      { return g.model }
func (g *GeminiProvider) IsConfigured() bool { return g.apiKey != "" }

func (g *GeminiProvider) ParseMoneyDraft(ctx context.Context, req ParseMoneyDraftRequest) (StructuredDraftResponse, error) {
	start := time.Now()
	if !g.IsConfigured() {
		return StructuredDraftResponse{
			Meta: ProviderMetadata{Provider: g.Name(), Model: g.model, FailureClass: FailureUnavailable},
		}, &ProviderError{Provider: g.Name(), Class: FailureUnavailable, Retryable: true, Message: "gemini api key is not configured"}
	}

	maxTokens := req.MaxOutputTokens
	if maxTokens <= 0 {
		maxTokens = 1500
	}

	bodyObj := map[string]any{
		"systemInstruction": map[string]any{
			"parts": []map[string]string{{"text": SystemInstructions}},
		},
		"contents": []map[string]any{
			{
				"role": "user",
				"parts": []map[string]string{
					{"text": buildUserPayloadJSON(req)},
				},
			},
		},
		"generationConfig": map[string]any{
			"temperature":      0.2,
			"maxOutputTokens":  maxTokens,
			"responseMimeType": "application/json",
			"responseSchema":   geminiMoneyDraftResponseSchema(),
		},
	}
	bodyBytes, err := json.Marshal(bodyObj)
	if err != nil {
		return StructuredDraftResponse{}, err
	}

	endpoint := strings.TrimRight(g.baseURL, "/") + "/" + g.model + ":generateContent?key=" + g.apiKey
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return StructuredDraftResponse{}, err
	}
	httpReq.Header.Set("Content-Type", "application/json")

	resp, err := g.httpClient.Do(httpReq)
	if err != nil {
		cls := ClassifyError(err)
		if cls == FailureUnavailable {
			cls = FailureTimeout
		}
		return StructuredDraftResponse{
			Meta: ProviderMetadata{Provider: g.Name(), Model: g.model, LatencyMs: elapsedMs(start), FailureClass: cls},
		}, &ProviderError{Provider: g.Name(), Class: cls, Retryable: cls != FailureContextCancelled, Message: "gemini request failed"}
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
	if err != nil {
		return StructuredDraftResponse{
			Meta: ProviderMetadata{Provider: g.Name(), Model: g.model, LatencyMs: elapsedMs(start), FailureClass: FailureUnavailable},
		}, &ProviderError{Provider: g.Name(), Class: FailureUnavailable, Retryable: true, Message: "failed reading gemini response"}
	}

	if resp.StatusCode != http.StatusOK {
		cls, retryable := classifyHTTPStatus(resp.StatusCode)
		detail := fmt.Sprintf("gemini returned HTTP %d", resp.StatusCode)
		var gemErr struct {
			Error struct {
				Status  string `json:"status"`
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(respBytes, &gemErr) == nil && gemErr.Error.Message != "" {
			msg := strings.TrimSpace(gemErr.Error.Message)
			if len(msg) > 220 {
				msg = msg[:220] + "..."
			}
			if gemErr.Error.Status != "" {
				detail = fmt.Sprintf("gemini HTTP %d (%s): %s", resp.StatusCode, gemErr.Error.Status, msg)
			} else {
				detail = fmt.Sprintf("gemini HTTP %d: %s", resp.StatusCode, msg)
			}
		}
		return StructuredDraftResponse{
			Meta: ProviderMetadata{Provider: g.Name(), Model: g.model, LatencyMs: elapsedMs(start), FailureClass: cls},
		}, &ProviderError{Provider: g.Name(), Class: cls, Retryable: retryable, Message: detail}
	}

	var gemResp struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text    string `json:"text"`
					Thought bool   `json:"thought"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
		UsageMetadata struct {
			PromptTokenCount        int `json:"promptTokenCount"`
			CachedContentTokenCount int `json:"cachedContentTokenCount"`
			CandidatesTokenCount    int `json:"candidatesTokenCount"`
		} `json:"usageMetadata"`
	}
	if err := json.Unmarshal(respBytes, &gemResp); err != nil || len(gemResp.Candidates) == 0 || len(gemResp.Candidates[0].Content.Parts) == 0 {
		return StructuredDraftResponse{
			Meta: ProviderMetadata{Provider: g.Name(), Model: g.model, LatencyMs: elapsedMs(start), FailureClass: FailureInvalidOutput},
		}, &ProviderError{Provider: g.Name(), Class: FailureInvalidOutput, Retryable: false, Message: "gemini response missing candidate content"}
	}

	rawText := ""
	for _, p := range gemResp.Candidates[0].Content.Parts {
		if !p.Thought && strings.TrimSpace(p.Text) != "" {
			rawText = p.Text
			break
		}
	}
	if rawText == "" {
		rawText = gemResp.Candidates[0].Content.Parts[0].Text
	}
	parsed, parseErr := ParseStrictDraftJSON(rawText)
	meta := ProviderMetadata{
		Provider:        g.Name(),
		Model:           g.model,
		LatencyMs:       elapsedMs(start),
		InputTokens:     gemResp.UsageMetadata.PromptTokenCount,
		OutputTokens:    gemResp.UsageMetadata.CandidatesTokenCount,
		CachedTokens:    gemResp.UsageMetadata.CachedContentTokenCount,
		StructuredValid: parseErr == nil,
		FailureClass:    ClassifyError(parseErr),
	}
	parsed.Meta = meta
	if parseErr != nil {
		return parsed, parseErr
	}
	return parsed, nil
}

func classifyHTTPStatus(code int) (FailureClass, bool) {
	switch {
	case code == http.StatusTooManyRequests:
		return FailureRateLimited, true
	case code >= 500 && code < 600:
		return FailureUpstream5xx, true
	case code == http.StatusUnauthorized || code == http.StatusForbidden:
		return FailureAuthFailed, false
	default:
		return FailureUnavailable, false
	}
}

func geminiFieldSignalSchema() map[string]any {
	return map[string]any{
		"type": "OBJECT",
		"properties": map[string]any{
			"confidence": map[string]any{"type": "STRING", "enum": []string{"explicit", "high", "medium", "low", "missing"}},
			"source":     map[string]any{"type": "STRING", "enum": []string{"explicit", "inferred", "missing"}},
		},
		"required": []string{"confidence", "source"},
	}
}

func geminiMoneyDraftResponseSchema() map[string]any {
	return map[string]any{
		"type": "OBJECT",
		"properties": map[string]any{
			"schema_version": map[string]any{
				"type": "STRING",
				"enum": []string{SchemaVersionV1},
			},
			"records": map[string]any{
				"type": "ARRAY",
				"items": map[string]any{
					"type": "OBJECT",
					"properties": map[string]any{
						"scope":              map[string]any{"type": "STRING", "enum": []string{"personal", "business", "unknown"}},
						"direction":          map[string]any{"type": "STRING", "enum": []string{"money_in", "money_out", "transfer", "unknown"}},
						"purpose":            map[string]any{"type": "STRING", "enum": []string{"personal_income", "personal_expense", "business_income", "business_direct_expense", "transfer", "invoice_allocation", "bill_allocation", "deposit_advance", "loan_split", "mixed_allocation", "inventory", "refund_return", "tax_wht", "opening_balance", "foreign_currency", "reversal", "unknown"}},
						"amount_major":       map[string]any{"type": "STRING"},
						"currency":           map[string]any{"type": "STRING"},
						"effective_date":     map[string]any{"type": "STRING"},
						"account_alias":      map[string]any{"type": "STRING", "nullable": true},
						"category_alias":     map[string]any{"type": "STRING", "nullable": true},
						"counterparty_alias": map[string]any{"type": "STRING", "nullable": true},
						"supplier_name":      map[string]any{"type": "STRING"},
						"item_summary":       map[string]any{"type": "STRING"},
						"line_items": map[string]any{
							"type":     "ARRAY",
							"maxItems": 10,
							"items": map[string]any{
								"type": "OBJECT",
								"properties": map[string]any{
									"item_name":       map[string]any{"type": "STRING"},
									"quantity":        map[string]any{"type": "STRING"},
									"unit_rate_major": map[string]any{"type": "STRING"},
								},
								"required": []string{"item_name", "quantity", "unit_rate_major"},
							},
						},
						"matched_module":         map[string]any{"type": "STRING"},
						"description":            map[string]any{"type": "STRING"},
						"assistant_summary":      map[string]any{"type": "STRING"},
						"clarification_question": map[string]any{"type": "STRING"},
						"fields": map[string]any{
							"type": "OBJECT",
							"properties": map[string]any{
								"amount":         geminiFieldSignalSchema(),
								"effective_date": geminiFieldSignalSchema(),
								"account":        geminiFieldSignalSchema(),
								"category":       geminiFieldSignalSchema(),
								"counterparty":   geminiFieldSignalSchema(),
								"scope":          geminiFieldSignalSchema(),
								"direction":      geminiFieldSignalSchema(),
							},
						},
						"missing_fields":       map[string]any{"type": "ARRAY", "maxItems": 6, "items": map[string]any{"type": "STRING"}},
						"warnings":             map[string]any{"type": "ARRAY", "maxItems": 4, "items": map[string]any{"type": "STRING"}},
						"clarification_hints":  map[string]any{"type": "ARRAY", "maxItems": 4, "items": map[string]any{"type": "STRING"}},
						"route_to_manual_flow": map[string]any{"type": "STRING"},
					},
					"required": []string{"scope", "direction", "purpose", "amount_major", "currency", "effective_date", "description"},
				},
			},
		},
		"required": []string{"schema_version", "records"},
	}
}
