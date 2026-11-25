package ai

import "testing"

func TestEstimateCostMicroUSD(t *testing.T) {
	// Z.ai glm-4.7-flash free tier -> $0.0000
	if got := EstimateCostMicroUSD("zai", "glm-4.7-flash", 3000, 2000, 150); got != 0 {
		t.Fatalf("expected free tier 0 micro-USD, got %d", got)
	}

	// DeepSeek flash with 80% cache hit (1000 in, 800 cached, 100 out):
	// (200 * 150_000 + 800 * 3_000 + 100 * 600_000) / 1_000_000 = (30M + 2.4M + 60M) / 1M = 92.4 -> 92 micro-USD
	dsCost := EstimateCostMicroUSD("deepseek", "deepseek-flash", 1000, 800, 100)
	if dsCost != 92 {
		t.Fatalf("expected 92 micro-USD for cached deepseek-flash, got %d", dsCost)
	}

	// DeepSeek flash uncached (1000 in, 0 cached, 100 out):
	// (1000 * 150_000 + 100 * 600_000) / 1_000_000 = 210 micro-USD
	dsUncached := EstimateCostMicroUSD("deepseek", "deepseek-flash", 1000, 0, 100)
	if dsUncached != 210 {
		t.Fatalf("expected 210 micro-USD for uncached deepseek-flash, got %d", dsUncached)
	}

	if got := FormatMicroUSD(4200); got != "0.0042" {
		t.Fatalf("expected 0.0042, got %s", got)
	}
	if got := FormatMicroUSD(1_250_000); got != "1.2500" {
		t.Fatalf("expected 1.2500, got %s", got)
	}
}
