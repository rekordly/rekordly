package server

import (
	"bytes"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/rekordly/rekordly-api/internal/config"
)

func TestSecurityHeadersAndRateLimit(t *testing.T) {
	cfg := config.Config{
		Environment:        "production",
		CORSAllowedOrigins: []string{"https://app.rekordly.com"},
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	router := NewRouter(cfg, logger, nil, nil)

	// 1. Verify defensive security headers on health endpoint.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("expected nosniff, got %q", got)
	}
	if got := rec.Header().Get("X-Frame-Options"); got != "DENY" {
		t.Fatalf("expected DENY, got %q", got)
	}
	if got := rec.Header().Get("Strict-Transport-Security"); got == "" {
		t.Fatalf("expected HSTS header in production")
	}

	// 2. Verify public/auth rate limiter triggers 429 after burst (30).
	hit429 := false
	for i := 0; i < 40; i++ {
		r := httptest.NewRequest(http.MethodPost, "/api/v1/auth/email/continue", bytes.NewReader([]byte(`{}`)))
		r.RemoteAddr = "203.0.113.42:12345"
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code == http.StatusTooManyRequests {
			hit429 = true
			break
		}
	}
	if !hit429 {
		t.Fatalf("expected public/auth rate limiter to return 429 after exceeding burst")
	}
}
