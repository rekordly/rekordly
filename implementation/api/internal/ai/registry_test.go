package ai

import (
	"context"
	"testing"
)

type stubAIProvider struct {
	name       string
	model      string
	configured bool
}

func (s stubAIProvider) Name() string        { return s.name }
func (s stubAIProvider) Model() string       { return s.model }
func (s stubAIProvider) IsConfigured() bool  { return s.configured }
func (s stubAIProvider) ParseMoneyDraft(_ context.Context, _ ParseMoneyDraftRequest) (StructuredDraftResponse, error) {
	return StructuredDraftResponse{}, nil
}

func TestProviderRegistry_ChainAndStatuses(t *testing.T) {
	reg := NewProviderRegistry()
	reg.Register("gemini", stubAIProvider{name: "gemini", model: "gemini-2.5-flash", configured: true})
	reg.Register("openai", stubAIProvider{name: "openai", model: "gpt-4o-mini", configured: false})

	chain := reg.Chain("gemini", "openai", "missing")
	if len(chain) != 2 || chain[0].Name() != "gemini" || chain[1].Name() != "openai" {
		t.Fatalf("unexpected chain: %+v", chain)
	}
	statuses := reg.Statuses()
	if len(statuses) != 2 || !statuses[0].Configured || statuses[1].Configured {
		t.Fatalf("unexpected statuses: %+v", statuses)
	}
}
