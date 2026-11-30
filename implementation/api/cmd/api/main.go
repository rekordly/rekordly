package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/rekordly/rekordly-api/internal/ai"
	"github.com/rekordly/rekordly-api/internal/auth"
	"github.com/rekordly/rekordly-api/internal/billing"
	"github.com/rekordly/rekordly-api/internal/cache"
	"github.com/rekordly/rekordly-api/internal/config"
	"github.com/rekordly/rekordly-api/internal/crypto"
	"github.com/rekordly/rekordly-api/internal/database"
	"github.com/rekordly/rekordly-api/internal/exports"
	"github.com/rekordly/rekordly-api/internal/finance"
	"github.com/rekordly/rekordly-api/internal/notify"
	"github.com/rekordly/rekordly-api/internal/payments"
	"github.com/rekordly/rekordly-api/internal/server"
	"github.com/rekordly/rekordly-api/internal/shipping"
	"github.com/rekordly/rekordly-api/internal/storage"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	cfg, err := config.Load()
	if err != nil {
		logger.Error("configuration is invalid", "error", err)
		os.Exit(1)
	}
	if err := crypto.SetKey(cfg.DataEncryptionKey); err != nil {
		logger.Error("data encryption key is invalid", "error", err)
		os.Exit(1)
	}

	startupCtx, startupCancel := context.WithTimeout(context.Background(), cfg.DatabaseConnectTimeout)
	pool, err := database.Open(startupCtx, cfg)
	startupCancel()
	if err != nil {
		logger.Error("database connection failed", "error", err)
		os.Exit(1)
	}
	defer pool.Close()
	authService, err := auth.NewService(pool, cfg.JWTSigningSecret, cfg.SessionTTL)
	if err != nil {
		logger.Error("authentication service initialization failed", "error", err)
		os.Exit(1)
	}
	googleOIDC, err := auth.NewGoogleOIDC(auth.GoogleOptions{
		ClientID: cfg.GoogleClientID, ClientSecret: cfg.GoogleClientSecret, RedirectURL: cfg.GoogleRedirectURL,
		AuthorizationURL: cfg.GoogleAuthorizationURL, TokenURL: cfg.GoogleTokenURL, JWKSURL: cfg.GoogleJWKSURL,
		Issuer: cfg.GoogleIssuer, FlowSecret: cfg.JWTSigningSecret,
	})
	if err != nil {
		logger.Error("google oidc initialization failed", "error", err)
		os.Exit(1)
	}
	authHandler := auth.NewHandler(authService, googleOIDC, cfg.Environment == "production")
	aiTimeout := time.Duration(cfg.AITimeoutSeconds) * time.Second
	if aiTimeout <= 0 {
		aiTimeout = 45 * time.Second
	}
	geminiProvider := ai.NewGeminiProvider(cfg.GeminiAPIKey, cfg.GeminiModel, aiTimeout)
	deepseekProvider := ai.NewDeepSeekProvider(cfg.DeepSeekAPIKey, cfg.DeepSeekModel, aiTimeout)
	zaiProvider := ai.NewZAIProvider(cfg.ZAIAPIKey, cfg.ZAIModel, aiTimeout)
	openaiProvider := ai.NewOpenAIProvider(cfg.OpenAIAPIKey, cfg.OpenAIModel, aiTimeout)
	aiRegistry := ai.NewProviderRegistry()
	aiRegistry.Register("gemini", geminiProvider)
	aiRegistry.Register("deepseek", deepseekProvider)
	aiRegistry.Register("zai", zaiProvider)
	aiRegistry.Register("openai", openaiProvider)

	var primaryAI, fallbackAI ai.MoneyDraftProvider = geminiProvider, deepseekProvider
	if cfg.AIDefaultProvider == "deepseek" {
		primaryAI, fallbackAI = deepseekProvider, geminiProvider
	} else if cfg.AIDefaultProvider == "zai" {
		primaryAI, fallbackAI = zaiProvider, geminiProvider
	} else if cfg.AIDefaultProvider == "openai" {
		primaryAI, fallbackAI = openaiProvider, geminiProvider
	}
	aiOrch := ai.NewOrchestrator(primaryAI, fallbackAI, aiTimeout, cfg.AIMaxInputChars, cfg.AIMaxOutputTokens).
		WithRoutes(map[string][]ai.MoneyDraftProvider{
			"fast":     aiRegistry.Chain("zai", "deepseek", "openai", "gemini"),
			"smart":    aiRegistry.Chain("gemini", "openai", "deepseek", "zai"),
			"zai":      aiRegistry.Chain("zai", "gemini"),
			"deepseek": aiRegistry.Chain("deepseek", "gemini"),
			"openai":   aiRegistry.Chain("openai", "gemini"),
			"gemini":   aiRegistry.Chain("gemini", "zai"),
		})

	storageRegistry := storage.NewRegistry()
	storageRegistry.Register("r2", storage.NewS3ConfigStore("cloudflare_r2", os.Getenv("R2_ENDPOINT"), os.Getenv("R2_BUCKET"), os.Getenv("R2_ACCESS_KEY_ID")))
	storageRegistry.Register("local", storage.NewLocalStore("/tmp/rekordly-uploads", cfg.PublicAPIBaseURL+"/uploads"))

	exporterRegistry := exports.NewRegistry(exports.NewCSVExporter(), exports.NewJSONExporter())

	paystack := billing.NewPaystackProvider(cfg.PaystackSecretKey, cfg.PaystackWebhookSecret, cfg.PaystackBaseURL, 15*time.Second)
	billingRegistry := billing.NewRegistry()
	billingRegistry.Register("paystack", paystack, "NGN", "GHS", "ZAR", "KES", "USD")

	paymentRegistry := payments.NewRegistry()
	if cfg.PaystackSecretKey != "" {
		paymentRegistry.Register(
			payments.NewPaystackProvider(cfg.PaystackSecretKey, cfg.PaystackWebhookSecret, cfg.PaystackBaseURL, 15*time.Second),
			"NGN", "GHS", "ZAR", "KES", "USD",
		)
	}
	if cfg.SquadSecretKey != "" {
		paymentRegistry.Register(
			payments.NewSquadProvider(cfg.SquadSecretKey, cfg.SquadWebhookSecret, cfg.SquadBaseURL, 15*time.Second, payments.WithSquadDynamicVA(cfg.SquadDynamicVAEnabled)),
			"NGN", "USD",
		)
	}

	shippingRegistry := shipping.NewRegistry()
	shippingRegistry.Register("shipbubble", shipping.NewShipbubbleClient("", 15*time.Second))
	shippingRegistry.Register("manual", shipping.NewManualClient())

	resend := notify.NewResendEmailProvider(cfg.ResendAPIKey, cfg.ResendBaseURL, cfg.EmailFrom, cfg.EmailWebhookSecret, 15*time.Second)
	notifyRegistry := notify.NewRegistry(
		notify.NewEmailChannelPlugin(resend),
		notify.NewWhatsAppCloudPlugin(os.Getenv("WHATSAPP_ACCESS_TOKEN"), os.Getenv("WHATSAPP_PHONE_NUMBER_ID"), os.Getenv("WHATSAPP_API_BASE_URL"), 15*time.Second),
		notify.NewPushChannelPlugin(os.Getenv("FCM_PROJECT_ID"), os.Getenv("FCM_ACCESS_TOKEN"), os.Getenv("FCM_API_BASE_URL"), 10*time.Second),
	)

	serviceOpts := []finance.ServiceOption{
		finance.WithCloudinaryEvidence(finance.CloudinaryEvidenceConfig{
			CloudName: cfg.CloudinaryCloudName,
			APIKey:    cfg.CloudinaryAPIKey,
			APISecret: cfg.CloudinaryAPISecret,
		}),
		finance.WithAIOrchestrator(aiOrch),
		finance.WithAIRegistry(aiRegistry),
		finance.WithStorageRegistry(storageRegistry),
		finance.WithExporterRegistry(exporterRegistry),
		finance.WithPaymentProvider(paystack),
		finance.WithBillingRegistry(billingRegistry),
		finance.WithPaymentRegistry(paymentRegistry),
		finance.WithShippingRegistry(shippingRegistry),
		finance.WithEmailProvider(resend, cfg.GuestShareBaseURL),
		finance.WithNotificationRegistry(notifyRegistry),
		finance.WithPlatformCommissionPercent(cfg.PlatformCommissionPercent),
		finance.WithDataEncryptionKey(cfg.DataEncryptionKey),
		finance.WithPublicAPIBaseURL(cfg.PublicAPIBaseURL),
		finance.WithCacheStore(cache.NewMemoryStore(20000)),
		finance.WithAdminOpsToken(cfg.AdminOpsToken),
	}

	financeService := finance.NewService(pool, serviceOpts...)
	authService.SetInvitationSeatLimit(financeService.InvitationSeatLimit)
	financeAuthMiddleware := finance.AuthAndWorkspaceMiddleware(pool, authService)
	financeHandler := finance.NewHandler(financeService, financeAuthMiddleware)

	httpServer := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           server.NewRouter(cfg, logger, pool.Ping, authHandler, financeHandler),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      aiTimeout + 15*time.Second,
		IdleTimeout:       60 * time.Second,
	}

	shutdownCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		ticker := time.NewTicker(5 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-shutdownCtx.Done():
				return
			case <-ticker.C:
				sweepCtx, cancel := context.WithTimeout(shutdownCtx, 30*time.Second)
				if n, err := financeService.ExpireStaleStorefrontReservations(sweepCtx); err != nil {
					logger.Warn("storefront reservation expiry sweep failed", "error", err)
				} else if n > 0 {
					logger.Info("expired stale storefront reservations", "count", n)
				}
				cancel()
			}
		}
	}()

	go func() {
		<-shutdownCtx.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(ctx); err != nil {
			logger.Error("http server shutdown failed", "error", err)
		}
	}()

	logger.Info("api listening", "port", cfg.Port, "environment", cfg.Environment)
	if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		logger.Error("http server failed", "error", err)
		os.Exit(1)
	}
}
