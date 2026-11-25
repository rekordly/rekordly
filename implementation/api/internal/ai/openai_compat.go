package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"
)

// OpenAICompatProvider talks to any OpenAI-compatible chat completions endpoint
// (DeepSeek, Z.ai / Zhipu GLM, OpenAI, etc.) using structured JSON mode and
// automatic prefix-cache-friendly message ordering.
type OpenAICompatProvider struct {
	providerName string
	apiKey       string
	model        string
	baseURL      string
	httpClient   *http.Client
}

func NewOpenAICompatProvider(providerName, baseURL, apiKey, model string, timeout time.Duration) *OpenAICompatProvider {
	if timeout <= 0 {
		timeout = 45 * time.Second
	}
	return &OpenAICompatProvider{
		providerName: strings.ToLower(strings.TrimSpace(providerName)),
		apiKey:       strings.TrimSpace(apiKey),
		model:        strings.TrimSpace(model),
		baseURL:      strings.TrimSpace(baseURL),
		httpClient:   &http.Client{Timeout: timeout},
	}
}

func NewZAIProvider(apiKey, model string, timeout time.Duration) *OpenAICompatProvider {
	if strings.TrimSpace(model) == "" {
		model = "glm-4.7-flash"
	}
	return NewOpenAICompatProvider("zai", "https://api.z.ai/api/paas/v4/chat/completions", apiKey, model, timeout)
}

func NewOpenAIProvider(apiKey, model string, timeout time.Duration) *OpenAICompatProvider {
	if strings.TrimSpace(model) == "" {
		model = "gpt-4o-mini"
	}
	return NewOpenAICompatProvider("openai", "https://api.openai.com/v1/chat/completions", apiKey, model, timeout)
}

func (p *OpenAICompatProvider) Name() string       { return p.providerName }
func (p *OpenAICompatProvider) Model() string      { return p.model }
func (p *OpenAICompatProvider) IsConfigured() bool { return p.apiKey != "" && p.baseURL != "" }

func (p *OpenAICompatProvider) ParseMoneyDraft(ctx context.Context, req ParseMoneyDraftRequest) (StructuredDraftResponse, error) {
	start := time.Now()
	if !p.IsConfigured() {
		return StructuredDraftResponse{
			Meta: ProviderMetadata{Provider: p.providerName, Model: p.model, FailureClass: FailureUnavailable},
		}, &ProviderError{Provider: p.providerName, Class: FailureUnavailable, Retryable: true, Message: p.providerName + " api key is not configured"}
	}

	maxTokens := req.MaxOutputTokens
	if maxTokens <= 0 {
		maxTokens = 1200
	}
	temp := 0.15
	if req.Effort == "low" {
		temp = 0.05
	} else if req.Effort == "high" {
		temp = 0.2
	}

	// Cache-friendly 3-block message ordering:
	// 1. Static system instructions (globally cacheable across all users)
	// 2. Stable workspace context prefix (cacheable across turns in the same workspace)
	// 3. Dynamic user narration + date + history
	systemPrompt := SystemInstructions
	if wsBlock := buildWorkspaceContextBlock(req); wsBlock != "" {
		systemPrompt += "\n\nWORKSPACE CONTEXT:\n" + wsBlock
	}

	bodyObj := map[string]any{
		"model":       p.model,
		"temperature": temp,
		"max_tokens":  maxTokens,
		"response_format": map[string]string{
			"type": "json_object",
		},
		"messages": []map[string]string{
			{"role": "system", "content": systemPrompt},
			{"role": "user", "content": buildDynamicTurnJSON(req)},
		},
	}
	// Z.ai GLM-4.7 thinking models can burn max_tokens on reasoning instead of JSON unless
	// thinking is disabled for low/medium effort.
	if p.providerName == "zai" {
		if req.Effort == "high" {
			bodyObj["thinking"] = map[string]string{"type": "enabled"}
		} else {
			bodyObj["thinking"] = map[string]string{"type": "disabled"}
		}
	}

	bodyBytes, err := json.Marshal(bodyObj)
	if err != nil {
		return StructuredDraftResponse{}, err
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, p.baseURL, bytes.NewReader(bodyBytes))
	if err != nil {
		return StructuredDraftResponse{}, err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Authorization", "Bearer "+p.apiKey)

	resp, err := p.httpClient.Do(httpReq)
	if err != nil {
		cls := ClassifyError(err)
		if cls == FailureUnavailable {
			cls = FailureTimeout
		}
		return StructuredDraftResponse{
			Meta: ProviderMetadata{Provider: p.providerName, Model: p.model, LatencyMs: elapsedMs(start), FailureClass: cls},
		}, &ProviderError{Provider: p.providerName, Class: cls, Retryable: cls != FailureContextCancelled, Message: p.providerName + " request failed"}
	}
	defer resp.Body.Close()

	respBytes, err := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
	if err != nil {
		return StructuredDraftResponse{
			Meta: ProviderMetadata{Provider: p.providerName, Model: p.model, LatencyMs: elapsedMs(start), FailureClass: FailureUnavailable},
		}, &ProviderError{Provider: p.providerName, Class: FailureUnavailable, Retryable: true, Message: "failed reading " + p.providerName + " response"}
	}

	if resp.StatusCode != http.StatusOK {
		cls, retryable := classifyHTTPStatus(resp.StatusCode)
		// Treat 402 (insufficient balance) as unavailable & fallback-eligible so another configured provider can serve the request.
		if resp.StatusCode == http.StatusPaymentRequired {
			cls = FailureUnavailable
			retryable = true
		}
		return StructuredDraftResponse{
			Meta: ProviderMetadata{Provider: p.providerName, Model: p.model, LatencyMs: elapsedMs(start), FailureClass: cls},
		}, &ProviderError{Provider: p.providerName, Class: cls, Retryable: retryable, Message: p.providerName + " returned non-200 status"}
	}

	var chatResp struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Usage struct {
			PromptTokens        int `json:"prompt_tokens"`
			CompletionTokens    int `json:"completion_tokens"`
			PromptCacheHitTokens int `json:"prompt_cache_hit_tokens"`
			PromptTokensDetails struct {
				CachedTokens int `json:"cached_tokens"`
			} `json:"prompt_tokens_details"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(respBytes, &chatResp); err != nil || len(chatResp.Choices) == 0 {
		return StructuredDraftResponse{
			Meta: ProviderMetadata{Provider: p.providerName, Model: p.model, LatencyMs: elapsedMs(start), FailureClass: FailureInvalidOutput},
		}, &ProviderError{Provider: p.providerName, Class: FailureInvalidOutput, Retryable: false, Message: p.providerName + " response missing choice"}
	}

	cachedTokens := chatResp.Usage.PromptCacheHitTokens
	if cachedTokens == 0 {
		cachedTokens = chatResp.Usage.PromptTokensDetails.CachedTokens
	}

	rawText := chatResp.Choices[0].Message.Content
	parsed, parseErr := ParseStrictDraftJSON(rawText)
	meta := ProviderMetadata{
		Provider:        p.providerName,
		Model:           p.model,
		LatencyMs:       elapsedMs(start),
		InputTokens:     chatResp.Usage.PromptTokens,
		OutputTokens:    chatResp.Usage.CompletionTokens,
		CachedTokens:    cachedTokens,
		StructuredValid: parseErr == nil,
		FailureClass:    ClassifyError(parseErr),
	}
	parsed.Meta = meta
	if parseErr != nil {
		return parsed, parseErr
	}
	return parsed, nil
}
