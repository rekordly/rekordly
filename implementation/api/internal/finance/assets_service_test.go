package finance

import (
	"math"
	"testing"
	"time"
)

func TestDepreciationDue(t *testing.T) {
	start := time.Date(2024, time.January, 31, 0, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name               string
		through            time.Time
		cost, posted, want int64
	}{
		{"before the first completed month", start.AddDate(0, 0, 28), 1100, 0, 0},
		{"leap-year month end", time.Date(2024, time.February, 29, 0, 0, 0, 0, time.UTC), 1100, 0, 333},
		{"rounding remainder and residual floor", start.AddDate(0, 4, 0), 1100, 666, 334},
		{"already posted", start.AddDate(0, 4, 0), 1100, 1000, 0},
		{"large amounts", start.AddDate(0, 4, 0), math.MaxInt64, 0, math.MaxInt64 - 100},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := depreciationDue(tc.cost, 100, tc.posted, 3, start, tc.through); got != tc.want {
				t.Fatalf("depreciation = %d, want %d", got, tc.want)
			}
		})
	}
}
