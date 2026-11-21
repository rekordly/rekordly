package finance

import (
	"testing"
	"time"

	"github.com/rekordly/rekordly-api/internal/db"
)

func TestTargetProgressRoundsNeededPerDayUp(t *testing.T) {
	first := time.Date(2024, time.October, 1, 0, 0, 0, 0, time.UTC)
	target := db.Target{
		AmountMinor: 1000, Status: "active",
		StartDate: budgetPlanDate(first), EndDate: budgetPlanDate(first.AddDate(0, 0, 2)),
	}
	progress, err := buildTargetProgress(target, 899, first)
	if err != nil {
		t.Fatal(err)
	}
	if progress.DaysLeft != 3 || progress.NeededPerDay != 34 || progress.Percent != 89 {
		t.Fatalf("unexpected target progress: %+v", progress)
	}
}
