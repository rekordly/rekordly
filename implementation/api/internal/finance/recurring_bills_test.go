package finance

import (
	"testing"
	"time"
)

func TestNextRecurringBillDuePreservesAnchorDay(t *testing.T) {
	for _, tc := range []struct {
		start, frequency, next, after string
		interval, anchor              int32
	}{
		{"2024-01-31", "monthly", "2024-02-29", "2024-03-31", 0, 31},
		{"2025-01-31", "monthly", "2025-02-28", "2025-03-31", 0, 31},
		{"2025-08-31", "quarterly", "2025-11-30", "2026-02-28", 0, 31},
		{"2024-02-29", "yearly", "2025-02-28", "2026-02-28", 0, 29},
		{"2025-01-30", "weekly", "2025-02-06", "2025-02-13", 0, 30},
		{"2025-01-30", "custom_days", "2025-02-02", "2025-02-05", 3, 30},
	} {
		t.Run(tc.start+" "+tc.frequency, func(t *testing.T) {
			start, err := time.Parse(time.DateOnly, tc.start)
			if err != nil {
				t.Fatal(err)
			}
			next := nextRecurringBillDue(start, tc.frequency, tc.interval, tc.anchor)
			if got := next.Format(time.DateOnly); got != tc.next {
				t.Fatalf("next due = %s, want %s", got, tc.next)
			}
			if got := nextRecurringBillDue(next, tc.frequency, tc.interval, tc.anchor).Format(time.DateOnly); got != tc.after {
				t.Fatalf("following due = %s, want %s", got, tc.after)
			}
		})
	}
}
