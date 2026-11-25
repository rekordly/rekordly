package ai

import (
	"context"
	"strings"
	"time"
)

// Orchestrator routes money-draft parsing to the configured default provider (or a named
// tier route such as "fast" / "smart") and falls back to the next configured provider ONLY
// for allowed transient/provider failures. It bounds schema-repair attempts to 1 per provider.
type Orchestrator struct {
	primary         MoneyDraftProvider
	fallback        MoneyDraftProvider
	routes          map[string][]MoneyDraftProvider
	timeout         time.Duration
	maxInputChars   int
	maxOutputTokens int
	allowRepair     bool
}

func NewOrchestrator(primary, fallback MoneyDraftProvider, timeout time.Duration, maxInputChars, maxOutputTokens int) *Orchestrator {
	if timeout <= 0 {
		timeout = 45 * time.Second
	}
	if maxInputChars <= 0 {
		maxInputChars = 2000
	}
	if maxOutputTokens <= 0 {
		maxOutputTokens = 1500
	}
	return &Orchestrator{
		primary:         primary,
		fallback:        fallback,
		timeout:         timeout,
		maxInputChars:   maxInputChars,
		maxOutputTokens: maxOutputTokens,
		allowRepair:     true,
	}
}

// WithRoutes registers named provider preference chains (e.g., "fast", "smart").
func (o *Orchestrator) WithRoutes(routes map[string][]MoneyDraftProvider) *Orchestrator {
	o.routes = routes
	return o
}

type AttemptTrace struct {
	Meta ProviderMetadata
}

type OrchestratorResult struct {
	Response StructuredDraftResponse
	Attempts []AttemptTrace
}

func (o *Orchestrator) resolveChain(modelPref string) []MoneyDraftProvider {
	pref := strings.ToLower(strings.TrimSpace(modelPref))
	var raw []MoneyDraftProvider
	if pref != "" && len(o.routes) > 0 {
		if list, ok := o.routes[pref]; ok && len(list) > 0 {
			raw = list
		}
	}
	if len(raw) == 0 {
		if o.primary != nil {
			raw = append(raw, o.primary)
		}
		if o.fallback != nil {
			raw = append(raw, o.fallback)
		}
	}
	seen := make(map[string]bool, len(raw))
	out := make([]MoneyDraftProvider, 0, len(raw))
	for _, p := range raw {
		if p == nil || !p.IsConfigured() {
			continue
		}
		key := p.Name() + ":" + p.Model()
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, p)
	}
	return out
}

func (o *Orchestrator) Parse(ctx context.Context, req ParseMoneyDraftRequest) (OrchestratorResult, error) {
	cleaned, err := SanitizePromptInput(req.Narration, o.maxInputChars)
	if err != nil {
		return OrchestratorResult{}, err
	}
	req.Narration = cleaned
	req.MaxOutputTokens = o.maxOutputTokens
	switch strings.ToLower(strings.TrimSpace(req.Effort)) {
	case "low":
		if req.MaxOutputTokens > 900 {
			req.MaxOutputTokens = 900
		}
	case "high":
		if req.MaxOutputTokens < 1800 {
			req.MaxOutputTokens = 1800
		}
	}

	callCtx, cancel := context.WithTimeout(ctx, o.timeout)
	defer cancel()

	chain := o.resolveChain(req.ModelPreference)
	if len(chain) == 0 {
		return OrchestratorResult{}, &ProviderError{
			Provider:  "orchestrator",
			Class:     FailureUnavailable,
			Retryable: true,
			Message:   "no ai provider is configured",
		}
	}

	var attempts []AttemptTrace
	var lastResp StructuredDraftResponse
	var lastErr error
	for idx, provider := range chain {
		isFallback := idx > 0
		resp, pErr := o.callWithSingleRepair(callCtx, provider, req, isFallback, &attempts)
		if pErr == nil {
			return OrchestratorResult{Response: resp, Attempts: attempts}, nil
		}
		lastResp = resp
		lastErr = pErr
		if !isFallbackEligible(pErr) || callCtx.Err() != nil {
			return OrchestratorResult{Response: lastResp, Attempts: attempts}, lastErr
		}
	}

	return OrchestratorResult{Response: lastResp, Attempts: attempts}, lastErr
}

func (o *Orchestrator) callWithSingleRepair(
	ctx context.Context,
	provider MoneyDraftProvider,
	req ParseMoneyDraftRequest,
	isFallback bool,
	attempts *[]AttemptTrace,
) (StructuredDraftResponse, error) {
	resp, err := provider.ParseMoneyDraft(ctx, req)
	resp.Meta.IsFallback = isFallback
	*attempts = append(*attempts, AttemptTrace{Meta: resp.Meta})
	if err == nil {
		return resp, nil
	}
	// At most ONE bounded schema-repair attempt when output failed strict JSON validation.
	if o.allowRepair && ClassifyError(err) == FailureInvalidOutput && ctx.Err() == nil {
		repairReq := req
		repairReq.RepairHint = "Previous response failed strict money-draft.v1 JSON schema validation. Return ONLY valid JSON with schema_version='money-draft.v1' and records array."
		resp2, err2 := provider.ParseMoneyDraft(ctx, repairReq)
		resp2.Meta.IsFallback = isFallback
		*attempts = append(*attempts, AttemptTrace{Meta: resp2.Meta})
		return resp2, err2
	}
	return resp, err
}

func isFallbackEligible(err error) bool {
	cls := ClassifyError(err)
	return cls == FailureTimeout || cls == FailureRateLimited || cls == FailureUpstream5xx || cls == FailureUnavailable
}
