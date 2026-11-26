package main

import (
	"context"
	"flag"
	"log/slog"
	"os"
	"time"

	"github.com/rekordly/rekordly-api/internal/billing"
	"github.com/rekordly/rekordly-api/internal/config"
	"github.com/rekordly/rekordly-api/internal/database"
	"github.com/rekordly/rekordly-api/internal/finance"
)

func main() {
	dryRun := flag.Bool("dry-run", false, "Print unmapped paid recurring plans without calling Paystack")
	listOnly := flag.Bool("list", false, "List all paid recurring plans and their current Paystack mappings")
	flag.Parse()

	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	cfg, err := config.Load()
	if err != nil {
		logger.Error("configuration is invalid", "error", err)
		os.Exit(1)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	pool, err := database.Open(ctx, cfg)
	if err != nil {
		logger.Error("database connection failed", "error", err)
		os.Exit(1)
	}
	defer pool.Close()

	paystack := billing.NewPaystackProvider(cfg.PaystackSecretKey, cfg.PaystackWebhookSecret, cfg.PaystackBaseURL, 15*time.Second)
	svc := finance.NewService(pool, finance.WithPaymentProvider(paystack))

	statusBefore, err := svc.ListPaystackRecurringPlanStatus(ctx)
	if err != nil {
		logger.Error("failed to inspect plan versions", "error", err)
		os.Exit(1)
	}

	if *listOnly || *dryRun {
		unmapped := 0
		for _, p := range statusBefore {
			if p.ProviderPlanCode == "" {
				unmapped++
			}
			logger.Info("paystack recurring plan status",
				"plan_code", p.PlanCode,
				"display_name", p.DisplayName,
				"billing_interval", p.BillingInterval,
				"paystack_interval", p.PaystackInterval,
				"price_minor", p.PriceMinor,
				"currency", p.Currency,
				"provider_plan_code", p.ProviderPlanCode,
			)
		}
		logger.Info("paystack plan inspection complete", "total", len(statusBefore), "unmapped", unmapped, "dry_run", *dryRun)
		return
	}

	if !paystack.IsConfigured() {
		logger.Error("paystack secret key is not configured; set PAYSTACK_SECRET_KEY before syncing")
		os.Exit(1)
	}

	synced, err := svc.SyncPaystackRecurringPlans(ctx)
	if err != nil {
		logger.Error("paystack recurring plan sync failed", "synced_before_error", synced, "error", err)
		os.Exit(1)
	}

	statusAfter, err := svc.ListPaystackRecurringPlanStatus(ctx)
	if err != nil {
		logger.Warn("sync succeeded but failed to re-read status", "synced", synced, "error", err)
		return
	}
	for _, p := range statusAfter {
		logger.Info("paystack recurring plan mapped",
			"plan_code", p.PlanCode,
			"paystack_interval", p.PaystackInterval,
			"price_minor", p.PriceMinor,
			"provider_plan_code", p.ProviderPlanCode,
		)
	}
	logger.Info("paystack recurring plan sync complete", "synced_count", synced, "total_recurring_plans", len(statusAfter))
}
