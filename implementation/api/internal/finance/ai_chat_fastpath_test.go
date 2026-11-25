package finance

import "testing"

func TestZeroTokenGreetingAndGuardrailIntent(t *testing.T) {
	greetings := []string{"hi", "Hello!", "how are you", "how are you doing?", "good morning", "thanks", "help"}
	for _, g := range greetings {
		if !isChatGreetingOrHelp(g) {
			t.Errorf("expected %q to match greeting/help", g)
		}
	}

	offTopic := []string{
		"how are you doing 670",
		"who won the football match yesterday",
		"write me a poem about rain",
		"what is 2 + 2",
	}
	for _, msg := range offTopic {
		if got := classifyZeroTokenGuardrail(msg); got != "off_topic" {
			t.Errorf("expected %q -> off_topic, got %q", msg, got)
		}
	}

	summaries := []string{
		"how much did I spend this month?",
		"what is my balance",
		"show me my finance overview",
	}
	for _, msg := range summaries {
		if got := classifyZeroTokenGuardrail(msg); got != "finance_summary_soon" {
			t.Errorf("expected %q -> finance_summary_soon, got %q", msg, got)
		}
	}

	records := []string{
		"I bought printer paper for ₦12,000 from OfficeMart",
		"paid 5000 for diesel",
		"received 150000 from Ada",
		"sold 3 bags for 45000",
		"spent 8000 on data",
		"₦25,000 OfficeMart",
	}
	for _, msg := range records {
		if got := classifyZeroTokenGuardrail(msg); got != "" {
			t.Errorf("expected record %q to pass through to AI, got %q", msg, got)
		}
	}
}
