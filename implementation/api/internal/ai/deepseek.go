package ai

import (
	"strings"
	"time"
)

// NewDeepSeekProvider returns an OpenAI-compatible provider configured for DeepSeek.
func NewDeepSeekProvider(apiKey, model string, timeout time.Duration) *OpenAICompatProvider {
	if strings.TrimSpace(model) == "" {
		model = "deepseek-chat"
	}
	return NewOpenAICompatProvider("deepseek", "https://api.deepseek.com/v1/chat/completions", apiKey, model, timeout)
}
