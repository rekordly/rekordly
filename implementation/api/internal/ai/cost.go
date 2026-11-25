package ai

import (
	"fmt"
	"strings"
)

// modelRatesMicroPerMillion holds USD pricing expressed as micro-USD per 1M tokens
// (so $0.15/1M = 150_000, $0.003/1M = 3_000). Using integer arithmetic avoids float drift.
type modelRatesMicroPerMillion struct {
	inputUncached int64
	inputCached   int64
	output        int64
}

func ratesForModel(provider, model string) modelRatesMicroPerMillion {
	p := strings.ToLower(strings.TrimSpace(provider))
	m := strings.ToLower(strings.TrimSpace(model))

	switch {
	// Z.ai / Zhipu GLM
	case strings.Contains(m, "glm-4.7-flashx"):
		return modelRatesMicroPerMillion{inputUncached: 70_000, inputCached: 10_000, output: 400_000}
	case strings.Contains(m, "glm-4.7-flash"), strings.Contains(m, "glm-4.5-flash"):
		return modelRatesMicroPerMillion{inputUncached: 0, inputCached: 0, output: 0} // Free tier
	case strings.Contains(m, "glm-5.3-flash"):
		return modelRatesMicroPerMillion{inputUncached: 150_000, inputCached: 30_000, output: 500_000}
	case strings.Contains(m, "glm-4.5-air"):
		return modelRatesMicroPerMillion{inputUncached: 200_000, inputCached: 30_000, output: 1_100_000}

	// DeepSeek
	case strings.Contains(m, "deepseek-v4-pro"), strings.Contains(m, "deepseek-reasoner"):
		return modelRatesMicroPerMillion{inputUncached: 660_000, inputCached: 22_000, output: 1_980_000}
	case p == "deepseek", strings.Contains(m, "deepseek"):
		return modelRatesMicroPerMillion{inputUncached: 150_000, inputCached: 3_000, output: 600_000}

	// OpenAI
	case strings.Contains(m, "4.1-nano"), strings.Contains(m, "5-nano"):
		return modelRatesMicroPerMillion{inputUncached: 100_000, inputCached: 25_000, output: 400_000}
	case strings.Contains(m, "4o-mini"):
		return modelRatesMicroPerMillion{inputUncached: 150_000, inputCached: 75_000, output: 600_000}
	case strings.Contains(m, "4.1-mini"), strings.Contains(m, "5-mini"):
		return modelRatesMicroPerMillion{inputUncached: 400_000, inputCached: 100_000, output: 1_600_000}

	// Google Gemini
	case strings.Contains(m, "3.1-flash-lite"):
		return modelRatesMicroPerMillion{inputUncached: 250_000, inputCached: 25_000, output: 1_500_000}
	case strings.Contains(m, "3.5-flash-lite"):
		return modelRatesMicroPerMillion{inputUncached: 300_000, inputCached: 30_000, output: 2_500_000}
	case strings.Contains(m, "3.8-flash"), strings.Contains(m, "3.7-flash"):
		return modelRatesMicroPerMillion{inputUncached: 750_000, inputCached: 75_000, output: 3_750_000}
	case strings.Contains(m, "3.5-flash"), p == "gemini":
		return modelRatesMicroPerMillion{inputUncached: 1_500_000, inputCached: 150_000, output: 9_000_000}

	default:
		// Conservative fallback if an unrecognized model is configured.
		return modelRatesMicroPerMillion{inputUncached: 300_000, inputCached: 30_000, output: 1_200_000}
	}
}

// EstimateCostMicroUSD computes the estimated API cost in micro-USD (1 USD = 1,000,000 micro-USD).
// inputTokens is total prompt tokens (including cachedTokens).
func EstimateCostMicroUSD(provider, model string, inputTokens, cachedTokens, outputTokens int) int64 {
	if inputTokens < 0 {
		inputTokens = 0
	}
	if cachedTokens < 0 {
		cachedTokens = 0
	}
	if cachedTokens > inputTokens {
		cachedTokens = inputTokens
	}
	if outputTokens < 0 {
		outputTokens = 0
	}
	uncached := int64(inputTokens - cachedTokens)
	cached := int64(cachedTokens)
	out := int64(outputTokens)
	r := ratesForModel(provider, model)

	// (tokens * micro_usd_per_1M) / 1_000_000 with half-up rounding.
	numerator := uncached*r.inputUncached + cached*r.inputCached + out*r.output
	if numerator <= 0 {
		return 0
	}
	return (numerator + 500_000) / 1_000_000
}

// FormatMicroUSD formats micro-USD as a fixed 4-decimal USD string (e.g. 4200 -> "0.0042").
func FormatMicroUSD(microUSD int64) string {
	if microUSD <= 0 {
		return "0.0000"
	}
	whole := microUSD / 1_000_000
	frac := (microUSD % 1_000_000) / 100 // 4 decimal places (ten-thousandths of a dollar)
	return fmt.Sprintf("%d.%04d", whole, frac)
}
